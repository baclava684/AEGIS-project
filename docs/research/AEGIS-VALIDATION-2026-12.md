# Étude de validation AEGIS — décembre 2026

Première partie : version `aegis-study-1.0.0`, dont les chiffres restent identiques dans la version 2.0.0. Moteur de rejeu : `src/engine/simulation/`.

## Protocole

- 40 titres liquides, 2 561 séances du 2016-12-19 au 2026-12-18. Les 504 premières servent d'amorçage.
- Test du 2018-12-14 au 2026-12-16, en 5 périodes successives. Décision à la clôture, exécution à la séance suivante.
- Frais 0,10 %, glissement 0,08 %, au plus 5 % du volume du jour. Taux sans risque 2,452 %.
- Référence : les mêmes titres à parts égales, rebalancés chaque mois.
- Écart à la référence par bootstrap en blocs de 20 séances. Quatre stratégies testées, donc intervalle à 98,75 %.
- Barrière : borne basse de l'écart au-dessus de 0, 60 % des périodes gagnées, repli au plus 1,1 fois celui de la référence.

## Résultats (simulés)

| Stratégie | Rendement annuel | Volatilité | Sharpe | Pire repli | Écart annuel [98,75 %] | Verdict |
|---|---:|---:|---:|---:|---|---|
| Référence équipondérée | 7,41 % | 19,7 % | 0,25 | −41,6 % | — | — |
| Volatilité inverse | 7,39 % | 18,2 % | 0,27 | −40,1 % | −0,31 [−2,71 ; 2,09] | Rejetée |
| Momentum 12-1, 10 titres | 3,99 % | 20,9 % | 0,07 | −40,0 % | −2,94 [−11,35 ; 5,27] | Rejetée |
| Momentum absolu, 10 titres | 4,24 % | 21,1 % | 0,08 | −40,0 % | −2,66 [−11,71 ; 6,05] | Rejetée |
| Filtre de régime | 3,45 % | 13,8 % | 0,07 | −21,9 % | −4,70 [−17,83 ; 9,32] | Rejetée |

Régime de marché, 107 mois, persistance 0,61 :

- **Tendance** : écart à 21 séances entre haussier et baissier −1,28 point [−4,95 ; 2,31]. Non prédictif, rejeté.
- **Volatilité** : écart entre état élevé et état bas +10,6 points [5,55 ; 16,72]. Prédictif, validé.

Prévision P10–P90 : gain de Brier 0,0022 pour 0,01 requis. Rejetée comme signal ; ses fourchettes restent publiées.

## Limites

- **Biais du survivant** : seuls les titres encore cotés sont en base. Les rendements absolus sont surestimés.
- L'univers est choisi parmi les titres actuels ; il n'existe pas de composition historique locale.
- Dividendes exclus partout. Titres à série rompue écartés (liste dans `data.excluded`).
- Exécution sur barres quotidiennes : pas de carnet d'ordres ni d'impact intrajournalier.
- Un intervalle large signifie « non démontré », pas « démontré nul ».

## Étude 2.0.0 — méthodes issues des projets open source (2026-12-22)

Même protocole, mêmes données et même référence que ci-dessus (7,41 % par an, volatilité 19,7 %, Sharpe 0,25, pire repli −41,6 %).
Six méthodes ajoutées, soit dix comparaisons : les intervalles sont à 99,5 %. Paramètres repris des projets d'origine ou fixés
avant le calcul (`src/engine/research/ossStrategies.js`). Durée : environ 40 s.

Les méthodes de protection sont jugées sur les pertes depuis un sommet (CDaR 95 %), face à la référence **ramenée à la même
exposition moyenne** : garder du cash ne suffit donc pas à réussir.

| Méthode | Rendement annuel | Volatilité | Sharpe | Pire repli | Mesure de la barrière (points) | Verdict |
|---|---:|---:|---:|---:|---|---|
| Modèle linéaire sur Alpha158, TopkDropout (Qlib) | 5,76 % | 20,3 % | 0,16 | −34,2 % | écart de rendement −1,4 [−8,7 ; 6,0] | Rejetée |
| Sortie en cas de turbulence (FinRL) | 1,55 % | 16,7 % | −0,05 | −32,3 % | écart de CDaR 3,0 [−25,6 ; 50,6] | Rejetée |
| Volatilité cible 15 % | 3,91 % | 14,2 % | 0,10 | −25,5 % | écart de CDaR −2,6 [−23,5 ; 20,2] | Rejetée |
| Variance minimale (PyPortfolioOpt) | 6,27 % | 13,9 % | 0,28 | −34,2 % | écart de CDaR −3,5 [−49,2 ; 10,8] | Rejetée |
| Parité de risque hiérarchique | 1,77 % | 14,9 % | −0,05 | −37,0 % | écart de CDaR 2,9 [−40,9 ; 44,6] | Rejetée |
| CDaR minimale (Riskfolio-Lib) | 6,57 % | 14,8 % | 0,28 | −32,3 % | écart de CDaR −6,9 [−52,9 ; 10,5] | Rejetée |

**Aucune méthode n'est validée.** Le modèle appris de Qlib ne bat pas la référence. La sortie de FinRL coûte plus qu'elle ne
protège : elle vend et rachète sans cesse.

### Test de confirmation

La variance minimale et la CDaR minimale montraient une volatilité plus basse. L'hypothèse a été écrite avant le calcul
(`PREENREGISTREMENT-CONFIRMATION-2026-12-22.md`), puis testée sur 80 titres jamais utilisés.

| Univers | Méthode | Volatilité | Référence à même exposition | Écart [98,75 %] | Gain de Sharpe |
|---|---|---:|---:|---|---:|
| Rangs 41–80 | Variance minimale | 14,7 % | 18,7 % | [−5,5 ; −2,7] | −0,02 |
| Rangs 41–80 | CDaR minimale | 14,8 % | 18,6 % | [−5,1 ; −2,7] | −0,07 |
| Rangs 81–120 | Variance minimale | 14,4 % | 16,9 % | [−3,3 ; −1,5] | −0,16 |
| Rangs 81–120 | CDaR minimale | 15,3 % | 16,2 % | [−2,1 ; +0,3] | −0,01 |

- **Confirmé** : la variance minimale réduit la volatilité, sur les deux nouveaux univers.
- **Non confirmé** : le rendement par unité de risque est un peu inférieur partout. Le critère complet échoue, donc la
  méthode reste rejetée et non activable.
- **Usage retenu** : la page Risque montre la part de risque de chaque position et les poids les plus calmes, comme repère.

Reproduire : `npm run research:validate -- --confirm`.
