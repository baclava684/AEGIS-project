-- Compatibilité avec les bases ayant appliqué une première variante de 003.
-- Les colonnes manquantes des tables existantes sont ajoutées conditionnellement par migrator.js
-- dans cette même transaction (SQLite ne propose pas ADD COLUMN IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS strategy_backtests (
  id TEXT PRIMARY KEY,
  strategy_slug TEXT NOT NULL REFERENCES strategies(slug) ON DELETE CASCADE,
  period TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  observations INTEGER NOT NULL DEFAULT 0,
  total_return REAL,
  cagr REAL,
  volatility REAL,
  sharpe REAL,
  max_drawdown REAL,
  dividend_yield REAL,
  vs_benchmark REAL,
  benchmark_name TEXT,
  holdings_json TEXT NOT NULL,
  curve_json TEXT NOT NULL,
  methodology_json TEXT NOT NULL,
  source TEXT NOT NULL,
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_strategy_backtests_slug ON strategy_backtests(strategy_slug, created DESC);

-- Une variante préliminaire de 003 avait marqué trop largement les enregistrements liés
-- aux sociétés seed. Ne pas supposer qu'ils sont fictifs : conserver le nom d'origine et
-- classer « provenance à vérifier » jusqu'à rapprochement par un opérateur.
UPDATE earnings SET source = 'unverified:legacy / ' || substr(source, length('seed:legacy-example / ') + 1)
 WHERE source LIKE 'seed:legacy-example / %';
UPDATE dividends SET source = 'unverified:legacy / ' || substr(source, length('seed:legacy-example / ') + 1)
 WHERE source LIKE 'seed:legacy-example / %';
UPDATE news SET source = 'unverified:legacy / ' || substr(source, length('seed:legacy-example / ') + 1)
 WHERE source LIKE 'seed:legacy-example / %';
UPDATE macro_signals SET source = 'unverified:legacy / ' || substr(source, length('seed:legacy-example / ') + 1)
 WHERE source LIKE 'seed:legacy-example / %';

-- Marquer uniquement les exemplaires inchangés correspondant à la signature connue du seed
-- historique : identifiant, création ET mise à jour initiales, source d'origine et valeur.
UPDATE earnings SET source = 'seed:legacy-example / ' || replace(source, 'unverified:legacy / ', '')
 WHERE created = '2026-12-01T07:00:00+01:00' AND updated = created AND
 (id, replace(source, 'unverified:legacy / ', ''), revenue) IN (
 ('earn_AIR.PA_2026-Q3','Communiqué Airbus T3 2026',16400000000),
 ('earn_MC.PA_2026-Q3','Communiqué LVMH T3 2026',19600000000),
 ('earn_TTE.PA_2026-Q3','Communiqué TotalEnergies T3 2026',52100000000),
 ('earn_SU.PA_2026-Q3','Communiqué Schneider T3 2026',9900000000),
 ('earn_SAN.PA_2026-Q3','Communiqué Sanofi T3 2026',13400000000),
 ('earn_SAF.PA_2026-Q3','Communiqué Safran T3 2026',6800000000),
 ('earn_OR.PA_2026-Q3','Communiqué L''Oréal T3 2026',10500000000),
 ('earn_ASML.AS_2026-Q3','Communiqué ASML T3 2026',7500000000)
 );

UPDATE dividends SET source = 'seed:legacy-example / ' || replace(source, 'unverified:legacy / ', '')
 WHERE created = '2026-12-01T07:00:00+01:00' AND updated = created AND
 (id, replace(source, 'unverified:legacy / ', ''), amount) IN (
 ('div_AIR.PA_2025_annuel','Communiqué Airbus 2026',2.00),
 ('div_AIR.PA_2024_annuel','Rapport annuel Airbus 2024',1.80),
 ('div_MC.PA_2026_annuel','Politique de distribution LVMH',13.00),
 ('div_MC.PA_2025_annuel','Communiqué LVMH 2026',13.00),
 ('div_TTE.PA_2026_acompte_t3','Communiqué TotalEnergies 31/10/2026',0.85),
 ('div_TTE.PA_2025_annuel','Communiqué TotalEnergies 2026',3.22),
 ('div_SU.PA_2026_annuel','Politique Schneider Electric',3.90),
 ('div_SAN.PA_2026_annuel','Politique Sanofi',3.92),
 ('div_SAF.PA_2026_annuel','Politique Safran',2.90),
 ('div_OR.PA_2026_annuel','Politique L''Oréal',7.00),
 ('div_ASML.AS_2026_acompte_t4','Politique ASML',1.60)
 );

UPDATE dividends SET source = 'seed:legacy-example / ' || replace(source, 'unverified:legacy / ', '')
 WHERE created = '2026-12-01T07:00:00+01:00' AND updated = created AND
 id = 'div_AIR.PA_2026_annuel' AND amount = 2.10 AND
 replace(source, 'unverified:legacy / ', '') LIKE 'Estimation % / politique Airbus';

-- The host of the demo URLs is not part of the signature: only the path identifies the row.
UPDATE news SET source = 'seed:legacy-example / ' || replace(source, 'unverified:legacy / ', '')
 WHERE created = '2026-12-01T07:00:00+01:00' AND updated = created AND
 url LIKE 'https://%.local/sources/%' AND
 (id, substr(url, instr(url, '/sources/')), replace(source, 'unverified:legacy / ', '')) IN (
 ('news_2026_11_27_air_cadence','/sources/air-nov-2026','Communiqué presse / AMF'),
 ('news_2026_11_26_tte_gnl','/sources/tte-gnl-2026','Dépêche énergie'),
 ('news_2026_11_25_lvmh_douanes','/sources/reg-spiritueux','Journal officiel commerce'),
 ('news_2026_11_24_su_dc','/sources/su-dc-2026','Presse industrielle'),
 ('news_2026_11_22_asml_export','/sources/asml-reg','Ministère commerce NL')
 );

UPDATE macro_signals SET source = 'seed:legacy-example / ' || replace(source, 'unverified:legacy / ', '')
 WHERE created = '2026-12-01T07:00:00+01:00' AND updated = created AND
 (id, replace(source, 'unverified:legacy / ', ''), value) IN (
 ('macro_bce_taux','BCE (2026-11-15)',2.75),
 ('macro_pmi_eu','S&P Global / HCOB (2026-11-24)',48.6),
 ('macro_chine_conso','NBS Chine (2026-11-15)',2.8),
 ('macro_brent','ICE Futures (2026-11-29)',73.4),
 ('macro_tarifs_us','Calendrier USTR (2026-11-20)',10.0)
 );

-- La confiance d'extraction n'est pas une probabilité de succès directionnel.
-- Les anciens Brier Discord issus de cette confusion ne doivent plus être présentés.
UPDATE discord_forecasts SET brier = NULL WHERE brier IS NOT NULL;
UPDATE contributors SET brier = NULL WHERE brier IS NOT NULL;
