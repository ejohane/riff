/**
 * Deciding what pasted or dropped things become. Pure functions, so the
 * rules can be tested without a browser.
 */

export type FileKind = 'image' | 'pdf' | 'media' | 'text' | 'file'

const TEXT_EXT = /\.(md|markdown|mdown|txt|text)$/i
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i
const MEDIA_EXT = /\.(mp4|m4v|webm|ogv|mov|mp3|m4a|wav|ogg|oga|flac|aac|opus)$/i

/** The largest text file that becomes a document instead of a file card. */
export const MAX_TEXT_DOC = 512 * 1024

export const fileKind = (name: string, mime: string, size: number): FileKind => {
  const m = (mime || '').toLowerCase()
  if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (m.startsWith('image/') || (!m && IMAGE_EXT.test(name))) return 'image'
  if (m.startsWith('video/') || m.startsWith('audio/') || (!m && MEDIA_EXT.test(name))) return 'media'
  if ((m === 'text/plain' || m === 'text/markdown' || m === 'text/x-markdown' || TEXT_EXT.test(name)) && size <= MAX_TEXT_DOC) return 'text'
  return 'file'
}

/** A guess at the type of a file the system didn't label. */
export const mimeFor = (name: string, mime: string) => {
  if (mime) return mime
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  const known: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
    pdf: 'application/pdf', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/opus',
    md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain',
  }
  return known[ext] ?? 'application/octet-stream'
}

/** Short text becomes a sticky note; anything longer, or with structure, becomes a document. */
export const textKind = (text: string): 'note' | 'doc' => {
  const t = text.trim()
  const lines = t.split(/\r?\n/).filter((l) => l.trim())
  const structured = /^(#{1,6}\s|\s*[-*]\s|\s*\d+[.)]\s)/m.test(t)
  return t.length <= 280 && lines.length <= 4 && !(structured && lines.length > 1) ? 'note' : 'doc'
}

export interface Size {
  w: number
  h: number
}

/** Fit a picture's own size inside a box, never growing it. */
export const fitSize = (w: number, h: number, maxW: number, maxH: number): Size => {
  if (!(w > 0 && h > 0)) return { w: maxW, h: (maxW * 3) / 4 }
  const k = Math.min(1, maxW / w, maxH / h)
  return { w: Math.round(w * k), h: Math.round(h * k) }
}

/**
 * Lay out several new items around a point: left to right in rows, the
 * group centred on the point, but never starting more than `maxUp` above
 * it, so the top of a tall PDF stays where you dropped it. Sizes and the
 * result are in board units.
 */
export const layoutAround = (sizes: Size[], at: { x: number; y: number }, gap: number, maxRow: number, maxUp = Infinity) => {
  const rows: { items: number[]; w: number; h: number }[] = []
  let row = { items: [] as number[], w: 0, h: 0 }
  sizes.forEach((s, i) => {
    if (row.items.length && row.w + gap + s.w > maxRow) {
      rows.push(row)
      row = { items: [], w: 0, h: 0 }
    }
    row.w += (row.items.length ? gap : 0) + s.w
    row.h = Math.max(row.h, s.h)
    row.items.push(i)
  })
  if (row.items.length) rows.push(row)
  const total = rows.reduce((a, r) => a + r.h, 0) + gap * Math.max(0, rows.length - 1)
  const out: { x: number; y: number }[] = new Array(sizes.length)
  let y = at.y - Math.min(total / 2, maxUp)
  for (const r of rows) {
    let x = at.x - r.w / 2
    for (const i of r.items) {
      // In a row, items share their middle line, unless one is too tall to centre.
      const mid = rows.length === 1 && r.h / 2 <= maxUp ? at.y - sizes[i].h / 2 : y
      out[i] = { x, y: mid }
      x += sizes[i].w + gap
    }
    y += r.h + gap
  }
  return out
}
