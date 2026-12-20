import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { keyMatches, parseKeys, parseSettings } from '../src/mold/settings'
import { RiffHome } from '../server/riffHome'

describe('settings.json', () => {
  it('reads every setting', () => {
    const { settings, problems } = parseSettings(
      JSON.stringify({
        theme: 'dark',
        toolbar: 'left',
        colors: { accent: '#ff6b4a', background: '#111' },
        defaults: { color: '#0b7cff', stroke: 'L', fill: 'tint', dash: 'dashed', textSize: 'XL', shape: 'ellipse', route: 'elbow' },
        shortcuts: { 'Mod+Shift+K': 'grid-notes', X: 'tool:eraser' },
        disabled: ['grid.ts'],
      }),
    )
    expect(problems).toEqual([])
    expect(settings).toMatchObject({ theme: 'dark', toolbar: 'left', colors: { accent: '#ff6b4a', background: '#111' }, disabled: ['grid.ts'] })
    expect(settings.defaults).toMatchObject({ color: '#0b7cff', stroke: 'L', shape: 'ellipse', route: 'elbow' })
    expect(settings.shortcuts).toEqual({ 'Mod+Shift+K': 'grid-notes', X: 'tool:eraser' })
  })

  it('keeps what is right and says plainly what is wrong', () => {
    const { settings, problems } = parseSettings(JSON.stringify({ theme: 'purple', toolbar: 'left', colors: { accent: 'red', glow: '#fff' }, defaults: { stroke: 'XXL' }, shortcuts: { 'Hyper+K': 'x' }, tolbar: 1 }))
    expect(settings.toolbar).toBe('left')
    expect(settings.theme).toBeUndefined()
    expect(problems.join('\n')).toMatch(/theme should be one of "light", "dark", not "purple"/)
    expect(problems.join('\n')).toMatch(/colors.accent should be a hex colour/)
    expect(problems.join('\n')).toMatch(/Unknown colour "glow"/)
    expect(problems.join('\n')).toMatch(/defaults.stroke should be one of/)
    expect(problems.join('\n')).toMatch(/"Hyper\+K" isn't a key combination/)
    expect(problems.join('\n')).toMatch(/Unknown setting "tolbar"/)
  })

  it('a broken file applies nothing, and says why', () => {
    const { settings, problems } = parseSettings('{ "theme": "dark", }')
    expect(settings).toEqual({})
    expect(problems[0]).toMatch(/isn't valid JSON/)
    expect(parseSettings(null)).toEqual({ settings: {}, problems: [] })
  })
})

describe('keys', () => {
  const ev = (key: string, code: string, m: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) => ({ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...m })
  it('Mod is Cmd or Ctrl; letters go by the physical key', () => {
    const c = parseKeys('Mod+Shift+K')!
    expect(c).toEqual({ mod: true, shift: true, alt: false, key: 'k' })
    expect(keyMatches(ev('K', 'KeyK', { metaKey: true, shiftKey: true }), c)).toBe(true)
    expect(keyMatches(ev('K', 'KeyK', { ctrlKey: true, shiftKey: true }), c)).toBe(true)
    expect(keyMatches(ev('k', 'KeyK', { ctrlKey: true }), c)).toBe(false)
    // Alt changes the character on a Mac (Alt+1 is ¡); the physical key still matches.
    expect(keyMatches(ev('¡', 'Digit1', { altKey: true }), parseKeys('Alt+1')!)).toBe(true)
    expect(keyMatches(ev('[', 'BracketLeft'), parseKeys('[')!)).toBe(true)
    expect(parseKeys('Ctrl+Space')!.key).toBe(' ')
    expect(parseKeys('Super+K')).toBeNull()
  })
})

describe('the ~/.riff folder', () => {
  const homes: RiffHome[] = []
  afterEach(() => homes.splice(0).forEach((h) => h.close()))
  const start = async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'riff-home-')), '.riff')
    const home = new RiffHome(() => {}, { dir })
    homes.push(home)
    await home.start()
    return { dir, home }
  }
  const until = async (fn: () => Promise<boolean> | boolean, ms = 5000) => {
    const end = Date.now() + ms
    while (!(await fn())) {
      if (Date.now() > end) throw new Error('timed out')
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  it('starts with a README for agents, an extensions folder and a history', async () => {
    const { dir, home } = await start()
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toMatch(/addCommand/)
    expect(existsSync(join(dir, 'extensions'))).toBe(true)
    const h = await home.history()
    expect(h.map((e) => e.message)).toEqual(['Added .gitignore, added README.md'])
  })

  it('compiles TypeScript extensions and reports errors with a line number', async () => {
    const { dir, home } = await start()
    writeFileSync(join(dir, 'extensions', 'a.ts'), 'export default function (riff: any) { const n: number = 1; riff.notify(String(n)) }')
    writeFileSync(join(dir, 'extensions', 'b.ts'), 'export default function (riff: any) {\n  riff.notify(\n}')
    writeFileSync(join(dir, 'extensions', 'c.js'), 'export default () => {}')
    writeFileSync(join(dir, 'extensions', 'notes.txt'), 'not an extension')
    await until(async () => (await home.current()).extensions.length === 3)
    const s = await home.current()
    const by = Object.fromEntries(s.extensions.map((e) => [e.name, e]))
    expect(by['a.ts'].code).toMatch(/const n = 1/)
    expect(by['a.ts'].error).toBeNull()
    expect(by['b.ts'].code).toBeNull()
    expect(by['b.ts'].error).toMatch(/line 3/)
    expect(by['c.js'].code).toBe('export default () => {}')
  })

  it('records every change and can go back to any version, removing files added since', async () => {
    const { dir, home } = await start()
    writeFileSync(join(dir, 'settings.json'), '{ "theme": "dark" }')
    await until(async () => (await home.history()).length === 2)
    mkdirSync(join(dir, 'extensions'), { recursive: true })
    writeFileSync(join(dir, 'extensions', 'grid.ts'), 'export default () => {}')
    writeFileSync(join(dir, 'settings.json'), '{ "theme": "light" }')
    await until(async () => (await home.history()).length === 3)
    const h = await home.history()
    expect(h[0].message).toMatch(/added extensions\/grid.ts/i)
    expect(h[0].message).toMatch(/changed settings.json/i)
    await home.restore(h[1].id)
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{ "theme": "dark" }')
    expect(existsSync(join(dir, 'extensions', 'grid.ts'))).toBe(false)
    expect(existsSync(join(dir, 'extensions'))).toBe(true)
    const after = await home.history()
    expect(after[0].message).toMatch(/^Went back to “Added settings.json”/)
    // Going back can itself be undone.
    await home.restore(after[1].id)
    expect(existsSync(join(dir, 'extensions', 'grid.ts'))).toBe(true)
  }, 20_000)
})
