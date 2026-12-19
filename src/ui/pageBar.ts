import { effect } from '@preact/signals-core'
import type { App } from '../app'
import type { ToolId } from '../core/state'
import { ICONS } from './toolbar'

const WRITE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6M9 20h6M12 4v16"/></svg>`

/**
 * While a document is open as a page, the board's tools step aside. This
 * small rail on the right is all that is left of them: keep writing, or mark
 * up the page with a pen, a highlighter or the eraser. Ink still belongs to
 * the document.
 */
export class PageBar {
  readonly el: HTMLDivElement

  constructor(container: HTMLElement, app: App) {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-pagebar'
    el.dataset.testid = 'pagebar'
    el.hidden = true
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      // Keep the caret in the page when picking Write.
      e.preventDefault()
    })
    const tools: { id: 'write' | ToolId; title: string; icon: string }[] = [
      { id: 'write', title: 'Write (Esc from a pen)', icon: WRITE },
      { id: 'draw', title: 'Pen: mark up the page', icon: ICONS.draw },
      { id: 'highlight', title: 'Highlighter', icon: ICONS.highlight },
      { id: 'eraser', title: 'Eraser', icon: ICONS.eraser },
    ]
    const btns = new Map<string, HTMLButtonElement>()
    for (const t of tools) {
      const b = document.createElement('button')
      b.className = 'riff-btn'
      b.dataset.testid = `page-${t.id}`
      b.title = t.title
      b.setAttribute('aria-label', t.title)
      b.innerHTML = t.icon
      b.addEventListener('click', () => {
        if (t.id === 'write') app.writeOnPage()
        else app.state.tool.value = t.id as ToolId
      })
      btns.set(t.id, b)
      el.append(b)
    }
    container.append(el)
    effect(() => {
      const page = app.state.page.value
      const tool = app.state.tool.value
      void app.state.editing.value
      el.hidden = !page
      const active = tool === 'select' ? 'write' : tool
      for (const [id, b] of btns) b.classList.toggle('active', id === active)
    })
  }
}
