<img src="public/brand/riff-logo-light.svg" alt="Riff" height="64">

# Riff

An infinite canvas for thinking with an AI. Documents, videos, websites and
designs sit side by side, and you can draw and annotate on top of all of them.

This is phase one of the [architecture plan](https://claude.ai/artifact/FTeovsukEzjQgFV1rSucjT):
the board core, built from scratch, measured against speed budgets.

The logo, its files and colours are in [docs/brand.md](docs/brand.md).

The words we use for all of this (board, item, nested board, dive and the rest) are in [docs/glossary.md](docs/glossary.md).

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
```

Useful URLs:

- `/?library` shows the library: all your boards. `/` opens the board you used last.
- `/?board=name` opens (or creates) a named board. Boards are saved in `~/boards` and in the browser's local storage (IndexedDB), and can be saved to and opened from `.riff` files.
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
| Arrows and lines | A arrow, L line. Straight, curved or elbow. Drag from one item to the other, or click once on each. What an end will attach to lights up before you press: in the middle of an item it attaches to the item and Riff picks the side; near the edge it attaches to that spot, sticking to the middle of a side. Attached arrows follow the item, and elbows go around it. Hold Alt to attach to an exact spot inside an item, Cmd/Ctrl to attach to nothing, Shift for 15° steps. Drag an end to re-attach it (filled: attached, hollow: loose); drag the line or its middle dot to bend it. 6 arrowhead styles for each end | | |
| Text | T then click, or double-click an empty spot. Sizes S to XL, left / centre / right. Drag a side handle to make text wrap | | |
| Labels | Double-click a shape or arrow, or select it and press Enter. Labels wrap inside shapes | | |
| Style | Style bar above the toolbar: colour, fill, shape kind, thickness, solid / dashed / dotted, text size and alignment, arrow route and heads. Applies to the selection and to what you draw next | | |
| Duplicate, copy, paste | Cmd+D, Cmd+C, Cmd+X, Cmd+V (arrows between copied shapes stay attached). Paste lands at the mouse pointer | | |
| Select, move | V, click, drag, brush-select, hover outline. Moves snap to other items' edges and centres with pink guides (hold Cmd/Ctrl to turn off); Shift locks to one axis; arrow keys nudge (Shift for 10px) | | |
| Resize, rotate | 8 handles, also for several items at once (Shift keeps proportions, Alt from centre). Top handle rotates (Shift for 15° steps) | | |
| Align, distribute | Style bar with 2+ items selected, or Alt+A/H/D (left, centre, right), Alt+W/V/S (top, middle, bottom), Shift+Alt+H/V to distribute | | |
| Group, lock | Cmd+G / Shift+Cmd+G group and ungroup. Shift+Cmd+L locks: locked items can't be selected by clicking or brushing (right-click to unlock) | | |
| Grid | Cmd+' shows a dot grid and moves snap to it | | |
| Menus | Right-click for a context menu, ? for every shortcut | | Long-press for the menu, two-finger tap to undo, flicked pans glide |
| Edit a note, document or embed | Double-click; click the board or Esc to leave | | |
| Write in a document | Type markdown as you go: `#`, `##`, `###` headings, `-` bullets, `1.` numbers, `[ ]` checklist, `>` quote, ` ``` ` code (add a language: ` ```ts `), `---` divider, `**bold**`, `_italic_`, `` `code` ``, `~~strike~~`. Or type `/` for every block, tables included. The format bar above the toolbar shows the block you're in and has bold, italic, link, lists, checklist, quote, code, table and divider; in a table it adds and removes rows and columns, in code it picks the language. Cmd+K links a word (while you write in a document; Cmd+F still searches); the link card opens, edits or removes it; Cmd-click opens a link. Tab walks table cells and nests list items. Paste markdown and it becomes formatted blocks | | |
| Tick a checkbox | Click it, no need to open the document | | Tap it |
| Stacking order | ] bring to front, [ send to back | | |
| Zoom to | Shift+1 everything, Shift+2 the selection | | |
| Export | Shift+Cmd+E PNG of the selection (or the whole board), SVG from the menu, Shift+Cmd+C copies a PNG | | |
| Dive in | Double-click a document, embed or board, or just zoom in on it: the camera glides until it fills the screen. Inside, type or click into it, or draw on it; what you make belongs to it and moves with it. Esc or the breadcrumb takes you back out. Zooming out leaves a document or embed too, but never a nested board: zoom as far as you like and you stay in it | Pinch in / out | Pinch |
| Boards inside boards | The board button adds a board you can dive into, as deep as you like. Far away, documents, embeds and boards turn into title cards | | |
| Undo / redo | Cmd+Z, Shift+Cmd+Z | | |
| Library: all your boards | The board button (top left) or Cmd+O. Newest first, each with a picture of what is on it. Type to search names and everything written on the boards; arrows and Enter open one (Cmd+O, Enter goes back to the board you were on). New board, Rename (F2 or the card's menu) and Delete (with Undo; files go to `~/boards/.trash`). Esc goes back to your board | | Tap the board button |
| Embed | Paste a link, or the embed button. YouTube and Figma links are recognised | | |
| Comment and ask your agent | C (or the speech bubble), then click an item, drag around an area, or click a spot, and type. Enter sends; your agent answers in the same thread, and you carry on there. Shift+C comments on the selection. The bubble in the top bar lists every comment, at any depth | | Tap |
| Ask your agent | The button with the coral line in the bottom-right corner (above the map). Click it, press Cmd+J, or type in the Cmd+K palette and pick Ask the agent (Cmd+Enter), and say what you want. Esc puts the conversation away; Hide puts the button away and the small square or Cmd+J brings it back | | Tap it |

## Comments your agent answers

Comment on anything, at any depth, and talk it through with your agent in the comment. Riff's local server (`npm run dev` or `npm start`) starts the agent's own command line in the background, signed in as you already are, and puts its answer in the thread. Riff never handles your sign-in.

| Agent | What Riff runs | Can change the board |
| --- | --- | --- |
| Claude Code | `claude -p` (headless), with only the Riff tools allowed. Follow-ups resume the same session | Yes |
| GitHub Copilot | `copilot -p … -s`, the picture as an attachment, the Riff tools added | Yes (untested so far) |
| pi | `pi --print`, one named session per comment | No |
| Any command | `RIFF_AGENT_COMMAND`: the prompt on stdin, the reply on stdout, the picture's path in `RIFF_COMMENT_IMAGE` | No |
| An agent you have open | Nothing: comments wait until an agent with riff-mcp answers them (`list_comments`, `reply_comment`) | Yes |

Pick one under any comment ("Answered by"); Riff remembers it in `~/.riff/agent.json`. Otherwise it uses `RIFF_AGENT`, else the first one installed.

What a comment sends is never the whole board:

1. **The target, in full**: the item, or everything in the area you dragged around, with document text, and a picture of that area.
2. **Its neighbourhood, as data**: items within about one target-width, and anything joined to it by an arrow or a link.
3. **An outline** of the board it sits in (kind and title only) and the path of nested boards above it. The board you are in is the outer edge.
4. **Everything else on demand**, through the Riff tools.

Each part has a cap (`CONTEXT_LIMITS` in `src/comments/prompt.ts`). Follow-ups to an agent that keeps the conversation send only the new message, a new picture and what changed. Each comment's last prompt and picture are in `~/.riff/comments/<board>/<id>/`.

## Your agent in the app

A small button in the bottom-right corner of Riff, just above the map (above the toolbar on a phone), marked with the coral line from Riff's logo. Click it (or press Cmd+J) and talk to your agent, or ask from the Cmd+K palette: type, then Ask the agent (Cmd+Enter, or Enter when nothing else matches), and your question goes into the button and the conversation opens there. While the agent works, the line draws itself. It never acts unless you ask.

What you say goes to the same agent that answers comments (Claude Code, Copilot, pi or any command, picked under a comment or with `RIFF_AGENT`), started in the background by Riff's local server, with:

- what you said, and the conversation so far (or only the new message, when the agent keeps the conversation, like Claude Code with `--resume`);
- where you are: the board, which nested board or document you are inside, page or full screen, your tool;
- what you selected and what you last pointed at on the board (where your pointer paused, or what you clicked), and the items in view (as data);
- a picture of what you see (`~/.riff/buddy/work/view.png`).

The agent can use the whole app the way you do, through the Riff tools:

| Tool | What it does |
| --- | --- |
| `use_app` | Any of 52 commands, the same calls the toolbar, menus and shortcuts make: zoom, go to, dive in and out, full screen, select, style, align, group, lock, undo, pick a tool, **draw or drag with the pointer**, **press keys**, **type**, search, bookmarks, the map, comments, the library (open, make, rename, delete boards), export. The list is in `src/buddy/commandList.ts` |
| `get_screen` | What the app shows: board, where you are inside it, selection, items in view, open panels, bookmarks, where your pointer is and what it is over |
| `point_at` | Moves the agent's cursor to something with a word or two: "this one" |
| `apply_ops`, `read_board`, `snapshot`, … | The board tools, as before |

Everything it does, you see: its coral cursor comes out of the button, goes to the spot, says what it is doing, does it, then goes back. Board changes from `apply_ops` get the same: it goes to show what changed. Each step also appears in the conversation, and Cmd+Z takes back anything it did (in the chat box too, when you haven't typed anything).

The conversation is yours, not a board's: it follows you from board to board, every tab shows it, and it is kept in `~/.riff/buddy/`. New chat starts over. With "An agent you have open" picked, an agent attached through riff-mcp answers with `buddy_messages` and `buddy_reply`.

It costs almost nothing: at rest it runs no frames of its own; its cursor only moves (one transform per frame) while it works. Measured on a board with 1,000 items and 10 live embeds, frame times while you pan and the pointer moves are the same with and without it (`node scripts/bench-buddy.mjs`).

## One thing on many boards

Put a document, note or app on another board and it is the same one, not a copy: change it on either board and it changes on both, as you type. Where it sits, its size, and the arrows and ink around it stay with each board.

- From where it is: right-click, **Also put on…**, and pick a board (or type a new name to make one).
- From where you want it: Cmd+K, find it, then **Put here too** (Shift+Enter).
- The number on its corner says how many places it is in. Click it to go to the others, or to **Make this one separate**.

Your agent can do the same (`copy_items` with `shared: true`) and an edit it makes to a shared thing shows everywhere. What shared things say is kept in `.things` in your boards folder, so keep that folder with your boards. This needs Riff's server (the dev server or `npm start`).

## Linked notes

Type `[[` anywhere you write (a document, a note, a shape, plain text) and a few letters of a name. The list finds things on this board and every other one; Enter links to the one you pick. No such thing yet? Pick **New document** and it's made beside the one you're writing in. `[[Name]]` typed out in full does the same without the list.

- **Follow a link** by clicking it. A document on another board opens as a page, and Back brings you to where you were. Rest on a link to see what it says there.
- **Linked from.** A thing that others link to has a small count on its corner. Click it for the list, from every board, each with the sentence the link is in. Beside a document open as a page the list is simply there, along with places that only say its name.
- **Link words you already wrote**: select them and press Cmd+K in a document, then type a name or paste an address. To link a whole item, right-click it, **Link to…**.
- Links keep working when the thing moves on its board, or its board gets a new name.

Your agent makes the same links (`[words](riff://<board>/<id>)` in anything it writes) and finds what links to a thing with `follow_connections`. What other boards link here needs Riff's server or boards kept in this browser.

## Follow connections

Press **X** on anything (or the button beside a selected item, or right-click, **Follow connections**). It moves to the middle, with everything it connects to around it, from every board: arrows and what they say, links, places that mention it by name or address, the same page or file elsewhere, and what it sits on. Around each of those is what *it* connects to.

Zoom towards one and it becomes the middle. There is no last step: keep zooming in to go on, zoom out to go back, and past where you started to the board it sits on. Clicking goes there too; arrow keys pick, Enter goes, Backspace returns, Esc closes. **Open on its board** (O) takes you to the real thing.

Solid lines are arrows you drew; dashed lines are ones Riff noticed because a text says another thing's name. Nothing is saved: Riff reads all of this from your boards, and the view changes none of them. Your agent follows the same connections with `follow_connections`, and extensions with `riff.connections(id)`.

Measured with 40 boards of 1,000 items (Node, in the cloud): `scripts/bench-travel.ts`.

## Riff in the GitHub Copilot app

Riff opens as a canvas beside your Copilot chat. It uses no MCP, so it works where MCP is turned off.

```bash
npm install
npm run copilot
```

Then start a new session in the Copilot app and say "open Riff". You get a board named after the project you're in.

- **Copilot sees what you see.** Select something and say "add a step before this". It draws while you watch, and can do everything the other agents can.
- **The board talks back to the chat.** A comment on the board, or a message to the agent in the corner, is answered by the same Copilot chat, not a second agent.
- **Same boards as everywhere.** They're the files in `~/boards`. If Riff is already running, the canvas uses it; otherwise it starts one quietly and stops it when you're done.

`npm run copilot -- --remove` takes it out again. If your organization only allows extensions that come in plugins, Copilot won't load this one yet. Checked against the real Copilot runtime (1.0.112) with a scripted model; not yet tried in the desktop app itself.

## Work on a board with any agent

Run Riff however you like, and your agent connects to it. `riff-mcp` is a small local [MCP](https://modelcontextprotocol.io) server that any agent can use (Claude Code, Claude Desktop, the GitHub Copilot CLI and app, VS Code). It finds the Riff running on this computer and works on the board you have open, live, both ways. Riff never calls a model itself: the agent comes from wherever you already are.

```sh
npm install && npm run build      # builds the web app and dist-server/
npm run dev                       # Riff at http://localhost:5173, or
npm start                         # the built Riff at http://127.0.0.1:7717
```

Then add it to your agent, once:

| Agent | Setup |
| --- | --- |
| Claude Code | `claude mcp add riff -- node /path/to/riff/dist-server/riff-mcp.mjs` |
| Claude Desktop | Settings > Developer > Edit Config, add `"riff": { "command": "node", "args": ["/path/to/riff/dist-server/riff-mcp.mjs"] }` under `mcpServers` |
| VS Code (Copilot) | `.vscode/mcp.json`: `{ "servers": { "riff": { "type": "stdio", "command": "node", "args": ["/path/to/riff/dist-server/riff-mcp.mjs"] } } }` |
| Copilot app | `npm run copilot`, no MCP needed ([above](#riff-in-the-github-copilot-app)) |
| Copilot CLI | `/mcp add` (command `node`, the same args) |
| Anything with a shell | `npm run tool -- <tool> '<json>'`, for example `npm run tool -- read_board` |

The pill in the top right of the board says **Live** while the tab is connected and flashes when the agent changes something.

- **Which Riff:** the one with the board you used last, then any you started. `--url http://localhost:5173` pins it to one address. If none is running, `riff-mcp` brings one up itself, and moves over when you start yours.
- **Which board:** the one you used last, unless you name another. `/?board=name` is the file `~/boards/name.riff` (set `RIFF_BOARDS` to use another folder). Passing a `.riff` file to `riff-mcp` makes it work on that file instead.
- **Several agents, several Riffs:** all safe on one board. Every save merges with what is in the file, so nobody's changes are overwritten.
- **Boards you already had in the browser** move into the folder the first time you open them. The browser keeps a copy too, so work done while Riff is stopped syncs when it is back.
- **Who can connect:** programs on this computer, and pages Riff itself serves. Other websites are refused. `npm run preview` and static copies of the app don't share boards.

| Tool | What it does |
| --- | --- |
| `open_board` | The link to the live board (optionally opens your browser) |
| `list_boards` | The boards in this Riff, and which are open |
| `read_board` | Items as structured data: positions, text, colours, arrow ends, document text as markdown. Reads one level, or inside any board, document or embed in its own coordinates |
| `follow_connections` | Start at an item or a board and walk what it connects to, on every board, up to 4 steps: arrows, links, mentions, the same page or file, what it sits on |
| `find_items` | Search every depth by text or type |
| `apply_ops` | Create, update, move, delete, group, reorder: shapes, arrows bound to shapes, text, notes, documents (markdown), embeds, ink, boards inside boards. All checked first, applied as one step. Cmd+Z in the tab undoes the agent's change |
| `get_view` | What you are looking at: visible region, zoom, the item you dived into, your selection |
| `show` | Glides your view to items or dives into one |
| `snapshot` | A PNG of what you see, of some items, or of a region |
| `list_comments` | Comments on the board: the conversation, whether it waits for an answer, what it is pinned on and the items around it |
| `reply_comment` | Answer in a comment thread |

`server/host.ts` is the part of a running Riff that shares boards, and `server/boardFile.ts` the saving and merging. `src/agent/boardTools.ts` holds the tools as plain functions over the board, with no browser needed, so a model built into Riff later can call the same ones. `node scripts/agent-studio.mjs` records an agent session for proof.

## Make Riff yours: the ~/.riff folder

Riff reads your own settings and extensions from `~/.riff` (or `RIFF_HOME`) while it runs. Change a file, by hand or by asking your agent, and every open board updates within a second, without a reload. Riff writes a `README.md` into the folder on first start that tells any agent how it works.

| File | What it does |
| --- | --- |
| `settings.json` | `theme` (light, dark), `colors` (background, dots, ink, panel, accent), `toolbar` (bottom, top, left, right), `defaults` for new items (color, stroke, fill, dash, textSize, shape, route), `shortcuts` (a key like `Mod+Shift+K` mapped to any command id, a right-click menu id such as `group`, or `tool:eraser`), and `disabled` extensions. Mistakes are named at the top of the board; the rest still applies |
| `extensions/*.ts`, `*.js` | `export default function (riff) { riff.addCommand({ id, label, keys, run }) }`. Commands show in the right-click menu, in search (Cmd+K) and in the shortcut sheet, and get their key. Inside `run`: `riff.items()`, `selection()`, `get(id)`, `update(id, patch)`, `apply(ops)` (the agents' operations), `select(ids)`, `zoomToFit()`, `notify(text)`, `connections(id)` (a promise of what an item connects to, on every board), `followConnections(id)` (opens that view). Everything a command changes is one undo step. Version 0 of this interface: small on purpose |
| `style.css` | Your own CSS on top of Riff's: hide, move, resize or restyle any part (every part has a class or `data-testid`). Extensions can add CSS too with `riff.addStyle(css)` |
| `addCommand({ button })` | Also puts the command on the toolbar: `true`, a short text or emoji, or an `<svg>` icon |
| `extensions/*` with `riff.addItemType` | A new kind of item: `{ type, label, size, data, editable, title, mount(el, item, ctx) }`. It gets an "Add …" command, shows in search and on the map, exports, and agents make one with `apply_ops` (`type: "custom", custom: "<name>", data`). Riff's own sticky note is defined through the same interface (`src/items/note.ts`, `src/render/items/note.ts`). Without its extension an item shows as a placeholder and keeps its data |

Your agent can do all of this for you:

- **Comment on Riff itself.** With the comment tool (C), click any button or bar of Riff instead of the board, and say what you want ("hide this", "put the toolbar on the left", "add a button that tidies my notes"). The agent answers by changing `~/.riff`, and Riff changes in place.
- **From any harness.** riff-mcp has `read_riff_folder`, `write_riff_file` (answers with what Riff made of the file: compile errors, settings problems, whether the extension loaded) and `riff_folder_history` (go back). Agents can only touch `settings.json`, `style.css` and `extensions/`; each write is recorded with the agent's note.
- **Changing the source** is the escape hatch: [AGENTS.md](AGENTS.md) is the code map for agents.

When something breaks:

- An extension that throws while loading, or later from a timer or promise, is switched off by itself and named at the top of the board. Fixing the file brings it back.
- `?safe` at the end of the address (or `RIFF_SAFE=1` when starting Riff) opens Riff with the folder's settings and extensions off.
- Every change to the folder is recorded in a git history inside it, whoever made it. Right-click the board, then **Settings history**, to go back to any version; going back is recorded too. `hosts/` and `comments/` are left out.

### Apps on a board

An app is a small web page saved inside one board: a kanban, a poll, a timeline. Ask your agent for one (in a comment, or from any harness with `apply_ops`: `{ op: "create", type: "app", title, html, state }`). It changes that board only, travels with the `.riff` file, and needs nothing in `~/.riff`.

- The app runs in a sandboxed frame: scripts only, no fetch, loading, form posts, peer connections or going to another address, no cookies or storage, no access to Riff's page.
- It talks to Riff through `riff.state`, `riff.setState(patch)` and `riff.onState(fn)`. Every `setState` is one undo step, syncs to other tabs, and is what agents read and change (`update` with `state` merges fields; with `html` replaces the page and keeps the state).
- **It can work with what is on your board.** `riff.things({ type: "note" }, fn)` gives an app your notes, live; `riff.update` changes one and `riff.add` makes one. So a tracker isn't a second copy of your notes: move a card in the tracker and the note says so, and a dashboard beside it counts it. Things on other boards can be read (not changed) with `boards: "all"`, after you press **Allow** on the app.
- **Fields** are the small facts they share: `status`, `owner`, `due`, anything. They show as labels on the item. Your agent sets them with `apply_ops`, apps with `riff.update`.
- **Arrows wire apps together.** Draw an arrow into an app and it gets what is at the other end (`riff.onInputs`): a note, a document, a nested board with everything on it, or what another app puts out (`riff.output`). Nobody has to write that code: ask your agent for apps that use their inputs, then wire them as you like. An app only works while it is on screen; what it last put out stays on the board.
- Search finds an app by the words in its state. Zoomed out, or past the limit of live frames, it shows as a card with its title. Double-click to use it: where it is when it's big enough to read, else Riff zooms in. Esc leaves.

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
- `src/core/arrows.ts`: arrow geometry (straight, curved, elbow) and heads. `attach.ts` decides how an end attaches at a point (whole item, edge spot, inside spot) and `elbow.ts` routes elbows around items. Bound ends are clipped to the shape's real, rotated outline; the board re-resolves arrows in the same transaction as the shape move, so undo restores both together.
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
node scripts/record-buddy.mjs proof       # the agent button and cursor, using the app (--real: your signed-in Claude Code)
node scripts/bench-buddy.mjs              # what the agent button and cursor cost per frame
```

Results for phase one are in [docs/phase-1-results.md](docs/phase-1-results.md); the whiteboard polish is in [docs/polish-results.md](docs/polish-results.md).
