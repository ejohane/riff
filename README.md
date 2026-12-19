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
- `/?demo=dive&board=dive` opens the zoom demo: a document, a website and three boards nested inside each other.

## Using it

| Action | Mouse / keyboard | Trackpad | Touch / pen |
| --- | --- | --- | --- |
| Pan | Wheel, middle-drag, Space+drag, Hand tool (H) | Two-finger scroll | Two fingers (one finger once a pen has been used) |
| Zoom | Cmd/Ctrl+wheel, Cmd +/-, Cmd 0, Shift+1 to fit | Pinch | Pinch |
| Draw, highlight | D, then drag. Shift+D highlighter (wide and see-through) | | Pen, with pressure. Palm touches are ignored while the pen is down |
| Erase | E | | |
| Shapes | R box, O ellipse, G diamond, plus rounded, triangle, hexagon, parallelogram and cylinder from the shape picker. Drag to size (Shift for square, Alt from centre), click for default size | | |
| Arrows and lines | A arrow, L line. Straight, curved or elbow. Start or end on a shape to attach; attached arrows follow the shape. Drag the middle dot to bend. Shift snaps to 15°, Alt skips attaching. Drag an end handle to re-attach. 6 arrowhead styles for each end | | |
| Text | T then click, or double-click empty canvas. Sizes S to XL, left / centre / right. Drag a side handle to make text wrap | | |
| Labels | Double-click a shape or arrow, or select it and press Enter. Labels wrap inside shapes | | |
| Style | Style bar above the toolbar: colour, fill, shape kind, thickness, solid / dashed / dotted, text size and alignment, arrow route and heads. Applies to the selection and to what you draw next | | |
| Duplicate, copy, paste | Cmd+D, Cmd+C, Cmd+X, Cmd+V (arrows between copied shapes stay attached) | | |
| Select, move | V, click, drag, brush-select, hover outline. Moves snap to other items' edges and centres with pink guides (hold Cmd/Ctrl to turn off); Shift locks to one axis; arrow keys nudge (Shift for 10px) | | |
| Resize, rotate | 8 handles, also for several items at once (Shift keeps proportions, Alt from centre). Top handle rotates (Shift for 15° steps) | | |
| Align, distribute | Style bar with 2+ items selected, or Alt+A/H/D (left, centre, right), Alt+W/V/S (top, middle, bottom), Shift+Alt+H/V to distribute | | |
| Group, lock | Cmd+G / Shift+Cmd+G group and ungroup. Shift+Cmd+L locks: locked items can't be selected by clicking or brushing (right-click to unlock) | | |
| Grid | Cmd+' shows a dot grid and moves snap to it | | |
| Menus | Right-click for a context menu, ? for every shortcut | | Long-press for the menu, two-finger tap to undo, flicked pans glide |
| Edit a note, document or embed | Double-click; click the canvas or Esc to leave | | |
| Stacking order | ] bring to front, [ send to back | | |
| Zoom to | Shift+1 everything, Shift+2 the selection | | |
| Export | Shift+Cmd+E PNG of the selection (or the whole board), SVG from the menu, Shift+Cmd+C copies a PNG | | |
| Dive in | Double-click a document, embed or board, or just zoom in on it: the camera glides until it fills the screen. Inside, type or click into it, or draw on it; what you make belongs to it and moves with it. Esc or zoom out to leave; the breadcrumb jumps back out | Pinch in / out | Pinch |
| Boards inside boards | The board button adds a board you can dive into, as deep as you like. Far away, documents, embeds and boards turn into title cards | | |
| Undo / redo | Cmd+Z, Shift+Cmd+Z | | |
| Embed | Paste a link, or the embed button. YouTube and Figma links are recognised | | |

## Work on a board with any agent

`riff-mcp` is a local [MCP](https://modelcontextprotocol.io) server that owns one board file. Any agent that speaks MCP (Claude Code, Claude Desktop, the GitHub Copilot CLI and app, VS Code) connects to it and gets the same tools. The board opens in a browser tab served by the same process, and the tab and the agent edit the board live, both ways. Riff never calls a model itself: the agent comes from wherever you already are.

```sh
npm install && npm run build      # builds the web app and dist-server/riff-mcp.mjs
```

Then add it to your agent, pointing at a board file (created if missing):

| Agent | Setup |
| --- | --- |
| Claude Code | `claude mcp add riff -- node /path/to/riff/dist-server/riff-mcp.mjs ~/boards/plan.riff` |
| Claude Desktop | Settings > Developer > Edit Config, add `"riff": { "command": "node", "args": ["/path/to/riff/dist-server/riff-mcp.mjs", "/Users/you/boards/plan.riff"] }` under `mcpServers` |
| VS Code (Copilot) | `.vscode/mcp.json`: `{ "servers": { "riff": { "type": "stdio", "command": "node", "args": ["/path/to/riff/dist-server/riff-mcp.mjs", "${workspaceFolder}/plan.riff"] } } }` |
| Copilot CLI / Copilot app | `/mcp add` in the CLI (command `node`, the same args); the Copilot app picks up CLI servers |

Ask the agent to open the board; it returns a link like `http://127.0.0.1:7717/?live=1&board=plan`. The pill in the top right says **Live** while the tab is connected and flashes when the agent changes something.

| Tool | What it does |
| --- | --- |
| `open_board` | The link to the live board (optionally opens your browser) |
| `read_board` | Items as structured data: positions, text, colours, arrow ends, document text as markdown. Reads one level, or inside any board, document or embed in its own coordinates |
| `find_items` | Search every depth by text or type |
| `apply_ops` | Create, update, move, delete, group, reorder: shapes, arrows bound to shapes, text, notes, documents (markdown), embeds, ink, boards inside boards. All checked first, applied as one step. Cmd+Z in the tab undoes the agent's change |
| `get_view` | What you are looking at: visible region, zoom, the item you dived into, your selection |
| `show` | Glides your view to items or dives into one |
| `snapshot` | A PNG of what you see, of some items, or of a region |

The board file is the source of truth: it is saved on every change, and the next session (any agent, any day) opens the same board. `src/agent/boardTools.ts` holds the tools as plain functions over the board, with no browser needed, so a model built into Riff later can call the same ones. `node scripts/agent-studio.mjs` records an agent session for proof.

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
- `src/core/arrows.ts`: arrow geometry (straight, curved, elbow) and heads. Bound ends are clipped to the shape's real, rotated outline; the board re-resolves arrows in the same transaction as the shape move, so undo restores both together.
- `src/core/shapes.ts`, `rotation.ts`, `snap.ts`, `transform.ts`, `arrange.ts`: shape outlines and hit tests, rotated frames, snapping, move / resize / rotate maths, align and distribute. All pure functions with unit tests.
- `src/render/overlay.ts`: selection outlines, handles, guides and hover, drawn in screen space so they stay crisp at any zoom.
- Items inside items: an item can belong to another (`parentId`); moving, deleting or copying the parent takes its children along. Box-like items have a content scale (`s`), so a note made while zoomed in 40x is small in the world but reads normally there. `state.focus` is the item you dived into.
- `src/export/svg.ts`: SVG and PNG export built from the board data, so it works without capturing the screen.
- `src/render/items/doc.ts`: TipTap rich text bound to the board's Yjs document.

tldraw's current code is used only as a reference for ideas; no code is copied
from it. Libraries: Yjs, y-indexeddb, perfect-freehand, TipTap, @preact/signals-core (all MIT).

## Tests and benchmarks

```sh
npm test                    # unit tests (vitest)
npx playwright test         # 80 browser tests with real mouse, wheel, pen and touch input
npm run build && npm run bench -- --items 1000,5000 --embeds 0,10
node scripts/record-demo.mjs proof        # narrated demo video and screenshots
node scripts/record-flowchart.mjs proof   # a flowchart drawn from scratch
node scripts/record-polish.mjs proof      # the whiteboard polish, feature by feature
node scripts/record-dive.mjs proof        # diving into items and boards inside boards
```

Results for phase one are in [docs/phase-1-results.md](docs/phase-1-results.md); the whiteboard polish is in [docs/polish-results.md](docs/polish-results.md).
