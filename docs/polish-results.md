# Whiteboard polish: results (19 December 2026)

Everything on the polish list, each with a browser test that drives the real app with real input.

| Feature | Test (tests/e2e/polish.spec.ts) |
| --- | --- |
| Thickness S/M/L/XL, dashed, dotted | stroke size and dashes apply…; dotted arrows and lines |
| Rounded, triangle, hexagon, parallelogram, cylinder; clicks hit the real outline | the shape picker draws every kind… |
| Arrowheads for each end (none, arrow, triangle, dot, diamond, bar) | arrowheads can be chosen for each end |
| Elbow arrows | an elbow arrow between two shapes uses only straight-across and straight-down segments |
| Curved arrows with a bend handle | dragging the middle handle bends an arrow into a curve |
| Text sizes and alignment; wrapping labels; wrapping text | text size and alignment…; long labels wrap…; dragging a text box side… |
| Snapping with guides; Cmd/Ctrl turns it off; grid; Shift axis lock; nudge | 5 tests under "snapping and grid" |
| Rotate (Shift = 15°), rotation-aware hit testing and arrows | the rotate handle turns a shape… |
| Resize with Shift / Alt; several items at once, ink included | 2 tests under "rotate and resize" |
| Align, distribute, group, lock, front / back | 4 tests under "arrange" |
| Highlighter | Shift+D highlights… |
| Zoom to selection; hover outline | 2 tests under "view" |
| Right-click menu; shortcuts sheet | 2 tests under "menus" |
| Export PNG and SVG | export as PNG downloads a real image…; SVG export of the selection… |
| Touch: two-finger tap undo, momentum pan, long-press menu | 3 tests under "touch feel" |

Totals: 72 browser tests (31 new), 288 of 288 passing over 4 repeats; 28 unit tests (13 new, in tests/polish.test.ts).

## Speed after the polish

Same machine and method as phase one (4 cores, software rendering, 60 Hz). Raw numbers in
[bench/2026-12-19-polish-headless-swiftshader.json](bench/2026-12-19-polish-headless-swiftshader.json).

| Items | Embeds | Open | Pan | Zoom | Ink p50 / p95 |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 10 | 187 to 219 ms (was 174) | 60 fps, 0 long | 59.4 to 60 fps, 0 to 3 long | 3.2 to 4.0 / 11 to 15.6 ms (was 3.8 / 5.8) |
| 5,000 | 10 | 329 ms (was 305) | 60 fps, 0 long | 53 fps (was 54) | 3.5 / 9.7 ms |

Pan and zoom are unchanged. Board open is 15 to 45 ms slower (the bigger toolbar and the
selection overlay). Ink p95 moved from 6 ms to 11 to 16 ms over three runs: still inside one
60 Hz frame, but worth a look; p50 is unchanged.
