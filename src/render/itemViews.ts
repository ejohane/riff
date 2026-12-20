/**
 * How item types draw themselves on the board. Riff's own sticky note adds
 * its view here (render/items/note.ts), the same way an extension's item type
 * does (mold/mold.ts, riff.addItemType).
 */
import type { Board, Item } from '../core/board'
import type { ItemView } from './items/types'

export interface ViewContext {
  board: Board
}

export type ViewFactory = (item: Item, ctx: ViewContext) => ItemView

const factories = new Map<string, ViewFactory>()
const listeners = new Set<(type: string) => void>()

export const defineItemView = (type: string, make: ViewFactory) => {
  factories.set(type, make)
  for (const fn of listeners) fn(type)
  return () => removeItemView(type)
}

export const removeItemView = (type: string) => {
  if (!factories.delete(type)) return
  for (const fn of listeners) fn(type)
}

export const viewFactory = (type: string) => factories.get(type)

export const onItemViewsChange = (fn: (type: string) => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
