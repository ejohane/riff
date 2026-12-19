import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import { Board } from '../../src/core/board'

/**
 * Paste through a real Riff server (riff-mcp, as an agent starts it): link
 * cards get their preview from the server, and pasted files reach the board
 * file on disk and the agent.
 */

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url))

/** A small website: one page with a preview, one that refuses to be framed, and its picture. */
const site = async () => {
  const png = readFileSync(join(FIXTURES, 'photo.png'))
  const server: Server = createServer((req, res) => {
    if (req.url === '/social.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(png)
    if (req.url === '/post')
      return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html><head>
        <title>Ignored title</title>
        <meta property="og:title" content="Designing calm software">
        <meta property="og:description" content="Notes on building tools that stay out of your way.">
        <meta property="og:image" content="/social.png"><meta property="og:site_name" content="Field Notes">
      </head><body><h1>Designing calm software</h1></body></html>`)
    if (req.url === '/locked')
      return void res.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY' }).end('<title>Locked page</title>')
    res.writeHead(404).end()
  })
  // 127.0.0.2 is this computer too, but Riff treats only localhost and 127.0.0.1 as
  // "an app running here" (embedded live), so this site is handled like any website.
  await new Promise<void>((r) => server.listen(0, '127.0.0.2', r))
  return { url: `http://127.0.0.2:${(server.address() as any).port}`, close: () => server.close() }
}

test('link cards get a title, summary and picture from the Riff server; files reach the board file', async ({ page }) => {
  const web = await site()
  const dir = mkdtempSync(join(tmpdir(), 'riff-paste-'))
  const file = join(dir, 'paste.riff')
  const port = 7700 + Math.floor(Math.random() * 90)
  const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', file, '--port', String(port)], env: { ...(process.env as Record<string, string>), RIFF_HOME: dir, NO_PROXY: '127.0.0.1,127.0.0.2,localhost' }, stderr: 'pipe' })
  const client = new Client({ name: 'riff-test', version: '1.0.0' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => JSON.parse(((await client.callTool({ name, arguments: args })) as any).content[0].text)
  try {
    const { url } = await call('open_board')
    await page.goto(url)
    await page.waitForSelector('body[data-ready=true]')
    await expect(page.locator('.riff-live')).toHaveText('Live')

    // Paste two links.
    await page.mouse.move(500, 400)
    await page.evaluate((u) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', `${u}/post\n${u}/locked`)
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, web.url)
    const card = page.locator('.riff-link.has-pic')
    await expect(card.locator('.riff-link-title')).toHaveText('Designing calm software')
    await expect(card.locator('.riff-link-desc')).toHaveText('Notes on building tools that stay out of your way.')
    await expect(card.locator('.riff-link-site')).toContainText('Field Notes')
    await expect.poll(() => card.locator('.riff-link-pic img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1200)
    const locked = page.locator('.riff-link:not(.has-pic)')
    await expect(locked.locator('.riff-link-title')).toHaveText('Locked page')
    const items = await page.evaluate(() => (window as any).__riff.app.board.all())
    expect(items.find((i: any) => i.title === 'Locked page').embeddable).toBe(false)
    expect(items.find((i: any) => i.title === 'Designing calm software').embeddable).toBe(true)
    // The preview is not its own undo step: one undo removes both cards.
    await page.evaluate(() => (window as any).__riff.app.undo())
    await expect.poll(() => page.evaluate(() => (window as any).__riff.app.board.size)).toBe(0)
    await page.evaluate(() => (window as any).__riff.app.redo())

    // Drop a PDF: the agent sees it and the board file holds its bytes.
    await page.evaluate((b64) => {
      const dt = new DataTransfer()
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'spec.pdf', { type: 'application/pdf' }))
      document.querySelector('.riff-viewport')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: 900, clientY: 300, dataTransfer: dt }))
    }, readFileSync(join(FIXTURES, 'spec.pdf')).toString('base64'))
    await expect.poll(async () => (await call('find_items', { type: 'pdf' })).count).toBe(1)
    const found = await call('find_items', { text: 'calm software' })
    expect(found.items[0]).toMatchObject({ type: 'link', title: 'Designing calm software' })

    // The agent adds a link card; the open board fills in its preview.
    await call('apply_ops', { ops: [{ op: 'create', type: 'link', x: 0, y: 900, url: `${web.url}/post` }] })
    await expect(page.locator('.riff-link.has-pic')).toHaveCount(2)
  } finally {
    await client.close()
    web.close()
  }
  await new Promise((r) => setTimeout(r, 500))
  const saved = new Board(new Y.Doc())
  saved.load(new Uint8Array(readFileSync(file)))
  const pdf = saved.all().find((i) => i.type === 'pdf') as any
  const bytes = (saved.doc.getMap('assets').get(pdf.asset) as Y.Map<unknown>).get('data') as Uint8Array
  expect(bytes.length).toBe(readFileSync(join(FIXTURES, 'spec.pdf')).length)
})
