/**
 * Notes du coffre construites depuis la base (§10.6), une fonction par dossier. Chaque générateur lit une ligne, rend une note, puis
 * attend qu'elle soit écrite avant de passer à la suivante. Aucun accès au coffre ici : l'écriture appartient à `vaultClient.js`.
 */
import { displayValue } from '../valueLabels.js';
import { getVerifiedContributorScore } from '../engine/discord.js';
import { declaredFiscalYear } from '../engine/dividends.js';
import { latestBySeries } from '../engine/macroSnapshot.js';
import { filingCurrency, hasVerifiedClose, hasVerifiedOutcome, isDemoSource, marketDate, marketSchedule } from '../engine/marketQuotes.js';
import { readable } from '../engine/readable.js';
import { sameYearBefore } from '../engine/yearBefore.js';
import { slugify } from './managedNote.js';
import { forecastNoteName, recommendationNoteName } from './noteNames.js';

/** Seule note qui n'est pas comptée comme écrite : elle ne décrit aucune ligne de la base. */
export const COMPANY_INDEX_ID = 'index_entreprises';

/** `FY2025` when the source gives the financial year; otherwise the year of the ex-dividend day, without `FY`. */
const dividendYear = (dividend) => { const year = declaredFiscalYear(dividend); return year === null ? String(dividend.fiscal_year) : `FY${year}`; };

const CITED_FORECASTS = 3;
const ROWS_AT_A_TIME = 200;

/**
 * Forecasts already issued on that day, among a list sorted latest first. A later one has read the news and does not have to be reviewed for it; citing it too would write
 * every past note again at each new forecast.
 */
function issuedBy(sorted, date, count) {
  const day = String(date).slice(0, 10);
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle].issued_at.slice(0, 10) <= day) high = middle; else low = middle + 1;
  }
  return sorted.slice(low, low + count);
}

/** Rows of each stock, in the same order: thousands of notes look for theirs. */
function byTicker(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.ticker)) groups.set(row.ticker, []);
    groups.get(row.ticker).push(row);
  }
  return groups;
}

const openForecasts = (forecasts) => byTicker(forecasts.filter((forecast) => forecast.status === 'open'));

/** Lit en une fois les lignes à écrire. */
export function readVaultSource(db, timezone) {
  const companies = db.prepare('SELECT * FROM companies ORDER BY ticker ASC').all();
  return {
    db,
    timezone,
    companies,
    sectors: trackedSectors(companies),
    strategies: db.prepare('SELECT * FROM strategies').all(),
    newsList: db.prepare('SELECT * FROM news ORDER BY date DESC').all(),
    // What the other notes say of them. Their own notes read the rest, a few at a time (`inFull`).
    forecasts: db.prepare('SELECT id, ticker, status, issued_at FROM forecasts ORDER BY issued_at DESC').all(),
    recos: db.prepare('SELECT id, ticker FROM recommendations ORDER BY created DESC').all(),
    dividends: db.prepare('SELECT * FROM dividends ORDER BY ex_date DESC').all(),
    earnings: db.prepare('SELECT * FROM earnings ORDER BY date_publication DESC, period DESC').all(),
    lessons: db.prepare('SELECT * FROM lessons ORDER BY date DESC').all(),
    macros: db.prepare('SELECT * FROM macro_signals').all(),
    contributors: db.prepare('SELECT * FROM contributors').all(),
    discordFcs: db.prepare('SELECT * FROM discord_forecasts').all(),
    reports: db.prepare('SELECT * FROM weekly_reports ORDER BY week_iso DESC').all(),
  };
}

/**
 * Seuls les secteurs d'au moins une société suivie ont une note : un lien vers un autre secteur
 * serait cassé (contrôle d'intégrité). Les secteurs non suivis restent cités en texte brut.
 */
function trackedSectors(companies) {
  const names = new Set(companies.map((c) => c.sector));
  const slugs = new Set([...names].map((sec) => slugify(sec)));
  return {
    names,
    links: (list) => list.filter((sec) => slugs.has(slugify(sec))).map((sec) => `SECTEUR--${slugify(sec)}`),
    text: (list) => list.map((sec) => (slugs.has(slugify(sec)) ? `[[SECTEUR--${slugify(sec)}]]` : `${displayValue(sec)} (untracked sector)`)).join(', '),
  };
}

/** Entreprises (01_Entreprises), puis leur index vivant. */
function* companyNotes({ db, timezone, companies, dividends, forecasts, recos, lessons, strategies }) {
  const indexRows = [];
  const [dividendsOf, forecastsOf, recosOf, lessonsOf] = [dividends, forecasts, recos, lessons].map(byTicker);
  for (const c of companies) {
    const quoteToday = marketDate(new Date(), marketSchedule(c.ticker)?.timezone || timezone);
    const latestQ = db.prepare('SELECT ticker, close, date, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? ORDER BY date DESC LIMIT 1').get(c.ticker, quoteToday);
    const quoteLabel = latestQ && isDemoSource(latestQ.source) ? 'demo (fictitious)' : latestQ && hasVerifiedClose(latestQ) ? 'attested close' : 'not attested';
    const coDivs = dividendsOf.get(c.ticker) ?? [];
    const coFcs = forecastsOf.get(c.ticker) ?? [];
    const coRecos = recosOf.get(c.ticker) ?? [];
    const coLessons = lessonsOf.get(c.ticker) ?? [];
    const exposedStrats = strategies.filter((s) => JSON.parse(s.allocations_json || '[]').some((a) => a.ticker === c.ticker));
    const links = [
      `SECTEUR--${slugify(c.sector)}`,
      ...coFcs.slice(0, 3).map((f) => f.id),
      ...coRecos.slice(0, 2).map((r) => r.id),
      ...exposedStrats.map((s) => `STRAT--${s.slug}`),
    ];
    yield {
      id: c.id,
      type: 'company',
      ticker: c.ticker,
      filename: `${c.ticker}.md`,
      status: 'active',
      links,
      tags: [slugify(c.sector), c.country.toLowerCase(), 'entreprise'],
      source: { name: c.source, url: null, retrieved_at: c.updated },
      autoBody: `# ${c.ticker} — ${c.name}

## Context
- Sector: [[SECTEUR--${slugify(c.sector)}]] (${displayValue(c.sector)}) · Country: ${c.country} · ISIN: ${c.isin || 'unknown'}
- Last recorded price: ${latestQ ? `${latestQ.close} ${c.currency} (${latestQ.date}, ${quoteLabel}, source ${latestQ.source})` : 'missing data'}
- Recorded forecasts: ${coFcs.length} · Lessons learned: ${coLessons.length}
- Exposed strategies: ${exposedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'none'}

## Dividends (announcement · ex-dividend date · payment)
${coDivs.map((d) => `- ${dividendYear(d)} (${displayValue(d.label)}): **${d.amount} ${d.currency}** (${d.yield_pct ?? 'N/A'} %) · status ${d.status}${isDemoSource(d.source) ? ' · demo (fictitious)' : ''} · source ${d.source} · Announcement ${d.announce_date || 'N/A'} · Ex-dividend date ${d.ex_date || 'N/A'} · Payment ${d.pay_date || 'N/A'}`).join('\n') || '- No dividend recorded.'}
`,
    };
    indexRows.push(`- [[${c.ticker}]] — ${c.name} (${displayValue(c.sector)}) · ${latestQ ? `${latestQ.close} ${c.currency} (${latestQ.date}, ${quoteLabel})` : 'N/A'}`);
  }

  yield {
    id: COMPANY_INDEX_ID,
    type: 'company',
    folder: '01_Entreprises',
    filename: '_Index.md',
    sectionName: 'index',
    status: 'active',
    links: companies.map((c) => c.ticker),
    tags: ['index'],
    autoBody: `# Index of tracked companies\n\n${indexRows.join('\n')}`,
  };
}

/** Dividendes (04_Dividendes). */
function* dividendNotes({ dividends }) {
  for (const d of dividends) {
    yield {
      id: d.id,
      type: 'dividend',
      ticker: d.ticker,
      filename: `DIV--${d.ticker}--${d.fiscal_year}-${slugify(d.label)}${d.ex_date ? `-${d.ex_date}` : ''}.md`,
      status: d.status,
      links: [d.ticker],
      tags: ['dividende', slugify(d.ticker)],
      source: { name: d.source, url: null, retrieved_at: d.updated },
      autoBody: `# Dividend ${d.ticker} — ${dividendYear(d)} (${displayValue(d.label)})
- Status: ${d.status} · source: ${d.source}${isDemoSource(d.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Recorded amount: **${d.amount} ${d.currency}** (yield ${d.yield_pct === null ? 'missing data' : `${d.yield_pct} %`})
- Announcement date: ${d.announce_date || 'missing data'}
- Ex-dividend date: ${d.ex_date || 'missing data'}
- Payment date: ${d.pay_date || 'missing data'}`,
    };
  }
}

const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 2 });

/** What one publication says, then what its source does not give: official accounts hold no expectation, and many hold neither cash flow nor debt. */
function publishedFacts(e, before, currency) {
  const known = (value) => value !== null && value !== undefined;
  const amount = (value) => `${COMPACT.format(value)} ${currency}`.trim();
  const share = (value) => `${readable(value)} ${currency}`.trim();
  const growth = e.revenue > 0 && before?.revenue > 0 ? (e.revenue / before.revenue - 1) * 100 : null;
  const aside = (...parts) => { const said = parts.filter(Boolean); return said.length ? ` (${said.join('; ')})` : ''; };
  const facts = [
    ['Revenue', e.revenue, (v) => amount(v) + aside(known(e.revenue_est) && `expected: ${amount(e.revenue_est)}`, growth !== null && `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}% over one year`)],
    ['Earnings per share', e.eps, (v) => share(v) + aside(known(e.eps_est) && `expected: ${share(e.eps_est)}`)],
    ['EBIT margin', e.ebit_margin_pct, (v) => `${Number(v.toFixed(2))}%${aside(known(before?.ebit_margin_pct) && `${Number(before.ebit_margin_pct.toFixed(2))}% a year before`)}`],
    ['Free cash flow', e.fcf, amount], ['Net debt', e.net_debt, amount], ['P/E', e.per, String], ['Guidance', e.guidance || null, String],
  ];
  const absent = facts.filter(([, value]) => !known(value)).map(([label]) => label);
  return [...facts.filter(([, value]) => known(value)).map(([label, value, text]) => `- ${label}: ${text(value)}`), ...(absent.length ? [`- Not given by this source: ${absent.join(', ')}`] : [])].join('\n');
}

/** Résultats (03_Resultats). */
function* earningsNotes({ earnings, companies }) {
  const currencies = new Map(companies.map((company) => [company.ticker, company.currency]));
  const published = byTicker(earnings);
  for (const e of earnings) {
    const currency = filingCurrency(e.source) || currencies.get(e.ticker) || '';
    yield {
      id: e.id,
      type: 'earnings',
      ticker: e.ticker,
      filename: `${e.period}--${e.ticker}.md`,
      status: 'published',
      links: [e.ticker],
      tags: ['resultats', slugify(e.ticker)],
      source: { name: e.source, url: null, retrieved_at: e.date_publication },
      autoBody: `# Earnings ${e.ticker} — ${e.period}
- Source: ${e.source}${isDemoSource(e.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Publication date: ${e.date_publication}
${publishedFacts(e, sameYearBefore(e, published.get(e.ticker), currency), currency)}`,
    };
  }
}

/** Secteurs (08_Macro_Secteurs). */
function* sectorNotes({ companies, sectors }) {
  for (const sec of sectors.names) {
    const secCos = companies.filter((c) => c.sector === sec).map((c) => c.ticker);
    yield {
      id: `sector_${slugify(sec)}`,
      type: 'sector',
      filename: `SECTEUR--${slugify(sec)}.md`,
      status: 'active',
      links: secCos,
      tags: ['secteur', slugify(sec)],
      autoBody: `# Sector — ${displayValue(sec)}\n\nTracked companies: ${secCos.map((t) => `[[${t}]]`).join(', ')}`,
    };
  }
}

/** Macro (08_Macro_Secteurs). */
function* macroNotes({ macros, sectors }) {
  // Une note par INDICATEUR (dernière période connue) : plusieurs indicateurs partagent un thème
  // (ex. cinq taux de change « Change et liquidité »), et un signal par jour multiplierait les notes.
  const latestByIndicator = new Map();
  for (const m of latestBySeries(macros)) {
    const key = slugify(m.indicator || m.theme);
    const prev = latestByIndicator.get(key);
    if (!prev || String(m.period) > String(prev.period)) latestByIndicator.set(key, m);
  }
  for (const [indicatorSlug, m] of latestByIndicator) {
    const mSectors = JSON.parse(m.sectors_json || '[]');
    yield {
      id: `macro_indicator_${indicatorSlug}`,
      type: 'macro',
      filename: `MACRO--${indicatorSlug}.md`,
      status: 'active',
      links: sectors.links(mSectors),
      tags: ['macro', slugify(m.theme)],
      source: { name: m.source, url: null, retrieved_at: m.updated },
      autoBody: `# Macro — ${m.theme}
- Source: ${m.source}${isDemoSource(m.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''}
- Indicator: ${m.indicator} = **${m.value ?? 'missing data'} ${m.unit || ''}** (${m.period})
- Direction: ${m.direction} · Impact duration: **${m.impact_duration_days} days** · Severity: **${m.severity}**
- Exposed sectors: ${sectors.text(mSectors) || 'none'}`,
    };
  }
}

/** Actualités (09_Actualites) avec propagation graphe → entreprises → secteurs → prévisions ouvertes → stratégies. */
function* newsNotes({ newsList, forecasts, strategies, sectors }) {
  const open = openForecasts(forecasts);
  for (const n of newsList) {
    const nTickers = JSON.parse(n.tickers_json || '[]');
    const nSectors = JSON.parse(n.sectors_json || '[]');
    const impactedFcs = [...new Set(nTickers)].flatMap((ticker) => issuedBy(open.get(ticker) ?? [], n.date, CITED_FORECASTS))
      .sort((a, b) => (a.issued_at < b.issued_at ? 1 : a.issued_at > b.issued_at ? -1 : 0)).slice(0, CITED_FORECASTS);
    const impactedStrats = strategies.filter((s) => {
      const secs = JSON.parse(s.sectors_json || '[]');
      return secs.some((sec) => nSectors.includes(sec));
    });
    const links = [
      ...nTickers,
      ...sectors.links(nSectors),
      ...impactedFcs.map((f) => f.id),
      ...impactedStrats.map((s) => `STRAT--${s.slug}`),
    ];
    yield {
      id: n.id,
      type: 'news',
      ticker: nTickers[0] || null,
      filename: `NEWS--${n.date}--${slugify(n.title)}.md`,
      status: 'published',
      links,
      tags: ['actualite', n.impact, ...(n.regulation ? ['reglementation'] : [])],
      source: { name: n.source, url: n.url, retrieved_at: n.updated },
      autoBody: `# ${n.title}

## Context
- Date: ${n.date} · Source: ${n.source}${isDemoSource(n.source) ? ' · FICTITIOUS DEMO EXAMPLE' : ''} · Impact: **${n.impact}** · Sentiment: ${n.sentiment} · Regulatory: ${n.regulation ? 'yes' : 'no'}
- Related companies: ${nTickers.map((t) => `[[${t}]]`).join(', ') || 'none'}
- Open forecasts to review: ${impactedFcs.map((f) => `[[${f.id}]]`).join(', ') || 'none'}
- Exposed strategies: ${impactedStrats.map((s) => `[[STRAT--${s.slug}]]`).join(', ') || 'none'}

## Summary
${n.summary}`,
    };
  }
}

/**
 * The same rows, in the same order, with all their columns. They are read when their notes are about to be written: a year of forecasts for 48 stocks weighs 145 MB, and
 * reading them in one go made the whole application wait. A row removed in the meantime has no note to write.
 */
function* inFull(db, table, rows) {
  const read = db.prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`);
  for (let from = 0; from < rows.length; from += ROWS_AT_A_TIME) {
    const ids = rows.slice(from, from + ROWS_AT_A_TIME).map((row) => row.id);
    const found = new Map(read.all(JSON.stringify(ids)).map((row) => [row.id, row]));
    for (const id of ids) if (found.has(id)) yield found.get(id);
  }
}

/** Prévisions (05_Previsions). */
function* forecastNotes({ db, forecasts, timezone }) {
  for (const f of inFull(db, 'forecasts', forecasts)) {
    const invalidation = JSON.parse(f.invalidation_json || '[]');
    const drivers = JSON.parse(f.drivers_json || '[]');
    yield {
      id: f.id,
      type: 'forecast',
      ticker: f.ticker,
      filename: `${forecastNoteName(f)}.md`,
      status: f.status,
      confidence: f.confidence,
      links: [f.ticker],
      tags: ['prevision', slugify(f.ticker), f.status],
      source: { name: f.source, url: null, retrieved_at: f.issued_at },
      autoBody: `# Forecast ${f.ticker} (${f.horizon}) — ${f.id}

## Context
- Issued on ${f.issued_at} · Target date: ${f.target_date} · Status: **${f.status}** · Source: ${f.source}${isDemoSource(f.source) ? ' · FICTITIOUS DEMO FORECAST' : ''}
- Reference: ${f.reference_price} · Range: P10 **${f.p10}** · P50 **${f.p50}** (${f.expected_return_pct}%) · P90 **${f.p90}**
- Confidence: ${f.confidence} · Degraded mode: ${f.degraded ? 'YES' : 'no'}
${f.status === 'resolved' ? `- Outcome ${hasVerifiedOutcome(f, { timezone: timezone }) ? `attested as of ${f.outcome_quote_date} (source ${f.outcome_quote_source})` : 'unverified or demo'}: ${f.outcome_price} · Error: ${f.error_pct}% · Brier: ${hasVerifiedOutcome(f, { timezone: timezone }) && f.brier !== null ? f.brier : 'not retained'}` : '- Awaiting resolution at the target date.'}

## Factors & Invalidations
${drivers.map((d) => `- [${displayValue(d.layer)}] direction ${d.direction} (weight ${d.weight}): ${d.label}`).join('\n')}
${invalidation.map((inv) => `- Invalidation: ${inv.condition} → ${inv.action}`).join('\n')}`,
    };
  }
}

/** Recommandations (06_Recommandations). */
function* recommendationNotes({ db, recos }) {
  for (const r of inFull(db, 'recommendations', recos)) {
    const args = JSON.parse(r.arguments_json || '[]');
    yield {
      id: r.id,
      type: 'recommendation',
      ticker: r.ticker,
      filename: `${recommendationNoteName(r)}.md`,
      status: r.status,
      confidence: r.conviction,
      links: [r.ticker, r.forecast_id],
      tags: ['recommandation', r.action, slugify(r.ticker)],
      source: { name: r.source, url: null, retrieved_at: r.updated },
      autoBody: `# Recommendation ${r.ticker}: ${String(displayValue(r.action)).toUpperCase()}

## Context
- Thesis: ${r.thesis}
- Conviction: ${r.conviction} · Invalidation: ${r.invalidation_level} · Review: ${r.review_date}
- Related forecast: [[${r.forecast_id}]]

## Tagged arguments
${args.map((a) => `- [${a.tag}] ${a.text} _(source: ${a.source || 'model'})_`).join('\n')}`,
    };
  }
}

/** Résultat historique d'une stratégie, toujours accompagné de sa méthode et de ses limites. */
function performanceText(db, slug) {
  const backtest = db.prepare('SELECT * FROM strategy_backtests WHERE strategy_slug = ? ORDER BY created DESC, id DESC LIMIT 1').get(slug);
  if (!backtest) {
    const legacy = db.prepare('SELECT * FROM strategy_runs WHERE strategy_slug = ? ORDER BY created DESC, id DESC LIMIT 1').get(slug);
    return legacy ? 'Old simulation or unverified result: method and sources insufficiently documented, do not interpret as a backtest.' : 'No historical result recorded.';
  }
  let methodology = {};
  try { methodology = JSON.parse(backtest.methodology_json); } catch { /* signale l'absence de méthode lisible */ }
  const metric = (value) => value === null ? 'missing data' : `${value} %`;
  const limitations = Array.isArray(methodology.limitations) ? methodology.limitations : ['Unreadable methodology: check the database.'];
  return `Historical price reconstruction, current allocation — ${backtest.period} · ${backtest.observations} attested observations · return ${metric(backtest.total_return)} · CAGR ${metric(backtest.cagr)} · drawdown ${metric(backtest.max_drawdown)}.\n- ${limitations.join(' ')}`;
}

/** Stratégies (07_Strategies). */
function* strategyNotes({ db, strategies }) {
  for (const s of strategies) {
    const allocs = JSON.parse(s.allocations_json || '[]');
    yield {
      id: s.id,
      type: 'strategy',
      filename: `STRAT--${s.slug}.md`,
      status: s.status,
      links: allocs.map((a) => a.ticker),
      tags: ['strategie', s.author, s.risk_level],
      source: { name: s.source, url: null, retrieved_at: s.updated },
      autoBody: `# Strategy — ${s.name}
- Author: ${s.author} · Horizon: ${s.horizon} · Risk: ${s.risk_level} · Status: ${s.status} · Source: ${s.source}
- Thesis: ${s.thesis}

## Result and method
- ${performanceText(db, s.slug)}

## Allocation
${allocs.map((a) => `- [[${a.ticker}]]: **${Math.round(a.weight * 100)} %** — ${a.rationale}`).join('\n')}`,
    };
  }
}

/** Serveurs Discord (10_Discord) : créer les cibles avant de lier les contributeurs. */
function* discordServerNotes({ contributors }) {
  const discordServers = [...new Set(contributors.map((c) => c.server).filter(Boolean))];
  for (const server of discordServers) {
    const members = contributors.filter((c) => c.server === server);
    yield {
      id: `discord_server_${slugify(server)}`,
      type: 'discord_source',
      filename: `SERVEUR--${slugify(server)}.md`,
      status: 'active',
      links: members.map((c) => c.id),
      tags: ['discord', 'serveur'],
      autoBody: `# Discord server — ${server}\n\nTracked contributors: ${members.map((c) => `[[${c.id}]]`).join(', ') || 'none'}.`,
    };
  }
}

/** Contributeurs Discord (10_Discord). */
function* contributorNotes({ db, contributors, timezone }) {
  for (const c of contributors) {
    const score = getVerifiedContributorScore(db, c.handle, { timezone: timezone });
    yield {
      id: c.id,
      type: 'discord_contributor',
      filename: `CONTRIB--${slugify(c.handle)}.md`,
      status: score.reliability_tier,
      confidence: score.shrunk_score,
      links: [`SERVEUR--${slugify(c.server)}`],
      tags: ['discord', score.reliability_tier],
      autoBody: `# Discord contributor — ${c.handle}
- Server: ${c.server} · Eligible directional resolutions: **${score.n_resolved}** · Unattested: ${score.n_unverified} · Other exclusions: ${score.n_ineligible} · Hit rate: ${score.hit_rate ?? 'missing data'}
- Discord Brier: missing data (extraction confidence is not a probability of success).
- Bayesian score (α=20): **${score.shrunk_score}** · Tier: **${score.reliability_tier}** · Layer 7 weight: ${score.layer_weight}`,
    };
  }
}

/** Signaux Discord (10_Discord). */
function* discordSignalNotes({ discordFcs }) {
  for (const df of discordFcs) {
    yield {
      id: df.id,
      type: 'discord_forecast',
      ticker: df.ticker,
      filename: `DISCORD-FC--${df.posted_at.slice(0, 10)}--${slugify(df.id)}.md`,
      status: df.status,
      confidence: df.extraction_confidence,
      links: [df.ticker, `CONTRIB--${slugify(df.author)}`].filter(Boolean),
      tags: ['discord', 'prevision'],
      autoBody: `# Discord signal — ${df.ticker || 'N/A'} (${df.author})
- Direction: ${df.direction} · Ref. price: ${df.reference_price} · Target: ${df.target_price} · Deadline: ${df.deadline}
- Status: ${df.status} · Extraction confidence: ${df.extraction_confidence}
- Raw text: > ${df.raw_text}`,
    };
  }
}

/** Leçons d'apprentissage (11_Apprentissage). */
function* lessonNotes({ lessons }) {
  for (const l of lessons) {
    yield {
      id: l.id,
      type: 'lesson',
      ticker: l.ticker,
      filename: `LESSON--${l.date}--${slugify(l.id)}.md`,
      status: l.applied ? 'applied' : 'open',
      links: [l.ticker, l.trigger_forecast].filter(Boolean),
      tags: ['apprentissage', l.responsible_layer, l.error_type],
      autoBody: `# Lesson — ${l.date} (${l.ticker || 'global'})
- Triggering forecast: ${l.trigger_forecast || 'N/A'} · Part at fault: **${displayValue(l.responsible_layer)}**
- Error type: ${l.error_type} (${l.error_pct ?? 'N/A'} %)
- Analysis: ${l.description}
- Policy change: ${l.policy_change}`,
    };
  }
}

/** Rapports hebdomadaires (12_Rapports_Hebdo). */
function* reportNotes({ reports, forecasts }) {
  for (const rep of reports) {
    yield {
      id: rep.id,
      type: 'weekly_report',
      filename: `RAPPORT--${rep.week_iso}.md`,
      status: rep.status,
      links: issuedBy(forecasts, rep.published_at, 5).map((f) => f.id),
      tags: ['rapport-hebdo', rep.week_iso],
      autoBody: rep.markdown,
    };
  }
}

/** Toutes les notes, dans l'ordre d'écriture : une note citée par une autre est créée avant elle quand c'est possible. */
export const NOTE_SECTIONS = Object.freeze([
  companyNotes, dividendNotes, earningsNotes, sectorNotes, macroNotes, newsNotes, forecastNotes, recommendationNotes,
  strategyNotes, discordServerNotes, contributorNotes, discordSignalNotes, lessonNotes, reportNotes,
]);
