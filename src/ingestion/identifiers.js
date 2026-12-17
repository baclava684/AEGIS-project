/**
 * Identifiants d'instruments : ISIN -> LEI (GLEIF, CC0, sans clé) et ISIN -> FIGI (OpenFIGI,
 * gratuit sans clé, limité à 10 jobs par requête et ~25 requêtes/min sans clé).
 *
 * Règles : valeur absente = `null` (jamais inventée) ; erreurs réseau assainies ; aucune
 * redirection suivie ; la clé OpenFIGI est optionnelle et n'apparaît jamais dans les erreurs.
 */

const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const LEI_RE = /^[A-Z0-9]{18}[0-9]{2}$/;
const USER_AGENT = 'Meridien/1.0 (+https://meridien.local)';
export const GLEIF_URL = 'https://api.gleif.org/api/v1/lei-records';
export const OPENFIGI_URL = 'https://api.openfigi.com/v3/mapping';
const MAX_JOBS_PER_BATCH = 10;
const MIN_INTERVAL_NO_KEY_MS = 2_500;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Contrôle de format + somme de contrôle Luhn (ISO 6166). */
export function isValidIsin(value) {
  const isin = String(value || '').trim().toUpperCase();
  if (!ISIN_RE.test(isin)) return false;
  const digits = [...isin].map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)).join('');
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function isValidLei(value) {
  return LEI_RE.test(String(value || '').trim().toUpperCase());
}

function strOrNull(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
}

/** Réponse GLEIF `lei-records` -> [{lei, legal_name, status, jurisdiction}] (LEI invalides écartés). */
export function parseGleifRecords(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : [];
  const out = [];
  for (const rec of data) {
    const attrs = rec?.attributes || {};
    const lei = String(attrs.lei || rec?.id || '').trim().toUpperCase();
    if (!isValidLei(lei)) continue;
    const entity = attrs.entity || {};
    out.push({
      lei,
      legal_name: strOrNull(entity.legalName?.name),
      status: strOrNull(entity.status),
      jurisdiction: strOrNull(entity.jurisdiction),
    });
  }
  return out;
}

/** Retourne le premier enregistrement ACTIVE s'il existe, sinon le premier ; `null` si rien. */
export async function lookupLeiByIsin({ isin, fetchText, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  const code = String(isin || '').trim().toUpperCase();
  if (!isValidIsin(code)) throw new Error('ISIN invalide.');
  if (typeof fetchText !== 'function') throw new Error('fetchText requis.');
  const url = `${GLEIF_URL}?filter[isin]=${encodeURIComponent(code)}`;
  const text = await fetchText(url, { fetchImpl, timeoutMs, headers: { Accept: 'application/vnd.api+json' } });
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error('Réponse GLEIF illisible.'); }
  const records = parseGleifRecords(payload);
  if (!records.length) return { isin: code, lei: null, legal_name: null, status: null, jurisdiction: null };
  const best = records.find((r) => r.status === 'ACTIVE') || records[0];
  return { isin: code, ...best };
}

/**
 * Réponse OpenFIGI (tableau parallèle aux jobs) -> une ligne par job, champs `null` si absents.
 * Un job en erreur/avertissement (« No identifier found ») donne des champs `null`.
 */
export function parseOpenFigi(payload, jobs = []) {
  const results = Array.isArray(payload) ? payload : [];
  return jobs.map((job, i) => {
    const entry = results[i];
    const list = Array.isArray(entry?.data) ? entry.data : [];
    const row = list.find((d) => !job.exchCode || d?.exchCode === job.exchCode) || list[0] || null;
    return {
      isin: job.isin,
      exchCode: job.exchCode ?? null,
      figi: strOrNull(row?.figi),
      composite_figi: strOrNull(row?.compositeFIGI),
      share_class_figi: strOrNull(row?.shareClassFIGI),
      ticker: strOrNull(row?.ticker),
      name: strOrNull(row?.name),
      security_type: strOrNull(row?.securityType),
    };
  });
}

/** POST JSON avec les mêmes garde-fous que `fetchText` (délai, pas de redirection, erreurs assainies). */
export async function postJson(url, body, { fetchImpl = fetch, timeoutMs = 10_000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} de la source`);
    return await res.text();
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Timeout ${timeoutMs} ms de la source`);
    if (/^HTTP \d{3} de la source$/.test(err?.message || '')) throw err;
    throw new Error('Connexion ou réponse de la source indisponible.');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * ISIN -> FIGI par lots de 10 max, espacés d'au moins 2,5 s sans clé.
 * Un lot en échec n'interrompt pas les autres : ses ISIN sont listés dans `failed_isins`.
 * @returns {{items: object[], failed_isins: string[]}}
 */
export async function mapIsinsToFigi({
  jobs, fetchImpl = fetch, timeoutMs = 10_000, apiKey = null, sleep = defaultSleep, post = postJson,
} = {}) {
  const valid = [];
  const failed = [];
  for (const j of Array.isArray(jobs) ? jobs : []) {
    const isin = String(j?.isin || '').trim().toUpperCase();
    if (isValidIsin(isin)) valid.push({ isin, exchCode: strOrNull(j.exchCode) });
    else failed.push(String(j?.isin ?? ''));
  }
  const headers = apiKey ? { 'X-OPENFIGI-APIKEY': String(apiKey) } : {};
  const pause = apiKey ? 0 : MIN_INTERVAL_NO_KEY_MS;
  const items = [];
  for (let i = 0; i < valid.length; i += MAX_JOBS_PER_BATCH) {
    if (i > 0 && pause) await sleep(pause);
    const batch = valid.slice(i, i + MAX_JOBS_PER_BATCH);
    const body = batch.map((j) => ({ idType: 'ID_ISIN', idValue: j.isin, ...(j.exchCode ? { exchCode: j.exchCode } : {}) }));
    try {
      const text = await post(OPENFIGI_URL, body, { fetchImpl, timeoutMs, headers });
      let payload;
      try { payload = JSON.parse(text); } catch { throw new Error('Réponse OpenFIGI illisible.'); }
      items.push(...parseOpenFigi(payload, batch));
    } catch {
      failed.push(...batch.map((j) => j.isin));
    }
  }
  return { items, failed_isins: failed };
}
