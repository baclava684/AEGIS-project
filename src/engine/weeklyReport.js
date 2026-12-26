import { displayValue } from '../valueLabels.js';
import { computeCalibrationScorecard } from './learning.js';
import { declaredFiscalYear } from './dividends.js';
import { listStrategies } from './strategies.js';
import { httpError } from '../errors.js';
import { addCalendarDays, filingCurrency, marketDate, hasVerifiedClose, isDemoSource } from './marketQuotes.js';
import { countDemoRows, countUnverifiedLegacyRows } from '../db/demoData.js';
import { readable } from './readable.js';
import { bySeverity, latestMacros } from './macroSnapshot.js';
import { LATEST_PERIOD_FIRST } from './yearBefore.js';
import { officialReleases } from '../ingestion/amf.js';

/** Said only when the source of the dividend gives it. */
const financialYear = (dividend, tell) => { const year = declaredFiscalYear(dividend); return year === null ? '' : tell(year); };

export const BANNED_PLATITUDES = [
  'remains to be seen',
  'time will tell',
  'the market is volatile',
  'diversify your portfolio',
  'guaranteed return',
  'risk-free',
  'unbeatable',
  'il faudra surveiller',
  'le marché est volatil',
  'le marche est volatil',
  'diversifier son portefeuille',
  'rendement garanti',
  'sans risque',
  'imbattable',
];

const REQUIRED_SECTIONS = [
  /##\s*1\.\s*key fact of the week/i,
  /##\s*2\.\s*decision table/i,
  /##\s*3\.\s*three in-depth files/i,
  /##\s*4\.\s*calibration scorecard/i,
  /##\s*5\.\s*strategy review/i,
  /##\s*6\.\s*week ahead/i,
  /##\s*7\.\s*risk register/i,
  /##\s*8\.\s*what i do not know/i,
  /##\s*9\.\s*appendix/i,
];

export function countWords(text) {
  return String(text || '')
    .replace(/[|#*>_`]+/g, ' ')
    .replace(/--+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-zA-ZÀ-ÿ0-9]/.test(w)).length;
}

/**
 * Validateur anti-banalité (§9.7).
 * Rejette tout rapport < 1200 mots, sans les 9 sections, sans étiquettes épistémiques,
 * sans niveaux d'invalidation, ou contenant des banalités interdites.
 */
export function validateWeeklyReport(markdown, { quoted = [] } = {}) {
  const text = String(markdown || '');
  const lower = text.toLowerCase();
  const words = countWords(text);
  const errors = [];

  if (words < 1200) {
    errors.push(`Insufficient length: ${words} words (contractual minimum: 1200 words).`);
  }

  REQUIRED_SECTIONS.forEach((re, idx) => {
    if (!re.test(text)) {
      errors.push(`Missing mandatory section: section ${idx + 1}.`);
    }
  });

  const faitsCount = (text.match(/\[FACT\]/g) || []).length;
  const estCount = (text.match(/\[ESTIMATE\]/g) || []).length;
  const hypCount = (text.match(/\[HYPOTHESIS\]/g) || []).length;
  if (faitsCount < 3 || estCount < 3 || hypCount < 3) {
    errors.push(`Not enough epistemic tags ([FACT]=${faitsCount}, [ESTIMATE]=${estCount}, [HYPOTHESIS]=${hypCount}; min 3 of each).`);
  }

  // The words of others are quoted, not said: the title of a release about a "risk-free rate" refused the whole report.
  const said = quoted.reduce((rest, title) => rest.replaceAll(title.toLowerCase(), ' '), lower);
  for (const phrase of BANNED_PLATITUDES) {
    if (said.includes(phrase)) {
      errors.push(`Platitude or banned wording detected: “${phrase}”.`);
    }
  }

  if (!/invalidation/i.test(text)) {
    errors.push('No invalidation level is attached to the decisions.');
  }

  const datesFound = (text.match(/\b20\d{2}-\d{2}-\d{2}\b|\b\d{2}\/\d{2}\/20\d{2}\b/g) || []).length;
  if (datesFound < 5) {
    errors.push(`Figures and events are not sufficiently dated (${datesFound} dates found, min 5).`);
  }

  return {
    valid: errors.length === 0,
    word_count: words,
    epistemic_counts: { faits: faitsCount, estimations: estCount, hypotheses: hypCount },
    errors,
  };
}

export function getIsoWeek(date = new Date(), timezone = 'Europe/Paris') {
  const d = new Date(`${marketDate(date, timezone)}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** A title written by somebody else, as text in a note: `[[x]]` would be a broken link of the vault, and a tag would be read as HTML by Obsidian. */
const QUOTED = { '[': '(', ']': ')', '<': '‹', '>': '›', '`': '’' };
export const quotedTitle = (title) => String(title ?? '').replace(/\s+/g, ' ').replace(/[[\]<>`]/g, (sign) => QUOTED[sign]).replace(/%{2,}/g, '%').trim();

/** What the followed companies published through the regulator during the week: at most four releases each, fifteen in all. */
function releasesOfWeek(db, companies, { weekStart, today, knownAt }) {
  const found = new Map(companies.map(({ ticker }) => [ticker, officialReleases(db, ticker, { from: weekStart, to: today, english: true, knownAt, limit: 4 }).map((release) => ({ ...release, title: quotedTitle(release.title) }))]));
  const lines = [...found].flatMap(([ticker, list]) => list.map((release) => ({ ticker, ...release }))).sort((a, b) => b.date.localeCompare(a.date) || a.ticker.localeCompare(b.ticker)).slice(0, 15)
    .map(({ date, ticker, title }) => `- ${date} — **${ticker}**: ${title}`);
  return { of: (ticker) => found.get(ticker) ?? [], titles: [...found.values()].flat().map(({ title }) => title), text: lines.length ? `[FACT] Official releases of the followed companies, filed with the AMF between ${weekStart} and ${today}:\n${lines.join('\n')}\n\n` : '' };
}

/** A week of prices: the last close of each followed company against the one of a week before, the largest rise first. Stored closes are all in the shares of today (ADR-041). */
export function weekOfPrices(db, companies, { weekStart, today }) {
  const close = db.prepare('SELECT date, close FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1'); const oldest = addCalendarDays(weekStart, -7);
  const detached = db.prepare("SELECT amount, currency, ex_date FROM dividends WHERE ticker = ? AND ex_date > ? AND ex_date <= ? AND status <> 'cancelled' ORDER BY ex_date DESC LIMIT 1");
  return companies.flatMap(({ ticker, currency }) => {
    const [from, to] = [close.get(ticker, weekStart), close.get(ticker, today)];
    // Nothing new since, or nothing close enough to a week before: no figure, rather than the one of another period.
    return from && to && to.date > from.date && from.date >= oldest ? [{ ticker, currency, from, to, change: (to.close / from.close - 1) * 100, dividend: detached.get(ticker, from.date, to.date) ?? null }] : [];
  }).sort((a, b) => b.change - a.change || a.ticker.localeCompare(b.ticker));
}

const MOVES_SHOWN = 12;
function weekText(moves) {
  if (!moves.length) return '';
  const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(2)} %`; const kept = moves.length > MOVES_SHOWN ? [...moves.slice(0, MOVES_SHOWN / 2), ...moves.slice(-MOVES_SHOWN / 2)] : moves;
  const lines = kept.map(({ ticker, currency, from, to, change, dividend }) => `- **${ticker}**: ${readable(to.close)} ${currency} on ${to.date}, ${signed(change)} since ${from.date}.${dividend ? ` Dividend of ${dividend.amount} ${dividend.currency} detached on ${dividend.ex_date}, not counted.` : ''}`);
  const [up, down] = [moves.filter((m) => m.change > 0).length, moves.filter((m) => m.change < 0).length];
  return `[FACT] Closes of the week, the largest rise first${kept === moves ? '' : ` (the ${MOVES_SHOWN / 2} largest and the ${MOVES_SHOWN / 2} smallest of ${moves.length})`}:\n${lines.join('\n')}\n\n[FACT] Over the week, ${up} up and ${down} down; mean change ${signed(moves.reduce((sum, m) => sum + m.change, 0) / moves.length)}.\n\n`;
}

const pressLines = (news, releases) => news.map((n) => `- ${n.date} — ${n.title} (source: ${n.source}).`).join('\n') || `- No ${releases.titles.length ? 'other ' : ''}news collected for the period.`;

/** The news of one stock, its own releases first. */
function newsOf(releases, press) {
  const said = releases.length ? `Official releases of the week: ${releases.map(({ title, date }) => `“${title}”, on ${date}`).join('; ')} (source: AMF).` : '';
  const written = press ? `Related recent news: “${press.title}”, on ${press.date}, source ${press.source}.` : '';
  return [said, written].filter(Boolean).join(' ') || 'No news related to this stock has been recorded over the last seven days.';
}

/** Génère la semaine courante à partir des seules données disponibles et datées. */
export async function generateWeeklyReport(db, vault, { weekIso = null, now = new Date(), sourcesHealth = null, timezone = 'Europe/Paris' } = {}) {
  const currentIso = getIsoWeek(now, timezone);
  if (weekIso && weekIso !== currentIso) {
    throw httpError(400, 'Only the current week can be generated; historical data does not allow a faithful reconstruction.');
  }
  const iso = currentIso;
  const nowIso = now.toISOString();
  const today = marketDate(now, timezone);
  const weekStart = addCalendarDays(today, -7);
  const nextWeek = addCalendarDays(today, 7);
  // Rapport centré sur la liste de suivi (l'univers élargi n'a pas de prévision individuelle).
  const companies = db.prepare('SELECT * FROM companies WHERE watchlist = 1 ORDER BY ticker ASC').all();
  const openFcs = db.prepare("SELECT * FROM forecasts WHERE status = 'open' AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC").all(nowIso);
  const recos = db.prepare("SELECT * FROM recommendations WHERE status = 'en_cours' AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC").all(nowIso);
  const strategies = listStrategies(db);
  const news = db.prepare('SELECT * FROM news WHERE date BETWEEN ? AND ? AND julianday(created) <= julianday(?) ORDER BY date DESC LIMIT 10').all(weekStart, today, nowIso).map((n) => ({ ...n, title: quotedTitle(n.title) }));
  const releases = releasesOfWeek(db, companies, { weekStart, today, knownAt: nowIso });
  // An old figure judged severe would otherwise stay "the latest" for ever.
  const macros = latestMacros(db, nowIso).sort(bySeverity).slice(0, 5);
  const lessons = db.prepare('SELECT * FROM lessons WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 10').all(weekStart, today);
  const scorecard = await computeCalibrationScorecard(db, vault, { now, timezone });
  const downSources = Array.isArray(sourcesHealth?.sourcesDown) ? sourcesHealth.sourcesDown : [];
  const issues = [];
  if (!sourcesHealth) issues.push('Source status not provided');
  if (downSources.length) issues.push(`Degraded sources: ${downSources.join(', ')}`);
  if (sourcesHealth?.mode === 'local') issues.push('External connectors disabled: only local data is used');
  if (sourcesHealth?.sourcesUnverified?.length) issues.push(`Unverified sources: ${sourcesHealth.sourcesUnverified.join(', ')}`);
  // Optional: no key, or switched off by choice. Said in the report, but the week is not incomplete for that.
  const optional = sourcesHealth?.sourcesDisabled ?? [];
  const demo = countDemoRows(db) > 0;
  const unverifiedLegacy = countUnverifiedLegacyRows(db) > 0;
  const reportSource = demo ? 'seed:derived-report / weekly-report-engine'
    : unverifiedLegacy ? 'unverified:legacy-derived / weekly-report-engine' : 'weekly-report-engine';
  if (demo) issues.push('Demo dataset present: the data does not necessarily represent the real market');
  if (unverifiedLegacy) issues.push('Uncertain historical provenance: human review required before production use');
  if (![...news, ...releases.titles].length) issues.push('No news recorded over the last seven days');
  if (scorecard.n_unverified) issues.push(`${scorecard.n_unverified} historical, manual or demo resolution(s) excluded from calibration for lack of reliable provenance`);

  const latestQuote = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1');
  const quotesByTicker = new Map();
  for (const co of companies) {
    const quote = latestQuote.get(co.ticker, today);
    quotesByTicker.set(co.ticker, quote || null);
    if (!quote) issues.push(`Price missing: ${co.ticker}`);
    else {
      if (!hasVerifiedClose(quote, { now })) issues.push(`Unattested or demo price: ${co.ticker} (${quote.date})`);
      if (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${quote.date}T00:00:00Z`) > 7 * 86400000) issues.push(`Stale price: ${co.ticker} (${quote.date})`);
    }
  }
  if (!companies.length) issues.push('No tracked company');
  if (!openFcs.length) issues.push('No open forecast recorded');

  const dossiers = companies.slice(0, 8).map((co) => {
    const fc = openFcs.find((f) => f.ticker === co.ticker) || null;
    const rec = recos.find((r) => r.ticker === co.ticker && (!fc || r.forecast_id === fc.id)) || null;
    return { co, fc, rec, quote: quotesByTicker.get(co.ticker) };
  });
  const decisionRows = dossiers.map(({ co, fc, rec, quote }) => {
    return {
      ticker: co.ticker, name: co.name, currency: co.currency,
      action: rec?.action ?? null, conviction: rec?.conviction ?? null,
      p50: fc?.p50 ?? null, expected_return_pct: fc?.expected_return_pct ?? null,
      target_date: fc?.target_date ?? null, invalidation: rec?.invalidation_level ?? null,
      quote_date: quote?.date ?? null,
      forecast_id: fc?.id ?? null, recommendation_id: rec?.id ?? null,
    };
  });
  const display = (value, unit = '') => value === null || value === undefined ? 'Missing data' : `${value}${unit}`;
  /** Amount of a publication: "16.4 billion EUR". The currency is the one its source declares, never the one of the listing. */
  const amount = (value, source) => {
    if (!Number.isFinite(value)) return 'Missing data';
    const [scale, name] = Math.abs(value) >= 1e9 ? [1e9, ' billion'] : Math.abs(value) >= 1e6 ? [1e6, ' million'] : [1, ''];
    const text = new Intl.NumberFormat('en', { maximumFractionDigits: scale === 1 ? 2 : 1 }).format(value / scale);
    return `${text}${name} ${filingCurrency(source) ?? '(currency not declared)'}`;
  };
  const table = (value) => String(value ?? 'Missing data').replace(/\|/g, '/').replace(/[\r\n]+/g, ' ');
  const latestDividend = db.prepare('SELECT * FROM dividends WHERE ticker = ? AND (announce_date IS NULL OR announce_date <= ?) AND julianday(created) <= julianday(?) ORDER BY fiscal_year DESC, ex_date DESC LIMIT 1');
  const latestEarnings = db.prepare(`SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ${LATEST_PERIOD_FIRST} LIMIT 1`);
  const detailed = dossiers.slice(0, 3);
  const deepTargets = detailed.map(({ co }) => co);
  const deepDives = detailed.map(({ co, fc, rec, quote }, i) => {
    const earn = latestEarnings.get(co.ticker, today, nowIso);
    const div = latestDividend.get(co.ticker, today, nowIso);
    const relevantNews = news.find((n) => { try { return JSON.parse(n.tickers_json || '[]').includes(co.ticker); } catch { return false; } });
    const quoteLabel = quote && isDemoSource(quote.source) ? 'demo (fictitious)' : quote && hasVerifiedClose(quote, { now }) ? 'attested close' : 'recorded, not attested';
    const quoteText = quote ? `The latest price (${quoteLabel}) is **${readable(quote.close)} ${co.currency}**, dated ${quote.date} (source: ${quote.source}). It must not be mistaken for a real-time quote if the date is old.` : 'No usable price is recorded for this company as of the report date; no substitute value is used.';
    const earnText = earn ? `The latest publication in the database is ${earn.period}, dated ${earn.date_publication} (source: ${earn.source}); revenue ${amount(earn.revenue, earn.source)}, EBIT margin ${display(earn.ebit_margin_pct, ' %')}, FCF ${amount(earn.fcf, earn.source)} and guidance “${earn.guidance || 'not disclosed'}”.` : 'No dated earnings publication is available in the database for this company.';
    const forecastText = fc ? `Forecast ${fc.id}, issued on ${fc.issued_at.slice(0, 10)} with target date ${fc.target_date}, gives P10 ${fc.p10}, P50 ${fc.p50} and P90 ${fc.p90} ${co.currency}, with a confidence of ${fc.confidence}. This is a model estimate, not an observed result.` : 'No open forecast is available: no P10, P50 or P90 target is invented.';
    const recommendationText = rec ? `The recorded recommendation is “${displayValue(rec.action)}” with a conviction of ${rec.conviction}; its invalidation level is ${rec.invalidation_level} and its review date is ${rec.review_date}.` : 'No associated active recommendation is available; no substitute advice or invalidation level is created.';
    const divText = div ? `Latest dividend declared in the database: ${financialYear(div, (year) => `fiscal year ${year}, `)}${div.amount} ${div.currency}, status ${div.status}, source ${div.source}. Ex-dividend date: ${div.ex_date || 'not provided'}; payment date: ${div.pay_date || 'not provided'}.` : 'No dividend known as of the report date is available in the database.';
    const newsText = newsOf(releases.of(co.ticker), relevantNews);
    return `### 3.${i + 1} ${co.ticker} — ${co.name} (${displayValue(co.sector)})\n\n[FACT] ${quoteText} ${earnText}\n\n[FACT] ${divText} ${newsText}\n\n[ESTIMATE] ${forecastText} ${recommendationText} Price, earnings and dividend data may come from different periods; their dates and sources must be checked separately before any interpretation.\n\n[HYPOTHESIS] A different development in earnings or in the sector situation may change the thesis associated with ${co.ticker}. ${rec ? `A review is scheduled for ${rec.review_date}; the invalidation threshold given above describes the recorded rule and is not a guarantee of protection.` : 'Without an active recommendation, no invalidation threshold is assigned automatically.'} The absence of an event from the database does not prove its absence from the market; it limits this file to the information actually collected.`;
  }).join('\n\n') || 'No in-depth file available: no company is recorded.';

  const dividends = db.prepare('SELECT * FROM dividends WHERE julianday(created) <= julianday(?)').all(nowIso);
  const calendar = [];
  for (const d of dividends) {
    for (const [field, label] of [['announce_date', 'Announcement'], ['ex_date', 'Ex-dividend date'], ['pay_date', 'Payment']]) {
      const date = d[field];
      if (date && date >= today && date <= nextWeek) calendar.push({ date, description: `${label}, dividend of ${d.ticker}${financialYear(d, (year) => ` FY${year}`)}: ${d.amount} ${d.currency} (status ${d.status}, source ${d.source})` });
    }
  }
  const earnings = db.prepare('SELECT ticker, period, date_publication, source FROM earnings WHERE date_publication BETWEEN ? AND ? AND julianday(created) <= julianday(?) ORDER BY date_publication').all(today, nextWeek, nowIso);
  for (const e of earnings) calendar.push({ date: e.date_publication, description: `Earnings ${e.ticker} ${e.period} (source ${e.source})` });
  calendar.sort((a, b) => a.date.localeCompare(b.date));
  const risks = [];
  for (const rec of recos.slice(0, 8)) {
    let items = [];
    try { items = JSON.parse(rec.risks_json || '[]'); } catch { /* donnée invalide : aucune valeur inventée */ }
    if (!Array.isArray(items)) continue;
    for (const risk of items.slice(0, 2)) {
      if (risk?.description) risks.push({ ticker: rec.ticker, description: risk.description, probability: risk.probability ?? null, impact: risk.impact ?? null, invalidation: rec.invalidation_level });
    }
  }
  const unknowns = [...new Set(issues)];
  const strategyLines = strategies.map((s) => {
    const kind = s.run_kind === 'historical_price_only' ? 'historical price reconstruction, current allocation' : s.run_kind === 'legacy_simulation' ? 'old unverified simulation' : 'missing data';
    const isDemo = s.methodology?.demo_data || /seed:/i.test(s.source || '');
    return `- **${s.name}**: ${kind}${isDemo ? ' — demo data' : ''}${s.methodology?.selection_unverified_data ? ' — selection provenance to be checked' : ''}; period ${s.period || 'not provided'}; CAGR ${display(s.cagr, ' %')}; volatility ${display(s.volatility, ' %')}; drawdown ${display(s.max_drawdown, ' %')}.`;
  }).join('\n') || '- No strategy recorded.';
  const macroLines = macros.map((m) => `- ${m.indicator}: ${display(Number.isFinite(m.value) ? Number(m.value.toFixed(4)) : m.value, ` ${m.unit || ''}`)}; period ${m.period}; source ${m.source}; internal severity ${m.severity}.`).join('\n') || '- No macro indicator recorded.';
  const newsLines = pressLines(news, releases);
  const decisionTable = decisionRows.map((r) => `| ${table(r.ticker)} | ${table(r.name)} | ${table(displayValue(r.action))} | ${table(r.conviction)} | ${r.p50 === null ? table(null) : `${table(r.p50)} ${table(r.currency)}`} | ${table(r.target_date)} | ${table(r.invalidation)} |`).join('\n') || '| Missing data | No company | — | — | — | — | — |';
  const riskLines = risks.map((r) => `- **${r.ticker}**: ${r.description}; model probability ${r.probability === null ? 'not provided' : `${Number((r.probability * 100).toFixed(1))} %`}; impact ${displayValue(r.impact) || 'not provided'}; invalidation: ${r.invalidation || 'not provided'}.`).join('\n') || '- No structured risk from an active recommendation is recorded.';
  const annex = [
    ...openFcs.slice(0, 6).map((f) => `- [[${f.id}]] — forecast ${f.ticker}, target date ${f.target_date}.`),
    ...recos.slice(0, 4).map((r) => `- [[${r.id}]] — recommendation ${r.ticker}, review ${r.review_date}.`),
    ...(scorecard.n_resolved > 0 && vault ? ['- [[11_Apprentissage/CALIBRATION]] — current scorecard.'] : []),
  ].join('\n') || '- No active forecast or recommendation to link.';

  const markdown = `# Weekly decision-support report — Week ${iso}

- **Observed period:** ${weekStart} to ${today} · **Generated on:** ${nowIso}
- **Quality:** ${issues.length ? `incomplete — ${[...new Set(issues)].join('; ')}` : 'no coverage anomaly detected by these checks'}.
- **Scope:** ${companies.length} companies · ${openFcs.length} open forecasts · ${scorecard.n_resolved} resolved forecasts in the database.${optional.length ? ` Optional sources that are not configured: ${optional.join(', ')}.` : ''}
- **Provenance:** the data shown is that of the database and of its declared sources; its presence does not constitute independent verification.

## 1. Key fact of the week

${weekText(weekOfPrices(db, companies, { weekStart, today }))}${releases.text}[FACT] News recorded between ${weekStart} and ${today}:
${newsLines}

[FACT] Latest macro signals available in the database, with their observation period:
${macroLines}

[ESTIMATE] The severity indications, the sentiment indications and the forecasts are outputs of the internal model. They do not measure a validated statistical probability and do not, on their own, allow any conclusion about a causal link between news, sector and price. Series whose period predates the week must be read as context and not as a new publication.

[HYPOTHESIS] An update of the sources, or contradictory information, may change the interpretation of the recorded signals. When collection has not provided any new news item, the report states this explicitly rather than claiming that no event occurred. The date and nature of each source remain essential for human verification.

## 2. Decision table

| Ticker | Company | Recorded action | Conviction | P50 target | Target date | Recorded invalidation |
|---|---|---|---:|---:|---|---|
${decisionTable}

[ESTIMATE] The target and the conviction come only from the associated active forecasts and recommendations. A “Missing data” cell represents neither zero nor an implicit instruction to buy or to hold. The invalidation thresholds are those recorded by the engine; they guarantee neither execution nor outcome.

## 3. Three in-depth files

${deepDives}

## 4. Calibration scorecard

[FACT] The database contains ${scorecard.n_resolved} resolved forecasts and ${scorecard.n_open} open ones. Among them, ${scorecard.n_verified} attested resolution(s) are retained and ${scorecard.n_unverified} are excluded for lack of reliable provenance or because they come from the demo. The available rate of correct direction is ${display(scorecard.hit_rate, ' %')}, the mean Brier score ${display(scorecard.brier_mean)}, the mean log-loss ${display(scorecard.log_loss_mean)}, the Brier skill ${display(scorecard.brier_skill_score)}, the P10–P90 coverage ${display(scorecard.coverage_p10_p90, ' %')}, the normalised P50 Pinball ${display(scorecard.interval_metrics?.pinball_p50)} and the directional bias ${display(scorecard.directional_bias)}. These measures describe only the retained sample and not future performance.

[ESTIMATE] Twelve-month window: ${scorecard.windows['12M']?.n ?? 0} observation(s) and a Brier score of ${display(scorecard.windows['12M']?.brier)}. Internal degradation alert: ${scorecard.brier_alert_3w ? 'active' : 'not triggered or insufficient data'}. The number of observations, their provenance and the resolution conditions must be examined before drawing a conclusion about calibration.

**Lessons recorded in the period:**
${lessons.map((l) => `- ${l.date} — ${l.ticker || 'global'}: ${l.description} Recorded action: ${l.policy_change}`).join('\n') || '- No lesson recorded during this period.'}

## 5. Strategy review

[FACT] Results and methods currently recorded:
${strategyLines}

[ESTIMATE] Historical reconstructions apply the current allocation to past prices: they carry a look-ahead bias and are not an independent predictive test. Raw prices exclude dividends and foreign exchange; the method recorded with each strategy says which fees and which taxes on purchases it counts. Old simulations or demo data are not treated as real performance. Without a verified reference history, no comparison with an index is invented.

[HYPOTHESIS] An allocation selected with the information available today could have been different in the past. It is therefore necessary to compare the dates and the sources, then to run an out-of-sample test before considering the indicators representative of a reproducible decision process.

## 6. Week ahead

[FACT] Dated events present in the database between ${today} and ${nextWeek}:
${calendar.map((e) => `- ${e.date} — ${e.description}.`).join('\n') || '- No event recorded in this window.'}

Dates are reported as recorded, with their status and source. An estimated dividend does not become an official announcement because it appears in this calendar. A lack of data in the calendar does not demonstrate that no event is planned; official communications should be checked before use.

## 7. Risk register

[ESTIMATE] Risks coming from the active recommendations; any probabilities shown are model assumptions, not measured frequencies:
${riskLines}

The quality of this register depends on the recorded content and on how fresh the data is. Invalidation levels do not replace human validation, particularly when the price or the associated source is old. Risks without a figure remain not provided; no fixed probability is assigned to complete the list.

## 8. What I do not know

[HYPOTHESIS] The limits and missing information identified at generation time are:
${unknowns.map((item) => `- ${item}.`).join('\n') || '- No automatic anomaly detected; independent verification of the sources is still necessary.'}
- Unpublished data, unconfigured feeds and events that were not ingested cannot be observed here.
- Closing prices, dividends and earnings may be revised by their providers; the history must be checked before any performance analysis.
- Forecasts, probabilities and scenarios are conditional estimates: they are not future facts.

## 9. Appendix — Vault notes created or linked this week

${annex}

The links above use the note identifiers, exposed as Obsidian aliases. They point to the vault records when the vault is synchronized. The transactional database remains the reference for figures; in case of a discrepancy or a broken link, the integrity check must be consulted before any use.
`;

  const validation = validateWeeklyReport(markdown, { quoted: [...releases.titles, ...news.map((n) => n.title)].filter(Boolean) });
  const status = validation.valid ? (issues.length ? 'incomplet' : 'published') : 'rejected';
  const id = `weekly_report_${iso.replace('-', '_')}`;
  const summary = `Week ${iso}: ${decisionRows.length} companies, Brier ${scorecard.brier_mean ?? 'missing data'}, status ${status}.`;
  db.prepare(`
    INSERT INTO weekly_reports
    (id, week_iso, published_at, status, word_count, summary, decisions_json, deep_dives_json, calibration_json, risks_json, unknowns_json, markdown, validation_errors_json, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(week_iso) DO UPDATE SET
      published_at=excluded.published_at, status=excluded.status, word_count=excluded.word_count, summary=excluded.summary,
      decisions_json=excluded.decisions_json, deep_dives_json=excluded.deep_dives_json, calibration_json=excluded.calibration_json,
      risks_json=excluded.risks_json, unknowns_json=excluded.unknowns_json, markdown=excluded.markdown,
      validation_errors_json=excluded.validation_errors_json, source=excluded.source, updated=excluded.updated
  `).run(id, iso, nowIso, status, validation.word_count, summary, JSON.stringify(decisionRows), JSON.stringify(deepTargets.map((c) => c.ticker)),
    JSON.stringify(scorecard), JSON.stringify(risks), JSON.stringify(unknowns), markdown, JSON.stringify(validation.errors), reportSource, nowIso, nowIso);

  if (vault && validation.valid) {
    await vault.upsertNote({
      id, type: 'weekly_report', folder: '12_Rapports_Hebdo', filename: `RAPPORT--${iso}.md`, status,
      links: [...deepTargets.map((c) => c.ticker), ...(scorecard.n_resolved > 0 ? ['calibration_scorecard'] : [])],
      tags: ['rapport-hebdo', iso], source: { name: reportSource, url: null, retrieved_at: nowIso }, autoBody: markdown,
    });
  }
  return { id, week_iso: iso, status, source: reportSource, issues: unknowns, validation, markdown };
}
