import { queueSecFilings, pendingSecFilings, startSecAttempt, failSecAttempt, secQueueNeedsReview } from './secQueue.js';
/** SEC Form 4 : extraction bornée sans résolution d’entités externes.
 * Les valeurs de marché ne sont ni estimées ni imputées. Voir docs/INSIDER.md.
 */
import { randomUUID } from 'node:crypto';
import { normalizeSecTimestamp, normalizeSecForm } from './secMetadata.js';
import { isValidCivilDate } from '../engine/marketQuotes.js';
import { createSecClient } from './secClient.js';
import { readIngestionCheckpoint, startingAt, writeIngestionCheckpoint } from './checkpoints.js';

function sections(xml, tag) {
  return [...String(xml).matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi'))].map((m) => m[1]);
}
function text(xml, tag) {
  const value = sections(xml, tag)[0];
  if (value === undefined) return null;
  // Les footnotes ne doivent pas contaminer une valeur numérique.
  const plain = value.replace(/<footnoteId\b[^>]*\/?>(?:<\/footnoteId>)?/gi, '').replace(/<[^>]*>/g, '').trim();
  return plain.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[entity])) || null;
}
const number = (value) => value !== null && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : null;
const bool = (value) => /^(1|true)$/i.test(value || '') ? 1 : /^(0|false)$/i.test(value || '') ? 0 : null;
const decode = (value) => value.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" }[entity]));
const clip = (value, max) => (value === null || value === undefined ? null : String(value).slice(0, max));

/**
 * Champs d'une transaction susceptibles de porter une note de bas de page (schéma SEC ownership X0508).
 * Une note indique souvent qu'une valeur est particulière : prix moyen pondéré d'une fourchette, date d'exercice
 * conditionnée à une acquisition, détention via une fiducie… Elle est conservée telle quelle, jamais interprétée.
 */
const FOOTNOTED_FIELDS = ['securityTitle', 'transactionDate', 'deemedExecutionDate', 'transactionCoding', 'transactionTimeliness',
  'transactionShares', 'transactionPricePerShare', 'transactionAcquiredDisposedCode', 'sharesOwnedFollowingTransaction',
  'directOrIndirectOwnership', 'natureOfOwnership', 'conversionOrExercisePrice', 'exerciseDate', 'expirationDate',
  'underlyingSecurityTitle', 'underlyingSecurityShares'];

/** Textes des notes du document : identifiant → texte brut (balises retirées, blancs normalisés, borné). */
function footnoteTexts(xml) {
  const out = new Map();
  const block = sections(xml, 'footnotes')[0] || '';
  for (const m of block.matchAll(/<footnote\s+id="([A-Za-z0-9_-]{1,16})"\s*>([\s\S]*?)<\/footnote>/gi)) {
    out.set(m[1], decode(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([.,;:!?)])/g, '$1').trim().slice(0, 2000));
  }
  return out;
}

/** Notes référencées par une transaction, avec les champs qui y renvoient (ordre d'apparition). */
function transactionFootnotes(entry, texts) {
  const byId = new Map();
  for (const field of FOOTNOTED_FIELDS) {
    const section = sections(entry, field)[0];
    if (!section) continue;
    for (const m of section.matchAll(/<footnoteId\s+id="([A-Za-z0-9_-]{1,16})"\s*\/?>/gi)) {
      const item = byId.get(m[1]) || { id: m[1], fields: [], text: texts.get(m[1]) ?? null };
      if (!item.fields.includes(field)) item.fields.push(field);
      byId.set(m[1], item);
    }
  }
  return [...byId.values()];
}

/** The day of an `xs:date`, which may carry a time zone (2026-12-10-05:00). */
const civilDay = (value) => value?.replace(/^(\d{4}-\d{2}-\d{2})(?:Z|[+-]\d{2}:\d{2})$/, '$1') ?? null;

export function parseForm4Xml(xml, context = {}) {
  if (typeof xml !== 'string' || xml.length > 5_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Unsupported ownership XML.');
  if (!sections(xml, 'ownershipDocument').length) throw new Error('Missing ownership document.');
  const formType = normalizeSecForm(context.formType);
  const acceptedAt = normalizeSecTimestamp(context.acceptedAt);
  const retrievedAt = normalizeSecTimestamp(context.retrievedAt);
  const issuer = sections(xml, 'issuer')[0] || '';
  const owners = sections(xml, 'reportingOwner').map((owner) => ({
    reporting_owner_cik: text(owner, 'rptOwnerCik'),
    reporting_owner_name: text(owner, 'rptOwnerName'),
    officer_title: text(owner, 'officerTitle'),
    is_director: bool(text(owner, 'isDirector')) ?? 0,
    is_officer: bool(text(owner, 'isOfficer')) ?? 0,
    is_ten_percent_owner: bool(text(owner, 'isTenPercentOwner')) ?? 0,
  })).filter((owner) => owner.reporting_owner_cik && owner.reporting_owner_name);
  const transactions = [];
  const notes = footnoteTexts(xml);
  for (const [tag, instrument] of [['nonDerivativeTransaction', 'non_derivative'], ['derivativeTransaction', 'derivative']]) {
    sections(xml, tag).forEach((entry, index) => {
      const date = civilDay(text(entry, 'transactionDate'));
      const code = text(entry, 'transactionCode');
      if (!isValidCivilDate(date) || !code) return;
      const shares = number(text(entry, 'transactionShares'));
      const price = number(text(entry, 'transactionPricePerShare'));
      const nature = text(entry, 'directOrIndirectOwnership');
      const acquiredDisposed = text(entry, 'transactionAcquiredDisposedCode');
      const timeliness = text(entry, 'transactionTimeliness');
      const deemed = text(entry, 'deemedExecutionDate');
      const footnotes = transactionFootnotes(entry, notes);
      const derivative = instrument === 'derivative';
      const civil = (value) => (isValidCivilDate(civilDay(value)) ? civilDay(value) : null);
      // Champs complémentaires (migration 023) : inconnu = null, jamais une valeur par défaut.
      const details = {
        security_title: clip(text(entry, 'securityTitle'), 200),
        acquired_disposed: acquiredDisposed === 'A' || acquiredDisposed === 'D' ? acquiredDisposed : null,
        transaction_timeliness: timeliness === 'E' || timeliness === 'L' ? timeliness : null,
        deemed_execution_date: civil(deemed),
        equity_swap_involved: bool(text(entry, 'equitySwapInvolved')),
        nature_of_ownership: clip(text(entry, 'natureOfOwnership'), 200),
        conversion_or_exercise_price: derivative ? number(text(entry, 'conversionOrExercisePrice')) : null,
        exercise_date: derivative ? civil(text(entry, 'exerciseDate')) : null,
        expiration_date: derivative ? civil(text(entry, 'expirationDate')) : null,
        underlying_security_title: derivative ? clip(text(entry, 'underlyingSecurityTitle'), 200) : null,
        underlying_shares: derivative ? number(text(entry, 'underlyingSecurityShares')) : null,
        footnotes_json: footnotes.length ? JSON.stringify(footnotes) : null,
      };
      for (const owner of owners) transactions.push({
        ...details,
        ...owner,
        transaction_index: `${instrument}:${index}`,
        instrument_type: instrument,
        cik: text(issuer, 'issuerCik') || context.cik,
        ticker: text(issuer, 'issuerTradingSymbol') || context.ticker || null,
        issuer_name: text(issuer, 'issuerName') || context.issuerName,
        transaction_date: date,
        filing_date: context.filingDate,
        form_type: formType, accepted_at: acceptedAt, retrieved_at: retrievedAt,
        transaction_code: code,
        shares, price_per_share: price,
        total_value: shares !== null && price !== null && Number.isFinite(shares * price) ? shares * price : null,
        shares_owned_after: number(text(entry, 'sharesOwnedFollowingTransaction')),
        ownership_nature: nature === 'D' ? 'Direct' : nature === 'I' ? 'Indirect' : null,
        is_10b5_plan: bool(text(xml, 'aff10b5One')),
        accession_number: context.accessionNumber,
        filing_url: context.filingUrl,
        source: 'sec_edgar',
      });
    });
  }
  return transactions;
}

/** Contact par défaut réservé aux helpers autonomes ; les adaptateurs ont leur propre client. */
let defaultContact = '';
export function configureSecContact(contact) { defaultContact = contact; }
const helperClients = new WeakMap();
const tickerCaches = new WeakMap();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function resolveClient(options) {
  if (options.client) return options.client;
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs || 8000;
  let entry = helperClients.get(fetchImpl);
  if (!entry || entry.contact !== defaultContact || entry.timeoutMs !== timeoutMs) {
    entry = { contact: defaultContact, timeoutMs, client: createSecClient({ contact: defaultContact, fetchImpl, timeoutMs }) };
    helperClients.set(fetchImpl, entry);
  }
  return entry.client;
}
function assertCik(cik) {
  if (!/^\d{1,10}$/.test(String(cik)) || Number(cik) < 1) throw new Error('Invalid SEC CIK.');
}
function assertLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid filing limit.');
}

/** Cache par client, rafraîchissement atomique et expirant ; aucune réponse erronée mise en cache. */
export async function getCikForTicker(ticker, options = {}) {
  if (typeof ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,24}$/.test(ticker)) throw new Error('Invalid ticker.');
  const client = resolveClient(options);
  let cache = tickerCaches.get(client);
  if (!cache || Date.now() - cache.at >= CACHE_TTL_MS) {
    const body = await client.text('https://www.sec.gov/files/company_tickers.json', { signal: options.signal });
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid SEC ticker catalogue.');
    const values = Object.values(data);
    const map = new Map();
    for (const entry of values) {
      if (!entry || typeof entry.ticker !== 'string' || !/^[A-Za-z0-9.^_-]{1,24}$/.test(entry.ticker) || !/^\d{1,10}$/.test(String(entry.cik_str)) || Number(entry.cik_str) < 1) throw new Error('Invalid SEC ticker catalogue.');
      map.set(entry.ticker.toUpperCase(), String(entry.cik_str).padStart(10,'0'));
    }
    if (!map.size) throw new Error('Empty SEC ticker catalogue.');
    cache = { at: Date.now(), map };
    tickerCaches.set(client, cache);
  }
  return cache.map.get(ticker.toUpperCase()) || null;
}

/** Dépôts récents seulement ; les métadonnées malformées ne deviennent pas une absence d’activité. */
export async function getForm4Filings(cik, options = {}) {
  assertCik(cik);
  const limit = options.limit ?? 10;
  assertLimit(limit);
  const client = resolveClient(options);
  const body = await client.text(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10,'0')}.json`, { signal: options.signal });
  const data = JSON.parse(body);
  const recent = data.filings?.recent;
  if (!recent || !Array.isArray(recent.form) || !Array.isArray(recent.accessionNumber) || !Array.isArray(recent.filingDate) || recent.form.length !== recent.accessionNumber.length || recent.form.length !== recent.filingDate.length) throw new Error('Invalid SEC submissions.');
  for (const field of ['acceptanceDateTime','primaryDocument']) {
    if (recent[field] !== undefined && (!Array.isArray(recent[field]) || recent[field].length !== recent.form.length)) throw new Error('Invalid SEC optional metadata.');
  }
  const filings = [];
  for (let i = 0; i < recent.form.length && filings.length < limit; i++) {
    if (!['4','4/A'].includes(recent.form[i])) continue;
    if (!/^\d{10}-\d{2}-\d{6}$/.test(recent.accessionNumber[i]) || !isValidCivilDate(recent.filingDate[i])) throw new Error('Invalid SEC filing metadata.');
    filings.push({ accessionNumber: recent.accessionNumber[i], filingDate: recent.filingDate[i], formType: recent.form[i], acceptedAt: normalizeSecTimestamp(recent.acceptanceDateTime?.[i]), primaryDocument: recent.primaryDocument?.[i] || null });
  }
  return filings;
}

export async function fetchForm4(cik, accessionNumber, options = {}) {
  assertCik(cik);
  if (!/^\d{10}-\d{2}-\d{6}$/.test(accessionNumber)) throw new Error('Invalid filing identifier.');
  const client = resolveClient(options);
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accessionNumber.replace(/-/g,'')}/`;
  const index = JSON.parse(await client.text(`${url}index.json`, { signal: options.signal }));
  if (!Array.isArray(index.directory?.item)) throw new Error('Invalid SEC filing index.');
  // Un index hostile ne doit pas déclencher une boucle réseau illimitée.
  const candidates = index.directory.item.filter((item) => typeof item?.name === 'string' && /^[a-zA-Z0-9_.-]+\.xml$/i.test(item.name));
  const preferred = options.primaryDocument;
  candidates.sort((a,b) => Number(b.name === preferred) - Number(a.name === preferred));
  for (const item of candidates.slice(0,10)) {
    const xmlUrl = new URL(item.name,url).href;
    const xml = await client.text(xmlUrl, { signal: options.signal });
    if (/<ownershipDocument[\s>]/.test(xml)) return { xml, url: xmlUrl };
  }
  throw new Error('Ownership XML not found.');
}

/**
 * The SEC lists under a company the Form 4 of its insiders, and also those that it files itself on the shares it holds in another one (Berkshire, banks, funds). These say
 * nothing of its own insiders: nothing to keep, and nothing to check either.
 */
function declaresAsHolder(xml, cik) {
  const issuer = text(sections(xml, 'issuer')[0] || '', 'issuerCik');
  return Boolean(issuer) && Number(issuer) !== Number(cik) && sections(xml, 'reportingOwner').some((owner) => Number(text(owner, 'rptOwnerCik')) === Number(cik));
}

/**
 * Transactions of a Form 4 of the company `context.cik`. `read: false`: nothing usable was found where there should be something. The document names one symbol of the
 * company, not always the one that is followed (GOOG for GOOGL, BRK-B for BRK.B).
 */
function form4Rows(xml, context, watched) {
  if (declaresAsHolder(xml, context.cik)) return { rows: [], read: true };
  const rows = parseForm4Xml(xml, context);
  if (rows.some((row) => Number(row.cik) !== Number(context.cik))) throw new Error('SEC issuer mismatch.');
  for (const row of rows) if (!watched.includes(row.ticker)) row.ticker = context.ticker;
  return { rows, read: rows.length > 0 };
}

/** Une exécution a un budget global inférieur au timeout scheduler (180 s). */
export function createInsiderAdapter({ db, config, fetchImpl = fetch }) {
  const client = createSecClient({ contact: config.secContactEmail, fetchImpl, quotaDb: db, timeoutMs: config.liveFetchTimeoutMs || 8000 });
  const requestedBudget = config.insiderFetchBudgetMs ?? 120_000;
  if (!Number.isInteger(requestedBudget) || requestedBudget < 1) throw new Error('Invalid SEC collection budget.');
  const budgetMs = Math.min(requestedBudget,150_000);
  return async ({ signal: externalSignal } = {}) => {
    if (db.isTransaction) throw Object.assign(new Error('SEC durable journal requires autocommit.'),{code:'SEC_JOURNAL_FAILED'});
    const watched = db.prepare('SELECT ticker FROM companies WHERE watchlist = 1 ORDER BY ticker').all().map((row) => row.ticker);
    if (!watched.length) return [];
    // Relire chaque fois : nouvel adaptateur/processus et modifications de watchlist.
    const tickers = startingAt(watched,readIngestionCheckpoint(db,'insider_edgar')?.nextTicker ?? null);
    const controller = new AbortController();
    const signal = externalSignal ? AbortSignal.any([externalSignal,controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), budgetMs);
    const transactions = [], failed = new Set();
    const observations = [], attemptId = randomUUID();
    let budgetExhausted = false;
    try {
      for (let index = 0; index < tickers.length; index++) {
        const ticker = tickers[index];
        try {
          signal.throwIfAborted();
          if (secQueueNeedsReview(db,ticker)) failed.add(ticker);
          let queued = pendingSecFilings(db,ticker);
          if (!queued.length) {
            const cik = await getCikForTicker(ticker,{ client, signal });
            if (!cik) { failed.add(ticker); continue; }
            const filings = await getForm4Filings(cik,{ client, signal, limit:5 });
            signal.throwIfAborted();
            queueSecFilings(db,cik,ticker,filings);
            queued = pendingSecFilings(db,ticker);
          }
          const pending = queued.map((row) => ({
            attempt_id:attemptId,accession_number:row.accession_number,cik:row.cik,ticker,
            form_type:row.form_type,filing_date:row.filing_date,accepted_at:row.accepted_at,
            observed_at:new Date().toISOString(),retrieved_at:null,filing_url:null,
            status:'discovered',error_code:null,row_count:null,
          }));
          observations.push(...pending);
          for (const [filingIndex,queuedRow] of queued.entries()) {
            const cik=queuedRow.cik;
            const filing={accessionNumber:queuedRow.accession_number,filingDate:queuedRow.filing_date,formType:queuedRow.form_type,acceptedAt:queuedRow.accepted_at,primaryDocument:queuedRow.primary_document};
            const observation=pending[filingIndex];
            signal.throwIfAborted();
            try {
              startSecAttempt(db,queuedRow,attemptId);
              const { xml, url } = await fetchForm4(cik,filing.accessionNumber,{ client, signal, primaryDocument:filing.primaryDocument });
              signal.throwIfAborted();
              observation.retrieved_at=new Date().toISOString();
              observation.filing_url=url;
              const { rows:parsed, read } = form4Rows(xml,{ cik,ticker,issuerName:ticker,accessionNumber:filing.accessionNumber,filingDate:filing.filingDate,filingUrl:url,formType:filing.formType,acceptedAt:filing.acceptedAt,retrievedAt:observation.retrieved_at },watched);
              // Pas de succès silencieux pour une pièce sans identité exploitable.
              observation.row_count=parsed.length;
              observation.status=parsed.length ? 'parsed' : 'no_usable_rows';
              if (!read) failed.add(ticker);
              transactions.push(...parsed);
            } catch (err) {
              if (err?.code==='SEC_JOURNAL_FAILED') throw err;
              observation.status=observation.retrieved_at ? 'parse_failed' : 'fetch_failed';
              observation.error_code=controller.signal.aborted ? 'SEC_BUDGET_EXHAUSTED' : observation.retrieved_at ? 'SEC_PARSE_FAILED' : 'SEC_FETCH_FAILED';
              if (!externalSignal?.aborted) failSecAttempt(db,queuedRow,attemptId,observation.error_code);
              failed.add(ticker);
              if (signal.aborted) throw signal.reason;
            }
          }
        } catch (err) { if(err?.code==='SEC_JOURNAL_FAILED')throw err; failed.add(ticker); }
        if (signal.aborted) {
          budgetExhausted = controller.signal.aborted;
          // Une interruption répétée ne doit pas affamer la fin de la watchlist.
          writeIngestionCheckpoint(db,'insider_edgar',tickers[(index + 1) % tickers.length]);
          for (const pending of tickers.slice(index)) failed.add(pending);
          break;
        }
      }
      if (!signal.aborted) writeIngestionCheckpoint(db,'insider_edgar',null);
      if (externalSignal?.aborted) throw Object.assign(new Error('Insider collection aborted.'),{ code:'SEC_ABORTED' });
      if (failed.size === tickers.length && !transactions.length) throw Object.assign(new Error('Insider transactions unavailable for all tickers.'),{ code:budgetExhausted?'SEC_BUDGET_EXHAUSTED':'SEC_UNAVAILABLE', observations });
      Object.defineProperties(transactions, {
        observations:{ value:observations,enumerable:false },
        failed_tickers:{ value:[...failed],enumerable:false },
        budget_exhausted:{ value:budgetExhausted,enumerable:false },
      });
      return transactions;
    } finally { clearTimeout(timer); }
  };
}
