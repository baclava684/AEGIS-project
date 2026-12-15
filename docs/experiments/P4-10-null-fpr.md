# P4-10 — Taux de faux positifs du moteur de découverte (mondes nuls)

Date : 15 décembre 2026 · script `scripts/benchmark-null-fpr.js` (`npm run benchmark:null-fpr`).

## Protocole

- Panel synthétique **sans signal** (`syntheticPanel`, 16 symboles × 420 séances, `predictive: false`),
  une graine distincte par run (graines non utilisées par le banc de calibration).
- Pipeline complet inchangé : criblage → recherche (successive halving, budget 8) → validation
  indépendante (fenêtre disjointe, FDR Benjamini-Yekutieli α = 0,10, PSR, PBO, Reality Check p ≤ 0,10).
- Configuration identique au banc `benchmark:discovery` §6. **Aucun seuil modifié** avant ou après mesure.
- Faux positif de run : au moins un candidat « validé indépendamment » dans un monde nul (taux d'erreur
  par famille au niveau du run). IC exact de Clopper-Pearson 95 % ; Wilson donné pour comparaison.

## Résultats

| Configuration | Runs | Faux positifs | Taux | IC 95 % Clopper-Pearson | Détections statistiques (FDR + IC > 0) |
|---|---|---|---|---|---|
| Défaut (horizon 5, long-only), graines 1000–1299 | 300/300 | 5 | 1,67 % | [0,54 % ; 3,85 %] | 21/300 |
| « Matched » (horizon 1, long-short, coûts 3 + 1 pb), graines 2000–2299 | 300/300 | 9 | 3,00 % | [1,38 % ; 5,62 %] | 20/300 |

Données brutes par run : `null-fpr-default-2026-12-15.json` (3 travailleurs, 373 s) et
`null-fpr-matched-2026-12-15.json` (442 s). Les 5 runs faux positifs ont chacun **un** candidat validé, avec des p-values de Reality
Check entre 0,001 et 0,027 et un PBO de 0 ou 0,33.

## Constat annexe

En « matched », le run 2233 valide un faux positif alors que PBO et Reality Check valent `null` (non
calculés : désactivés sous 8 dates alignées). Le validateur (`src/engine/discovery/engine.js`, contrôles
`pbo_ok` et `reality_check`) traite un contrôle **absent comme réussi**. Ce comportement n'a pas été modifié
(il relève d'une décision méthodologique, à trancher avant toute campagne réelle) ; il est consigné dans
`TASK_BACKLOG.md`.

## Option `requireComputableChecks` : mesure appariée (mêmes graines)

| Monde (config. « matched ») | Mode historique | Mode strict | Différence |
|---|---|---|---|
| Nul, graines 2000–2299 | 9/300 = 3,00 % [1,38 % ; 5,62 %] | 8/300 = 2,67 % [1,16 % ; 5,19 %] | −1 faux positif : graine 2233, seul cas à PBO/RC non calculables ; les 8 autres identiques |
| Signal injecté, graines 3000–3099 | 68/100 = 68,0 % [57,9 % ; 77,0 %] | 68/100 = 68,0 % [57,9 % ; 77,0 %] | 0 : mêmes 68 graines détectées |

Fichiers : `null-fpr-matched-strict-2026-12-15.json`, `signal-power-matched-2026-12-15.json`,
`signal-power-matched-strict-2026-12-15.json`. Les détections statistiques (FDR + IC > 0) sont 100/100 dans le
monde avec signal : l'écart avec 68 % vient des autres contrôles (PSR, PBO, Reality Check, Sharpe après coûts).

**Recommandation** : activer `requireComputableChecks` par défaut. Dans cette mesure, il retire un faux positif
sans perdre aucune détection. Limite : un seul cas concerné sur 300 ; l'effet réel dépendra de la fréquence des
fenêtres trop courtes sur données réelles. Activer l'option modifie l'empreinte de protocole (les nouveaux runs
réévaluent leurs candidats ; les anciens restent stockés).

**Décision (15 décembre 2026, utilisateur)** : option activée par défaut dans le moteur
(`requireComputableChecks: true`). Le script reproduit l'ancien comportement avec `--historical`.
Une campagne plus large est ensuite lancée pour confirmer l'effet (section suivante).

## Campagne élargie (C), appariée — après la décision

| Monde (config. « matched ») | Mode strict (défaut) | Mode historique | Graines différentes |
|---|---|---|---|
| Nul, graines 10000–10999 | 23/1 000 = 2,30 % [1,46 % ; 3,43 %] | 23/1 000 = 2,30 % [1,46 % ; 3,43 %] | aucune |
| Signal injecté, graines 30000–30299 | 215/300 = 71,7 % [66,2 % ; 76,7 %] | 215/300 = 71,7 % [66,2 % ; 76,7 %] | aucune |

Fichiers : `c-null-strict-1000.json`, `c-null-historical-1000.json`, `c-signal-strict-300.json`,
`c-signal-historical-300.json`.

**Lecture honnête** : sur 1 300 runs supplémentaires, aucun cas de PBO / Reality Check non calculable ne s'est produit ;
les deux modes donnent exactement les mêmes décisions. L'effet vu à 300 runs (un faux positif retiré) correspond donc à
une situation rare, pas à un gain de taux mesurable. Le mode strict ne coûte aucune détection dans ces mesures et
reste un garde-fou pour les fenêtres de validation courtes (fréquentes sur données réelles peu profondes) ; il n'est
pas présenté comme une amélioration chiffrée. Le taux de faux positifs en configuration « matched » est estimé à
2,30 % [1,46 % ; 3,43 %], sous le niveau nominal α = 0,10.

## Re-mesure après la correction du PBO (P4-12) — 15/12/2026

Mêmes graines que la campagne élargie (nuls 10000–10999, signal 30000–30299), mode strict, PBO corrigé
(toutes les C(S, S/2) combinaisons) :

| Monde | Avant correction | Après correction | Graines différentes |
| --- | --- | --- | --- |
| Nul (1 000 runs) | 23/1000 = 2,30 % [1,46 ; 3,43] | 23/1000 = 2,30 % [1,46 ; 3,43] | 0 |
| Signal (300 runs) | 215/300 = 71,67 % [66,20 ; 76,70] | 215/300 = 71,67 % [66,20 ; 76,70] | 0 |

Le PBO est identique sur les 1 300 runs : avec 3 finalistes au plus, l'énumération partielle et l'énumération
complète donnent la même proportion. La correction compte pour les campagnes à plus de finalistes, pas pour celle-ci.
Fichiers : `d-null-strict-pbofix-1000.json`, `d-signal-strict-pbofix-300.json`.

**Ordre d'insertion (correctif P4-9 du même jour).** `listExperiments` triait par horodatage à la milliseconde puis
par identifiant haché : deux écritures dans la même milliseconde changeaient d'ordre selon le temps d'exécution.
Après passage à l'ordre d'insertion, 100 graines nulles relancées (10000–10099) donnent des résultats identiques
champ par champ à la campagne ci-dessus : les chiffres publiés ne sont pas affectés.

## Lecture

- Le précédent constat « 0 faux positif sur 8 runs » était compatible avec ce taux : 8 runs ne
  permettaient pas de le voir. Le taux **n'est pas nul**.
- La configuration « matched », utilisée pour détecter le signal injecté du banc, a un taux plus élevé
  (3,00 %, borne haute 5,62 %) ; les intervalles se recouvrent, l'écart n'est pas établi.
- Les deux restent sous le niveau nominal des tests (α = 0,10) : le protocole est conservateur dans ce cadre,
  sans être sans erreur. Une validation isolée dans des données réelles doit donc rester présentée comme
  une hypothèse à confirmer, jamais comme une découverte acquise.
- Portée : ce générateur synthétique et cette configuration uniquement ; aucune généralisation au marché.

## Reproduire

```bash
node scripts/benchmark-null-fpr.js --runs 300 --concurrency 3 --config default --seed-base 1000 --out docs/experiments/null-fpr-default-2026-12-15.json
```

```bash
node scripts/benchmark-null-fpr.js --runs 300 --concurrency 3 --config matched --seed-base 2000 --out docs/experiments/null-fpr-matched-2026-12-15.json
```
