#!/usr/bin/env node
// A stand-in for an agent answering a comment on Riff's own interface, for
// tests and recordings where no signed-in agent is available. Unlike a real
// agent it doesn't think: it knows three requests. But it goes the same way a
// real one does: it reads the prompt Riff sent, starts riff-mcp from RIFF_MCP,
// reads ~/.riff with read_riff_folder, writes with write_riff_file, reads the
// answer (did Riff apply it?) and replies with what happened.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { appendFileSync } from 'node:fs'

let prompt = ''
for await (const c of process.stdin) prompt += c
if (process.env.RIFF_STANDIN_LOG) appendFileSync(process.env.RIFF_STANDIN_LOG, JSON.stringify({ prompt }) + '\n')
if (!process.env.RIFF_MCP) {
  console.log('I have no Riff tools here, so I cannot change Riff.')
  process.exit(0)
}
const { command, args } = JSON.parse(process.env.RIFF_MCP)
const client = new Client({ name: 'stand-in-molder', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command, args, stderr: 'ignore' }))
const call = async (name, a) => {
  const r = await client.callTool({ name, arguments: a })
  const text = r.content[0].text
  if (r.isError) throw new Error(text)
  return JSON.parse(text)
}

const asked = (prompt.split("comment:\n")[1] ?? prompt.split('\n')[1] ?? '').split('\n')[0].toLowerCase()
const selector = /selector (\S+);/.exec(prompt)?.[1]
const folder = await call('read_riff_folder', {})
await call('read_riff_folder', { path: 'README.md' })
const read = async (path) => (folder.files.includes(path) ? (await call('read_riff_folder', { path })).text : null)

let result
let said
if (/left|right|top/.test(asked) && /toolbar|this/.test(asked)) {
  const side = /left/.test(asked) ? 'left' : /right/.test(asked) ? 'right' : 'top'
  const settings = JSON.parse((await read('settings.json')) ?? '{}')
  settings.toolbar = side
  result = await call('write_riff_file', { path: 'settings.json', text: JSON.stringify(settings, null, 2) + '\n', note: `toolbar on the ${side}` })
  said = `Moved the toolbar to the **${side}** (\`"toolbar": "${side}"\` in settings.json).`
} else if (/hide/.test(asked) && selector) {
  const css = (await read('style.css')) ?? ''
  result = await call('write_riff_file', { path: 'style.css', text: `${css}${css && !css.endsWith('\n') ? '\n' : ''}/* Hidden at your request. */\n${selector} { display: none !important; }\n`, note: `hide ${selector}` })
  said = `Hid it with one line in style.css: \`${selector} { display: none }\`.`
} else if (/button/.test(asked) && /grid|tidy/.test(asked)) {
  const ext = `// Lays out the selected notes (or all of them) in a tidy grid.
export default function (riff) {
  riff.addCommand({
    id: 'tidy-notes',
    label: 'Tidy notes into a grid',
    keys: 'Mod+Shift+G',
    button: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
    run() {
      const picked = riff.selection().filter((i) => i.type === 'note')
      const notes = picked.length ? picked : riff.items().filter((i) => i.type === 'note')
      if (!notes.length) return riff.notify('No notes to tidy')
      const x0 = Math.min(...notes.map((n) => n.x)), y0 = Math.min(...notes.map((n) => n.y))
      const cols = Math.ceil(Math.sqrt(notes.length))
      notes.forEach((n, i) => riff.update(n.id, { x: x0 + (i % cols) * (n.w + 24), y: y0 + Math.floor(i / cols) * (n.h + 24) }))
      riff.notify('Tidied ' + notes.length + ' notes')
    },
  })
}
`
  result = await call('write_riff_file', { path: 'extensions/tidy-notes.js', text: ext, note: 'toolbar button that tidies notes into a grid' })
  said = 'Added a **Tidy notes** button to the toolbar (also Cmd+Shift+G, and in search). It lays out the selected notes, or all of them, in a grid.'
} else {
  console.log("I can only move the toolbar, hide something, or add a grid button (I'm the stand-in agent).")
  await client.close()
  process.exit(0)
}
const ext = result.riff?.extension
const ok = !result.compileError && !(result.riff?.settingsProblems ?? []).length && (!ext || ext.state === 'on')
console.log(ok ? `${said} Riff applied it. Undo any time from **Settings history**.` : `I tried, but Riff said: ${JSON.stringify(result)}`)
await client.close()
