/** Serves the built app and its boards from one small local server. */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOSTED_META } from '../src/sync/hosted'
import { RiffHost, type HostKind } from './host'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
}

export const serveRiff = async (opts: { kind: HostKind; port: number; dir?: string; log: (msg: string) => void }) => {
  const webRoot = join(dirname(fileURLToPath(import.meta.url)), '../dist')
  const host = new RiffHost(opts.kind, opts.dir, opts.log)
  const http = createServer((req, res) => {
    if (host.handle(req, res)) return
    const index = join(webRoot, 'index.html')
    if (!existsSync(index)) return void res.writeHead(500, { 'content-type': 'text/plain' }).end('Riff web app not built. Run `npm run build` in the riff folder.')
    let p: string
    try {
      p = join(webRoot, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname))
    } catch {
      return void res.writeHead(400).end()
    }
    if (!p.startsWith(webRoot + sep) || !existsSync(p) || statSync(p).isDirectory()) p = index
    res.writeHead(200, { 'content-type': mime[extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
    if (p === index) res.end(readFileSync(index, 'utf8').replace('<head>', `<head>${HOSTED_META}`))
    else createReadStream(p).pipe(res)
  })
  host.attach(http)
  const listen = (p: number): Promise<number> =>
    new Promise((res, rej) => {
      const onErr = (e: NodeJS.ErrnoException) => {
        http.off('listening', onOk)
        if (e.code === 'EADDRINUSE' && p < opts.port + 20) res(listen(p + 1))
        else rej(e)
      }
      const onOk = () => {
        http.off('error', onErr)
        res(p)
      }
      http.once('error', onErr)
      http.once('listening', onOk)
      http.listen(p, '127.0.0.1')
    })
  const port = await listen(opts.port)
  host.announce(`http://127.0.0.1:${port}`)
  opts.log(`Riff is running at http://127.0.0.1:${port}`)
  return host
}
