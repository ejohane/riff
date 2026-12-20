import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sha256 } from '../src/core/sha256'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

describe('sha256 without crypto.subtle (phones on plain http)', () => {
  it('matches the platform digest at every block edge', () => {
    for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70_001]) {
      const data = new Uint8Array(n).map((_, i) => (i * 31 + n) & 255)
      expect(hex(sha256(data)), `length ${n}`).toBe(createHash('sha256').update(data).digest('hex'))
    }
  })
  it('knows the textbook answer', () => {
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
