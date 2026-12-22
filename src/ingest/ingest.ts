import type { App } from '../app'
import { boxUnion } from '../core/geom'
import type { EmbedItem, Item, LinkItem, NewItem } from '../core/board'
import { linkKind, onlyUrls, resolveEmbed } from '../core/embeds'
import { assetData, assetsOf, assetInfo, fromBase64, putAsset, toBase64, MAX_ASSET_BYTES, formatBytes } from '../core/assets'
import { bareUnfurl, type Unfurl } from '../core/unfurl'
import { NOTE_COLORS } from '../tools/tools'
import { isHosted } from '../sync/hosted'
import { openPdf, pdfLayout, pdfPageSizes } from '../render/pdf'
import { fileKind, fitSize, layoutAround, mimeFor, textKind, type Size } from './classify'
import { htmlToMarkdown, imageOnlyHtml } from './html'

/**
 * Paste and drop anything onto a board: pictures, PDFs, video and audio,
 * any other file, links, and text. It all lands where the pointer is (or in
 * the middle of the screen), sized for the zoom you are at, as one undo
 * step. While you are dived into something, it belongs to that item.
 */

export const CLIP_PREFIX = 'riff-items:'

/** Bundle copied items with the bytes of the pictures and files they show, so they paste into another board whole. */
const MAX_CLIP_ASSETS = 20 * 1024 * 1024

type Draft =
  | { kind: 'file'; file: File }
  | { kind: 'url'; url: string; image?: boolean }
  | { kind: 'html'; html: string; text: string }
  | { kind: 'text'; text: string }

/** An item ready to place: its size, and anything to do once it exists. */
interface Ready {
  item: DistributiveOmitXY
  after?: (id: string) => void
}
type DistributiveOmitXY = NewItem extends infer T ? (T extends unknown ? Omit<T, 'x' | 'y'> : never) : never

const LINK_W = 360
const LINK_H_PIC = 316
const LINK_H = 132

export class Ingest {
  /** Where the pointer is over the board, in screen pixels, or null when it's elsewhere. */
  private pointer: { x: number; y: number } | null = null
  private dropZone: HTMLDivElement
  private toastEl: HTMLDivElement
  private toastTimer = 0
  private unfurling = new Set<string>()
  /** Work in progress, so tests and the proof recording can wait for it. */
  pending: Promise<unknown> = Promise.resolve()

  constructor(private app: App) {
    const root = app.renderer.root
    root.addEventListener('pointermove', (e) => (this.pointer = this.local(e)), { passive: true })
    root.addEventListener('pointerleave', () => (this.pointer = null))

    this.dropZone = document.createElement('div')
    this.dropZone.className = 'riff-dropzone'
    this.dropZone.hidden = true
    this.dropZone.innerHTML = '<span></span>'
    this.toastEl = document.createElement('div')
    this.toastEl.className = 'riff-toast'
    this.toastEl.hidden = true
    this.toastEl.setAttribute('role', 'status')
    root.parentElement!.append(this.dropZone, this.toastEl)

    window.addEventListener('paste', (e) => this.onPaste(e))
    root.addEventListener('dragenter', (e) => this.onDragOver(e))
    root.addEventListener('dragover', (e) => this.onDragOver(e))
    root.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget || !root.contains(e.relatedTarget as Node)) this.dropZone.hidden = true
    })
    root.addEventListener('drop', (e) => this.onDrop(e))

    // Link cards made anywhere (another tab, an agent, an older version) get their preview here.
    app.board.onChange((c) => {
      for (const id of c.added) {
        const it = app.board.get(id)
        if (it?.type === 'link' && it.site === undefined) void this.unfurl(id)
      }
    })
    for (const it of app.board.all()) if (it.type === 'link' && it.site === undefined) void this.unfurl(it.id)
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.app.renderer.root.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private worldAt(screen: { x: number; y: number } | null) {
    return screen ? this.app.camera.screenToWorld(screen) : this.app.viewportCenter()
  }

  // ---------------------------------------------------------------- events

  private onPaste(e: ClipboardEvent) {
    const dt = e.clipboardData
    if (!dt) return
    const a = document.activeElement as HTMLElement | null
    const inField = !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')
    const typing = inField || !!a?.isContentEditable || !!this.app.state.editing.peek()
    const files = filesOf(dt)
    // Files go on the board even from inside a document; text you paste while typing stays where you type.
    if (inField || (typing && !files.length)) return
    const text = dt.getData('text/plain')
    if (!files.length && text.startsWith(CLIP_PREFIX)) {
      e.preventDefault()
      void this.pasteRiff(text.slice(CLIP_PREFIX.length), this.pointer)
      return
    }
    const drafts = draftsOf(dt, files)
    if (!drafts.length) return
    e.preventDefault()
    void this.add(drafts, this.pointer)
  }

  private accepts(dt: DataTransfer | null) {
    if (!dt || this.app.state.editing.peek()) return false
    const t = [...dt.types]
    return t.includes('Files') || t.includes('text/uri-list') || t.includes('text/plain') || t.includes('text/html')
  }

  private onDragOver(e: DragEvent) {
    if (!this.accepts(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'copy'
    if (this.dropZone.hidden) {
      const f = this.app.state.focus.peek()
      const where = f ? this.app.renderer.cardTitle(this.app.board.get(f)!) : ''
      this.dropZone.firstElementChild!.textContent = where ? `Drop to add to ${where}` : 'Drop to add to the board'
      this.dropZone.hidden = false
    }
  }

  private onDrop(e: DragEvent) {
    this.dropZone.hidden = true
    if (!this.accepts(e.dataTransfer)) return
    e.preventDefault()
    const dt = e.dataTransfer!
    const files = filesOf(dt)
    const text = dt.getData('text/plain')
    if (!files.length && text.startsWith(CLIP_PREFIX)) return void this.pasteRiff(text.slice(CLIP_PREFIX.length), this.local(e))
    void this.add(draftsOf(dt, files), this.local(e))
  }

  /** Files from the toolbar's picker. */
  addFiles(files: File[]) {
    return this.add(files.map((file) => ({ kind: 'file', file })), null)
  }

  // ---------------------------------------------------------------- adding

  /** Turn drafts into items around a screen point (or the middle of the screen). */
  add(drafts: Draft[], screen: { x: number; y: number } | null): Promise<string[]> {
    const run = this.run(drafts, screen)
    this.pending = run.catch(() => {})
    return run
  }

  private async run(drafts: Draft[], screen: { x: number; y: number } | null): Promise<string[]> {
    if (!drafts.length) return []
    const at = this.worldAt(screen)
    const u = this.app.unitToFit(960, 720)
    const slow = drafts.some((d) => d.kind === 'file' && d.file.size > 2_000_000)
    if (slow) this.toast(`Adding ${drafts.length === 1 ? (drafts[0] as { file: File }).file.name : drafts.length + ' files'}…`, 0)
    const ready: Ready[] = []
    const problems: string[] = []
    for (const d of drafts) {
      try {
        ready.push(...(await this.prepare(d, u)))
      } catch (err) {
        problems.push((err as Error).message)
      }
    }
    if (problems.length) this.toast(problems[0])
    else if (slow) this.hideToast()
    if (!ready.length) return []
    const sizes: Size[] = ready.map((r) => ({ w: r.item.w, h: r.item.h }))
    const spots = layoutAround(sizes, at, 24 * u, 1800 * u, 320 * u)
    const board = this.app.board
    const ids: string[] = []
    board.stopCapturing()
    board.transact(() => {
      ready.forEach((r, i) => {
        const id = board.create({ ...r.item, x: spots[i].x, y: spots[i].y } as NewItem)
        r.after?.(id)
        ids.push(id)
      })
    })
    board.stopCapturing()
    this.app.state.tool.value = 'select'
    this.app.state.select(ids)
    return ids
  }

  private async prepare(d: Draft, u: number): Promise<Ready[]> {
    switch (d.kind) {
      case 'file':
        return [await this.prepareFile(d.file, u)]
      case 'url':
        return [this.prepareUrl(d.url, u, d.image)]
      case 'html': {
        const md = htmlToMarkdown(d.html) || d.text
        return md.trim() ? [this.prepareText(md, u)] : []
      }
      case 'text':
        return d.text.trim() ? [this.prepareText(d.text, u)] : []
    }
  }

  private async prepareFile(file: File, u: number): Promise<Ready> {
    if (file.size > MAX_ASSET_BYTES) throw new Error(`${file.name} is too big (${formatBytes(file.size)}). The limit is ${formatBytes(MAX_ASSET_BYTES)}.`)
    const name = file.name || 'Pasted file'
    const mime = mimeFor(name, file.type)
    const kind = fileKind(name, mime, file.size)
    const board = this.app.board
    if (kind === 'text') {
      const text = await file.text()
      return this.prepareText(text, u, /\.(md|markdown|mdown)$/i.test(name) || mime.includes('markdown'), name)
    }
    const data = new Uint8Array(await file.arrayBuffer())
    if (kind === 'image') {
      const dims = await imageSize(file)
      const asset = await putAsset(board, data, { mime, name, width: dims?.w, height: dims?.h })
      // Retina screenshots are twice their size in pixels: show them at the size they were on screen.
      const hiDpi = dims && dims.w >= 1600 && devicePixelRatio > 1 ? devicePixelRatio : 1
      const s = fitSize((dims?.w ?? 0) / hiDpi, (dims?.h ?? 0) / hiDpi, 960, 720)
      return { item: { type: 'image', w: s.w * u, h: s.h * u, asset, name: file.name ? name : 'Pasted image', mime } }
    }
    if (kind === 'pdf') {
      const asset = await putAsset(board, data, { mime: 'application/pdf', name })
      let aspect = 1.294
      let pages = 1
      try {
        const doc = await openPdf(asset, () => assetData(board, asset))
        const sizes = await pdfPageSizes(doc)
        aspect = pdfLayout(sizes).aspect
        pages = doc.numPages
      } catch {
        throw new Error(`${name} doesn't look like a PDF Riff can read.`)
      }
      const w = 612
      return { item: { type: 'pdf', w: w * u, h: w * aspect * u, asset, name, pages } }
    }
    if (kind === 'media') {
      const asset = await putAsset(board, data, { mime, name })
      if (mime.startsWith('audio/')) return { item: { type: 'media', w: 360 * u, h: 96 * u, s: u, asset, name, mime } }
      const dims = await videoSize(file)
      const s = fitSize(dims?.w ?? 640, dims?.h ?? 360, 640, 480)
      return { item: { type: 'media', w: s.w * u, h: s.h * u, s: u, asset, name, mime } }
    }
    const asset = await putAsset(board, data, { mime, name })
    return { item: { type: 'file', w: 320 * u, h: 84 * u, s: u, asset, name, mime, bytes: file.size } }
  }

  private prepareUrl(url: string, u: number, image = false): Ready {
    const kind = image ? 'image' : linkKind(url)
    if (kind === 'embed') {
      const info = resolveEmbed(url)!
      return { item: { type: 'embed', w: info.w * u, h: (info.h + 28) * u, s: u, url, title: info.title } }
    }
    if (kind === 'image') {
      const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'Image')
      return { item: { type: 'image', w: 480 * u, h: 360 * u, src: url, name, mime: '' } }
    }
    return { item: { type: 'link', w: LINK_W * u, h: LINK_H_PIC * u, s: u, url, title: bareUnfurl(url).title } }
  }

  private prepareText(text: string, u: number, markdown = true, name?: string): Ready {
    if (!name && textKind(text) === 'note') {
      return { item: { type: 'note', w: 220 * u, h: 220 * u, s: u, text: text.trim(), color: NOTE_COLORS[0] } }
    }
    let md = markdown ? text : text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ')).join('\n\n')
    if (name && !/^\s*#\s/.test(md)) md = `# ${name.replace(/\.[a-z0-9]+$/i, '')}\n\n${md}`
    const lines = md.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 60)), 0)
    const h = Math.min(900, Math.max(220, 48 + lines * 26))
    return {
      item: { type: 'doc', w: 560 * u, h: h * u, s: u },
      // The markdown parser is its own chunk, loaded on first use.
      after: (id) => void import('../agent/docText').then(({ setDocMarkdown }) => setDocMarkdown(this.app.board.docContent(id)!, md)),
    }
  }

  // ---------------------------------------------------------------- link cards

  /** Fill in a link card's title, summary and picture. Not an undo step of its own. */
  async unfurl(id: string) {
    if (this.unfurling.has(id)) return
    this.unfurling.add(id)
    try {
      const it = this.app.board.get(id) as LinkItem | undefined
      if (!it || it.type !== 'link') return
      let info: Unfurl = bareUnfurl(it.url)
      if (isHosted()) {
        try {
          const r = await fetch(`/riff/unfurl?url=${encodeURIComponent(it.url)}`, { headers: { 'x-riff': '1' } })
          if (r.ok) info = await r.json()
        } catch {
          /* offline: the bare card stays */
        }
      }
      const now = this.app.board.get(id) as LinkItem | undefined
      if (!now || now.type !== 'link' || now.url !== it.url) return
      const s = now.s ?? 1
      const patch: Partial<LinkItem> = { title: now.title && now.title !== bareUnfurl(now.url).title ? now.title : info.title, site: info.site ?? '', embeddable: info.embeddable }
      if (info.description) patch.description = info.description
      if (info.image) patch.image = info.image
      if (info.icon) patch.icon = info.icon
      // Cards start tall enough for a picture; without one they shrink, from the top down.
      if (!info.image && Math.abs(now.h - LINK_H_PIC * s) < 1) patch.h = LINK_H * s
      this.app.board.transact(() => this.app.board.update(id, patch), 'unfurl')
    } finally {
      this.unfurling.delete(id)
    }
  }

  /** A link card becomes the live page, or an embed becomes a link card, in the same spot. */
  toggleLinkEmbed(id: string) {
    const board = this.app.board
    const it = board.get(id)
    if (!it || (it.type !== 'link' && it.type !== 'embed')) return null
    const s = it.s ?? 1
    const base = { x: it.x, y: it.y, z: it.z, s, ...(it.parentId ? { parentId: it.parentId } : { parentId: null }), ...(it.rot ? { rot: it.rot } : {}) }
    let next: NewItem
    if (it.type === 'link') {
      const info = resolveEmbed(it.url)
      if (!info) return null
      const w = Math.max(it.w, 800 * s)
      next = { ...base, type: 'embed', w, h: (w / s) * (info.h / info.w) * s + 28 * s, url: it.url, title: it.title || info.title } as NewItem
    } else {
      next = { ...base, type: 'link', w: LINK_W * s, h: LINK_H_PIC * s, url: (it as EmbedItem).url, title: it.title } as NewItem
    }
    board.stopCapturing()
    let nid = ''
    board.transact(() => {
      board.delete([id])
      nid = board.create(next)
    })
    board.stopCapturing()
    this.app.state.select([nid])
    return nid
  }

  // ---------------------------------------------------------------- copying between boards

  /** What Copy puts on the clipboard: the items, plus the bytes of pictures and files they show. */
  clipboardText(items: Item[]) {
    const assets: Record<string, { info: unknown; data: string }> = {}
    let total = 0
    for (const id of assetsOf(items)) {
      const data = assetData(this.app.board, id)
      if (!data || total + data.byteLength > MAX_CLIP_ASSETS) continue
      total += data.byteLength
      assets[id] = { info: assetInfo(this.app.board, id), data: toBase64(data) }
    }
    return CLIP_PREFIX + JSON.stringify(Object.keys(assets).length ? { items, assets } : items)
  }

  /** Paste text that didn't come with a paste event (the menu's Paste, on a phone). */
  async pasteText(text: string) {
    if (!text) return
    if (text.startsWith(CLIP_PREFIX)) return this.pasteRiff(text.slice(CLIP_PREFIX.length), null)
    const dt = new DataTransfer()
    dt.setData('text/plain', text)
    const drafts = draftsOf(dt, [])
    if (drafts.length) await this.add(drafts, null)
  }

  /** Add copied items, keeping their arrangement, centred on a screen point (or the middle of the screen). */
  private async pasteRiff(json: string, screen: { x: number; y: number } | null) {
    // Where the pointer is now, not where it has moved to once the files are in.
    const at = this.worldAt(screen)
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return
    }
    const { items, assets } = Array.isArray(parsed) ? { items: parsed as Item[], assets: {} } : (parsed as { items: Item[]; assets: Record<string, { info: any; data: string }> })
    for (const [id, a] of Object.entries(assets ?? {})) {
      const data = fromBase64(a.data)
      const got = await putAsset(this.app.board, data, a.info ?? { mime: 'application/octet-stream', name: 'file' })
      if (got !== id) console.warn('[riff] pasted asset changed id', id, got)
    }
    // Items inside a copied item come along with it, so only the outer ones count for the middle.
    const copied = new Set(items.map((i) => i.id))
    const box = boxUnion(items.filter((i) => !i.parentId || !copied.has(i.parentId)))
    if (!box) return
    this.app.pasteItems(items, { x: at.x - (box.x + box.w / 2), y: at.y - (box.y + box.h / 2) })
  }

  // ---------------------------------------------------------------- toast

  toast(msg: string, ms = 4000) {
    this.toastEl.textContent = msg
    this.toastEl.hidden = false
    clearTimeout(this.toastTimer)
    if (ms) this.toastTimer = window.setTimeout(() => this.hideToast(), ms)
  }

  private hideToast() {
    this.toastEl.hidden = true
  }
}

// ---------------------------------------------------------------- helpers

const filesOf = (dt: DataTransfer): File[] => {
  const out: File[] = []
  for (const item of dt.items ?? []) {
    if (item.kind !== 'file') continue
    const f = item.getAsFile()
    if (f) out.push(f)
  }
  if (!out.length) for (const f of dt.files ?? []) out.push(f)
  return out
}

/** What's in a paste or drop, best first: files, then links, then rich text, then plain text. */
const draftsOf = (dt: DataTransfer, files: File[]): Draft[] => {
  if (files.length) return files.map((file) => ({ kind: 'file', file }))
  const uriList = dt.getData('text/uri-list')
  const text = dt.getData('text/plain')
  const html = dt.getData('text/html')
  const urls = onlyUrls(text) ?? (uriList ? onlyUrls(uriList.split('\n').filter((l) => !l.startsWith('#')).join(' ')) : null)
  if (urls) return urls.map((url) => ({ kind: 'url', url }))
  if (html) {
    // A picture copied from a web page with nothing else: add the picture.
    const img = imageOnlyHtml(html)
    if (img) return [{ kind: 'url', url: img, image: true }]
    return [{ kind: 'html', html, text }]
  }
  if (text.trim()) return [{ kind: 'text', text }]
  return []
}

const imageSize = (file: Blob) =>
  new Promise<Size | null>((resolve) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    const done = (v: Size | null) => {
      URL.revokeObjectURL(url)
      resolve(v)
    }
    img.onload = () => done({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => done(null)
    img.src = url
  })

const videoSize = (file: Blob) =>
  new Promise<Size | null>((resolve) => {
    const v = document.createElement('video')
    const url = URL.createObjectURL(file)
    const done = (s: Size | null) => {
      clearTimeout(t)
      URL.revokeObjectURL(url)
      v.removeAttribute('src')
      resolve(s)
    }
    const t = setTimeout(() => done(null), 3000)
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => done(v.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : null)
    v.onerror = () => done(null)
    v.src = url
  })
