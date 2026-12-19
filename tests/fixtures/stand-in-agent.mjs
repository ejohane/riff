#!/usr/bin/env node
// A stand-in for an agent's command line, for tests and recordings where no
// signed-in agent is available. It reads the prompt Riff sends on stdin, checks
// the picture, and answers from what it was given, so a test can see that the
// comment, the picture and the board data all arrived.
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { PNG } from 'pngjs'

let prompt = ''
for await (const c of process.stdin) prompt += c
if (process.env.RIFF_STANDIN_LOG) appendFileSync(process.env.RIFF_STANDIN_LOG, JSON.stringify({ prompt, image: process.env.RIFF_COMMENT_IMAGE, resume: process.env.RIFF_RESUME }) + '\n')
const delay = Number(process.env.RIFF_STANDIN_DELAY ?? 600)
await new Promise((r) => setTimeout(r, delay))
if (process.env.RIFF_STANDIN_FAIL) {
  console.error('stand-in agent: asked to fail')
  process.exit(2)
}
const img = process.env.RIFF_COMMENT_IMAGE
let pic = 'no picture'
if (img && existsSync(img)) {
  const png = PNG.sync.read(readFileSync(img))
  pic = `a ${png.width}×${png.height} picture`
}
const grab = (label) => {
  const line = prompt.split('\n').find((l) => l.startsWith(label))
  try {
    return JSON.parse(line.slice(line.indexOf(': ') + 2))
  } catch {
    return []
  }
}
const titles = (list) => list.map((i) => i.text || i.title || i.name || i.type).filter(Boolean)
if (process.env.RIFF_RESUME) {
  const asked = prompt.split('\n')[1] ?? ''
  const changed = /What changed on the board/.test(prompt)
  console.log(`Follow-up received: "${asked}". ${changed ? 'Some items changed since my last answer.' : 'Nothing changed nearby.'} Got ${pic}.`)
} else {
  const target = titles(grab('What the comment is about'))
  const near = titles(grab('Nearby and connected items'))
  const outline = grab('The rest of').length
  const asked = prompt.split("comment:\n")[1]?.split('\n')[0] ?? ''
  console.log(
    `You asked: "${asked}"\n\n` +
      `- I got ${pic} of the area\n` +
      `- **About:** ${target.join(', ') || 'nothing'}\n` +
      `- **Nearby:** ${near.join(', ') || 'nothing'}\n` +
      `- ${outline} more items on the board, as titles only`,
  )
}
