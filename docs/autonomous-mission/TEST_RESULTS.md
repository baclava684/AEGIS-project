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

### 24 December, 03:00 to 03:20 UTC (Node 22.16, local)

| Branch | Commit | Tests | Browser |
|---|---|---|---|
| `improvement/reliability-missing-vault` (114) | `7cb0ad1` | 1110: 1109 pass, 1 skipped | 24/24 |
| `improvement/reliability-vault-copies` (115) | `c0e7ba6` | 1109: 1108 pass, 1 skipped | 24/24 |
| `improvement/frontend-job-reasons` (116) | `7804863` | 1107: 1106 pass, 1 skipped | 24/24 |
| `improvement/performance-date-check` (117) | `cec53b4` | 1107: 1106 pass, 1 skipped | 24/24 |
| the same, with `main` `47972e1` | `c67bdbb` | 1110: 1109 pass, 1 skipped | 24/24 |
| `improvement/data-missing-sessions` (118) | `4e28009` | 1120: 1119 pass, 1 skipped | 24/24 on `7f2526c` |
| `improvement/reliability-wait-for-lock` (119) | `d27f924` | 1117: 1116 pass, 1 skipped | 24/24 |
| `improvement/quant-stock-splits` (120) | `2e8710c` | 1132: **1 failed** (a negative price got 404 instead of 400), corrected | 24/24 |
| the same, corrected | `898f8c0` | 1132: 1131 pass, 1 skipped | 24/24 |
| `improvement/testing-access-rights` (121) | `1c29a84` | 1121: 1120 pass, 1 skipped | not run: no application code |
| `improvement/reliability-stopped-stock` (122) | `ebc4c85` | 1127: 1126 pass, 1 skipped | 24/24 |
| `improvement/frontend-first-hours` (123), with `main` `d6b5fb4` | `a6730a3` | 1142: 1141 pass, 1 skipped | 24/24 on `21d7792` |
| `improvement/reliability-missed-jobs` (124), on top of 123 | `abbc61d` | 1146: 1145 pass, 1 skipped | 24/24 |
| `improvement/reliability-missed-jobs` (124), with the sleep | `54a1fbd` | 1148: 1147 pass, 1 skipped | 24/24 |
| `improvement/data-alerts-after-split` (126) | same code as `b5bb2fc` | 1145: 1144 pass, 1 skipped | 24/24 on `84673c1`, one word before |
| `improvement/performance-backup-aside` (127) | `23a0c62` | 1147: 1146 pass, 1 skipped | 24/24 |
| the same, with `main` `0492306` (PR 124 and 126) | `e6462f5` | 1153: 1152 pass, 1 skipped | 24/24 |
| `improvement/data-london-prices` (128) | `86a5615` | 1158: 1157 pass, 1 skipped | 24/24 on `ba31c47` |
| `improvement/performance-first-results` (129) | `a6eb3fb` | 1162: 1161 pass, 1 skipped | 24/24 |
| `improvement/data-silent-sources` (130) | `b014dd4` | 1169: 1168 pass, 1 skipped | CI only |
| `improvement/performance-news-first` (131), with `main` `889cec5` | `6e50fa2` | 1170: 1169 pass, 1 skipped | 24/24 on `2466909` |
| `improvement/data-oecd-language` (132), with `main` `65bc4e5` | `69079fa` | 1173: 1172 pass, 1 skipped | 24/24 |
| `improvement/data-london-dividends` (133) | `9ba4cf2` | 1174: 1173 pass, 1 skipped | 24/24 |
| `improvement/data-last-close` (134), with `main` `8cff1a7` | `217d4a5` | 1184: 1183 pass, 1 skipped | 24/24 on `52828c0`, and in CI |
| `improvement/data-movers-date` (137), with `main` `47525db` | `6692dcd` | 1187: 1186 pass, 1 skipped | 24/24 |
| `improvement/frontend-real-figures` (135) | `fbfddbf` | 1178: 1177 pass, 1 skipped | 24/24 on `7206dc9`, before the change of rounding |
| `improvement/quant-macro-latest` (136), with `main` `9fb5e42` | `e57d015` | 1196: 1195 pass, 1 skipped | CI only |
| `improvement/data-count-every-call` (138) | `a5c0192` | 1192: 1191 pass, 1 skipped | CI only |
| `improvement/data-latest-macros` (139), with `main` `2f6d4c5` | `5ee9d44` | 1195: 1194 pass, 1 skipped | 24/24 |
| `improvement/data-alerts-same-evening` (140) | `b024ffe` | 1198: 1197 pass, 1 skipped | 24/24 |
| `improvement/frontend-admin-jobs` (141), with `main` `7c30db6` | `e773cd7` | 1198: 1197 pass, 1 skipped | 24/24 before that merge, and in CI |
| `improvement/data-resolve-same-evening` (142), with `main` `8ca86f5` | `2c91f98` | 1202: 1201 pass, 1 skipped | CI only |
| `improvement/reliability-vault-copies` (115), with `main` `9ba7601` | `8da2a40` | 1207: 1206 pass, 1 skipped | 24/24 |
| `improvement/reliability-honest-health` (143) | `3609b5c` | 1210: 1209 pass, 1 skipped | CI only |
| `improvement/data-discord-reading` (144), with `main` `4d0dcea` | `6144388` | 1219: 1218 pass, 1 skipped | CI only |
| `improvement/reliability-jobs-partial-reasons` (145), with `main` `4d0dcea` | `2023bec` | 1213: 1212 pass, 1 skipped | CI only |
| `improvement/security-mcp-revoked-key` | `9f5a7d2` | 1211: 1210 pass, 1 skipped | CI only |
| `improvement/frontend-assistant-reading` (147) | `ce79ad8` | 1214: 1212 pass, 1 skipped, **1 fail**: the recorded test corrected by PR 146 | CI only |
| `improvement/performance-notes-growth` (148), with `main` `f414ddf` | `74f1b41` | 1219: 1218 pass, 1 skipped | CI only |
| `improvement/data-us-accounts` (149) | `7379476` | 1217: 1216 pass, 1 skipped | CI only |
| `improvement/frontend-assistant-delete` (150) | `65698b7` | 1214: 1213 pass, 1 skipped | CI only |
| `improvement/reliability-compressed-backups` (151) | `15cb128` | 1228: 1227 pass, 1 skipped | CI only |
| `improvement/reliability-without-notes` (152), before `main` was merged in | `2241874` | 1230: 1228 pass, 1 skipped, **1 fail**: the recorded test corrected by PR 146, missing from that version | CI only |
| `improvement/quant-pooled-band` (155), with `main` `0e99230` | `a7fe314` | 1247: 1246 pass, 1 skipped | 24/24 |
| `main` after 151 | `cbe2b1e` | 1244: 1243 pass, 1 skipped | CI only |
| `main` after 155 | `32236de` | 1252: 1251 pass, 1 skipped | CI only |
| `improvement/performance-resolved-forecasts` (160), with `main` `dba68e0` | `0d916a8` | 1259: 1258 pass, 1 skipped | CI only |
| `improvement/performance-notes-index` (161), with `main` `dce354a` | `ba6cc8c` | 1260: 1259 pass, 1 skipped | CI only |
| `improvement/frontend-french-labels` (162), with `main` `f89fa9f` | `1c6fa8d` | 1263: 1262 pass, 1 skipped | 24/24 |
| `improvement/data-sec-current-period` (163), with `main` `f89fa9f` | `a3be821` | 1264: 1263 pass, 1 skipped | CI only |
| `improvement/reliability-pending-restore` (166), with `main` `f89fa9f` | `9f4464a` | 1263: 1262 pass, 1 skipped | 24/24 |
| `improvement/data-insider-filings` (164), with `main` `f89fa9f` | `455c804` | 1265: 1264 pass, 1 skipped | CI only |
| `improvement/reliability-alerts-same-day` (165), with `main` `f89fa9f` | `a7f2e98` | 1268: 1267 pass, 1 skipped | CI only |
| `improvement/desktop-update-and-settings` (167), with `main` `f89fa9f` | `f751cdf` | 1269: 1268 pass, 1 skipped | CI only |
| `main` with 163 to 167 | `678b37a` | 1286: 1285 pass, 1 skipped | CI |
| `improvement/performance-vault-reading` (168), with `main` `678b37a` | `8473c4c` | 1291: 1290 pass, 1 skipped | CI only |
| `improvement/data-holder-filings` (169), with `main` `678b37a` | `95726d7` | 1287: 1286 pass, 1 skipped | CI only |
| `improvement/quant-paper-sessions` (170), with `main` `678b37a` | `9500fd6` | 1290: 1289 pass, 1 skipped | CI only |
| `improvement/quant-paper-dividends` (172), with `main` `678b37a` | `3412c91` | 1291: 1290 pass, 1 skipped | 24/24 |
| `main` with 168, 169, 170 and 172 | `4c657c6` | 1301: 1300 pass, 1 skipped | CI |
| `main` `e14b1ac` under TZ Pacific/Auckland and America/Los_Angeles | `e14b1ac` | 1348: 1347 pass, 1 skipped (each) | — |
| `improvement/data-price-basis` (174), with `main` `e14b1ac` | `10851b3` | 1353: 1352 pass, 1 skipped | CI only |
| `improvement/data-live-quotes` (175), with `main` `e14b1ac` | `6bf8619` | 1353: 1352 pass, 1 skipped | CI only |
| `improvement/reliability-simultaneous-start` (176), with `main` `e14b1ac` | `856de0a` | 1352: 1351 pass, 1 skipped | CI only |
| 174, 175 and 176 assembled | `6a4dcae` | 1362: 1360 pass, 1 skipped, 1 fail (equal random draw, corrected by 177) | — |
| `improvement/reliability-strategy-name` (177), with `main` `e14b1ac` | `8325107` | 1349: 1348 pass, 1 skipped | CI only |
| 174, 175, 176 and 177 assembled | `df2e10c` | 1363: 1362 pass, 1 skipped | — |
| `improvement/testing-newer-node` (178), with `main` `e14b1ac`, on Node 22.16.0, 24.24.0 and 26.15.1 | `b542e11` | 1349: 1348 pass, 1 skipped (each) | CI only |
| 174 to 178 assembled | `23b1fc5` | 1364: 1363 pass, 1 skipped | — |
| `main` with 174 to 178 | `d68d234` | 1364: 1363 pass, 1 skipped | CI |
| `main` under heavy load, twice | `d68d234` | 1364: 1363 pass, 1 skipped (each) | — |
| `improvement/quant-metric-errors` (180), with `main` `d68d234` | `efb345f` | 1368: 1367 pass, 1 skipped | CI only |
| `improvement/quant-sweep-verdict` (181), on top of 180 | `3448aff` | 1372: 1371 pass, 1 skipped | 24/24 |
| `improvement/quant-registry-verdict` (182), with `main` `d68d234` | `7f971bf` | 1369: 1368 pass, 1 skipped | 24/24 |
| `improvement/quant-layer-weights` (183), with `main` `d68d234` | `5645a2b` | 1369: 1368 pass, 1 skipped | 24/24 |
| 180 (with 181), 182 and 183 assembled with `main` `f52b7b7` | `8dc3517` | 1382: 1381 pass, 1 skipped | — |
| `improvement/performance-notes-source` (184), with `main` `f52b7b7` | `22a3c23` | 1366: 1365 pass, 1 skipped | CI only |
| `main` `0e0e8a1` with 183 and 184 assembled | `5a0323d` | 1384: 1383 pass, 1 skipped | — |
| `improvement/reliability-strategy-sweep-address` (185), with `main` `24ca483` | `22c9fb2` | 1386: 1385 pass, 1 skipped | CI only |
| `improvement/frontend-strategies-language` (186), on top of 185 | `6dda3a2` | 1387: 1386 pass, 1 skipped | 24/24 |
| `improvement/frontend-error-language` (187), on `main` `a40117b` | `09d2291` | 1389: 1388 pass, 1 skipped | 24/24 |
| `improvement/frontend-forecast-reasons` (188), on top of 187 | `44c04b4` | 1391: 1390 pass, 1 skipped | 24/24 |
| `improvement/frontend-calendar-narrow` (189), on `main` `204ec50` | `e6481b7` | 1391: 1390 pass, 1 skipped | 8/8 of the pages, the rest in CI |
| `improvement/testing-browser-checks` (190), on `main` `b4398ad` | `fe13c8f` | 1392: 1391 pass, 1 skipped | 30/30 |
| `improvement/reliability-wait-for-obsidian` (191), on `main` `b4398ad` | `3e0e181` | 1391: 1390 pass, 1 skipped | CI only |
| `improvement/quant-paper-order-rules` (192), on `main` `b4398ad` | `a5ead1f` | 1397: 1396 pass, 1 skipped | CI only |
| `improvement/frontend-first-minutes` (193), on `main` `62d2072` | `6f5c71f` | 1393: 1392 pass, 1 skipped | CI only |
| `improvement/quant-growth-one-year`, first version, on `main` `62d2072` | `874c34b` | 1395: 1394 pass, 1 skipped (refused by the review) | — |
| `improvement/quant-growth-one-year` (194), joined with `main` `8c924be` | `5eaa5a4` | 1403: 1402 pass, 1 skipped | CI only |
| `improvement/quant-decision-units` (195), with 194 | `7a169af` | 1407: 1406 pass, 1 skipped | CI only |
| `improvement/data-payout-ratio`, first version | `5cfea84` | 1410: 1408 pass, 1 skipped, **1 fail**: the first visit weighed 204,924 bytes for a limit of 204,800. Corrected by removing 306 repeated texts | — |
| `improvement/frontend-last-codes` (196) | `daaa2cf` | 1405: 1404 pass, 1 skipped | CI only |
| `improvement/data-payout-ratio` (197), with 195 and 196 | `689cbf2` | 1418: 1417 pass, 1 skipped | CI only |
| PR 195 on GitHub, first run | `7a169af` | all green but `browser`: `answer-fields` refused `split_ratio`, sent only after a split. Now always sent (`3cb6f85`) | 1 fail, corrected |
| `improvement/data-earlier-splits` (198), with 195 to 197 | `f1e8d71` | 1421: 1420 pass, 1 skipped | 30 of 30, here |
| `improvement/frontend-assistant-names` (199), on `main` `b060048` | `bb22d47` | 1421: 1420 pass, 1 skipped | 30 of 30, here |
| `improvement/data-mcp-answers` (200), on `main` `9fae08e` | `f7c4e4f` | 1428: 1427 pass, 1 skipped | CI only |
| `improvement/data-mcp-run-forecast`, first version | `110068e` | 1429: 1427 pass, 1 skipped, **1 fail**: the test of the right to read the notes expected them in the forecast of an allowed key. Test made stricter | — |
| `improvement/data-mcp-run-forecast` (201), with 200 | `e783da9` | 1429: 1428 pass, 1 skipped | CI only |
| `improvement/testing-exact-limits` (202), on `main` `bdc925d` | `eb58d17` | 1453: 1452 pass, 1 skipped | CI only |
| `improvement/testing-simulated-portfolio` (203), on `main` `6447d85` | `79b7ca7` | 1471: 1470 pass, 1 skipped | CI only |
| `improvement/reliability-long-history` (204), on `main` `aeb5a76` | `0ed8de6` | 1476: 1475 pass, 1 skipped | CI only |
| `improvement/testing-temporary-files` (205), on `main` `aeb5a76` | `f9881ad` | 1472: 1471 pass, 1 skipped | CI only |
| `improvement/testing-judgement`, on `main` `aeb5a76` | `357cedd` | 1479: 1478 pass, 1 skipped | CI only |
| `improvement/testing-calibration`, on 206 | `6c1288a` | 1488: 1487 pass, 1 skipped | CI only |
| `improvement/testing-dividends-alerts` (208), on `main` `ae93947` | `92fe3be` | 1498: 1497 pass, 1 skipped | CI only |
| `improvement/quant-layers`, on `main` `f092f1e` | `3933dab` | 1524: 1523 pass, 1 skipped | CI only |
| `improvement/quant-layers` (209), on `main` `f092f1e` | `6206130` | 1525: 1524 pass, 1 skipped | CI only |
| `improvement/quant-allocation`, on `main` `f092f1e` | `1e6a9cb` | 1520: 1519 pass, 1 skipped | CI only |
| `improvement/testing-cpu-time` | `ae15df5` | 1547: 1546 pass, 1 skipped | CI only |
| `improvement/frontend-discord-reasons` | `eead8a0` | 1535: 1534 pass, 1 skipped | CI only |
| `improvement/frontend-unknown-numbers` | `1a5fb0c` | 1538: 1536 pass, 1 skipped, **1 fail**: the REST vault, 61 s for a limit of 60 (corrected in 220) | CI only |
| `improvement/data-macro-state-age` | `5aed096` | 1533: 1532 pass, 1 skipped | CI only |
| `improvement/frontend-earnings-notes` | `ee2bc42` | 1550: 1549 pass, 1 skipped | CI only |
| `improvement/quant-backtest-taxes` | `9c9b7fb` | 1565: 1564 pass, 1 skipped | CI only |
| `improvement/testing-recorded-answers` | `57efa63` | 1575: 1573 pass, 1 skipped, **1 fail**: the REST vault, 61 s for a limit of 60 (corrected in 220) | CI only |
| `improvement/quant-small-universe` | `6b3b45c` | 1579: 1578 pass, 1 skipped | CI only |
| `improvement/frontend-long-sync` | `3e6cc75` | 1567: 1565 pass, 1 skipped, **1 fail**: the REST vault, 61 s for a limit of 60 (corrected in 220) | CI only |
| `improvement/performance-rest-vault` | `07426be` | 1577: 1576 pass, 1 skipped | CI only |
| `improvement/performance-rest-vault` | `c31e204` | 1585: 1584 pass, 1 skipped | CI only |
| `improvement/performance-rest-vault` | `89784f3` | 1588: 1587 pass, 1 skipped | CI only |
| `improvement/testing-recorded-answers` | `7504f6a` | 1600: 1599 pass, 1 skipped | CI only |
| `improvement/frontend-unknown-numbers` | `f62ea08` | 1593: 1592 pass, 1 skipped | CI only |
| `improvement/frontend-long-sync` | `e7859cc` | 1607: 1606 pass, 1 skipped | CI only |

### Complete runs, 25 December, 15:40 to 16:21 (Node 22.16.0)

| Commit | Branch | Tests | Pass | Skipped | Fail |
|---|---|---:|---:|---:|---:|
| `f165571` | frontend-keyboard | 1631 | 1630 | 1 | 0 |
| `44c9b46` | frontend-source-names, first version | - | - | - | 2, corrected |
| `61b9a94` | frontend-source-names | 1634 | 1633 | 1 | 0 |
| `42691f3` | reliability-alert-delivery, first version | 1644 | 1633 | 1 | 10, corrected (`?1` refused by Node 22.16) |
| `a7d1fd6` | reliability-alert-delivery | 1644 | 1643 | 1 | 0 |
| `ad904e0` | frontend-high-contrast | 1644 | 1643 | 1 | 0 |
| `3f3173f` | data-impossible-closes | 1651 | 1650 | 1 | 0 |
| `390d9d1` | frontend-alert-figures | 1657 | 1656 | 1 | 0 |
| `6ec1d82` | testing-company-reports, first version | 1658 | 1656 | 1 | 1, corrected |
| `4352d00` | reliability-alert-delivery, after the review | 1655 | 1654 | 1 | 0 |
| `22b30d9` | frontend-high-contrast | 1655 | 1654 | 1 | 0 |
| `f58c598` | data-impossible-closes, after the review | 1664 | 1663 | 1 | 0 |
| `4ae0eac` | frontend-alert-figures | 1670 | 1669 | 1 | 0 |
| `ab8d867` | testing-company-reports | 1671 | 1670 | 1 | 0 |
| `e8158dd` | quant-dividend-experiment | 1671 | 1670 | 1 | 0 |
| `61a2ee2` | testing-all-features | 1673 | 1672 | 1 | 0 |
| `92216b6` | quant-discovery-models, after the review | 1677 | 1676 | 1 | 0 |
| `df62c8f` | frontend-alert-text-details | 1678 | 1677 | 1 | 0 |
| `22ea9e6` | frontend-market-hours | 1682 | 1681 | 1 | 0 |
| `5b1540f` | data-slow-ecb | 1683 | 1682 | 1 | 0 |
| `2a8fd93` | frontend-dividend-rhythm | 1687 | 1686 | 1 | 0 |
| `375d47e` | quant-review-flag | 1688 | 1687 | 1 | 0 |
| `753ab0e` | frontend-leaving-a-page | 1689 | 1688 | 1 | 0 |
| `4922cec` | reliability-odd-requests | 1690 | 1689 | 1 | 0 |
| `f035f39` | data-impossible-prices | 1692 | 1691 | 1 | 0 |
| `8f35f1f` | testing-random-portfolios | 1693 | 1692 | 1 | 0 |
| `6b6a355` | data-own-properties | 1697 | 1696 | 1 | 0 |
| `2a3f905` | data-own-properties, corrected after its review | 1698 | 1697 | 1 | 0 |
| `2dfcecd` | performance-track-record | 1698 | 1697 | 1 | 0 |
| `fc39fed` | reliability-restore-command (first two commits) | 1699 | 1698 | 1 | 0 |

### Speed against the first day, 25 December, 20:35 to 20:50 UTC

Same real database for both (527 stocks, 1.2 million sessions, 48,682 replayed forecasts), same computer, one after the other.

| Measure | `eebdd56`, 23 December | `6b6a355` to `9573e30`, 25 December |
|---|---|---|
| 68 readings of the API, sum of the medians | 5,269 ms | 1,366 ms |
| The same, sum of the first calls | 5,325 ms | 1,633 ms |
| Slowest reading (data quality) | 2,665 ms | 455 ms |
| Memory of the server after them | 576 MB | 435 MB |
| Server ready | 1,303 ms | 1,203 ms |
| 33 pages, median | 218 ms | 227 ms |
| 33 pages, slowest | 2,705 ms | 960 ms |
| `7448e52` | reliability-restore-command | 1700 | 1699 | 1 | 0 |
| `aca9a5d` | quant-review-flag-price | 1701 | 1700 | 1 | 0 |
| `01d8c6e` | desktop-update-tries (first commit) | 1702 | 1701 | 1 | 0 |
| `7cc0ce9` | desktop-update-tries | 1703 | 1702 | 1 | 0 |
| `c238e56` | testing-recent-limits | 1706 | 1705 | 1 | 0 |
| `38d83fb` | security-webhook-addresses | 1710 | 1709 | 1 | 0 |
| `eb47cd0` | data-dividend-year | 1714 | 1713 | 1 | 0 |
| `0d863c8` | testing-split-days | 1719 | 1718 | 1 | 0 |
| `65e612b` | security-rights-at-the-end | 1722 | 1721 | 1 | 0 |
| `c2f41d1` | reliability-notes-watcher | 1727 | 1726 | 1 | 0 |
| `7b74cdb` | reliability-true-diagnostics (first commit) | 1729 | 1727 | 1 | 1 (recorded answer, wanted change) |
| `4168434` | reliability-true-diagnostics | 1729 | 1728 | 1 | 0 |
| `65b0437` | quant-stopped-stock-risk | 1732 | 1731 | 1 | 0 |
| `287f713` | quant-discovery-study (before its review) | 1744 | 1743 | 1 | 0 |
| `3650721` | quant-discovery-study | 1748 | 1747 | 1 | 0 |
| `aa660f8` | reliability-note-index | 1754 | 1753 | 1 | 0 |
| `22105d0` | frontend-plain-notes | 1754 | 1753 | 1 | 0 |
| `37baab2` | frontend-page-defects (first commit) | 1757 | 1755 | 1 | 1 (test of the client run apart) |
| `a11b857` | frontend-page-defects | 1758 | 1757 | 1 | 0 |
| `dc8da91` | frontend-admin-pages (before its review) | 1759 | 1758 | 1 | 0 |
| `3c9a2cc` | frontend-admin-pages | 1759 | 1758 | 1 | 0 |
| `3f61690` | testing-windows | 1759 | 1758 | 1 | 0 |
| `f4fc209` | reliability-windows-writes | 1772 | 1771 | 1 | 0 |
| `f0fd72f` | quant-caps-together | 1772 | 1771 | 1 | 0 |
| `588daf2` | frontend-plain-french | 1773 | 1772 | 1 | 0 |
| `a4a7f2a` | reliability-quotes-reason | 1774 | 1773 | 1 | 0 |
| `6e78621` | reliability-macos-watch | 1775 | 1774 | 1 | 0 |
| `3eb80aa` | desktop-macos | 1775 | 1774 | 1 | 0 |
| `f2a9e39` | testing-macos-watcher | 1775 | 1774 | 1 | 0 |
| `90a1a34` | quant-lab-can-find | 1781 | 1780 | 1 | 0 |
| `3f0cefc` | performance-texts-apart | 1775 | 1774 | 1 | 0 |
| `9810a35` | frontend-lab-results | 1782 | 1781 | 1 | 0 |
| `7ae8361` | frontend-admin-words | 1782 | 1781 | 1 | 0 |
| `6ab0664` | frontend-assistant-lab | 1782 | 1781 | 1 | 0 |
| `0421e74` | frontend-unused-texts | 1783 | 1782 | 1 | 0 |
| `efab520` | data-mcp-real-client | 1779 | 1778 | 1 | 0 |
| `f83a7fa` | data-french-accounts | 1799 | 1798 | 1 | 0 |
| `6b23037` | frontend-company-accounts | 1801 | 1800 | 1 | 0 |
| `a60dc57` | documentation-status-today | 1801 | 1800 | 1 | 0 |
| `ac94d7b` | data-french-accounts, with main | 1804 | 1803 | 1 | 0 |
| `340daa5` | frontend-company-accounts, with main | 1806 | 1805 | 1 | 0 |
| `0793659` | documentation-status-today, with main | 1806 | 1805 | 1 | 0 |
| `4e4c325` | data-official-releases | 1811 | 1810 | 1 | 0 |
| `b942368` | testing-other-browsers | 1811 | 1810 | 1 | 0 |
| `2c1c885` | frontend-home-releases | 1812 | 1811 | 1 | 0 |
| `6832396` | reliability-decision-return, first run | 1813 | 1811 | 1 | 1 (corrected) |
| `1e73648` | reliability-decision-return | 1813 | 1812 | 1 | 0 |
| `91af85e` | quant-garch-fit | 1814 | 1813 | 1 | 0 |
| `30ac1d5` | frontend-report-language | 1817 | 1816 | 1 | 0 |
| `1ca0613` | performance-one-language | 1818 | 1817 | 1 | 0 |
| `fc4848e` | data-week-of-prices | 1820 | 1819 | 1 | 0 |
| `7dc329c` | documentation-readme-today | 1820 | 1819 | 1 | 0 |
| `fd4e0e1` | frontend-home-changes | 1821 | 1820 | 1 | 0 |
| `5a3bb79` | testing-windows, **Windows**, stopped at 40 min | 1166 seen | | | 48 |
| `6dbc874` | testing-windows, **Windows**, 5 min 37 s | 1759 | 1744 | 8 | 7 |
| `ea276e2` | testing-windows, **Windows**, 5 min 35 s | 1759 | 1750 | 9 | 0 |
| `9eca12d` | reliability-windows-writes, **Windows**, 4 min 24 s | 1772 | 1762 | 10 | 0 |
| `22db42f` | testing-windows, **macOS**, 3 min 41 s | 1759 | 1755 | 2 | 2 (corrected since) |

Discovery study, final version (`scripts/benchmark-null-fpr.js`, 180 studies, 26 December 03:37): without a signal 0 of 60 and 0 of 60 validate something; with a signal 24 of 30 and 26 of 30. Version of the morning: 2, 1, 21 and 22.
Complete runs of 26 December, 13:00 to 13:49 (Node 22.16, one skipped test each, no failure):

| Commit | Branch | Tests | Pass |
|---|---|---|---|
| `b597ad7` | testing-webkit-patience, first version | 1821 | 1820 |
| `22f48e7` | quant-garch-zero-mean | 1818 | 1817 |
| `1b54b5f` | frontend-company-page-words | 1821 | 1820 |
| `c01da34` | frontend-names-and-ranges | 1821 | 1820 |
| `be0c361` | testing-webkit-patience | 1821 | 1820 |
| `22043c8` | performance-one-language | 1818 | 1817 |
| `55f1a34` | frontend-movers-names | 1822 | 1821 |
| `936a2cd` | frontend-strategy-composition | 1822 | 1821 |
| `1f0446c` | frontend-insiders-france-first | 1822 | 1821 |
| `f33ac84` | frontend-order-refusals | 1825 | 1824 |

Tables cut by the window, French, copy of a real installation: 8 at 1,280 pixels and 30 at 1,024 before; 0 and 8 after (`frontend-decision-table`).
Complete runs, 13:49 to 14:30 (Node 22.16, one skipped test each, no failure): `3444346` 1825, `ea8a112` 1825, `7cb9134` 1825, `824d0a0` 1825, `b7d117e` 1825, `3642427` 1825, `382000a` 1825, `8132fbe` 1825, `e77ccc4` 1825, `a28348d` 1826, `0c0f150` 1826, `bbddcb3` 1826.
Complete runs, 14:30 to 14:46 (one skipped each, no failure): `a364f08` 1826, `d6a6511` 1830, `57585c1` 1831.
Complete runs, 14:49 to 14:53 (one skipped each, no failure): `592946c` 1833, `d65d4db` 1833. On Windows, `592946c`: 1833 tests, 1822 pass, 10 skipped, 1 fail (corrected in `30c4c07`).
Complete runs, 15:01 to 15:11 (one skipped each, no failure): `30c4c07` 1833, `e8074c4` 1833, `7aa1d96` 1833, `4b79d83` 1837. 37 browser checks of 37 on `a7c955c` (184 s). Run 51964329964 (`7aa1d96`): Windows, Firefox, WebKit and the desktop application on macOS green.
