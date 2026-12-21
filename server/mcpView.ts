/**
 * The live board inside a chat app, as an MCP App (the MCP Apps extension,
 * spec 2026-01-26): Claude desktop and web, VS Code's Copilot chat, the GitHub
 * Copilot app and other hosts that show MCP Apps render `open_board`'s result
 * with this view instead of plain text.
 *
 * The view is Riff itself, built into one HTML file (`npm run build:view`,
 * src/mcp/view.ts). It runs in the chat app's sandbox, which allows no network
 * of its own, so it reaches the board through the host: it calls `riff_link`
 * (a tool only views can call, never the model), riff-mcp forwards that to the
 * running Riff like any other tool, and Riff treats the view as one more tab
 * on the board (server/link.ts). So the board in the chat, the board in the
 * browser and the agent's edits are one board, live, both ways.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

export const VIEW_URI = 'ui://riff/board.html'
export const VIEW_MIME = 'text/html;profile=mcp-app'

/** The built view: dist-mcp/board.html, next to dist-server/ (built) or server/ (from source). */
export const viewFile = () => fileURLToPath(new URL('../dist-mcp/board.html', import.meta.url))

let cache: { at: number; html: string } | null = null
export const viewHtml = (): string => {
  const file = viewFile()
  if (!existsSync(file)) {
    return `<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;padding:16px">
<b>Riff's board view isn't built yet.</b><br>In the Riff folder run <code>npm run build:view</code> (or <code>npm run build</code>), then ask again.</body>`
  }
  const at = statSync(file).mtimeMs
  if (cache?.at !== at) cache = { at, html: readFileSync(file, 'utf8') }
  return cache.html
}

type Forward = (name: string, input: Record<string, unknown>) => Promise<any>

export function registerView(mcp: McpServer, forward: Forward) {
  mcp.registerResource(
    'riff-board',
    VIEW_URI,
    {
      title: 'Riff board',
      description: 'The live Riff board, shown in the conversation. You and the agent both draw and edit on it.',
      mimeType: VIEW_MIME,
    },
    async () => ({
      contents: [
        {
          uri: VIEW_URI,
          mimeType: VIEW_MIME,
          text: viewHtml(),
          // No network: everything goes through the host. A border, like a card in the chat.
          _meta: { ui: { prefersBorder: true, csp: {} } },
        },
      ],
    }),
  )

  mcp.registerTool(
    'riff_link',
    {
      title: 'Board view link',
      description: "Used by Riff's board view inside the chat to stay in step with the board. Not for the model.",
      inputSchema: {
        open: z.boolean().optional(),
        board: z.string().optional(),
        session: z.string().optional(),
        send: z.array(z.union([z.object({ b: z.string() }), z.object({ j: z.string() })])).optional(),
        wait: z.number().int().min(0).max(20000).optional(),
        close: z.boolean().optional(),
      },
      _meta: { ui: { resourceUri: VIEW_URI, visibility: ['app'] } },
    },
    (input) => forward('riff_link', input),
  )
}
