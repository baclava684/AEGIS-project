import { ingestDiscordMessage, resolveDiscordForecast, getVerifiedContributorScore, whyNotCounted } from '../engine/discord.js';
import { hasVerifiedOutcome } from '../engine/marketQuotes.js';
import { readJsonBody } from '../http/request.js';
import { sendJson } from '../http/responses.js';

/** Observatoire Discord : lecture, ingestion et résolution de prévisions. */
export async function handle(c) {
  const { req, res, method, pathname, db, config, security, authorizeWrite } = c;
  // ---- Discord observatory ----
  if (method === 'GET' && pathname === '/api/v1/discord') {
    const sources = db.prepare('SELECT * FROM discord_sources').all();
    const contributors = db.prepare('SELECT * FROM contributors').all().map((c) => ({ ...c,
      ...getVerifiedContributorScore(db, c.handle, { timezone: config.timezone }) }))
      .sort((a, b) => b.shrunk_score - a.shrunk_score);
    const forecasts = db.prepare('SELECT * FROM discord_forecasts ORDER BY posted_at DESC LIMIT 50').all()
      .map((row) => {
        const outcomeVerified = hasVerifiedOutcome(row, { timezone: config.timezone });
        return { ...row, brier: null, outcome_verified: outcomeVerified, not_counted: whyNotCounted(row, { outcomeVerified }) };
      });
    return sendJson(res, 200, { sources, contributors, forecasts });
  }
  if (method === 'POST' && pathname === '/api/v1/discord/ingest') {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req);
    const tickers = db.prepare('SELECT ticker FROM companies').all().map((c) => c.ticker);
    const resIng = ingestDiscordMessage(db, body, { knownTickers: tickers });
    security.audit({ actor: principal.actor, action: 'discord_ingest', resource: resIng.forecast?.id || 'rejected', details: { accepted: resIng.accepted, reason: resIng.reason ?? null } });
    return sendJson(res, resIng.accepted ? 201 : 422, resIng);
  }
  const discResMatch = pathname.match(/^\/api\/v1\/discord\/forecasts\/([^/]+)\/resolve$/);
  if (method === 'POST' && discResMatch) {
    const principal = authorizeWrite(req, res, 'write:analyses');
    if (!principal) return true;
    const body = await readJsonBody(req);
    const id = decodeURIComponent(discResMatch[1]);
    const out = resolveDiscordForecast(db, id, Number(body.outcome_price), { timezone: config.timezone });
    security.audit({ actor: principal.actor, action: 'discord_resolve', resource: id });
    return sendJson(res, 200, out);
  }

  return false;
}
