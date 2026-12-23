// Excel colours are often "theme colours" ({theme: 4, tint: 0.4}) instead of RGB. Resolve them against the workbook's
// own theme palette so fills and font colours from the colour picker survive opening a file.
export type ExcelColor = { argb?: string; theme?: number; tint?: number; indexed?: number } | undefined

/** Palette in Excel's theme-index order: 0 lt1, 1 dk1, 2 lt2, 3 dk2, 4-9 accent1-6, 10 hlink, 11 folHlink. */
export function parseThemePalette(themeXml: string | undefined): string[] | undefined {
  if (!themeXml) return undefined
  const get = (name: string): string | undefined => {
    const m = new RegExp(`<a:${name}>\\s*<a:(?:srgbClr val="([0-9A-Fa-f]{6})"|sysClr [^>]*lastClr="([0-9A-Fa-f]{6})")`).exec(themeXml)
    return m ? (m[1] ?? m[2]).toUpperCase() : undefined
  }
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
  const pal = order.map(get)
  return pal.every(Boolean) ? (pal as string[]) : undefined
}

function rgbToHls(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2
  if (max === min) return [0, l, 0]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === R ? ((G - B) / d + (G < B ? 6 : 0)) / 6 : max === G ? ((B - R) / d + 2) / 6 : ((R - G) / d + 4) / 6
  return [h, l, s]
}
function hlsToRgb(h: number, l: number, s: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t0: number): number => {
    let t = t0
    if (t < 0) t += 1
    if (t > 1) t -= 1
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

/** Excel applies a tint by moving the colour's luminance towards white (tint > 0) or black (tint < 0). */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex
  const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16)
  const [h, l, s] = rgbToHls(r, g, b)
  const nl = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint
  const [nr, ng, nb] = hlsToRgb(h, Math.min(1, Math.max(0, nl)), s)
  return [nr, ng, nb].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** "#RRGGBB" for an ExcelJS colour, or undefined when it cannot be resolved (then the colour is simply not applied). */
export function resolveColor(c: ExcelColor, palette: string[] | undefined): string | undefined {
  if (!c) return undefined
  if (c.argb && /^[0-9A-Fa-f]{8}$/.test(c.argb)) return `#${c.argb.slice(2).toUpperCase()}`
  if (c.argb && /^[0-9A-Fa-f]{6}$/.test(c.argb)) return `#${c.argb.toUpperCase()}`
  if (typeof c.theme === 'number' && palette?.[c.theme]) return `#${applyTint(palette[c.theme], c.tint ?? 0)}`
  return undefined
}
