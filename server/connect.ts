/**
 * How a program on this computer reaches the running Riff with Riff's tools.
 * MCP, the `riff` command and the Copilot canvas all call tools through here,
 * so each of them only has to speak its own protocol.
 */
import { findRunning, type RiffHost } from './host'

export type ToolResult = Awaited<ReturnType<RiffHost['tool']>>

export interface CallOptions {
  /** Only ever use the Riff at this address. */
  url?: string
  /** Only a Riff whose boards are in this folder. */
  dir?: string
  /** The panel (see sessions.ts) the call is made for: its board and its view are the ones meant. */
  via?: string
  /** Called when no Riff is running: bring one up and answer the call there. */
  start?: (name: string, input: Record<string, unknown>) => Promise<ToolResult>
}

/** Run one of Riff's tools in the running Riff. Never throws: what went wrong is the answer. */
export const callRiff = async (name: string, input: Record<string, unknown>, opts: CallOptions = {}): Promise<ToolResult> => {
  try {
    const found = opts.url ? [{ url: opts.url.replace(/\/$/, ''), info: null }] : await findRunning({ dir: opts.dir })
    for (const { url, info } of found) {
      if (info?.pid === process.pid) break
      let res: Response
      try {
        res = await fetch(`${url}/riff/tool`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, args: input, ...(opts.via ? { via: opts.via } : {}) }),
        })
      } catch (e) {
        // It stopped between being found and being asked: nothing was sent, so try the next.
        if ((e as any).cause?.code === 'ECONNREFUSED') continue
        throw new Error(`Lost the connection to Riff at ${url}. Read the board before trying again: the change may have been made.`)
      }
      const body: any = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? `Riff answered ${res.status}`)
      return body
    }
    if (opts.url) throw new Error(`Riff isn't running at ${opts.url}. Start it there (npm run dev), or leave the address out to use any running Riff.`)
    if (!opts.start) throw new Error("Riff isn't running. Start it with npm run dev or npm start in the riff folder.")
    return await opts.start(name, input)
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }
  }
}
