/**
 * Apps on the board: a kanban, a timeline, a poll, made by your agent and
 * saved inside the board file (HTML and state), so they customise one board
 * without changing Riff. Defined with the same item-type interface as the
 * sticky note and extensions' items; the view is in render/items/app.ts.
 */
import type { AppItem } from '../core/board'
import { defineItemType } from '../core/itemTypes'

/** Strings in an app's state, for search. */
const strings = (v: unknown, out: string[] = [], depth = 0): string[] => {
  if (depth > 6 || out.length > 400) return out
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out, depth + 1)
  return out
}

defineItemType<AppItem>(
  {
    type: 'app',
    label: 'App',
    size: { w: 560, h: 420 },
    editable: true,
    diveable: true,
    live: true,
    cardWidth: 140,
    title: (a) => a.title || 'Untitled app',
    text: (a) => [a.title, ...strings(a.state)].join('\n'),
    color: () => '#e8e8ee',
    svg: (a, kit) =>
      `<rect x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" rx="10" fill="#fff" stroke="#c8c8cc"/>` +
      `<rect x="${a.x}" y="${a.y}" width="${a.w}" height="${28 * (a.s ?? 1)}" rx="10" fill="#ececf0"/>` +
      kit.text(a.title || 'App', { x: a.x + 10 * (a.s ?? 1), y: a.y, w: a.w - 20, h: 28 * (a.s ?? 1) }, { size: 12 * (a.s ?? 1), valign: 'middle', wrap: false, weight: 600 }) +
      kit.text(strings(a.state).slice(0, 30).join(' · '), { x: a.x + 16, y: a.y + 40 * (a.s ?? 1), w: a.w - 32, h: a.h - 56 }, { size: 13 * (a.s ?? 1), color: '#6e6e73' }),
    describe: 'app: a small web app saved in the board (html + state). See the apply_ops help.',
  },
  { builtIn: true },
)
