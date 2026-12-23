# AEGIS identity and design system

## Symbol

Three verticals form a shield. The center one is a **bullish candlestick**: the market, held between two flanks that protect it.
Four rectangles and two cuts, no gradient, legible at 16 px. The single source path is in `src/web/brand.js`;
`npm run build:brand` derives all files from it, including those of the desktop application (`-- --png` for PNG and ICO).

| Use | File (`assets/brand/`) |
|---|---|
| Primary logo, dark or light background | `aegis-primary-dark.svg`, `aegis-primary-light.svg` |
| Secondary logo with the full name | `aegis-secondary-*.svg` |
| Stacked version | `aegis-stacked-*.svg` |
| Symbol alone | `aegis-symbol-*.svg` |
| Single color | `*-mono-black.svg`, `*-mono-white.svg` |
| Application icon, loader | `aegis-app-icon.svg`, `aegis-loader.svg` |

Favicons and PNG icons are in `assets/icons/`. The name is converted to vector paths (IBM Plex Sans, weight 500,
letter spacing 0.2 em, OFL). Windows icon, installer, taskbar and notification area: `desktop/build/`.
Up to 96 px, icons are drawn on the pixel grid (`pixelIcon`), one image per screen scale. The taskbar shrinks the large one by a quarter:
its edges are placed to stay sharp after that.
Clear space: the width of one flank. Avoid: shadow, gradient, rotation, recoloring.

## Tokens

Single source: `THEME_TOKENS` and `APP_CSS` in `src/web/styles.js`.

- **Backgrounds**: five levels from near-black to graphite (`bg-void` to `bg-elev-3`), separated by rules, without decorative shadow.
- **Neutral accent** (platinum) for actions and selection. **Green and red keep a single meaning**: positive and negative.
  The brand green is used elsewhere only to mark the active page.
- **Chart series**: blue, ochre, violet, turquoise, in this fixed order. No green or red: a series is not a gain.
  Checked for color blindness; legend and table of values always present.
- **Typography**: IBM Plex Sans everywhere, tabular figures; Mono for codes only. Page titles at 22 px.
- **Radii** 2 to 3 px. **Animations** from 110 to 240 ms, removed with `prefers-reduced-motion`.

The `/styleguide` page shows the real components.

## Nature of data

Each panel with figures states its nature: real, historical, simulated, estimated or missing, with a symbol and a word,
never color alone. An unknown value is displayed as “Missing data”, never 0.

## Writing rules

Short sentences, action verbs, reason before detail. No performance promises.

## Navigation

Seven categories, only one open at a time, remembered. The single source is `src/web/navigation.js`. Keyboard: arrows, Home,
End, and Ctrl+K to go to a page or a title. Below 980 px, the bar becomes a panel.

## Layout

- Content aligned left, against the sidebar, up to 2,200 px. Beyond that, “Full width” in Settings.
- `c-desk`: the command center is a single grid (4 columns from 1,700 px, then 3, 2 and 1), panels of equal height.
- `c-strip`: the row splits into 6, 3 or 2 so that a cell is never left alone. `c-bars`: labels, bars and values aligned.
- `c-filters`: filters on one line, compact fields. `c-doc`: readable document with a fixed table of contents (weekly report).
- `authGate`: a restricted page says what is required and offers to sign in; it is not an error.
- `emptyRow`: an empty table explains why. Tasks and sources have a clear name, the technical code remains on hover.

## What the interface avoids

| Generated-interface tic | AEGIS rule |
|---|---|
| One card per figure | A ruled strip of measures; cards are reserved for self-contained content |
| Gradients, halos, frosted glass | Flat fills and rules |
| Oversized titles, pointless empty space | 22 px for the title, the space goes to the data |
| Decorative icons | Seven icons, one per category, on the same grid |
| Fake green-on-black terminal | Off-white text, green reserved for meaning |
| Movement without reason | An animation explains a state change, or does not exist |

The desktop application and the launch animation are described in `docs/DESKTOP.md`.
