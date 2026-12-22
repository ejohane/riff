import { effect, signal } from '@preact/signals-core'
import type { App } from '../app'
import { ARROW_LABEL_SIZES, INK_COLORS, LABEL_SIZES, NUMBERED_TOOLS, STROKE_SIZES, TEXT_SIZES, type TextSize, type ToolId } from '../core/state'
import { SHAPE_KINDS, shapePath, type ShapeKind } from '../core/shapes'
import { arrowHeadSvg, type ArrowHead } from '../core/arrows'
import type { Item } from '../core/board'
import { MARK_NAMES, MARKS, type Mark } from '../core/richText'
import { activeRich, richTick, SHORTCUTS } from '../render/items/richEdit'

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

export const ICONS: Record<string, string> = {
  select: svg('<path d="M5 3l14 8-6 1.5L10 19z"/>'),
  hand: svg('<path d="M8 12V5.5a1.5 1.5 0 013 0V11m0-5.5v-1a1.5 1.5 0 013 0V11m0-4.5a1.5 1.5 0 013 0V14a6 6 0 01-6 6h-1a6 6 0 01-5-2.7L4.6 15a1.5 1.5 0 012.4-1.8L8 14.5"/>'),
  draw: svg('<path d="M4 20c3-1 4-3 6-6l7.5-7.5a2.1 2.1 0 00-3-3L7 11c-3 2-5 3-6 6"/><path d="M13 5l3 3"/>'),
  eraser: svg('<path d="M8 20h12M5.5 14.5l7-7 5 5-7 7H8z"/>'),
  rect: svg('<rect x="4" y="5" width="16" height="14" rx="2"/>'),
  ellipse: svg('<ellipse cx="12" cy="12" rx="8.5" ry="7"/>'),
  diamond: svg('<path d="M12 3.5l8.5 8.5-8.5 8.5L3.5 12z"/>'),
  arrow: svg('<path d="M5 19L19 5M10 5h9v9"/>'),
  line: svg('<path d="M5 19L19 5"/>'),
  text: svg('<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>'),
  fillNone: svg('<rect x="5" y="5" width="14" height="14" rx="2"/>'),
  fillTint: svg('<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" fill-opacity=".22"/>'),
  fillSolid: svg('<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>'),
  note: svg('<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>'),
  doc: svg('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>'),
  embed: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/>'),
  upload: svg('<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4 14v4a2 2 0 002 2h12a2 2 0 002-2v-4"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  save: svg('<path d="M12 3v12m-5-5l5 5 5-5M5 21h14"/>'),
  open: svg('<path d="M12 21V9m-5 5l5-5 5 5M5 3h14"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  board: svg('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 8.5h18"/><rect x="7" y="11.5" width="5" height="5" rx="1"/>'),
  perf: svg('<path d="M3 12h4l3-7 4 14 3-7h4"/>'),
  highlight: svg('<path d="M9 15l-4 4h6l1.5-1.5"/><path d="M9 15l7.5-10.5 3 3L9 15z" fill="currentColor" fill-opacity=".25"/>'),
  grid: svg('<circle cx="6" cy="6" r=".6" fill="currentColor"/><circle cx="12" cy="6" r=".6" fill="currentColor"/><circle cx="18" cy="6" r=".6" fill="currentColor"/><circle cx="6" cy="12" r=".6" fill="currentColor"/><circle cx="12" cy="12" r=".6" fill="currentColor"/><circle cx="18" cy="12" r=".6" fill="currentColor"/><circle cx="6" cy="18" r=".6" fill="currentColor"/><circle cx="12" cy="18" r=".6" fill="currentColor"/><circle cx="18" cy="18" r=".6" fill="currentColor"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  more: svg('<circle cx="6" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="18" cy="12" r="1" fill="currentColor"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.2M12 17h.01"/>'),
  image: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>'),
  solid: svg('<path d="M4 12h16"/>'),
  dashed: svg('<path d="M4 12h16" stroke-dasharray="4 3.5"/>'),
  dotted: svg('<path d="M4 12h16" stroke-dasharray="0 4" stroke-width="2.6"/>'),
  alignStart: svg('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'),
  alignMiddle: svg('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'),
  alignEnd: svg('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
  straight: svg('<path d="M5 19L19 5"/>'),
  curve: svg('<path d="M5 19C5 9 13 5 19 5"/>'),
  elbow: svg('<path d="M5 19h7V5h7"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
  group: svg('<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><rect x="7" y="7" width="5" height="5" rx="1"/><rect x="12" y="12" width="5" height="5" rx="1"/>'),
  front: svg('<rect x="9" y="9" width="11" height="11" rx="1.5" fill="currentColor" fill-opacity=".3"/><path d="M15 9V5a1 1 0 00-1-1H5a1 1 0 00-1 1v9a1 1 0 001 1h4"/>'),
  back: svg('<rect x="4" y="4" width="11" height="11" rx="1.5" fill="currentColor" fill-opacity=".3"/><path d="M9 15v4a1 1 0 001 1h9a1 1 0 001-1v-9a1 1 0 00-1-1h-4"/>'),
  alignL: svg('<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>'),
  alignC: svg('<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>'),
  alignR: svg('<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="10" y="14" width="7" height="4" rx="1"/>'),
  alignT: svg('<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="7" rx="1"/>'),
  alignM: svg('<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>'),
  alignB: svg('<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="10" width="4" height="7" rx="1"/>'),
  distX: svg('<path d="M4 4v16M20 4v16"/><rect x="9.5" y="7" width="5" height="10" rx="1"/>'),
  comment: svg('<path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8a2.5 2.5 0 01-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 014 14.5z"/><path d="M8.5 8.5h7M8.5 11.5h4.5"/>'),
  distY: svg('<path d="M4 4h16M4 20h16"/><rect x="7" y="9.5" width="10" height="5" rx="1"/>'),
}
for (const k of SHAPE_KINDS) ICONS[k.kind] = svg(`<path transform="translate(3 5)" d="${shapePath(k.kind, 18, 14, 0)}"/>`)
const headIcon = (h: ArrowHead, dir: 'start' | 'end') => {
  const a = { x: 4, y: 12 }
  const b = { x: 18, y: 12 }
  const [from, tip] = dir === 'end' ? [a, b] : [b, { x: 6, y: 12 }]
  return svg(`<path d="M${dir === 'end' ? '4 12H17' : '7 12H20'}"/>` + (h === 'none' ? '' : arrowHeadSvg(h, from, tip, 0.6, 'currentColor')))
}
const HEADS: ArrowHead[] = ['none', 'arrow', 'triangle', 'dot', 'diamond', 'bar']

const TOOLS: { id: ToolId; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'hand', label: 'Hand', key: 'H' },
  { id: 'draw', label: 'Draw', key: 'D' },
  { id: 'highlight', label: 'Highlighter', key: 'Shift+D' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'shape', label: 'Shape: R box, O ellipse, G diamond', key: 'R' },
  { id: 'arrow', label: 'Arrow', key: 'A' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'note', label: 'Sticky note', key: 'N' },
  { id: 'comment', label: 'Comment: click an item or drag around an area, and ask your agent', key: 'C' },
]

const button = (icon: string, title: string, onClick: () => void, testId?: string) => {
  const b = document.createElement('button')
  b.className = 'riff-btn'
  b.innerHTML = ICONS[icon]
  b.title = title
  b.setAttribute('aria-label', title)
  if (testId) b.dataset.testid = testId
  b.addEventListener('pointerdown', (e) => e.stopPropagation())
  b.addEventListener('click', onClick)
  return b
}

type Seg<T extends string> = { el: HTMLDivElement; set: (v: T | undefined) => void }

/** A row of buttons where one is active. */
const segment = <T extends string>(name: string, opts: { v: T; icon?: string; text?: string; title: string }[], onPick: (v: T) => void): Seg<T> => {
  const el = document.createElement('div')
  el.className = 'riff-group'
  el.dataset.group = name
  const btns = opts.map((o) => {
    const b = button(o.icon ?? 'more', o.title, () => onPick(o.v), `${name}-${o.v}`)
    if (o.text) {
      b.innerHTML = o.text
      b.classList.add('riff-btn-text')
    } else if (o.icon && !ICONS[o.icon]) b.innerHTML = o.icon
    b.dataset.v = o.v
    el.append(b)
    return b
  })
  return { el, set: (v) => btns.forEach((b) => b.classList.toggle('active', b.dataset.v === v)) }
}

/** A button that opens a small row of choices above it. */
const picker = <T extends string>(
  name: string,
  title: string,
  opts: { v: T; html: string; title: string }[],
  onPick: (v: T) => void,
) => {
  const wrap = document.createElement('div')
  wrap.className = 'riff-picker'
  wrap.dataset.group = name
  const trigger = button('more', title, () => {
    pop.hidden = !pop.hidden
  }, `${name}-picker`)
  const pop = document.createElement('div')
  pop.className = 'riff-pop'
  pop.hidden = true
  for (const o of opts) {
    const b = button('more', o.title, () => {
      pop.hidden = true
      onPick(o.v)
    }, `${name}-${o.v}`)
    b.innerHTML = o.html
    b.dataset.v = o.v
    pop.append(b)
  }
  window.addEventListener('pointerdown', (e) => {
    if (!wrap.contains(e.target as Node)) pop.hidden = true
  })
  wrap.append(trigger, pop)
  return {
    el: wrap,
    set: (v: T | undefined) => {
      const o = opts.find((x) => x.v === v) ?? opts[0]
      trigger.innerHTML = o.html
      for (const b of pop.children) (b as HTMLElement).classList.toggle('active', (b as HTMLElement).dataset.v === v)
    },
  }
}

const SIZE_KEYS: TextSize[] = ['S', 'M', 'L', 'XL']
const nearestKey = (table: Record<TextSize, number>, v: number | undefined): TextSize | undefined =>
  v === undefined ? undefined : SIZE_KEYS.reduce((best, k) => (Math.abs(table[k] - v) < Math.abs(table[best] - v) ? k : best), 'M' as TextSize)

export class Toolbar {
  constructor(container: HTMLElement, app: App) {
    const bar = document.createElement('div')
    bar.className = 'riff-toolbar'
    const toolBtns = new Map<ToolId, HTMLButtonElement>()
    for (const t of TOOLS) {
      const at = NUMBERED_TOOLS.indexOf(t.id)
      const num = at < 0 ? '' : String((at + 1) % 10)
      const keys = [t.id === 'shape' ? '' : t.key, num].filter(Boolean).join(' or ')
      const b = button(t.id === 'shape' ? 'rect' : t.id, `${t.label} (${keys})`, () => (app.state.tool.value = t.id), `tool-${t.id}`)
      if (num) {
        const n = document.createElement('span')
        n.className = 'riff-tool-num'
        n.textContent = num
        n.setAttribute('aria-hidden', 'true')
        b.append(n)
      }
      toolBtns.set(t.id, b)
      bar.append(b)
    }
    bar.append(sep())
    bar.append(button('doc', 'New document', () => app.addDoc(), 'add-doc'))
    bar.append(button('board', 'New board inside this one (double-click it to go in)', () => app.addBoard(), 'add-board'))

    const embedWrap = document.createElement('div')
    embedWrap.className = 'riff-embed-popover'
    embedWrap.hidden = true
    const form = document.createElement('form')
    const input = document.createElement('input')
    input.type = 'url'
    input.placeholder = 'Paste a YouTube, Figma or website link'
    input.dataset.testid = 'embed-url'
    form.append(input)
    embedWrap.append(form)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      if (app.addEmbed(input.value)) {
        input.value = ''
        embedWrap.hidden = true
      }
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') embedWrap.hidden = true
    })
    bar.append(
      button('embed', 'Embed a link (or just paste one)', () => {
        embedWrap.hidden = !embedWrap.hidden
        if (!embedWrap.hidden) input.focus()
      }, 'add-embed'),
    )

    // Pictures, PDFs, video and any other file, for when dragging isn't handy (touch, or a file picker habit).
    const filePicker = document.createElement('input')
    filePicker.type = 'file'
    filePicker.multiple = true
    filePicker.hidden = true
    filePicker.dataset.testid = 'add-files-input'
    filePicker.addEventListener('change', () => {
      if (filePicker.files?.length) void app.ingest.addFiles([...filePicker.files])
      filePicker.value = ''
    })
    bar.append(filePicker, button('upload', 'Add pictures, PDFs, video or files (or paste or drop them)', () => filePicker.click(), 'add-files'))

    // Phones: the bar keeps the tools you reach for most; the rest wait behind +.
    const trayBtn = button('plus', 'More tools and things to add', () => (tray.hidden ? openTray() : (tray.hidden = true)), 'tool-tray')
    trayBtn.classList.add('riff-tray-btn')
    const tray = document.createElement('div')
    tray.className = 'riff-tray'
    tray.dataset.testid = 'tool-tray-panel'
    tray.hidden = true
    tray.addEventListener('pointerdown', (e) => e.stopPropagation())
    const openTray = () => {
      tray.hidden = false
    }
    window.addEventListener('pointerdown', (e) => {
      if (!tray.hidden && !trayBtn.contains(e.target as Node)) tray.hidden = true
    })
    tray.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.riff-btn')) tray.hidden = true
    })
    const TUCKED: [HTMLElement, string][] = [
      [toolBtns.get('highlight')!, 'Highlighter'],
      [toolBtns.get('eraser')!, 'Eraser'],
      [toolBtns.get('line')!, 'Line'],
      [toolBtns.get('hand')!, 'Hand'],
      [bar.querySelector('[data-testid=add-doc]')!, 'Document'],
      [bar.querySelector('[data-testid=add-board]')!, 'Board'],
      [bar.querySelector('[data-testid=add-embed]')!, 'Link'],
      [bar.querySelector('[data-testid=add-files]')!, 'Photo or file'],
    ]
    const homes = TUCKED.map(([b, label]) => {
      const l = document.createElement('span')
      l.className = 'riff-tray-label'
      l.textContent = label
      b.append(l)
      const mark = document.createComment('tray')
      b.before(mark)
      return mark
    })
    bar.append(trayBtn)
    const phone = window.matchMedia('(max-width: 640px)')
    const place = () => {
      TUCKED.forEach(([b], i) => (phone.matches ? tray.append(b) : homes[i].after(b)))
      if (!phone.matches) tray.hidden = true
    }
    place()
    phone.addEventListener('change', place)
    effect(() => {
      const t = app.state.tool.value
      trayBtn.classList.toggle('active', TUCKED.some(([b]) => b === toolBtns.get(t)))
    })

    // Style panel. Shows the controls that apply to the active tool or to
    // what is selected, and edits the selection in place.
    const panel = document.createElement('div')
    panel.className = 'riff-style'
    panel.dataset.testid = 'style-panel'
    const swatches = document.createElement('div')
    swatches.className = 'riff-swatches'
    swatches.dataset.group = 'color'
    for (const c of INK_COLORS) {
      const s = document.createElement('button')
      s.className = 'riff-swatch'
      s.style.setProperty('--c', c)
      s.title = 'Colour'
      s.dataset.color = c
      s.addEventListener('pointerdown', (e) => e.stopPropagation())
      // Keep the caret and the selected words while typing.
      s.addEventListener('mousedown', (e) => e.preventDefault())
      s.addEventListener('click', () => app.setColor(c))
      swatches.append(s)
    }
    const fills = segment('fill', [
      { v: 'none', icon: 'fillNone', title: 'Fill: none' },
      { v: 'tint', icon: 'fillTint', title: 'Fill: light' },
      { v: 'solid', icon: 'fillSolid', title: 'Fill: solid' },
    ] as const, (f) => app.setFill(f))
    const kinds = picker<ShapeKind>('kind', 'Shape', SHAPE_KINDS.map((k) => ({ v: k.kind, html: ICONS[k.kind], title: k.key ? `${k.label} (${k.key})` : k.label })), (k) => app.setShapeKind(k))
    const sizes = segment('stroke', SIZE_KEYS.map((k) => ({ v: k, title: `Stroke ${k}`, text: `<i class="riff-dot" style="--d:${Math.round(STROKE_SIZES[k] * 1.6 + 2)}px"></i>` })), (k) => app.setStrokeSize(STROKE_SIZES[k]))
    const dashes = segment('dash', [
      { v: 'solid', icon: 'solid', title: 'Solid line' },
      { v: 'dashed', icon: 'dashed', title: 'Dashed line' },
      { v: 'dotted', icon: 'dotted', title: 'Dotted line' },
    ] as const, (d) => app.setDash(d))
    const textSizes = segment('text', SIZE_KEYS.map((k) => ({ v: k, title: `Text size ${k} (Shift+Cmd+. and , step it)`, text: k })), (k) => app.setTextSize(k))
    textSizes.el.addEventListener('mousedown', (e) => e.preventDefault())
    const aligns = segment('align', [
      { v: 'start', icon: 'alignStart', title: 'Align text left' },
      { v: 'middle', icon: 'alignMiddle', title: 'Centre text' },
      { v: 'end', icon: 'alignEnd', title: 'Align text right' },
    ] as const, (a) => app.setAlign(a))
    // Bold, italic and the rest: for the words you've selected while typing,
    // or for all the text of the selected items.
    const MARK_FACES: Record<Mark, string> = {
      b: '<b style="font-weight:800">B</b>',
      i: '<i style="font-family:Georgia,serif;font-size:17px">I</i>',
      u: '<span style="text-decoration:underline;text-underline-offset:2px">U</span>',
      s: '<span style="text-decoration:line-through">S</span>',
      code: svg('<path d="M9 8l-4 4 4 4M15 8l4 4-4 4"/>'),
      hl: svg('<path d="M4 20h7"/><path d="M14.5 4.5l5 5L12 17H7v-5z"/>'),
    }
    const format = document.createElement('div')
    format.className = 'riff-group riff-format'
    format.dataset.group = 'format'
    const markBtns = MARKS.map((m) => {
      const b = button('more', `${MARK_NAMES[m]} (${SHORTCUTS[m]})`, () => app.toggleTextMark(m), `format-${m}`)
      b.innerHTML = MARK_FACES[m]
      b.classList.add('riff-btn-text')
      b.dataset.mark = m
      // Keep the caret and the selected words where they are while typing.
      b.addEventListener('mousedown', (e) => e.preventDefault())
      format.append(b)
      return b
    })
    const routes = segment('route', [
      { v: 'straight', icon: 'straight', title: 'Straight' },
      { v: 'curve', icon: 'curve', title: 'Curved' },
      { v: 'elbow', icon: 'elbow', title: 'Elbow' },
    ] as const, (r) => app.setRoute(r))
    const startHeads = picker<ArrowHead>('start-head', 'Start arrowhead', HEADS.map((h) => ({ v: h, html: headIcon(h, 'start'), title: `Start: ${h}` })), (h) => app.setHead('start', h))
    const endHeads = picker<ArrowHead>('end-head', 'End arrowhead', HEADS.map((h) => ({ v: h, html: headIcon(h, 'end'), title: `End: ${h}` })), (h) => app.setHead('end', h))
    const arrange = document.createElement('div')
    arrange.className = 'riff-group'
    arrange.dataset.group = 'arrange'
    const alignBtns = document.createElement('div')
    alignBtns.className = 'riff-group'
    alignBtns.dataset.group = 'arrange-align'
    alignBtns.append(
      button('alignL', 'Align left (Alt+A)', () => app.alignSelection('left'), 'align-left'),
      button('alignC', 'Align centre (Alt+H)', () => app.alignSelection('hcenter'), 'align-hcenter'),
      button('alignR', 'Align right (Alt+D)', () => app.alignSelection('right'), 'align-right'),
      button('alignT', 'Align top (Alt+W)', () => app.alignSelection('top'), 'align-top'),
      button('alignM', 'Align middle (Alt+V)', () => app.alignSelection('vcenter'), 'align-vcenter'),
      button('alignB', 'Align bottom (Alt+S)', () => app.alignSelection('bottom'), 'align-bottom'),
    )
    const distBtns = document.createElement('div')
    distBtns.className = 'riff-group'
    distBtns.dataset.group = 'arrange-dist'
    distBtns.append(
      button('distX', 'Distribute horizontally (Shift+Alt+H)', () => app.distributeSelection('x'), 'dist-x'),
      button('distY', 'Distribute vertically (Shift+Alt+V)', () => app.distributeSelection('y'), 'dist-y'),
    )
    const groupBtn = button('group', 'Group (Cmd+G)', () => (groupBtn.classList.contains('active') ? app.ungroup() : app.group()), 'group')
    const lockBtn = button('lock', 'Lock (Shift+Cmd+L)', () => app.toggleLock(), 'lock')
    arrange.append(
      button('front', 'Bring to front (])', () => app.bringToFront(), 'front'),
      button('back', 'Send to back ([)', () => app.sendToBack(), 'back'),
      groupBtn,
      lockBtn,
    )

    const sections: [string, HTMLElement][] = [
      ['color', swatches],
      ['kind', kinds.el],
      ['fill', fills.el],
      ['stroke', sizes.el],
      ['dash', dashes.el],
      ['route', routes.el],
      ['heads', (() => { const d = document.createElement('div'); d.className = 'riff-group'; d.dataset.group = 'heads'; d.append(startHeads.el, endHeads.el); return d })()],
      ['text', textSizes.el],
      ['align', aligns.el],
      ['format', format],
      ['arrange-align', alignBtns],
      ['arrange-dist', distBtns],
      ['arrange', arrange],
    ]
    const seps = new Map<string, HTMLElement>()
    for (const [name, el] of sections) {
      if (panel.childElementCount) {
        const s = sep()
        seps.set(name, s)
        panel.append(s)
      }
      panel.append(el)
    }

    const top = document.createElement('div')
    top.className = 'riff-topbar'
    const zoomLabel = document.createElement('button')
    zoomLabel.className = 'riff-btn riff-zoom'
    zoomLabel.title = 'Reset zoom (Cmd+0)'
    zoomLabel.addEventListener('click', () => app.resetZoom())
    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = '.riff'
    fileInput.hidden = true
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0]
      if (f) void app.openFile(f)
      fileInput.value = ''
    })
    const gridBtn = button('grid', "Grid (Cmd+')", () => app.toggleGrid(), 'grid')
    const moreBtn = button('more', 'More', () => {
      const r = moreBtn.getBoundingClientRect()
      app.menu.open(r.left - 180, r.bottom + 6)
    }, 'more')
    moreBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    // Phones keep undo, redo and More up here; the rest are in More.
    const wide = <E extends HTMLElement>(e: E) => (e.classList.add('riff-wide'), e)
    top.append(
      button('undo', 'Undo (Cmd+Z)', () => app.undo(), 'undo'),
      button('redo', 'Redo (Shift+Cmd+Z)', () => app.redo(), 'redo'),
      wide(sep()),
      wide(zoomLabel),
      wide(button('fit', 'Zoom to fit (Shift+1)', () => app.zoomToFit(), 'zoom-fit')),
      wide(gridBtn),
      wide(sep()),
      wide(button('image', 'Export as PNG (Shift+Cmd+E)', () => void app.exportImage('png'), 'export-png')),
      wide(button('save', 'Save board to a file (Cmd+S)', () => void app.saveToFile())),
      wide(button('open', 'Open a board file', () => fileInput.click())),
      wide(button('help', 'Keyboard shortcuts (?)', () => app.sheet.toggle(), 'help')),
      moreBtn,
      fileInput,
    )

    container.append(panel, bar, tray, embedWrap, top)

    // Which controls each tool, and each kind of selected item, uses.
    const TOOL_GROUPS: Partial<Record<ToolId, string[]>> = {
      draw: ['color', 'stroke'],
      highlight: ['color', 'stroke'],
      shape: ['color', 'kind', 'fill', 'stroke', 'dash', 'text', 'align'],
      arrow: ['color', 'stroke', 'dash', 'route', 'heads', 'text'],
      line: ['color', 'stroke', 'dash', 'route', 'text'],
      text: ['color', 'text', 'align'],
    }
    const ITEM_GROUPS: Record<Item['type'], string[]> = {
      ink: ['color', 'stroke'],
      shape: ['color', 'kind', 'fill', 'stroke', 'dash', 'text', 'align', 'format'],
      arrow: ['color', 'stroke', 'dash', 'route', 'heads', 'text', 'format'],
      text: ['color', 'text', 'align', 'format'],
      note: ['format'],
      custom: [],
      app: [],
      embed: [],
      doc: [],
      board: ['color'],
      image: [],
      pdf: [],
      media: [],
      file: [],
      link: [],
    }

    const boardTick = signal(0)
    app.board.onChange(() => boardTick.value++)
    effect(() => {
      const t = app.state.tool.value
      const sel = [...app.state.selection.value].map((id) => app.board.get(id)).filter((i): i is Item => !!i)
      void boardTick.value
      void app.state.grid.value
      for (const [id, b] of toolBtns) b.classList.toggle('active', id === t)
      // Only the icon: the button also carries its number.
      toolBtns.get('shape')!.querySelector('svg')!.outerHTML = ICONS[app.state.shapeKind.value]
      gridBtn.classList.toggle('active', app.state.grid.value)

      const show = new Set<string>()
      if (t === 'select') {
        const unlocked = sel.filter((i) => !i.locked)
        for (const it of unlocked) for (const g of ITEM_GROUPS[it.type]) show.add(g)
        if (sel.length) show.add('arrange')
        if (unlocked.length > 1) show.add('arrange-align')
        if (unlocked.length > 2) show.add('arrange-dist')
      } else for (const g of TOOL_GROUPS[t] ?? []) show.add(g)
      // Typing in anything with rich text (an open sticky note too): the format buttons.
      const rich = activeRich.value
      if (rich?.isEditing && rich.canFormat) for (const g of ['format', 'color', 'text']) show.add(g)
      let any = false
      for (const [name, el] of sections) {
        const on = show.has(name)
        el.hidden = !on
        const s = seps.get(name)
        if (s) s.hidden = !on || !any
        any ||= on
      }
      panel.hidden = !any

      // Reflect the selection's style when there is one, else the tool defaults.
      const pick = <K extends string>(types: Item['type'][], key: string): K | undefined => {
        if (t !== 'select') return undefined
        const it = sel.find((i) => types.includes(i.type) && (i as any)[key] !== undefined) as any
        return it?.[key]
      }
      const st = app.state
      const color = pick<string>(['shape', 'arrow', 'ink', 'text'], 'color') ?? st.color.value
      for (const s of swatches.children) (s as HTMLElement).classList.toggle('active', (s as HTMLElement).dataset.color === color)
      fills.set(pick(['shape'], 'fill') ?? st.fill.value)
      kinds.set(pick(['shape'], 'kind') ?? st.shapeKind.value)
      const selInk = t === 'select' ? (sel.find((i) => i.type === 'ink') as any) : undefined
      const sz = pick<string>(['shape', 'arrow'], 'size') as unknown as number | undefined
      const stroke = sz ?? (selInk ? selInk.size / (selInk.highlight ? 7 : 2.4) : undefined) ?? st.strokeSize.value
      sizes.set(nearestKey(STROKE_SIZES as Record<TextSize, number>, stroke))
      dashes.set(pick(['shape', 'arrow'], 'dash') ?? (t === 'select' && sel.some((i) => i.type === 'shape' || i.type === 'arrow') ? 'solid' : st.dash.value))
      routes.set(pick(['arrow'], 'route') ?? (t === 'select' && sel.some((i) => i.type === 'arrow') ? 'straight' : st.route.value))
      startHeads.set(pick(['arrow'], 'startHead') ?? st.startHead.value)
      endHeads.set(pick(['arrow'], 'endHead') ?? st.endHead.value)
      aligns.set(pick(['shape', 'text'], 'align') ?? st.align.value)
      const ft = t === 'select' ? (sel.find((i) => (i.type === 'shape' || i.type === 'arrow' || i.type === 'text') && i.fontSize) as any) : undefined
      textSizes.set(ft ? nearestKey(ft.type === 'shape' ? LABEL_SIZES : ft.type === 'arrow' ? ARROW_LABEL_SIZES : TEXT_SIZES, ft.fontSize) : st.textSize.value)
      const grouped = sel.length > 0 && sel.every((i) => i.groupId && i.groupId === sel[0].groupId)
      groupBtn.classList.toggle('active', grouped)
      groupBtn.title = grouped ? 'Ungroup (Shift+Cmd+G)' : 'Group (Cmd+G)'
      lockBtn.classList.toggle('active', sel.length > 0 && sel.every((i) => i.locked))
    })
    // Which marks are on, for the words being typed or the selected items.
    effect(() => {
      void richTick.value
      void boardTick.value
      void app.state.selection.value
      const rich = activeRich.value
      for (const b of markBtns) b.classList.toggle('active', app.textMarkOn(b.dataset.mark as Mark))
      // Typing: size and colour show the selected words' own (M is the item's size).
      if (rich?.isEditing && rich.canFormat) {
        const size = rich.attr('size')
        textSizes.set(size === null ? undefined : (size ?? 'M'))
        const c = rich.attr('color')
        if (c !== undefined) for (const s of swatches.children) (s as HTMLElement).classList.toggle('active', (s as HTMLElement).dataset.color === c)
      }
    })
    effect(() => {
      zoomLabel.textContent = Math.round(app.camera.state.value.z * 100) + '%'
    })
  }
}

const sep = () => {
  const d = document.createElement('div')
  d.className = 'riff-sep'
  return d
}
