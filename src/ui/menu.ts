import type { App } from '../app'
import { download, openLink } from '../render/items/media'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl+'
const SHIFT = isMac ? '⇧' : 'Shift+'
const ALT = isMac ? '⌥' : 'Alt+'

export interface Entry {
  label: string
  keys?: string
  run: () => void
  show?: () => boolean
  id: string
}

const media = (q: string) => typeof matchMedia !== 'undefined' && matchMedia(q).matches
/** A phone-sized screen, where the map is hidden. */
const phone = () => media('(max-width: 640px), (max-height: 500px)')
/** Fingers only: no keyboard to make shortcuts worth listing. */
const touchOnly = () => media('(hover: none) and (pointer: coarse)')

/** Every built-in menu command. Shortcuts in ~/.riff/settings.json can name any of these ids. */
export const menuSections = (a: App): Entry[][] => {
  const sel = a.selectedItems()
  const n = sel.length
  const any = () => n > 0
  const grouped = sel.some((i) => i.groupId)
  const allLocked = n > 0 && sel.every((i) => i.locked)
  const open = n === 1 && a.expandTarget() === sel[0].id && !sel[0].locked
  const one = n === 1 ? sel[0] : null
  const url = one && (one.type === 'link' || one.type === 'embed') ? one.url : null
  const asset = one && 'asset' in one && one.asset ? { id: one.asset, name: one.name } : null
  return [
    [
      { id: 'open-link', label: 'Open link in new tab', show: () => !!url, run: () => openLink(url!) },
      {
        id: 'as-embed',
        label: one?.type === 'link' && one.embeddable === false ? 'Show as live page (site may refuse)' : 'Show as live page',
        show: () => one?.type === 'link',
        run: () => a.ingest.toggleLinkEmbed(one!.id),
      },
      { id: 'as-card', label: 'Show as link card', show: () => one?.type === 'embed', run: () => a.ingest.toggleLinkEmbed(one!.id) },
      { id: 'download', label: 'Download', show: () => !!asset, run: () => download(a.board, asset!.id, asset!.name) },
    ],
    [
      { id: 'open', label: 'Open', keys: 'Enter', show: () => open, run: () => a.diveInto(sel[0].id) },
      { id: 'fullscreen', label: a.state.fullscreen.peek() ? 'Exit full screen' : 'Full screen', keys: 'F', show: () => open || (!n && !!a.state.focus.peek()), run: () => a.toggleFullscreen() },
    ],
    [
      { id: 'connections', label: 'Follow connections', keys: 'X', show: () => n < 2, run: () => void a.travel.open() },
      { id: 'link', label: sel.some((i) => i.link) ? 'Change link…' : 'Link to…', show: any, run: () => a.nav.pickLink() },
      { id: 'follow-link', label: 'Follow link', show: () => n === 1 && !!sel[0].link, run: () => void a.nav.follow(sel[0].link!) },
      { id: 'unlink', label: 'Remove link', show: () => sel.some((i) => i.link), run: () => a.nav.unlinkSelection() },
      { id: 'copy-link', label: 'Copy link to this item', show: () => n === 1, run: () => void a.nav.copyLink(sel[0].id) },
      { id: 'put-on', label: 'Also put on…', show: () => a.nav.shareable().length > 0, run: () => a.nav.finder.open('place') },
      { id: 'places', label: 'Where else this is', show: () => n === 1 && !!sel[0].thing, run: () => a.nav.shared.open(sel[0].id) },
      { id: 'separate', label: 'Make separate', show: () => sel.some((i) => i.thing), run: () => void a.nav.separate(sel.map((i) => i.id)) },
      { id: 'comment', label: 'Comment', keys: `${SHIFT}C`, show: any, run: () => a.comments.commentOnSelection() },
    ],
    [
      { id: 'cut', label: 'Cut', keys: `${MOD}X`, show: any, run: () => (a.copy(), a.deleteSelection()) },
      { id: 'copy', label: 'Copy', keys: `${MOD}C`, show: any, run: () => a.copy() },
      { id: 'paste', label: 'Paste', keys: `${MOD}V`, show: () => !n && touchOnly() && a.canPaste(), run: () => void a.pasteFromMenu() },
      { id: 'duplicate', label: 'Duplicate', keys: `${MOD}D`, show: any, run: () => a.duplicate() },
      { id: 'delete', label: 'Delete', keys: '⌫', show: any, run: () => a.deleteSelection() },
    ],
    [
      { id: 'front', label: 'Bring to front', keys: ']', show: any, run: () => a.bringToFront() },
      { id: 'back', label: 'Send to back', keys: '[', show: any, run: () => a.sendToBack() },
    ],
    [
      { id: 'group', label: 'Group', keys: `${MOD}G`, show: () => n > 1, run: () => a.group() },
      { id: 'ungroup', label: 'Ungroup', keys: `${SHIFT}${MOD}G`, show: () => grouped, run: () => a.ungroup() },
      { id: 'lock', label: allLocked ? 'Unlock' : 'Lock', keys: `${SHIFT}${MOD}L`, show: any, run: () => a.toggleLock() },
    ],
    [
      { id: 'align-left', label: 'Align left', keys: `${ALT}A`, show: () => n > 1, run: () => a.alignSelection('left') },
      { id: 'align-hcenter', label: 'Align centre', keys: `${ALT}H`, show: () => n > 1, run: () => a.alignSelection('hcenter') },
      { id: 'align-right', label: 'Align right', keys: `${ALT}D`, show: () => n > 1, run: () => a.alignSelection('right') },
      { id: 'align-top', label: 'Align top', keys: `${ALT}W`, show: () => n > 1, run: () => a.alignSelection('top') },
      { id: 'align-vcenter', label: 'Align middle', keys: `${ALT}V`, show: () => n > 1, run: () => a.alignSelection('vcenter') },
      { id: 'align-bottom', label: 'Align bottom', keys: `${ALT}S`, show: () => n > 1, run: () => a.alignSelection('bottom') },
      { id: 'dist-x', label: 'Distribute horizontally', keys: `${SHIFT}${ALT}H`, show: () => n > 2, run: () => a.distributeSelection('x') },
      { id: 'dist-y', label: 'Distribute vertically', keys: `${SHIFT}${ALT}V`, show: () => n > 2, run: () => a.distributeSelection('y') },
    ],
    [
      { id: 'zoom-sel', label: 'Zoom to selection', keys: `${SHIFT}2`, show: any, run: () => a.zoomToSelection() },
      { id: 'zoom-fit', label: 'Zoom to fit', keys: `${SHIFT}1`, run: () => a.zoomToFit() },
      { id: 'search', label: 'Search', keys: `${MOD}K`, show: () => !n, run: () => a.nav.finder.open('go') },
      { id: 'bookmark', label: 'Bookmark this view', keys: 'B', show: () => !n, run: () => a.nav.finder.open('places', { rename: a.nav.addBookmark().id }) },
      { id: 'minimap', label: a.nav.minimap.visible ? 'Hide map' : 'Show map', keys: 'M', show: () => !phone(), run: () => a.nav.minimap.toggle() },
      { id: 'grid', label: a.state.grid.peek() ? 'Hide grid' : 'Show grid', keys: `${MOD}'`, run: () => a.toggleGrid() },
      { id: 'unlock-all', label: 'Unlock all', show: () => a.board.all().some((i) => i.locked), run: () => a.unlockAll() },
      { id: 'select-all', label: 'Select all', keys: `${MOD}A`, run: () => a.state.select(a.board.ids()) },
    ],
    [
      { id: 'export-png', label: n ? 'Export selection as PNG' : 'Export board as PNG', keys: `${SHIFT}${MOD}E`, run: () => void a.exportImage('png') },
      { id: 'export-svg', label: n ? 'Export selection as SVG' : 'Export board as SVG', run: () => void a.exportImage('svg') },
      { id: 'copy-png', label: 'Copy as PNG', keys: `${SHIFT}${MOD}C`, show: () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write, run: () => void a.copyAsPng() },
    ],
    [
      { id: 'shortcuts', label: 'Keyboard shortcuts', keys: '?', show: () => !touchOnly(), run: () => a.sheet.open() },
      { id: 'settings-history', label: 'Settings history…', show: () => !!a.mold?.connected, run: () => a.mold.openHistory() },
    ],
  ]
}

/** Right-click menu. Entries depend on what is selected. */
export class ContextMenu {
  readonly el: HTMLDivElement
  isOpen = false
  /**
   * Set once a press starts inside the menu. A finger held down to open the
   * menu lifts where the menu now is (on a phone it's a sheet under the
   * thumb): that lift's click must not choose an entry.
   */
  private armed = false

  constructor(
    container: HTMLElement,
    private app: App,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-menu'
    this.el.hidden = true
    this.el.setAttribute('role', 'menu')
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      this.armed = true
    })
    this.el.addEventListener('contextmenu', (e) => e.preventDefault())
    container.append(this.el)
    window.addEventListener('pointerdown', () => this.close())
    window.addEventListener('blur', () => this.close())
  }

  private sections(): Entry[][] {
    const secs = menuSections(this.app)
    // Commands from your extensions (~/.riff/extensions) sit just above the last section.
    const mine = this.app.mold?.menuEntries() ?? []
    if (mine.length) secs.splice(secs.length - 1, 0, mine)
    return secs
  }

  open(clientX: number, clientY: number) {
    this.el.innerHTML = ''
    this.armed = false
    let first = true
    for (const sec of this.sections()) {
      const entries = sec.filter((e) => !e.show || e.show())
      if (!entries.length) continue
      if (!first) this.el.append(Object.assign(document.createElement('div'), { className: 'riff-menu-sep' }))
      first = false
      for (const e of entries) {
        const b = document.createElement('button')
        b.className = 'riff-menu-item'
        b.dataset.testid = `menu-${e.id}`
        b.setAttribute('role', 'menuitem')
        b.append(Object.assign(document.createElement('span'), { textContent: e.label }))
        if (e.keys) b.append(Object.assign(document.createElement('kbd'), { textContent: e.keys }))
        b.addEventListener('click', (ev) => {
          if (!this.armed && ev.detail > 0) return
          this.close()
          e.run()
        })
        this.el.append(b)
      }
    }
    this.el.hidden = false
    this.isOpen = true
    // Keep the menu on screen.
    const parent = this.el.parentElement!.getBoundingClientRect()
    const { width, height } = this.el.getBoundingClientRect()
    const x = Math.min(clientX - parent.left, parent.width - width - 8)
    const y = Math.min(clientY - parent.top, parent.height - height - 8)
    this.el.style.left = Math.max(8, x) + 'px'
    this.el.style.top = Math.max(8, y) + 'px'
  }

  close() {
    if (!this.isOpen) return
    this.isOpen = false
    this.el.hidden = true
  }
}

const SHORTCUTS: [string, [string, string][]][] = [
  [
    'Tools',
    [
      ['Select', 'V or 1'],
      ['Hand (or hold Space)', 'H or 2'],
      ['Draw', 'D or 3'],
      ['Highlighter', `${SHIFT}D or 4`],
      ['Eraser', 'E or 5'],
      ['Shape', '6'],
      ['Box / Ellipse / Diamond', 'R / O / G'],
      ['Arrow', 'A or 7'],
      ['Line', 'L or 8'],
      ['Arrow end: exact spot / attach to nothing', `Hold ${ALT} / ${MOD}`],
      ['Text', 'T or 9'],
      ['Sticky note', 'N or 0'],
      ['Comment, and ask your agent', 'C'],
      ['Comment on the selection', `${SHIFT}C`],
    ],
  ],
  [
    'Edit',
    [
      ['Undo / Redo', `${MOD}Z / ${SHIFT}${MOD}Z`],
      ['Cut / Copy / Paste', `${MOD}X / C / V`],
      ['Duplicate', `${MOD}D`],
      ['Delete', '⌫'],
      ['Edit text or label', 'Enter'],
      ['Nudge (10px with Shift)', '← ↑ → ↓'],
      ['Select all', `${MOD}A`],
    ],
  ],
  [
    'Text (selected words, or whole items)',
    [
      ['Bold / Italic / Underline', `${MOD}B / I / U`],
      ['Strikethrough', `${SHIFT}${MOD}S`],
      ['Code', `${MOD}E`],
      ['Highlight', `${SHIFT}${MOD}H`],
      ['Text bigger / smaller', `${SHIFT}${MOD}. / ,`],
      ['Size or colour of selected words', 'S M L XL, colours'],
    ],
  ],
  [
    'Arrange',
    [
      ['Group / Ungroup', `${MOD}G / ${SHIFT}${MOD}G`],
      ['Lock / Unlock', `${SHIFT}${MOD}L`],
      ['Bring to front / Send to back', '] / ['],
      ['Align left / centre / right', `${ALT}A / H / D`],
      ['Align top / middle / bottom', `${ALT}W / V / S`],
      ['Distribute horizontally / vertically', `${SHIFT}${ALT}H / V`],
    ],
  ],
  [
    'While dragging',
    [
      ['Lock to an axis', 'Shift'],
      ['Turn off snapping', MOD.replace('+', '')],
      ['Keep proportions (resize)', 'Shift'],
      ['Resize from centre', ALT.replace('+', '')],
      ['Rotate in 15° steps', 'Shift'],
    ],
  ],
  [
    'View',
    [
      ['Zoom in / out', `${MOD}+ / ${MOD}−`],
      ['Zoom to 100%', `${MOD}0`],
      ['Zoom to fit', `${SHIFT}1`],
      ['Zoom to selection', `${SHIFT}2`],
      ['Open note, doc or board', 'Enter / double-click'],
      ['Full screen (Esc to leave)', 'F'],
      ['Grid', `${MOD}'`],
      ['Export PNG', `${SHIFT}${MOD}E`],
      ['Copy as PNG', `${SHIFT}${MOD}C`],
      ['Shortcuts', '?'],
    ],
  ],
  [
    'Writing in a document',
    [
      ['Any block: heading, list, checklist, code, table…', '/'],
      ['Heading 1 / 2 / 3', '# / ## / ###'],
      ['Bulleted / numbered list / checklist', '- / 1. / [ ]'],
      ['Quote / code block / divider', '> / ``` / ---'],
      ['Bold / italic / strikethrough', `${MOD}B / I / ${SHIFT}${MOD}S`],
      ['Inline code', `${MOD}E or \`code\``],
      ['Link the word', `${MOD}K`],
      ['Open a link', `${MOD}click`],
      ['Next table cell, indent list item', 'Tab'],
    ],
  ],
  [
    'Find your way',
    [
      ['Search all your boards', `${MOD}K or /`],
      ['Bookmark this view', 'B'],
      ['Jump to bookmark 1 to 9', `${ALT}1 … 9`],
      ['Back to where you were', `${ALT}←`],
      ['Show or hide the map', 'M'],
      ['Follow connections, on every board', 'X'],
      ['Put a search result here too', `${MOD}K, then ${SHIFT}Enter`],
      ['Link an item somewhere', 'Right-click › Link to…'],
      ['Link to a note or document while writing', '[['],
    ],
  ],
  [
    'Touch',
    [
      ['Pan and zoom', 'Two fingers'],
      ['Undo', 'Two-finger tap'],
      ['Menu', 'Long press'],
    ],
  ],
]

/** The "?" cheat sheet. */
export class ShortcutSheet {
  readonly el: HTMLDivElement
  isOpen = false
  private yours: HTMLElement

  constructor(container: HTMLElement) {
    this.el = document.createElement('div')
    this.el.className = 'riff-sheet-backdrop'
    this.el.hidden = true
    this.el.dataset.testid = 'shortcuts'
    const card = document.createElement('div')
    card.className = 'riff-sheet'
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', 'Keyboard shortcuts')
    card.innerHTML =
      `<header><h2>Keyboard shortcuts</h2><button class="riff-btn" aria-label="Close">✕</button></header><div class="riff-sheet-cols">` +
      SHORTCUTS.map(
        ([title, rows]) =>
          `<section><h3>${title}</h3>${rows.map(([l, k]) => `<div class="row"><span>${l}</span><kbd>${k}</kbd></div>`).join('')}</section>`,
      ).join('') +
      `</div>`
    card.querySelector('button')!.addEventListener('click', () => this.close())
    this.yours = document.createElement('section')
    this.yours.dataset.testid = 'shortcuts-yours'
    this.yours.hidden = true
    card.querySelector('.riff-sheet-cols')!.prepend(this.yours)
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      if (e.target === this.el) this.close()
    })
    this.el.append(card)
    container.append(this.el)
  }

  open() {
    this.isOpen = true
    this.el.hidden = false
  }

  /** Your own shortcuts and commands, from ~/.riff. Listed first. */
  setYours(rows: [string, string][]) {
    this.yours.hidden = !rows.length
    this.yours.replaceChildren(Object.assign(document.createElement('h3'), { textContent: 'Yours (~/.riff)' }))
    for (const [label, keys] of rows) {
      const row = document.createElement('div')
      row.className = 'row'
      row.append(Object.assign(document.createElement('span'), { textContent: label }), Object.assign(document.createElement('kbd'), { textContent: keys }))
      this.yours.append(row)
    }
  }

  close() {
    this.isOpen = false
    this.el.hidden = true
  }

  toggle() {
    this.isOpen ? this.close() : this.open()
  }
}
