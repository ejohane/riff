import { signal } from '@preact/signals-core'

import type { ShapeKind } from './arrows'
import type { FillStyle } from './board'
import type { Attach } from './attach'

/** Every tool on the toolbar. Agents pick from the same list (`set_tool`). */
export const TOOL_IDS = ['select', 'draw', 'highlight', 'eraser', 'hand', 'shape', 'arrow', 'line', 'text', 'note', 'comment'] as const
export type ToolId = (typeof TOOL_IDS)[number]

/** The tools on keys 1 to 9 and 0, in the order they sit on the toolbar. */
export const NUMBERED_TOOLS: ToolId[] = ['select', 'hand', 'draw', 'highlight', 'eraser', 'shape', 'arrow', 'line', 'text', 'note']

export type TextSize = 'S' | 'M' | 'L' | 'XL'
export const STROKE_SIZES = { S: 1.5, M: 2.5, L: 4, XL: 7 } as const
export const LABEL_SIZES: Record<TextSize, number> = { S: 14, M: 18, L: 24, XL: 34 }
export const TEXT_SIZES: Record<TextSize, number> = { S: 16, M: 24, L: 36, XL: 56 }
export const ARROW_LABEL_SIZES: Record<TextSize, number> = { S: 13, M: 16, L: 20, XL: 28 }

export const INK_COLORS = ['#1d1d1f', '#e5484d', '#0b7cff', '#2fa84f', '#f5a524', '#8e4ec6']

/** UI state that isn't part of the board document. */
export class AppState {
  readonly tool = signal<ToolId>('select')
  readonly selection = signal<ReadonlySet<string>>(new Set())
  readonly editing = signal<string | null>(null)
  /** The item you have dived into, if any. New items belong to it. */
  readonly focus = signal<string | null>(null)
  /** The focused item takes the whole window: nothing else on the board shows. */
  readonly fullscreen = signal(false)
  /**
   * The document you opened, shown as a page: it fills the window at reading
   * size and the board around it steps back. Zoom out and the board returns.
   */
  readonly page = signal<string | null>(null)
  /** The page's own height on screen, in the document's CSS pixels, so it reaches the bottom of the window. */
  readonly pageHeight = signal(0)
  readonly color = signal(INK_COLORS[0])
  readonly inkSize = signal(6)
  readonly shapeKind = signal<ShapeKind>('rect')
  readonly fill = signal<FillStyle>('none')
  /** How the arrow end under the pointer would attach (or null: to nothing). Shown before and during the drag. */
  readonly attach = signal<Attach | null>(null)
  /** Where the arrow being drawn starts. */
  readonly attachFrom = signal<Attach | null>(null)
  /** Item under the pointer in the select tool. */
  readonly hover = signal<string | null>(null)
  /** Alignment guides to draw while snapping, in world coordinates. */
  readonly guides = signal<{ x1: number; y1: number; x2: number; y2: number }[]>([])
  readonly grid = signal(false)
  /** Style defaults for new items. */
  readonly strokeSize = signal(2.5)
  readonly dash = signal<'solid' | 'dashed' | 'dotted'>('solid')
  readonly textSize = signal<TextSize>('M')
  readonly align = signal<'start' | 'middle' | 'end'>('middle')
  readonly route = signal<'straight' | 'curve' | 'elbow'>('straight')
  readonly endHead = signal<'none' | 'arrow' | 'triangle' | 'dot' | 'bar' | 'diamond'>('arrow')
  readonly startHead = signal<'none' | 'arrow' | 'triangle' | 'dot' | 'bar' | 'diamond'>('none')
  /** Screen-space brush rectangle while drag-selecting. */
  readonly brush = signal<{ x: number; y: number; w: number; h: number } | null>(null)
  /** True once a pen has been used: single-finger touch then pans instead of drawing. */
  readonly penSeen = signal(false)

  select(ids: Iterable<string>) {
    this.selection.value = new Set(ids)
  }
}
