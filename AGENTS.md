# AGENTS.md: a map of Riff for coding agents

Riff is an infinite board app where a person and an agent work together. Read
`docs/glossary.md` first and use its words: **board** (never "canvas"), item,
nested board, dive, ink, agent, library.

## First, do you need the source at all?

Most requests to change Riff are not source changes. Riff reads the person's
`~/.riff` folder live (no reload, every change recorded in git there):

| Want | Change |
| --- | --- |
| Theme, colours, toolbar side, defaults for new items, shortcuts | `~/.riff/settings.json` |
| Hide, move, resize or restyle any part of Riff | `~/.riff/style.css` |
| A command, a key, a toolbar button, a new kind of item | `~/.riff/extensions/<name>.ts` (`riff.addCommand`, `addItemType`, `addStyle`) |
| A small app on one board (kanban, poll, timeline) | `apply_ops` create `type: "app"` with `html` and `state` |

With the Riff tools (riff-mcp) use `read_riff_folder`, `write_riff_file` and
`riff_folder_history`; `write_riff_file` answers with what Riff made of the
file (compile errors, settings problems, extension loaded or failed). The
folder's `README.md` documents the extension API. Change the source only when
the folder can't do it, or when the person asks for a change to Riff itself.

## Run, check, test

- `npm run dev`: Vite plus Riff's server (boards in `~/boards`, live sync, agent tools at `/riff/tool`). `npm start` runs the built server on :7717.
- `npm run typecheck`, `npm test` (vitest, `tests/*.test.ts`), `npx playwright test --trace off` (e2e, `tests/e2e/*.spec.ts`).
- Playwright reuses a server already on :4173 and then skips the build: kill stale `vite preview` first.
- Tests that need their own `~/.riff` use `tests/e2e/riffHome.ts` (`startDev`, `dev.tool`, `dev.write`). Comment tests use stand-in agents in `tests/fixtures/` (`stand-in-agent.mjs`, `stand-in-molder.mjs`).
- Proof recordings live in `scripts/record-*.mjs`. The person wants evidence (video, screenshots, numbers), not claims.

## Code map

**Board data** (`src/core/`)
- `board.ts`: the `Board` class over a Yjs doc; the `Item` union (shape, note, text, arrow, ink, doc, embed, board, image, pdf, media, file, link, custom, app). Local edits use `LOCAL_ORIGIN` and are undoable; agent edits use `AGENT_ORIGIN` (also undoable in the page).
- `itemTypes.ts`: the item-type registry (`defineItemType`, `itemTypeOf`, `canDive`, `canEdit`, `typeKey`). `src/items/note.ts` and `src/items/app.ts` are built-in types defined through it; extensions add theirs as `{ type: 'custom', custom, data }`.
- `nested.ts`: a nested board keeps the size it has on its parent and never grows. From outside it is a window (its items are clipped to its frame, or hidden past it); inside, everything on it shows, and zooming out never leaves it (`App.watchZoomForDive`; Esc and the breadcrumb do). `Renderer.hidden`, `showsAt` and `viewBox` answer what shows from where you are; image export and the map clip the same way.
- `richText.ts`: formatting (bold, italic, underline, strike, code, highlight, plus a size S/L/XL relative to the item's own and a colour per run) for the text on shapes, notes, text items and arrows. Items keep plain `text` and add `runs`, which only count while their characters equal `text`. Agents write and read it as inline markdown (`markdown` on those items; sizes and colours as `<span size="XL" color="red">`). The editor is `src/render/items/richEdit.ts`.
- `camera.ts` (zoom 0.01..200, `unitFor(z)` sizes new items), `state.ts` (signals: tool, selection, editing, focus = dived-into item, page, fullscreen), `geom.ts`, `spatial.ts`, `snap.ts`, `arrows.ts`, `attach.ts` (what an arrow end attaches to at a point), `elbow.ts` (routes elbows around items), `shapes.ts`, `transform.ts`, `assets.ts` (file bytes by sha256 in the Yjs map `assets`).

- `things.ts`: shared things, a document, note or app on several boards. The item keeps its place and has `thing`, the id of a small Yjs document with what it says (`SHARED_KEYS`, and `content` for documents). `Board.get`, `update` and `docContent` go through it, so nothing else needs to know; change a document's text with `board.editContent`, and listen with `board.onContent` when words matter. `board.encodeAlone()` is the board with everything written in, for files and previews. `history.ts` is undo across the board and its shared things. On disk: `.things/` in the boards folder (`server/things.ts`); in a tab: `src/sync/things.ts`, over the board's own connection (`src/sync/frames.ts`). `RiffHost.place` puts them on boards; the badge and its list are `src/nav/shared.ts`.

**Apps** (`src/apps/`): what apps on the board can do beyond their own state. `things.ts` is pure (queries, rows, what arrows bring in; also run by the server at `/riff/library/things` for other boards), `host.ts` answers the app's `riff` object (`render/items/app.ts`), sends lists again when they change, and asks before an app reads other boards. An app's frame sits inside a frame that only Riff writes, whose policy stops the app going to another address. `core/fields.ts` is fields on items; `nav/fieldChips.ts` shows them.

**Drawing** (`src/render/`)
- `renderer.ts`: plain DOM, one view per item, culling, title cards below a screen width, live-embed budget, dive and page mode. Measured rule: no `will-change` on the world container.
- `itemViews.ts` (view registry), `items/*.ts` (one view per type), `overlay.ts` (selection, handles), `liveInk.ts` (pen fast path), `pdf.ts` (lazy PDF.js).

**Input** (`src/tools/`): `input.ts` turns pointer, wheel and touch into camera moves and tool events; `tools.ts` holds the tools, each a small state machine (`types.ts`).

**App shell**: `src/app.ts` wires everything (`App`), `src/main.ts` boots it or the library. UI chrome in `src/ui/` (toolbar, menu and shortcut sheet, board chip, doc bar, page bar, expand pill, library screen). Styles in `src/styles.css`.

**Finding your way** (`src/nav/`): search (`search.ts` one board, `everywhere.ts` nearest-first and across the library, `finder.ts` the Cmd+K panel; other boards are searched by the server at `/riff/library/search`, or from the browser's copies in `library/store.ts`), bookmarks, item links, minimap, camera flights. Linked notes: `linkMenu.ts` is the list `[[` opens (documents through `src/doc/thingLink.ts`, board text through `render/items/richEdit.ts`), `linkHover.ts` follows and previews links in text, `linkedFrom.ts` shows what links to a thing. A link is `riff://<board>/<id>` everywhere: a link mark in documents, `link` on a run in board text, `link` on an item. `Graph.resolve` finds where one leads now; a renamed board remembers its old names (`core/names.ts`), so links hold.

**Connections** (`src/graph/`): `graph.ts` reads things and the connections between them out of the boards (pure, derived, never saved; runs on the server at `/riff/library/graph` and the `follow_connections` tool, or in the browser through `Library.around`). `travel.ts` is the view (X): the thing in the middle, its connections in a ring, rings around those. `dive.ts` is its zoom math: another thing becomes the middle without moving a pixel. `pictures.ts` draws the small board pictures. Read only.

**Documents** (`src/doc/`): TipTap on Yjs, loaded lazily (`shared.ts` is the light half). Markdown both ways for agents in `src/agent/docText.ts` and `docRead.ts`.

**Paste and drop** (`src/ingest/`): `classify.ts` is pure and decides what things become.

**Comments** (`src/comments/`): threads in the Yjs map `comments`; pinned on items, areas, spots, or Riff's own interface (`anchor: 'ui'`). `prompt.ts` builds what the agent is told (layered context, never the whole board).

**Molding** (`src/mold/`): `mold.ts` applies `~/.riff` live (settings, style.css, extensions, toolbar buttons, history panel, safe mode `?safe`); `settings.ts` parses and checks settings.

**Companion** (`src/buddy/`): the glowing cursor the agent drives. `commandList.ts` lists everything it can do in the app (`use_app`, including `run_command` for extensions' commands); `commands.ts` runs them through the cursor.

**Agents** (`src/agent/boardTools.ts`): pure board tools (`readBoard`, `findItems`, `applyOps`, `summarize`) shared by the server, extensions (`riff.apply`) and tests. `server/opsHelp.ts` is the `apply_ops` help text.
- The whole library (`src/agent/libraryTools.ts`, `copyItems.ts`): `search_boards` runs the board search over every board with several phrasings, `list_boards` `outline`, `read_board`/`find_items` on any board (boards nobody has open are read from their files, never opened or written), `copy_items` copies items (with document text, file bytes, arrows, groups) onto the person's board. Read only across boards: `RiffHost.canChange` lets an agent change only a board open in a browser (or one whose comment it is answering, or any board when no browser is open at all). Answers link items as `riff://<board>/<item id>`; `src/comments/format.ts` turns them into links and `App.followAgentLinks` flies there or opens that board at the item.

**Server** (`server/`)
- `host.ts`: `RiffHost`, the HTTP and WebSocket side: `/riff/tool` (local programs only), `/riff/sync`, library, unfurl, agents, `/riff/home`.
- `tools.ts`: **the one list of everything Riff can do for an agent** (`RIFF_TOOLS`: name, description, input schema; `RIFF_GUIDE`: how to use them). Served at `/riff/tools`, run by `RiffHost` at `/riff/tool`. Every surface is a thin adapter over it, through `connect.ts` (`callRiff`: find or start Riff, call a tool):
  - `riff-mcp.ts`: the stdio MCP server; it forwards to the running Riff, or starts its own.
  - `copilot.ts`: the canvas in the GitHub Copilot app (no MCP). `copilot-install.ts` (`npm run copilot`) writes the small loader into `~/.copilot/extensions/riff`. With no Riff running it starts one in the background on :7737 (`riff.ts --background`), which leaves when nothing has used it for 10 minutes. stdout there belongs to the Copilot runtime: never `console.log`.
  - `riff-tool.ts`: the `riff` shell command.
- `sessions.ts`: a chat that has Riff open beside it. Comments and the companion's chat on that panel are answered by that same chat (`session:` agent ids) instead of a new background agent. A panel is known by its `via` (`src/sync/via.ts`, in the URL): tool calls from a chat land on the board and view its own panel shows.
- `riffHome.ts`: watches `~/.riff`, compiles TypeScript with esbuild, streams changes over SSE, keeps the git history, and the agent file API.
- `comments.ts` + `agents.ts`: answer comments by running Claude Code, Copilot, pi or any command in the background. The agent and a model per agent are picked in Riff and kept in `~/.riff/agent.json`; `/riff/agents/models` asks the agent's own command line for its models (`copilot help config`, `pi --list-models`; Claude Code gets its aliases).
- Agents that can't use MCP (Copilot where an organization's policy turns it off) also get the tools as the `riff` shell command: `runAgent` writes a launcher per run, puts it on PATH and allows it (`shell(riff:*)`). riff-mcp started with `--run` tells Riff it started (`tools_ready`); an MCP-only agent that answers without starting it gets a note saying it had no board tools.
- `library.ts`, `boardFile.ts`: `.riff` files on disk.

## House rules

- Words: follow `docs/glossary.md`. Code word "frame" only means an item's box.
- Anything an agent can do on a board goes through `applyOps`, so people, extensions and agents share one path (the one exception is `copy_items`, which has to carry document text and file bytes `applyOps` can't express). New item fields need: the type in `board.ts`, `boardTools.ts` create/update/summarize, `opsHelp.ts`, and the `find_items` enum in `server/tools.ts`.
- A new thing Riff can do gets a tool in `server/tools.ts` (or a command in `src/buddy/commandList.ts`, which `use_app` runs). Never add a capability to one adapter only.
- Every user-visible change is one undo step (`board.stopCapturing()` around it).
- Board-carried code (apps) is always sandboxed: no same-origin, CSP `default-src 'none'`. Local extensions in `~/.riff` are trusted code.
- Known flaky e2e: library "make boards, switch between them" times out under full-suite load.
