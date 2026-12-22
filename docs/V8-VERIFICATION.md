# V8 verification — December 14, 2026

## Mandatory verification

`npm run verify:all`: JS syntax, ESLint, contracts, full suite, build and HTTP
smoke test. The final count and result are recorded in `TESTS.md` and
`docs/V8-DELIVERY.md` after the last run, without treating this as a
financial or legal certification.

Tests added: `38-insider`, `39-political`, `40-movers`, `41-crossref`,
`42-intelligence-api`. Existing migration, permissions, MCP, scheduler,
SPA and smoke tests adapted without reducing the business safeguards.

## Browser check actually run

Playwright Core + headless Chromium distributed in the npm package
`@sparticuz/chromium` and axe-core, installed in a temporary directory,
**no new runtime dependency**. Reproducible script:
`scripts/check-browser.js` (`npm run check:browser`).

Paths: `/insider`, `/politique`, `/movers`, `/cross-ref/AIR.PA`, `/recherche`,
widths 1440 and 390 px, dark and light themes: 20 combinations. Reduced motion
enabled. Check of the hidden splash screen, absence of JS errors, absence of global
overflow and axe audit of WCAG 2 A/AA, 2.1 AA and 2.2 AA rules.

Additional Enter/Escape test on Signals, navigation from the menu, political
search form, cross-reference search and administrator login to the laboratory.
The redacted JSON results are kept in `docs/verification/v8-browser.json`.

Defects found and fixed: splash screen blocking all clicks after render, buttons without
explicit colors for reliable contrast, horizontal table containers not
accessible by keyboard. Mobile capture of the political page inspected after the fix.

### Reproduce (isolated instance, never production)

Install the optional tools outside the repository:

```
npm install --prefix /tmp/aegis-browser --no-save --no-package-lock playwright-core@1.66.0 @sparticuz/chromium@158.0.1 axe-core@4.14.1
```

On a minimal Linux, the native libraries included in the Chromium package
may require extraction with its `inflate` export and adding
`/tmp/al2023/lib` to `LD_LIBRARY_PATH`. No external browser download
was needed here. The versions actually run are in the report.
Set `BROWSER_TOOLS_PATH`, `BROWSER_BASE_URL` to an isolated test server and,
optionally, `BROWSER_ADMIN_KEY` to a key for that server only.
`BROWSER_OUTPUT_DIR` selects the directory for captures and results.
Do not write a real key into the repository or the reports.

## What these tests do not prove

No human screen reader, no exhaustive WCAG audit, no iOS/Safari/Firefox testing,
no external pentest, no financial validation of the documents. The audits of the new
pages were mainly on honest empty states; no real person
or named financial data was injected for the captures.
No live SEC network access or full HATVP collection in the environment.
Page rendering attests neither the validity nor the availability of external sources.


## API documentation validation

Swagger Parser, installed temporarily outside the repository, validated OpenAPI 3.1 and
50 paths. The initial errors from unquoted YAML flow descriptions were
fixed, including for two historical search responses. This check
is not included in `verify:all` in the absence of this optional dependency.
