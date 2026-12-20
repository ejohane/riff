import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'

// AGENTS.md is a map: every path it names must exist, so it can't quietly go stale.
describe('AGENTS.md', () => {
  it('names only files and folders that exist', () => {
    const text = readFileSync('AGENTS.md', 'utf8')
    const paths = new Set<string>()
    for (const m of text.matchAll(/`((?:src|server|tests|scripts|docs)\/[\w./*-]+)`/g)) paths.add(m[1])
    // "items/*.ts" style mentions inside a section are relative to its folder; check the plain ones.
    const missing = [...paths].filter((p) => !p.includes('*') && !existsSync(p))
    expect(paths.size).toBeGreaterThan(15)
    expect(missing).toEqual([])
  })
})
