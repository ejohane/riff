/** The binary messages between a tab and Riff's server: one byte saying which, then a Yjs update. */
export const MSG_UPDATE = 0
export const MSG_AGENT_UPDATE = 1
/** To or from a thing on several boards: its id comes before the update. */
export const MSG_THING = 2
export const MSG_AGENT_THING = 3
/** To the board, by the person but through the server (they put something on it from another board). */
export const MSG_PLACED = 4

export const frame = (kind: number, update: Uint8Array) => {
  const out = new Uint8Array(update.length + 1)
  out[0] = kind
  out.set(update, 1)
  return out
}

/** Ids are plain ASCII and at most 40 long (see isThingId). */
export const thingFrame = (kind: number, id: string, update: Uint8Array) => {
  const name = new TextEncoder().encode(id)
  const out = new Uint8Array(2 + name.length + update.length)
  out[0] = kind
  out[1] = name.length
  out.set(name, 2)
  out.set(update, 2 + name.length)
  return out
}

export const readThingFrame = (buf: Uint8Array) => {
  const end = 2 + buf[1]
  return { id: new TextDecoder().decode(buf.subarray(2, end)), update: buf.subarray(end) }
}
