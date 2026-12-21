/**
 * The sticky note, defined with the same interface extensions use
 * (core/itemTypes.ts). Its view is added the same way, in
 * render/items/note.ts.
 */
import type { NoteItem } from '../core/board'
import { defineItemType } from '../core/itemTypes'
import { NOTE_FONT, NOTE_PAD } from '../render/items/fitText'
import { runsOf } from '../core/richText'

const firstLine = (text: string, n: number) => text.split('\n').find((l) => l.trim())?.trim().slice(0, n)

defineItemType<NoteItem>(
  {
    type: 'note',
    label: 'Sticky note',
    size: { w: 200, h: 200 },
    editable: true,
    diveable: true,
    cardWidth: 48,
    cardFace: false,
    title: (n) => firstLine(n.text, 60) || 'Note',
    text: (n) => n.text ?? '',
    color: (n) => n.color,
    // Notes stop growing once their text is comfortably large.
    maxZoom: (n) => 2.5 / (n.s ?? 1),
    svg: (n, kit) => {
      const s = n.s ?? 1
      const pad = NOTE_PAD * s
      const box = { x: n.x + pad, y: n.y + pad, w: n.w - pad * 2, h: n.h - pad * 2 }
      return (
        `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${4 * s}" fill="${kit.esc(n.color)}"/>` +
        kit.text(n.text, box, { size: kit.fitFont(n.text, box.w, box.h, NOTE_FONT * s), align: 'start', valign: 'top', wrap: true, runs: runsOf(n) })
      )
    },
    describe: 'note: a sticky note with text. Fields: text, color (yellow, pink, green, blue or hex).',
  },
  { builtIn: true },
)
