/**
 * riff-mcp over HTTP (`riff-mcp --http 3001`), for MCP clients that connect
 * by URL instead of starting a program: the MCP Apps reference host, and chat
 * apps that reach this computer through a tunnel. Stateless: each request
 * gets its own server. Listens on 127.0.0.1 only.
 */
import { createServer, type IncomingMessage } from 'node:http'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

const readJson = (req: IncomingMessage) =>
  new Promise<unknown>((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined)
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })

export const serveHttp = (build: () => McpServer, port: number, log: (m: string) => void) =>
  new Promise<void>((resolve) => {
    const http = createServer(async (req, res) => {
      // The reference host's page calls from another port.
      res.setHeader('access-control-allow-origin', '*')
      res.setHeader('access-control-allow-headers', '*')
      res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS')
      res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version')
      if (req.method === 'OPTIONS') return void res.writeHead(204).end()
      if ((req.url ?? '').split('?')[0] !== '/mcp') return void res.writeHead(404).end()
      if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end()
      try {
        const body = await readJson(req)
        const mcp = build()
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
        res.on('close', () => {
          void transport.close()
          void mcp.close()
        })
        await mcp.connect(transport)
        await transport.handleRequest(req, res, body)
      } catch (e) {
        if (!res.headersSent) res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message }))
      }
    })
    http.listen(port, '127.0.0.1', () => {
      log(`MCP over HTTP at http://127.0.0.1:${port}/mcp`)
      resolve()
    })
  })
