# Phase one results: canvas core spike

Date: 2026-12-19. Raw numbers: [bench/2026-12-19-headless-swiftshader.json](bench/2026-12-19-headless-swiftshader.json).

## Where this was measured

Headless Chromium in a cloud container: 4 CPU cores, **no GPU** (software rendering through SwiftShader),
display locked at 60 Hz. This is a worst case for drawing work, and it cannot show 120 Hz.
The same benchmark should be run on a real laptop (`npm run bench`) to confirm the 120 Hz budget.

All input is real browser input sent through the Chrome DevTools protocol (wheel, ctrl+wheel for pinch, mouse
and pen events), handled by the same code paths a person's input takes.

## Against the budgets

| Budget | Target | Result here | Verdict |
| --- | --- | --- | --- |
| Pen down to ink | Within one frame | Every sample drawn in the frame it arrived in. Input to draw call p95 5.5 to 9.8 ms | Met at 60 Hz. 120 Hz (8 ms) needs a real-display check |
| Pan and zoom | 60 to 120 fps, 1,000+ items, ~10 live embeds | 1,000 items + 10 live embeds: 60 fps pan and zoom, 0 long frames | Met at 60 Hz |
| Open a local board | Under 1 s | 1,000 items: 175 ms. 5,000 items: 305 ms | Met |
| Click to visible response | Within one frame | Median 5 to 10 ms, p95 under 17 ms | Met |

## All runs

Pan and zoom are 5 seconds each of continuous input. Zoom sweeps from about 65% down to 15% and back, so at the
far end every item on the board is on screen. "Long" frames took more than 1.5x the display interval.

| Items | Live embeds | Open | Pan | Zoom | Ink p50 / p95 | Click median / p95 |
| --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 0 | 123 ms | 60 fps, 0/301 long | 60 fps, 0/300 long | 8.9 / 9.6 ms | 8.4 / 16.3 ms |
| 5,000 | 0 | 265 ms | 60 fps, 0/300 long | 53 fps, 33/269 long | 9.0 / 9.8 ms | 10.4 / 16.3 ms |
| 1,000 | 10 | 174 ms | 60 fps, 0/301 long | 60 fps, 0/302 long | 3.8 / 5.8 ms | 7.9 / 13.6 ms |
| 5,000 | 10 | 305 ms | 60 fps, 0/299 long | 54 fps, 29/275 long | 4.2 / 5.5 ms | 4.9 / 5.5 ms |

Baseline, empty board pan: 60 fps.

The embeds in this benchmark are a local page that repaints its whole surface every frame, like a playing video,
so 10 of them is heavier than 10 paused YouTube videos.

## What the measurements changed

- **No `will-change` on the world layer.** The first version promoted the world container to its own layer, which
  is the usual advice. Zooming out then kept rasterising at the old scale over a much larger area: 41 to 47 fps with
  1,000 items. Without promotion, Chrome re-rasterises at the current scale: 60 fps, 0 long frames, and text stays sharp
  at every zoom with no re-sharpen step. The strategy is switchable with `?promote=none|always|settle` so it can be
  re-checked on real GPUs.
- **Mount budget per frame.** Zooming out can reveal thousands of items at once. New items are mounted nearest the
  centre first, at most about 5 ms per frame, and off-screen items are hidden rather than removed.

## Known gaps

- **5,000 items while zoomed all the way out** drops to about 54 fps (about 30 of 270 frames long). Next step: draw far-zoom
  ink into one canvas instead of thousands of SVG elements.
- **YouTube** could not load in the test container (its network blocks YouTube). The YouTube link handling is tested up to
  the player URL; playback with ink on top is shown with a local page that repaints every frame.
- **Escape inside an embedded website** goes to that website. Clicking the canvas gives control back. The desktop app
  (phase three) can catch the key before the website does.
- Boards save to the browser's local storage and to `.riff` files. Board folders on disk come with the desktop app in phase three.

## Decisions taken in this spike

- Plain DOM views with signals, no React, for items. The architecture doc left React vs a custom renderer open
  until measurements: the custom renderer meets the budgets, so it stays. React remains fine for app chrome later.
- Live embeds are capped at 12; embeds narrower than 220 px on screen show a placeholder.
