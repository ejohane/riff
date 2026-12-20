/**
 * ~/.riff/settings.json, read and checked. Anything Riff doesn't understand is
 * reported in plain words and skipped; the rest still applies, so one typo
 * never throws the whole file away.
 */
import { SHAPE_KINDS } from '../core/shapes'
import type { ShapeKind } from '../core/shapes'

export type TextSizeKey = 'S' | 'M' | 'L' | 'XL'

export interface Settings {
  theme?: 'light' | 'dark'
  colors?: Partial<Record<ColorKey, string>>
  toolbar?: 'bottom' | 'top' | 'left' | 'right'
  defaults?: {
    color?: string
    stroke?: TextSizeKey
    fill?: 'none' | 'tint' | 'solid'
    dash?: 'solid' | 'dashed' | 'dotted'
    textSize?: TextSizeKey
    shape?: ShapeKind
    route?: 'straight' | 'curve' | 'elbow'
  }
  /** Key combination -> command id. */
  shortcuts?: Record<string, string>
  /** Extension files to keep switched off. */
  disabled?: string[]
}

export const COLOR_VARS = { background: '--bg', dots: '--dot', ink: '--ink', panel: '--panel', accent: '--accent' } as const
export type ColorKey = keyof typeof COLOR_VARS

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const SIZES = ['S', 'M', 'L', 'XL']

export interface ParsedSettings {
  settings: Settings
  problems: string[]
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], where: string, problems: string[]): T | undefined => {
  if (v === undefined) return undefined
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T
  problems.push(`${where} should be one of ${allowed.map((a) => `"${a}"`).join(', ')}, not ${JSON.stringify(v)}.`)
  return undefined
}

export const parseSettings = (text: string | null): ParsedSettings => {
  const problems: string[] = []
  const settings: Settings = {}
  if (text === null || !text.trim()) return { settings, problems }
  let raw: any
  try {
    raw = JSON.parse(text)
  } catch (e) {
    const msg = (e as Error).message.replace(/^JSON\.parse: /, '')
    return { settings, problems: [`settings.json isn't valid JSON (${msg}), so none of it applies.`] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { settings, problems: ['settings.json should be an object: { … }.'] }
  const known = new Set(['theme', 'colors', 'toolbar', 'defaults', 'shortcuts', 'disabled', '$schema'])
  for (const k of Object.keys(raw)) if (!known.has(k)) problems.push(`Unknown setting "${k}". Settings are: ${[...known].filter((x) => x !== '$schema').join(', ')}.`)

  settings.theme = oneOf(raw.theme, ['light', 'dark'] as const, 'theme', problems)
  settings.toolbar = oneOf(raw.toolbar, ['bottom', 'top', 'left', 'right'] as const, 'toolbar', problems)

  if (raw.colors !== undefined) {
    if (typeof raw.colors !== 'object' || !raw.colors) problems.push('colors should be an object, like { "accent": "#ff6b4a" }.')
    else {
      settings.colors = {}
      for (const [k, v] of Object.entries(raw.colors)) {
        if (!(k in COLOR_VARS)) problems.push(`Unknown colour "${k}". Colours are: ${Object.keys(COLOR_VARS).join(', ')}.`)
        else if (typeof v !== 'string' || !HEX.test(v)) problems.push(`colors.${k} should be a hex colour like #ff6b4a, not ${JSON.stringify(v)}.`)
        else settings.colors[k as ColorKey] = v
      }
    }
  }

  if (raw.defaults !== undefined) {
    const d = raw.defaults
    if (typeof d !== 'object' || !d) problems.push('defaults should be an object.')
    else {
      const out: NonNullable<Settings['defaults']> = {}
      for (const k of Object.keys(d))
        if (!['color', 'stroke', 'fill', 'dash', 'textSize', 'shape', 'route'].includes(k)) problems.push(`Unknown default "${k}". Defaults are: color, stroke, fill, dash, textSize, shape, route.`)
      if (d.color !== undefined) {
        if (typeof d.color === 'string' && HEX.test(d.color)) out.color = d.color
        else problems.push(`defaults.color should be a hex colour like #0b7cff, not ${JSON.stringify(d.color)}.`)
      }
      out.stroke = oneOf(d.stroke, SIZES as TextSizeKey[], 'defaults.stroke', problems)
      out.textSize = oneOf(d.textSize, SIZES as TextSizeKey[], 'defaults.textSize', problems)
      out.fill = oneOf(d.fill, ['none', 'tint', 'solid'] as const, 'defaults.fill', problems)
      out.dash = oneOf(d.dash, ['solid', 'dashed', 'dotted'] as const, 'defaults.dash', problems)
      out.shape = oneOf(d.shape, SHAPE_KINDS.map((s) => s.kind), 'defaults.shape', problems)
      out.route = oneOf(d.route, ['straight', 'curve', 'elbow'] as const, 'defaults.route', problems)
      settings.defaults = out
    }
  }

  if (raw.shortcuts !== undefined) {
    if (typeof raw.shortcuts !== 'object' || !raw.shortcuts) problems.push('shortcuts should be an object, like { "Mod+Shift+K": "grid-notes" }.')
    else {
      settings.shortcuts = {}
      for (const [k, v] of Object.entries(raw.shortcuts)) {
        if (typeof v !== 'string' || !v) problems.push(`shortcuts["${k}"] should be a command id.`)
        else if (!parseKeys(k)) problems.push(`"${k}" isn't a key combination Riff understands. Try "Mod+Shift+K", "Alt+1" or "X".`)
        else settings.shortcuts[k] = v
      }
    }
  }

  if (raw.disabled !== undefined) {
    if (!Array.isArray(raw.disabled) || raw.disabled.some((x: unknown) => typeof x !== 'string')) problems.push('disabled should be a list of extension file names, like ["grid.ts"].')
    else settings.disabled = raw.disabled
  }
  return { settings, problems }
}

// Keys --------------------------------------------------------------------------

export interface KeyCombo {
  mod: boolean
  shift: boolean
  alt: boolean
  /** Lower-case key, e.g. "k", "1", "enter", "[". */
  key: string
}

/** "Mod+Shift+K" -> combo. Mod is Cmd on a Mac and Ctrl elsewhere (Cmd and Ctrl both mean Mod). */
export const parseKeys = (s: string): KeyCombo | null => {
  if (typeof s !== 'string' || !s.trim()) return null
  const parts = s.split('+').map((p) => p.trim())
  // "Mod++" means the plus key.
  if (parts.length > 1 && parts[parts.length - 1] === '' && parts[parts.length - 2] === '') parts.splice(-2, 2, '+')
  const key = parts.pop()!.toLowerCase()
  if (!key) return null
  const combo: KeyCombo = { mod: false, shift: false, alt: false, key: key === 'space' ? ' ' : key === 'esc' ? 'escape' : key }
  for (const p of parts.map((x) => x.toLowerCase())) {
    if (p === 'mod' || p === 'cmd' || p === 'ctrl' || p === 'meta' || p === 'control' || p === 'command') combo.mod = true
    else if (p === 'shift') combo.shift = true
    else if (p === 'alt' || p === 'option' || p === 'opt') combo.alt = true
    else return null
  }
  return combo
}

/** Does a keydown match? Letters and digits go by the physical key, so Shift and Alt don't change them. */
export const keyMatches = (e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, c: KeyCombo) => {
  if ((e.metaKey || e.ctrlKey) !== c.mod || e.shiftKey !== c.shift || e.altKey !== c.alt) return false
  if (/^[a-z]$/.test(c.key)) return e.code === `Key${c.key.toUpperCase()}`
  if (/^[0-9]$/.test(c.key)) return e.code === `Digit${c.key}`
  return e.key.toLowerCase() === c.key
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** How a combo reads in menus: ⌘⇧K on a Mac, Ctrl+Shift+K elsewhere. */
export const showKeys = (s: string) => {
  const c = parseKeys(s)
  if (!c) return s
  const key = c.key === ' ' ? 'Space' : c.key.length === 1 ? c.key.toUpperCase() : c.key[0].toUpperCase() + c.key.slice(1)
  if (isMac) return `${c.shift ? '⇧' : ''}${c.alt ? '⌥' : ''}${c.mod ? '⌘' : ''}${key}`
  return [c.mod && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', key].filter(Boolean).join('+')
}
