import type { TextRun } from './richText'
/**
 * Item types you can add to Riff. A type says what an item is called, how big
 * it starts, what text it has for search and agents, how it looks from afar
 * and in an export, and (in the browser) how it draws itself.
 *
 * This is the interface extensions in ~/.riff/extensions use
 * (`riff.addItemType`). Riff's own sticky note is defined through exactly the
 * same calls (src/items/note.ts and src/render/items/note.ts), which keeps the
 * interface honest: if the note can be built with it, so can yours.
 *
 * Extension items are saved as `{ type: 'custom', custom: '<name>', data }`.
 * A board that has one opens fine without the extension: the item shows as a
 * placeholder and keeps its data until the extension is back.
 *
 * Nothing here touches the page, so the server and agent tools can use it too.
 */
import type { CustomItem, Item } from './board'

export interface ItemTypeSpec<I extends Item = Item> {
  /** The type's name: an item's `type`, or a custom item's `custom`. */
  type: string
  /** What people call it: "Sticky note", "Counter". */
  label: string
  /** Size of a new one, in board units at 100%. */
  size?: { w: number; h: number }
  /** Starting data for a new custom item. */
  data?: Record<string, unknown>
  /** Double-click to work inside it (type, click its buttons). */
  editable?: boolean
  /** It fills the screen when you dive into it. */
  diveable?: boolean
  /** Below this width on screen it shows as a title card. */
  cardWidth?: number
  /** Draw its title over it as a card when small (default yes). The note is its own card. */
  cardFace?: boolean
  /** Its name: a note's first line, a counter's count. Used by search, the map, title cards and the breadcrumb. */
  title?(item: I): string
  /** All its searchable text. */
  text?(item: I): string
  /** Its colour on the map and around it in full screen. */
  color?(item: I): string
  /** SVG for exports, in board coordinates (Riff adds the rotation). */
  svg?(item: I, kit: SvgKit): string
  /** How far in you can zoom on it (a zoom factor). */
  maxZoom?(item: I): number
  /** It runs live content (a frame): it takes a place in the live-content budget, like embeds. */
  live?: boolean
  /** Shown in the Riff tools for agents. */
  describe?: string
}

/** Helpers for drawing an item in an export. */
export interface SvgKit {
  esc(s: string): string
  /** A block of text in a box, wrapped and aligned like on the board. */
  text(text: string, box: { x: number; y: number; w: number; h: number }, o: { size: number; color?: string; align?: 'start' | 'middle' | 'end'; valign?: 'top' | 'middle'; wrap?: boolean; weight?: number; runs?: readonly TextRun[] }): string
  /** The font size at which text fits a box, from `full` down. */
  fitFont(text: string, w: number, h: number, full: number): number
}

const BUILT_IN = new Set(['ink', 'shape', 'arrow', 'text', 'note', 'embed', 'doc', 'board', 'image', 'pdf', 'media', 'file', 'link', 'custom', 'app', 'frame', 'line'])

const specs = new Map<string, ItemTypeSpec<any>>()
const listeners = new Set<(type: string) => void>()

/** The name a spec is filed under: `type`, or `custom` for extension items. */
/** A custom item can never borrow a built-in type's spec or view: a reserved name becomes a key no spec has. */
export const typeKey = (it: Pick<Item, 'type'> & { custom?: string }): string => {
  if (it.type !== 'custom') return it.type
  const name = (it as CustomItem).custom
  return typeof name === 'string' && !BUILT_IN.has(name) ? name : 'custom:' + String(name)
}

/** Riff's own types are added through this too. */
export const defineItemType = <I extends Item>(spec: ItemTypeSpec<I>, opts: { builtIn?: boolean } = {}) => {
  if (!spec || typeof spec.type !== 'string' || !/^[a-z][\w-]{0,39}$/i.test(spec.type)) throw new Error('An item type needs a type name: letters, digits, - and _, starting with a letter.')
  if (typeof spec.label !== 'string' || !spec.label) throw new Error(`Item type "${spec.type}" needs a label.`)
  if (!opts.builtIn && BUILT_IN.has(spec.type)) throw new Error(`"${spec.type}" is one of Riff's own item types. Pick another name.`)
  if (specs.has(spec.type) && !opts.builtIn) throw new Error(`The item type "${spec.type}" is already defined.`)
  specs.set(spec.type, spec)
  for (const fn of listeners) fn(spec.type)
  return () => removeItemType(spec.type)
}

export const removeItemType = (type: string) => {
  if (!specs.delete(type)) return
  for (const fn of listeners) fn(type)
}

export const itemTypeOf = (it: Pick<Item, 'type'> & { custom?: string }): ItemTypeSpec<any> | undefined => specs.get(typeKey(it))
export const itemTypeNamed = (type: string) => specs.get(type)
export const isCustomType = (type: string) => !BUILT_IN.has(type)
export const customTypes = () => [...specs.values()].filter((s) => isCustomType(s.type))

/** Called with the type name whenever one is added or removed. */
export const onItemTypesChange = (fn: (type: string) => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// Built-in rules that a type can add to ----------------------------------------

const DIVE_BUILT_IN = new Set(['doc', 'embed', 'board', 'media'])
const EDIT_BUILT_IN = new Set(['doc', 'embed', 'shape', 'arrow', 'text', 'board', 'media'])

/** Can you dive into it? */
export const canDive = (it: Item | undefined | null): boolean => !!it && (DIVE_BUILT_IN.has(it.type) || !!itemTypeOf(it)?.diveable)
/** Does a double-click take you inside it? */
export const canEdit = (it: Item | undefined | null): boolean => !!it && (EDIT_BUILT_IN.has(it.type) || !!itemTypeOf(it)?.editable)
