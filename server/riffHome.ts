/**
 * The ~/.riff folder: your own settings and extensions, as plain files that you
 * or your agent can read and write. Riff watches the folder and tells every
 * open tab the moment something changes, so a saved file shows up on the board
 * without a reload.
 *
 *   ~/.riff/settings.json      theme, toolbar side, drawing defaults, shortcuts
 *   ~/.riff/extensions/*.ts    small code files that add commands (also .js)
 *   ~/.riff/README.md          how all of this works, for people and agents
 *
 * Every change is recorded in a git history inside the folder, whoever made it,
 * so any change can be undone from Riff (or with git).
 *
 * Safe mode (RIFF_SAFE=1, or ?safe in the address) starts Riff with the
 * folder's settings and extensions switched off.
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const riffHome = () => process.env.RIFF_HOME ?? join(homedir(), '.riff')

export interface ExtensionFile {
  /** File name inside extensions/, e.g. "grid.ts". */
  name: string
  /** Changes whenever the file does. */
  version: string
  /** Browser-ready JavaScript, or null when it didn't compile. */
  code: string | null
  error: string | null
}

export interface HomeState {
  dir: string
  /** Riff was started with RIFF_SAFE=1. */
  safe: boolean
  /** settings.json as text (the page parses and checks it), or null when there is none. */
  settings: string | null
  extensions: ExtensionFile[]
  /** Whether changes are being recorded (git is installed). */
  history: boolean
  /** Bumps on every change. */
  rev: number
}

export interface HistoryEntry {
  id: string
  at: number
  message: string
}

const EXT_RE = /^[\w.-]+\.(ts|js|mjs)$/
const IGNORED = /^(\.git|hosts|comments|buddy)([\\/]|$)/
const GIT_IDENTITY = ['-c', 'user.name=Riff', '-c', 'user.email=riff@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null']

const README = `# Your Riff folder

Riff reads this folder while it runs. Change a file and every open board
updates within a second, no reload. Ask your agent to change it for you.

## settings.json

\`\`\`json
{
  "theme": "dark",
  "colors": { "accent": "#ff6b4a" },
  "toolbar": "left",
  "defaults": { "color": "#0b7cff", "stroke": "L", "fill": "tint", "dash": "dashed", "textSize": "L", "shape": "ellipse", "route": "elbow" },
  "shortcuts": { "Mod+Shift+K": "grid-notes", "X": "tool:eraser" },
  "disabled": ["grid.ts"]
}
\`\`\`

- theme: "light" or "dark".
- colors: background, dots, ink, panel, accent (hex colours). Overrides the theme.
- toolbar: "bottom", "top", "left" or "right".
- defaults: what new items look like. stroke and textSize are S, M, L or XL.
  fill is none, tint or solid. dash is solid, dashed or dotted. shape is rect,
  ellipse, diamond, pill, triangle, hexagon, parallelogram or cylinder.
  route is straight, curve or elbow.
- shortcuts: a key, with Mod (Cmd on a Mac, Ctrl elsewhere), Shift and Alt,
  mapped to a command. Commands are an extension's command ids, any id in the
  right-click menu (for example "duplicate", "group", "zoom-fit", "grid",
  "export-png") or "tool:<name>" (select, draw, highlight, eraser, hand, shape,
  arrow, line, text, note, comment). Yours win over the built-in keys.
- disabled: extension files to keep switched off.

## extensions/

Each file adds commands. TypeScript or JavaScript, one file each, no imports.

\`\`\`ts
export default function (riff) {
  riff.addCommand({
    id: 'grid-notes',
    label: 'Lay out notes in a grid',
    keys: 'Mod+Shift+K',
    run() {
      const notes = riff.selection().filter((i) => i.type === 'note')
      notes.forEach((n, i) => riff.update(n.id, { x: (i % 4) * 240, y: Math.floor(i / 4) * 240 }))
    },
  })
}
\`\`\`

The riff object (version 0, small on purpose):

- addItemType({ type, label, mount, … }): a new kind of item (see below).

- addCommand({ id, label, keys?, when?, run }): shows in the right-click menu,
  in search (Cmd+K) and in the shortcut sheet (?). when() can hide it.
- items(), selection(), get(id): what is on the board (plain objects).
- update(id, patch): change an item (x, y, w, h, color, text…). One undo step per command.
- apply(ops): the same operations agents use (riff-mcp apply_ops): create,
  update, delete, move, with "$name" references between new items.
- select(ids), zoomToFit(), zoomToSelection().
- notify(text): a short message at the top of the board.

Item types: an extension can add a new kind of item. Riff's own sticky note is
built with these same calls.

\`\`\`ts
export default function (riff) {
  riff.addItemType({
    type: 'counter',              // saved as { type: 'custom', custom: 'counter', data }
    label: 'Counter',
    size: { w: 200, h: 140 },
    data: { n: 0 },               // a new one starts with this data
    editable: true,               // double-click to use its buttons
    title: (item) => 'Count: ' + item.data.n,   // search, map, title cards
    mount(el, item, ctx) {
      el.innerHTML = '<button>+1</button><b></b>'
      const b = el.querySelector('b')
      el.querySelector('button').onclick = () => ctx.setData({ n: ctx.get().data.n + 1 })
      const draw = (it) => (b.textContent = it.data.n)
      draw(item)
      return { update: draw }
    },
  })
}
\`\`\`

That also adds an "Add counter" command. riff.add('counter', { x, y, data })
adds one from code, riff.setData(id, patch) changes one. Agents make them with
apply_ops: { op: 'create', type: 'custom', custom: 'counter', x, y, data }.
Optional fields: text(item) for search and agents, color(item) for the map,
cardWidth, diveable, svg(item, kit) for exports. Without its extension a
counter shows as a placeholder and keeps its data.

The function may return a clean-up function; it runs before the file reloads.

## When something breaks

An extension that throws while loading is switched off by itself, and Riff
says which one. Open Riff with ?safe at the end of the address (or start it
with RIFF_SAFE=1) to run with this folder's settings and extensions off.

## History

Riff records every change to this folder in a git history (hosts/ and
comments/ and your companion's buddy/ conversation are left out). Right-click the board, then "Settings history", to
go back to any earlier version. \`git log\` works here too.
`

const run = (args: string[], cwd: string): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile('git', [...GIT_IDENTITY, ...args], { cwd, timeout: 10_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout),
    ),
  )

let esbuild: typeof import('esbuild') | null | undefined
const compile = async (name: string, src: string): Promise<{ code: string | null; error: string | null }> => {
  if (!name.endsWith('.ts')) return { code: src, error: null }
  if (esbuild === undefined) esbuild = await import('esbuild').catch(() => null)
  if (!esbuild) return { code: null, error: 'TypeScript needs esbuild, which is not installed. Write the extension in JavaScript (.js) instead.' }
  try {
    const out = await esbuild.transform(src, { loader: 'ts', format: 'esm', target: 'es2022', sourcefile: name })
    return { code: out.code, error: null }
  } catch (e) {
    const errs = (e as { errors?: { text: string; location?: { line: number; column: number } }[] }).errors
    const first = errs?.[0]
    return { code: null, error: first ? `${first.text}${first.location ? ` (line ${first.location.line})` : ''}` : (e as Error).message }
  }
}

/** Same rule as the library: only pages this server served may ask. */
const fromRiffPage = (req: IncomingMessage, isSafeName: (h: string) => boolean, hostname: (h?: string) => string) => {
  const { origin, host } = req.headers
  const site = req.headers['sec-fetch-site']
  return isSafeName(hostname(host)) && (!origin || origin === `http://${host}` || origin === `https://${host}`) && (!site || site === 'same-origin' || site === 'none')
}

export class RiffHome {
  readonly dir: string
  readonly safe: boolean
  private watcher: FSWatcher | null = null
  private clients = new Set<ServerResponse>()
  private loading: Promise<HomeState> | null = null
  private reloadTimer: NodeJS.Timeout | null = null
  private commitTimer: NodeJS.Timeout | null = null
  private git: boolean | null = null
  private gitQueue: Promise<unknown> = Promise.resolve()
  private rev = 0
  private closed = false

  constructor(
    private log: (msg: string) => void = () => {},
    opts: { dir?: string; safe?: boolean } = {},
  ) {
    this.dir = opts.dir ?? riffHome()
    this.safe = opts.safe ?? process.env.RIFF_SAFE === '1'
  }

  /** Make the folder (with its README), start its history, and watch it. */
  async start() {
    mkdirSync(join(this.dir, 'extensions'), { recursive: true })
    const readme = join(this.dir, 'README.md')
    // Riff's own guide to the folder: kept up to date with this version of Riff.
    if (!existsSync(readme) || readFileSync(readme, 'utf8') !== README) writeFileSync(readme, README)
    const ignore = join(this.dir, '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, 'hosts/\ncomments/\nbuddy/\n*.log\n.DS_Store\n')
    else if (!/^buddy\/$/m.test(readFileSync(ignore, 'utf8'))) writeFileSync(ignore, readFileSync(ignore, 'utf8').replace(/\n?$/, '\nbuddy/\n'))
    await this.startHistory()
    try {
      this.watcher = watch(this.dir, { recursive: true }, (_event, file) => {
        const f = String(file ?? '')
        if (f && IGNORED.test(f)) return
        this.changed()
      })
      this.watcher.on('error', (e) => this.log(`stopped watching ${this.dir}: ${e.message}`))
    } catch (e) {
      this.log(`can't watch ${this.dir}: ${(e as Error).message}`)
    }
    await this.current()
  }

  close() {
    this.closed = true
    this.watcher?.close()
    if (this.reloadTimer) clearTimeout(this.reloadTimer)
    if (this.commitTimer) clearTimeout(this.commitTimer)
    for (const c of this.clients) c.end()
    this.clients.clear()
  }

  /** Something in the folder changed: re-read it soon, tell the tabs, and record it. */
  private changed() {
    if (this.closed) return
    if (this.reloadTimer) clearTimeout(this.reloadTimer)
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null
      this.loading = null
      void this.current().then((s) => this.broadcast(s))
    }, 60)
    if (this.commitTimer) clearTimeout(this.commitTimer)
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null
      void this.record()
    }, 700)
  }

  current(): Promise<HomeState> {
    if (this.loading) return this.loading
    this.loading = this.read()
    return this.loading
  }

  private async read(): Promise<HomeState> {
    let settings: string | null = null
    try {
      settings = readFileSync(join(this.dir, 'settings.json'), 'utf8')
    } catch {}
    const extensions: ExtensionFile[] = []
    const extDir = join(this.dir, 'extensions')
    let names: string[] = []
    try {
      names = readdirSync(extDir).filter((f) => EXT_RE.test(f) && !f.startsWith('.')).sort()
    } catch {}
    for (const name of names) {
      try {
        const path = join(extDir, name)
        const src = readFileSync(path, 'utf8')
        const { code, error } = await compile(name, src)
        extensions.push({ name, version: `${statSync(path).mtimeMs.toFixed(0)}-${src.length}`, code, error })
      } catch (e) {
        extensions.push({ name, version: '0', code: null, error: (e as Error).message })
      }
    }
    return { dir: this.dir, safe: this.safe, settings, extensions, history: !!this.git, rev: ++this.rev }
  }

  private broadcast(s: HomeState) {
    const data = `data: ${JSON.stringify(s)}\n\n`
    for (const c of this.clients) c.write(data)
  }

  // History -----------------------------------------------------------------

  private async startHistory() {
    try {
      await run(['--version'], this.dir)
    } catch {
      this.git = false
      this.log(`git isn't installed, so changes to ${this.dir} aren't recorded`)
      return
    }
    try {
      // Its own history, never a repository the folder happens to sit inside.
      if (!existsSync(join(this.dir, '.git'))) await run(['init', '-q', '-b', 'main'], this.dir)
      this.git = true
      await this.record()
    } catch (e) {
      this.git = false
      this.log(`can't keep a history of ${this.dir}: ${(e as Error).message}`)
    }
  }

  /** Commit whatever changed, with a message that says which files. */
  private record(message?: string): Promise<void> {
    if (!this.git) return Promise.resolve()
    const job = this.gitQueue.then(async () => {
      const status = (await run(['status', '--porcelain', '-uall'], this.dir)).replace(/\s+$/, '')
      if (!status) return
      const files = status.split('\n').map((l) => {
        const what = l.slice(0, 2).trim()
        const f = l.slice(3).replace(/^"|"$/g, '')
        return `${what === '??' || what === 'A' ? 'added' : what === 'D' ? 'removed' : 'changed'} ${f}`
      })
      const msg = message ?? files.slice(0, 4).join(', ') + (files.length > 4 ? ` and ${files.length - 4} more` : '')
      await run(['add', '-A'], this.dir)
      await run(['commit', '-q', '-m', msg[0].toUpperCase() + msg.slice(1)], this.dir)
    })
    this.gitQueue = job.catch((e) => this.log(`couldn't record a change to ${this.dir}: ${(e as Error).message}`))
    return this.gitQueue as Promise<void>
  }

  async history(limit = 50): Promise<HistoryEntry[]> {
    if (!this.git) return []
    await this.gitQueue
    const out = await run(['log', `-n${limit}`, '--format=%H%x09%ct%x09%s'], this.dir).catch(() => '')
    return out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [id, at, ...msg] = l.split('\t')
        return { id, at: Number(at) * 1000, message: msg.join('\t') }
      })
  }

  /** Put the folder back the way it was after `id`, as a new entry in the history. */
  async restore(id: string) {
    if (!this.git) throw new Error('No history: git is not installed.')
    if (!/^[0-9a-f]{7,40}$/.test(id)) throw new Error('Unknown version.')
    // Anything not yet recorded is recorded first, so it can be got back too.
    if (this.commitTimer) clearTimeout(this.commitTimer)
    await this.record()
    const job = this.gitQueue.then(async () => {
      const [subject, at] = (await run(['log', '-1', '--format=%s%x09%ct', id], this.dir)).trim().split('\t')
      await run(['restore', `--source=${id}`, '--staged', '--worktree', '--', '.'], this.dir)
      const when = new Date(Number(at) * 1000).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })
      await run(['commit', '-q', '--allow-empty', '-m', `Went back to “${subject}” (${when})`], this.dir)
    })
    this.gitQueue = job.catch(() => {})
    await job
    // git keeps no empty folders: the extensions folder is always there to write into.
    mkdirSync(join(this.dir, 'extensions'), { recursive: true })
    this.changed()
  }

  // HTTP ----------------------------------------------------------------------

  /**
   * GET  /riff/home          the folder's settings and extensions
   * GET  /riff/home/events   the same, again each time the folder changes (server-sent events)
   * GET  /riff/home/history  recorded versions, newest first
   * POST /riff/home/history  { restore: id } goes back to a version
   */
  handle(req: IncomingMessage, res: ServerResponse, path: string, isSafeName: (h: string) => boolean, hostname: (h?: string) => string) {
    const send = (code: number, body: unknown) => void res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    if (!fromRiffPage(req, isSafeName, hostname) || this.closed) return send(403, { error: 'Only for Riff itself.' })
    if (path === '/riff/home' && req.method === 'GET') return void this.current().then((s) => send(200, s))
    if (path === '/riff/home/events' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write(': riff\n\n')
      this.clients.add(res)
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
      req.on('close', () => {
        clearInterval(ping)
        this.clients.delete(res)
      })
      return
    }
    if (path === '/riff/home/history' && req.method === 'GET') return void this.history().then((h) => send(200, { enabled: !!this.git, entries: h }))
    if (path === '/riff/home/history' && req.method === 'POST' && req.headers['content-type']?.startsWith('application/json')) {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        let id = ''
        try {
          id = String(JSON.parse(Buffer.concat(chunks).toString('utf8')).restore ?? '')
        } catch {}
        this.restore(id)
          .then(async () => {
            this.log(`went back to version ${id.slice(0, 7)} of ${this.dir}`)
            send(200, { enabled: true, entries: await this.history() })
          })
          .catch((e) => send(400, { error: (e as Error).message }))
      })
      return
    }
    send(405, { error: 'Not here.' })
  }
}
