import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Riff as a canvas in the GitHub Copilot app, with a stand-in for Copilot's
 * side (the SDK an extension is given). The Riff extension, the background Riff
 * it starts, the page and the board are real, and the page sits in a frame of
 * another site, as in an app. scripts/record-copilot.mjs does the same with
 * the real Copilot runtime.
 */
test.describe.configure({ mode: 'serial' })

const root = mkdtempSync(join(tmpdir(), 'riff-canvas-'))
const project = join(root, 'shop')
mkdirSync(join(project, '.git'), { recursive: true })
const sent: any[] = []
let canvas: any
let act: (name: string, input?: object, instanceId?: string) => Promise<any>
let frame: Server
let frameUrl = ''
/** What the stand-in chat does with a question from Riff. */
let reply: (prompt: string) => Promise<string> = async () => 'ok'

test.beforeAll(async () => {
  Object.assign(process.env, { RIFF_HOME: join(root, 'riff-home'), RIFF_BOARDS: join(root, 'boards'), RIFF_CANVAS_PORT: String(21000 + Math.floor(Math.random() * 9000)), RIFF_IDLE_MS: '3000' })
  const { startCanvas } = await import(pathToFileURL(join(process.cwd(), 'dist-server/copilot.mjs')).href)
  const listeners = new Set<(e: any) => void>()
  const emit = (type: string, data: any) => listeners.forEach((l) => l({ type, data }))
  let n = 0
  await startCanvas(
    {
      CanvasError: class extends Error {
        constructor(readonly code: string, m: string) {
          super(m)
        }
      },
      createCanvas: (o: any) => (canvas = o),
      joinSession: async () => ({
        sessionId: 'chat-1',
        on: (l: any) => (listeners.add(l), () => listeners.delete(l)),
        abort: async () => {},
        send: async (m: any) => {
          sent.push(m)
          const messageId = `m${++n}`
          setTimeout(async () => {
            emit('user.message', { messageId })
            const content = await reply(m.prompt)
            emit('assistant.message', { originatingMessageId: messageId, content })
            emit('session.idle', {})
          }, 50)
          return messageId
        },
      }),
    },
    { node: process.execPath },
  )
  act = async (actionName, input = {}, instanceId = 'riff') => {
    const r = await canvas.actions.find((a: any) => a.name === actionName).handler({ instanceId, actionName, input })
    return r.binaryResultsForLlm ? r : JSON.parse(r.textResultForLlm)
  }
  frame = createServer((_q, s) => s.writeHead(200, { 'content-type': 'text/html' }).end('<body style="margin:0"><iframe id="canvas" style="border:0;width:100vw;height:100vh"></iframe>'))
  await new Promise<void>((r) => frame.listen(0, '127.0.0.1', r))
  frameUrl = `http://localhost:${(frame.address() as any).port}`
})
test.afterAll(() => {
  canvas?.onClose({ instanceId: 'riff' })
  canvas?.onClose({ instanceId: 'second' })
  frame?.close()
})

const show = async (page: Page, url: string) => {
  await page.goto(frameUrl)
  await page.evaluate((u) => ((document.getElementById('canvas') as HTMLIFrameElement).src = u), url)
  const f = page.frameLocator('#canvas')
  await expect(f.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  await f.locator('body[data-ready=true]').waitFor()
  return f
}
const inPanel = (page: Page) => page.frames().find((f) => f !== page.mainFrame())!

test("opens this project's board, and both sides work on it", async ({ page }) => {
  const opened = await canvas.open({ instanceId: 'riff', session: { workingDirectory: project } })
  expect(opened.title).toBe('Riff: shop')
  expect(new URL(opened.url).searchParams.get('board')).toBe('shop')
  // The agent may be quicker than the panel: its call waits for the page.
  const early = act('get_view')
  await show(page, opened.url)
  expect((await early).board).toBe('shop')

  const made = await act('apply_ops', { ops: [{ op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, text: 'Cart' }, { op: 'create', ref: 'b', type: 'shape', x: 300, y: 0, text: 'Pay' }, { op: 'create', type: 'arrow', from: '$a', to: '$b' }] })
  expect(made.board).toBe('shop')
  await expect.poll(() => inPanel(page).evaluate(() => (window as any).__riff.app.board.all().length)).toBe(3)
  // The person selects something in the panel; the agent knows what "this" is.
  await inPanel(page).evaluate((id) => (window as any).__riff.app.state.select([id]), made.created.b)
  await expect.poll(async () => (await act('get_view')).selection.map((s: any) => s.text)).toEqual(['Pay'])
  const pic = await act('snapshot')
  expect(pic.binaryResultsForLlm[0]).toMatchObject({ type: 'image', mimeType: 'image/png' })
  expect(pic.binaryResultsForLlm[0].data.length).toBeGreaterThan(1000)
  // Anything the menus can do.
  expect((await act('use_app', { command: 'list_commands' })).commands.find((c: any) => c.id === 'duplicate')).toMatchObject({ available: true })
  await act('use_app', { command: 'run_command', args: { id: 'duplicate' } })
  expect((await act('find_items', { text: 'Pay' })).count).toBe(2)
  await expect(act('use_app', { command: 'run_command', args: { id: 'dist-x' } })).rejects.toThrow(/isn't available right now/)
  await expect(act('apply_ops', { ops: [] })).rejects.toThrow(/ops/)
})

test('what the person asks in the panel goes to that chat, and the answer comes back', async ({ page }) => {
  const { url } = await canvas.open({ instanceId: 'riff', session: { workingDirectory: project } })
  await show(page, url)
  reply = async () => {
    await act('apply_ops', { ops: [{ op: 'create', type: 'note', x: 0, y: 300, text: 'from the chat' }] })
    return 'Added a note.'
  }
  await inPanel(page).evaluate(() => (window as any).__riff.app.buddy.ask('add a note under Cart'))
  await expect.poll(() => inPanel(page).evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))).toMatchObject({ who: 'agent', text: 'Added a note.', by: 'Copilot' })
  expect(sent.at(-1).displayPrompt).toBe('add a note under Cart')
  expect(sent.at(-1).prompt).toContain('invoke_canvas_action')
  expect(sent.at(-1).prompt).toContain('instanceId "riff"')
  expect(sent.at(-1).attachments[0].path).toMatch(/view\.png$/)
  expect((await act('find_items', { text: 'from the chat' })).count).toBe(1)

  // A comment, answered in its own thread.
  reply = async () => 'It starts the checkout.'
  const id = await inPanel(page).evaluate(() => (window as any).__riff.app.comments.store.create({ anchor: 'spot', x: 10, y: 10, area: { x: 0, y: 0, w: 200, h: 100 }, text: 'what does this do?' }))
  await expect.poll(() => inPanel(page).evaluate((id) => (window as any).__riff.app.comments.store.get(id), id)).toMatchObject({ status: 'idle', messages: [{ who: 'person' }, { who: 'agent', text: 'It starts the checkout.', by: 'Copilot' }] })
  expect(sent.at(-1).displayPrompt).toBe('what does this do?')
})

test('stays the same panel on another board, and two panels keep apart', async ({ page, context }) => {
  const { url } = await canvas.open({ instanceId: 'riff', session: { workingDirectory: project } })
  await show(page, url)
  await act('use_app', { command: 'new_board', args: { name: 'Ideas', open: true } })
  await expect.poll(async () => (await act('get_view').catch(() => ({ board: null }))).board, { timeout: 15_000 }).toBe('Ideas')
  expect(inPanel(page).url()).toContain('via=chat-1.riff')
  // A link copied here works anywhere.
  expect(await inPanel(page).evaluate(() => (window as any).__riff.app.nav.itemUrl('x'))).not.toContain('via=')

  const second = await canvas.open({ instanceId: 'second', input: { board: 'Shop' } })
  expect(second.title).toBe('Riff: shop')
  const other = await context.newPage()
  await show(other, second.url)
  await act('apply_ops', { ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'only in Ideas' }] })
  await act('apply_ops', { ops: [{ op: 'create', type: 'note', x: 0, y: 600, text: 'only in shop' }] }, 'second')
  const texts = (p: Page) => inPanel(p).evaluate(() => (window as any).__riff.app.board.all().map((i: any) => i.text))
  await expect.poll(() => texts(page)).toContain('only in Ideas')
  await expect.poll(() => texts(other)).toContain('only in shop')
  expect(await texts(page)).not.toContain('only in shop')
  expect(await texts(other)).not.toContain('only in Ideas')
  canvas.onClose({ instanceId: 'second' })
  await expect(act('get_view', {}, 'second')).rejects.toThrow(/not open/)
})

test('the background Riff stops by itself when nobody is using it', async () => {
  const { url } = await canvas.open({ instanceId: 'riff', session: { workingDirectory: project } })
  const up = () => fetch(`${new URL(url).origin}/riff/info`).then((r) => r.ok, () => false)
  await new Promise((r) => setTimeout(r, 5000))
  // Still up: the panel is open.
  expect(await up()).toBe(true)
  canvas.onClose({ instanceId: 'riff' })
  await expect.poll(up, { timeout: 15_000 }).toBe(false)
  expect(readFileSync(join(root, 'boards', 'shop.riff')).length).toBeGreaterThan(100)
})
