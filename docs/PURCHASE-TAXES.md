# Taxes on share purchases

In several countries, the buyer of a share pays a tax, on top of the broker's fee. AEGIS counts it since 2026-12-23. Before, a simulated purchase
of a large French share looked 0.4% cheaper than in reality, more than twice the 0.18% of fee and slippage counted by default.

## Rates

| Country | Rate | Shares concerned | Sources |
|---|---:|---|---|
| France | 0.4% since 1 April 2025; 0.3% from 2017, 0.2% before | Companies based in France, worth more than one billion euros on 1 December of the previous year. The tax administration publishes the list | [Tax code, article 235 ter ZD](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000053543343) · [2026 list](https://bofip.impots.gouv.fr/bofip/9789-PGP.html/identifiant=BOI-ANNX-000467-20251217) · [2027 list](https://bofip.impots.gouv.fr/bofip/9789-PGP.html/identifiant=BOI-ANNX-000467-20261216) |
| Italy | 0.2% since 1 January 2026; 0.1% from 2014 | Italian companies | [Ministry of Economy](https://www.mef.gov.it/en/focus/Main-measures-of-the-2026-Budget-Law-00001/) (rates doubled) · [LuxCSD](https://luxcsd.com/luxcsd-en/products-and-services/assetservices/l26002-4893492) (0.1% to 0.2%) |
| United Kingdom | 0.5% | UK companies | [GOV.UK](https://www.gov.uk/tax-buy-shares) |

**To check in the first days of January 2027:** the Italian budget for 2027 doubles the rate again, to 0.4% for purchases on the exchange. The Chamber of Deputies voted it on 22 December 2026 and the final vote of the Senate was
expected on 29 or 30 December. The rate is not in the configuration: it was not yet law when this page was written. In France, a rise to 0.5% was voted at first reading in November 2026 and then rejected by the Senate: look at the final text too.

A sale pays nothing. In France, the tax applies to the net purchases of the day: shares of the same company sold in the same session are deducted.

## How AEGIS decides

The country of the **company** counts, not the exchange: Airbus and Stellantis, listed in Paris but based in the Netherlands, are not taxed. The country
comes from the ISIN, or from the exchange when the ISIN is missing.

| Status | Meaning | Tax |
|---|---|---|
| `listed` | On the official French list of the year | Yes |
| `exempt` | French, not on the list | No |
| `assumed` | An exemption may exist, but AEGIS cannot check it | Yes: a cost is never understated in silence |
| `none` | No such tax | No |

## Where it is counted

- **Simulated portfolio:** taken from the cash at each purchase, part of the cost of the position, shown on the Portfolio page.
- **Risk check:** part of the cash needed for the order and for pending purchases.
- **Decisions:** counted once in the round-trip cost. Some opportunities no longer cover their costs.
- **Strategies and their test of robustness:** on the first purchase and on what each rebalancing buys, at the rate of the day, since `aegis-backtest-2.2.0` (25 December 2026). On 60 draws of four French shares of the list, over three years
  with a rebalancing every quarter, they take 0.76 point of performance on average (0.19 a year). Strategies recorded before keep their figures and are marked "without the taxes on purchases".

Purchases made before this change keep their amounts. The Portfolio page says how many there are.

## Not covered

- **Exemptions of small companies in Italy, of growth markets and recent listings in the United Kingdom:** these shares are taxed by default (`assumed`).
- **Spain and the other countries with such a tax:** not counted.
- **United Kingdom in the simulated portfolio:** it only accepts shares in euros. The UK tax only appears in decisions.
- **French lists before 2026:** the rate is that of the day, the companies are those of the list of 2026. The strategies and the validation study span such years, and say so.
- **Confirmation test of the validation study:** its protocol, written before its computation, counts no tax.
- **Laboratory:** its costs are those entered by the person, without the taxes.

## Update each December

The French administration publishes the list of the next year around mid-December. Without the new list, AEGIS keeps the last one, and says so on the
Portfolio page and in `npm run ops:check`.

1. Open the [list on the BOFiP website](https://bofip.impots.gouv.fr/bofip/9789-PGP.html) and check that the rate has not changed.
2. In `config/purchase-taxes.json`, add the year to `list_years`, and to `years` of each company on the list. Add the new companies with their Paris symbol
   and ISIN. Never remove a year: past sessions still need it.
3. When a rate changes, add a line to `rates` with its start date. Keep the earlier one.
4. Run `node --import ./tests/helpers/test-env.js --test tests/164-purchase-taxes.test.js`. It checks the ISIN codes, duplicates and the number of companies:
   adapt the expected number to the new list.

The names come from the official list. It has no codes: the symbols and ISIN come from
[ABC Bourse](https://www.abcbourse.com/marches/liste_societes_ttf), compared with
[Tout sur mes finances](https://www.toutsurmesfinances.com/bourse/a/taxe-sur-les-transactions-financieres). They differ for seven companies, where
the second one gives a code used before a change: it is kept as an earlier code.
