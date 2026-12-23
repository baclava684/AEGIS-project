# AEGIS promo video

Source of `assets/promo.mp4` (44 s, 1920 × 1080, 60 fps) and its silent version for the README, `assets/promo.webp`, made with [Remotion](https://www.remotion.dev). This folder is a separate package: AEGIS does not need it, and it is not shipped with the application.

```bash
cd promo
npm ci
npm run render
```

Keep `promo.mp4` under 10 MB: it is the limit for a video dropped into a GitHub comment with a free account.

`npm run studio` opens the editor. `npm run render -- 12 30` renders still images at 12 s and 30 s in `out/`. `ffmpeg` must be installed. Set `CHROMIUM_PATH` to use an installed headless Chromium instead of downloading one.

## What is real

| Scene | Origin |
| --- | --- |
| Launch animation | `desktop/launch/`, captured frame by frame. The start-up steps are hidden. |
| Pages, forecast, simulated order | Screenshots of the running terminal in demo mode. The refusal and its reasons come from the risk engine. The green forecast area is drawn on top of the chart, on its P10 and P90 lines. |
| Rejected strategies | `docs/research/AEGIS-VALIDATION-2026-12.md` |
| Installation | Command of the README, retyped by animation. The output is shortened. |

To record the interface again, start the demo with an **empty** demo database, then run `npm run capture`. It needs Playwright with Chromium.

## Licenses

- **Music:** "Beauty Flow" by Kevin MacLeod (incompetech.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Track page](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1900008), checked on 2026-12-22. `public/music/beauty-flow-excerpt.m4a` is an excerpt (0:09 to 0:53) with fades and adjusted volume. Keep this credit wherever you publish the video.
- **Remotion:** its own license, free for individuals, non-profits and for-profit organizations of up to 3 employees. See `node_modules/remotion/LICENSE.md`.
- **Fonts:** IBM Plex (OFL 1.1), copied from `vendor/ibm-plex/` by `setup.mjs`.
- **Everything else in this folder:** MIT, like AEGIS.
