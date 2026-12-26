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

1. The archive is asked first, for each followed stock whose LEI is known. `filings.xbrl.org` is asked for the stocks that have no report from the archive in the last fifteen months: those whose
   company files elsewhere (Airbus and ASML file in the Netherlands), and those not read yet. For a year that both have, the archive's is kept.
2. The tagged figures are read by AEGIS, without a dependency, and given in the form of the other source, so that **the calculation is the same one** (`extractEsefFundamentals`). What is not
   understood is left out: an unknown way of writing numbers, a unit that is not a currency, a figure of one segment, a half-year, a name to which two pages give two meanings.
3. The year of the accounts is read in the report, not guessed from its title or its date. **Each document is read once, and its figures are dated by its own publication.** When a year is published
   again, the later version takes the place of the earlier one, with the later date: nothing is ever known before the day it was published. A translation is read only when its original holds nothing.
4. A report also recalls the year before. That year fills a gap, marked `:recalled` and dated by the report that recalls it, until its own report is read. So a stock can be compared with the year
   before after one download.
5. **Earnings per share that cannot be right are refused, from both sources.** Real reports tag 1.72 euros as 1,720. Three questions are asked: is it given "to the nearest thousand"; does it agree
   with the profit of the owners over the average number of shares, when the report gives both; is it possible beside the price of the share that day (at most twice the price for a profit, twenty times
   for a loss). Without a price, the third one cannot be asked.
6. Six files a pass, the latest report of every stock first. Every size is bounded before a file is opened, and nothing is written on the disk.

## Measured

Twenty-seven companies of Paris, on 26 December 2026, from GitHub (weekly check "Sources"): twenty-five read, over two years each. One report weighs more than 150 MB and is left out (Air France-KLM),
one has no tagged figure. From 0.5 to 4 seconds each, reading included, for files of 3 to 84 MB. The figures of 2024 that are known by heart are right: LVMH 84.683 bn and 25.13 per share, L'Oréal
43.487 bn and 11.99, Hermès 15.170 bn and 43.93.

## Limits

- Net debt is seldom there: companies split their borrowings in their own way, and AEGIS does not add what it is not sure of. Free cash flow is there for about a third.
- A company that names its revenue or its operating profit with a tag of its own has none here (Sanofi, revenue).
- A year recalled by the next report may have been restated (Kering without its beauty division): it is then compared with what the company compares itself with.
- Yearly accounts only. Half-year reports are filed in the same place; comparing six months with twelve needs another calculation.

## Rejected

- **The tables of the PDF reports**: the same figures without their names. A guess where a tag exists.
- **A library that reads XBRL**: the smallest ones load the whole taxonomy. Ten tagged names are needed.

## Consequence for the readers of the table

A year can now be published again after the next one. The latest accounts are those of the latest period, no longer those published last: one order for all the queries, `LATEST_PERIOD_FIRST`.
