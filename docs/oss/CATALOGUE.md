# Catalogue de dépôts open source — Méridien

Généré par `scripts/oss-catalogue-doc.js` le 2026-12-16 à partir de `docs/oss/registry.json` (balayage git du 2026-12-15 : git ls-remote + clone --depth 1 --filter=blob:none ; aucun code exécuté) et de `docs/oss/decisions.json`.

- Entrées : 318 (dont 8 organisations) ; atteignables : 305 ; introuvables : 5.
- Décisions manuelles : 23 (code lu : 7 ; arborescence seulement : 2 ; licence seulement : 3 ; paquet mesuré (taille, licence, dépendances) : 3 ; outil exécuté sur Méridien : 5 ; analyse d’adéquation sans lecture du code : 1 ; évaluation de la session du 2026-12-03 : 2). Les autres entrées sont classées par règle (licence, accessibilité) et **n’ont pas été inspectées** au-delà des métadonnées.
- Catégories : A 4 · B 6 · C 7 · D 264 · E 37.
- Les entrées en double du cahier (ex. ECharts n° 39 et 114, Semgrep n° 67 et 192) ne sont balayées qu’une fois.

Catégories : **A** intégration exceptionnelle · **B** composant spécialisé solide · **C** référence d’architecture · **D** à étudier (métadonnées seulement) · **E** rejeté. La classification de licence est automatique et prudente (`scripts/oss-licence.js`) : toute licence non permissive ou multiple demande une relecture humaine.

## Décisions manuelles (notées sur 100 quand le code a été lu ou l’outil exécuté)

Barème : Grille du cahier OSS : qualité technique 20, compatibilité 20, maintenance 15, sécurité 15, licence 10, performance 10, docs/tests 5, coût d'intégration 5. Seuls les dépôts dont le code a été lu sont notés.

| Dépôt | Base de la décision | Cat. | Réutilisation | Score | Détail (tech/compat/maint/sécu/licence/perf/docs/coût) | Chemins, symboles, artefacts | Résultat |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| `dgunning/edgartools` | code lu | B | réimplémentation du patron | 81 | 17/12/14/12/10/7/5/4 | edgar/ownership/table_containers.py: NonDerivativeTable.extract_transactions, DerivativeTable.extract_transactions<br>edgar/ownership/core.py: get_footnotes<br>edgar/ownership/forms.py: _parse_aff10b5_one | Champs X0508 manquants ajoutés au parseur Form 4 de Méridien (migration 023). Aucun code copié (Python/pandas). |
| `OpenBB-finance/OpenBB` | code lu | C | référence seulement | 69 | 17/6/14/11/10/6/4/1 | openbb_platform/core/openbb_core/provider/abstract/fetcher.py: Fetcher (transform_query, aextract_data, transform_data, require_credentials)<br>openbb_platform/core/openbb_core/provider/standard_models/ (181 modèles, ex. historical_dividends.py) | Référence d'architecture pour la couche fournisseurs (modèles standard par type de donnée + extensions par fournisseur). Pile Python : non intégrable. L'URL du cahier (openbq-org) est une faute de frappe ; même commit HEAD que le dépôt officiel le 15/12, seule l'URL officielle est référencée. |
| `better-auth/better-auth` | code lu | C | réimplémentation du patron | 80 | 17/9/15/13/10/8/5/3 | packages/better-auth/src/api/routes/session.ts: listSessions, revokeSession, revokeSessions, revokeOtherSessions<br>packages/better-auth/src/db/internal-adapter.ts | Patron de sessions serveur révocables réimplémenté sans dépendance (migration 022, /api/v1/auth/sessions*). |
| `LuxAlgo/market-trackers` | code lu | C | réimplémentation du patron | 74 | 16/10/12/12/10/6/4/4 | packages/core/src/schema/congress-trade.ts: congressTradeSchema (amountRange.text, max null si ouverte, owner)<br>packages/core/src/schema/provenance.ts: provenanceSchema (source, lien primaire, confiance 1/0.9/0.7)<br>data-licenses/README.md (code MIT, données CC0) | Titulaire et fourchette imprimée ajoutés aux déclarations d'élus (migration 024). Idée de confiance par méthode d'extraction notée pour la suite. |
| `LuxAlgo/market-trackers-data` | arborescence seulement | D | référence seulement | — | non noté | archives.json<br>clinical-trials/…/feeds | Jeux de données CC0 dérivés de sources publiques ; utiles comme source secondaire, jamais à la place du document primaire. Non intégrés (pas de besoin couvert, provenance à recouper). |
| `DMulajkar/Quantgress` | code lu | C | réimplémentation du patron | 59 | 11/8/9/9/10/6/2/4 | schema.py: parse_amount<br>scrape_house.py: parse_text (OCR non fiable, signalé par l'auteur) | Idée de lecture des fourchettes reprise (parseDisclosedRange) avec texte conservé. Scraping/OCR non repris (fiabilité et conditions d'accès). |
| `kadoa-org/congress-trading-monitor` | arborescence seulement | D | référence seulement | — | non noté | public/data/filer/*.json<br>index.html (Vite) | Arborescence seulement : application Vite et données JSON par déclarant. Pas d'inspection du code de normalisation. |
| `chris-jk/signalbot` | licence seulement | E | rejeté | — | non noté | — | AGPL-3.0 : aucune réutilisation de code. Non inspecté au-delà de la licence. |
| `ranaroussi/quantstats` | code lu | B | référence seulement | 74 | 15/8/13/12/10/7/4/5 | quantstats/stats.py: sharpe, sortino, volatility, max_drawdown, cagr, win_rate, best, worst | Implémentation de référence pour un test différentiel (tests/74) : égalité à 1e-9 sur 5 métriques, conventions CAGR/Sortino documentées. Pas de dépendance runtime. |
| `PyPortfolio/PyPortfolioOpt` | code lu | C | référence seulement | 66 | 15/7/8/12/10/7/4/3 | pypfopt/hierarchical_portfolio.py: HRPOpt.optimize, _raw_hrp_allocation | Comparaison HRP mesurée (L1 0,05–0,17) ; trois différences de conception documentées. 1.6.0 incompatible avec SciPy 1.18 (attribut privé retiré). |
| `polakowo/vectorbt` | licence seulement | E | rejeté | — | non noté | LICENSE.md | Apache-2.0 + Commons Clause (non OSI, revente interdite) : idées seulement, déjà réimplémentées (2026-12-03). |
| `nautechsystems/nautilus_trader` | licence seulement | E | rejeté | — | non noté | — | LGPL-3.0, Rust/Python, moteur d'exécution réelle : hors périmètre (aucun ordre réel) et licence à copyleft. |
| `tradingview/lightweight-charts` | paquet mesuré (taille, licence, dépendances) | B | paquet / outil amont | 81 | 17/12/14/13/9/9/4/3 | dist/lightweight-charts.standalone.production.js (200 Kio, 63 Kio gzip, dépendance fancy-canvas) | Candidat si un graphique en chandeliers devient nécessaire. Non intégré : les graphiques SVG actuels suffisent, budget de taille et politique zéro dépendance ; décision produit. |
| `leeoniya/uPlot` | paquet mesuré (taille, licence, dépendances) | B | paquet / outil amont | 81 | 16/13/12/13/10/10/3/4 | dist/uPlot.iife.min.js (51 Kio, aucune dépendance) | Alternative légère pour de longues séries temporelles. Non intégré (pas de besoin mesuré). |
| `gitleaks/gitleaks` | outil exécuté sur Méridien | A | paquet / outil amont | 91 | 17/18/14/14/10/9/4/5 | binaire release v8.30.1 (somme vérifiée) | Intégré à la CI (job secrets, historique complet) ; a trouvé l'incident de clé FMP. |
| `google/osv-scanner` | outil exécuté sur Méridien | A | paquet / outil amont | 87 | 16/16/14/14/10/9/4/4 | binaire release v2.7.1 (somme vérifiée), base OSV hors ligne | Exécuté : 0 vulnérabilité. Non ajouté à la CI (base hors ligne volumineuse ; npm audit couvre l'arbre de développement). |
| `semgrep/semgrep` | outil exécuté sur Méridien | B | paquet / outil amont | 80 | 16/14/14/13/7/8/4/4 | règles semgrep-rules/javascript (licence Semgrep Rules v1.0) | Exécuté : 3 défauts réels corrigés (GCM, ReDoS, recherche de prototype) + durcissement i18n. Non ajouté à la CI (licence des règles à relire pour un usage automatisé). |
| `microsoft/playwright` | outil exécuté sur Méridien | A | paquet / outil amont | 88 | 18/15/15/13/10/8/5/4 | préinstallé dans l'environnement | Utilisé pour tous les contrôles navigateur, dont le scénario multi-PC à deux contextes. |
| `dequelabs/axe-core` | outil exécuté sur Méridien | A | paquet / outil amont | 84 | 17/15/14/13/8/8/5/4 | axe.min.js injecté par Playwright (hors dépôt) | Contrôles WCAG 2.2 AA des écrans modifiés. MPL-2.0 : utilisé comme outil, non distribué. |
| `dubzzz/fast-check` | paquet mesuré (taille, licence, dépendances) | B | paquet / outil amont | 86 | 17/15/14/13/10/8/5/4 | npm 4.11.0 (dépendance pure-rand) | Recommandé en devDependency pour des tests par propriétés (parseurs, consolidation, statistiques). Non ajouté dans cette session (justification DEPENDENCIES.md à rédiger). |
| `yjs/yjs` | analyse d’adéquation sans lecture du code | E | rejeté | — | non noté | — | CRDT pour l'édition concurrente hors ligne : Méridien est auto-hébergé, état serveur faisant foi, conflits traités par réservation atomique (testé en multi-PC). Surdimensionné. |
| `microsoft/qlib` | évaluation de la session du 2026-12-03 | C | référence seulement | — | non noté | voir docs/REPO-EVALUATION-MATRIX.md §5 | Évalué le 2026-12-03 (idées réimplémentées). |
| `optuna/optuna` | évaluation de la session du 2026-12-03 | C | référence seulement | — | non noté | voir docs/REPO-EVALUATION-MATRIX.md §5 | Évalué le 2026-12-03 (successive halving réimplémenté). |

## A. Données financières et intelligence de marché

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [openbq-org/OpenBB](https://github.com/openbq-org/OpenBB) | Apache-2.0 (permissive) | 2026-11-29 | openbb-v5.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 1b | [OpenBB-finance/OpenBB](https://github.com/OpenBB-finance/OpenBB) | Apache-2.0 (permissive) | 2026-11-29 | openbb-v5.0.0 | C | Référence d'architecture pour la couche fournisseurs (modèles standard par type de donnée + extensions par fournisseur). Pile Python : non intégrable. L'URL du cahier (openbq-org) est une faute de frappe ; même commit HEAD que le dépôt officiel le 15/12, seule l'URL officielle est référencée. |
| 2 | [dgunning/edgartools](https://github.com/dgunning/edgartools) | MIT (permissive) | 2026-12-15 | v6.6.0 | B | Champs X0508 manquants ajoutés au parseur Form 4 de Méridien (migration 023). Aucun code copié (Python/pandas). |
| 3 | [LuxAlgo/market-trackers](https://github.com/LuxAlgo/market-trackers) | MIT (permissive) | 2026-09-24 | — | C | Titulaire et fourchette imprimée ajoutés aux déclarations d'élus (migration 024). Idée de confiance par méthode d'extraction notée pour la suite. |
| 4 | [LuxAlgo/market-trackers-data](https://github.com/LuxAlgo/market-trackers-data) | CC0-1.0 (permissive) | 2026-09-24 | — | D | Jeux de données CC0 dérivés de sources publiques ; utiles comme source secondaire, jamais à la place du document primaire. Non intégrés (pas de besoin couvert, provenance à recouper). |
| 5 | [kadoa-org/congress-trading-monitor](https://github.com/kadoa-org/congress-trading-monitor) | MIT (permissive) | 2026-12-15 | — | D | Arborescence seulement : application Vite et données JSON par déclarant. Pas d'inspection du code de normalisation. |
| 6 | [DMulajkar/Quantgress](https://github.com/DMulajkar/Quantgress) | MIT (permissive) | 2026-09-10 | — | C | Idée de lecture des fourchettes reprise (parseDisclosedRange) avec texte conservé. Scraping/OCR non repris (fiabilité et conditions d'accès). |
| 7 | [chris-jk/signalbot](https://github.com/chris-jk/signalbot) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-07-18 | — | E | AGPL-3.0 : aucune réutilisation de code. Non inspecté au-delà de la licence. |
| 8 | [ranaroussi/yfinance](https://github.com/ranaroussi/yfinance) | Apache-2.0 (permissive) | 2026-11-28 | 1.8.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 9 | [akfamily/akshare](https://github.com/akfamily/akshare) | MIT (permissive) | 2026-12-12 | v1.20.78 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## B. Recherche quantitative

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 10 | [microsoft/qlib](https://github.com/microsoft/qlib) | MIT (permissive) | 2026-12-07 | v0.9.8 | C | Évalué le 2026-12-03 (idées réimplémentées). |
| 11 | [AI4Finance-Foundation/FinRL](https://github.com/AI4Finance-Foundation/FinRL) | MIT (permissive) | 2026-12-15 | v0.3.8 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 12 | [AI4Finance-Foundation/FinRL-Trading](https://github.com/AI4Finance-Foundation/FinRL-Trading) | Apache-2.0 (permissive) | 2026-09-18 | v1.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 13 | [QuantConnect/Lean](https://github.com/QuantConnect/Lean) | Apache-2.0 (permissive) | 2026-12-15 | v2.4.0.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 14 | [nautechsystems/nautilus_trader](https://github.com/nautechsystems/nautilus_trader) | LGPL (copyleft faible) | 2026-12-15 | v1.231.0 | E | LGPL-3.0, Rust/Python, moteur d'exécution réelle : hors périmètre (aucun ordre réel) et licence à copyleft. |
| 15 | [polakowo/vectorbt](https://github.com/polakowo/vectorbt) | Commons-Clause + Apache-2.0 (source disponible / restrictions) | 2026-11-28 | v1.2.2 | E | Apache-2.0 + Commons Clause (non OSI, revente interdite) : idées seulement, déjà réimplémentées (2026-12-03). |
| 16 | [jesse-ai/jesse](https://github.com/jesse-ai/jesse) | MIT (permissive) | 2026-12-14 | v3.7.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 17 | [PyPortfolio/PyPortfolioOpt](https://github.com/PyPortfolio/PyPortfolioOpt) | MIT (permissive) | 2026-07-07 | v1.6.0 | C | Comparaison HRP mesurée (L1 0,05–0,17) ; trois différences de conception documentées. 1.6.0 incompatible avec SciPy 1.18 (attribut privé retiré). |
| 18 | [dcajasn/Riskfolio-Lib](https://github.com/dcajasn/Riskfolio-Lib) | BSD-3-Clause (permissive) | 2026-11-04 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 19 | [skfolio/skfolio](https://github.com/skfolio/skfolio) | BSD-3-Clause (permissive) | 2026-12-15 | v1.17.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 20 | [ranaroussi/quantstats](https://github.com/ranaroussi/quantstats) | Apache-2.0 (permissive) | 2026-11-02 | 0.063 | B | Implémentation de référence pour un test différentiel (tests/74) : égalité à 1e-9 sur 5 métriques, conventions CAGR/Sortino documentées. Pas de dépendance runtime. |
| 21 | [optuna/optuna](https://github.com/optuna/optuna) | MIT + BSD-3-Clause (permissive) | 2026-12-11 | v5.1.0 | C | Évalué le 2026-12-03 (successive halving réimplémenté). |
| 22 | [ray-project/ray](https://github.com/ray-project/ray) | Apache-2.0 + MIT + BSD-3-Clause (permissive) | 2026-12-15 | ray-2.61.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 23 | [MilesCranmer/PySR](https://github.com/MilesCranmer/PySR) | Apache-2.0 (permissive) | 2026-11-23 | v2.7.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 24 | [stefan-jansen/machine-learning-for-trading](https://github.com/stefan-jansen/machine-learning-for-trading) | MIT (permissive) | 2026-12-15 | v3.1.0-artifacts | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## C. NLP financier, IA, recherche documentaire

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 25 | [ProsusAI/finBERT](https://github.com/ProsusAI/finBERT) | Apache-2.0 (permissive) | 2026-10-12 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 26 | [AI4Finance-Foundation/FinGPT](https://github.com/AI4Finance-Foundation/FinGPT) | MIT (permissive) | 2026-12-15 | v1.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 27 | [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) | MIT (permissive) | 2026-12-15 | checkpoint==4.4.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 28 | [run-llama/llama_index](https://github.com/run-llama/llama_index) | MIT (permissive) | 2026-12-14 | v0.14.26 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 29 | [deepset-ai/haystack](https://github.com/deepset-ai/haystack) | Apache-2.0 (permissive) | 2026-12-15 | v3.6.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 30 | [BerriAI/litellm](https://github.com/BerriAI/litellm) | MIT (permissive) | 2026-12-15 | v1.113.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 31 | [qdrant/qdrant](https://github.com/qdrant/qdrant) | Apache-2.0 (permissive) | 2026-12-15 | v1.20.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 32 | [pgvector/pgvector](https://github.com/pgvector/pgvector) | PostgreSQL (permissive) | 2026-12-11 | v1.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## D. Frontend, design system, graphiques (initial)

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 33 | [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | MIT (permissive) | 2026-12-15 | shadcn@4.24.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 34 | [radix-ui/primitives](https://github.com/radix-ui/primitives) | MIT (permissive) | 2026-12-15 | 1.6.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 35 | [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss) | MIT (permissive) | 2026-12-09 | v4.3.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 36 | [TanStack/table](https://github.com/TanStack/table) | MIT (permissive) | 2026-12-07 | @tanstack/svelte-table@9.3.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 37 | [TanStack/query](https://github.com/TanStack/query) | MIT (permissive) | 2026-12-15 | @tanstack/svelte-query@6.4.10 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 38 | [TanStack/router](https://github.com/TanStack/router) | MIT (permissive) | 2026-12-15 | @tanstack/start-plugin-core@1.173.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 39 | [apache/echarts](https://github.com/apache/echarts) | Apache-2.0 (permissive) | 2026-12-16 | 6.1.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 40 | [tradingview/lightweight-charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0 (permissive) | 2026-12-15 | v5.4.0 | B | Candidat si un graphique en chandeliers devient nécessaire. Non intégré : les graphiques SVG actuels suffisent, budget de taille et politique zéro dépendance ; décision produit. |
| 41 | [plotly/plotly.js](https://github.com/plotly/plotly.js) | MIT (permissive) | 2026-12-15 | v4.3.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 42 | [d3/d3](https://github.com/d3/d3) | ISC (permissive) | 2026-12-12 | v7.9.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 43 | [motiondivision/motion](https://github.com/motiondivision/motion) | MIT (permissive) | 2026-12-15 | v15.0.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 44 | [greensock/GSAP](https://github.com/greensock/GSAP) | Standard 'no charge' license: https://gsap.com/standard-license. (non reconnue) | 2026-11-03 | 3.15.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 45 | [mrdoob/three.js](https://github.com/mrdoob/three.js) | MIT (permissive) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 46 | [pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber) | MIT (permissive) | 2026-12-04 | @react-three/test-renderer@11.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 47 | [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | MIT + ISC (permissive) | 2026-12-15 | 1.92.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## E. Backend, bases, ingénierie des données

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 48 | [fastapi/fastapi](https://github.com/fastapi/fastapi) | MIT (permissive) | 2026-12-15 | 0.168.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 49 | [pydantic/pydantic](https://github.com/pydantic/pydantic) | MIT (permissive) | 2026-12-14 | core-v2.50.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 50 | [sqlalchemy/sqlalchemy](https://github.com/sqlalchemy/sqlalchemy) | MIT (permissive) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 51 | [pola-rs/polars](https://github.com/pola-rs/polars) | MIT (permissive) | 2026-12-15 | py-2.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 52 | [duckdb/duckdb](https://github.com/duckdb/duckdb) | MIT (permissive) | 2026-12-15 | v2.0.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 53 | [ClickHouse/ClickHouse](https://github.com/ClickHouse/ClickHouse) | Apache-2.0 (permissive) | 2026-12-15 | v27.1.1.1-new | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 54 | [timescale/timescaledb](https://github.com/timescale/timescaledb) | Apache-2.0 + PostgreSQL (permissive) | 2026-12-10 | 2.32.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 55 | [kestra-io/kestra](https://github.com/kestra-io/kestra) | Apache-2.0 (permissive) | 2026-12-15 | v2.1.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 56 | [dagster-io/dagster](https://github.com/dagster-io/dagster) | Apache-2.0 (permissive) | 2026-12-15 | 2019.06.03 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 57 | [PrefectHQ/prefect](https://github.com/PrefectHQ/prefect) | Apache-2.0 (permissive) | 2026-12-13 | 3.9.8 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 58 | [airbytehq/airbyte](https://github.com/airbytehq/airbyte) | Elastic-2.0 (source disponible / restrictions) | 2026-12-15 | v2.0.0 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 59 | [dbt-labs/dbt-core](https://github.com/dbt-labs/dbt-core) | Apache-2.0 (permissive) | 2026-12-15 | v2.0.15-test-pypi | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## F. Sécurité, authentification

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 60 | [OWASP/ASVS](https://github.com/OWASP/ASVS) | CC-BY-SA (copyleft fort) | 2026-12-08 | v5.0.0_release | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 61 | [Infisical/infisical](https://github.com/Infisical/infisical) | MIT (permissive) | 2026-12-15 | v0.167.26 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 62 | [keycloak/keycloak](https://github.com/keycloak/keycloak) | Apache-2.0 (permissive) | 2026-12-15 | 26.8.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 63 | [better-auth/better-auth](https://github.com/better-auth/better-auth) | MIT (permissive) | 2026-12-16 | v1.7.30 | C | Patron de sessions serveur révocables réimplémenté sans dépendance (migration 022, /api/v1/auth/sessions*). |
| 64 | [casbin/casbin](https://github.com/casbin/casbin) | Apache-2.0 + MIT (permissive) | 2026-12-15 | v3.12.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 65 | [open-policy-agent/opa](https://github.com/open-policy-agent/opa) | Apache-2.0 (permissive) | 2026-12-15 | v1.23.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 66 | [gitleaks/gitleaks](https://github.com/gitleaks/gitleaks) | MIT (permissive) | 2026-10-23 | v8.30.1 | A | Intégré à la CI (job secrets, historique complet) ; a trouvé l'incident de clé FMP. |
| 67 | [semgrep/semgrep](https://github.com/semgrep/semgrep) | LGPL (copyleft faible) | 2026-12-10 | v1.189.0 | B | Exécuté : 3 défauts réels corrigés (GCM, ReDoS, recherche de prototype) + durcissement i18n. Non ajouté à la CI (licence des règles à relire pour un usage automatisé). |
| 68 | [aquasecurity/trivy](https://github.com/aquasecurity/trivy) | Apache-2.0 (permissive) | 2026-12-15 | v0.77.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 69 | [google/osv-scanner](https://github.com/google/osv-scanner) | Apache-2.0 (permissive) | 2026-12-16 | v2.7.1 | A | Exécuté : 0 vulnérabilité. Non ajouté à la CI (base hors ligne volumineuse ; npm audit couvre l'arbre de développement). |
| 70 | [anchore/syft](https://github.com/anchore/syft) | Apache-2.0 (permissive) | 2026-12-14 | v1.57.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 71 | [anchore/grype](https://github.com/anchore/grype) | Apache-2.0 (permissive) | 2026-12-15 | v0.122.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## G. Tests, performance, observabilité

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 72 | [microsoft/playwright](https://github.com/microsoft/playwright) | Apache-2.0 (permissive) | 2026-12-15 | v1.66.0 | A | Utilisé pour tous les contrôles navigateur, dont le scénario multi-PC à deux contextes. |
| 73 | [vitest-dev/vitest](https://github.com/vitest-dev/vitest) | MIT (permissive) | 2026-12-15 | v5.1.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 74 | [pytest-dev/pytest](https://github.com/pytest-dev/pytest) | MIT (permissive) | 2026-12-15 | 9.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 75 | [HypothesisWorks/hypothesis](https://github.com/HypothesisWorks/hypothesis) | MPL-2.0 (copyleft faible) | 2026-12-15 | v6.175.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 76 | [dequelabs/axe-core](https://github.com/dequelabs/axe-core) | MPL-2.0 + MIT + ISC (copyleft faible) | 2026-12-15 | v4.14.1 | A | Contrôles WCAG 2.2 AA des écrans modifiés. MPL-2.0 : utilisé comme outil, non distribué. |
| 77 | [GoogleChrome/lighthouse](https://github.com/GoogleChrome/lighthouse) | Apache-2.0 (permissive) | 2026-12-13 | v13.8.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 78 | [open-telemetry/opentelemetry-collector](https://github.com/open-telemetry/opentelemetry-collector) | Apache-2.0 (permissive) | 2026-12-15 | receiver/v1.73.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 79 | [prometheus/prometheus](https://github.com/prometheus/prometheus) | Apache-2.0 (permissive) | 2026-12-15 | v3.17.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 80 | [grafana/grafana](https://github.com/grafana/grafana) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | @grafana/ui@100.0.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |

## H. Obsidian

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 81 | [obsidianmd/obsidian-sample-plugin](https://github.com/obsidianmd/obsidian-sample-plugin) | ISC (permissive) | 2026-12-02 | 1.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 82 | [obsidianmd/obsidian-api](https://github.com/obsidianmd/obsidian-api) | MIT (permissive) | 2026-12-02 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## I. Index de découverte

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 83 | [WallStreetPete/awesome-open-source-trading](https://github.com/WallStreetPete/awesome-open-source-trading) | CC0-1.0 (permissive) | 2026-11-11 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 84 | [ernie55ernie/awesome-quant](https://github.com/ernie55ernie/awesome-quant) | CC0-1.0 (permissive) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 85 | [awesome-selfhosted/awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted) | CC-BY-SA (copyleft fort) | 2026-12-15 | 1.0.0 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |

## J. Frameworks frontend et build

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 86 | [vercel/next.js](https://github.com/vercel/next.js) | MIT (permissive) | 2026-12-15 | v16.5.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 87 | [remix-run/react-router](https://github.com/remix-run/react-router) | MIT (permissive) | 2026-12-15 | react-router@8.5.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 88 | [sveltejs/kit](https://github.com/sveltejs/kit) | MIT (permissive) | 2026-12-15 | @sveltejs/adapter-cloudflare@10.0.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 89 | [withastro/astro](https://github.com/withastro/astro) | MIT (permissive) | 2026-12-15 | @astrojs/cloudflare@15.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 90 | [vitejs/vite](https://github.com/vitejs/vite) | MIT (permissive) | 2026-12-15 | create-vite@9.4.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 91 | [vercel/turborepo](https://github.com/vercel/turborepo) | MIT (permissive) | 2026-12-15 | turbopack-20230209.01 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 92 | [nrwl/nx](https://github.com/nrwl/nx) | MIT (permissive) | 2026-12-15 | 24.1.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 93 | [pnpm/pnpm](https://github.com/pnpm/pnpm) | MIT (permissive) | 2026-12-15 | v12.29.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 94 | [biomejs/biome](https://github.com/biomejs/biome) | Apache-2.0 + MIT (permissive) | 2026-12-15 | @biomejs/js-api@6.1.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 95 | [storybookjs/storybook](https://github.com/storybookjs/storybook) | MIT (permissive) | 2026-12-15 | qa-plan-try/11.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## K. Composants et design systems

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 96 | [mantinedev/mantine](https://github.com/mantinedev/mantine) | MIT (permissive) | 2026-12-15 | 9.9.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 97 | [mui/material-ui](https://github.com/mui/material-ui) | MIT (permissive) | 2026-12-15 | v9.6.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 98 | [ant-design/ant-design](https://github.com/ant-design/ant-design) | MIT (permissive) | 2026-12-15 | 6.7.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 99 | [heroui-inc/heroui](https://github.com/heroui-inc/heroui) | Apache-2.0 (permissive) | 2026-12-09 | v3.2.9 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 100 | [cschroeter/park-ui](https://github.com/cschroeter/park-ui) | MIT (permissive) | 2026-12-15 | @park-ui/cli@1.0.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 101 | [magicuidesign/magicui](https://github.com/magicuidesign/magicui) | MIT (permissive) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 102 | [aceternity/ui](https://github.com/aceternity/ui) | non lue | — | — | E | Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée). |
| 103 | [origin-space/originui](https://github.com/origin-space/originui) | MIT (permissive) | 2026-12-04 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 104 | [tremorlabs/tremor](https://github.com/tremorlabs/tremor) | Apache-2.0 (permissive) | 2025-10-10 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 105 | [adobe/react-spectrum](https://github.com/adobe/react-spectrum) | Apache-2.0 + MIT + BSD-2-Clause (permissive) | 2026-12-15 | @react-spectrum/overlays@5.10.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 106 | [tailwindlabs/headlessui](https://github.com/tailwindlabs/headlessui) | MIT (permissive) | 2026-04-13 | @headlessui/react@v2.2.10 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 107 | [chakra-ui/ark](https://github.com/chakra-ui/ark) | MIT (permissive) | 2026-12-10 | @ark-ui/vue@5.40.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 108 | [chakra-ui/zag](https://github.com/chakra-ui/zag) | MIT (permissive) | 2026-12-15 | @zag-js/vue@1.49.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 109 | [react-hook-form/react-hook-form](https://github.com/react-hook-form/react-hook-form) | MIT (permissive) | 2026-12-15 | v7.93.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 110 | [colinhacks/zod](https://github.com/colinhacks/zod) | MIT (permissive) | 2026-12-14 | v4.6.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 111 | [ueberdosis/tiptap](https://github.com/ueberdosis/tiptap) | MIT (permissive) | 2026-12-15 | v3.35.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 112 | [facebook/lexical](https://github.com/facebook/lexical) | MIT (permissive) | 2026-12-15 | v0.54.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## L. Graphiques financiers

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 115 | [leeoniya/uPlot](https://github.com/leeoniya/uPlot) | MIT (permissive) | 2026-12-15 | 1.6.32 | B | Alternative légère pour de longues séries temporelles. Non intégré (pas de besoin mesuré). |
| 116 | [recharts/recharts](https://github.com/recharts/recharts) | MIT (permissive) | 2026-12-16 | v3.11.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 117 | [plouc/nivo](https://github.com/plouc/nivo) | MIT (permissive) | 2026-07-21 | v0.99.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 118 | [airbnb/visx](https://github.com/airbnb/visx) | MIT (permissive) | 2026-06-22 | v4.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 119 | [observablehq/plot](https://github.com/observablehq/plot) | ISC (permissive) | 2026-12-12 | v0.6.19 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 121 | [finos/perspective](https://github.com/finos/perspective) | Apache-2.0 (permissive) | 2026-12-13 | v5.13.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 122 | [highcharts/highcharts](https://github.com/highcharts/highcharts) | Proprietary/Commercial (source disponible / restrictions) | 2026-12-15 | v13.1.1 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 124 | [bokeh/bokeh](https://github.com/bokeh/bokeh) | BSD-3-Clause (permissive) | 2026-12-15 | 3.10.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 125 | [matplotlib/mplfinance](https://github.com/matplotlib/mplfinance) | UNRECOGNISED (non reconnue) | 2024-04-02 | v0.12.10b0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 126 | [@Lightning-Chart](https://github.com/Lightning-Chart) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 127 | [calvinkei/vibechart](https://github.com/calvinkei/vibechart) | MIT (permissive) | 2026-09-05 | v0.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## M. Animation et 3D

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 129 | [pmndrs/react-spring](https://github.com/pmndrs/react-spring) | MIT (permissive) | 2026-12-14 | v10.1.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 131 | [airbnb/lottie-web](https://github.com/airbnb/lottie-web) | MIT (permissive) | 2024-11-19 | v5.13.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 132 | [rive-app/rive](https://github.com/rive-app/rive) | non lue | — | — | E | Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée). |
| 133 | [theatre-js/theatre](https://github.com/theatre-js/theatre) | AGPL-3.0 + Apache-2.0 (copyleft réseau (AGPL)) | 2024-04-11 | 0.7.1 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 134 | [darkroomengineering/lenis](https://github.com/darkroomengineering/lenis) | MIT (permissive) | 2026-12-09 | v1.3.30 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 137 | [pmndrs/drei](https://github.com/pmndrs/drei) | MIT (permissive) | 2026-12-03 | v10.7.9 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 138 | [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) | Zlib (permissive) | 2026-11-01 | v6.39.6 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 139 | [oframe/ogl](https://github.com/oframe/ogl) | Unlicense (permissive) | 2025-04-13 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 140 | [pixijs/pixijs](https://github.com/pixijs/pixijs) | MIT (permissive) | 2026-12-10 | v8.23.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 141 | [rive-app/rive-react](https://github.com/rive-app/rive-react) | MIT (permissive) | 2026-12-14 | v4.44.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 142 | [formkit/auto-animate](https://github.com/formkit/auto-animate) | MIT (permissive) | 2026-11-24 | v0.11.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## N. Multi-PC, temps réel, synchronisation

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 143 | [yjs/yjs](https://github.com/yjs/yjs) | MIT (permissive) | 2026-12-14 | v14.0.0-9 | E | CRDT pour l'édition concurrente hors ligne : Méridien est auto-hébergé, état serveur faisant foi, conflits traités par réservation atomique (testé en multi-PC). Surdimensionné. |
| 144 | [ueberdosis/hocuspocus](https://github.com/ueberdosis/hocuspocus) | MIT (permissive) | 2026-12-15 | v4.10.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 145 | [automerge/automerge](https://github.com/automerge/automerge) | MIT (permissive) | 2026-12-15 | js/automerge-3.5.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 146 | [liveblocks/liveblocks](https://github.com/liveblocks/liveblocks) | UNRECOGNISED (non reconnue) | 2026-12-15 | v3.25.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 147 | [socketio/socket.io](https://github.com/socketio/socket.io) | MIT (permissive) | 2026-12-15 | engine.io@6.6.13 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 148 | [centrifugal/centrifugo](https://github.com/centrifugal/centrifugo) | Apache-2.0 (permissive) | 2026-12-15 | v6.10.6 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 149 | [nats-io/nats-server](https://github.com/nats-io/nats-server) | Apache-2.0 (permissive) | 2026-12-15 | v2.15.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 150 | [redis/redis](https://github.com/redis/redis) | SSPL-1.0 (source disponible / restrictions) | 2026-12-15 | 8.12.2 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 151 | [valkey-io/valkey](https://github.com/valkey-io/valkey) | BSD-3-Clause (permissive) | 2026-12-15 | 9.2.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 152 | [electric-sql/electric](https://github.com/electric-sql/electric) | Apache-2.0 (permissive) | 2026-10-06 | @electric-sql/experimental@6.0.28 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 153 | [pubkey/rxdb](https://github.com/pubkey/rxdb) | Apache-2.0 (permissive) | 2026-12-15 | 17.7.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 154 | [rocicorp/replicache](https://github.com/rocicorp/replicache) | NONE_FOUND (non reconnue) | 2022-04-21 | v10.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 155 | [partykit/partykit](https://github.com/partykit/partykit) | MIT (permissive) | 2026-10-09 | partysocket@1.1.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 156 | [supabase/realtime](https://github.com/supabase/realtime) | Apache-2.0 (permissive) | 2026-12-15 | v2.190.20 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 157 | [hasura/graphql-engine](https://github.com/hasura/graphql-engine) | Apache-2.0 + MIT (permissive) | 2026-12-15 | v2.51.10 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 158 | [appwrite/appwrite](https://github.com/appwrite/appwrite) | BSD-2-Clause (permissive) | 2026-12-15 | cl-14.6 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 159 | [pocketbase/pocketbase](https://github.com/pocketbase/pocketbase) | MIT (permissive) | 2026-10-26 | v0.40.6 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 160 | [dotnet/orleans](https://github.com/dotnet/orleans) | MIT (permissive) | 2026-12-08 | v10.4.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 161 | [temporalio/temporal](https://github.com/temporalio/temporal) | MIT (permissive) | 2026-12-15 | v1.34.0-170.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## O. Backend et API

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 162 | [nestjs/nest](https://github.com/nestjs/nest) | MIT (permissive) | 2026-12-15 | v12.7.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 163 | [honojs/hono](https://github.com/honojs/hono) | MIT (permissive) | 2026-12-14 | v5.0.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 164 | [trpc/trpc](https://github.com/trpc/trpc) | MIT (permissive) | 2026-12-13 | v11.36.15 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 165 | [graphql/graphql-spec](https://github.com/graphql/graphql-spec) | OWFa-1.0 (non reconnue) | 2026-11-13 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 166 | [apollographql/apollo-server](https://github.com/apollographql/apollo-server) | MIT (permissive) | 2026-12-14 | @apollo/server@6.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 167 | [grpc/grpc](https://github.com/grpc/grpc) | MPL-2.0 + Apache-2.0 + BSD-3-Clause (copyleft faible) | 2026-12-15 | v1.86.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 168 | [connectrpc/connect-es](https://github.com/connectrpc/connect-es) | Apache-2.0 (permissive) | 2026-12-15 | v2.4.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 169 | [hayes/pothos](https://github.com/hayes/pothos) | ISC (permissive) | 2026-12-01 | @pothos/plugin-prisma-utils@6.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 170 | [OpenAPITools/openapi-generator](https://github.com/OpenAPITools/openapi-generator) | Apache-2.0 (permissive) | 2026-12-15 | v7.28.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 171 | [orval-labs/orval](https://github.com/orval-labs/orval) | MIT (permissive) | 2026-12-15 | v8.53.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 172 | [bufbuild/buf](https://github.com/bufbuild/buf) | Apache-2.0 (permissive) | 2026-12-14 | v1.76.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## P. Bases, recherche, cache, stockage

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 173 | [postgres/postgres](https://github.com/postgres/postgres) | NONE_FOUND (non reconnue) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 174 | [cockroachdb/cockroach](https://github.com/cockroachdb/cockroach) | UNRECOGNISED (non reconnue) | 2026-12-02 | v26.2.14 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 175 | [pingcap/tidb](https://github.com/pingcap/tidb) | Apache-2.0 (permissive) | 2026-12-15 | v26.9.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 176 | [sqlite/sqlite](https://github.com/sqlite/sqlite) | UNRECOGNISED (non reconnue) | 2026-12-15 | version-3.55.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 178 | [dragonflydb/dragonfly](https://github.com/dragonflydb/dragonfly) | UNRECOGNISED (non reconnue) | 2026-12-15 | v2.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 179 | [meilisearch/meilisearch](https://github.com/meilisearch/meilisearch) | BUSL-1.1 + MIT (source disponible / restrictions) | 2026-12-14 | v1.60.1 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 180 | [opensearch-project/OpenSearch](https://github.com/opensearch-project/OpenSearch) | Apache-2.0 (permissive) | 2026-12-15 | 3.10.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 181 | [typesense/typesense](https://github.com/typesense/typesense) | GPL (copyleft fort) | 2026-12-14 | v30.2 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 182 | [apache/kafka](https://github.com/apache/kafka) | EPL + Apache-2.0 + CC0-1.0 (copyleft faible) | 2026-12-15 | 4.4.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 183 | [redpanda-data/redpanda](https://github.com/redpanda-data/redpanda) | UNRECOGNISED (non reconnue) | 2026-11-12 | v26.2.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 184 | [minio/minio](https://github.com/minio/minio) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-02-12 | — | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 185 | [seaweedfs/seaweedfs](https://github.com/seaweedfs/seaweedfs) | Apache-2.0 (permissive) | 2026-12-15 | 4.58 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 186 | [apache/opendal](https://github.com/apache/opendal) | Apache-2.0 (permissive) | 2026-12-15 | v0.60.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 187 | [superfly/litefs](https://github.com/superfly/litefs) | Apache-2.0 (permissive) | 2026-10-29 | v0.5.14 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## Q. Sécurité, identité, chaîne d’approvisionnement

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 188 | [OWASP/CheatSheetSeries](https://github.com/OWASP/CheatSheetSeries) | CC-BY-SA (copyleft fort) | 2026-12-15 | — | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 189 | [juice-shop/juice-shop](https://github.com/juice-shop/juice-shop) | MIT (permissive) | 2026-12-08 | v20.5.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 190 | [zaproxy/zaproxy](https://github.com/zaproxy/zaproxy) | Apache-2.0 (permissive) | 2026-12-14 | v2.17.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 191 | [projectdiscovery/nuclei](https://github.com/projectdiscovery/nuclei) | MIT (permissive) | 2026-12-14 | v3.11.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 193 | [github/codeql](https://github.com/github/codeql) | MIT (permissive) | 2026-12-15 | codeql-cli/v2.27.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 197 | [renovatebot/renovate](https://github.com/renovatebot/renovate) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | 45.38.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 198 | [dependabot/dependabot-core](https://github.com/dependabot/dependabot-core) | MIT (permissive) | 2026-12-15 | v0.409.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 199 | [getsops/sops](https://github.com/getsops/sops) | MPL-2.0 (copyleft faible) | 2026-12-14 | v3.13.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 201 | [openbao/openbao](https://github.com/openbao/openbao) | MPL-2.0 (copyleft faible) | 2026-12-11 | v2.7.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 203 | [goauthentik/authentik](https://github.com/goauthentik/authentik) | MIT (permissive) | 2026-12-15 | version/2026.11.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 204 | [zitadel/zitadel](https://github.com/zitadel/zitadel) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | v5.0.0-base | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 205 | [@ory](https://github.com/ory) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 206 | [openfga/openfga](https://github.com/openfga/openfga) | Apache-2.0 (permissive) | 2026-12-14 | v1.23.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 207 | [cerbos/cerbos](https://github.com/cerbos/cerbos) | Apache-2.0 + MIT + BSD-3-Clause (permissive) | 2026-12-11 | v0.58.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 209 | [falcosecurity/falco](https://github.com/falcosecurity/falco) | Apache-2.0 (permissive) | 2026-12-09 | agent/0.85.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 210 | [cilium/tetragon](https://github.com/cilium/tetragon) | Apache-2.0 (permissive) | 2026-12-15 | v1.8.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## R. Tâches et workflows

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 214 | [taskforcesh/bullmq](https://github.com/taskforcesh/bullmq) | MIT (permissive) | 2026-12-15 | v6.7.14 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 215 | [celery/celery](https://github.com/celery/celery) | BSD-2-Clause + CC-BY-SA (copyleft fort) | 2026-12-13 | v5.7.0b1 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 216 | [Bogdanp/dramatiq](https://github.com/Bogdanp/dramatiq) | LGPL (copyleft faible) | 2026-11-10 | v2.2.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 217 | [rq/rq](https://github.com/rq/rq) | BSD-2-Clause (permissive) | 2026-12-12 | v3.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 218 | [hatchet-dev/hatchet](https://github.com/hatchet-dev/hatchet) | MIT (permissive) | 2026-12-15 | py/2.1.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 219 | [windmill-labs/windmill](https://github.com/windmill-labs/windmill) | AGPL-3.0 + Apache-2.0 (copyleft réseau (AGPL)) | 2026-12-15 | v1.910.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 220 | [n8n-io/n8n](https://github.com/n8n-io/n8n) | Sustainable-Use-License (source disponible / restrictions) | 2026-12-15 | n8n@3.7.0 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 224 | [apache/airflow](https://github.com/apache/airflow) | Apache-2.0 (permissive) | 2026-12-15 | backport-providers-2021.3.17 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## S. DevOps et infrastructure

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 225 | [docker/compose](https://github.com/docker/compose) | Apache-2.0 (permissive) | 2026-12-15 | v5.8.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 226 | [containers/podman](https://github.com/containers/podman) | Apache-2.0 (permissive) | 2026-12-15 | v6.2.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 227 | [kubernetes/kubernetes](https://github.com/kubernetes/kubernetes) | Apache-2.0 (permissive) | 2026-12-09 | v1.37.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 228 | [k3s-io/k3s](https://github.com/k3s-io/k3s) | Apache-2.0 (permissive) | 2026-12-15 | v1.37.3+k3s1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 229 | [helm/helm](https://github.com/helm/helm) | Apache-2.0 (permissive) | 2026-12-15 | v4.3.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 230 | [argoproj/argo-cd](https://github.com/argoproj/argo-cd) | Apache-2.0 (permissive) | 2026-12-15 | v3.6.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 231 | [argoproj/argo-workflows](https://github.com/argoproj/argo-workflows) | Apache-2.0 (permissive) | 2026-12-15 | v4.1.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 232 | [fluxcd/flux2](https://github.com/fluxcd/flux2) | Apache-2.0 (permissive) | 2026-12-10 | v2.10.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 233 | [hashicorp/terraform](https://github.com/hashicorp/terraform) | BUSL-1.1 (source disponible / restrictions) | 2026-12-08 | v1.17.3 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 234 | [opentofu/opentofu](https://github.com/opentofu/opentofu) | MPL-2.0 (copyleft faible) | 2026-12-15 | v1.13.11 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 235 | [ansible/ansible](https://github.com/ansible/ansible) | GPL (copyleft fort) | 2026-12-11 | v2.22.1 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 236 | [caddyserver/caddy](https://github.com/caddyserver/caddy) | Apache-2.0 (permissive) | 2026-12-02 | v2.11.9 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 237 | [traefik/traefik](https://github.com/traefik/traefik) | MIT (permissive) | 2026-12-15 | v3.8.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 238 | [nginx/nginx](https://github.com/nginx/nginx) | BSD-2-Clause (permissive) | 2026-12-15 | release-1.31.11 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 239 | [dagger/dagger](https://github.com/dagger/dagger) | Apache-2.0 (permissive) | 2026-12-15 | v0.21.12 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 240 | [earthly/earthly](https://github.com/earthly/earthly) | MPL-2.0 (copyleft faible) | 2026-10-23 | v0.8.16 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## T. Observabilité

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 244 | [grafana/loki](https://github.com/grafana/loki) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | helm-loki-7.7.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 245 | [grafana/tempo](https://github.com/grafana/tempo) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | v3.1.2 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 246 | [jaegertracing/jaeger](https://github.com/jaegertracing/jaeger) | Apache-2.0 (permissive) | 2026-12-15 | v2.23.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 247 | [getsentry/sentry](https://github.com/getsentry/sentry) | FSL + Apache-2.0 (source disponible / restrictions) | 2026-12-15 | 26.12.0 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 248 | [glitchtip/glitchtip](https://github.com/glitchtip/glitchtip) | NONE_FOUND (non reconnue) | 2022-08-21 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 249 | [SigNoz/signoz](https://github.com/SigNoz/signoz) | MIT (permissive) | 2026-12-15 | v0.154.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 250 | [netdata/netdata](https://github.com/netdata/netdata) | GPL (copyleft fort) | 2026-12-15 | v2.13.0 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 251 | [hyperdxio/hyperdx](https://github.com/hyperdxio/hyperdx) | MIT (permissive) | 2026-12-15 | @hyperdx/otel-collector@2.49.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 252 | [grafana/k6](https://github.com/grafana/k6) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | v2.4.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 253 | [mcollina/autocannon](https://github.com/mcollina/autocannon) | MIT (permissive) | 2026-11-16 | v8.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 254 | [clinicjs/node-clinic](https://github.com/clinicjs/node-clinic) | MIT (permissive) | 2024-09-19 | v13.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## U. Tests et accessibilité

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 256 | [cypress-io/cypress](https://github.com/cypress-io/cypress) | MIT (permissive) | 2026-12-15 | v16.6.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 258 | [jestjs/jest](https://github.com/jestjs/jest) | MIT (permissive) | 2026-12-10 | v30.5.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 259 | [@testing-library](https://github.com/testing-library) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 260 | [mswjs/msw](https://github.com/mswjs/msw) | MIT (permissive) | 2026-12-15 | v3.0.11 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 261 | [pact-foundation/pact](https://github.com/pact-foundation/pact) | MIT (permissive) | 2026-10-23 | v2.1.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 264 | [pa11y/pa11y](https://github.com/pa11y/pa11y) | LGPL (copyleft faible) | 2026-11-01 | 10.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 266 | [chromaui/chromatic](https://github.com/chromaui/chromatic) | non lue | — | — | E | Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée). |
| 267 | [percy/percy](https://github.com/percy/percy) | non lue | — | — | E | Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée). |
| 268 | [storybookjs/test-runner](https://github.com/storybookjs/test-runner) | MIT (permissive) | 2026-11-18 | v0.26.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 270 | [dubzzz/fast-check](https://github.com/dubzzz/fast-check) | MIT (permissive) | 2026-12-15 | v4.11.0 | B | Recommandé en devDependency pour des tests par propriétés (parseurs, consolidation, statistiques). Non ajouté dans cette session (justification DEPENDENCIES.md à rédiger). |
| 271 | [schemathesis/schemathesis](https://github.com/schemathesis/schemathesis) | MIT (permissive) | 2026-12-14 | v4.36.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## V. Desktop et mobile

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 272 | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | Apache-2.0 + MIT (permissive) | 2026-12-15 | @tauri-apps/cli-cef-v3.0.0-cef.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 273 | [electron/electron](https://github.com/electron/electron) | MIT (permissive) | 2026-12-14 | v45.7.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 274 | [neutralinojs/neutralinojs](https://github.com/neutralinojs/neutralinojs) | Apache-2.0 + MIT + BSD-2-Clause + CC0-1.0 + Zlib (permissive) | 2026-11-30 | v6.11.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 275 | [ionic-team/capacitor](https://github.com/ionic-team/capacitor) | MIT (permissive) | 2026-12-14 | 9.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 276 | [facebook/react-native](https://github.com/facebook/react-native) | MIT (permissive) | 2026-12-15 | v0.89.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 277 | [expo/expo](https://github.com/expo/expo) | MIT (permissive) | 2026-12-15 | jest-expo@59.0.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 278 | [flutter/flutter](https://github.com/flutter/flutter) | BSD-3-Clause (permissive) | 2026-12-15 | 3.50.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 279 | [pwa-builder/PWABuilder](https://github.com/pwa-builder/PWABuilder) | MIT (permissive) | 2026-12-15 | 1.0.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 280 | [GoogleChrome/workbox](https://github.com/GoogleChrome/workbox) | MIT (permissive) | 2026-09-02 | v7.4.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## W. Documentation et connaissance

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 281 | [facebook/docusaurus](https://github.com/facebook/docusaurus) | MIT + CC-BY (permissive) | 2026-12-15 | v3.10.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 282 | [vuejs/vitepress](https://github.com/vuejs/vitepress) | MIT (permissive) | 2026-12-08 | v1.6.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 283 | [@mintlify](https://github.com/mintlify) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 284 | [mkdocs/mkdocs](https://github.com/mkdocs/mkdocs) | BSD-2-Clause (permissive) | 2025-10-20 | 1.6.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 285 | [squidfunk/mkdocs-material](https://github.com/squidfunk/mkdocs-material) | MIT (permissive) | 2026-12-15 | 9.8.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 286 | [mermaid-js/mermaid](https://github.com/mermaid-js/mermaid) | MIT (permissive) | 2026-12-15 | mermaid@12.4.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 287 | [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) | MIT (permissive) | 2026-12-15 | v0.18.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 288 | [tldraw/tldraw](https://github.com/tldraw/tldraw) | UNRECOGNISED (non reconnue) | 2026-12-11 | v5.7.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 289 | [xyflow/xyflow](https://github.com/xyflow/xyflow) | MIT (permissive) | 2026-12-10 | @xyflow/react@13.1.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 290 | [OAI/OpenAPI-Specification](https://github.com/OAI/OpenAPI-Specification) | Apache-2.0 (permissive) | 2026-10-18 | 3.2.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 291 | [backstage/backstage](https://github.com/backstage/backstage) | Apache-2.0 (permissive) | 2026-12-15 | release-2021-03-31.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 292 | [outline/outline](https://github.com/outline/outline) | BUSL-1.1 + Apache-2.0 (source disponible / restrictions) | 2026-12-15 | v1.13.0 | E | Code non réutilisable dans Méridien (licence source disponible / restrictions) ; usage éventuel comme outil séparé, non distribué. |
| 293 | [toeverything/AFFiNE](https://github.com/toeverything/AFFiNE) | MIT (permissive) | 2026-12-15 | v0.27.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 294 | [AppFlowy-IO/AppFlowy](https://github.com/AppFlowy-IO/AppFlowy) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-10-28 | 0.15.3 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |

## X. Extraction documentaire

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 295 | [Unstructured-IO/unstructured](https://github.com/Unstructured-IO/unstructured) | Apache-2.0 (permissive) | 2026-12-15 | opencv-4.12.0.88 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 296 | [docling-project/docling](https://github.com/docling-project/docling) | MIT (permissive) | 2026-12-15 | v2.159.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 297 | [apache/tika](https://github.com/apache/tika) | MPL-2.0 + EPL + Apache-2.0 + MIT + BSD-3-Clause (copyleft faible) | 2026-12-15 | 4.3.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 298 | [pymupdf/PyMuPDF](https://github.com/pymupdf/PyMuPDF) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-14 | internal-rf2.4.1 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 299 | [datalab-to/marker](https://github.com/datalab-to/marker) | Apache-2.0 (permissive) | 2026-12-15 | v2.2.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 300 | [tesseract-ocr/tesseract](https://github.com/tesseract-ocr/tesseract) | Apache-2.0 (permissive) | 2026-12-14 | 5.5.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 301 | [PaddlePaddle/PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | Apache-2.0 (permissive) | 2026-12-03 | v3.8.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 302 | [apache/solr](https://github.com/apache/solr) | Apache-2.0 + MIT + BSD-3-Clause (permissive) | 2026-12-15 | releases/solr/10.1.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## Y. Calcul scientifique

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 305 | [numpy/numpy](https://github.com/numpy/numpy) | BSD-3-Clause (permissive) | 2026-12-15 | v2.5.5 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 306 | [scipy/scipy](https://github.com/scipy/scipy) | BSD-3-Clause (permissive) | 2026-12-15 | v1.18.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 308 | [pandas-dev/pandas](https://github.com/pandas-dev/pandas) | BSD-3-Clause (permissive) | 2026-12-15 | v3.1.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 309 | [jax-ml/jax](https://github.com/jax-ml/jax) | Apache-2.0 (permissive) | 2026-12-15 | jax-v0.12.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 310 | [pytorch/pytorch](https://github.com/pytorch/pytorch) | Apache-2.0 + MIT + BSD-3-Clause (permissive) | 2026-12-15 | flight_5.3 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 311 | [scikit-learn/scikit-learn](https://github.com/scikit-learn/scikit-learn) | BSD-3-Clause (permissive) | 2026-12-15 | 1.10.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 312 | [dmlc/xgboost](https://github.com/dmlc/xgboost) | Apache-2.0 (permissive) | 2026-12-15 | v3.4.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 313 | [microsoft/LightGBM](https://github.com/microsoft/LightGBM) | MIT (permissive) | 2026-12-15 | v4.7.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 314 | [catboost/catboost](https://github.com/catboost/catboost) | Apache-2.0 (permissive) | 2026-12-15 | node-package-v1.27.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 315 | [statsmodels/statsmodels](https://github.com/statsmodels/statsmodels) | BSD-3-Clause (permissive) | 2026-12-15 | v0.15.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 316 | [bashtage/arch](https://github.com/bashtage/arch) | MIT (permissive) | 2026-12-14 | v9.0.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 317 | [sympy/sympy](https://github.com/sympy/sympy) | MIT + BSD-3-Clause (permissive) | 2026-12-14 | sympy-1.14.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 318 | [networkx/networkx](https://github.com/networkx/networkx) | BSD-3-Clause (permissive) | 2026-12-15 | networkx-3.7 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 319 | [igraph/igraph](https://github.com/igraph/igraph) | GPL (copyleft fort) | 2026-12-15 | 1.0.1 | E | Code non réutilisable dans Méridien (licence copyleft fort) ; usage éventuel comme outil séparé, non distribué. |
| 320 | [google/or-tools](https://github.com/google/or-tools) | Apache-2.0 + MIT (permissive) | 2026-12-15 | v9.15 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 321 | [cvxpy/cvxpy](https://github.com/cvxpy/cvxpy) | Apache-2.0 (permissive) | 2026-12-15 | v1.9.4 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 322 | [pymc-devs/pymc](https://github.com/pymc-devs/pymc) | Apache-2.0 + MIT (permissive) | 2026-12-12 | v6.5.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 323 | [arviz-devs/arviz](https://github.com/arviz-devs/arviz) | Apache-2.0 (permissive) | 2026-12-14 | v1.3.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 324 | [numba/numba](https://github.com/numba/numba) | MIT + BSD-3-Clause + ISC (permissive) | 2026-12-11 | 0.68.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 325 | [dask/dask](https://github.com/dask/dask) | BSD-3-Clause (permissive) | 2026-12-12 | 2026.11.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## Z. Feature flags et releases

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 327 | [Unleash/unleash](https://github.com/Unleash/unleash) | AGPL-3.0 (copyleft réseau (AGPL)) | 2026-12-15 | v8.4.0 | E | Code non réutilisable dans Méridien (licence copyleft réseau (AGPL)) ; usage éventuel comme outil séparé, non distribué. |
| 328 | [Flagsmith/flagsmith](https://github.com/Flagsmith/flagsmith) | BSD-3-Clause (permissive) | 2026-12-15 | v2.299.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 329 | [growthbook/growthbook](https://github.com/growthbook/growthbook) | MIT (permissive) | 2026-12-15 | v5.2.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 330 | [open-feature/spec](https://github.com/open-feature/spec) | Apache-2.0 (permissive) | 2026-12-14 | v0.9.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 331 | [@configcat](https://github.com/configcat) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 332 | [@launchdarkly](https://github.com/launchdarkly) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |
| 333 | [changesets/changesets](https://github.com/changesets/changesets) | MIT (permissive) | 2026-12-11 | @changesets/apply-release-plan@8.2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 334 | [googleapis/release-please](https://github.com/googleapis/release-please) | Apache-2.0 (permissive) | 2026-12-14 | v17.12.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 335 | [semantic-release/semantic-release](https://github.com/semantic-release/semantic-release) | MIT (permissive) | 2026-12-14 | v26.0.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 336 | [@open-feature](https://github.com/open-feature) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |

## AA. Internationalisation et formats

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 337 | [formatjs/formatjs](https://github.com/formatjs/formatjs) | NONE_FOUND (non reconnue) | 2026-12-15 | babel-plugin-formatjs@13.0.11 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 338 | [i18next/i18next](https://github.com/i18next/i18next) | MIT (permissive) | 2026-12-15 | v27.2.13 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 339 | [lingui/js-lingui](https://github.com/lingui/js-lingui) | MIT (permissive) | 2026-12-14 | v6.13.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 340 | [date-fns/date-fns](https://github.com/date-fns/date-fns) | NONE_FOUND (non reconnue) | 2026-10-24 | v4.4.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 341 | [moment/luxon](https://github.com/moment/luxon) | MIT (permissive) | 2026-08-09 | 3.7.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 342 | [iamkun/dayjs](https://github.com/iamkun/dayjs) | MIT (permissive) | 2026-12-15 | v1.11.23 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 343 | [js-temporal/temporal-polyfill](https://github.com/js-temporal/temporal-polyfill) | ISC (permissive) | 2026-09-22 | v0.5.1 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 344 | [dinerojs/dinero.js](https://github.com/dinerojs/dinero.js) | MIT (permissive) | 2026-07-06 | v2.0.2 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 345 | [tc39/ecma402](https://github.com/tc39/ecma402) | SEE LICENSE IN https://tc39.es/ecma402/#sec-copyright-and-software-license (non reconnue) | 2026-12-12 | 2.0 | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |

## AB. Index de découverte (suite)

| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |
| --- | --- | --- | --- | --- | --- | --- |
| 347 | [AI4Finance-Foundation/Awesome_AI4Finance](https://github.com/AI4Finance-Foundation/Awesome_AI4Finance) | MIT (permissive) | 2026-12-16 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 348 | [backblaze-labs/awesome-agent-infrastructure](https://github.com/backblaze-labs/awesome-agent-infrastructure) | CC0-1.0 (permissive) | 2026-11-30 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 349 | [awesome-llms-labs/awesome-rag](https://github.com/awesome-llms-labs/awesome-rag) | MIT (permissive) | 2026-09-30 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 353 | [awesome-design-systems/awesome-design-systems](https://github.com/awesome-design-systems/awesome-design-systems) | non lue | — | — | E | Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée). |
| 354 | [public-apis/public-apis](https://github.com/public-apis/public-apis) | MIT (permissive) | 2026-12-14 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 355 | [cncf/landscape](https://github.com/cncf/landscape) | Apache-2.0 (permissive) | 2026-12-15 | — | D | Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat). |
| 356 | [@OWASP](https://github.com/OWASP) | — | — | — | D | Organisation : chaque sous-dépôt est à évaluer séparément. |

