/**
 * Puts Riff in the GitHub Copilot app: `npm run copilot` (and
 * `npm run copilot -- --remove` to take it out). It writes one small folder,
 * ~/.copilot/extensions/riff, that loads this copy of Riff, so updating Riff
 * updates the canvas too.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MARK = '// Written by Riff (npm run copilot).'
const dir = join(process.env.COPILOT_HOME ?? join(homedir(), '.copilot'), 'extensions', 'riff')
const file = join(dir, 'extension.mjs')
if (existsSync(file) && !readFileSync(file, 'utf8').startsWith(MARK)) {
  console.error(`${file} is there already and isn't Riff's. Move it away first.`)
  process.exit(1)
}
if (process.argv.includes('--remove')) {
  const was = existsSync(file)
  if (was) rmSync(dir, { recursive: true })
  console.log(was ? `Removed ${dir}. Your boards are untouched.` : 'Riff is not in the Copilot app.')
} else {
  const canvas = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'copilot.mjs')).href
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    file,
    `${MARK} Loads the Riff canvas from your riff folder.
// Moved that folder? Run npm run copilot in it again.
import * as sdk from '@github/copilot-sdk/extension'
const { startCanvas } = await import(${JSON.stringify(canvas)})
await startCanvas(sdk, { node: ${JSON.stringify(process.execPath)} })
`,
  )
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'riff', version: '1.0.0', type: 'module', private: true, description: 'Riff, your shared whiteboard, as a canvas' }, null, 2) + '\n')
  console.log(`Riff is in the Copilot app now (${dir}).\nStart a new session there and say "open Riff". It opens this project's board beside the chat.`)
}
