import type { Vec } from '../core/geom'

export interface PointerInfo {
  pointerId: number
  pointerType: string
  screen: Vec
  world: Vec
  pressure: number
  button: number
  shift: boolean
  alt: boolean
  meta: boolean
  timeStamp: number
  /** World-space samples between the previous event and this one, incl. this one. */
  samples: { world: Vec; pressure: number; timeStamp: number }[]
  /** World-space predicted future samples (drawn, never saved). */
  predicted: { world: Vec; pressure: number }[]
  target: EventTarget | null
}

/**
 * Every tool is an explicit state machine: it owns a named state and only the
 * transitions written below. This keeps edge cases (a second finger landing,
 * a cancel mid-drag, a tool switch mid-stroke) predictable.
 */
export interface Tool {
  readonly id: string
  readonly cursor: string
  state: string
  onPointerDown(p: PointerInfo): void
  onPointerMove(p: PointerInfo): void
  onPointerUp(p: PointerInfo): void
  /** Abandon whatever is in progress, e.g. when a pinch starts. */
  cancel(): void
  onExit?(): void
  /** Pointer moving with no button pressed (mouse and pen hover). */
  onHover?(p: PointerInfo): void
}
