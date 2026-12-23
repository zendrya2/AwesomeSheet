// Pictures (and charts, which are pictures: ADR-0024) <-> xlsx, through ExcelJS addImage / getImages.
// Written as one-cell anchored drawings (position + size), read back from both one-cell and two-cell anchors.
// Only PNG, JPEG and GIF are carried (what ExcelJS can write); anything else is reported so the warning stays truthful.
import type ExcelJS from 'exceljs'
import { LIMITS, type PictureModel, type SheetModel } from '../../shared/workbook.ts'

const EMU_PER_PIXEL = 9525
/** What Excel shows for a column or row nobody sized: 8.43 characters, 15 points. */
const DEFAULT_COLUMN_PX = 64
const DEFAULT_ROW_PX = 20

const TYPES: Record<string, PictureModel['type']> = { png: 'png', jpeg: 'jpeg', jpg: 'jpeg', gif: 'gif' }

/** Names used in the "cannot keep" warning. */
export const PICTURE_LOSS = {
  other: 'pictures in cells, backgrounds or formats other than PNG, JPEG and GIF',
  tooBig: 'pictures beyond the size limit',
} as const

interface Anchor { nativeCol: number; nativeColOff: number; nativeRow: number; nativeRowOff: number }
interface ImageRange { tl?: Anchor; br?: Anchor; ext?: { width: number; height: number } }

export interface PictureReadState {
  /** Media (by index) that became pictures on some sheet. */
  used: Set<number>
  bytes: number
}

export const newPictureReadState = (): PictureReadState => ({ used: new Set(), bytes: 0 })

const px = (emu: number | undefined): number => Math.round((emu ?? 0) / EMU_PER_PIXEL)

/** Reads the pictures of one worksheet into `sheet.pictures`; whatever cannot be carried is added to `lossy`. */
export function readSheetPictures(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, sheet: SheetModel, lossy: Set<string>, state: PictureReadState): void {
  const columnPx = (c: number): number => { const w = ws.getColumn(c + 1).width; return w ? Math.round(w * 7 + 5) : DEFAULT_COLUMN_PX }
  const rowPx = (r: number): number => { const h = ws.findRow(r + 1)?.height; return h ? Math.round((h * 4) / 3) : DEFAULT_ROW_PX }
  for (const img of ws.getImages()) {
    const id = Number(img.imageId)
    const medium = wb.getImage(id) as unknown as { extension?: string; buffer?: Buffer } | undefined
    const type = TYPES[String(medium?.extension ?? '').toLowerCase()]
    const range = img.range as unknown as ImageRange
    if (!medium?.buffer || !type || !range.tl) { lossy.add(PICTURE_LOSS.other); continue }
    const size = medium.buffer.length
    if (size > LIMITS.maxPictureBytes || state.bytes + size > LIMITS.maxPicturesTotalBytes) { lossy.add(PICTURE_LOSS.tooBig); continue }
    const { tl } = range
    let width: number
    let height: number
    if (range.ext && range.ext.width > 0 && range.ext.height > 0) {
      width = range.ext.width
      height = range.ext.height
    } else if (range.br) {
      // two-cell anchor: the picture spans from one corner to the other, measured in the sheet's own column widths and row heights
      width = -px(tl.nativeColOff) + px(range.br.nativeColOff)
      for (let c = tl.nativeCol; c < range.br.nativeCol; c++) width += columnPx(c)
      height = -px(tl.nativeRowOff) + px(range.br.nativeRowOff)
      for (let r = tl.nativeRow; r < range.br.nativeRow; r++) height += rowPx(r)
    } else {
      lossy.add(PICTURE_LOSS.other)
      continue
    }
    if (!(width >= 1 && height >= 1)) { lossy.add(PICTURE_LOSS.other); continue }
    state.used.add(id)
    state.bytes += size
    ;(sheet.pictures ??= []).push({
      data: Buffer.from(medium.buffer).toString('base64'), type,
      row: tl.nativeRow, col: tl.nativeCol, rowOffset: px(tl.nativeRowOff), colOffset: px(tl.nativeColOff),
      width: Math.round(width), height: Math.round(height),
    })
  }
}

/** True when the file holds image files that no sheet picture uses (pictures in cells, backgrounds, header images, other formats). */
export function hasUncarriedMedia(wb: ExcelJS.Workbook, state: PictureReadState): boolean {
  const media = (wb as unknown as { media?: { type?: string }[] }).media ?? []
  return media.some((m, i) => m?.type === 'image' && !state.used.has(i))
}

/** Adds the sheet's pictures to the worksheet. `ids` lets the same image file be stored once however often it is used. */
export function writeSheetPictures(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, sheet: SheetModel, ids: Map<string, number>): void {
  for (const p of sheet.pictures ?? []) {
    const key = `${p.type}:${p.data}`
    let id = ids.get(key)
    if (id === undefined) {
      id = wb.addImage({ buffer: Buffer.from(p.data, 'base64') as unknown as ExcelJS.Buffer, extension: p.type })
      ids.set(key, id)
    }
    const range = {
      tl: { nativeCol: Math.max(0, p.col), nativeColOff: Math.round(p.colOffset * EMU_PER_PIXEL), nativeRow: Math.max(0, p.row), nativeRowOff: Math.round(p.rowOffset * EMU_PER_PIXEL) },
      ext: { width: p.width, height: p.height },
      editAs: 'oneCell',
    }
    ws.addImage(id, range as unknown as Parameters<ExcelJS.Worksheet['addImage']>[1])
  }
}
