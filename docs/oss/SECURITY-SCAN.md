# Analyse de sécurité outillée — 15 décembre 2026

Outils open source exécutés réellement sur le dépôt (branche `claude/busy-feynman-s2s2c5`), hors runtime :
aucun n'est une dépendance de Méridien.

| Outil | Version | Licence | Obtention | Portée |
| --- | --- | --- | --- | --- |
| gitleaks | 8.30.1 | MIT | binaire officiel GitHub, SHA-256 vérifié contre `gitleaks_8.30.1_checksums.txt` | historique Git (123 commits, `git` complet) et arbre de travail (`dir`) |
| osv-scanner | 2.7.1 | Apache-2.0 | binaire officiel, SHA-256 vérifié contre `osv-scanner_SHA256SUMS` | `package-lock.json` (77 paquets) ; base OSV hors ligne téléchargée depuis `storage.googleapis.com` (l'API `api.osv.dev` est refusée par le réseau de la session) |
| npm audit | npm 10 | — | registre npm | même arbre |
| Semgrep | 1.189.0 | moteur LGPL-2.1 | `pip` dans un venv temporaire | 400 règles `semgrep-rules/javascript` + `generic/secrets` (licence « Semgrep Rules License v1.0 », usage interne) sur `src/`, `scripts/`, `meridien.html` : 153 fichiers |

## Constats et suites données

| # | Outil / règle | Constat | Gravité | Suite |
| --- | --- | --- | --- | --- |
| 1 | gitleaks `generic-api-key` | **Clé Financial Modeling Prep (23 caractères) commitée dans `.env.example`** (commit `388d84b`, 2026-12-02), retirée dans `2f7548d` le même jour, **toujours présente dans l'historique publié**. | Haute | **Action du propriétaire requise : révoquer/régénérer la clé chez FMP.** Réécriture d'historique non faite (destructive, décision du propriétaire). Empreinte listée dans `.gitleaksignore` avec justification pour que la CI ne signale que les nouveaux secrets. Prévention : `npm run check:secrets` (dans `verify:all`) refuse toute valeur non vide d'une variable secrète dans `.env.example` ; job CI `secrets` (gitleaks, historique complet). |
| 2 | gitleaks `generic-api-key` | `CONSENT_KEY = 'meridien_consent_v1'` dans `meridien.html` | Faux positif | Marqué `gitleaks:allow` ; empreinte historique dans `.gitleaksignore`. |
| 3 | osv-scanner, npm audit | 0 vulnérabilité connue (77 paquets, tous de développement : ESLint) | — | Aucune action. Zéro dépendance runtime. |
| 4 | Semgrep `gcm-no-tag-length` | `SecretBox.open()` déchiffrait AES-256-GCM sans `authTagLength` : Node accepte alors une étiquette tronquée (4 à 15 octets). Une étiquette de 4 octets ramène une contrefaçon à ~2³² essais. Exploitation : nécessite d'écrire dans la base. | Moyenne | **Corrigé** : étiquette de 16 octets exigée (`authTagLength` au chiffrement et au déchiffrement + contrôle de longueur). Test `56` : étiquettes de 4, 8, 12 et 15 octets refusées ; le test échouait sur l'ancien code. |
| 5 | Semgrep `detect-redos` (`src/engine/discord.js`) | Expression de cible avec `\s*` répétés : analyse **quadratique**. Mesuré : 683 ms pour 40 000 espaces, **16,7 s pour 200 000**. Le parseur traite aussi les exports Discord autorisés. | Moyenne (déni de service) | **Corrigé** : analyse sur une copie aux blancs normalisés (`normalizeWhitespace`), texte original conservé dans `raw_text`. Même correction dans `discordImport.js`. Test `16` : < 250 ms sur 200 000 blancs ; échouait (16 741 ms) avant. |
| 6 | Semgrep `detect-redos` (`src/server.js`, `SLUG_RE`) | `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` | Faux positif | Mesuré linéaire (0,9 ms sur 40 000 caractères adverses). |
| 7 | Semgrep `unsafe-dynamic-method` (`validation/synthetic.js`) | `DGP_FAMILIES[family]` acceptait des noms hérités (`constructor`…) | Faible | **Corrigé** : `Object.hasOwn`. Les deux autres occurrences sont dans des scripts de développement à entrée fixe. |
| 8 | Semgrep `detect-non-literal-regexp` (6) | Expressions construites dynamiquement | Faux positifs | Entrées échappées (`escapeRe`) ou constantes internes. |
| 9 | Semgrep `html-in-template-string`, `insecure-innerhtml`, `insecure-document-method`, `missing-template-string-indicator` (508) | L'interface construit son HTML par gabarits | Informatif (patron) | Audit ciblé des interpolations brutes `${x.y}` : nombres, énumérations validées côté serveur, ou `textContent`. **Durcissement** : `t()` (client et `i18n.translate`) renvoyait la clé brute pour une clé absente ; une clé dynamique (`alerts.dir.${valeur}`) aurait inséré une valeur inattendue comme HTML. La clé est désormais échappée (test `81`). Dette assumée : le patron « gabarits + `esc()` » reste sensible aux oublis ; une revue complète des 2 600 lignes de `appClient.js` n'est pas faite. |
| 10 | Semgrep `no-stringify-keys` (14), `no-replaceall` (3), `insecure-object-assign` (1) | Style / portabilité | Informatif | Aucune action (Node ≥ 22 ; `Object.assign` sur un objet local du script de registre). |
| 11 | Semgrep (erreur d'analyse) | `src/vault/vaultClient.js` non analysé (erreur de syntaxe côté Semgrep sur un champ de classe privé) | Limite de l'outil | Fichier non couvert par Semgrep. |

## Ce que cette analyse ne couvre pas

- Pas de DAST (ZAP, Nuclei) : aucune instance publiée à tester ; ces outils ne doivent viser que des cibles
  possédées et autorisées.
- Pas de CodeQL (nécessite GitHub Advanced Security ou le CLI sous licence GitHub).
- Historique : 123 commits accessibles dans ce clone ; la CI (`fetch-depth: 0`) scanne l'historique complet.
- Semgrep : règles publiques JavaScript, pas les règles « Pro » ; une absence de constat n'est pas une preuve
  d'absence de faille.

## Reproduire

```bash
npm run check:secrets
```

Les binaires gitleaks/osv-scanner se téléchargent depuis les pages de release officielles ; vérifier la somme
SHA-256 avant exécution (voir le job `secrets` de `.github/workflows/ci.yml`).
