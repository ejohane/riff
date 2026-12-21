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
export type Marks = Partial<Record<Mark, true>>
export type TextRun = { t: string } & Marks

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
  return m
}

const sameMarks = (a: Marks, b: Marks) => MARKS.every((k) => !!a[k] === !!b[k])

export const hasMarks = (r: Marks) => MARKS.some((k) => r[k])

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

/** Marks that typing at `at` picks up: those of the character before it (or after, at the start). */
export const marksAt = (runs: readonly TextRun[], at: number): Marks => {
  let pos = 0
  for (const r of runs) {
    const b = pos + r.t.length
    if (at > pos && at <= b) return marksOf(r)
    pos = b
  }
  return runs.length && at === 0 ? marksOf(runs[0]) : {}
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

const OPEN: [string, Mark][] = [
  ['**', 'b'],
  ['~~', 's'],
  ['==', 'hl'],
  ['<u>', 'u'],
  ['*', 'i'],
  ['_', 'i'],
]
const CLOSE: Record<string, string> = { '<u>': '</u>' }
const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Read inline markdown into runs. Markers without a partner are kept as typed. */
export const fromMarkdown = (md: string): TextRun[] => {
  const runs: TextRun[] = []
  const marks: Marks = {}
  // Which marker opened each mark, so `*a*` and `_a_` close themselves only.
  const openedBy: Partial<Record<Mark, string>> = {}
  let buf = ''
  const flush = () => {
    if (buf) runs.push({ t: buf, ...marks })
    buf = ''
  }
  let i = 0
  while (i < md.length) {
    const c = md[i]
    if (c === '\\' && i + 1 < md.length && /[\\*_~=`<]/.test(md[i + 1])) {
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

const escapeMd = (t: string) => t.replace(/[\\*_~=`]/g, (c) => '\\' + c).replace(/<(\/?u>)/g, '\\<$1')

/** Write runs as inline markdown (the inverse of fromMarkdown). */
export const toMarkdown = (runs: readonly TextRun[]): string =>
  normalize(runs)
    .map((r) => {
      if (r.code) {
        // Code can't hold a backtick; fall back to plain escaped text for those.
        const inner = r.t.includes('`') ? escapeMd(r.t) : '`' + r.t + '`'
        return wrap(inner, r, true)
      }
      return wrap(escapeMd(r.t), r, false)
    })
    .join('')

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
  return lead + core + trail
}
