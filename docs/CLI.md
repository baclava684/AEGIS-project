# CLI `meridien`

Consultation et scripts depuis un terminal, **en lecture seule** sur la base locale : aucune écriture, aucun
appel réseau, aucun ordre. Logique : `src/cli/meridien.js` (tests : `tests/115-cli.test.js`) ; exécutable :
`bin/meridien.js` (déclaré dans `package.json` → `bin`).

Les opérations d'exploitation qui écrivent (sauvegarde, restauration différée, import, purge, études) se lancent
depuis l'application, page `/operations` (voir `RUNBOOK.md`, section 4).

```bash
npm run cli -- status
```

```bash
npx meridien forecasts --ticker MC.PA --format csv > previsions-mc.csv
```

| Commande | Contenu | Formats |
|---|---|---|
| `status` | Base, sociétés, cours réels et dernière séance, prévisions, jobs en difficulté (dernière exécution), snapshots SQLite | `table`, `json` |
| `forecasts [--ticker T] [--status open\|resolved] [--limit N]` | Prévisions publiées (démonstration exclue) : P10/P50/P90, résultat, dans la bande | `table`, `json`, `csv`, `excel` |
| `track-record` | Registre public : couverture P10–P90, sens correct à côté de la règle constante et de l'exactitude équilibrée, empreinte du registre | `table`, `json` |
| `company <TICKER>` | Dernière clôture attestée, prévisions ouvertes, prochain dividende, dernière publication AMF | `table`, `json` |
| `ask "<texte>"` | Assistant de recherche déterministe (`buildProposal`) : titres et secteurs reconnus, données disponibles, éléments manquants, actions proposées **non exécutées**, fiche des titres cités | `table`, `json` |
| `report [--week AAAA-Www]` | Rapport hebdomadaire publié (dernier par défaut) | `markdown`, `json` |

Options communes : `--db <chemin>` (défaut `DB_PATH` puis `./data/meridien.db`), `--format`, `--version`, `help`.
Codes de sortie : `0` succès, `1` erreur d'exécution (base absente, titre inconnu…), `2` usage invalide.

Limites : `ask` ne répond pas à des questions libres (aucun LLM n'est appelé) ; il analyse une idée par mots-clés
comme l'assistant du terminal. Les nombres de la sortie `table` sont au format français ; utiliser `json` ou `csv`
pour les traiter dans un script. Aucune sortie n'est un conseil en investissement.
