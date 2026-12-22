# Data and integrations

Date: December 15, 2026 · specification §5.1 (item 7) and §5.6.

## Before / after

**Before**: the state of the sources was visible in `/status` (global health) and the providers in `/admin`; no
view showed, per dataset, how many rows are actually usable and where they come from.

**After**: `/donnees` page (Admin group) and `GET /api/v1/data/quality` (public read of counts, like the overview):

- per dataset (prices, dividends, results, news, insiders, political disclosures): total rows,
  eligible, excluded broken down (demo, "unverified:", empty/other), most recent eligible date,
  main sources with their status;
- state of the ingestion sources (local/live mode, last success, consecutive failures);
- provider registry and key vault for administrators (same component as `/admin`).

No personal data is exposed (counts and source names only). "Eligible" means "without an exclusion
marker", not "certified".

## Verification

- `node --test tests/66-data-quality.test.js` (exact breakdown, date of eligible rows only, API, page served)
  and SPA rendering (suite 12).
- Cross-site browser check `tests/browser/site-pages.cjs`: 24 routes × visitor/admin × 1440/390 px ×
  light/dark = 192 combinations, 0 JS errors, 0 overflow, 0 axe violations, correct `aria-current` —
  `docs/verification/site-pages-browser.json`.

## Limitations

- No per-provider quota consumption tracking and no data import/export from this page.
