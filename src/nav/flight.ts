/**
 * Smooth zoom-and-pan between two views (van Wijk and Nuij, "Smooth and
 * efficient zooming and panning", 2003). For a long jump it pulls back far
 * enough to see where you're going, crosses, and settles in, so you never lose
 * your bearings, even going several boards deep.
 *
 * A view is a centre (cx, cy) and a width w, all in board coordinates.
 */
export interface View {
  cx: number
  cy: number
  w: number
}

const RHO = Math.SQRT2

export interface Flight {
  at: (t: number) => View
  /** Length of the path in "zoom-pan units"; larger means a longer trip. */
  length: number
}

export const flight = (a: View, b: View): Flight => {
  const dx = b.cx - a.cx
  const dy = b.cy - a.cy
  const d2 = dx * dx + dy * dy
  const w0 = a.w
  const w1 = b.w
  if (d2 < 1e-12 * w0 * w0) {
    // Only zooming.
    const S = Math.log(w1 / w0) / RHO
    return { length: Math.abs(S), at: (t) => ({ cx: a.cx + t * dx, cy: a.cy + t * dy, w: w0 * Math.exp(RHO * t * S) }) }
  }
  const d1 = Math.sqrt(d2)
  const b0 = (w1 * w1 - w0 * w0 + RHO ** 4 * d2) / (2 * w0 * RHO ** 2 * d1)
  const b1 = (w1 * w1 - w0 * w0 - RHO ** 4 * d2) / (2 * w1 * RHO ** 2 * d1)
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0)
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1)
  const S = (r1 - r0) / RHO
  const coshr0 = Math.cosh(r0)
  const sinhr0 = Math.sinh(r0)
  return {
    length: S,
    at: (t) => {
      if (t >= 1) return { ...b }
      const s = t * S
      const u = (w0 / (RHO * RHO * d1)) * (coshr0 * Math.tanh(RHO * s + r0) - sinhr0)
      return { cx: a.cx + u * dx, cy: a.cy + u * dy, w: (w0 * coshr0) / Math.cosh(RHO * s + r0) }
    },
  }
}

/** How long a flight should take, in ms: short hops are quick, long trips stay under a second and a bit. */
export const flightMs = (f: Flight) => Math.round(Math.min(1100, Math.max(380, Math.abs(f.length) * 260)))

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
