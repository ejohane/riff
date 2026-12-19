/** Board names: the same rules in the browser and on the server. */

export const MAX_NAME = 120

export type NameCheck = { ok: true; name: string } | { ok: false; error: string }

export const checkBoardName = (raw: unknown): NameCheck => {
  if (typeof raw !== 'string') return { ok: false, error: 'A board needs a name.' }
  const name = raw.replace(/\s+/g, ' ').trim()
  if (!name) return { ok: false, error: 'A board needs a name.' }
  if (name.length > MAX_NAME) return { ok: false, error: `Board names can be up to ${MAX_NAME} characters.` }
  if (name.startsWith('.')) return { ok: false, error: "Board names can't start with a dot." }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) return { ok: false, error: "Board names can't hold control characters." }
  return { ok: true, name }
}

/** "Untitled", then "Untitled 2", "Untitled 3"… whichever is free. */
export const freeName = (base: string, taken: Iterable<string>) => {
  const t = new Set([...taken].map((n) => n.toLowerCase()))
  if (!t.has(base.toLowerCase())) return base
  for (let i = 2; ; i++) if (!t.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
}
