import { effect } from '@preact/signals-core'
import type { Editor } from '@tiptap/core'
import type { App } from '../app'
import { DOC_BLOCKS, DOC_ICONS, type DocBlock } from '../doc/blocks'
import { runBlock } from '../doc/blocks'
import { blockMenu } from '../doc/menu'
import { CODE_LANGUAGES, LANG_ALIASES, docEditors, docEditorsChanged, docUi, linkUi } from '../doc/shared'

type Btn = { el: HTMLButtonElement; active?: (e: Editor) => boolean; enabled?: (e: Editor) => boolean }

/**
 * The format bar for the document being edited. It takes the style bar's
 * place above the toolbar, in screen space, so it stays the same size however
 * far you are zoomed in. Also owns the link editor and the link card.
 */
export class DocBar {
  readonly el: HTMLDivElement
  private editor: Editor | null = null
  private btns: Btn[] = []
  private blockBtn!: HTMLButtonElement
  private tableGroup!: HTMLDivElement
  private codeGroup!: HTMLDivElement
  private langSelect!: HTMLSelectElement
  private linkPop: HTMLDivElement
  private linkInput: HTMLInputElement
  private linkCard: HTMLDivElement
  private queued = false
  private docId: string | null = null
  /** The riff:// link the card names now. */
  private named = ''
  private off: (() => void) | null = null

  constructor(
    private container: HTMLElement,
    app: App,
  ) {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-docbar'
    el.dataset.testid = 'doc-bar'
    el.hidden = true
    // Buttons must not take focus from the text.
    el.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault()
    })
    el.addEventListener('pointerdown', (e) => e.stopPropagation())
    el.addEventListener('dblclick', (e) => e.stopPropagation())
    this.build()
    container.append(el)

    // Link editor: a URL field under the text.
    this.linkPop = document.createElement('div')
    this.linkPop.className = 'riff-linkpop'
    this.linkPop.dataset.testid = 'link-editor'
    this.linkPop.hidden = true
    this.linkPop.innerHTML = `<input type="text" inputmode="url" placeholder="Paste a link, or type a name on your boards" spellcheck="false" aria-label="Link address"><button type="button" class="riff-linkpop-ok">Link</button><button type="button" class="riff-linkpop-rm" title="Remove link" aria-label="Remove link">${DOC_ICONS.unlink}</button>`
    this.linkInput = this.linkPop.querySelector('input')!
    this.linkPop.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.linkPop.querySelector('.riff-linkpop-ok')!.addEventListener('click', () => this.applyLink())
    this.linkPop.querySelector('.riff-linkpop-rm')!.addEventListener('mousedown', (e) => e.preventDefault())
    this.linkPop.querySelector('.riff-linkpop-rm')!.addEventListener('click', () => {
      this.editor?.chain().focus().extendMarkRange('link').unsetLink().run()
      this.closeLink()
    })
    // Words, not an address: offer what they could be on your boards.
    this.linkInput.addEventListener('input', () => {
      const q = this.linkInput.value.trim()
      if (!q || looksLikeUrl(q)) return linkUi.menu?.close()
      const r = this.linkInput.getBoundingClientRect()
      linkUi.menu?.update(q.replaceAll(']', ''), { x: r.left, y: r.bottom + 6, above: r.top }, this.docId ?? '', (link) => this.applyLink(link.href))
    })
    this.linkInput.addEventListener('blur', () => linkUi.menu?.close())
    this.linkInput.addEventListener('keydown', (e) => {
      if (linkUi.menu?.key(e)) {
        e.preventDefault()
        e.stopPropagation()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this.applyLink()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this.closeLink()
        this.editor?.view.focus()
      }
    })
    container.append(this.linkPop)

    // Link card: where a link goes, with open, edit and remove.
    this.linkCard = document.createElement('div')
    this.linkCard.className = 'riff-linkcard'
    this.linkCard.dataset.testid = 'link-card'
    this.linkCard.hidden = true
    this.linkCard.innerHTML = `<a target="_blank" rel="noopener noreferrer"></a><button type="button" data-act="open" title="Open link" aria-label="Open link">${DOC_ICONS.open}</button><button type="button" data-act="edit">Edit</button><button type="button" data-act="unlink" title="Remove link" aria-label="Remove link">${DOC_ICONS.unlink}</button>`
    this.linkCard.addEventListener('mousedown', (e) => e.preventDefault())
    this.linkCard.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.linkCard.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act
      const ed = this.editor
      if (!ed || !act) return
      if (act === 'open' && linkHref(ed).startsWith('riff:')) docUi.follow?.(linkHref(ed))
      else if (act === 'open') window.open(linkHref(ed), '_blank', 'noopener,noreferrer')
      else if (act === 'edit') this.openLink(ed)
      else if (act === 'unlink') ed.chain().focus().extendMarkRange('link').unsetLink().run()
    })
    container.append(this.linkCard)

    docUi.openLink = (ed) => this.openLink(ed)

    effect(() => {
      const id = app.state.editing.value
      void docEditorsChanged.value
      const it = id ? app.board.get(id) : undefined
      this.docId = it?.type === 'doc' ? id : null
      this.attach(this.docId)
    })
    effect(() => {
      void app.camera.state.value
      this.schedule()
    })
  }

  private attach(id: string | null) {
    // The editor is created when the document is first shown; it exists by the time you can edit it.
    const next = id ? docEditors.get(id) ?? null : null
    if (next === this.editor) return
    this.off?.()
    this.off = null
    this.closeLink()
    blockMenu().hide()
    const ed = next
    this.editor = ed
    this.el.hidden = !ed
    this.container.classList.toggle('riff-doc-editing', !!ed)
    if (!ed) {
      this.linkCard.hidden = true
      return
    }
    const refresh = () => this.schedule()
    ed.on('transaction', refresh)
    ed.on('selectionUpdate', refresh)
    ed.on('focus', refresh)
    ed.on('blur', refresh)
    this.off = () => {
      ed.off('transaction', refresh)
      ed.off('selectionUpdate', refresh)
      ed.off('focus', refresh)
      ed.off('blur', refresh)
    }
    this.schedule()
  }

  private button(parent: HTMLElement, icon: string, title: string, testid: string, run: (e: Editor) => void, active?: (e: Editor) => boolean, enabled?: (e: Editor) => boolean) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'riff-btn'
    b.innerHTML = icon
    b.title = title
    b.setAttribute('aria-label', title.replace(/ \(.*\)$/, ''))
    b.dataset.testid = testid
    b.addEventListener('click', () => this.editor && run(this.editor))
    parent.append(b)
    this.btns.push({ el: b, active, enabled })
    return b
  }

  private group(cls = '') {
    const g = document.createElement('div')
    g.className = 'riff-group ' + cls
    this.el.append(g)
    return g
  }

  private sep() {
    const s = document.createElement('div')
    s.className = 'riff-sep'
    this.el.append(s)
    return s
  }

  private build() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
    // Which block the caret is in; click to change it.
    const g0 = this.group()
    const bb = (this.blockBtn = document.createElement('button'))
    bb.type = 'button'
    bb.className = 'riff-btn riff-docbar-block'
    bb.dataset.testid = 'doc-block-picker'
    bb.title = 'Turn into…'
    bb.addEventListener('click', () => this.openBlockPicker())
    g0.append(bb)
    this.sep()

    const g1 = this.group()
    const toggle = (mark: string) => (e: Editor) => e.chain().focus().toggleMark(mark).run()
    this.button(g1, DOC_ICONS.bold, `Bold (${mod}B)`, 'doc-bold', toggle('bold'), (e) => e.isActive('bold'))
    this.button(g1, DOC_ICONS.italic, `Italic (${mod}I)`, 'doc-italic', toggle('italic'), (e) => e.isActive('italic'))
    this.button(g1, DOC_ICONS.strike, `Strikethrough (${mod}⇧S)`, 'doc-strike', toggle('strike'), (e) => e.isActive('strike'))
    this.button(g1, DOC_ICONS.inlineCode, `Inline code (${mod}E)`, 'doc-code', toggle('code'), (e) => e.isActive('code'))
    this.button(g1, DOC_ICONS.link, `Link (${mod}K)`, 'doc-link', (e) => this.openLink(e), (e) => e.isActive('link'))
    this.sep()

    const block = (id: string) => DOC_BLOCKS.find((b) => b.id === id)!
    const g2 = this.group()
    for (const id of ['bullet', 'numbered', 'checklist', 'quote', 'code', 'table', 'divider']) {
      const b = block(id)
      this.button(g2, b.icon, b.label + (b.hint ? ` (type ${b.hint} )` : ''), 'doc-' + id, (e) => runBlock(e, null, b), b.active, id === 'table' ? (e) => !e.isActive('table') : undefined)
    }

    // Table tools, while the caret is in a table.
    const ts = this.sep()
    const tg = (this.tableGroup = this.group('riff-docbar-table'))
    tg.dataset.sep = '1'
    ;(tg as any).sepEl = ts
    this.button(tg, DOC_ICONS.rowAdd, 'Add row below', 'doc-row-add', (e) => e.chain().focus().addRowAfter().run())
    this.button(tg, DOC_ICONS.colAdd, 'Add column right', 'doc-col-add', (e) => e.chain().focus().addColumnAfter().run())
    this.button(tg, DOC_ICONS.rowDel, 'Delete row', 'doc-row-del', (e) => e.chain().focus().deleteRow().run())
    this.button(tg, DOC_ICONS.colDel, 'Delete column', 'doc-col-del', (e) => e.chain().focus().deleteColumn().run())
    this.button(tg, DOC_ICONS.headerRow, 'Header row on or off', 'doc-header-row', (e) => e.chain().focus().toggleHeaderRow().run())
    this.button(tg, DOC_ICONS.trash, 'Delete table', 'doc-table-del', (e) => e.chain().focus().deleteTable().run())

    // Code language, while the caret is in a code block.
    const cs = this.sep()
    const cg = (this.codeGroup = this.group('riff-docbar-code'))
    ;(cg as any).sepEl = cs
    const sel = (this.langSelect = document.createElement('select'))
    sel.className = 'riff-docbar-lang'
    sel.dataset.testid = 'doc-code-lang'
    sel.title = 'Code language'
    for (const [id, label] of CODE_LANGUAGES) sel.add(new Option(label, id))
    sel.addEventListener('change', () => {
      this.editor?.chain().focus().updateAttributes('codeBlock', { language: sel.value || null }).run()
    })
    cg.append(sel)
  }

  private openBlockPicker() {
    const ed = this.editor
    if (!ed) return
    const menu = blockMenu()
    if (menu.isOpen) return menu.hide()
    const r = this.blockBtn.getBoundingClientRect()
    const current = DOC_BLOCKS.find((b) => b.active?.(ed))
    const pick = (b: DocBlock) => {
      menu.hide()
      stop()
      runBlock(ed, null, b)
    }
    menu.show(DOC_BLOCKS.filter((b) => b.id !== 'table' && b.id !== 'divider' && b.id !== 'thing'), { x: r.left, y: window.innerHeight, above: r.top }, pick, current?.id)
    // Arrow keys and Enter drive the menu while it's open; a click elsewhere closes it.
    const onKey = (e: KeyboardEvent) => {
      if (!menu.isOpen) return stop()
      if (menu.key(e)) {
        e.preventDefault()
        e.stopPropagation()
      }
      if (!menu.isOpen) stop()
    }
    const onDown = (e: PointerEvent) => {
      if (!menu.el.contains(e.target as Node) && e.target !== this.blockBtn && !this.blockBtn.contains(e.target as Node)) {
        menu.hide()
        stop()
      }
    }
    const stop = () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
  }

  private openLink(ed: Editor) {
    if (this.editor !== ed) return
    const { from, empty } = ed.state.selection
    // No selection and not in a link: there's nothing to link yet, so select the word.
    if (empty && !ed.isActive('link')) {
      const $from = ed.state.doc.resolve(from)
      const text = $from.parent.textContent
      const off = $from.parentOffset
      let a = off
      let b = off
      while (a > 0 && /\S/.test(text[a - 1])) a--
      while (b < text.length && /\S/.test(text[b])) b++
      // Not the punctuation around it.
      while (b > a && /[.,;:!?)"'\]]/.test(text[b - 1])) b--
      while (a < b && /[("'[]/.test(text[a])) a++
      if (b > a) ed.commands.setTextSelection({ from: from - (off - a), to: from + (b - off) })
    }
    if (ed.isActive('link')) ed.commands.extendMarkRange('link')
    this.linkInput.value = linkHref(ed)
    this.linkPop.hidden = false
    this.linkCard.hidden = true
    this.placeBelowSelection(this.linkPop)
    this.linkInput.focus()
    this.linkInput.select()
  }

  private applyLink(to?: string) {
    const ed = this.editor
    if (!ed) return
    let href = to ?? this.linkInput.value.trim()
    // Back to the text right away (the editor's own focus waits a frame, and a
    // quick arrow key would land in the closed link field).
    ed.view.focus()
    if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('#') && !href.startsWith('/')) href = 'https://' + href
    const chain = ed.chain().focus().extendMarkRange('link')
    if (!href) chain.unsetLink().run()
    else if (ed.state.selection.empty) chain.insertContent({ type: 'text', text: this.linkInput.value.trim(), marks: [{ type: 'link', attrs: { href } }] }).run()
    else chain.setLink({ href }).run()
    this.closeLink()
  }

  private closeLink() {
    if (!this.linkPop.hidden) linkUi.menu?.close()
    this.linkPop.hidden = true
  }

  private placeBelowSelection(el: HTMLElement) {
    const ed = this.editor
    if (!ed) return
    const { from, to } = ed.state.selection
    const a = ed.view.coordsAtPos(from)
    const b = ed.view.coordsAtPos(to)
    const w = el.offsetWidth
    const h = el.offsetHeight
    let x = Math.min(a.left, b.left)
    let y = Math.max(a.bottom, b.bottom) + 8
    if (y + h > window.innerHeight - 70) y = Math.min(a.top, b.top) - h - 8
    x = Math.min(window.innerWidth - w - 8, Math.max(8, x))
    y = Math.min(window.innerHeight - h - 8, Math.max(8, y))
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  private schedule() {
    if (this.queued) return
    this.queued = true
    requestAnimationFrame(() => {
      this.queued = false
      this.update()
    })
  }

  private update() {
    const ed = this.editor
    if (!ed || ed.isDestroyed) return
    for (const b of this.btns) {
      b.el.classList.toggle('active', !!b.active?.(ed))
      if (b.enabled) b.el.disabled = !b.enabled(ed)
    }
    const current = DOC_BLOCKS.find((b) => ['text', 'h1', 'h2', 'h3', 'code', 'quote'].includes(b.id) && b.active?.(ed)) ?? DOC_BLOCKS.find((b) => b.active?.(ed))
    this.blockBtn.innerHTML = `<span></span><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m2.5 4 2.5 2.5L7.5 4"/></svg>`
    this.blockBtn.querySelector('span')!.textContent = current?.label ?? 'Text'
    const inTable = ed.isActive('table')
    const inCode = ed.isActive('codeBlock')
    this.tableGroup.hidden = !inTable
    ;((this.tableGroup as any).sepEl as HTMLElement).hidden = !inTable
    this.codeGroup.hidden = !inCode
    ;((this.codeGroup as any).sepEl as HTMLElement).hidden = !inCode
    if (inCode) {
      const lang = String(ed.getAttributes('codeBlock').language ?? '')
      const known = CODE_LANGUAGES.find(([id]) => id === lang) ?? CODE_LANGUAGES.find(([id]) => id && LANG_ALIASES[lang] === id)
      if (!known && ![...this.langSelect.options].some((o) => o.value === lang)) this.langSelect.add(new Option(lang, lang))
      this.langSelect.value = known ? known[0] : lang
    }

    // The link card follows the caret while it sits in a link.
    const inLink = ed.state.selection.empty && ed.isFocused && this.linkPop.hidden && !!linkHref(ed)
    this.linkCard.hidden = !inLink
    if (inLink) {
      const href = linkHref(ed)
      const a = this.linkCard.querySelector('a')!
      if (href.startsWith('riff:')) {
        // The thing's own name now, not its address.
        if (this.named !== href) {
          this.named = href
          a.textContent = '…'
          void docUi.linkName?.(href).then((n) => {
            if (this.named !== href) return
            a.textContent = n ?? 'Deleted'
            this.placeBelowSelection(this.linkCard)
          })
        }
        a.removeAttribute('href')
      } else {
        this.named = ''
        a.textContent = href.replace(/^https?:\/\//, '').replace(/\/$/, '')
        a.href = href
      }
      this.placeBelowSelection(this.linkCard)
    }
    if (!this.linkPop.hidden) this.placeBelowSelection(this.linkPop)
  }
}

const looksLikeUrl = (s: string) => /^([a-z][a-z0-9+.-]*:|[#/])/i.test(s) || /^[^\s]+\.[^\s]{2,}$/.test(s)

/** The link at the caret, also when the caret sits right at either end of it. */
const linkHref = (ed: Editor): string => {
  const { $from } = ed.state.selection
  const link = ed.schema.marks.link
  const marks = [...$from.marks(), ...($from.nodeAfter?.marks ?? []), ...($from.nodeBefore?.marks ?? [])]
  return String(marks.find((m) => m.type === link)?.attrs.href ?? ed.getAttributes('link').href ?? '')
}
