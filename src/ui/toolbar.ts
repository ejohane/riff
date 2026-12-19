import { effect, signal } from '@preact/signals-core'
import type { App } from '../app'
import { INK_COLORS, type ToolId } from '../core/state'

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

const ICONS: Record<string, string> = {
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
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  save: svg('<path d="M12 3v12m-5-5l5 5 5-5M5 21h14"/>'),
  open: svg('<path d="M12 21V9m-5 5l5-5 5 5M5 3h14"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  perf: svg('<path d="M3 12h4l3-7 4 14 3-7h4"/>'),
}

const TOOLS: { id: ToolId; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'hand', label: 'Hand', key: 'H' },
  { id: 'draw', label: 'Draw', key: 'D' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'shape', label: 'Shape: R box, O ellipse, G diamond', key: 'R' },
  { id: 'arrow', label: 'Arrow', key: 'A' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'note', label: 'Sticky note', key: 'N' },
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

export class Toolbar {
  constructor(container: HTMLElement, app: App) {
    const bar = document.createElement('div')
    bar.className = 'riff-toolbar'
    const toolBtns = new Map<ToolId, HTMLButtonElement>()
    for (const t of TOOLS) {
      const b = button(t.id === 'shape' ? 'rect' : t.id, t.id === 'shape' ? t.label : `${t.label} (${t.key})`, () => (app.state.tool.value = t.id), `tool-${t.id}`)
      toolBtns.set(t.id, b)
      bar.append(b)
    }
    bar.append(sep())
    bar.append(button('doc', 'New document', () => app.addDoc(), 'add-doc'))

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

    // Style panel: colour, fill and shape kind. Shows while a styling tool is
    // active or something styleable is selected, and edits the selection.
    const panel = document.createElement('div')
    panel.className = 'riff-style'
    const swatches = document.createElement('div')
    swatches.className = 'riff-swatches'
    for (const c of INK_COLORS) {
      const s = document.createElement('button')
      s.className = 'riff-swatch'
      s.style.setProperty('--c', c)
      s.title = 'Colour'
      s.dataset.color = c
      s.addEventListener('pointerdown', (e) => e.stopPropagation())
      s.addEventListener('click', () => app.setColor(c))
      swatches.append(s)
    }
    const fills = document.createElement('div')
    fills.className = 'riff-group'
    const fillBtns = (['none', 'tint', 'solid'] as const).map((f) => {
      const b = button(f === 'none' ? 'fillNone' : f === 'tint' ? 'fillTint' : 'fillSolid', `Fill: ${f === 'none' ? 'none' : f === 'tint' ? 'light' : 'solid'}`, () => app.setFill(f), `fill-${f}`)
      b.dataset.fill = f
      fills.append(b)
      return b
    })
    const kinds = document.createElement('div')
    kinds.className = 'riff-group'
    const kindBtns = (['rect', 'ellipse', 'diamond'] as const).map((k) => {
      const b = button(k, k === 'rect' ? 'Box (R)' : k === 'ellipse' ? 'Ellipse (O)' : 'Diamond (G)', () => app.setShapeKind(k), `kind-${k}`)
      b.dataset.kind = k
      kinds.append(b)
      return b
    })
    const kindSep = sep()
    const fillSep = sep()
    panel.append(swatches, fillSep, fills, kindSep, kinds)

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
    top.append(
      button('undo', 'Undo (Cmd+Z)', () => app.undo(), 'undo'),
      button('redo', 'Redo (Shift+Cmd+Z)', () => app.redo(), 'redo'),
      sep(),
      zoomLabel,
      button('fit', 'Zoom to fit (Shift+1)', () => app.zoomToFit()),
      sep(),
      button('save', 'Save board to a file (Cmd+S)', () => void app.saveToFile()),
      button('open', 'Open a board file', () => fileInput.click()),
      button('perf', 'Frame-time overlay (`)', () => app.overlay.toggle()),
      fileInput,
    )

    container.append(panel, bar, embedWrap, top)

    const styled = new Set(['draw', 'shape', 'arrow', 'line', 'text'])
    // Re-evaluate the panel when the tool, the selection or the board changes.
    const boardTick = signal(0)
    app.board.onChange(() => boardTick.value++)
    effect(() => {
      const t = app.state.tool.value
      const sel = [...app.state.selection.value].map((id) => app.board.get(id)).filter(Boolean)
      void boardTick.value
      for (const [id, b] of toolBtns) b.classList.toggle('active', id === t)
      toolBtns.get('shape')!.innerHTML = ICONS[app.state.shapeKind.value]
      const selShapes = sel.filter((i) => i!.type === 'shape')
      const selColored = sel.filter((i) => i!.type !== 'note' && 'color' in i!)
      const showColor = (t === 'select' ? selColored.length > 0 : styled.has(t))
      const showShape = t === 'shape' || (t === 'select' && selShapes.length > 0)
      panel.hidden = !showColor
      fills.hidden = kinds.hidden = fillSep.hidden = kindSep.hidden = !showShape
      // Reflect the selection's style when there is one, else the tool defaults.
      const first = (t === 'select' ? selColored[0] : undefined) as any
      const color = first?.color ?? app.state.color.value
      for (const s of swatches.children) (s as HTMLElement).classList.toggle('active', (s as HTMLElement).dataset.color === color)
      const shape = (t === 'select' ? selShapes[0] : undefined) as any
      const fill = shape?.fill ?? app.state.fill.value
      const kind = shape?.kind ?? app.state.shapeKind.value
      for (const b of fillBtns) b.classList.toggle('active', b.dataset.fill === fill)
      for (const b of kindBtns) b.classList.toggle('active', b.dataset.kind === kind)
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
