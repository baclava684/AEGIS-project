// Environnement des tests automatisés (chargé par `node --test --import`) : réseau coupé et jeu de
// démonstration déterministe comme jeu d'essai, sauf si un test fixe explicitement ces variables.
// L'application elle-même démarre en mode réel (ENABLE_LIVE_FETCH=true, SEED_DEMO_DATA=false).
process.env.ENABLE_LIVE_FETCH ??= 'false';
process.env.SEED_DEMO_DATA ??= 'true';
