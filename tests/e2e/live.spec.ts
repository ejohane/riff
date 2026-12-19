import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { Board } from '../../src/core/board'

/**
 * The agent path end to end: a real MCP client starts riff-mcp over stdio,
 * a real browser opens the board it serves, and both edit the same board.
 * (The web app and server are built by the webServer step in playwright.config.)
 */

type Tools = { call: (name: string, args?: Record<string, unknown>) => Promise<any>; close: () => Promise<void>; file: string }

const startServer = async (port: number): Promise<Tools> => {
  const dir = mkdtempSync(join(tmpdir(), 'riff-live-'))
  const file = join(dir, 'plan.riff')
  const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', file, '--port', String(port)], env: { ...(process.env as Record<string, string>), RIFF_HOME: dir }, stderr: 'pipe' })
  const client = new Client({ name: 'riff-test', version: '1.0.0' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args })
    if (r.isError) throw new Error(r.content[0].text)
    const text = r.content.find((c: any) => c.type === 'text')?.text
    const image = r.content.find((c: any) => c.type === 'image')
    return image ? { image, info: text && JSON.parse(text) } : JSON.parse(text)
  }
  return { call, close: () => client.close(), file }
}

test('an agent and a person edit the same board live', async ({ page }) => {
  const port = 7800 + Math.floor(Math.random() * 100)
  const mcp = await startServer(port)
  try {
    const tools = await (mcp as any).call('open_board')
    expect(tools.url).toContain(`127.0.0.1:`)
    await page.goto(tools.url)
    await page.waitForSelector('body[data-ready=true]')
    await expect(page.locator('.riff-live')).toHaveText('Live')

    // The agent draws a flowchart: it appears in the open tab.
    const r = await mcp.call('apply_ops', {
      ops: [
        { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, text: 'Idea' },
        { op: 'create', ref: 'b', type: 'shape', kind: 'diamond', x: 280, y: -10, text: 'Worth it?' },
        { op: 'create', ref: 'ab', type: 'arrow', from: '$a', to: '$b' },
      ],
    })
    await expect.poll(() => page.evaluate(() => (window as any).__riff.app.board.size)).toBe(3)
    await expect(page.locator('.riff-live')).toHaveText('Agent changed the board')

    // The person selects a shape; the agent sees the selection.
    await page.evaluate((id) => (window as any).__riff.app.state.select([id]), r.created.b)
    await expect.poll(async () => (await mcp.call('get_view').catch(() => ({ selection: [] }))).selection.map((s: any) => s.text)).toEqual(['Worth it?'])

    // The person edits; the agent reads the change.
    await page.evaluate((id) => (window as any).__riff.app.board.update(id, { text: 'Ship it' }), r.created.a)
    await expect.poll(async () => (await mcp.call('find_items', { text: 'ship it' })).count).toBe(1)

    // The agent looks at the board as a picture.
    const snap = await mcp.call('snapshot', { ids: [r.created.a, r.created.b] })
    expect(snap.image.mimeType).toBe('image/png')
    expect(Buffer.from(snap.image.data, 'base64').length).toBeGreaterThan(2000)

    // The agent moves the person's view.
    await mcp.call('show', { ids: [r.created.b] })
    await expect.poll(() => page.evaluate(() => (window as any).__riff.app.camera.z)).toBeGreaterThan(1.5)

    // Cmd+Z in the tab takes back the agent's edit... but not the person's own rename first.
    await page.evaluate(() => (window as any).__riff.app.undo())
    await page.evaluate(() => (window as any).__riff.app.undo())
    await expect.poll(async () => (await mcp.call('read_board')).count).toBe(0)
  } finally {
    await mcp.close()
  }
  // Saved to the board file on disk.
  await expect.poll(() => existsSync(mcp.file)).toBe(true)
})

test('the board file is the source of truth across restarts', async ({ page }) => {
  const port = 7900 + Math.floor(Math.random() * 90)
  const first = await startServer(port)
  await first.call('apply_ops', { ops: [{ op: 'create', type: 'doc', x: 0, y: 0, markdown: '# Notes\n\nFrom the agent.' }] })
  await first.close()
  await new Promise((r) => setTimeout(r, 400))
  const b = new Board(new Y.Doc())
  b.load(new Uint8Array(readFileSync(first.file)))
  expect(b.size).toBe(1)

  // A second session (another agent, another day) opens the same file.
  const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', first.file, '--port', String(port + 1)], stderr: 'pipe' })
  const client = new Client({ name: 'riff-test-2', version: '1.0.0' })
  await client.connect(transport)
  const r: any = await client.callTool({ name: 'read_board', arguments: {} })
  expect(JSON.parse(r.content[0].text).items[0].markdown).toBe('# Notes\n\nFrom the agent.')
  const open: any = await client.callTool({ name: 'open_board', arguments: {} })
  await page.goto(JSON.parse(open.content[0].text).url)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-doc, [data-type=doc]').first()).toContainText('From the agent.')
  await client.close()
})
