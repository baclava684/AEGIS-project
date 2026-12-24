# Test results

## Baseline, `eebdd56`

| Check | Result |
|---|---|
| Syntax, client, brand, secrets, contracts, bias | Pass |
| ESLint and complexity | Pass, 7.7 s |
| Types | Pass |
| `npm audit` | 0 vulnerability |
| Unit and integration | 1075 tests: 1074 pass, 1 skipped, 0 fail, 94 s |
| Coverage | Lines 96.92 %, branches 87.01 %, functions 95.66 % |

| Browser | 23 of 23, 122 s |
| Start-up | First 2.2 s, restart 0.35 s (demo data) |

Durations were measured with other checks running on the same 4 cores: they are indicative.

## `736a7c2`, Node 22.16.0

1103 tests: 1102 pass, 1 skipped, 0 fail, 127 s with the static checks, the build and the smoke test.
All CI jobs green on the merged commit's tree, `image` included.

## 2026-12-24, `main` at `954bcbd` (PR 104, 105 and 106 together)

Node 22.16: 1144 tests, 1143 pass, 1 skipped, 0 fail; static checks, build and smoke pass; 24 browser checks of 24.

## 2026-12-24, ahead of time (PR 107)

1145 tests of 1146 pass, 1 skipped, 14, 45, 120 and 432 days ahead. 24 browser checks of 24, 4, 45 and 120 days ahead. Static checks and smoke, 4 days ahead.
