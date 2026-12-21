# Rapport TD-001 — Le signal directionnel bat-il le hasard ? (2026-12-21)

**Réponse courte : non.** Sur 10 ans de cours de 528 sociétés cotées à Paris, le sens de la médiane P50
de Méridien (hausse ou baisse par rapport au cours de référence) ne bat ni le hasard ni une règle
constante, aux trois horizons. La fourchette P10–P90, elle, est correctement calibrée.

Conséquence appliquée (ADR-019) : la prévision ne produit plus d'appel `acheter` ou `vendre` tant
qu'aucun signal directionnel n'a été validé. Seule la fourchette est publiée.

## 1. Protocole

| Élément | Valeur |
|---|---|
| Script | `scripts/experiment-signal.js --db data/meridien.db --horizons 30,90,180 --iterations 2000` |
| Résultat brut | `data/research-artifacts/direction-db-2026-12-21.json` (sha256 des données : `1735bd19…`) |
| Données | `quotes_daily` hors démonstration : 528 titres, 2016-12-19 → 2026-12-18, clôtures brutes |
| Ruptures | séries coupées à toute variation > ×2,5 en une séance (règle de production `BREAK_LOG_RETURN`) : 116 coupures, 565 séries |
| Point-in-time | chaque prévision n'utilise que les clôtures ≤ date d'émission (harnais `runForecastEvaluation`) |
| Dates | espacées d'un horizon (aucun chevauchement) : 76 dates à 30 j, 25 à 90 j, 12 à 180 j |
| Test du hasard | **exactitude équilibrée** (moyenne des rappels sur les issues haussières et baissières) : vaut 50 % pour toute règle constante ou aléatoire, quel que soit le taux de base |
| Règle triviale | meilleure règle constante choisie a posteriori sur l'échantillon (favorable à la règle triviale) |
| Incertitude | bootstrap par blocs de dates (2 000 tirages, graine fixe), IC à 95 % |

Modèles comparés (score composite seul varié, toutes choses égales par ailleurs) :

| Modèle | Rôle |
|---|---|
| `neutre_couv` | **modèle de production actuel** quand seules les cotations sont disponibles (ADR-013) |
| `neutre` | même modèle, couverture de signal 1 (référence du banc) |
| `momentum` | ancien tilt de momentum 30 séances, retiré de la production par ADR-013 |
| `momentum_couv1` | ce tilt à pleine force |

## 2. Résultats

### 2.1 Le modèle de production ne bat pas le hasard

| Horizon | Exactitude équilibrée | IC 95 % | Taux de réussite | Meilleure règle constante | Écart | IC 95 % |
|---|---|---|---|---|---|---|
| 30 j | 50,34 % | [49,77 ; 50,86] | 54,07 % | 54,29 % (toujours baissier) | −0,21 pt | [−0,97 ; +0,45] |
| 90 j | 50,24 % | [49,37 ; 50,98] | 55,93 % | 56,38 % | −0,45 pt | [−1,74 ; +0,53] |
| 180 j | 49,99 % | [48,84 ; 51,21] | 55,82 % | 56,64 % | −0,83 pt | [−3,56 ; +0,63] |

Le taux de réussite de 54 à 56 % est trompeur : le modèle annonce une baisse dans 94 à 95 % des cas
(32 447 appels baissiers sur 34 693 à 30 j ; 94,6 % à 90 j ; 93,9 % à 180 j). Ce n'est pas une prévision mais un effet mécanique : la
médiane d'une distribution log-normale (ou Student) est inférieure au cours de référence dès que la
dérive est faible devant la volatilité (`μ < σ²/2`). L'échantillon étant baissier (44 % de hausses à
30 j, cours bruts hors dividendes), « toujours baissier » fait aussi bien, et même un peu mieux.

### 2.2 Le tilt de momentum retiré par ADR-013 nuisait à 30 jours

| Horizon | Effet sur la direction (momentum − neutre_couv) | p (permutation par blocs) | Effet sur le score d'intervalle | p |
|---|---|---|---|---|
| 30 j | −2,3 pts | 0,022 | +0,19 (pire) | 0,024 |
| 90 j | −1,2 pt | 0,47 | −0,11 | 0,67 |
| 180 j | −1,0 pt | 0,55 | +0,18 | 0,84 |

ADR-013 est confirmé sur un échantillon indépendant (Paris, 10 ans, deux marchés baissiers) : le tilt
dégradait significativement la prévision à 30 jours.

### 2.3 Une piste, pas un résultat : classement relatif à 90 jours

L'IC de rang transversal du momentum 30 séances contre le rendement futur vaut **+0,044 à 90 jours**
(positif 80 % des dates, test de signe par blocs p = 0,008 sur 25 dates) et +0,058 à 180 jours
(p = 0,068, 12 dates) ; il est nul à 30 jours (−0,012, p = 0,21). C'est un signal de **classement**
entre titres, pas de direction absolue, cohérent avec la littérature sur le momentum transversal. Il
ne suffit pas : 25 dates, 12 tests effectués sur ce rapport, univers actuel (biais du survivant), test
non pré-enregistré. Il justifie un test pré-enregistré sur un univers point-in-time (ADR-013, critère 1),
pas une réactivation.

### 2.4 La fourchette P10–P90 est calibrée

Couverture observée de l'intervalle nominal à 80 % : 81,5 % (30 j), 80,6 % (90 j), 77,3 % (180 j)
pour `neutre` ; 83,7 / 82,9 / 79,7 % pour `neutre_couv`. La fourchette reste publiable ; sa légère
sous-couverture à 180 jours est cohérente avec TD-003/TD-006.

## 3. Correction apportée au script

`directionalSummary` lisait le sens de l'appel sur la capture du modèle `neutre` pour **tous** les
modèles : les exactitudes par sens des autres modèles (dont celles publiées en `docs/BENCHMARKS.md`
§7.8) mélangeaient deux modèles. Le sens est désormais lu sur l'enregistrement du modèle évalué
(`p50 > reference_price`). Les taux de réussite globaux et les tests de permutation n'étaient pas
affectés ; les exactitudes équilibrées par modèle de §7.8 doivent être relues à la lumière de ce rapport.

## 4. Décision (ADR-019)

1. **Retrait de l'appel directionnel** : `acheter`/`vendre` → `surveiller` avec motif explicite
   (`directional_gate` dans la recommandation), par défaut. Réactivable uniquement par
   `DIRECTIONAL_SIGNAL_VALIDATED=true`, adossé à un nouveau rapport qui satisfait le critère de sortie
   de TD-001 (IC par blocs de l'exactitude équilibrée excluant 50 %, données horodatées, sans fuite).
2. **Conservé** : P10–P90, confiance, scénarios, invalidation, couches d'information (descriptives).
3. **Registre public** : le taux de réussite directionnel est toujours présenté à côté de la meilleure
   règle constante et de l'exactitude équilibrée, jamais seul.

## 5. Limites

- Cours bruts (non ajustés des dividendes) : le taux de base haussier est sous-estimé d'environ le
  rendement du dividende ; cela n'affecte pas l'exactitude équilibrée, qui ne dépend pas du taux de base.
- Univers actuel : titres radiés absents (biais du survivant).
- Seules les cotations entrent dans le score évalué : les couches fondamentales, d'actualité et
  d'initiés n'ont pas d'historique horodaté en base et restent non validées (TD-001 reste ouvert pour elles).
- 12 et 25 dates à 180 et 90 jours : puissance limitée ; « ne bat pas le hasard » signifie « aucun
  effet détectable de plus de ~1 point », pas « effet nul prouvé ».
