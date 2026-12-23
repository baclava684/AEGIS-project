// Environnement des tests automatisés (chargé par `node --test --import`) : réseau coupé et jeu de
// démonstration déterministe comme jeu d'essai, sauf si un test fixe explicitement ces variables.
// L'application elle-même démarre en mode réel (ENABLE_LIVE_FETCH=true, SEED_DEMO_DATA=false).
process.env.ENABLE_LIVE_FETCH ??= 'false';
process.env.SEED_DEMO_DATA ??= 'true';
// The tests use the raw seed; the complete demo has its own test (133-demo-showcase.test.js).
process.env.DEMO_SHOWCASE ??= 'false';
// Without a chosen key, AEGIS draws one at random: the suite needs a known one.
process.env.DEFAULT_ADMIN_API_KEY ??= 'mrd_test_admin_key_of_the_test_suite';
// Le `.env` local de l'opérateur (clé admin personnalisée, base réelle, clés fournisseurs) ne doit
// jamais influencer la suite : hérité aussi par les processus enfants (serveur MCP, serveur HTTP).
process.env.AEGIS_IGNORE_DOTENV ??= '1';
// Le registre Obsidian réel du poste (obsidian.json) ne doit jamais rattacher un test au vault d'un développeur :
// les tests qui l'exercent fournissent leur propre fichier (configOverrides.obsidianConfigPath).
process.env.OBSIDIAN_CONFIG_PATH ??= 'off';
