# ADR-016 — Interactive chart: library vendored on the same origin

- **Date**: 2026-12-21
- **Status**: accepted
- **Scope**: `vendor/`, `src/web/vendorAssets.js`, company brief

## Context

The company brief displayed an SVG plot of 90 closes while the database holds up to 10 years
of OHLCV. An analysis terminal needs candlesticks, volume, zoom, scrolling and crosshair. The
project contracts forbid CDNs and require every dependency to be justified.

## Decision

- Adopt TradingView Lightweight Charts 5.4.0 (Apache-2.0, 200 KB, zero dependencies), copied into
  `vendor/` with licence, NOTICE and manifest (npm tarball integrity, SHA-256 of the file).
- Serve the file under `/vendor/lightweight-charts-<version>.js` (immutable cache) only if
  its SHA-256 matches the manifest; otherwise 503. The build re-checks the fingerprint, imposes a
  budget of 90 KB gzip and records the library in the CycloneDX SBOM.
- Loaded on demand on the company brief; the SVG remains the fallback.
- New route `GET /api/v1/companies/{ticker}/history?range=` (unknown values set to null).

## Consequences

- Discarded alternatives: ECharts (~1 MB), Plotly (~3.5 MB), visx (React).
- The library is not tracked by Dependabot: manual update (replace the file,
  recompute the SHA-256 in the manifest; tests 103 check consistency).
- The TradingView attribution link is a licence requirement and must not be hidden.
