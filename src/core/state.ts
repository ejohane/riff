import { signal } from '@preact/signals-core'

export type ToolId = 'select' | 'draw' | 'eraser' | 'hand' | 'rect' | 'note'

export const INK_COLORS = ['#1d1d1f', '#e5484d', '#0b7cff', '#2fa84f', '#f5a524', '#8e4ec6']

/** UI state that isn't part of the board document. */
export class AppState {
  readonly tool = signal<ToolId>('select')
  readonly selection = signal<ReadonlySet<string>>(new Set())
  readonly editing = signal<string | null>(null)
  readonly color = signal(INK_COLORS[0])
  readonly inkSize = signal(6)
  /** Screen-space brush rectangle while drag-selecting. */
  readonly brush = signal<{ x: number; y: number; w: number; h: number } | null>(null)
  /** True once a pen has been used: single-finger touch then pans instead of drawing. */
  readonly penSeen = signal(false)

  select(ids: Iterable<string>) {
    this.selection.value = new Set(ids)
  }
}
