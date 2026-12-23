#!/usr/bin/env node
/**
 * Runs Riff on this computer: `npm start [-- --port 7717]`. Boards live in
 * ~/boards, and any agent with Riff's tools can work on them while it runs.
 *
 * --background is for programs that need a Riff when none is running (the
 * Copilot canvas): it stays up while anyone uses it, whoever started it, and
 * stops by itself ten minutes after the last one has gone.
 */
import { serveRiff } from './serve'

const IDLE_MS = Number(process.env.RIFF_IDLE_MS ?? 10 * 60_000)
const i = process.argv.indexOf('--port')
const port = Number(i > 0 ? process.argv[i + 1] : (process.env.RIFF_PORT ?? 7717))
const background = process.argv.includes('--background')
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(0))
const host = await serveRiff({ kind: background ? 'agent' : 'app', port, log: (m) => console.log(m) })
if (background)
  setInterval(() => {
    if (!host.inUse(IDLE_MS)) {
      host.close()
      process.exit(0)
    }
  }, Math.min(30_000, IDLE_MS / 2))
