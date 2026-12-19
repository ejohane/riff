import type { EmbedItem, Item } from '../../core/board'
import { resolveEmbed } from '../../core/embeds'
import { applyFrame, baseEl, type ItemView } from './types'

/**
 * A live website, video or design. Its iframe exists only while the renderer
 * says it is live (on screen, big enough, under the cap). Otherwise a cheap
 * placeholder shows. The iframe ignores the pointer until the embed is
 * focused with a double-click, so drags and ink over it always reach the
 * canvas.
 */
export class EmbedView implements ItemView {
  readonly el: HTMLElement
  private bar: HTMLDivElement
  private body: HTMLDivElement
  private placeholder: HTMLDivElement
  private iframe: HTMLIFrameElement | null = null
  private prev?: EmbedItem
  private live = false

  constructor(item: EmbedItem) {
    this.el = baseEl(item)
    this.bar = document.createElement('div')
    this.bar.className = 'riff-embed-bar'
    this.body = document.createElement('div')
    this.body.className = 'riff-embed-body'
    this.placeholder = document.createElement('div')
    this.placeholder.className = 'riff-embed-placeholder'
    this.body.append(this.placeholder)
    this.el.append(this.bar, this.body)
    this.update(item)
  }

  update(item: Item) {
    const e = item as EmbedItem
    applyFrame(this.el, e, this.prev)
    if (!this.prev || this.prev.url !== e.url || this.prev.title !== e.title) {
      const info = resolveEmbed(e.url)
      this.bar.textContent = e.title || info?.title || e.url
      this.placeholder.textContent = ''
      if (info?.thumbnail) {
        const img = document.createElement('img')
        img.src = info.thumbnail
        img.alt = ''
        img.draggable = false
        img.loading = 'lazy'
        this.placeholder.append(img)
      }
      const label = document.createElement('span')
      label.textContent = info?.title ?? e.url
      this.placeholder.append(label)
      if (this.iframe && info) this.iframe.src = info.src
    }
    this.prev = e
  }

  get isLive() {
    return this.live
  }

  setLive(live: boolean) {
    if (live === this.live) return
    this.live = live
    if (live) {
      const info = this.prev && resolveEmbed(this.prev.url)
      if (!info) return
      const f = document.createElement('iframe')
      f.src = info.src
      f.loading = 'eager'
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write'
      f.referrerPolicy = 'strict-origin-when-cross-origin'
      this.iframe = f
      this.body.append(f)
      this.el.classList.add('live')
    } else {
      this.iframe?.remove()
      this.iframe = null
      this.el.classList.remove('live')
    }
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
  }

  destroy() {
    this.setLive(false)
    this.el.remove()
  }
}
