import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Board } from '../src/core/board'
import { applyOps } from '../src/agent/boardTools'
import { APP_COMMANDS, COMMANDS_HELP } from '../src/buddy/commandList'
import { BuddyRunner, buddyPrompt, type BuddyState } from '../server/buddy'
import type { Agent } from '../server/agents'

const board = () => {
  const b = new Board()
  const r = applyOps(b, [
    { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, text: 'Sign up' },
    { op: 'create', ref: 'far', type: 'shape', x: 9000, y: 9000, text: 'Far away' },
    { op: 'create', ref: 'r', type: 'board', x: 400, y: 0, w: 600, h: 400, title: 'Research' },
    { op: 'create', ref: 'n', type: 'note', parent: '$r', x: 20, y: 20, text: 'Inside research' },
  ])
  return { b, ids: r.created }
}

describe('companion', () => {
  it('every command in the list is handled by the tab, and described for agents', () => {
    const src = readFileSync('src/buddy/commands.ts', 'utf8')
    for (const name of Object.keys(APP_COMMANDS)) {
      expect(src, name).toContain(`case '${name}':`)
      expect(COMMANDS_HELP).toContain(`${name}`)
    }
    expect(Object.keys(APP_COMMANDS).length).toBeGreaterThanOrEqual(50)
  })

  it('tells the agent what you see: view, selection, pointer, items in view, not the whole board', () => {
    const { b, ids } = board()
    const p = buddyPrompt(
      'what is this?',
      { pointer: { x: 10, y: 10 }, over: ids.a },
      { boardName: 'Plan', board: b, view: { visible: { x: -100, y: -100, w: 1200, h: 800 }, zoom: 1, focus: null, selection: [ids.r] }, picture: async () => '' },
      { image: 'view.png', tools: true, history: [], followUp: false },
    )
    expect(p).toContain('small button in the bottom-right corner')
    expect(p).toContain('use_app')
    expect(p).toContain('on the board "Plan"')
    expect(p).toContain(`over shape "Sign up" (${ids.a})`)
    expect(p).toContain('They have selected')
    expect(p).toContain('Research')
    expect(p).toContain('view.png')
    // Out of view, and inside a nested board you're not in: left for the tools.
    expect(p).not.toContain('Far away')
    expect(p).not.toContain('Inside research')
    expect(p.trim().endsWith('then say briefly what you did.')).toBe(true)
  })

  it('inside a nested board, it lists that board and says where you are', () => {
    const { b, ids } = board()
    const p = buddyPrompt('hi', {}, { boardName: 'Plan', board: b, view: { visible: { x: 380, y: -20, w: 700, h: 500 }, zoom: 2, focus: ids.r, selection: [] }, picture: async () => '' }, { image: null, tools: false, history: [], followUp: false })
    expect(p).toContain(`They are inside: board "Research" (${ids.r})`)
    expect(p).toContain('Inside research')
    expect(p).toContain('cannot change anything')
  })

  it('keeps one conversation, saves it, and stops a run that is no longer wanted', async () => {
    process.env.RIFF_HOME = mkdtempSync(join(tmpdir(), 'riff-buddy-unit-'))
    const states: BuddyState[] = []
    let stopped = false
    const slow: Agent = {
      id: 'command',
      name: 'Slow',
      tools: false,
      resumes: false,
      call: () => ({ cmd: process.execPath, args: ['-e', 'setTimeout(() => console.log("late"), 5000)'] }),
      read: (o) => ({ text: o.trim() }),
    }
    const host = { url: () => 'http://x', log: () => {}, broadcast: (s: BuddyState) => states.push(s) }
    const r = new BuddyRunner(host, () => slow)
    const { b } = board()
    const run = r.ask('hello', {}, { boardName: 'Plan', board: b, view: null, picture: () => Promise.reject(new Error('no tab')) })
    await new Promise((ok) => setTimeout(ok, 300))
    expect(r.state.status).toBe('thinking')
    r.stop()
    stopped = true
    await run
    expect(stopped).toBe(true)
    expect(r.state.status).toBe('idle')
    expect(r.state.messages.map((m) => m.who)).toEqual(['person', 'action'])
    // A second runner (Riff restarted) has the conversation back.
    const again = new BuddyRunner(host, () => slow)
    expect(again.state.messages.map((m) => m.text)).toEqual(['hello', 'Stopped.'])
    again.reset()
    expect(new BuddyRunner(host, () => slow).state.messages).toEqual([])
  })

  it('names the agent you picked, not the last one that answered, and lists who can answer', async () => {
    process.env.RIFF_HOME = mkdtempSync(join(tmpdir(), 'riff-buddy-pick-'))
    const mk = (id: Agent['id'], name: string): Agent => ({ id, name, tools: false, resumes: false, call: () => ({ cmd: process.execPath, args: ['-e', 'console.log("hi from ' + name + '")'] }), read: (o) => ({ text: o.trim() }) })
    let picked = mk('copilot', 'GitHub Copilot')
    const choice = () => ({ current: picked.id, agents: [{ id: 'claude' as const, name: 'Claude Code', available: true, models: true, model: '' }, { id: 'copilot' as const, name: 'GitHub Copilot', available: true, models: true, model: '' }] })
    const states: BuddyState[] = []
    const host = { url: () => 'http://x', log: () => {}, broadcast: (s: BuddyState) => states.push(s) }
    const r = new BuddyRunner(host, () => picked, choice)
    const { b } = board()
    await r.ask('hello', {}, { boardName: 'Plan', board: b, view: null, picture: () => Promise.reject(new Error('no tab')) })
    expect(r.snapshot().agent).toBe('GitHub Copilot')
    // You switch to Claude Code: every tab hears it straight away, before anything is asked.
    picked = mk('claude', 'Claude Code')
    r.agentChanged()
    expect(states.at(-1)!.agent).toBe('Claude Code')
    expect(states.at(-1)!.agents!.current).toBe('claude')
    expect(r.snapshot().agent).toBe('Claude Code')
    await r.ask('again', {}, { boardName: 'Plan', board: b, view: null, picture: () => Promise.reject(new Error('no tab')) })
    expect(r.state.messages.filter((m) => m.who === 'agent').map((m) => m.by)).toEqual(['GitHub Copilot', 'Claude Code'])
  })
})
