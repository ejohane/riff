// How fast connections are worked out over a big library, server side.
//   npx esbuild scripts/bench-travel.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/bench-travel.mjs && node dist-server/bench-travel.mjs [boards] [itemsPerBoard] [boardsDir]
// With boardsDir it also saves the boards there, for trying the view on them.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyOps } from '../src/agent/boardTools'
import { Board } from '../src/core/board'
import { Graph } from '../src/graph/graph'

const BOARDS = Number(process.argv[2] ?? 40)
const PER = Number(process.argv[3] ?? 1000)
const dir = process.argv[4]
if (dir) mkdirSync(dir, { recursive: true })
const WORDS = 'idea plan launch beta user team page share board note design copy flow review budget hiring onboarding roadmap risk metric goal sprint feedback template draft'.split(' ')
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const words = (n: number) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ')
const boards = Array.from({ length: BOARDS }, (_, b) => {
  const ops: any[] = [{ op: 'create', ref: 'nb', type: 'board', x: 0, y: 0, w: 4000, h: 3000, title: `Area ${b}` }]
  const refs: string[] = []
  for (let i = 0; i < PER; i++) {
    const at = { x: (i % 40) * 240, y: Math.floor(i / 40) * 240, ...(i % 3 ? {} : { parent: '$nb' }) }
    const other = `Doc ${Math.floor(rnd() * (PER / 50))} of board ${Math.floor(rnd() * BOARDS)}`
    if (i % 50 === 0) ops.push({ op: 'create', type: 'doc', ...at, w: 220, h: 200, markdown: `# Doc ${i / 50} of board ${b}\n\n${words(60)}\n\nSee ${other}.` })
    else if (i % 5 === 4 && refs.length > 1) ops.push({ op: 'create', type: 'arrow', from: '$' + refs.at(-1), to: '$' + refs[Math.floor(rnd() * refs.length * 0.99)], text: i % 2 ? 'needs' : undefined })
    else refs.push('r' + i), ops.push({ op: 'create', ref: 'r' + i, type: i % 2 ? 'note' : 'shape', ...at, w: 200, h: 180, text: `${words(6)}${i % 10 ? '' : ` (${other})`}` })
  }
  const board = new Board()
  // In parts: one batch takes a limited number of ops.
  const made: Record<string, string> = {}
  for (let i = 0; i < ops.length; i += 100) {
    const part = JSON.parse(JSON.stringify(ops.slice(i, i + 100)).replace(/"\$(\w+)"/g, (m, r) => (made[r] ? `"${made[r]}"` : m)))
    Object.assign(made, applyOps(board, part).created)
  }
  const bytes = board.encode()
  if (dir) writeFileSync(join(dir, encodeURIComponent(`Board ${b}`) + '.riff'), bytes)
  return { name: `Board ${b}`, bytes }
})
const time = <T>(label: string, runs: number, fn: (i: number) => T) => {
  const ms: number[] = []
  let out!: T
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    out = fn(i)
    ms.push(performance.now() - t)
  }
  ms.sort((a, b) => a - b)
  console.log(JSON.stringify({ label, runs, medianMs: +ms[Math.floor(runs / 2)].toFixed(2), maxMs: +ms[runs - 1].toFixed(2) }))
  return out
}
const loaded = time('read every board file', 1, () => boards.map((b) => { const board = new Board(); board.load(b.bytes); return { name: b.name, board } }))
const g = new Graph()
time('work out every connection, first time', 1, () => g.update(loaded))
console.log(JSON.stringify(g.size))
time('after one edit', 20, (i) => { applyOps(loaded[i % BOARDS].board, [{ op: 'create', type: 'note', x: -900, y: i * 300, text: 'one more' }]); g.update(loaded) })
time('nothing changed: a ring of 14 rings', 50, (i) => { g.update(loaded); g.around({ board: `Board ${i % BOARDS}`, id: '' }, { limit: 14 })!.near.map((n) => g.around(n.thing, { limit: 14 })) })
time('walk 4 steps', 20, (i) => g.walk({ board: `Board ${i % BOARDS}`, id: '' }, { steps: 4, limit: 200 }))
