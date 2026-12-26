# Blockers

| Blocker | Consequence |
|---|---|
| Weekly usage allowance in its warning zone until 2026-12-26 02:00 UTC | Wake-ups may be skipped |
| Stooq silent from this environment | Not checked. Yahoo works (its 429 came from my test tool) |
| World Bank, New York Fed, IMF, BIS, FRED, US Treasury, AMF, CoinGecko refused by the network of this environment | Their collectors were not checked against the real services |
| GDELT (429) and filings.xbrl.org (no answer) on 2026-12-23 | To try again later |
| BIS (503) and one feed of the AMF (503), from GitHub too | Not confirmed. To be tried on the computer of the owner |
| amf-france.org (register and feed) answers 503 to GitHub; the feed also from here | To be tried on the computer of the owner |
- 25 December, 02:37: merge of PR 198 refused by the automatic permission check of the environment. It needs the owner's word. Lifted: the owner asked for the merge at 03:51.
- Before every commit in a folder of work: `git diff --cached --stat` (against the last commit, not `origin/main`, which can have moved on). A branch moved from elsewhere leaves old files behind, and the next commit undoes `main` (happened twice in this mission, caught both times before a merge).
- After any change of `src/engine/`, run tests 147 to 149 (recorded answers) before pushing: they take twenty seconds, the full run that would find it takes five minutes.
- After any change of a page (`src/web/client/`), run `tests/12-spa-pages.test.js` and `tests/78-repo-hygiene.test.js` (it forbids French text outside `t()`).
- 26 December, 12:58: recording the answers of the US Treasury, the World Bank, the IMF, the BIS and the New York Fed for the tests (TD-A2). Their hosts are not allowed here, and going through the logs of GitHub was refused. One command from an ordinary computer.
