# Déclarations politiques : périmètre, usage et exploitation

## Ce qui fonctionne

Migration 009, stockage transactionnel, recherche paginée, filtres pays/nature/titre/
nom/personne, page `/politique`, vues personne et liens vers le croisement.
Collecteur du **catalogue de documents HATVP**, import US humain protégé et audité,
job `ingest_political` le lundi à 06:40 dans le fuseau configuré.

HATVP publie des documents d’intérêts et de patrimoine. Nous n’en déduisons ni
achats, ni ventes, ni dates d’opérations, ni montants, ni correspondances ticker.
Les documents restent `record_kind=document`, avec les champs transactionnels null.
Le catalogue est normalisé selon les colonnes réellement consultées le 14/12/2026 :
`prenom`, `nom`, `qualite`, `type_document`, `date_publication`, `date_depot`,
`nom_fichier`, `url_dossier`, etc. Les fiches non publiées sont exclues.

## Sources consultées et décisions

- https://www.hatvp.fr/open-data/ : catalogue CSV et contenu XML, Licence Ouverte.
- https://www.hatvp.fr/livraison/opendata/liste.csv : en-tête et premières lignes
  consultés ; pas de collecte complète exécutée ni conservée pendant cette session.
- https://disclosures-clerk.house.gov/FinancialDisclosure : documents publics et
  archives annuelles ; les transactions sont dans les rapports, pas dans un flux JSON.
- https://efdsearch.senate.gov/search/home/ : accord préalable et restrictions
  explicites, notamment d’utilisation commerciale et de sollicitation.

**Décision : pas de scraper eFD acceptant des conditions au nom de l’utilisateur.**
Pas de contournement de CAPTCHA et pas d’extraction PDF présentée à tort comme
fiable. L’importateur US reçoit uniquement des lignes obtenues par accès licite,
vérifiées humainement. L’usage financier/commercial doit faire l’objet d’une
vérification juridique par l’exploitant ; la case d’attestation ne l’autorise pas.
Ce choix ne constitue pas une implémentation du scraping PDF House/Senate prévu
initialement. Cette partie est différée et explicitement non livrée.

## Configuration HATVP

```
ENABLE_LIVE_FETCH=true
ENABLE_POLITICAL_FETCH=true
```

Le deuxième réglage est **désactivé par défaut**, pour ne pas commencer une
collecte nominative sans choix de l’exploitant. Corps limité à 32 MB, timeout réseau,
sans redirection, circuit breaker et journalisation générique des échecs.
Le job se lance également via la console des jobs avec un administrateur.
Une réponse non conforme ne remplace pas le catalogue valide existant.

Un snapshot complet non vide désactive les références sorties du catalogue
(`is_current=0`) sans supprimer l’historique. Les lectures publiques montrent
uniquement les références courantes. La politique de purge/rétention de l’historique
reste à définir par l’exploitant ; aucune suppression destructive automatique.

## Import US

`POST /api/v1/political/import`, scope `admin:jobs`, clé ou session administrateur
avec anti-CSRF. 1 à 200 lignes, corps limité à 256 KiB, validation avant écriture,
transaction SQLite et événement `political_import` dans `audit_log` sans copie du
contenu personnel. Un accès `read:data` est insuffisant.

Objet transmis : `{ "records": [ ... ] }`. Le formulaire de `/politique` transmet
cet objet via la session existante de la console Admin. Pour chaque ligne :

| Champ | Règle |
|---|---|
| `source` | `house_clerk` ou `senate_efd` |
| `source_id` | identifiant stable document **et ligne**, 150 caractères maximum |
| `person_id`, `person_name`, `document_type` | chaînes requises, provenant de la pièce |
| `record_kind` | `document` ou `transaction` |
| `source_url` | HTTPS, hôte officiel correspondant, sans identifiants |
| `reviewed`, `lawful_access_confirmed` | booléens explicitement vrais |
| `filing_date` | date civile de dépôt requise |
| `publication_date` | date de publication si connue, sinon null |
| `transaction_date`, `transaction_type`, `asset_name` | requis pour une opération ; type purchase/sale/exchange/other |
| `ticker`, `ticker_verified` | symbole facultatif ; si fourni, confirmation humaine requise |
| `amount_min`, `amount_max` | bornes numériques indépendantes, éventuellement null, jamais de point médian inventé |
| `currency` | code ISO à trois lettres si connu, sinon null |

Un document sans lignes transactionnelles ne doit pas avoir de ticker, montant ou
date d’opération. La plateforme ne certifie pas la revue humaine :
`verification_status=human_reviewed`, jamais `verified_by_platform`.
Les dépôts et publications futurs sont rejetés. Empreinte SHA-256 de la ligne
normalisée pour identifier la provenance importée, pas une preuve de son authenticité.

## API et limites

- `GET /api/v1/political` → `{data,meta,coverage}` ; `limit` 1–200, `offset` ≥0,
  `country`, `kind`, `ticker`, `person_id`, `search`.
- `GET /api/v1/political/ticker/:ticker` et `/person/:person_id`, pagination identique.
- Outil MCP `list_political_disclosures`, scope `read:data`, appel audité.

Couverture US limitée aux imports. Pas de parsing PDF/OCR automatique, ni inventaire
annuel House, ni flux live US. Pas d’analyse du patrimoine détaillé ou du XML HATVP.
Pas de promesse de délai légal respecté ni d’exhaustivité. Identité des personnes
basée sur les identifiants source, pas de fusion floue par nom.

## Titulaire et fourchette imprimée (migration 024, 2026-12-16)

Comparaison avec `LuxAlgo/market-trackers` (MIT, commit `1ecfcca`, `packages/core/src/schema/congress-trade.ts`) et
`DMulajkar/Quantgress` (MIT, commit `49f7b13`, `schema.py : parse_amount`) :

- `owner_type` (`self`, `spouse`, `joint`, `dependent`) : distingue l'élu, son conjoint, la propriété conjointe et une
  personne à charge (exigence V7 §5.2). Non renseigné = `NULL` (inconnu), jamais supposé « élu ».
- `amount_range_text` : la fourchette exactement telle qu'imprimée. `parseDisclosedRange` (réimplémentation de l'idée
  de `parse_amount`) en tire les bornes ; une fourchette ouverte (« Over $50,000,000 », « $50,000,001 + ») garde une
  borne haute `NULL`. Jamais de point milieu ni de montant exact. Si des bornes sont aussi saisies, elles doivent
  correspondre au texte, sinon l'import est refusé.
- Un document (patrimoine, intérêts) ne peut porter ni titulaire d'opération ni fourchette.
- Interface : « Imprimé : … », « sans borne haute », pastille du titulaire.
Tests : `tests/39-political.test.js`.
