/**
 * Names a root board had before. Links to a board say its name
 * (riff://Roadmap/…), so a renamed board remembers what it was called, in the
 * board itself, and old links still lead to it.
 */
import type * as Y from 'yjs'

const KEY = 'was'

export const formerNames = (doc: Y.Doc): string[] => {
  const v = doc.getMap('meta').get(KEY)
  return Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : []
}

/** Call before a board called `name` gets another one. */
export const rememberName = (doc: Y.Doc, name: string) => {
  const was = formerNames(doc)
  if (!was.includes(name)) doc.getMap('meta').set(KEY, [...was, name].slice(-20))
}
