# ADR-005 : Sélection des sources, conformité légale et redondance

- **Statut** : Accepté
- **Date** : 2026-12-01

## Contexte
Les données financières et communautaires sont soumises à des licences et conditions d'utilisation strictes.

## Décision
- Redondance imposée : 2 sources de cours (`quotes_primary`, `quotes_fallback`) et 3 flux d'actualités RSS indépendants (`news_rss_1..3`).
- Aucune source protégée par paywall ou captcha n'est contournée : les connecteurs payants ou authentifiés sont déclarés dans `.env.example` et activés uniquement lorsque l'utilisateur fournit ses accès légitimes.
- Discord : uniquement serveurs où l'utilisateur est membre avec accès autorisé (`bot_official` ou `authorized_export`).
- En l'absence de configuration live (`ENABLE_LIVE_FETCH=false`), l'application fonctionne de manière déterministe sur sa base locale et signale explicitement la provenance de chaque donnée.
