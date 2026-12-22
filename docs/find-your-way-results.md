# Finding your way: results

Search, a map, links between items and bookmarks, for boards that hold boards. December 2026.

## What it does

| | How | Where it is kept |
| --- | --- | --- |
| **Search** | Cmd+K, Ctrl+K, Cmd+F or `/`. Searches every board in the library, nearest first: what you are inside, the rest of this board, then your other boards (added later; Enter opens that board at the item, and Alt+← comes back). On each it searches every item's text on the root board and in every nested board at any depth, including the text inside documents and embed titles and addresses. Every word must match, in any order; quotes keep a phrase together. Each result shows the boards it sits inside (`Note · in Board › Launch plan › Research › Raw data`). Enter flies there. | Nothing new: reads the board. |
| **Going there** | The camera flies along a smooth zoom path (van Wijk and Nuij 2003): on a long trip it pulls back so you can see where you are going, then settles in. You arrive inside whatever the item belongs to (breadcrumb and Esc work as if you had dived), with the item selected and a ring around it. A board you go to, you land inside. | |
| **Back** | Alt+← (or the Back button that appears top centre) flies back to where you were before any search, link or bookmark jump. Up to 40 steps. | In memory for the tab. |
| **Bookmarks** | B bookmarks what's on screen, named after the board or item you're in, and lets you rename it. Option+1 to 9 (Alt elsewhere; plain 1 to 9 until the number keys went to the tools) jump to the first nine. The bookmark button top right lists them, with rename, update and delete. They show as small markers on the map. | In the board's Yjs document (`bookmarks` map), so they save in the `.riff` file, sync with a live server and survive reload. |
| **Links** | Right-click an item › Link to… and pick an item or a bookmark anywhere on the board. A blue badge on the item's corner names where it goes; click it to go there. Change link, Follow link, Remove link and Copy link to this item are in the same menu. Undo takes a link back. | `link` on the item: an item id or `bookmark:<id>`. |
| **Links to an item from outside** | Copy link to this item gives an address ending in `#item=<id>`; opening it opens the board right at that item. `#bookmark=<id>` does the same for a bookmark. | The address. |
| **Map** | Bottom right. The whole board, or once you've dived in, the board you're inside. A frame marks what's on screen. Click to fly there; drag the frame to pan. M shows or hides it (remembered). Hidden in full screen and on phones. | |

## Proof

- **Tests.** 104 of 104 browser tests pass (12 new in `tests/e2e/nav.spec.ts`), and 57 of 57 unit tests (15 new in `tests/nav.test.ts` and `tests/boardFile.test.ts`). The browser tests drive the real app with a real keyboard and mouse.
- **Recording.** `node scripts/record-nav.mjs out` records a 48-second walkthrough of everything above on the three-deep demo board.

## Measured

Headless Chromium, no GPU, 1400×860, 60 Hz. Bench boards with 10 live embeds.

| | 1,000 items | 5,000 items |
| --- | --- | --- |
| Pan and zoom with the map on | 59.8 fps, p95 frame 16.8 ms | 60.0 fps, p95 frame 16.7 ms |
| Same with the map off | 60.0 fps, p95 16.8 ms | 59.8 fps, p95 16.8 ms |
| Map: redraw while the camera moves | 0.1 ms | 0.1 ms |
| Map: redraw the items (only when the board changes; at most 10 times a second when it is slow) | 2.4 to 2.7 ms | 7.9 to 9.6 ms |
| Search, per keystroke (results drawn) | | 30 ms for the first keystroke, then 4 to 6 ms |
| Search, engine only (Node) | | 4.2 ms |

## Known gaps

- Agents can see links (`link` on items) and bookmarks (in the document), but there are no agent tools to search, bookmark or follow links yet.
- Search matches text, not shapes or ink with no words.
- A link copied with an item keeps pointing at the original target, not at the copy of it.
- Bookmarks are not undoable; links are.
- The map draws items as boxes. It does not draw ink strokes or text.
- Not tested in Safari or on a real touch device. On phones the map is hidden.
