import type { TextRun } from '../../core/richText'
import { renderRuns } from './richEdit'

/**
 * Sticky note text shrinks to fit its note. The text is laid out at the note's
 * normal size (18px) in a box 1/k times larger, then scaled by k, so the whole
 * thing fits. It stays vector text: zoom in and a note full of tiny writing
 * becomes readable, with no browser minimum font size getting in the way.
 */

/** The smallest scale we go to; past this, text clips at the bottom. */
export const NOTE_MIN_SCALE = 0.08
/** Note padding and type, kept in step with .riff-note and .riff-note-text. */
export const NOTE_PAD = 16
export const NOTE_FONT = 18
export const NOTE_LINE = 1.35

let measurer: HTMLDivElement | null = null
const cache = new Map<string, number>()

const getMeasurer = (host: Element | null) => {
  if (!measurer) {
    measurer = document.createElement('div')
    measurer.className = 'riff-note-measure'
    measurer.setAttribute('aria-hidden', 'true')
  }
  // Live inside the board so it inherits the same font as the notes.
  const parent = host ?? document.body
  if (measurer.parentElement !== parent) parent.append(measurer)
  return measurer
}

let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined

/**
 * Cheap check that needs no page layout: wrap the text with canvas text
 * metrics and see whether it clearly fits, with a margin for any difference
 * from real layout. Most notes are short, so most notes stop here.
 */
const clearlyFits = (text: string, w: number, h: number, m: HTMLDivElement) => {
  if (ctx === undefined) {
    ctx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : document.createElement('canvas').getContext('2d')
    if (ctx) ctx.font = `${NOTE_FONT}px ${getComputedStyle(m).fontFamily}`
  }
  if (!ctx) return false
  const maxW = w * 0.9
  const space = ctx.measureText(' ').width
  let lines = 0
  for (const para of text.split('\n')) {
    lines++
    let x = 0
    for (const word of para.split(' ')) {
      const ww = ctx.measureText(word).width
      if (ww > maxW) return false
      if (x && x + space + ww > maxW) {
        lines++
        x = ww
      } else x += (x ? space : 0) + ww
    }
  }
  return lines * NOTE_FONT * NOTE_LINE <= h * 0.9
}

/** Does `text` fit a w×h box at scale k, without breaking any word? */
const fits = (m: HTMLDivElement, w: number, h: number, k: number) => {
  m.style.width = w / k + 'px'
  // Scroll sizes are whole pixels (and never less than the box): a word wider
  // than the box shows up as a wider scrollWidth.
  return m.scrollHeight <= h / k + 1 && m.scrollWidth <= Math.ceil(w / k)
}

/**
 * The scale (0..1] at which `text` fits a content box of w×h CSS pixels.
 * Results are cached, so re-rendering a board measures each note once.
 */
export const fitNoteScale = (text: string, w: number, h: number, host: Element | null, runs?: readonly TextRun[]): number => {
  if (!text || w <= 0 || h <= 0) return 1
  // Formatted text (bold is wider) is always measured for real.
  const key = `${Math.round(w)}|${Math.round(h)}|${runs ? JSON.stringify(runs) : text}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const m = getMeasurer(host)
  if (!runs && clearlyFits(text, w, h, m)) {
    cache.set(key, 1)
    return 1
  }
  // A trailing newline still makes a line while typing.
  if (runs) renderRuns(m, runs)
  else m.textContent = text.endsWith('\n') ? text + '\u200b' : text
  let k = 1
  if (!fits(m, w, h, 1)) {
    let lo = NOTE_MIN_SCALE
    let hi = 1
    if (!fits(m, w, h, lo)) k = lo
    else {
      // Binary search to 1/128 of the range: steady while typing.
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2
        if (fits(m, w, h, mid)) lo = mid
        else hi = mid
      }
      // A hair smaller than the measured fit, so rounding on screen can't
      // push the last word onto a line of its own.
      k = lo * 0.99
    }
  }
  m.textContent = ''
  if (cache.size > 2000) cache.clear()
  cache.set(key, k)
  return k
}
