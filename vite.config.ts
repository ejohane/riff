import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { defineConfig, type Plugin } from 'vite'

/** Makes `npm run dev` share its boards with agents, like `npm start` does. */
const riffHost = (): Plugin => ({
  name: 'riff-host',
  // Only the dev server: built pages, previews and unit tests stay stand-alone.
  apply: (_config, env) => env.command === 'serve' && !env.isPreview && !process.env.VITEST,
  transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'riff-host', content: '1' }, injectTo: 'head-prepend' }],
  async configureServer(server) {
    const http = server.httpServer as Server | null
    if (!http) return
    const { RiffHost } = (await server.ssrLoadModule('/server/host.ts')) as typeof import('./server/host')
    const host = new RiffHost('app', undefined, (m) => server.config.logger.info(`[riff] ${m}`))
    server.middlewares.use((req, res, next) => {
      if (!host.handle(req, res)) next()
    })
    host.attach(http)
    http.once('listening', () => host.announce(`${server.config.server.https ? 'https' : 'http'}://localhost:${(http.address() as AddressInfo).port}`))
    // Vite replaces the server when it restarts itself: save and step aside.
    const close = server.close.bind(server)
    server.close = async () => {
      host.close()
      await close()
    }
  },
})

export default defineConfig({
  plugins: [riffHost()],
  // Tests run several dev servers at once; each gets its own cache.
  cacheDir: process.env.RIFF_VITE_CACHE,
  // Only the app's own page: dist-mcp/board.html is a build output, not an entry.
  optimizeDeps: { entries: ['index.html'] },
  build: { target: 'es2022', sourcemap: true },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any)
