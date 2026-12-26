# ADR-054: annual accounts come first from the official French archive

- **Status**: accepted, 26 December 2026. Completes [ADR-005](005-source-selection-and-compliance.md)
- **Scope**: `src/ingestion/frenchReports.js`, `inlineXbrl.js`, `zip.js`, `esefFollowed.js`; source `fundamentals_dila`

## Context

The accounts of European companies came from one place, `filings.xbrl.org`. In December 2026 it answered one request in thirty-six here, and none from GitHub. On a real installation of eight stocks,
one company had accounts after ten minutes of collection, so the fundamental module, a quarter of a decision, was silent for the seven others.

The same reports are in the archive that the French State keeps of regulated information, `info-financiere.gouv.fr` (DILA, Licence Ouverte 2.0), which AEGIS already reads for the news of companies.
It gives the file that the company filed: a package (`.zip`, now `.xbri`) or the page alone, in which every figure is tagged (inline XBRL). In 2026, 272 companies filed a `.zip`, 37 a `.xbri`,
33 a page.

## Decision

1. The archive is asked first, for each followed stock whose LEI is known. `filings.xbrl.org` is asked for the others only (Airbus and ASML file in the Netherlands).
2. The tagged figures are read by AEGIS, without a dependency, and given in the form of the other source, so that **the calculation is the same one** (`extractEsefFundamentals`). What is not
   understood is left out: an unknown way of writing numbers, a unit that is not a currency, a figure of one segment, a half-year.
3. The year of the accounts is read in the report, not guessed from its title or its date. The figures are dated by the first version published for that year; the last French version is the one read.
4. **Earnings per share that cannot be right are refused, from both sources.** Real reports tag 1.72 euros as 1,720. When the report gives the profit of the owners and the average number of shares,
   both must agree; otherwise, more than twice the price of the share is not believed, nor a figure "to the nearest thousand".
5. Three years by company, six files a pass. Every size is bounded before a file is opened, and nothing is written on the disk.

## Measured

Twenty companies of Paris, on 26 December 2026, from GitHub (weekly check "Sources"): nineteen read, one report without a tagged figure. From 0.3 to 3 seconds each, reading included, for files of
3 to 83 MB. Revenue and earnings per share of 2025: LVMH 80.8 bn and 21.86, L'Oréal 44.1 bn and 11.48, Hermès 16.0 bn and 43.15, Renault 57.9 bn and −39.99.

## Limits

- Net debt is seldom there: companies split their borrowings in their own way, and AEGIS does not add what it is not sure of. Free cash flow is there for about a third.
- A company that names its revenue or its operating profit with a tag of its own has none here (Sanofi, revenue).
- Yearly accounts only. Half-year reports are filed in the same place; comparing six months with twelve needs another calculation.

## Rejected

- **The tables of the PDF reports**: the same figures without their names. A guess where a tag exists.
- **A library that reads XBRL**: the smallest ones load the whole taxonomy. Ten tagged names are needed.
