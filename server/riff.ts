#!/usr/bin/env node
/**
 * Runs Riff on this computer: `npm start [-- --port 7717]`. Boards live in
 * ~/boards, and any agent with riff-mcp set up can work on them while it runs.
 */
import { serveRiff } from './serve'

const i = process.argv.indexOf('--port')
const port = Number(i > 0 ? process.argv[i + 1] : (process.env.RIFF_PORT ?? 7717))
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(0))
await serveRiff({ kind: 'app', port, log: (m) => console.log(m) })
