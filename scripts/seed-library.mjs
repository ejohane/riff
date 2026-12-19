// Fills a running Riff's library with a handful of real boards, through the same
// tool calls an agent makes. Usage: node scripts/seed-library.mjs http://localhost:5173
const base = process.argv[2] ?? 'http://localhost:5173'
const tool = async (name, args) => {
  const r = await fetch(`${base}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })
  const j = await r.json()
  if (j.isError) throw new Error(j.content[0].text)
  return j
}
const ops = (board, ops) => tool('apply_ops', { board, ops })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await ops('Launch plan', [
  { op: 'create', ref: 'a', type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 90, text: 'Private beta', color: 'blue', fill: 'tint' },
  { op: 'create', ref: 'b', type: 'shape', kind: 'diamond', x: 300, y: -15, w: 180, h: 120, text: 'Ready?', color: 'orange', fill: 'tint' },
  { op: 'create', ref: 'c', type: 'shape', kind: 'rect', x: 580, y: 0, w: 200, h: 90, text: 'Public launch', color: 'green', fill: 'tint' },
  { op: 'create', type: 'arrow', from: '$a', to: '$b' },
  { op: 'create', type: 'arrow', from: '$b', to: '$c', text: 'yes' },
  { op: 'create', type: 'note', x: 300, y: 180, text: 'Pricing page copy is the long pole', color: 'yellow' },
  { op: 'create', type: 'note', x: 560, y: 180, text: 'Press kit by Jan 15', color: 'pink' },
])
await sleep(300)
await ops('Research notes', [
  { op: 'create', type: 'doc', x: 0, y: 0, w: 520, h: 420, markdown: '# Interview synthesis\n\nFive of eight people keep a **paper notebook** next to their laptop.\n\n- They sketch before they type\n- Whiteboards get photographed and lost\n- Nobody likes switching apps to draw' },
  { op: 'create', type: 'note', x: 580, y: 0, text: 'Quote: "I lose the sketch the moment the meeting ends"', color: 'blue' },
  { op: 'create', type: 'note', x: 580, y: 250, text: 'Follow up with the design team about Figma embeds', color: 'green' },
])
await sleep(300)
await ops('Team offsite', [
  { op: 'create', type: 'text', x: 0, y: -80, text: 'Offsite agenda', fontSize: 40 },
  { op: 'create', type: 'note', x: 0, y: 0, text: 'Day 1: strategy', color: 'yellow' },
  { op: 'create', type: 'note', x: 240, y: 0, text: 'Day 2: hack day', color: 'pink' },
  { op: 'create', type: 'note', x: 480, y: 0, text: 'Dinner: book the place by the lake', color: 'green' },
])
await sleep(300)
await ops('Q1 roadmap', [
  { op: 'create', ref: 'q', type: 'board', x: 0, y: 0, w: 640, h: 400, title: 'January', color: 'purple' },
  { op: 'create', type: 'note', parent: '$q', x: 40, y: 70, text: 'Library screen', color: 'yellow' },
  { op: 'create', type: 'note', parent: '$q', x: 290, y: 70, text: 'Paste anything', color: 'blue' },
  { op: 'create', ref: 'f', type: 'board', x: 700, y: 0, w: 640, h: 400, title: 'February', color: 'green' },
  { op: 'create', type: 'note', parent: '$f', x: 40, y: 70, text: 'Desktop app', color: 'green' },
])
await sleep(300)
await ops('Sketches', [
  { op: 'create', type: 'ink', points: Array.from({ length: 60 }, (_, i) => [i * 8, 60 * Math.sin(i / 6), 0.5]), color: 'red', size: 6 },
  { op: 'create', type: 'shape', kind: 'ellipse', x: 120, y: 120, w: 220, h: 160, color: 'purple' },
  { op: 'create', type: 'text', x: 140, y: 320, text: 'wave idea for the logo' },
])
console.log((await tool('list_boards', {})).content[0].text)
