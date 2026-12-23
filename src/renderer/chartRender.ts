// Draws a chart with Chart.js (MIT, ADR-0017/0024) onto a canvas. The result is a picture, so there is no animation and
// no hover: the look has to carry everything. House rules for the look (the data-visualisation checklist):
//  - one validated colour order, never cycled (the 9th series is not drawn); a single series wears one colour
//  - thin marks: bars at most 24 px, 4 px rounded at the data end and square at the baseline; 2 px lines; markers >= 8 px
//  - hairline grid, no dashes, recessive axes; text in the ink colours, never in a series colour
//  - a legend whenever there are two or more series; values printed only where they fit (the tips of few bars, big slices)
import { ArcElement, BarController, BarElement, CategoryScale, Chart, Legend, LineController, LineElement, LinearScale, PieController, PointElement, ScatterController, Title, type ChartConfiguration, type Plugin } from 'chart.js'
import { SERIES_COLORS, type ChartData } from '../shared/chart.ts'

Chart.register(ArcElement, BarController, BarElement, CategoryScale, Legend, LineController, LineElement, LinearScale, PieController, PointElement, ScatterController, Title)

const OTHER_COLOR = '#9c9c9c'
const INK = '#191919'
const INK_SECONDARY = '#666666'
const GRID = '#e7e7e7'
const BASELINE = '#c2c2c2'
const EDGE = '#d9dde4'
const SURFACE = '#ffffff'
const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif'
const YELLOW = '#f2a600'

Chart.defaults.font.family = FONT
Chart.defaults.font.size = 12
Chart.defaults.color = INK_SECONDARY

/** Numbers as the axis and the labels show them: whole numbers in full under 10,000, then compact (12K, 3.4M). */
export function numberFormatter(d: Pick<ChartData, 'valueKind' | 'currency'>): (v: number) => string {
  const full = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
  return (v: number): string => {
    if (d.valueKind === 'percent') return `${full.format(Math.round(v * 10000) / 100)}%`
    const body = Math.abs(v) >= 10000 ? compact.format(Math.abs(v)) : full.format(Math.abs(v))
    const sign = v < 0 ? '-' : ''
    return d.valueKind === 'currency' ? `${sign}${d.currency ?? '$'}${body}` : `${sign}${body}`
  }
}

const shorten = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}\u2026` : s)

/** Prints the value at the tip of each bar (only when one series and few bars: a number on every point is noise). */
function tipLabels(fmt: (v: number) => string, horizontal: boolean): Plugin {
  return {
    id: 'tipLabels',
    afterDatasetsDraw(chart) {
      if (chart.data.datasets.length !== 1 || chart.data.labels!.length > 12) return
      const { ctx } = chart
      const values = chart.data.datasets[0].data as (number | null)[]
      ctx.save()
      ctx.font = `11px ${FONT}`
      ctx.fillStyle = INK
      chart.getDatasetMeta(0).data.forEach((bar, i) => {
        const v = values[i]
        if (typeof v !== 'number') return
        const { x, y } = bar.getProps(['x', 'y'], true) as { x: number; y: number }
        if (horizontal) {
          ctx.textAlign = v >= 0 ? 'left' : 'right'
          ctx.textBaseline = 'middle'
          ctx.fillText(fmt(v), x + (v >= 0 ? 6 : -6), y)
        } else {
          ctx.textAlign = 'center'
          ctx.textBaseline = v >= 0 ? 'bottom' : 'top'
          ctx.fillText(fmt(v), x, y + (v >= 0 ? -5 : 5))
        }
      })
      ctx.restore()
    },
  }
}

/** Prints each big slice's share inside it (white, or near-black on yellow). */
function sliceLabels(colors: string[]): Plugin {
  return {
    id: 'sliceLabels',
    afterDatasetsDraw(chart) {
      const values = chart.data.datasets[0].data as number[]
      const total = values.reduce((a, b) => a + b, 0)
      const { ctx } = chart
      ctx.save()
      ctx.font = `600 12px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      chart.getDatasetMeta(0).data.forEach((arc, i) => {
        const share = values[i] / total
        if (share < 0.06) return
        const { x, y, startAngle, endAngle, outerRadius } = arc.getProps(['x', 'y', 'startAngle', 'endAngle', 'outerRadius'], true) as { x: number; y: number; startAngle: number; endAngle: number; outerRadius: number }
        const mid = (startAngle + endAngle) / 2
        ctx.fillStyle = colors[i] === YELLOW ? '#0b0b0b' : '#ffffff'
        ctx.fillText(`${Math.round(share * 100)}%`, x + Math.cos(mid) * outerRadius * 0.66, y + Math.sin(mid) * outerRadius * 0.66)
      })
      ctx.restore()
    },
  }
}

/** The white page the chart is drawn on, with a hairline edge so the picture reads as a chart on the sheet. */
const surface: Plugin = {
  id: 'surface',
  beforeDraw(chart) {
    const { ctx, width, height } = chart
    ctx.save()
    ctx.fillStyle = SURFACE
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  },
  afterDraw(chart) {
    const { ctx, width, height } = chart
    ctx.save()
    ctx.strokeStyle = EDGE
    ctx.lineWidth = 1
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1)
    ctx.restore()
  },
}

export function buildConfig(d: ChartData, scale: number): ChartConfiguration {
  const fmt = numberFormatter(d)
  const colors: string[] = d.series.map((_, i) => SERIES_COLORS[i % SERIES_COLORS.length])
  const title = { display: d.title.trim() !== '', text: d.title, align: 'start' as const, color: INK, font: { size: 15, weight: 600 }, padding: { top: 2, bottom: 10 } }
  const legendLabels = { usePointStyle: true, pointStyle: 'rectRounded' as const, boxWidth: 10, boxHeight: 10, color: INK_SECONDARY, padding: 14 }
  const common = { responsive: false, animation: false as const, devicePixelRatio: scale, layout: { padding: { top: 6, right: 14, bottom: 6, left: 6 } } }
  const tickFont = { size: 11 }
  const grid = { color: GRID, lineWidth: 1, drawTicks: false }
  const noGrid = { display: false, drawTicks: false }
  const border = { color: BASELINE }

  if (d.type === 'pie') {
    const values = d.series[0].values as number[]
    const total = values.reduce((a, b) => a + b, 0)
    const sliceColors = d.labels.map((l, i) => (d.foldedOther && i === d.labels.length - 1 && l === 'Other' ? OTHER_COLOR : SERIES_COLORS[i % SERIES_COLORS.length]))
    return {
      type: 'pie',
      data: { labels: d.labels, datasets: [{ data: values, backgroundColor: sliceColors, borderColor: SURFACE, borderWidth: 2 }] },
      options: {
        ...common,
        plugins: {
          title,
          legend: {
            display: true, position: 'right', labels: {
              ...legendLabels,
              generateLabels: (chart) => (chart.data.labels as string[]).map((l, i) => ({ text: `${shorten(l, 22)}  ${Math.round((values[i] / total) * 100)}%`, fillStyle: sliceColors[i], strokeStyle: sliceColors[i], lineWidth: 0, pointStyle: 'rectRounded', hidden: false, index: i, fontColor: INK_SECONDARY })),
            },
          },
        },
      },
      plugins: [surface, sliceLabels(sliceColors)],
    } as ChartConfiguration
  }

  if (d.type === 'scatter') {
    const single = d.series.length === 1
    return {
      type: 'scatter',
      data: {
        datasets: d.series.map((s, i) => ({
          label: s.name,
          data: s.values.map((y, k) => ({ x: s.xs![k] as number, y: y as number })),
          backgroundColor: colors[i], borderColor: SURFACE, borderWidth: 2, pointRadius: 5, pointHoverRadius: 5,
        })),
      },
      options: {
        ...common,
        plugins: { title, legend: { display: !single, position: 'top', align: 'start', labels: legendLabels } },
        scales: {
          x: { type: 'linear', title: { display: d.categoryName !== '', text: d.categoryName, color: INK_SECONDARY }, grid: noGrid, border, ticks: { font: tickFont, callback: (v) => fmt(Number(v)) } },
          y: { type: 'linear', title: { display: single, text: d.series[0].name, color: INK_SECONDARY }, grid, border: { display: false }, ticks: { font: tickFont, callback: (v) => fmt(Number(v)) } },
        },
      },
      plugins: [surface],
    } as ChartConfiguration
  }

  const horizontal = d.type === 'bar'
  const bars = d.type === 'bar' || d.type === 'column'
  const points = d.labels.length
  const categoryTicks = { font: tickFont, autoSkip: true, maxTicksLimit: horizontal ? 40 : 14, maxRotation: 45, callback(this: { getLabelForValue(v: number): string }, v: string | number) { return shorten(String(this.getLabelForValue(Number(v))), horizontal ? 24 : 16) } }
  const valueScale = { type: 'linear' as const, beginAtZero: bars, grace: bars ? '12%' : '6%', grid, border: { display: false }, ticks: { font: tickFont, callback: (v: string | number) => fmt(Number(v)) } }
  const categoryScale = { type: 'category' as const, offset: true, grid: noGrid, border, ticks: categoryTicks } // offset: the points of a line sit in the middle of their slot, like bars
  return {
    type: bars ? 'bar' : 'line',
    data: {
      labels: d.labels,
      datasets: d.series.map((s, i) => bars
        ? { label: s.name, data: s.values, backgroundColor: colors[i], borderWidth: 0, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 24, categoryPercentage: 0.78, barPercentage: 0.9 }
        : { label: s.name, data: s.values, borderColor: colors[i], backgroundColor: colors[i], borderWidth: 2, borderJoinStyle: 'round', borderCapStyle: 'round', tension: 0, spanGaps: false, pointRadius: points <= 24 ? 4 : 0, pointHoverRadius: 4, pointBackgroundColor: colors[i], pointBorderColor: SURFACE, pointBorderWidth: 2 }),
    },
    options: {
      ...common,
      indexAxis: horizontal ? 'y' : 'x',
      plugins: { title, legend: { display: d.series.length >= 2, position: 'top', align: 'start', labels: legendLabels } },
      scales: horizontal ? { x: valueScale, y: categoryScale } : { x: categoryScale, y: valueScale },
    },
    plugins: bars ? [surface, tipLabels(fmt, horizontal)] : [surface],
  } as unknown as ChartConfiguration
}

export interface RenderSize {
  /** Size on the sheet, in pixels. */
  width: number
  height: number
  /** How many pixels per sheet pixel the canvas gets (2 = sharp on a high-resolution screen and in a printout). */
  scale: number
}

/** Draws the chart onto `canvas` (any canvas, attached or not). Call the returned function to release it. */
export function drawChart(canvas: HTMLCanvasElement, data: ChartData, size: RenderSize): () => void {
  canvas.width = size.width
  canvas.height = size.height
  const chart = new Chart(canvas, buildConfig(data, size.scale))
  return () => chart.destroy()
}

/** The chart as a PNG data URL, drawn off screen. */
export function chartToPng(data: ChartData, size: RenderSize): string {
  const canvas = document.createElement('canvas')
  const release = drawChart(canvas, data, size)
  try {
    return canvas.toDataURL('image/png')
  } finally {
    release()
  }
}
