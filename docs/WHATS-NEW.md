# What is new in AEGIS

*[Français](WHATS-NEW.fr.md)*

AEGIS updates itself. This page says, in plain words, what has changed since the 1.1.0 installer: from 23 to 26 December 2026.

**What has not changed:** no real order, no broker. AEGIS studies, simulates and explains. It still gives no buy or sell call, because its tests do not show that it would be right.

## Figures that were wrong, and no longer are

If you had written one of them down, read it again.

- **Stock splits** ("4 for 1"): the simulated portfolio showed a loss that did not exist, and the forecasts an absurd range. Prices, shares held and forecasts now change together.
- **London stocks**: quoted in pence, they were read in pounds, a hundred times too high. Their dividends too.
- **Accounts of companies**: a quarter could be compared with a whole year (+338 % for Apple). Only two identical periods are compared now.
- **Dividends**: the same dividend given by two sources counted twice. It counts once, on the right day, for the right number of shares.
- **Alerts**: "below 300" could stay silent after a split, and an alert could arrive on the next Monday. It arrives within minutes.
- **Ranges of the forecasts**: set on all stocks together. A range announced at 80 % holds 80 % of the cases, instead of 86.
- **Taxes on the purchase of shares**: counted in the simulated portfolio and in the strategies.

## What you will see

- **Home**: what each stock did over the session and over the week, the official releases of your companies, whether the exchanges are open.
- **Page of a company**: its published accounts, year by year.
- **Decisions**: the reason in plain words, beside the conclusion, and what each measure means.
- **Simulated portfolio**: compared with the market over the same days. A refused order says by how much it is over, and which quantity would pass.
- **Risk**: the names of the companies, and the possible loss in euros.
- **Dividends**: last year's dates to go by, when nothing is announced.
- **Weekly report**: in the language of the page, the earlier ones too.
- **Everywhere**: your language, readable dates and sources, pages for a phone, for paper and for the keyboard alone.

## What works better

- **First installation**: your stocks have a price and a forecast within seconds. It took several minutes.
- **Computer off in the evening**: missed tasks are caught up at the next start. They never were.
- **Your notes**: what you write in Obsidian stays. A folder that is moved or missing is never replaced by an empty one.
- **Backups**: checked, and made before each change in the structure of the database. The older ones take nine times less room.
- **Drive almost full, source down, damaged database**: AEGIS says so, with what to do.
- **Speed**: with 48 stocks followed for a year, the home page opens almost fifteen times faster.

## What the tests answered

AEGIS also publishes what does not work.

- None of the ten strategies tested does better than equal parts.
- Calm stocks rise a little more often than the others. It is verified, and too small to be used.
- Nobody can tell yet whether the accounts of companies help a forecast: it would take seven years of reports, and there are fewer than five.

The detail, with the measures: [how AEGIS works](HOW-IT-WORKS.md) and the [list of changes](https://github.com/baclava684/AEGIS-project/pulls?q=is%3Apr+is%3Amerged).
