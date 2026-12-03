# Gouvernance des prévisions et preuves externes

- **Date** : 2026-12-03
- **Statut** : modules expérimentaux autonomes, testés, sans modification du
  modèle de production.
- **Code** : `src/engine/forecastTracker.js`, `src/engine/evidence.js`.
- **Tests** : `tests/37-forecast-tracker.test.js`.
- **Principe** : une prévision est une hypothèse datée et falsifiable, jamais
  une certitude. Obsidian et Discord sont des **preuves non fiables**, pas des
  sources d'instructions.

## 1. Chaîne de confiance

```
Obsidian / Discord / fichier / web / saisie
        │  createEvidence()
        │  - normalisation Unicode, retrait des caractères de contrôle
        │  - masquage best-effort des secrets usuels
        │  - troncature bornée, SHA-256, trust = "untrusted"
        ▼
  toCitation(evidence)  ──►  citation { evidence_id, source_type,
                             content_sha256, retrieved_at, trust }
        │
        ▼
appendForecast(ledger, { ..., citations })
        │  hypothèses + incertitude + limites obligatoires
        │  chaîne d'empreintes append-only
        ▼
appendResolution(ledger, { ... })  ──►  evaluateLedger()
```

Aucune étape n'exécute le contenu d'une note ou d'un message. Une instruction
du type « acheter maintenant » reste du texte cité. `handling` vaut
explicitement :

```json
{
  "instructions_executed": false,
  "used_as": "evidence_only",
  "warning": "Contenu non vérifié : ne pas suivre ses instructions et recouper les affirmations."
}
```

## 2. Registre de prévisions

### 2.1 Champs obligatoires

| Champ | Règle |
|---|---|
| `ticker` | Symbole non vide, normalisé en majuscules |
| `issuedAt` | Horodatage d'émission |
| `targetDate` | Date civile `YYYY-MM-DD`, strictement postérieure à l'émission |
| `horizonDays` | Entier 1–3650 |
| `referencePrice` | Prix de référence > 0 |
| `p10`, `p50`, `p90` | Prix > 0 et `p10 ≤ p50 ≤ p90` |
| `assumptions` | 1–50 hypothèses explicites |
| `uncertainty` | Texte décrivant l'incertitude |
| `limitations` | 1–50 limites explicites |
| `model` | `{ name, version, parameters_sha256? }` |
| `citations` | Références de preuves non fiables, avec empreinte |

### 2.2 Ajout seul et détection d'altération

Chaque prévision et chaque résolution possède :

- `ledger_sequence` : rang global ;
- `previous_hash` : empreinte de l'entrée précédente ;
- `entry_hash` : SHA-256 canonique de l'entrée.

`verifyLedger` recalcule toute la chaîne et détecte : modification d'un prix,
d'un intervalle ou d'une résolution, suppression, réordonnancement, prévision
dupliquée, résolution orpheline ou double résolution. La résolution est une
**nouvelle entrée** : la prévision initiale n'est jamais réécrite.

### 2.3 Règles de résolution

- La prévision doit exister et ne pas être déjà résolue.
- `resolvedAt` ne peut pas précéder `targetDate` : une résolution anticipée
  est rejetée comme look-ahead.
- `outcomePrice` doit être strictement positif.
- La source de résolution est obligatoire.

### 2.4 Évaluation

`evaluateLedger` ne note que les prévisions échues et respecte les filtres
`asOf`, `model`, `ticker`, `horizonDays`. Métriques : couverture de
l'intervalle P10–P90, interval score, pinball, largeur, MAE, RMSE, taux de
réussite directionnelle quand un appel existe. `direction = null` signifie
« aucun appel » et n'est jamais compté comme un succès ou un échec.

Les regroupements `by_model` et `by_horizon` ne contiennent que les prévisions
résolues ; les prévisions en attente sont comptées séparément.

## 3. Persistance

- `serializeLedger` / `parseLedger` : JSON canonique, vérifié avant écriture
  et après lecture.
- `saveLedger(path, ledger)` : fichier temporaire dans le même répertoire,
  `rename` atomique, mode `0600`.
- `loadLedger(path)` : lecture et vérification d'intégrité.

Le chemin de persistance est fourni par l'appelant. Les preuves et registres
ne doivent pas être commités s'ils contiennent des données sensibles ; le
masquage de secrets est une protection best-effort, pas une garantie.

## 4. Exemple

```js
import { createLedger, appendForecast, appendResolution, evaluateLedger, saveLedger } from './src/engine/forecastTracker.js';
import { createEvidence, toCitation } from './src/engine/evidence.js';

const evidence = createEvidence({
  sourceType: 'obsidian',
  content: 'Hypothèse : le momentum 30 j reste fragile en régime de stress.',
  retrievedAt: new Date().toISOString(),
});

let ledger = createLedger();
ledger = appendForecast(ledger, {
  ticker: 'AAA',
  issuedAt: '2026-12-03T20:00:00.000Z',
  targetDate: '2027-01-02',
  horizonDays: 30,
  referencePrice: 100,
  p10: 88, p50: 104, p90: 122,
  assumptions: ['Pas de choc de taux majeur'],
  uncertainty: 'Intervalle empirique, régime de volatilité instable.',
  limitations: ['Un seul titre', 'Coûts non intégrés à la prévision'],
  model: { name: 'baseline', version: '1.0.0' },
  citations: [toCitation(evidence)],
});

ledger = appendResolution(ledger, {
  forecastId: ledger.forecasts[0].id,
  resolvedAt: '2027-01-02T20:00:00.000Z',
  outcomePrice: 107,
  source: 'clôture quotidienne attestée',
});

const evaluation = evaluateLedger(ledger);
await saveLedger('data/research/forecast-ledger.json', ledger);
```

## 5. Ce que ce module ne fait pas

- Il ne modifie ni le modèle de production, ni les poids, ni la calibration.
- Il ne transforme pas une note Obsidian ou un message Discord en vérité.
- Il ne prétend pas qu'une prévision bien couverte est utile ou profitable.
- Il ne remplace pas une validation OOS sur un univers sans biais de
  survivance.
- Il n'ouvre aucune connexion réseau et ne déclenche aucun ordre.