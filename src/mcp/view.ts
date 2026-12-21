/**
 * Riff inside a chat app: the page an MCP App host (Claude, VS Code's Copilot
 * chat, the GitHub Copilot app, ChatGPT) shows when the agent calls
 * open_board. Built into one self-contained HTML file (`npm run build:view`)
 * that riff-mcp serves as ui://riff/board.html.
 *
 * It is the whole Riff app on the person's own board, live: the board lives in
 * the Riff they are running, and this view joins it like a browser tab, through
 * the host (see toolSocket.ts and server/link.ts).
 */
import { App as McpApp } from '@modelcontextprotocol/ext-apps'
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { urlMode } from '../core/assets'
import { itemBox, type Item } from '../core/board'
import { boxUnion } from '../core/geom'
import { ToolSocket, type CallLink } from './toolSocket'
import '../styles.css'
import './view.css'

/** A height that shows a useful piece of board without taking over the chat. */
const INLINE_HEIGHT = 560

// Sandboxes without allow-same-origin throw on storage. Riff only keeps
// small preferences there, so a page-lifetime stand-in is fine.
for (const name of ['localStorage', 'sessionStorage'] as const) {
  try {
    void window[name].length
  } catch {
    const data = new Map<string, string>()
    const store: Storage = {
      get length() {
        return data.size
      },
      key: (i) => [...data.keys()][i] ?? null,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, String(v)),
      removeItem: (k) => void data.delete(k),
      clear: () => data.clear(),
    }
    Object.defineProperty(window, name, { value: store, configurable: true })
  }
}
// The sandbox allows data: pictures, not blob: ones.
urlMode.data = true

const root = document.getElementById('app')!
const bar = document.createElement('div')
bar.className = 'riff-chatbar'
bar.innerHTML = `<span class="riff-chatbar-logo" aria-hidden="true"></span><b class="riff-chatbar-name">Riff</b><span class="riff-chatbar-board"></span><span class="riff-chatbar-gap"></span>`
const boardLabel = bar.querySelector<HTMLElement>('.riff-chatbar-board')!
const button = (label: string, testid: string) => {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  b.dataset.testid = testid
  b.hidden = true
  bar.append(b)
  return b
}
const browserBtn = button('Open in browser', 'chat-open-browser')
const fullBtn = button('Full screen', 'chat-fullscreen')
document.body.insertBefore(bar, root)

const note = document.createElement('div')
note.className = 'riff-chatnote'
note.textContent = 'Opening the board…'
root.append(note)

const host = new McpApp({ name: 'Riff', version: '0.4.0' }, {}, { autoResize: false })
let mode: string = 'inline'
let boardUrl = ''
let sized = ''
/** Ask for the inline height once per switch back to inline (the host answers size changes with context changes). */
const sizeForMode = () => {
  if (mode === sized) return
  sized = mode
  if (mode !== 'fullscreen') void host.sendSizeChanged({ height: INLINE_HEIGHT })
}

const applyContext = (ctx?: McpUiHostContext) => {
  if (!ctx) return
  if (ctx.displayMode) mode = ctx.displayMode
  document.body.dataset.mode = mode
  const modes = ctx.availableDisplayModes ?? []
  fullBtn.hidden = !modes.includes('fullscreen')
  fullBtn.textContent = mode === 'fullscreen' ? 'Back to chat' : 'Full screen'
  sizeForMode()
}
host.onhostcontextchanged = (ctx) => applyContext({ ...host.getHostContext(), ...ctx })

// open_board's answer names the board (and its address in the browser).
const board = new Promise<{ board: string; url?: string }>((resolve) => {
  host.ontoolresult = (r) => {
    const text = r.content?.find((c) => c.type === 'text')?.text
    try {
      const v = JSON.parse(text ?? '')
      if (v.board) return resolve({ board: v.board, url: v.url })
    } catch {
      /* not JSON: a message instead of a board */
    }
    note.textContent = text || 'Riff could not open the board.'
  }
})
// If the answer never comes (some hosts only send the input), go by what was asked for.
host.ontoolinput = (p) => {
  const asked = (p.arguments as { board?: string } | undefined)?.board
  setTimeout(() => resolveFallback(asked), 4000)
}
let resolveFallback = (_asked?: string) => {}

const call: CallLink = async (args) => {
  const r = await host.callServerTool({ name: 'riff_link', arguments: args }, { timeout: 60_000 })
  const text = r.content?.find((c) => c.type === 'text')?.text ?? ''
  if (r.isError) throw new Error(text || 'riff_link failed')
  return JSON.parse(text)
}

fullBtn.addEventListener('click', async () => {
  const want = mode === 'fullscreen' ? 'inline' : 'fullscreen'
  const r = await host.requestDisplayMode({ mode: want })
  applyContext({ ...host.getHostContext(), displayMode: r.mode })
})
browserBtn.addEventListener('click', () => boardUrl && void host.openLink({ url: boardUrl }))

await host.connect()
applyContext(host.getHostContext())
sizeForMode()

const picked = await Promise.race([board, new Promise<{ board: string; url?: string }>((r) => (resolveFallback = (asked) => r({ board: asked ?? '' })))])
const { App } = await import('../app')
let firstOpen: ToolSocket | null = null
const app = new App(root, {
  boardName: picked.board,
  live: true,
  inChat: true,
  blank: true,
  openSocket: (name) => {
    const s = new ToolSocket(call, name)
    firstOpen ??= s
    return s
  },
})
;(window as any).__riff = { app, host }
// A view in a chat is small: when the agent changes something out of sight, glide so it shows.
app.onAgentChange = (ids) => {
  const { state, camera, board } = app
  if (state.focus.peek() || state.editing.peek()) return
  const items = ids.map((id) => board.get(id)).filter((it): it is Item => !!it && !it.parentId)
  const box = boxUnion(items.map(itemBox))
  if (!box) return
  const v = camera.viewportWorld()
  if (box.x >= v.x && box.y >= v.y && box.x + box.w <= v.x + v.w && box.y + box.h <= v.y + v.h) return
  camera.animateTo(camera.fitState(boxUnion([box, v])!, 40, 1), 420)
}
note.remove()
await app.start()
const shown = firstOpen as ToolSocket | null
const name = shown?.info?.board ?? picked.board
boardLabel.textContent = name
boardUrl = shown?.info?.url ?? picked.url ?? ''
browserBtn.hidden = !boardUrl
// Tell the model what the person sees, so "this board" means this one.
void host.updateModelContext?.({ content: [{ type: 'text', text: `The live Riff board "${name}" is shown in the conversation. The person can draw on it; read it with read_board (board: "${name}").` }] }).catch(() => {})
