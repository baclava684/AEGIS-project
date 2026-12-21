# ADR-015 — Webhooks d'alerte : liste de blocage et résolution DNS filtrée

- **Date** : 2026-12-21
- **Statut** : accepté
- **Périmètre** : `src/engine/alertNotify.js`

## Contexte

Les webhooks génériques acceptent une URL fournie par un utilisateur authentifié. La garde
SSRF était lexicale : elle laissait passer `https://[::ffff:7f00:1]/` (127.0.0.1),
`https://[::ffff:a9fe:a9fe]/` (métadonnées cloud), NAT64, multicast, `localhost.` et tout
nom public résolvant vers une adresse privée (`127.0.0.1.nip.io`, rebinding DNS).

## Décision

- Liste de blocage `net.BlockList` (plages RFC 6890 IPv4/IPv6) ; IPv4 extraite des IPv6
  mappées ; noms locaux (`.localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`, sans point)
  refusés.
- Envoi par `https.request` avec un `lookup` filtré : les adresses résolues sont contrôlées au
  moment même de la connexion, ce qui supprime la fenêtre entre validation et envoi. Aucune
  redirection n'est suivie ; le corps de réponse est borné à 64 Kio.
- Une implémentation `fetchImpl` injectée reste possible pour les tests.

## Conséquences

- Un webhook vers une cible interne échoue (`WEBHOOK_FORBIDDEN_ADDRESS`), sans connexion TCP.
- Les préfixes NAT64 sont refusés en bloc, y compris vers une IPv4 publique : limite assumée.
- Derrière un proxy HTTP sortant obligatoire, l'envoi direct échoue (comme `fetch` natif
  auparavant) : configurer une sortie directe pour les hôtes de webhook.
