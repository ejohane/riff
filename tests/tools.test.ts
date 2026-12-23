import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_COMMANDS } from '../src/buddy/commandList'
import { TOOL_IDS } from '../src/core/state'
import { menuSections } from '../src/ui/menu'
import { askChat, canvasActions, projectOf, toCopilotResult, type ChatEvent, type ChatSession } from '../server/copilot'
import { RiffHost } from '../server/host'
import { RIFF_TOOLS, checkToolInput, toolManifest } from '../server/tools'

describe("Riff's tools: one list, every way in", () => {
  it('describes every tool as plain JSON', () => {
    const all = toolManifest()
    expect(all.map((t) => t.name)).toEqual(RIFF_TOOLS.map((t) => t.name))
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length)
    for (const t of all) {
      expect(t.description.length).toBeGreaterThan(20)
      expect(t.inputSchema.type).toBe('object')
      expect(JSON.parse(JSON.stringify(t))).toEqual(t)
    }
  })

  it('the Copilot canvas offers all of them (its board is already open, so no open_board)', () => {
    expect(canvasActions().map((a) => a.name)).toEqual(RIFF_TOOLS.map((t) => t.name).filter((n) => n !== 'open_board'))
    // Copilot keeps names starting with "canvas." for itself.
    expect(canvasActions().some((a) => a.name.startsWith('canvas.'))).toBe(false)
  })

  it('the running Riff knows every tool on the list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'riff-tools-'))
    process.env.RIFF_HOME = join(dir, 'home')
    const host = new RiffHost('agent', join(dir, 'boards'))
    try {
      for (const t of RIFF_TOOLS) {
        // Some need a tab or real ids; none may be unknown.
        const args: Record<string, Record<string, unknown>> = {
          find_items: { text: 'x' },
          search_boards: { queries: ['x'] },
          copy_items: { from: 'a', ids: ['x'] },
          apply_ops: { ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'x' }] },
          reply_comment: { id: 'x', text: 'x' },
          use_app: { command: 'zoom_in' },
          buddy_reply: { text: 'x' },
          write_riff_file: { path: 'style.css', text: '' },
        }
        const r = await host.tool(t.name, args[t.name] ?? {})
        expect(JSON.stringify(r.content), t.name).not.toContain("doesn't know the tool")
      }
    } finally {
      host.close()
    }
  })

  it('checks input the same way for every way in', () => {
    expect(() => checkToolInput('apply_ops', { ops: [] })).toThrow(/ops/)
    expect(() => checkToolInput('use_app', {})).toThrow(/command/)
    expect(() => checkToolInput('read_board', { limit: 3 })).not.toThrow()
  })

  it('reaches everything a person can do: every menu entry and every drawing tool', () => {
    // use_app runs any menu entry by id, and lists them.
    expect(APP_COMMANDS).toHaveProperty('run_command')
    expect(APP_COMMANDS).toHaveProperty('list_commands')
    for (const t of TOOL_IDS) expect(APP_COMMANDS.set_tool.args).toMatch(new RegExp(`[ |]${t}[|}]`))
    const app: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.iterator ? undefined : k === 'peek' ? () => new Set() : k === 'selectedItems' || k === 'all' ? () => [] : app), apply: () => app })
    const ids = menuSections(app).flat().map((e) => e.id)
    expect(ids.length).toBeGreaterThan(35)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('which board a Copilot chat opens', () => {
  const root = mkdtempSync(join(tmpdir(), 'riff-proj-'))
  it("is the repository's, from any folder in it", () => {
    mkdirSync(join(root, 'shop', '.git'), { recursive: true })
    mkdirSync(join(root, 'shop', 'src', 'deep'), { recursive: true })
    expect(projectOf(join(root, 'shop', 'src', 'deep'))).toBe('shop')
  })
  it("is the same from a worktree of it (each Copilot session has its own)", () => {
    mkdirSync(join(root, 'wt', 'session-81f3'), { recursive: true })
    writeFileSync(join(root, 'wt', 'session-81f3', '.git'), `gitdir: ${join(root, 'shop')}/.git/worktrees/session-81f3\n`)
    expect(projectOf(join(root, 'wt', 'session-81f3'))).toBe('shop')
  })
  it('is none in the home folder, and the folder itself outside git', () => {
    mkdirSync(join(root, 'home', 'notes'), { recursive: true })
    expect(projectOf(join(root, 'home'), join(root, 'home'))).toBeNull()
    expect(projectOf(join(root, 'home', 'notes'), join(root, 'home'))).toBe('notes')
    expect(projectOf(undefined)).toBeNull()
  })
})

describe('asking the chat', () => {
  const chat = () => {
    let on: (e: ChatEvent) => void = () => {}
    let sent!: (id: string) => void
    const session: ChatSession & { aborted: number } = {
      sessionId: 's',
      aborted: 0,
      send: () => new Promise((r) => (sent = r)),
      on: (h) => ((on = h), () => (on = () => {})),
      abort: async () => void session.aborted++,
    }
    const say = (type: string, data: any = {}, agentId?: string) => on({ type, data, ...(agentId ? { agentId } : {}) })
    return { session, say, accept: async (id: string) => (sent(id), await Promise.resolve()) }
  }
  it('takes the last thing said about this message, not sub-agents or tool steps', async () => {
    const c = chat()
    const a = askChat(c.session, { prompt: 'x' })
    await c.accept('m1')
    c.say('user.message', { messageId: 'm1' })
    c.say('assistant.message', { originatingMessageId: 'm1', content: 'Looking.' })
    c.say('assistant.message', { originatingMessageId: 'm1', content: 'inner' }, 'sub')
    c.say('assistant.message', { originatingMessageId: 'm1', content: '' })
    c.say('assistant.message', { originatingMessageId: 'm1', content: 'Done: three boxes.' })
    c.say('session.idle')
    expect(await a.done).toBe('Done: three boxes.')
  })
  it('waits its turn when the chat is busy, even when events come before send answers', async () => {
    const c = chat()
    const a = askChat(c.session, { prompt: 'x' })
    c.say('assistant.message', { originatingMessageId: 'other', content: 'about something else' })
    c.say('session.idle')
    await c.accept('m2')
    c.say('user.message', { messageId: 'm2' })
    c.say('assistant.message', { originatingMessageId: 'm2', content: 'yours' })
    c.say('user.message', { messageId: 'm3' })
    expect(await a.done).toBe('yours')
  })
  it('says what went wrong, and stops only its own turn', async () => {
    const c = chat()
    const a = askChat(c.session, { prompt: 'x' })
    await c.accept('m1')
    a.stop()
    expect(c.session.aborted).toBe(0)
    c.say('user.message', { messageId: 'm1' })
    a.stop()
    expect(c.session.aborted).toBe(1)
    c.say('session.error', { message: 'rate limited' })
    await expect(a.done).rejects.toThrow('rate limited')
  })
  it('hands pictures over as pictures', () => {
    expect(toCopilotResult({ content: [{ type: 'image', data: 'AA', mimeType: 'image/png' }, { type: 'text', text: '{}' }] })).toEqual({
      textResultForLlm: '{}',
      resultType: 'success',
      binaryResultsForLlm: [{ type: 'image', data: 'AA', mimeType: 'image/png' }],
    })
  })
})
