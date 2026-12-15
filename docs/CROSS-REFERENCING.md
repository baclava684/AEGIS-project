# Info Trading — chronologie et co-occurrences

`src/engine/crossref.js`, `/cross-ref` et `/cross-ref/:ticker`, section dédiée dans
la fiche société. `GET /api/v1/cross-ref/:ticker?days=90&as_of=YYYY-MM-DD` ; outil MCP
`cross_reference_sources`, scope `read:data`.

## Règles

- Symbole exact, pas de rapprochement approximatif de noms.
- Dépôts SEC : disponibilité par date de dépôt, pas par date d’opération seule.
- Politique : uniquement opérations importées revues humainement avec ticker
  vérifié. Le catalogue de patrimoine/intérêts HATVP ne produit pas de lien boursier.
- Actualités : symbole dans le tableau JSON `tickers_json`, pas une sous-chaîne
  trouvée dans le texte. Les JSON malformés sont ignorés.
- Exclusion des données seed et de provenance legacy incertaine.
- Maximum 100 lignes par famille et indicateur explicite de troncature.
- Fenêtre 1–366 jours, dates futures rejetées en HTTP.
- Dates d’événement, dépôt/publication et collecte distinctes.

Le résultat contient une interprétation déterministe, non générée par IA :
`kind=descriptive_cooccurrence`, `predictive_score=null`, `causal_claim=false`,
`independent_sources_verified=false`. Un nombre de familles n’est pas une mesure
de fiabilité. Deux dépôts peuvent parler du même événement, deux articles copier
la même dépêche. Les amendements et co-déclarants ne sont pas consolidés.

## Pas de validation prédictive déguisée

Ce module n’ajoute aucun poids aux prévisions ou stratégies. Il n’est pas utilisé
comme dataset de backtest : dates de dépôt à la journée seulement, imports et
corrections connus a posteriori, pas de registre bitemporel immuable.
`as_of` filtre les dates des pièces, **pas** l’état de la base historiquement connu.
Le registre expérimental `evidence.js` n’est pas présenté comme certificateur de
ces documents. Les liens sources et empreintes conservées aident à la revue, mais
ne prouvent pas leur authenticité ni leur indépendance.
