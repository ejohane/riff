# Riff

An infinite canvas for thinking with an AI. Documents, videos, websites and
designs sit side by side, and you can draw and annotate on top of all of them.

This is phase one of the [architecture plan](https://claude.ai/artifact/FTeovsukEzjQgFV1rSucjT):
the canvas core, built from scratch, measured against speed budgets.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
```

Useful URLs:

- `/?board=name` opens (or creates) a named board. Boards are saved in the browser's local storage (IndexedDB) and can be saved to and opened from `.riff` files.
- `/?perf` shows the frame-time overlay (or press <kbd>`</kbd>).
- `/?bench=1000&embeds=10` opens a stress board with 1,000 items and 10 live embeds.

## Using it

| Action | Mouse / keyboard | Trackpad | Touch / pen |
| --- | --- | --- | --- |
| Pan | Wheel, middle-drag, Space+drag, Hand tool (H) | Two-finger scroll | Two fingers (one finger once a pen has been used) |
| Zoom | Cmd/Ctrl+wheel, Cmd +/-, Cmd 0, Shift+1 to fit | Pinch | Pinch |
| Draw | D, then drag | | Pen, with pressure. Palm touches are ignored while the pen is down |
| Erase | E | | |
| Shapes | R box, O ellipse, G diamond. Drag to size (Shift for square, Alt from centre), click for default size | | |
| Arrows and lines | A arrow, L line. Start or end on a shape to attach; attached arrows follow the shape. Shift snaps to 15°, Alt skips attaching. Drag an end handle to re-attach | | |
| Text | T then click, or double-click empty canvas. Empty text is removed when you leave it | | |
| Labels | Double-click a shape or arrow, or select it and press Enter | | |
| Colour, fill, shape kind | Style bar above the toolbar; applies to the selection | | |
| Duplicate, copy, paste | Cmd+D, Cmd+C, Cmd+X, Cmd+V (arrows between copied shapes stay attached) | | |
| Select, move, resize | V, click, drag, drag the corner handle, brush-select | | |
| Edit a note, document or embed | Double-click; click the canvas or Esc to leave | | |
| Stacking order | ] bring to front, [ send to back | | |
| Undo / redo | Cmd+Z, Shift+Cmd+Z | | |
| Embed | Paste a link, or the embed button. YouTube and Figma links are recognised | | |

## How it is built

Every item (ink, shapes, arrows, text, notes, documents, embeds) is a real DOM element inside
one transformed container, so ink, documents and live websites share one
stacking order and ink can go on top of anything.

- `src/core/board.ts`: the board is a Yjs document. Undo, saving and later multiplayer come from it.
- `src/core/camera.ts`: pan and zoom change one transform on the world container; items are never re-rendered for camera moves.
- `src/core/spatial.ts`: a grid index for culling and hit testing. Only items near the screen are in the page.
- `src/render/renderer.ts`: per-item DOM views, culling with a per-frame mount budget, and the live-embed policy (on screen, big enough, at most 12).
- `src/render/liveInk.ts`: the ink fast path. Coalesced and predicted pointer events, drawn on a low-latency canvas; committed as an SVG item on pen-up.
- `src/tools/`: each tool is an explicit state machine; `input.ts` normalises mouse, trackpad, touch and pen.
- `src/core/arrows.ts`: arrow geometry. Bound ends are clipped to the shape's outline (box, ellipse or diamond); the board re-resolves arrows in the same transaction as the shape move, so undo restores both together.
- `src/render/items/doc.ts`: TipTap rich text bound to the board's Yjs document.

tldraw's current code is used only as a reference for ideas; no code is copied
from it. Libraries: Yjs, y-indexeddb, perfect-freehand, TipTap, @preact/signals-core (all MIT).

## Tests and benchmarks

```sh
npm test                    # unit tests (vitest)
npx playwright test         # 41 browser tests with real mouse, wheel, pen and touch input
npm run build && npm run bench -- --items 1000,5000 --embeds 0,10
node scripts/record-demo.mjs proof        # narrated demo video and screenshots
node scripts/record-flowchart.mjs proof   # a flowchart drawn from scratch
```

Results for phase one are in [docs/phase-1-results.md](docs/phase-1-results.md).
