import { signal } from '@preact/signals-core'
import { linkUi, docKeysUsed, type LinkPick } from '../../doc/shared'
import { attrOn, insertText, isLink, marksAt, markOn, MARKS, normalize, plainOf, RUN_SIZES, setAttr, toggleMark, type AttrKey, type Attrs, type Mark, type Marks, type RunSize, type TextRun } from '../../core/richText'

/**
 * Editable rich text for labels, notes and text items. The DOM is drawn from
 * runs (see core/richText) and read back into runs after every edit, so the
 * board always holds the truth and undo, saving and agents just work.
 *
 * Typing is left to the browser; formatting, Enter, paste and undo go
 * through the runs, so the DOM never drifts into something we can't read.
 */

const TAGS: [Mark, string][] = [
  ['b', 'strong'],
  ['i', 'em'],
  ['u', 'u'],
  ['s', 's'],
  ['code', 'code'],
  ['hl', 'mark'],
]

/** Draw runs into `el`. A trailing newline gets a <br> so its empty line shows. */
export const renderRuns = (el: HTMLElement, runs: readonly TextRun[]) => {
  el.textContent = ''
  for (const r of runs) {
    let node: Node = document.createTextNode(r.t)
    for (let k = TAGS.length - 1; k >= 0; k--) {
      const [m, tag] = TAGS[k]
      if (!r[m]) continue
      const w = document.createElement(tag)
      w.append(node)
      node = w
    }
    if (r.link) {
      const a = document.createElement('a')
      a.href = r.link
      a.append(node)
      node = a
    }
    // Size and colour wrap the rest. Sizes are relative (em), so they follow the item's own size.
    if (r.size || r.color) {
      const w = document.createElement('span')
      if (r.size) {
        w.dataset.size = r.size
        w.style.fontSize = RUN_SIZES[r.size] + 'em'
      }
      if (r.color) {
        w.dataset.color = r.color
        w.style.color = r.color
      }
      w.append(node)
      node = w
    }
    el.append(node)
  }
  if (runs.length && runs[runs.length - 1].t.endsWith('\n')) {
    const br = document.createElement('br')
    br.dataset.tail = ''
    el.append(br)
  }
}

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, '0')
/** '#rrggbb' from whatever colour a browser wrote (rgb(), a name, hex). */
const toHex = (c: string): string | undefined => {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(c)
  if (m) return '#' + hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3])
  return c || undefined
}

/** The nearest named size for a size a browser wrote in pixels, relative to the box's own. */
const sizeFromPx = (px: number, base: number): RunSize | undefined => {
  if (!px || !base) return undefined
  const k = px / base
  let best: RunSize | undefined
  let d = Math.abs(k - 1)
  for (const [name, v] of Object.entries(RUN_SIZES) as [RunSize, number][]) if (Math.abs(k - v) < d) (best = name), (d = Math.abs(k - v))
  return best
}

/** Marks that an element adds, by tag or by inline style (what browsers sometimes write). */
const marksOfElement = (e: HTMLElement, base: number): Marks => {
  const m: Marks = {}
  // Ours: data-size and data-color.
  const ds = e.dataset.size
  if (ds && ds in RUN_SIZES) m.size = ds as RunSize
  if (e.dataset.color) m.color = e.dataset.color
  else if (e.tagName === 'FONT' && e.getAttribute('color')) m.color = toHex(e.getAttribute('color')!)
  else if (e.style?.color) m.color = toHex(e.style.color)
  if (!ds && e.style?.fontSize) {
    const fs = e.style.fontSize
    const px = fs.endsWith('em') ? parseFloat(fs) * base : parseFloat(fs)
    const size = sizeFromPx(px, base)
    if (size) m.size = size
  }
  const tag = e.tagName
  if (tag === 'B' || tag === 'STRONG') m.b = true
  if (tag === 'I' || tag === 'EM') m.i = true
  if (tag === 'U' || tag === 'INS') m.u = true
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') m.s = true
  if (tag === 'CODE') m.code = true
  if (tag === 'MARK') m.hl = true
  if (tag === 'A' && isLink(e.getAttribute('href'))) m.link = e.getAttribute('href')!
  const st = e.style
  if (st) {
    const w = st.fontWeight
    if (w === 'bold' || Number(w) >= 600) m.b = true
    if (st.fontStyle === 'italic') m.i = true
    const d = st.textDecorationLine || st.textDecoration
    if (d?.includes('underline')) m.u = true
    if (d?.includes('line-through')) m.s = true
  }
  return m
}

const BLOCK = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'PRE'])

type Seg = { node: Node; start: number; len: number; kind: 'text' | 'br' | 'block' }

/** Read the DOM back: runs plus where each piece of text sits, for caret maths. */
const scan = (root: HTMLElement) => {
  const base = parseFloat(getComputedStyle(root).fontSize) || 16
  const runs: TextRun[] = []
  const segs: Seg[] = []
  let pos = 0
  const push = (t: string, marks: Marks, node: Node, kind: Seg['kind']) => {
    runs.push({ t, ...marks })
    segs.push({ node, start: pos, len: t.length, kind })
    pos += t.length
  }
  const walk = (n: Node, marks: Marks) => {
    for (const c of n.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) {
        const t = (c as Text).data
        if (t) push(t, marks, c, 'text')
      } else if (c instanceof HTMLElement) {
        if (c.tagName === 'BR') {
          push('\n', marks, c, 'br')
          continue
        }
        // A browser's own block (Enter in some cases, pasted HTML) starts a new line.
        if (BLOCK.has(c.tagName) && pos > 0 && !runs[runs.length - 1].t.endsWith('\n')) push('\n', marks, c, 'block')
        walk(c, { ...marks, ...marksOfElement(c, base) })
      }
    }
  }
  walk(root, {})
  // The last <br> only holds an empty last line open (ours, or the browser's in an empty box).
  const last = segs[segs.length - 1]
  if (last?.kind === 'br') {
    const atEnd = last.node === lastLeaf(root)
    if (atEnd) {
      segs.pop()
      runs.pop()
      pos--
    }
  }
  return { runs: normalize(runs), segs, length: pos }
}

const lastLeaf = (root: Node): Node | null => {
  let n: Node | null = root.lastChild
  while (n && n.lastChild && n.nodeType === Node.ELEMENT_NODE && (n as Element).tagName !== 'BR') n = n.lastChild
  return n
}

/** Character position of a DOM point inside root. */
const posOf = (root: HTMLElement, segs: Seg[], node: Node, offset: number, length: number): number => {
  if (!root.contains(node)) return length
  const r = document.createRange()
  r.setStart(node, offset)
  let p = 0
  for (const s of segs) {
    if (s.node === node && s.kind === 'text') return s.start + Math.min(offset, s.len)
    // The point just after this piece.
    let after: [Node, number]
    if (s.kind === 'text') after = [s.node, s.len]
    else if (s.kind === 'br') after = [s.node.parentNode!, [...s.node.parentNode!.childNodes].indexOf(s.node as ChildNode) + 1]
    else after = [s.node, 0]
    if (r.comparePoint(after[0], after[1]) <= 0) p = s.start + s.len
    else break
  }
  return p
}

/** DOM point for a character position. At a boundary it sits at the end of the piece before, so typing there takes that piece's marks. */
const pointAt = (root: HTMLElement, segs: Seg[], p: number): [Node, number] => {
  let best: [Node, number] | null = null
  for (const s of segs) {
    if (p < s.start) break
    if (s.kind === 'text' && p <= s.start + s.len) return [s.node, p - s.start]
    if (s.kind !== 'text' && p === s.start + s.len) {
      const parent = s.node.parentNode!
      best = s.kind === 'br' ? [parent, [...parent.childNodes].indexOf(s.node as ChildNode) + 1] : [s.node, 0]
    }
  }
  return best ?? [root, p === 0 ? 0 : root.childNodes.length]
}

/** The rich text being edited right now, for the format bar and shortcuts. */
export const activeRich = signal<RichText | null>(null)
/** Bumps whenever the active editor's selection or marks change. */
export const richTick = signal(0)
// peek, not value: bumping from inside someone's effect mustn't subscribe it.
const bump = () => (richTick.value = richTick.peek() + 1)

let selWatcher = false
const watchSelection = () => {
  if (selWatcher) return
  selWatcher = true
  document.addEventListener('selectionchange', () => {
    const r = activeRich.peek()
    if (r) r.selectionMoved()
  })
}

export interface RichHost {
  /** Plain text only (board titles): formatting is turned off. */
  plain?: boolean
  /** The text changed: store it. */
  change(text: string, runs: TextRun[]): void
  /** Undo or redo on the board, then return what the item now holds. */
  history(redo: boolean): TextRun[] | null
}

export class RichText {
  runs: TextRun[] = []
  private editing = false
  private drawn = false
  /** Marks picked with nothing selected: they apply to what you type next. */
  private pending: { at: number; marks: Marks } | null = null

  constructor(
    readonly el: HTMLElement,
    private host: RichHost,
  ) {
    watchSelection()
    el.spellcheck = false
    el.addEventListener('input', () => {
      if (!this.editing) return
      this.runs = scan(el).runs
      this.host.change(plainOf(this.runs), this.runs)
      bump()
      this.watchLink()
    })
    el.addEventListener('beforeinput', (e) => this.beforeInput(e))
    el.addEventListener('keydown', (e) => this.keydown(e))
    el.addEventListener('paste', (e) => {
      if (!this.editing) return
      e.preventDefault()
      e.stopPropagation()
      const t = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
      if (t) this.replaceSelection(t)
    })
    el.addEventListener('drop', (e) => {
      if (this.editing) e.preventDefault()
    })
  }

  get text() {
    return plainOf(this.runs)
  }

  get isEditing() {
    return this.editing
  }

  /** Show these runs (ignored while editing: the person's typing wins). */
  set(runs: TextRun[]) {
    if (this.editing) return
    if (this.drawn && JSON.stringify(runs) === JSON.stringify(this.runs)) return
    this.drawn = true
    this.runs = runs
    renderRuns(this.el, runs)
  }

  setEditing(on: boolean, caret: 'all' | 'end' = 'all') {
    this.editing = on
    this.pending = null
    if (!on && this.linking) this.endLink()
    this.el.contentEditable = on ? 'true' : 'false'
    if (on) {
      renderRuns(this.el, this.runs)
      this.el.focus({ preventScroll: true })
      const sel = getSelection()
      sel?.selectAllChildren(this.el)
      if (caret === 'end') sel?.collapseToEnd()
      activeRich.value = this
    } else {
      if (activeRich.peek() === this) activeRich.value = null
      // Leave a tidy DOM behind, whatever the browser made while typing.
      renderRuns(this.el, this.runs)
    }
    bump()
  }

  /** Current selection as character offsets, or null when it isn't in here. */
  selection(): { start: number; end: number } | null {
    const sel = getSelection()
    if (!sel || !sel.rangeCount) return null
    const r = sel.getRangeAt(0)
    if (!this.el.contains(r.startContainer) && r.startContainer !== this.el) return null
    const { segs, length } = scan(this.el)
    const a = posOf(this.el, segs, r.startContainer, r.startOffset, length)
    const b = posOf(this.el, segs, r.endContainer, r.endOffset, length)
    return { start: Math.min(a, b), end: Math.max(a, b) }
  }

  select(start: number, end = start) {
    const { segs } = scan(this.el)
    const [an, ao] = pointAt(this.el, segs, start)
    const [bn, bo] = pointAt(this.el, segs, end)
    const sel = getSelection()
    if (!sel) return
    const r = document.createRange()
    r.setStart(an, ao)
    r.setEnd(bn, bo)
    sel.removeAllRanges()
    sel.addRange(r)
  }

  /** Is `mark` on for the selection (or for the next thing typed)? */
  isOn(mark: Mark): boolean {
    const s = this.selection() ?? { start: this.text.length, end: this.text.length }
    if (s.start === s.end && this.pending?.at === s.start) return !!this.pending.marks[mark]
    return markOn(this.runs, mark, s.start, s.end)
  }

  /** Bold, italic and the rest: on the selection, or on what you type next. */
  get canFormat() {
    return !this.host.plain
  }

  toggle(mark: Mark) {
    if (!this.editing || this.host.plain) return
    const s = this.selection() ?? { start: this.text.length, end: this.text.length }
    if (s.start === s.end) {
      const base = this.pending?.at === s.start ? this.pending.marks : marksAt(this.runs, s.start)
      const marks = { ...base }
      if (marks[mark]) delete marks[mark]
      else marks[mark] = true
      this.pending = { at: s.start, marks }
      bump()
      return
    }
    this.commit(toggleMark(this.runs, mark, s.start, s.end), s.start, s.end)
  }

  /** The size or colour of the selection (or of what you type next); null when it is mixed. */
  attr<K extends AttrKey>(key: K): Attrs[K] | null {
    const s = this.selection() ?? { start: this.text.length, end: this.text.length }
    if (s.start === s.end && this.pending?.at === s.start) return this.pending.marks[key]
    return attrOn(this.runs, key, s.start, s.end)
  }

  /** Give the selected words a size or colour (undefined: the item's own), or what you type next. */
  setAttr<K extends AttrKey>(key: K, value: Attrs[K] | undefined) {
    if (!this.editing || this.host.plain) return
    const s = this.selection() ?? { start: this.text.length, end: this.text.length }
    if (s.start === s.end) {
      const marks: Marks = { ...(this.pending?.at === s.start ? this.pending.marks : marksAt(this.runs, s.start)) }
      if (value === undefined) delete marks[key]
      else marks[key] = value
      this.pending = { at: s.start, marks }
      bump()
      return
    }
    this.commit(setAttr(this.runs, key, value, s.start, s.end), s.start, s.end)
  }

  selectionMoved() {
    if (this.pending) {
      const s = this.selection()
      if (!s || s.start !== s.end || s.start !== this.pending.at) this.pending = null
    }
    bump()
  }

  private commit(runs: TextRun[], selStart: number, selEnd: number) {
    this.runs = runs
    renderRuns(this.el, runs)
    this.select(selStart, selEnd)
    this.host.change(plainOf(runs), runs)
    bump()
  }

  private replaceSelection(t: string) {
    const s = this.selection() ?? { start: this.text.length, end: this.text.length }
    // A new line carries no marks of its own; typed and pasted text takes those around it.
    const marks = this.pending?.at === s.start ? this.pending.marks : t === '\n' ? {} : marksAt(this.runs, s.start)
    this.pending = null
    const at = s.start + t.length
    this.commit(insertText(this.runs, s.start, s.end, t, marks), at, at)
  }

  // ---- [[ : link to something on any board

  /** Where the [[ being typed starts. */
  private linking: number | null = null
  /** One the person closed with Escape: typing on doesn't bring it back. */
  private refused: number | null = null

  private endLink() {
    this.linking = null
    linkUi.menu?.close()
  }

  /** After typing: is the caret in a [[name being written? Then offer what it could be. */
  private watchLink() {
    const menu = linkUi.menu
    if (!menu || this.host.plain) return
    const s = this.selection()
    const before = s && s.start === s.end ? this.text.slice(0, s.start) : ''
    const at = before.lastIndexOf('[[')
    const typed = at < 0 ? '' : before.slice(at)
    if (at < 0 || typed.includes('\n') || typed.length > 80 || at === this.refused) {
      if (this.linking !== null) this.endLink()
      if (at < 0) this.refused = null
      return
    }
    this.linking = at
    const r = getSelection()!.getRangeAt(0).getClientRects()[0] ?? this.el.getBoundingClientRect()
    menu.update(typed.slice(2), { x: r.left, y: r.bottom, above: r.top }, this.el.closest<HTMLElement>('.riff-item')?.dataset.id ?? '', (link, name) => this.putLink(at, `[[${name}`, link))
  }

  private putLink(at: number, typed: string, link: LinkPick) {
    // Written on while the other boards answered: it may have moved.
    if (!this.text.startsWith(typed, at)) at = this.text.indexOf(typed)
    if (!this.editing || at < 0) return
    this.linking = null
    const caret = this.selection()?.start ?? 0
    const marks = marksAt(this.runs, at)
    const end = at + link.title.length
    const runs = insertText(this.runs, at, at + typed.length, link.title, { ...marks, link: link.href })
    // A space after it to write on, unless the name was closed by hand with ]].
    if (typed.endsWith(']]')) {
      const to = Math.max(end, caret + link.title.length - typed.length)
      return this.commit(runs, to, to)
    }
    const spaced = /^\s/.test(plainOf(runs).slice(end)) ? runs : insertText(runs, end, end, ' ', marks)
    this.commit(spaced, end + 1, end + 1)
  }

  private beforeInput(e: InputEvent) {
    if (!this.editing) return
    const type = e.inputType
    const fmt: Record<string, Mark> = { formatBold: 'b', formatItalic: 'i', formatUnderline: 'u', formatStrikeThrough: 's' }
    if (type in fmt) {
      e.preventDefault()
      this.toggle(fmt[type])
    } else if (type.startsWith('format')) {
      e.preventDefault()
    } else if (type === 'insertParagraph' || type === 'insertLineBreak') {
      e.preventDefault()
      this.replaceSelection('\n')
    } else if (type === 'historyUndo' || type === 'historyRedo') {
      e.preventDefault()
      this.history(type === 'historyRedo')
    } else if (type === 'insertText' && this.pending && e.data && !e.isComposing) {
      // Typing after picking a mark with nothing selected.
      e.preventDefault()
      this.replaceSelection(e.data)
    } else if (type === 'insertText' && e.data && !e.isComposing && this.afterLink()) {
      e.preventDefault()
      this.replaceSelection(e.data)
      this.watchLink()
    } else if (type === 'insertFromDrop') {
      e.preventDefault()
    }
  }

  /** Is the caret at the end of a link? The browser would type into it; Riff types after it. */
  private afterLink() {
    const s = this.selection()
    if (!s || s.start !== s.end || !s.start) return false
    let pos = 0
    for (const r of this.runs) if ((pos += r.t.length) >= s.start) return !!r.link && pos === s.start && !marksAt(this.runs, pos).link
    return false
  }

  private history(redo: boolean) {
    const s = this.selection()
    const runs = this.host.history(redo)
    if (!runs) return
    this.runs = runs
    renderRuns(this.el, runs)
    const n = this.text.length
    this.select(Math.min(s?.start ?? n, n), Math.min(s?.end ?? n, n))
    bump()
  }

  private keydown(e: KeyboardEvent) {
    if (!this.editing || e.isComposing) return
    if (this.linking !== null && linkUi.menu?.key(e)) {
      if (e.key === 'Escape') this.refused = this.linking
      docKeysUsed.add(e)
      e.preventDefault()
      e.stopPropagation()
      return
    }
    const mod = e.metaKey || e.ctrlKey
    if (!mod || e.altKey) return
    const step = sizeStep(e)
    if (step) {
      e.preventDefault()
      e.stopPropagation()
      const order: (RunSize | undefined)[] = ['S', undefined, 'L', 'XL']
      const cur = this.attr('size')
      const i = order.indexOf(cur === null ? undefined : cur)
      this.setAttr('size', order[Math.max(0, Math.min(order.length - 1, i + step))])
      return
    }
    const mark = shortcutMark(e)
    if (mark) {
      e.preventDefault()
      e.stopPropagation()
      this.toggle(mark)
    } else if (e.code === 'KeyZ' || e.code === 'KeyY') {
      e.preventDefault()
      e.stopPropagation()
      this.history(e.code === 'KeyY' || e.shiftKey)
    }
  }
}

/** The editor shortcuts, the same as in documents. */
export const shortcutMark = (e: KeyboardEvent): Mark | null => {
  const mod = e.metaKey || e.ctrlKey
  if (!mod || e.altKey) return null
  if (!e.shiftKey) {
    if (e.code === 'KeyB') return 'b'
    if (e.code === 'KeyI') return 'i'
    if (e.code === 'KeyU') return 'u'
    if (e.code === 'KeyE') return 'code'
  } else {
    if (e.code === 'KeyS' || e.code === 'KeyX') return 's'
    if (e.code === 'KeyH') return 'hl'
  }
  return null
}

/** Shift+Cmd+. and Shift+Cmd+, : a size bigger or smaller. */
export const sizeStep = (e: KeyboardEvent): 1 | -1 | 0 => {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return 0
  return e.code === 'Period' ? 1 : e.code === 'Comma' ? -1 : 0
}

export const SHORTCUTS: Record<Mark, string> = {
  b: 'Cmd+B',
  i: 'Cmd+I',
  u: 'Cmd+U',
  s: 'Shift+Cmd+S',
  code: 'Cmd+E',
  hl: 'Shift+Cmd+H',
}

export { MARKS }
