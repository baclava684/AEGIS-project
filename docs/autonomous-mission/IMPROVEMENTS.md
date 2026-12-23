# Improvements

| Domain | Improvement | Measure | PR |
|---|---|---|---|
| Risk | The correlation limit no longer has blind spots | Two cases reproduced by tests | 83 (open) |
| Performance | Movers | 564 → 17 ms (505 stocks, 5 years, HTTP, median) | 84 |
| Performance | Movers' signals | 354 → 177 ms | 84 |
| Performance | Data quality | 648 → 170 ms | 84 |
| Research | Risk figures compared with what happened next | 36 windows, 470 stocks; recomputed in Python | 85 |
| Interface | "Calmest weights" no longer promise too much | 18 % promised, 12 % delivered | 85 |
| Data | News links, Atom, accents | Three defects reproduced by tests | 86 |
| Security | One rule for every link to another site | Eight builders replaced | 87 |
| Tests | Random failure removed | 10 of 60 → 0 of 60 under load | 88 |
| Docker | Clean stop during a collection | Killed after 10 s → 6 s, exit code 0 | 89 |
| Docker | Program read-only, pinned base, weekly scan | `scripts/check-container.sh` | 89 |
| Reliability | One failing stock no longer stops the others | Reproduced, then tested | 92 (open) |
| Performance | Daily forecast lets the server answer | Longest freeze 951 → 36 ms | 92 (open) |
