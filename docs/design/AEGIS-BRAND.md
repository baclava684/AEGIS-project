# AEGIS identity and design system

## Symbol

A keystone under an A: two uprights, an apex and a base cut as a shield. Three solid shapes, no
gradient, legible at 16 px. The single source path is in `src/web/brand.js`; `npm run build:brand` derives all files from it
and `npm run check:brand` verifies that they match.

| Use | File (`assets/brand/`) |
|---|---|
| Primary logo, dark or light background | `aegis-primary-dark.svg`, `aegis-primary-light.svg` |
| Secondary logo with the full name | `aegis-secondary-*.svg` |
| Stacked version | `aegis-stacked-*.svg` |
| Symbol alone | `aegis-symbol-*.svg` |
| Single color | `*-mono-black.svg`, `*-mono-white.svg` |
| Application icon, loader | `aegis-app-icon.svg`, `aegis-loader.svg` |

Favicons and PNG icons are in `assets/icons/`. The name is converted to vector paths (IBM Plex Sans Condensed, OFL).
Clear space: the width of one upright. Avoid: shadow, gradient, rotation, recoloring.

## Tokens

Single source: `THEME_TOKENS` and `APP_CSS` in `src/web/styles.js`.

- **Backgrounds**: four levels (`bg-void`, `bg-base`, `bg-elev-1`, `bg-elev-2`), separated by rules, without decorative shadow.
- **Accent**: steel blue, reserved for actions and selection. Rise, fall and alert have their own colors.
- **Chart series**: `--cat-1` to `--cat-4`, in this fixed order, checked for color blindness and contrast.
- **Typography**: IBM Plex Sans (text), Condensed (headings), Mono (codes and aligned figures). Local files.
- **Radii** 2 to 4 px. **Animations** short, removed with `prefers-reduced-motion`.

The `/styleguide` page shows the real components.

## Nature of data

Each panel with figures states its nature: real, historical, simulated, estimated or missing, with a symbol and a word,
never color alone. An unknown value is displayed as "Missing data", never 0.

## Writing rules

Short sentences, action verbs, reason before detail. No performance promises.
