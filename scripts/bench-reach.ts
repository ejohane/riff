// How fast the agent reaches across the library: search every board, outline
// them, read one nobody has open, copy from it. Builds a library of boards in a
// temporary folder and asks a RiffHost exactly as riff-mcp does.
//   npx esbuild scripts/bench-reach.ts --bundle --platform=node --format=esm --packages=external --outfile=/tmp/bench-reach.mjs && node /tmp/bench-reach.mjs [boards] [itemsPerBoard]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Board } from '../src/core/board'
import { applyOps } from '../src/agent/boardTools'
import { RiffHost } from '../server/host'

const BOARDS = Number(process.argv[2] ?? 40)
const PER = Number(process.argv[3] ?? 1000)
const root = mkdtempSync(join(tmpdir(), 'riff-bench-reach-'))
process.env.RIFF_HOME = join(root, 'home')
const dir = join(root, 'boards')
mkdirSync(dir, { recursive: true })

const WORDS = 'idea plan launch beta user team page share board note design copy flow review budget hiring onboarding roadmap risk metric goal sprint feedback template draft'.split(' ')
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const words = (n: number) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ')

let needle = ''
for (let b = 0; b < BOARDS; b++) {
  const board = new Board()
  const ops: any[] = [{ op: 'create', ref: 'nb', type: 'board', x: 0, y: 0, w: 4000, h: 3000, title: `Area ${b}` }]
  for (let i = 0; i < PER; i++) {
    const parent = i % 3 === 0 ? { parent: '$nb' } : {}
    if (i % 50 === 0) ops.push({ op: 'create', type: 'doc', x: (i % 40) * 120, y: Math.floor(i / 40) * 120, markdown: `# Doc ${i}\n\n${words(60)}\n\n- ${words(8)}\n- ${words(8)}`, ...parent })
    else ops.push({ op: 'create', type: i % 2 ? 'note' : 'shape', x: (i % 40) * 120, y: Math.floor(i / 40) * 120, text: words(6), ...parent })
  }
  if (b === BOARDS - 3) ops.push({ op: 'create', ref: 'x', type: 'note', x: -400, y: 0, text: 'Pricing: what we charge per seat' })
  const r = applyOps(board, ops)
  if (r.created.x) needle = r.created.x
  writeFileSync(join(dir, `${encodeURIComponent(`Board ${b}`)}.riff`), board.encode())
}

const host = new RiffHost('app', dir)
const time = async (label: string, fn: () => Promise<any>, runs = 1) => {
  const ms: number[] = []
  let out: any
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    out = await fn()
    ms.push(performance.now() - t)
  }
  ms.sort((a, b) => a - b)
  const res = { label, runs, medianMs: Math.round(ms[Math.floor(ms.length / 2)]), maxMs: Math.round(ms[ms.length - 1]) }
  console.log(JSON.stringify(res))
  return { res, out }
}
const parse = (r: any) => {
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}

const results: any[] = []
const cold = await time('search_boards, first time (reads every file)', async () => parse(await host.tool('search_boards', { queries: ['pricing', 'price', 'charge', 'cost'] })))
results.push(cold.res)
const warm = await time('search_boards, again (4 phrasings)', async () => parse(await host.tool('search_boards', { queries: ['pricing', 'price', 'charge', 'cost'] })), 9)
results.push(warm.res)
results.push((await time('search_boards, a common word (hundreds of hits)', async () => parse(await host.tool('search_boards', { queries: ['launch', 'release'] })), 5)).res)
results.push((await time('list_boards with outline', async () => parse(await host.tool('list_boards', { outline: true })), 5)).res)
results.push((await time('read_board on a board nobody has open (top level)', async () => parse(await host.tool('read_board', { board: 'Board 5', limit: 200 })), 5)).res)
const copy = await time('copy_items: a nested board with ~330 items inside, onto "Today"', async () => {
  const read = parse(await host.tool('read_board', { board: 'Board 9' }))
  const nb = read.items.find((i: any) => i.type === 'board')
  return parse(await host.tool('copy_items', { from: 'Board 9', ids: [nb.id], board: 'Today', at: { x: 0, y: 0 } }))
})
results.push({ ...copy.res, copied: copy.out.copied })
const top = warm.out.hits[0]
const summary = { boards: BOARDS, itemsPerBoard: PER + 1, totalItems: BOARDS * (PER + 1), found: { board: top.board, id: top.id === needle, cite: top.cite, boardsSearched: warm.out.boardsSearched }, results, node: process.version }
writeFileSync(join(process.cwd(), 'docs/bench/reach-40-boards.json'), JSON.stringify(summary, null, 1))
console.log(JSON.stringify(summary.found))
host.close()
process.exit(0)
