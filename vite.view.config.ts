import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const OUT = 'dist-mcp'

/**
 * Builds Riff's board view for chat apps (src/mcp/view.ts) into one
 * self-contained HTML file, dist-mcp/board.html: MCP App hosts load the view
 * from a string, so it can't fetch scripts or styles of its own. The files
 * are inlined once Vite has written them (and finished its own rewriting).
 */
const inlineEverything = (): Plugin => ({
  name: 'riff-inline-view',
  apply: 'build',
  closeBundle() {
    const dir = resolve(OUT)
    const read = (href: string) => readFileSync(join(dir, href.replace(/^\.\//, '')), 'utf8')
    let page = readFileSync(join(dir, 'mcp-view.html'), 'utf8')
    page = page.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_m, src: string) => {
      // A closing script tag inside the code would end the element early.
      const code = read(src).replace(/<\/script/gi, '<\\/script')
      return `<script type="module">${code}</script>`
    })
    page = page.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_m, href: string) => `<style>${read(href)}</style>`)
    // Anything else (PDF.js's worker) couldn't load from the chat app's sandbox anyway.
    for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true })
    writeFileSync(join(dir, 'board.html'), page)
  },
})

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [inlineEverything()],
  build: {
    target: 'es2022',
    outDir: OUT,
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: false,
    // PDF.js's worker is big and can't start in a chat app's sandbox anyway.
    assetsInlineLimit: (file: string) => !file.includes('pdf.worker'),
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { input: 'mcp-view.html', output: { codeSplitting: false } },
  },
})
