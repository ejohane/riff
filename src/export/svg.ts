import type { Board, Item } from '../core/board'
import { itemBox } from '../core/board'
import { itemTypeOf, type SvgKit } from '../core/itemTypes'
import { assetData, toBase64 } from '../core/assets'
import { dashArray } from '../core/arrows'
import { boxCut, boxUnion } from '../core/geom'
import { clipItem, holders, windowOf } from '../core/nested'
import { shapePath } from '../core/shapes'
import { frameCenter } from '../core/rotation'
import { inkPath } from '../render/ink'
import { arrowSvg } from '../render/items/arrow'
import { docPlainText } from '../agent/docRead'
import { NOTE_LINE, NOTE_MIN_SCALE } from '../render/items/fitText'
import { isFormatted, maxScale, RUN_SIZES, runsOf, type TextRun } from '../core/richText'

const FONT = `ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
const BG = '#f7f7f5'
const INK = '#1d1d1f'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Mix a hex colour with white, like the board's `color-mix(… 14%, white)` tint. */
export const tint = (hex: string, k = 0.14) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * k + 255 * (1 - k)))
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')
}

let measureCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null
const measure = (text: string, size: number, weight = 400) => {
  if (!measureCtx) {
    measureCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : document.createElement('canvas').getContext('2d')
  }
  if (!measureCtx) return text.length * size * 0.55
  measureCtx.font = `${weight} ${size}px ${FONT}`
  return measureCtx.measureText(text).width
}

/** Break text into lines that fit `max` pixels, keeping the user's own line breaks. */
export const wrapLines = (text: string, size: number, max: number, weight = 400): string[] => {
  const out: string[] = []
  for (const para of text.split('\n')) {
    if (!isFinite(max)) {
      out.push(para)
      continue
    }
    let line = ''
    for (const word of para.split(/(\s+)/)) {
      const next = line + word
      if (line && measure(next.trimEnd(), size, weight) > max) {
        out.push(line.trimEnd())
        line = word.trimStart()
      } else line = next
    }
    out.push(line)
  }
  return out
}

/** Note text shrinks to fit its note, as on the board (see render/items/fitText). */
export const noteFontSize = (text: string, w: number, h: number, full: number) => {
  const fits = (size: number) => {
    const lines = wrapLines(text, size, w)
    if (lines.length * size * NOTE_LINE > h + 1) return false
    return text.split(/\s+/).every((word) => measure(word, size) <= w + 1)
  }
  if (!text.trim() || fits(full)) return full
  let lo = full * NOTE_MIN_SCALE
  let hi = full
  if (!fits(lo)) return lo
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** A block of text as an SVG <text>, aligned in a box. */
const textBlock = (
  text: string,
  box: { x: number; y: number; w: number; h: number },
  o: { size: number; color: string; align: 'start' | 'middle' | 'end'; valign: 'top' | 'middle'; wrap: boolean; weight?: number; runs?: readonly TextRun[] },
) => {
  if (!text.trim()) return ''
  const lh = o.size * 1.3
  const rich = o.runs && isFormatted(o.runs) ? o.runs : null
  const tx = o.align === 'start' ? box.x : o.align === 'end' ? box.x + box.w : box.x + box.w / 2
  let tspans: string
  if (!rich) {
    const lines = wrapLines(text, o.size, o.wrap ? box.w : Infinity, o.weight)
    const top = o.valign === 'top' ? box.y : box.y + box.h / 2 - (lines.length * lh) / 2
    tspans = lines.map((l, i) => `<tspan x="${tx}" y="${top + i * lh + lh / 2}">${esc(l) || ' '}</tspan>`).join('')
  } else {
    // Words can have their own size: each line is as tall as its biggest piece.
    const lines = wrapRich(text, rich, o.size, o.wrap ? box.w : Infinity, o.weight)
    const heights = lines.map((l) => lh * l.scale)
    const total = heights.reduce((a, b) => a + b, 0)
    let y = o.valign === 'top' ? box.y : box.y + box.h / 2 - total / 2
    tspans = lines
      .map((l, i) => {
        const h = heights[i]
        const out = `<tspan x="${tx}" y="${y + h / 2}">${l.end > l.start ? richLine(rich, l.start, l.end, o.size) : ' '}</tspan>`
        y += h
        return out
      })
      .join('')
  }
  return `<text font-family="${esc(FONT)}" font-size="${o.size}"${o.weight ? ` font-weight="${o.weight}"` : ''} fill="${o.color}" text-anchor="${o.align}" dominant-baseline="central" xml:space="preserve">${tspans}</text>`
}

const scaleOf = (r: TextRun) => (r.size ? RUN_SIZES[r.size] : 1)

/** Wrap formatted text into lines [start, end) of the text, measuring each piece at its own size. */
const wrapRich = (text: string, runs: readonly TextRun[], size: number, max: number, weight = 400) => {
  // Size of each character, by run.
  const scales: number[] = []
  for (const r of runs) for (let i = 0; i < r.t.length; i++) scales.push(scaleOf(r))
  const width = (a: number, b: number) => {
    let w = 0
    let i = a
    while (i < b) {
      let j = i
      while (j < b && scales[j] === scales[i]) j++
      w += measure(text.slice(i, j), size * scales[i], weight)
      i = j
    }
    return w
  }
  const lineScale = (a: number, b: number) => {
    let k = 0
    for (let i = a; i < b; i++) if (text[i] !== '\n') k = Math.max(k, scales[i])
    return k || (scales[a] ?? scales[a - 1] ?? 1)
  }
  const lines: { start: number; end: number; scale: number }[] = []
  let p = 0
  for (const para of text.split('\n')) {
    const pEnd = p + para.length
    if (!isFinite(max)) lines.push({ start: p, end: pEnd, scale: lineScale(p, pEnd) })
    else {
      let ls = p
      let le = p
      // Tokens: words and the spaces between them.
      const re = /\s+|\S+/g
      let m: RegExpExecArray | null
      while ((m = re.exec(para))) {
        const ts = p + m.index
        const te = ts + m[0].length
        const isSpace = /\s/.test(m[0][0])
        if (!isSpace && le > ls && width(ls, te) > max) {
          lines.push({ start: ls, end: trimEnd(text, ls, le), scale: lineScale(ls, le) })
          ls = ts
        }
        le = te
      }
      lines.push({ start: ls, end: trimEnd(text, ls, Math.max(le, ls)), scale: lineScale(ls, Math.max(le, ls)) })
    }
    p = pEnd + 1
  }
  return lines
}
const trimEnd = (text: string, a: number, b: number) => {
  while (b > a && /\s/.test(text[b - 1])) b--
  return b
}

/** The formatted pieces of text[start, end) as nested tspans. Highlight has no SVG equivalent and is left out. */
const richLine = (runs: readonly TextRun[], start: number, end: number, size: number) => {
  let pos = 0
  let out = ''
  for (const r of runs) {
    const a = Math.max(start, pos)
    const b = Math.min(end, pos + r.t.length)
    pos += r.t.length
    if (a >= b) continue
    const t = esc(r.t.slice(a - (pos - r.t.length), b - (pos - r.t.length)))
    const deco = [(r.u || r.link) && 'underline', r.s && 'line-through'].filter(Boolean).join(' ')
    const attrs =
      (r.b ? ' font-weight="700"' : '') +
      (r.i ? ' font-style="italic"' : '') +
      (deco ? ` text-decoration="${deco}"` : '') +
      (r.code ? ` font-family="ui-monospace, Menlo, Consolas, monospace"` : '') +
      (r.size ? ` font-size="${size * RUN_SIZES[r.size]}"` : '') +
      (r.color || r.link ? ` fill="${esc(r.color ?? '#0b63ce')}"` : '')
    out += attrs ? `<tspan${attrs}>${t}</tspan>` : t
  }
  return out || ' '
}

const SVG_KIT: SvgKit = {
  esc,
  text: (text, box, o) => textBlock(text, box, { size: o.size, color: o.color ?? INK, align: o.align ?? 'start', valign: o.valign ?? 'top', wrap: o.wrap ?? true, weight: o.weight, runs: o.runs }),
  fitFont: (text, w, h, full) => noteFontSize(text, w, h, full),
}

const rotateAttr = (it: Item) => {
  if (!it.rot) return ''
  const c = frameCenter(it)
  return ` transform="rotate(${(it.rot * 180) / Math.PI} ${c.x} ${c.y})"`
}

const docText = (board: Board, id: string) => docPlainText(board.docContent(id))

/** One item as SVG markup in world coordinates. */
export const itemSvg = (board: Board, it: Item): string => {
  const r = rotateAttr(it)
  // Item types with their own export: the note, and extensions' types.
  const spec = itemTypeOf(it)
  if (spec) {
    if (spec.svg) return `<g${r}>${spec.svg(it, SVG_KIT)}</g>`
    return `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="8" fill="#fff" stroke="#c8c8cc" stroke-dasharray="6 4"/>${textBlock(spec.title?.(it) ?? spec.label, it, { size: 14, color: INK, align: 'middle', valign: 'middle', wrap: true })}</g>`
  }
  switch (it.type) {
    case 'ink': {
      const op = it.highlight ? ` opacity="0.4" style="mix-blend-mode:multiply"` : ''
      return `<path transform="translate(${it.x} ${it.y})" d="${inkPath(it.points, it.size, it.simulatePressure, it.highlight)}" fill="${it.color}"${op}/>`
    }
    case 'shape': {
      const size = it.size ?? 2.5
      const fill = it.fill === 'solid' ? it.color : it.fill === 'tint' ? tint(it.color) : 'none'
      const da = dashArray(it.dash, size)
      const outline = `<path transform="translate(${it.x} ${it.y})" d="${shapePath(it.kind, it.w, it.h, size / 2)}" fill="${fill}" stroke="${it.color}" stroke-width="${size}" stroke-linejoin="round" stroke-linecap="round"${da ? ` stroke-dasharray="${da}"` : ''}/>`
      const label = textBlock(it.text, { x: it.x + 8, y: it.y + 8, w: it.w - 16, h: it.h - 16 }, {
        size: it.fontSize ?? 18,
        color: it.fill === 'solid' ? '#fff' : INK,
        align: it.align ?? 'middle',
        valign: 'middle',
        wrap: true,
        runs: runsOf(it),
      })
      return `<g${r}>${outline}${label}</g>`
    }
    case 'arrow': {
      const { body, heads, mid } = arrowSvg(it)
      let label = ''
      // Arrows from older files or other tools may have no label at all.
      if (it.text?.trim()) {
        const size = it.fontSize ?? 16
        const lines = it.text.split('\n')
        // Words can be bigger than the label's own size: make room for the biggest.
        const k = maxScale(runsOf(it))
        const w = Math.max(...lines.map((l) => measure(l, size))) * k + 12
        const h = lines.length * size * 1.3 * k + 4
        label =
          `<rect x="${mid.x - w / 2}" y="${mid.y - h / 2}" width="${w}" height="${h}" rx="4" fill="${BG}"/>` +
          textBlock(it.text, { x: mid.x - w / 2, y: mid.y - h / 2, w, h }, { size, color: INK, align: 'middle', valign: 'middle', wrap: false, runs: runsOf(it) })
      }
      return `<g stroke="${it.color}" stroke-width="${it.size}" stroke-linecap="round" stroke-linejoin="round" fill="none">${body}${heads}</g>${label}`
    }
    case 'text':
      return `<g${r}>${textBlock(it.text, it, { size: it.fontSize, color: it.color, align: it.align ?? 'start', valign: 'top', wrap: !!it.wrap, weight: 500, runs: runsOf(it) })}</g>`
    case 'note':
    case 'app':
    case 'custom': {
      // An item type that isn't loaded here: a labelled placeholder.
      const name = it.type === 'custom' ? it.custom : it.type
      return `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="8" fill="#fff" stroke="#c8c8cc" stroke-dasharray="6 4"/>${textBlock(name, it, { size: 14, color: INK, align: 'middle', valign: 'middle', wrap: true })}</g>`
    }
    case 'doc':
      return (
        `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="10" fill="#fff" stroke="#e4e4e0"/>` +
        textBlock(docText(board, it.id), { x: it.x + 24, y: it.y + 20, w: it.w - 48, h: it.h - 40 }, { size: 16, color: INK, align: 'start', valign: 'top', wrap: true }) +
        `</g>`
      )
    case 'board':
      return (
        `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${14 * (it.s ?? 1)}" fill="${tint(it.color, 0.06)}" stroke="${tint(it.color, 0.35)}" stroke-width="${1.5 * (it.s ?? 1)}"/>` +
        textBlock(it.text || 'Untitled board', { x: it.x + 16 * (it.s ?? 1), y: it.y, w: it.w, h: 40 * (it.s ?? 1) }, { size: 16 * (it.s ?? 1), color: INK, align: 'start', valign: 'middle', wrap: false, weight: 650 }) +
        `</g>`
      )
    case 'embed':
      // Live pages can't be captured, so embeds export as a labelled card.
      return (
        `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="10" fill="#1c1c1e"/>` +
        textBlock(it.title || it.url, { x: it.x + 10, y: it.y, w: it.w - 20, h: 28 }, { size: 12, color: '#cfcfcf', align: 'start', valign: 'middle', wrap: false }) +
        textBlock(it.url, { x: it.x + 16, y: it.y + 28, w: it.w - 32, h: it.h - 28 }, { size: 14, color: '#aaa', align: 'middle', valign: 'middle', wrap: true }) +
        `</g>`
      )
    case 'image': {
      const data = it.asset ? assetData(board, it.asset) : undefined
      const href = data ? `data:${it.mime || 'image/png'};base64,${toBase64(data)}` : it.src
      if (!href) return ''
      return `<g${r}><image x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${esc(href)}"/></g>`
    }
    case 'pdf':
    case 'media':
    case 'file':
    case 'link': {
      // Pages, players and previews can't be drawn here: export a labelled card.
      const s = it.s ?? 1
      const title = it.type === 'link' ? it.title || it.url : it.name
      const sub = it.type === 'link' ? it.site || it.url : it.type === 'pdf' ? `PDF${it.pages ? ` · ${it.pages} page${it.pages === 1 ? '' : 's'}` : ''}` : it.type === 'media' ? (it.mime.startsWith('audio/') ? 'Audio' : 'Video') : 'File'
      return (
        `<g${r}><rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${10 * s}" fill="#fff" stroke="#e4e4e0" stroke-width="${s}"/>` +
        textBlock(title, { x: it.x + 16 * s, y: it.y + 12 * s, w: it.w - 32 * s, h: Math.min(it.h - 24 * s, 48 * s) }, { size: 16 * s, color: INK, align: 'start', valign: 'top', wrap: true, weight: 650 }) +
        textBlock(sub, { x: it.x + 16 * s, y: it.y + it.h - 32 * s, w: it.w - 32 * s, h: 20 * s }, { size: 12 * s, color: '#888', align: 'start', valign: 'middle', wrap: false }) +
        `</g>`
      )
    }
  }
}

/** The given items (or the whole board) as a standalone SVG document. */
export const exportSvg = (board: Board, items?: Item[], opts: { padding?: number; background?: boolean; box?: { x: number; y: number; w: number; h: number }; inside?: ReadonlySet<string> } = {}) => {
  // A nested board shows what is within its frame, unless the picture is taken from inside it (`inside`).
  const defs = new Map<string, string>()
  const framed = (it: Item): string => {
    let out = itemSvg(board, it)
    for (const h of behind(it)) {
      const w = windowOf(h)
      if (clipItem(it, [w]) === 'all') continue
      const id = `in-${h.id}`
      if (!defs.has(id)) defs.set(id, `<clipPath id="${esc(id)}"><rect x="${w.box.x}" y="${w.box.y}" width="${w.box.w}" height="${w.box.h}" rx="${w.r}"${rotateAttr(h)}/></clipPath>`)
      out = `<g clip-path="url(#${esc(id)})">${out}</g>`
    }
    return out
  }
  const behind = (it: Item) => holders(board, it.id).filter((h) => !opts.inside?.has(h.id))
  const list = (items ?? board.all())
    .filter((it) => clipItem(it, behind(it).map((h) => windowOf(h))) !== 'none')
    .sort((a, b) => a.z - b.z)
  const pad = opts.box ? 0 : (opts.padding ?? 32)
  const b = opts.box ?? boxUnion(list.map((it) => behind(it).reduce((b, h) => boxCut(b, itemBox(h)), itemBox(it)))) ?? { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.floor(b.x - pad)
  const y = Math.floor(b.y - pad)
  const w = Math.ceil(b.w + pad * 2)
  const h = Math.ceil(b.h + pad * 2)
  const bg = opts.background === false ? '' : `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${BG}"/>`
  const body = list.map(framed).join('\n')
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${defs.size ? `<defs>${[...defs.values()].join('')}</defs>` : ''}${bg}\n${body}\n</svg>`,
    width: w,
    height: h,
  }
}

/** Rasterise an exported SVG to a PNG blob at `scale` pixels per world unit. */
export const svgToPng = async (svg: string, width: number, height: number, scale = 2): Promise<Blob> => {
  const max = 8192
  const s = Math.min(scale, max / width, max / height)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * s))
    canvas.height = Math.max(1, Math.round(height * s))
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
