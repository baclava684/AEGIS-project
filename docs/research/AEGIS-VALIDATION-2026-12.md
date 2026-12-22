# Étude de validation AEGIS — décembre 2026

Commande : `npm run research:validate` (17 s). Version `aegis-study-1.0.0`. Moteur de rejeu : `src/engine/simulation/`.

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
