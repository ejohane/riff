import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { Board } from '../src/core/board'
import { applyOps } from '../src/agent/boardTools'
import { CommentStore } from '../src/comments/model'
import { CONTEXT_LIMITS, commentContext, commentPrompt, contextSignature, followUpPrompt } from '../src/comments/prompt'
import { AGENTS, MCP_OFF_BY_POLICY, agentById, toolsReady, agentLabel, agentList, chooseAgent, chooseModel, chosenModel, copilotModels, piModels, runAgent } from '../server/agents'
import { CommentRunner } from '../server/comments'

const flow = () => {
  const b = new Board()
  const r = applyOps(b, [
    { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, text: 'Sign up' },
    { op: 'create', ref: 'b', type: 'shape', kind: 'diamond', x: 300, y: 0, text: 'Verified?' },
    { op: 'create', ref: 'ab', type: 'arrow', from: '$a', to: '$b' },
    { op: 'create', ref: 'far', type: 'shape', x: 5000, y: 5000, text: 'Pricing page' },
    { op: 'create', ref: 'joined', type: 'shape', x: 9000, y: 0, text: 'Welcome email' },
    { op: 'create', ref: 'bj', type: 'arrow', from: '$b', to: '$joined' },
  ])
  return { b, ids: r.created }
}

describe('comments', () => {
  it('keeps threads in the board document, outside the items and their undo', () => {
    const { b, ids } = flow()
    const store = new CommentStore(b)
    const before = b.size
    const id = store.create({ anchor: 'item', itemId: ids.b, x: 350, y: 20, area: { x: 300, y: 0, w: 160, h: 80 }, text: 'Clear?' })
    expect(b.size).toBe(before)
    expect(store.get(id)!.status).toBe('waiting')
    store.add(id, 'agent', 'Yes.', { by: 'Claude Code' })
    expect(store.get(id)!.status).toBe('idle')
    expect(store.get(id)!.agent).toBe('Claude Code')
    expect(store.get(id)!.messages.map((m) => m.who)).toEqual(['person', 'agent'])
    b.undo.undo()
    expect(store.get(id)!.messages.length).toBe(2)
    // Saved and loaded with the board.
    const copy = new Board()
    copy.load(b.encode())
    expect(new CommentStore(copy).get(id)!.messages[1].text).toBe('Yes.')
  })

  it('pins follow the item they are on', () => {
    const { b, ids } = flow()
    const store = new CommentStore(b)
    const it = b.get(ids.b)!
    const id = store.create({ anchor: 'item', itemId: ids.b, x: it.x + it.w, y: it.y, area: { x: it.x, y: it.y, w: it.w, h: it.h }, text: 'here' })
    b.update(ids.b, { x: it.x + 1000, y: it.y + 50 })
    expect(store.pin(store.get(id)!)).toEqual({ x: it.x + 1000 + it.w, y: it.y + 50 })
    expect(store.area(store.get(id)!).x).toBe(it.x + 1000)
  })

  it('sends the target in full, the neighbours and connections as data, and the rest as titles', () => {
    const { b, ids } = flow()
    const store = new CommentStore(b)
    const it = b.get(ids.b)!
    const id = store.create({ anchor: 'item', itemId: ids.b, x: it.x, y: it.y, area: it, text: 'Is this clear?' })
    const ctx = commentContext(store, store.get(id)!, 'plan')
    expect(ctx.target.map((i) => i.text)).toEqual(['Verified?'])
    // Next to it, and joined to it by arrows even far away.
    const near = ctx.nearby.map((i) => i.text ?? i.type)
    expect(near).toContain('Sign up')
    expect(near).toContain('Welcome email')
    // Far and unconnected: an outline entry only.
    expect(ctx.outline).toEqual([{ id: ids.far, type: 'shape', title: 'Pricing page' }])
    const prompt = commentPrompt(store, store.get(id)!, 'plan', { image: 'area.png', tools: true })
    expect(prompt).toContain('area.png')
    expect(prompt).toContain('Is this clear?')
    expect(prompt).toContain('pass board "plan"')
  })

  it('stops at the nested board you are in, and caps each part', () => {
    const b = new Board()
    const r = applyOps(b, [
      { op: 'create', ref: 'inner', type: 'board', x: 0, y: 0, w: 2000, h: 2000, title: 'Research' },
      { op: 'create', ref: 'outside', type: 'shape', x: 2400, y: 0, text: 'Outside' },
    ])
    const ops: any[] = []
    for (let i = 0; i < 150; i++) ops.push({ op: 'create', type: 'note', x: (i % 15) * 120, y: Math.floor(i / 15) * 150, text: `n${i}` })
    applyOps(b, [{ op: 'create', ref: 'x', type: 'note', x: 0, y: 0, text: 'seed' }])
    b.defaultParent = r.created.inner
    for (const o of ops) b.create({ type: 'note', x: o.x, y: o.y, w: 100, h: 100, text: o.text, color: '#fff3a3' })
    b.defaultParent = null
    const store = new CommentStore(b)
    const id = store.create({ anchor: 'region', x: 0, y: 0, area: { x: -10, y: -10, w: 250, h: 120 }, parentId: r.created.inner, text: 'Group these' })
    const ctx = commentContext(store, store.get(id)!, 'plan')
    expect(ctx.path).toEqual(['Research'])
    const all = [...ctx.target, ...ctx.nearby].map((i) => i.text).concat(ctx.outline.map((o) => o.title))
    expect(all).not.toContain('Outside')
    expect(ctx.target.length).toBeLessThanOrEqual(CONTEXT_LIMITS.target)
    expect(ctx.nearby.length).toBeLessThanOrEqual(CONTEXT_LIMITS.near)
    expect(ctx.outline.length).toBe(CONTEXT_LIMITS.outline)
    expect(ctx.more.outline).toBeGreaterThan(0)
  })

  it('follow-ups send only what changed', () => {
    const { b, ids } = flow()
    const store = new CommentStore(b)
    const it = b.get(ids.b)!
    const id = store.create({ anchor: 'item', itemId: ids.b, x: it.x, y: it.y, area: it, text: 'Clear?' })
    const sent = contextSignature(commentContext(store, store.get(id)!, 'plan'))
    store.add(id, 'agent', 'Rename it.')
    store.add(id, 'person', 'Done, check again')
    let p = followUpPrompt(store, store.get(id)!, 'plan', sent)
    expect(p).toContain('Done, check again')
    expect(p).toContain('Nothing in that part of the board changed')
    expect(p).not.toContain('Clear?')
    b.update(ids.b, { text: 'Email verified?' } as any)
    p = followUpPrompt(store, store.get(id)!, 'plan', sent)
    expect(p).toContain('Changed (as they are now)')
    expect(p).toContain('Email verified?')
    expect(p).not.toContain('Pricing page')
  })
})

describe('agents', () => {
  const req = { prompt: 'hi', cwd: '/tmp', image: 'area.png', mcp: { command: 'node', args: ['riff-mcp.mjs', '--url', 'http://127.0.0.1:7717'] } }

  it('calls Claude Code headless with only the Riff tools, and resumes the thread', () => {
    const c = agentById('claude')!.call({ ...req, resume: 'abc' })
    expect(c.cmd).toBe('claude')
    expect(c.args).toContain('-p')
    expect(c.args).toContain('--strict-mcp-config')
    expect(JSON.parse(c.args[c.args.indexOf('--mcp-config') + 1]).mcpServers.riff.args).toContain('--url')
    expect(c.args[c.args.indexOf('--allowedTools') + 1]).toBe('Read,mcp__riff')
    expect(c.args.slice(-2)).toEqual(['--resume', 'abc'])
    expect(c.stdin).toBe('hi')
    const out = agentById('claude')!.read(JSON.stringify({ type: 'result', is_error: false, result: 'Looks good', session_id: 's1' }), '', 0, req)
    expect(out).toEqual({ text: 'Looks good', session: 's1' })
    expect(() => agentById('claude')!.read(JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login' }), '', 1, req)).toThrow(/isn't signed in/)
  })

  it('calls Copilot and pi with the picture attached', () => {
    const cp = agentById('copilot')!.call(req)
    expect(cp.args.slice(0, 3)).toEqual(['-p', 'hi', '-s'])
    expect(cp.args[cp.args.indexOf('--attachment') + 1]).toBe('/tmp/area.png')
    const pi = agentById('pi')!.call({ ...req, sessionName: 'riff-t1' })
    expect(pi.args).toContain('@area.png')
    expect(pi.args[pi.args.indexOf('--session-id') + 1]).toBe('riff-t1')
    expect(AGENTS.map((a) => a.id)).toEqual(['claude', 'copilot', 'pi', 'command', 'none'])
  })

  it('asks an older Copilot again without --attachment, pointing it at the picture', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'riff-old-copilot-'))
    // Like Copilot CLI versions without --attachment: commander's error, exit 1.
    writeFileSync(
      join(dir, 'copilot'),
      `#!${process.execPath}\nconst a = process.argv.slice(2)\nif (a.includes('--attachment')) { console.error("error: unknown option '--attachment'"); process.exit(1) }\nconsole.log('saw: ' + a[a.indexOf('-p') + 1])\n`,
    )
    chmodSync(join(dir, 'copilot'), 0o755)
    const was = process.env.PATH
    process.env.PATH = `${dir}${delimiter}${was}`
    try {
      const cwd = mkdtempSync(join(tmpdir(), 'riff-cp-cwd-'))
      const reply = await runAgent(agentById('copilot')!, { prompt: 'what is this?', cwd, image: 'view.png', mcp: null }).done
      expect(reply.text).toContain('saw: what is this?')
      expect(reply.text).toContain(join(cwd, 'view.png'))
      // A failure that isn't about --attachment is not retried, and says what to do.
      writeFileSync(join(dir, 'copilot'), `#!${process.execPath}\nconsole.error("error: unknown option '-s'"); process.exit(1)\n`)
      await expect(runAgent(agentById('copilot')!, { prompt: 'x', cwd, image: null, mcp: null }).done).rejects.toThrow(/copilot update/)
    } finally {
      process.env.PATH = was
    }
  })

  it('passes the picked model to each agent, and leaves it out for the default', () => {
    const claude = agentById('claude')!.call({ ...req, model: 'opus' })
    expect(claude.args[claude.args.indexOf('--model') + 1]).toBe('opus')
    expect(agentById('claude')!.call(req).args).not.toContain('--model')
    const cp = agentById('copilot')!.call({ ...req, model: 'gpt-6.3-astra' })
    expect(cp.args[cp.args.indexOf('--model') + 1]).toBe('gpt-6.3-astra')
    const pi = agentById('pi')!.call({ ...req, model: 'anthropic/claude-opus-5-5' })
    expect(pi.args[pi.args.indexOf('--model') + 1]).toBe('anthropic/claude-opus-5-5')
    // The prompt stays last, after "--", so a model can never be read as the prompt.
    expect(pi.args.slice(-2)).toEqual(['--', 'hi'])
    expect(agentById('command')!.call({ ...req, model: 'm1' }).env!.RIFF_AGENT_MODEL).toBe('m1')
  })

  it('reads the model lists the real Copilot and pi command lines print', () => {
    const fx = (f: string) => readFileSync(join(__dirname, 'fixtures', 'model-lists', f), 'utf8')
    const cp = copilotModels(fx('copilot-1.0.129-help-config.txt'))
    expect(cp).toContain('claude-opus-5.5')
    expect(cp).toContain('gpt-6.3-astra')
    expect(cp.length).toBeGreaterThan(20)
    // Only the model list: nothing from the settings before or after it.
    expect(cp.every((m) => /^[\w.\-]+$/.test(m))).toBe(true)
    expect(cp).not.toContain('default')
    expect(copilotModels('no such section')).toEqual([])
    const pi = piModels(fx('pi-1.10.0-list-models.txt'))
    expect(pi[0]).toEqual({ id: 'amazon-bedrock/amazon.nova-2-lite-v1:0', name: 'amazon.nova-2-lite-v1:0', group: 'amazon-bedrock' })
    expect(pi.length).toBe(59)
    expect(pi.some((m) => m.id === 'provider/model')).toBe(false)
  })

  it('keeps a model per agent in agent.json, next to the agent pick', () => {
    const home = mkdtempSync(join(tmpdir(), 'riff-model-'))
    const was = { home: process.env.RIFF_HOME, cmd: process.env.RIFF_AGENT_COMMAND }
    process.env.RIFF_HOME = home
    process.env.RIFF_AGENT_COMMAND = 'true'
    try {
      expect(chosenModel('claude')).toBe('')
      chooseModel('claude', 'opus')
      chooseModel('command', 'my-model')
      chooseAgent('command')
      // Picking an agent keeps the models picked for each.
      expect(chosenModel('claude')).toBe('opus')
      expect(JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8'))).toEqual({ agent: 'command', models: { claude: 'opus', command: 'my-model' } })
      expect(agentList().agents.find((a) => a.id === 'claude')).toMatchObject({ models: true, model: 'opus' })
      expect(agentLabel(agentById('claude')!)).toBe('Claude Code · opus')
      // Back to the default; nonsense and shell tricks are refused.
      chooseModel('claude', '')
      expect(chosenModel('claude')).toBe('')
      expect(agentLabel(agentById('claude')!)).toBe('Claude Code')
      expect(() => chooseModel('claude', 'opus; rm -rf ~')).toThrow(/doesn't look like a model/)
      expect(() => chooseModel('none', 'x')).toThrow(/can't be given a model/)
    } finally {
      process.env.RIFF_HOME = was.home
      if (was.cmd === undefined) delete process.env.RIFF_AGENT_COMMAND
      else process.env.RIFF_AGENT_COMMAND = was.cmd
      if (was.home === undefined) delete process.env.RIFF_HOME
    }
  })

  it('runs the agent with the model picked in Riff', async () => {
    const home = mkdtempSync(join(tmpdir(), 'riff-model-run-'))
    const was = process.env.RIFF_HOME
    process.env.RIFF_HOME = home
    try {
      chooseModel('pi', 'openai/gpt-6.2-sol')
      const fake = { ...agentById('pi')!, call: (r: any) => ({ cmd: process.execPath, args: ['-e', 'console.log(process.argv.at(-1))', String(r.model)] }), read: (o: string) => ({ text: o.trim() }) }
      expect((await runAgent(fake, { ...req, mcp: null }).done).text).toBe('openai/gpt-6.2-sol')
      // A caller can still say otherwise.
      expect((await runAgent(fake, { ...req, mcp: null, model: 'x' }).done).text).toBe('x')
    } finally {
      if (was === undefined) delete process.env.RIFF_HOME
      else process.env.RIFF_HOME = was
    }
  })

  it('says so when an agent that should have the Riff tools answers without starting them', async () => {
    const mcp = { command: 'node', args: ['riff-mcp.mjs', '--url', 'http://127.0.0.1:1'] }
    let seen: string[] = []
    // An agent that ignores the tools it's handed.
    const ignores = { ...agentById('pi')!, call: (r: any) => ((seen = r.mcp?.args ?? []), { cmd: process.execPath, args: ['-e', 'console.log("drawn")'] }), read: (o: string) => ({ text: o.trim() }) }
    const a = await runAgent(ignores, { ...req, mcp }).done
    expect(seen.slice(-2)[0]).toBe('--run')
    expect(a.text).toMatch(/answered without Riff's board tools/)
    expect(a.text).toMatch(/drawn$/)
    // One whose riff-mcp says hello gets no note.
    const uses = { ...ignores, call: (r: any) => (toolsReady(r.mcp.args.at(-1)), { cmd: process.execPath, args: ['-e', 'console.log("drawn")'] }) }
    expect((await runAgent(uses, { ...req, mcp }).done).text).toBe('drawn')
    // No tools asked for: nothing to say.
    expect((await runAgent(ignores, { ...req, mcp: null }).done).text).toBe('drawn')
    expect(toolsReady('anything else')).toBe(false)
  })

  it("names Copilot's organization policy when that's why the tools are missing", () => {
    expect(MCP_OFF_BY_POLICY.test("Third-party MCP servers are disabled by your organization's Copilot policy")).toBe(true)
    const r = agentById('copilot')!.read('hi', "Warning: Third-party MCP servers are disabled by your organization's Copilot policy", 0, req)
    expect(r.noTools).toMatch(/organization's Copilot policy turns MCP servers off/)
  })

  it('reports an agent that is not installed in words', async () => {
    const fake = { ...agentById('pi')!, call: () => ({ cmd: 'riff-no-such-agent', args: [] }) }
    await expect(runAgent(fake, { ...req, mcp: null }).done).rejects.toThrow(/isn't installed/)
  })
})

describe('comment runner', () => {
  let home: string
  const saved = { ...process.env }
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'riff-cr-'))
    Object.assign(process.env, {
      RIFF_HOME: home,
      RIFF_AGENT_COMMAND: `node ${join(__dirname, 'fixtures', 'stand-in-agent.mjs')}`,
      RIFF_AGENT_RESUMES: '1',
      RIFF_STANDIN_DELAY: '50',
      RIFF_STANDIN_LOG: join(home, 'log.jsonl'),
    })
  })
  afterEach(() => {
    process.env = { ...saved }
  })

  it('answers a waiting comment in the thread, then carries the conversation on', async () => {
    const { b, ids } = flow()
    const logs: string[] = []
    const runner = new CommentRunner(b, { boardName: () => 'plan', url: () => 'http://127.0.0.1:1', snapshot: () => Promise.reject(new Error('no tab')), log: (m) => logs.push(m) }, () => agentById('command')!)
    const store = new CommentStore(b)
    const it = b.get(ids.b)!
    const id = store.create({ anchor: 'item', itemId: ids.b, x: it.x, y: it.y, area: it, text: 'Is this clear?' })
    await expect.poll(() => store.get(id)!.messages.length, { timeout: 5000 }).toBe(2)
    expect(store.get(id)!.messages[1].text).toContain('**About:** Verified?')
    expect(store.get(id)!.messages[1].text).toContain('no picture')
    store.add(id, 'person', 'Thanks')
    await expect.poll(() => store.get(id)!.messages.length, { timeout: 5000 }).toBe(4)
    expect(store.get(id)!.messages[3].text).toContain('Follow-up received: "Thanks"')
    const calls = readFileSync(join(home, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(calls[1].resume).toBe(`riff-${id}`)
    expect(existsSync(join(home, 'comments', 'plan', id, 'prompt.txt'))).toBe(true)
    runner.close()
  })

  it('shows a failure on the thread, and stops when asked', async () => {
    process.env.RIFF_STANDIN_FAIL = '1'
    const { b } = flow()
    const runner = new CommentRunner(b, { boardName: () => 'plan', url: () => '', snapshot: () => Promise.reject(new Error('no tab')), log: () => {} }, () => agentById('command')!)
    const store = new CommentStore(b)
    const id = store.create({ anchor: 'spot', x: 0, y: 0, area: { x: 0, y: 0, w: 10, h: 10 }, text: 'Hello?' })
    await expect.poll(() => store.get(id)!.status, { timeout: 5000 }).toBe('error')
    expect(store.get(id)!.error).toContain('asked to fail')
    delete process.env.RIFF_STANDIN_FAIL
    process.env.RIFF_STANDIN_DELAY = '5000'
    store.ask(id)
    await expect.poll(() => store.get(id)!.status, { timeout: 2000 }).toBe('thinking')
    store.set(id, { status: 'idle' })
    await new Promise((r) => setTimeout(r, 300))
    expect(store.get(id)!.messages.length).toBe(1)
    runner.close()
  })
})

describe('the riff command', () => {
  it('gives Copilot a riff command for the run, allowed in its shell, and removes it after', async () => {
    const mcp = { command: 'node', args: ['riff-mcp.mjs', '--url', 'http://127.0.0.1:1'] }
    let seen: any = null
    const copilot = agentById('copilot')!
    const fake = {
      ...copilot,
      call: (r: any) => {
        seen = { ...copilot.call(r), riffBin: r.riffBin, launcher: readFileSync(join(r.riffBin, 'riff'), 'utf8'), mcp: JSON.parse(readFileSync(join(r.riffBin, 'mcp.json'), 'utf8')) }
        return { cmd: 'sh', args: ['-c', 'command -v riff'] }
      },
      read: (o: string) => ({ text: o.trim() }),
    }
    const reply = await runAgent(fake, { prompt: 'hi', cwd: tmpdir(), image: null, mcp }).done
    // On PATH for the run...
    expect(reply.text).toBe(join(seen.riffBin, 'riff'))
    // ...allowed, explained, and pointed at this Riff and this run.
    expect(seen.args[seen.args.indexOf('shell(riff:*)') - 1]).toBe('--allow-tool')
    expect(seen.args[1]).toContain('`riff list`')
    expect(seen.launcher).toContain('--mcp-file')
    expect(seen.mcp.args).toEqual(expect.arrayContaining(['--url', 'http://127.0.0.1:1', '--run']))
    // ...and gone afterwards.
    expect(existsSync(seen.riffBin)).toBe(false)
    // Claude Code has MCP, so it gets no command.
    expect(agentById('claude')!.shellTools).toBeFalsy()
  })
})
