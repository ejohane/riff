/**
 * Fields: small facts about an item, like `status: Doing` or `owner: Priya`.
 * Any item can have them. They are what lets a tracker, a dashboard and a
 * person looking at the board all mean the same thing by one note.
 */
export type FieldValue = string | number | boolean
export type Fields = Record<string, FieldValue>

export const checkFields = (f: unknown) => {
  if (typeof f !== 'object' || f === null || Array.isArray(f)) throw new Error('fields must be an object, like {"status": "Doing"}')
  for (const [k, v] of Object.entries(f)) {
    if (!k.trim() || k.length > 40 || k === '__proto__') throw new Error(`"${k.slice(0, 50)}" can't be a field's name (1 to 40 characters)`)
    if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) throw new Error(`the field "${k}" must be text, a number, true or false (null removes it)`)
    if (typeof v === 'string' && v.length > 500) throw new Error(`the field "${k}" is limited to 500 characters`)
  }
}

/** Fields after a change: named ones set, null ones removed, the rest kept. */
export const mergeFields = (had: Fields | undefined, patch: Record<string, FieldValue | null>): Fields => {
  const out = { ...had }
  for (const [k, v] of Object.entries(patch)) v === null ? delete out[k] : (out[k] = v)
  return out
}
