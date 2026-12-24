/**
 * Rich text for the text that sits on the board: shape labels, sticky notes,
 * text items and arrow labels. (Documents have their own editor.)
 *
 * An item keeps its plain `text`, which search, export, agents and older
 * files all read, and may add `runs`: the same characters split into pieces
 * that share a set of marks. `runs` only counts while its characters are
 * exactly `text`; anything else (an older Riff, an agent that only sets
 * `text`) simply shows plain text. Everything here is pure.
 */

export const MARKS = ['b', 'i', 'u', 's', 'code', 'hl'] as const
export type Mark = (typeof MARKS)[number]
/** Sizes relative to the item's own text size (M, the item's size, is no size at all). */
export const RUN_SIZES = { S: 0.75, L: 1.4, XL: 2 } as const
export type RunSize = keyof typeof RUN_SIZES
export const isRunSize = (v: unknown): v is RunSize => typeof v === 'string' && v in RUN_SIZES
/** Values a run can carry besides on/off marks: its size, its colour (a hex colour), and where it links to. */
export type Attrs = { size?: RunSize; color?: string; link?: string }
/** What a link in text may point to: a thing in Riff (riff://board/id), a web page or a mail address. Never a script. */
export const isLink = (v: unknown): v is string => typeof v === 'string' && /^(riff:\/\/|https?:\/\/|mailto:)\S+$/i.test(v)
export type Marks = Partial<Record<Mark, true>> & Attrs
export type TextRun = { t: string } & Marks
export type AttrKey = keyof Attrs

export const MARK_NAMES: Record<Mark, string> = {
  b: 'Bold',
  i: 'Italic',
  u: 'Underline',
  s: 'Strikethrough',
  code: 'Code',
  hl: 'Highlight',
}

export const plainOf = (runs: readonly TextRun[]) => runs.map((r) => r.t).join('')

const marksOf = (r: Marks): Marks => {
  const m: Marks = {}
  for (const k of MARKS) if (r[k]) m[k] = true
  if (isRunSize(r.size)) m.size = r.size
  if (r.color) m.color = r.color
  if (isLink(r.link)) m.link = r.link
  return m
}

const sameMarks = (a: Marks, b: Marks) => MARKS.every((k) => !!a[k] === !!b[k]) && a.size === b.size && a.color === b.color && a.link === b.link

export const hasMarks = (r: Marks) => MARKS.some((k) => r[k]) || !!r.size || !!r.color || !!r.link

/** The value of `key` all of [start, end) shares; null when it is mixed. An empty range asks about where typing goes. */
export const attrOn = <K extends AttrKey>(runs: readonly TextRun[], key: K, start: number, end: number): Attrs[K] | null => {
  if (start === end) return marksAt(runs, start)[key]
  let pos = 0
  let seen = false
  let v: Attrs[K] | undefined
  for (const r of runs) {
    const a = pos
    const b = pos + r.t.length
    pos = b
    if (b <= start || a >= end) continue
    if (!seen) {
      v = r[key]
      seen = true
    } else if (r[key] !== v) return null
  }
  return v
}

/** Set (or with undefined, clear) a size or colour on [start, end). */
export const setAttr = <K extends AttrKey>(runs: readonly TextRun[], key: K, value: Attrs[K] | undefined, start: number, end: number): TextRun[] => {
  if (start >= end) return normalize(runs)
  const out = runs.map((r) => ({ ...r }))
  const i = splitAt(out, start)
  const j = splitAt(out, end)
  for (let k = i; k < j; k++) {
    const o = out[k] as Attrs
    if (value === undefined) delete o[key]
    else o[key] = value
  }
  return normalize(out)
}

/** Clear a size or colour everywhere (when the whole item gets one). */
export const clearAttr = (runs: readonly TextRun[], key: AttrKey): TextRun[] => normalize(runs.map((r) => { const c = { ...r }; delete c[key]; return c }))

/** The biggest relative size in runs (1 when none is bigger). */
export const maxScale = (runs: readonly TextRun[]) => runs.reduce((m, r) => Math.max(m, r.size ? RUN_SIZES[r.size] : 1), 1)

/** Merge neighbours with the same marks and drop empty pieces. */
export const normalize = (runs: readonly TextRun[]): TextRun[] => {
  const out: TextRun[] = []
  for (const r of runs) {
    if (!r.t) continue
    const last = out[out.length - 1]
    if (last && sameMarks(last, r)) last.t += r.t
    else out.push({ t: r.t, ...marksOf(r) })
  }
  return out
}

/** Does this text have any formatting at all? */
export const isFormatted = (runs: readonly TextRun[] | null | undefined) => !!runs && runs.some(hasMarks)

/** The runs an item shows: its own when they still match its text, else plain text. */
export const runsOf = (item: { text?: string; runs?: readonly TextRun[] | null }): TextRun[] => {
  const text = item.text ?? ''
  const r = item.runs
  if (r && r.length && plainOf(r) === text) return normalize(r)
  return text ? [{ t: text }] : []
}

/** What to store: runs only when there is formatting to keep. */
export const storedRuns = (runs: readonly TextRun[]): TextRun[] | null => {
  const n = normalize(runs)
  return isFormatted(n) ? n : null
}

/** Split runs so that `at` falls on a boundary; returns the index of the piece starting there. */
const splitAt = (runs: TextRun[], at: number): number => {
  let pos = 0
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i]
    if (at === pos) return i
    if (at < pos + r.t.length) {
      const k = at - pos
      runs.splice(i, 1, { ...r, t: r.t.slice(0, k) }, { ...r, t: r.t.slice(k) })
      return i + 1
    }
    pos += r.t.length
  }
  return runs.length
}

/** Do all characters in [start, end) carry `mark`? An empty range asks about the character before it. */
export const markOn = (runs: readonly TextRun[], mark: Mark, start: number, end: number): boolean => {
  if (start === end) return !!marksAt(runs, start)[mark]
  let pos = 0
  let any = false
  for (const r of runs) {
    const a = pos
    const b = pos + r.t.length
    pos = b
    if (b <= start || a >= end) continue
    any = true
    if (!r[mark]) return false
  }
  return any
}

/** Marks that typing at `at` picks up: those of the character before it (or after, at the start). A link only grows from inside. */
export const marksAt = (runs: readonly TextRun[], at: number): Marks => {
  const free = (r: Marks) => {
    const m = marksOf(r)
    delete m.link
    return m
  }
  let pos = 0
  for (const [i, r] of runs.entries()) {
    const b = pos + r.t.length
    if (at > pos && at < b) return marksOf(r)
    if (at > pos && at === b) return r.link && runs[i + 1]?.link === r.link ? marksOf(r) : free(r)
    pos = b
  }
  return runs.length && at === 0 ? free(runs[0]) : {}
}

/** Set or clear `mark` on [start, end). */
export const setMark = (runs: readonly TextRun[], mark: Mark, on: boolean, start: number, end: number): TextRun[] => {
  if (start >= end) return normalize(runs)
  const out = runs.map((r) => ({ ...r }))
  const i = splitAt(out, start)
  const j = splitAt(out, end)
  for (let k = i; k < j; k++) {
    if (on) out[k][mark] = true
    else delete out[k][mark]
    // Code is plain code: no highlight inside it, and the reverse.
    if (on && mark === 'code') delete out[k].hl
    if (on && mark === 'hl') delete out[k].code
  }
  return normalize(out)
}

/** Toggle like any editor: off if the whole range already has it, else on. */
export const toggleMark = (runs: readonly TextRun[], mark: Mark, start: number, end: number) =>
  setMark(runs, mark, !markOn(runs, mark, start, end), start, end)

/** Replace [start, end) with `text` carrying `marks`. */
export const insertText = (runs: readonly TextRun[], start: number, end: number, text: string, marks: Marks): TextRun[] => {
  const out = runs.map((r) => ({ ...r }))
  const i = splitAt(out, start)
  const j = splitAt(out, end)
  out.splice(i, j - i, { t: text, ...marks })
  return normalize(out)
}

// ---- Inline markdown, for agents: **bold** _italic_ <u>underline</u> ~~strike~~ `code` ==highlight==
// [words](riff://board/id) or a web address, and, for size and colour, <span size="L" color="#e5484d">…</span> (sizes S, L, XL; M is the item's own).

const OPEN: [string, Mark][] = [
  ['**', 'b'],
  ['~~', 's'],
  ['==', 'hl'],
  ['<u>', 'u'],
  ['*', 'i'],
  ['_', 'i'],
]
const CLOSE: Record<string, string> = { '<u>': '</u>' }
const LINK = /^\[((?:\\.|[^[\]\\\n])+)\]\(((?:riff:\/\/|https?:\/\/|mailto:)[^\s)]+)\)/i
const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Read inline markdown into runs. Markers without a partner are kept as typed. */
export const fromMarkdown = (md: string): TextRun[] => {
  const runs: TextRun[] = []
  const marks: Marks = {}
  // Which marker opened each mark, so `*a*` and `_a_` close themselves only.
  const openedBy: Partial<Record<Mark, string>> = {}
  let spanOpen = false
  let buf = ''
  const flush = () => {
    if (buf) runs.push({ t: buf, ...marks })
    buf = ''
  }
  let i = 0
  while (i < md.length) {
    const c = md[i]
    if (c === '\\' && i + 1 < md.length && /[\\*_~=`<[\]]/.test(md[i + 1])) {
      buf += md[i + 1]
      i += 2
      continue
    }
    if (c === '`') {
      const close = md.indexOf('`', i + 1)
      if (close > i + 1) {
        flush()
        runs.push({ t: md.slice(i + 1, close), ...marks, code: true })
        i = close + 1
        continue
      }
    }
    const link = c === '[' && !marks.link ? LINK.exec(md.slice(i)) : null
    if (link) {
      flush()
      for (const r of fromMarkdown(link[1])) runs.push({ ...marks, ...r, link: link[2] })
      i += link[0].length
      continue
    }
    // Size and colour: <span size="L" color="red">…</span>, one at a time.
    if (spanOpen && md.startsWith('</span>', i)) {
      flush()
      delete marks.size
      delete marks.color
      spanOpen = false
      i += 7
      continue
    }
    if (!spanOpen && /^<span[\s>]/.test(md.slice(i, i + 6))) {
      const gt = md.indexOf('>', i)
      if (gt > 0 && md.indexOf('</span>', gt) > 0) {
        const attrs = Object.fromEntries([...md.slice(i + 5, gt).matchAll(/(\w+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2].trim()]))
        flush()
        const size = String(attrs.size ?? '').toUpperCase()
        if (isRunSize(size)) marks.size = size
        if (attrs.color) marks.color = attrs.color
        spanOpen = true
        i = gt + 1
        continue
      }
    }
    let matched = false
    // Closing a mark that is open.
    for (const m of MARKS) {
      const tok = openedBy[m]
      if (!tok) continue
      const close = CLOSE[tok] ?? tok
      if (!md.startsWith(close, i)) continue
      if (tok === '_' && word(md[i + close.length])) continue
      flush()
      delete marks[m]
      delete openedBy[m]
      i += close.length
      matched = true
      break
    }
    if (matched) continue
    for (const [tok, m] of OPEN) {
      if (marks[m] || !md.startsWith(tok, i)) continue
      if (tok === '_' && word(md[i - 1])) continue
      const after = md[i + tok.length]
      if (!after || /\s/.test(after)) continue
      // Only open when the matching close comes later on.
      const close = CLOSE[tok] ?? tok
      let at = md.indexOf(close, i + tok.length + 1)
      if (tok === '*') while (at >= 0 && md.startsWith('**', at)) at = md.indexOf('*', at + 2)
      if (at < 0) continue
      flush()
      marks[m] = true
      openedBy[m] = tok
      i += tok.length
      matched = true
      break
    }
    if (matched) continue
    buf += c
    i++
  }
  flush()
  return normalize(runs)
}

const escapeMd = (t: string) => t.replace(/[\\*_~=`]|\[(?=[^\]\n]*\]\()/g, (c) => '\\' + c).replace(/<(?=\/?(?:u>|span[\s>]))/g, '\\<')

/** Write runs as inline markdown (the inverse of fromMarkdown). A link of several styles stays one link. */
export const toMarkdown = (runs: readonly TextRun[]): string => {
  const all = normalize(runs)
  let out = ''
  for (let i = 0; i < all.length; ) {
    const { link } = all[i]
    let inner = ''
    do inner += pieceMd(all[i++])
    while (link && all[i]?.link === link)
    out += link ? `[${inner}](${link})` : inner
  }
  return out
}

const pieceMd = (r: TextRun) => {
  // Code can't hold a backtick; fall back to plain escaped text for those.
  if (r.code) return wrap(r.t.includes('`') ? escapeMd(r.t) : '`' + r.t + '`', r, true)
  return wrap(r.link ? r.t.split(/([[\]])/).map((x) => (x === '[' || x === ']' ? '\\' + x : escapeMd(x))).join('') : escapeMd(r.t), r, false)
}

const wrap = (inner: string, r: Marks, code: boolean) => {
  // Keep spaces outside the markers, so "**bold **" never happens.
  const lead = code ? '' : inner.match(/^\s*/)![0]
  const rest = inner.slice(lead.length)
  const trail = code ? '' : rest.match(/\s*$/)![0]
  let core = rest.slice(0, rest.length - trail.length)
  if (!core) return inner
  if (r.hl && !code) core = `==${core}==`
  if (r.s) core = `~~${core}~~`
  if (r.u) core = `<u>${core}</u>`
  if (r.i) core = `_${core}_`
  if (r.b) core = `**${core}**`
  if (r.size || r.color) core = `<span${r.size ? ` size="${r.size}"` : ''}${r.color ? ` color="${r.color}"` : ''}>${core}</span>`
  return lead + core + trail
}
