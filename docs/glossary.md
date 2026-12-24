# Riff glossary

The words we use for Riff, in the app, in the code, in docs and when talking to an agent. Agreed with Erik on 19 December 2026.

**One rule first:** *board* is the only noun for the space you work in. "Canvas" is not a product word. It only survives as a description of the kind of app Riff is ("Riff is an infinite canvas app"), and as the name of the HTML `<canvas>` element, which Riff uses for live ink and the perf graph.

## Product words

| Word | Meaning |
| --- | --- |
| **Riff** | The app. Also a running copy of it: the dev server at `localhost:5173`, or `npm start` at `127.0.0.1:7717`. Agents connect to a running Riff. |
| **Library** | All your root boards, and the screen that shows them: the board button at the top left, Cmd+O, or `/?library`. In a Riff that shares its boards it is the folder `~/boards` (or `RIFF_BOARDS`), which `list_boards` also lists; in a plain browser copy it is the boards kept in the browser. |
| **Board** | An infinite surface you pan, zoom and draw on, with everything on it. Boards have names, and a board can hold other boards. |
| **Root board** | A board that is not inside another board. It is the unit you open, save and share: `/?board=plan` is the file `~/boards/plan.riff`. "Top level" means directly on the root board. |
| **Nested board** | A board placed as an item on another board. From far away it is a title card; dive in and it is a full board of its own. It keeps the size you give it on the board around it: from outside you see what is within its frame, inside you see everything on it, however far it goes. Boards nest to any depth. |
| **Item** | Anything placed on a board: shape, arrow, line, text, note, document, embed, ink, or a nested board. |
| **Shape** | A box-like drawing with an optional label: rectangle, ellipse, diamond, triangle, hexagon, parallelogram, cylinder, pill. |
| **Arrow, line** | A connector. Its ends can attach to items and follow them. Straight, curved or elbow. |
| **Text** | Free-standing text. |
| **Note** | A sticky note. |
| **Document** (doc) | Rich text: headings, lists, paragraphs. |
| **Embed** | A live website, YouTube video or Figma design. |
| **Picture** | An image pasted, dropped or picked from a file: a screenshot, a photo, a GIF. |
| **PDF** | A PDF on the board, every page stacked top to bottom. Zoom into a page to read or mark it up. |
| **Video**, **audio** | A video or audio file that plays on the board. Dive in to use its controls. |
| **File** | Any other file: a card with its name and size that downloads it. |
| **Link card** | A web page shown as its title, summary and picture. It can switch to the live page (an embed) and back. |
| **Ink** | Freehand marks from the draw tool. **Highlighter** ink is wide and see-through. |
| **Dive** | Go into an item to work inside it: double-click a document, embed, note or nested board, or zoom in until it fills the screen. Esc or the breadcrumb leaves; so does zooming out of a document, embed or note, but not out of a nested board, which you can zoom as far as you like. |
| **Belongs to** | What you make while dived in belongs to the item you dived into and moves, copies and deletes with it. Erik's rule was stated for ink; Riff applies it to every new item. |
| **Full screen** | The expand button: the item you dived into takes the whole window, with nothing else of the board showing. |
| **Title card** | How a document, embed, note or nested board draws when it is too small on screen to read: just its colour and title. |
| **Breadcrumb** | The path back out from where you have dived, top left, shown while you are inside an item. |
| **Search** | Cmd+K (or /): finds items by their text on every board in the library, documents included, nearest first (what you are inside, then the rest of this board, then your other boards), and takes you there. |
| **Bookmark** | A named place on a board: what was on screen and the item you were dived into. Saved in the board. B makes one; Option+1 to 9 (Alt elsewhere) jump back. |
| **Link** | Words in a document, note, shape or text that lead to a thing on any board: type `[[` and its name. A whole item can link too ("Link to…"), also to a bookmark on its board; a badge on its corner names where it goes. Click a link to go there. |
| **Linked from** | What links to a thing, from any board, each with the words around the link. A badge on the thing's corner counts them and opens the list; beside a document open as a page the list is simply there, with things that only say its name below it. |
| **Thing** | Anything that can be connected: a note, document, labelled shape, file, nested board or root board. An item is a thing as it sits on one board. Ink, arrows and shapes without text are drawings, not things. (Proposed word.) |
| **Shared thing** | One document, note or app that is on several boards. What it says is the same everywhere; its place, its size, and the arrows and ink around it belong to each board. "Also put on…" does it; a small number on its corner says how many places it is in. **Make separate** ends it for one of them. (Proposed word.) |
| **App** | A small web page saved on a board, usually made by your agent: a tracker, a poll, a dashboard. It can show and change the things on your board. |
| **Field** | A small fact about an item: status, owner, due. It shows as a label on the item, and it is how apps and agents tell things apart. (Proposed word.) |
| **Wire** | An arrow into an app. It brings the app what is at the other end: a note, a document, a nested board, or what another app puts out. (Proposed word.) |
| **Connection** | What joins two things, on the same board or not: an arrow, a link, a mention of the other's address or name, the same web page or file, or one sitting on the other. Riff reads connections from your boards; nothing extra is saved. (Proposed word.) |
| **Follow connections** | X, or the button beside a selected item: the thing sits in the middle with everything it connects to around it. Zoom into any of those and it becomes the middle, for as long as you like. Zoom out to go back; Enter opens the thing on its board. |
| **Map** | The small map of the board you are in, bottom right. Click it to go somewhere, drag its frame to pan. M shows or hides it. |
| **Back** | Alt+← returns to where you were before a search, link or bookmark took you somewhere. |
| **Agent** | The AI you work with on a board, from Claude, Copilot or any other MCP client. It connects to a running Riff through `riff-mcp`; Riff never calls a model itself. |
| **Live** | The pill in the top right that shows the tab is connected, and flashes when an agent changes something. |

## Words in the code

These are code names, not product words. Keep them out of the UI and of what agents read.

| Code | Product word | Note |
| --- | --- | --- |
| `Board` (`src/core/board.ts`) | root board | One Yjs document holds a root board and every board nested in it. |
| `type: 'image'`, `'pdf'`, `'media'`, `'file'`, `'link'` | picture, PDF, video or audio, file, link card | |
| asset | (none) | The bytes of a pasted or dropped file, kept inside the board under a hash of its content. Not a product word. |
| `type: 'board'` | nested board | Called `'frame'` before December 2026. Old files and agents that send `'frame'` still work: Riff reads it as `'board'`. |
| `state.focus` | the item you dived into | |
| `state.fullscreen` | full screen | |
| `parentId` | belongs to | |
| `s` | content scale | Lets an item made while zoomed in 40x read normally there. |
| frame, `Frame` | an item's box | Position, size and rotation (`x, y, w, h, rot`). Not a product word. |
| world | board coordinates | Units on the root board, independent of zoom. |
