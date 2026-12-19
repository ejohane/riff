# Riff brand

The Riff logo is **"Talk on the board"**: a chat bubble that is also a board, with a coral
ink scribble on it. It says what Riff is: a conversation with your agent that happens on a
shared board, where you both draw. Erik picked it on 2026-12-19 from ten options.

## Files

Everything is in [`public/brand`](../public/brand), so the app serves it at `/brand/...`.

| File | Use it for |
| --- | --- |
| `riff-icon.svg` | The app icon, 34 px and larger. Blue tile, paper bubble, dot grid, coral scribble. |
| `riff-icon-small.svg` | The app icon at 16 to 32 px (browser tab, the board button). No dot grid, bolder scribble. Also `public/favicon.svg`. |
| `riff-icon-square.svg` | Full-bleed square for places that cut their own corners (Mac and iOS app icons, the web manifest's maskable icon). |
| `riff-mark-on-light.svg`, `riff-mark-on-dark.svg` | The bubble alone, without the tile, on a light or dark background. |
| `riff-logo-light.svg`, `riff-logo-dark.svg` | The bubble with the "riff" wordmark. The wordmark is outlined, so no font is needed. |
| `riff-wordmark.svg` | The wordmark alone. |
| `riff-icon-{16,32,48,192,512,1024}.png`, `riff-logo-{light,dark}.png` | PNG exports of the above. `public/apple-touch-icon.png` is the 180 px iOS icon. |

## Colours

| Name | Hex | Role |
| --- | --- | --- |
| Riff blue | `#2F6BFF` | The icon tile. Stands for you. |
| Coral | `#FF6A3D` | The scribble. Stands for the agent. |
| Ink | `#15161B` | Wordmark and bubble on light backgrounds. |
| Paper | `#F6F4EF` | Bubble on the tile and on dark backgrounds. |

## Type

The wordmark is lowercase "riff" in Space Grotesk Bold (SIL Open Font License), outlined
into paths. Don't retype it in another font.

## Rules

- Below 34 px use the small icon, because the dot grid turns to noise.
- Keep the scribble coral on every background.
- Leave clear space around the logo of at least the height of the bubble's tail.
