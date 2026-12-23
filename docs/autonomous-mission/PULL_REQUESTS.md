# Pull requests

| PR | Subject | State |
|---|---|---|
| [83](https://github.com/baclava684/AEGIS-project/pull/83) | Correlation limit: unmeasured holdings and pending purchases | Open, for the owner (risk rule), CI green |
| [84](https://github.com/baclava684/AEGIS-project/pull/84) | Movers, signals and data quality no longer read every bar | Merged |
| [85](https://github.com/baclava684/AEGIS-project/pull/85) | Risk page checked out of sample | Merged |
| [86](https://github.com/baclava684/AEGIS-project/pull/86) | News: links that open, Atom articles, readable accents | Merged |
| [87](https://github.com/baclava684/AEGIS-project/pull/87) | One function builds every link to another site (TD-A1) | Merged |
| [88](https://github.com/baclava684/AEGIS-project/pull/88) | Fix a test that failed at random | Merged |
| [89](https://github.com/baclava684/AEGIS-project/pull/89) | Docker image: clean stop, read-only program, built and scanned | Merged |
| [92](https://github.com/baclava684/AEGIS-project/pull/92) | One failing stock no longer stops the forecasts of the others | Open, waiting for CI |

## Failed checks and their cause

| PR | Check | Cause | Correction |
|---|---|---|---|
| 85 | `verify` | A function named `average` looked like a private copy of the mean (project rule) | Renamed |
| 86 | `verify` | `TextDecoder('windows-1252')` is wrong in Node 22.16, right in the version used locally | Own table; local checks now run on 22.16 |
| 86 | `verify` | Test of `HEAD /health` failing at random, on `main` too | PR 88 |

## Conflicts resolved

`docs/ROADMAP.md`, twice: neighbouring lines removed by different branches. Both removals kept.
