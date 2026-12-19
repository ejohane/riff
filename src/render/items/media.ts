import type { Board, FileItem, ImageItem, Item, LinkItem, MediaItem, PdfItem } from '../../core/board'
import { assetData, assetUrl, formatBytes, whenAsset } from '../../core/assets'
import { openPdf, pdfLayout, pdfPageSizes } from '../pdf'
import { applyFrame, baseEl, type ItemView } from './types'

/**
 * Views for what gets pasted or dropped onto a board: pictures, PDFs, video
 * and audio, other files, and link cards. Like every item they ignore the
 * pointer, so ink, selection and dragging work on top of them; the few
 * buttons on them (open, download) take clicks of their own.
 */

const div = (cls: string, parent?: HTMLElement) => {
  const d = document.createElement('div')
  d.className = cls
  parent?.append(d)
  return d
}

/** A button on an item that works without selecting the item. */
const itemButton = (label: string, title: string, onClick: () => void) => {
  const b = document.createElement('button')
  b.className = 'riff-item-btn'
  b.type = 'button'
  b.textContent = label
  b.title = title
  b.addEventListener('pointerdown', (e) => e.stopPropagation())
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return b
}

export const download = (board: Board, asset: string, name: string) => {
  const url = assetUrl(board, asset)
  if (!url) return
  const a = document.createElement('a')
  a.href = url
  a.download = name || 'file'
  a.click()
}

export const openLink = (url: string) => window.open(url, '_blank', 'noopener,noreferrer')

// ------------------------------------------------------------------ image

export class ImageView implements ItemView {
  readonly el: HTMLElement
  private img: HTMLImageElement
  private prev?: ImageItem
  private stop = () => {}

  constructor(
    item: ImageItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.img = document.createElement('img')
    this.img.alt = item.name
    this.img.draggable = false
    this.img.decoding = 'async'
    this.el.append(this.img)
    this.update(item)
  }

  update(item: Item) {
    const it = item as ImageItem
    applyFrame(this.el, it, this.prev)
    if (!this.prev || this.prev.asset !== it.asset || this.prev.src !== it.src) {
      this.stop()
      if (it.asset) {
        this.el.classList.add('loading')
        this.stop = whenAsset(this.board, it.asset, () => {
          this.img.src = assetUrl(this.board, it.asset!)!
          this.el.classList.remove('loading')
        })
      } else if (it.src) {
        this.img.referrerPolicy = 'no-referrer'
        this.img.src = it.src
      }
    }
    this.prev = it
  }

  destroy() {
    this.stop()
    this.el.remove()
  }
}

// ------------------------------------------------------------------ PDF

/** Pages wider than this many screen pixels are re-drawn sharper after zooming. */
const MAX_PAGE_PX = 4096

export class PdfView implements ItemView {
  readonly el: HTMLElement
  private pagesEl: HTMLDivElement
  private pages: { el: HTMLDivElement; canvas?: HTMLCanvasElement; width: number; visible: boolean; busy: boolean }[] = []
  private prev?: PdfItem
  private io?: IntersectionObserver
  private stop = () => {}
  private gone = false

  constructor(
    item: PdfItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.pagesEl = div('riff-pdf-pages', this.el)
    const status = div('riff-pdf-status', this.el)
    status.textContent = item.name
    this.update(item)
    this.stop = whenAsset(board, item.asset, () => void this.load(item))
  }

  private async load(item: PdfItem) {
    try {
      const doc = await openPdf(item.asset, () => assetData(this.board, item.asset))
      const sizes = await pdfPageSizes(doc)
      if (this.gone) return
      const { boxes } = pdfLayout(sizes)
      this.io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const p = this.pages.find((p) => p.el === e.target)
          if (!p) continue
          p.visible = e.isIntersecting
          if (p.visible) void this.draw(this.pages.indexOf(p))
        }
      }, { rootMargin: '50%' })
      boxes.forEach((b, i) => {
        const el = div('riff-pdf-page', this.pagesEl)
        el.style.top = b.top * 100 + '%'
        el.style.height = b.height * 100 + '%'
        el.dataset.page = String(i + 1)
        this.pages.push({ el, width: 0, visible: false, busy: false })
        this.io!.observe(el)
      })
      this.el.classList.add('ready')
    } catch {
      this.el.classList.add('failed')
    }
  }

  /** Draw a page at the resolution it has on screen now. */
  private async draw(i: number) {
    const p = this.pages[i]
    if (!p || p.busy || this.gone) return
    const screen = p.el.getBoundingClientRect().width * devicePixelRatio
    // Power-of-two widths: zooming in redraws a page a few times, not every frame.
    const want = Math.min(MAX_PAGE_PX, Math.max(128, 2 ** Math.ceil(Math.log2(Math.max(1, screen)))))
    if (want <= p.width) return
    p.busy = true
    try {
      const doc = await openPdf(this.prev!.asset, () => assetData(this.board, this.prev!.asset))
      const page = await doc.getPage(i + 1)
      const base = page.getViewport({ scale: 1 })
      const vp = page.getViewport({ scale: want / base.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(vp.width)
      canvas.height = Math.round(vp.height)
      await page.render({ canvas, viewport: vp }).promise
      if (this.gone) return
      p.canvas?.remove()
      p.el.append(canvas)
      p.canvas = canvas
      p.width = want
      p.el.classList.add('drawn')
    } finally {
      p.busy = false
    }
  }

  /** After a zoom settles, sharpen the pages on screen. */
  zoomSettled() {
    this.pages.forEach((p, i) => p.visible && void this.draw(i))
  }

  /** How many pages have been drawn (for tests). */
  get drawnPages() {
    return this.pages.filter((p) => p.width > 0).length
  }

  update(item: Item) {
    const it = item as PdfItem
    applyFrame(this.el, it, this.prev)
    this.prev = it
  }

  destroy() {
    this.gone = true
    this.stop()
    this.io?.disconnect()
    this.el.remove()
  }
}

// ------------------------------------------------------------------ video and audio

export class MediaView implements ItemView {
  readonly el: HTMLElement
  private media: HTMLMediaElement
  private prev?: MediaItem
  private stop = () => {}

  constructor(
    item: MediaItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    const audio = item.mime.startsWith('audio/')
    this.el.classList.toggle('audio', audio)
    if (audio) {
      const name = div('riff-media-name', this.el)
      name.textContent = '♪ ' + item.name
    }
    this.media = document.createElement(audio ? 'audio' : 'video')
    this.media.controls = true
    this.media.preload = 'metadata'
    if (this.media instanceof HTMLVideoElement) this.media.playsInline = true
    this.el.append(this.media)
    this.update(item)
  }

  update(item: Item) {
    const it = item as MediaItem
    applyFrame(this.el, it, this.prev)
    if (!this.prev || this.prev.asset !== it.asset) {
      this.stop()
      this.stop = whenAsset(this.board, it.asset, () => {
        // #t=0.1 shows a first frame instead of black before playing.
        this.media.src = assetUrl(this.board, it.asset)! + '#t=0.1'
      })
    }
    this.prev = it
  }

  /** The controls work once you dive in; until then the board gets the pointer. */
  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
  }

  get element() {
    return this.media
  }

  destroy() {
    this.stop()
    this.media.pause()
    this.media.removeAttribute('src')
    this.el.remove()
  }
}

// ------------------------------------------------------------------ other files

const extOf = (name: string) => (/\.([a-z0-9]{1,6})$/i.exec(name)?.[1] ?? '').toUpperCase()

export class FileView implements ItemView {
  readonly el: HTMLElement
  private name: HTMLDivElement
  private meta: HTMLDivElement
  private badge: HTMLDivElement
  private prev?: FileItem

  constructor(
    item: FileItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.badge = div('riff-file-badge', this.el)
    const text = div('riff-file-text', this.el)
    this.name = div('riff-file-name', text)
    this.meta = div('riff-file-meta', text)
    this.el.append(itemButton('↓', 'Download', () => this.prev && download(this.board, this.prev.asset, this.prev.name)))
    this.update(item)
  }

  update(item: Item) {
    const it = item as FileItem
    applyFrame(this.el, it, this.prev)
    if (!this.prev || this.prev.name !== it.name || this.prev.bytes !== it.bytes) {
      this.badge.textContent = extOf(it.name) || 'FILE'
      this.name.textContent = it.name
      this.meta.textContent = `${formatBytes(it.bytes)}${it.mime ? ' · ' + it.mime : ''}`
    }
    this.prev = it
  }

  destroy() {
    this.el.remove()
  }
}

// ------------------------------------------------------------------ link cards

export class LinkView implements ItemView {
  readonly el: HTMLElement
  private pic: HTMLDivElement
  private title: HTMLDivElement
  private desc: HTMLDivElement
  private site: HTMLDivElement
  private icon: HTMLImageElement
  private prev?: LinkItem

  constructor(item: LinkItem) {
    this.el = baseEl(item)
    this.pic = div('riff-link-pic', this.el)
    const body = div('riff-link-body', this.el)
    this.title = div('riff-link-title', body)
    this.desc = div('riff-link-desc', body)
    const foot = div('riff-link-site', body)
    this.icon = document.createElement('img')
    this.icon.alt = ''
    this.icon.referrerPolicy = 'no-referrer'
    this.icon.addEventListener('error', () => (this.icon.hidden = true))
    this.site = document.createElement('div')
    foot.append(this.icon, this.site)
    this.el.append(itemButton('↗', 'Open the page in a new tab', () => this.prev && openLink(this.prev.url)))
    this.update(item)
  }

  update(item: Item) {
    const it = item as LinkItem
    applyFrame(this.el, it, this.prev)
    const p = this.prev
    if (!p || p.title !== it.title || p.description !== it.description || p.site !== it.site || p.url !== it.url) {
      this.title.textContent = it.title || it.url
      this.desc.textContent = it.description ?? ''
      this.site.textContent = it.site || it.url
      this.el.classList.toggle('pending', it.site === undefined)
    }
    if (!p || p.image !== it.image) {
      this.pic.textContent = ''
      this.el.classList.toggle('has-pic', !!it.image)
      if (it.image) {
        const img = document.createElement('img')
        img.alt = ''
        img.draggable = false
        img.referrerPolicy = 'no-referrer'
        img.decoding = 'async'
        // A preview picture that won't load: show the card without one.
        img.addEventListener('error', () => this.el.classList.remove('has-pic'))
        img.src = it.image
        this.pic.append(img)
      }
    }
    if (!p || p.icon !== it.icon) {
      this.icon.hidden = !it.icon
      if (it.icon) this.icon.src = it.icon
    }
    this.prev = it
  }

  destroy() {
    this.el.remove()
  }
}
