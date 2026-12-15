import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, closeDatabase } from '../src/db/database.js';
import { migrateUp } from '../src/db/migrator.js';
import { listDividendEvents, computeDividendYields, consolidatePayments, observedFrequency } from '../src/engine/dividends.js';

const NOW = '2026-12-15T00:00:00Z';

function fixtureDb() {
  const db = openDatabase(':memory:');
  migrateUp(db);
  const company = db.prepare(`INSERT INTO companies (id, ticker, name, sector, country, currency, watchlist, source, created, updated)
    VALUES (?, ?, ?, 'Test', ?, ?, 1, 'fixture:test', ?, ?)`);
  company.run('c1', 'AAA', 'Alpha', 'FR', 'EUR', NOW, NOW);
  company.run('c2', 'BBB', 'Beta', 'US', 'USD', NOW, NOW);
  company.run('c3', 'CCC', 'Gamma', 'FR', 'EUR', NOW, NOW);
  company.run('c4', 'DDD', 'Delta', 'FR', 'EUR', NOW, NOW);
  company.run('c5', 'EEE', 'Epsilon', 'FR', 'EUR', NOW, NOW);
  const div = db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // AAA : deux versements dans la fenêtre, l'un présent chez deux sources au même montant ; un ancien hors fenêtre.
  div.run('a1', 'AAA', 2026, 'Acompte', 1.0, 99, null, '2026-05-10', '2026-05-15', 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  div.run('a1y', 'AAA', 2026, 'Dividende Yahoo', 1.0, null, null, '2026-05-10', null, 'EUR', 'unknown', 'live:yahoo-dividends', NOW, NOW);
  div.run('a2', 'AAA', 2026, 'Solde', 1.5, null, null, '2026-11-20', null, 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  div.run('a0', 'AAA', 2025, 'Solde', 1.4, null, null, '2025-11-20', null, 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  div.run('a3', 'AAA', 2027, 'Annoncé', 1.2, null, '2026-12-01', '2027-01-20', '2027-01-25', 'EUR', 'announced', 'live:dividends-feed', NOW, NOW);
  // BBB : versement en EUR alors que la cotation est en USD → pas de rendement.
  div.run('b1', 'BBB', 2026, 'Q', 0.5, null, null, '2026-09-01', null, 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  // CCC : deux sources divergentes pour la même ex-date.
  div.run('c1', 'CCC', 2026, 'Annuel', 2.0, null, null, '2026-06-01', null, 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  div.run('c1y', 'CCC', 2026, 'Dividende Yahoo', 2.2, null, null, '2026-06-01', null, 'EUR', 'unknown', 'live:yahoo-dividends', NOW, NOW);
  // DDD : rendement très élevé (cours effondré) → signalé, pas valorisé.
  div.run('d1', 'DDD', 2026, 'Annuel', 3.0, null, null, '2026-07-01', null, 'EUR', 'paid', 'live:dividends-feed', NOW, NOW);
  // EEE : données de démonstration uniquement → exclues.
  div.run('e1', 'EEE', 2026, 'Annuel', 5.0, 12, null, '2026-07-01', null, 'EUR', 'paid', 'seed:demo', NOW, NOW);
  // Événement non daté.
  div.run('u1', 'AAA', 2027, 'À préciser', 0.8, null, '2026-12-10', null, null, 'EUR', 'announced', 'live:dividends-feed', NOW, NOW);
  const quote = db.prepare(`INSERT INTO quotes_daily (id, ticker, date, close, volume, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  quote.run('qa', 'AAA', '2026-12-12', 50, 1000, 'live:quotes_primary', NOW, NOW);
  quote.run('qa2', 'AAA', '2026-12-16', 1, 1000, 'live:quotes_primary', NOW, NOW); // futur par rapport à as_of : ignoré
  quote.run('qb', 'BBB', '2026-12-12', 20, 1000, 'live:quotes_primary', NOW, NOW);
  quote.run('qc', 'CCC', '2026-12-12', 40, 1000, 'live:quotes_primary', NOW, NOW);
  quote.run('qd', 'DDD', '2026-12-12', 20, 1000, 'live:quotes_primary', NOW, NOW);
  quote.run('qe', 'EEE', '2026-12-12', 30, 1000, 'seed:demo', NOW, NOW);
  return db;
}

test('Dividendes : consolidation multi-sources et fréquence observée', () => {
  const merged = consolidatePayments([
    { id: 'x', ex_date: '2026-01-01', amount: 1, currency: 'EUR', source: 's1' },
    { id: 'y', ex_date: '2026-01-01', amount: 1.0000000001, currency: 'EUR', source: 's2' },
    { id: 'z', ex_date: '2026-02-01', amount: 1, currency: 'EUR', source: 's1' },
    { id: 'w', ex_date: '2026-02-01', amount: 1, currency: 'USD', source: 's2' },
    { id: 'n', ex_date: null, amount: 1, currency: 'EUR', source: 's1' },
  ]);
  assert.equal(merged.length, 2, 'événement sans ex-date ignoré');
  assert.equal(merged[0].divergent, false);
  assert.equal(merged[0].source_count, 2);
  assert.equal(merged[1].divergent, true, 'devise différente = divergence');
  assert.equal(merged[1].amount, null);
  assert.equal(observedFrequency([], '2026-12-15').label, 'unknown');
  assert.equal(observedFrequency(['2025-06-01', '2026-06-01'], '2026-12-15', '2020-06-01').label, 'annual');
  const quarterly = ['2025-03-01', '2025-06-01', '2025-09-01', '2025-12-01', '2026-03-01', '2026-06-01', '2026-09-01', '2026-12-01'];
  assert.equal(observedFrequency(quarterly, '2026-12-15', '2019-01-01').label, 'quarterly');
  assert.equal(observedFrequency(['2026-01-01'], '2026-12-15', '2019-01-01').label, 'irregular');
  // Revue quant : 4 versements trimestriels sur 12 mois seulement ne sont pas « semestriels ».
  assert.equal(observedFrequency(quarterly.slice(4), '2026-12-15', '2026-03-01').label, 'insufficient_history');
  assert.equal(observedFrequency(quarterly, '2026-12-15').label, 'insufficient_history', 'historique inconnu');
  // Versements hebdomadaires : jamais étiquetés « mensuels ».
  const weekly = Array.from({ length: 104 }, (_, i) => new Date(Date.parse('2025-01-01') + i * 7 * 86400000).toISOString().slice(0, 10));
  assert.equal(observedFrequency(weekly, '2026-12-15', '2020-01-01').label, 'irregular');
  // Même source, même ex-date : ordinaire + exceptionnel additionnés, pas une divergence.
  const same = consolidatePayments([
    { id: 'r', ex_date: '2026-05-01', amount: 1, currency: 'EUR', source: 'feed', label: 'Ordinaire' },
    { id: 's', ex_date: '2026-05-01', amount: 0.5, currency: 'EUR', source: 'feed', label: 'Exceptionnel' },
  ]);
  assert.equal(same[0].divergent, false);
  assert.equal(same[0].amount, 1.5);
  const equalParts = consolidatePayments([
    { id: 'r', ex_date: '2026-05-01', amount: 1, currency: 'EUR', source: 'feed', label: 'Ordinaire' },
    { id: 's', ex_date: '2026-05-01', amount: 1, currency: 'EUR', source: 'feed', label: 'Exceptionnel' },
  ]);
  assert.equal(equalParts[0].amount, 2, 'deux versements égaux d’une même source ne sont pas fusionnés');
  assert.equal(equalParts[0].source_count, 1);
  // Totaux par source comparés : Yahoo 1,5 en une ligne = flux 1,0 + 0,5.
  const crossSource = consolidatePayments([
    { id: 'r', ex_date: '2026-05-01', amount: 1, currency: 'EUR', source: 'feed', label: 'Ordinaire' },
    { id: 's', ex_date: '2026-05-01', amount: 0.5, currency: 'EUR', source: 'feed', label: 'Exceptionnel' },
    { id: 'y', ex_date: '2026-05-01', amount: 1.5, currency: 'EUR', source: 'yahoo', label: 'Dividende Yahoo' },
  ]);
  assert.equal(crossSource[0].divergent, false);
  assert.equal(crossSource[0].amount, 1.5);
});

test('Dividendes : calendrier filtré, aucune date inventée, démonstration exclue', () => {
  const db = fixtureDb();
  try {
    const all = listDividendEvents(db, { asOf: '2026-12-15' });
    assert.ok(!all.data.some((e) => e.ticker === 'EEE'), 'seed exclu');
    assert.equal(all.coverage.excluded_ineligible_sources, 1);
    assert.equal(all.data.at(-1).id, 'u1', 'non daté en fin de liste');
    assert.equal(all.data.at(-1).timing, 'undated');
    assert.equal(all.data.at(-1).ex_date, null);
    assert.ok(all.data.every((e) => e.record_date === null), 'record date jamais devinée');
    const upcoming = listDividendEvents(db, { asOf: '2026-12-15', timing: 'upcoming' });
    assert.deepEqual(upcoming.data.map((e) => e.id), ['a3']);
    assert.equal(upcoming.data[0].pay_date, '2027-01-25');
    const usd = listDividendEvents(db, { asOf: '2026-12-15', ticker: 'BBB' });
    assert.equal(usd.data[0].currency_differs_from_listing, true);
    const page = listDividendEvents(db, { asOf: '2026-12-15', limit: 2, offset: 0 });
    assert.equal(page.data.length, 2);
    assert.equal(page.pagination.has_more, true);
    assert.equal(listDividendEvents(db, { asOf: '2026-12-15', country: 'US' }).data.length, 1);
    assert.equal(listDividendEvents(db, { asOf: '2026-12-15', from: '2026-06-01', to: '2026-06-30' }).data.length, 2);
    // Watchlist : seules les sociétés marquées (watchlist = 1) ; filtre combinable.
    db.prepare("UPDATE companies SET watchlist = 0 WHERE ticker IN ('BBB', 'CCC', 'DDD', 'EEE')").run();
    assert.deepEqual([...new Set(listDividendEvents(db, { asOf: '2026-12-15', watchlistOnly: true }).data.map((e) => e.ticker))], ['AAA']);
    assert.deepEqual(computeDividendYields(db, { asOf: '2026-12-15', watchlistOnly: true }).data.map((r) => r.ticker), ['AAA']);
    db.prepare('UPDATE companies SET watchlist = 1').run();
    for (const bad of [{ asOf: '2026-02-30' }, { country: 'France' }, { currency: 'eur' }, { ticker: "x' OR 1" }, { limit: 0 }, { limit: 501 }, { offset: -1 }, { from: '2026-12-01', to: '2026-01-01' }, { timing: 'soon' }]) {
      assert.throws(() => listDividendEvents(db, { asOf: '2026-12-15', ...bad }), (e) => e.statusCode === 400, JSON.stringify(bad));
    }
  } finally { closeDatabase(db); }
});

test('Rendement glissant : calcul exposé, doublon fusionné, divergence/devise/cours manquant ⇒ null, rendement élevé signalé', () => {
  const db = fixtureDb();
  try {
    const out = computeDividendYields(db, { asOf: '2026-12-15' });
    const by = Object.fromEntries(out.data.map((r) => [r.ticker, r]));
    assert.ok(!by.EEE, 'démonstration exclue');
    // AAA : (1.0 + 1.5) / 50 = 5 % ; la source Yahoo au même montant n'est pas comptée deux fois ; le cours du 16/12 est ignoré.
    assert.ok(Math.abs(by.AAA.yield_pct - 5) < 1e-9, String(by.AAA.yield_pct));
    assert.equal(by.AAA.calculation.trailing_sum, 2.5);
    assert.equal(by.AAA.calculation.reference_price.date, '2026-12-12');
    assert.equal(by.AAA.calculation.payments_in_window.length, 2);
    assert.ok(by.AAA.flags.includes('duplicate_sources_merged'));
    assert.equal(by.AAA.observed_frequency.label, 'insufficient_history', 'historique < 24 mois : pas de fréquence affirmée');
    assert.notEqual(by.AAA.yield_pct, 99, 'rendement stocké jamais réutilisé');
    assert.equal(by.BBB.yield_pct, null);
    assert.equal(by.BBB.unavailable_reason, 'currency_mismatch');
    assert.equal(by.CCC.yield_pct, null);
    assert.equal(by.CCC.unavailable_reason, 'divergent_sources');
    assert.deepEqual(by.CCC.calculation.payments_in_window[0].sources.map((s) => s.amount), [2.0, 2.2], 'les deux valeurs sont conservées');
    assert.ok(Math.abs(by.DDD.yield_pct - 15) < 1e-9);
    assert.ok(by.DDD.flags.includes('high_yield_check_price_and_special_dividends'));
    assert.ok(by.DDD.flags.includes('single_payment_in_window'));
    assert.equal(by.AAA.sustainability.payout_ratio, null);
    assert.deepEqual(out.data.slice(0, 2).map((r) => r.ticker), ['DDD', 'AAA'], 'classés en tête, indisponibles ensuite');
    assert.ok(out.warnings.some((w) => w.includes('pas un meilleur investissement')));
    // Cours trop ancien.
    const stale = computeDividendYields(db, { asOf: '2026-12-31', ticker: 'AAA' });
    assert.equal(stale.data[0].unavailable_reason, 'stale_price');
    // Fenêtre sans versement.
    const later = computeDividendYields(db, { asOf: '2028-08-01', ticker: 'DDD' });
    assert.equal(later.data.length, 0, 'aucune distribution sur 24 mois : hors périmètre');
    const noPayment = computeDividendYields(db, { asOf: '2027-09-01', ticker: 'DDD' });
    assert.equal(noPayment.data[0].unavailable_reason, 'no_payment_in_trailing_window');
    assert.equal(computeDividendYields(db, { asOf: '2026-12-15', currency: 'USD' }).data.length, 1);
  } finally { closeDatabase(db); }
});

test('API dividendes : validation stricte, démonstration exclue, page SPA servie', async (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createAppContext } = await import('../src/app.js');
  const { createHttpServer } = await import('../src/server.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meridien-div-'));
  const ctx = await createAppContext({ startScheduler: false, silentLogs: true, configOverrides: { dbPath: path.join(tmp, 'db.sqlite'), vaultPath: path.join(tmp, 'vault'), vaultBackupDir: path.join(tmp, 'backup'), enableLiveFetch: false, enableLlm: false } });
  const server = createHttpServer(ctx);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise((r) => server.close(r)); ctx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  assert.ok(ctx.db.prepare('SELECT COUNT(*) AS n FROM dividends').get().n > 0, 'la base de démonstration contient des dividendes');
  const events = await (await fetch(`${base}/api/v1/dividends?timing=past`)).json();
  assert.equal(events.data.length, 0, 'dividendes seed jamais présentés comme réels');
  assert.ok(events.coverage.excluded_ineligible_sources > 0);
  const yields = await (await fetch(`${base}/api/v1/dividends/yields`)).json();
  assert.equal(yields.data.length, 0);
  assert.ok(yields.warnings.some((w) => w.includes('pas un meilleur investissement')));
  for (const url of ['/api/v1/dividends?timing=soon', '/api/v1/dividends?country=fr', '/api/v1/dividends?as_of=2099-01-01', '/api/v1/dividends?limit=0',
    '/api/v1/dividends?ticker=A&ticker=B', '/api/v1/dividends?sort=yield', '/api/v1/dividends?watchlist=yes', '/api/v1/dividends/yields?watchlist=2', '/api/v1/dividends/yields?timing=past', '/api/v1/dividends?from=2026-12-01&to=2026-01-01', '/api/v1/dividends/yields?currency=euro']) {
    assert.equal((await fetch(base + url)).status, 400, url);
  }
  assert.equal((await fetch(`${base}/api/v1/dividends?ticker=tte.pa`)).status, 200, 'symbole normalisé en majuscules');
  assert.equal((await fetch(`${base}/api/v1/dividends?watchlist=1`)).status, 200);
  assert.equal((await fetch(`${base}/api/v1/dividends/yields?watchlist=0`)).status, 200);
  const page = await fetch(`${base}/dividendes`);
  assert.equal(page.status, 200);
});

test('Revue quant : annulé/estimé exclus, double comptage annuel signalé, calendrier point-in-time, devise de cotation', () => {
  const db = fixtureDb();
  try {
    const ins = db.prepare(`INSERT INTO dividends (id, ticker, fiscal_year, label, amount, yield_pct, announce_date, ex_date, pay_date, currency, status, source, created, updated)
      VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, 'live:dividends-feed', ?, ?)`);
    // DDD : un versement annulé et un estimé dans la fenêtre → exclus du rendement (toujours 15 %).
    ins.run('d_cancel', 'DDD', 2026, 'Annulé', 2.0, null, '2026-08-01', 'EUR', 'cancelled', NOW, NOW);
    ins.run('d_est', 'DDD', 2026, 'Estimé', 1.0, null, '2026-09-01', 'EUR', 'estimated', NOW, NOW);
    let ddd = computeDividendYields(db, { asOf: '2026-12-15', ticker: 'DDD' }).data[0];
    assert.ok(Math.abs(ddd.yield_pct - 15) < 1e-9, String(ddd.yield_pct));
    assert.deepEqual(ddd.calculation.excluded_status_rows.map((r) => r.status).sort(), ['cancelled', 'estimated']);
    assert.ok(ddd.flags.includes('cancelled_or_estimated_excluded'));
    // DDD : dividende annuel dont l'ex-date avance d'un jour → deux versements dans la fenêtre, signalés.
    ins.run('d_prev', 'DDD', 2025, 'Annuel 2025', 3.0, null, '2025-12-16', 'EUR', 'paid', NOW, NOW);
    ins.run('d_now', 'DDD', 2026, 'Annuel 2026', 3.0, null, '2026-12-15', 'EUR', 'paid', NOW, NOW);
    ddd = computeDividendYields(db, { asOf: '2026-12-15', ticker: 'DDD' }).data[0];
    assert.ok(ddd.flags.includes('window_may_double_count_check_dates'));
    // AAA : drapeau de doublon limité à la fenêtre de 12 mois.
    const later = computeDividendYields(db, { asOf: '2027-07-15', ticker: 'AAA' }).data[0];
    assert.ok(!later.flags.includes('duplicate_sources_merged'), 'doublon hors fenêtre non signalé');
    // Calendrier : à une date passée, un événement annoncé plus tard n'apparaît pas comme « à venir ».
    assert.deepEqual(listDividendEvents(db, { asOf: '2026-11-15', timing: 'upcoming' }).data.map((e) => e.id), [], 'a3 annoncé le 01/12 invisible au 15/11');
    const known = listDividendEvents(db, { asOf: '2026-12-02', timing: 'upcoming' }).data;
    assert.deepEqual(known.map((e) => e.id), ['a3']);
    assert.equal(known[0].known_at, '2026-12-01');
    assert.equal(known[0].known_at_basis, 'announce_date');
    // Devise : filtre sur la devise de cotation, comme l'onglet Rendements (BBB coté USD, versement EUR).
    assert.deepEqual(listDividendEvents(db, { asOf: '2026-12-15', currency: 'USD' }).data.map((e) => e.ticker), ['BBB']);
    assert.equal(listDividendEvents(db, { asOf: '2026-12-15', currency: 'EUR', ticker: 'BBB' }).data.length, 0);
    // Cours non attesté signalé.
    assert.ok(computeDividendYields(db, { asOf: '2026-12-15', ticker: 'AAA' }).data[0].flags.includes('reference_price_not_attested'));
  } finally { closeDatabase(db); }
});

test('Soutenabilité : taux de distribution sur 4 trimestres consécutifs publiés, jamais extrapolé', async () => {
  const { trailingEps } = await import('../src/engine/dividends.js');
  const q = (period, pub, eps, source = 'live:earnings') => ({ period, date_publication: pub, eps, source });
  const rows = [q('2025-Q4', '2026-02-10', 1), q('2026-Q1', '2026-05-10', 1), q('2026-Q2', '2026-08-10', 1), q('2026-Q3', '2026-11-10', 1.5), q('2026-Q4', '2027-02-10', 9)];
  assert.deepEqual(trailingEps(rows, '2026-12-15'), { value: 4.5, reason: null, periods: ['2026-Q3', '2026-Q2', '2026-Q1', '2025-Q4'], published_through: '2026-11-10' }, 'Q4 2026 publié après la date : ignoré');
  assert.equal(trailingEps(rows, '2026-10-01').reason, 'fewer_than_4_published_quarters');
  assert.equal(trailingEps([q('2025-Q1', '2025-05-01', 1), q('2025-Q3', '2025-11-01', 1), q('2025-Q4', '2026-02-01', 1), q('2026-Q1', '2026-05-01', 1)], '2026-12-01').reason, 'non_consecutive_quarters');
  assert.equal(trailingEps([q('2025-Q4', '2026-02-10', 1), q('2026-Q1', '2026-05-10', null), q('2026-Q2', '2026-08-10', 1), q('2026-Q3', '2026-11-10', 1)], '2026-12-15').reason, 'missing_eps');
  assert.equal(trailingEps(rows.map((r) => ({ ...r, source: 'seed:demo' })), '2026-12-15').reason, 'fewer_than_4_published_quarters', 'démonstration exclue');
  assert.equal(trailingEps([q('FY2025', '2026-03-01', 4)], '2026-12-15').reason, 'fewer_than_4_published_quarters', 'période annuelle non interprétée comme trimestre');

  const db = fixtureDb();
  try {
    const ins = db.prepare('INSERT INTO earnings (id, ticker, period, date_publication, eps, source, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const [i, r] of rows.slice(0, 4).entries()) ins.run(`e${i}`, 'AAA', r.period, r.date_publication, r.eps, r.source, NOW, NOW);
    for (const [i, r] of rows.slice(0, 4).entries()) ins.run(`d${i}`, 'DDD', r.period, r.date_publication, i === 0 ? -6 : 0.5, r.source, NOW, NOW);
    const out = computeDividendYields(db, { asOf: '2026-12-15' });
    const by = Object.fromEntries(out.data.map((r) => [r.ticker, r]));
    // AAA : 2,5 détachés / BPA 4,5 = 55,6 %.
    assert.ok(Math.abs(by.AAA.sustainability.payout_ratio - 2.5 / 4.5) < 1e-12);
    assert.ok(Math.abs(by.AAA.sustainability.earnings_cover - 4.5 / 2.5) < 1e-12);
    assert.equal(by.AAA.sustainability.free_cash_flow_cover, null);
    assert.match(by.AAA.sustainability.currency_assumption, /devise de cotation/);
    // DDD : BPA glissant −4,5 → pas de ratio.
    assert.equal(by.DDD.sustainability.payout_ratio, null);
    assert.deepEqual(by.DDD.sustainability.flags, ['non_positive_earnings']);
    // CCC : rendement indisponible (divergence) → pas de taux de distribution.
    assert.equal(by.CCC.sustainability.payout_ratio, null);
  } finally { closeDatabase(db); }
});
