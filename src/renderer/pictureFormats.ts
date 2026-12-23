// Pictures reach the sheet in more formats than an xlsx file can hold through ExcelJS (PNG, JPEG and GIF). Univer's own
// Insert > Image accepts BMP as well, and pictures can arrive by paste. Before a save, those are re-drawn as PNG
// (in the snapshot that is being saved, never in the open workbook), so they are kept instead of reported as lost.
const DRAWING_RESOURCE = 'SHEET_DRAWING_PLUGIN'
const CARRIED = /^data:image\/(?:png|jpeg|jpg|gif);base64,/i
const MAX_PIXELS = 40_000_000

type Json = Record<string, unknown>

async function asPng(source: string): Promise<string | null> {
  try {
    const img = new Image()
    img.src = source
    await img.decode()
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!(w > 0 && h > 0) || w * h > MAX_PIXELS) return null
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return null
    g.drawImage(img, 0, 0)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

/** Converts embedded pictures of other formats to PNG inside `snapshot`; returns how many were converted. */
export async function normalizePictures(snapshot: { resources?: { name: string; data: string }[] }): Promise<number> {
  const resource = snapshot.resources?.find((r) => r.name === DRAWING_RESOURCE)
  if (!resource?.data) return 0
  let data: Record<string, { data?: Record<string, Json> }>
  try { data = JSON.parse(resource.data) as typeof data } catch { return 0 }
  let converted = 0
  for (const sheet of Object.values(data)) {
    for (const drawing of Object.values(sheet?.data ?? {})) {
      const source = drawing.source
      if (drawing.drawingType !== 0 || drawing.imageSourceType !== 'BASE64' || typeof source !== 'string') continue
      if (CARRIED.test(source) || !source.startsWith('data:image/')) continue
      const png = await asPng(source)
      if (png) { drawing.source = png; converted++ }
    }
  }
  if (converted > 0) resource.data = JSON.stringify(data)
  return converted
}
