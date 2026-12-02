import { newCorrelationId } from '../logger.js';
import { validateForecast, validateRecommendation, applyDiscordGuardrail } from './validator.js';
import { httpError } from '../errors.js';
import { forecastNoteName, recommendationNoteName } from '../vault/noteNames.js';
import { getVerifiedContributorScore, hasExplicitReferencePrice } from './discord.js';
import { hasVerifiedOutcome, hasVerifiedClose, isDemoSource, isUntrustedSource, marketDate, marketSchedule, addCalendarDays } from './marketQuotes.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function daysBetween(dateStr, nowMs) {
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return 30;
  return Math.max(0, (nowMs - t) / 86400000);
}

function decayFactor(ageDays, halfLifeDays) {
  if (ageDays <= 0) return 1;
  return Math.exp(-Math.LN2 * (ageDays / Math.max(1, halfLifeDays)));
}

function addDaysIso(days, fromDate = new Date(), timezone = 'Europe/Paris') {
  return addCalendarDays(marketDate(fromDate, timezone), days);
}

export class AnalysisPipeline {
  constructor({ db, vault, ingestion, logger, llm = null, regime = 'neutre', timezone = 'Europe/Paris' }) {
    this.db = db;
    this.vault = vault;
    this.ingestion = ingestion;
    this.logger = logger;
    this.llm = llm;
    this.regime = regime;
    this.timezone = timezone;
  }

  /**
   * Enrichit une couche par le moteur LLM multi-fournisseurs.
   * Le LLM ne remplace jamais le signal déterministe : il produit une narration et un
   * léger ajustement directionnel BORNE (tilt, étiqueté ESTIMATION) qui affine la
   * direction déjà calculée. Si le LLM est absent ou dégradé, la couche conserve son
   * signal déterministe (aucune valeur inventée). Retourne null si la couche est absente.
   */
  async #enrichLayer(layerKey, signal, ticker = '') {
    if (!signal || !this.llm) return signal;
    try {
      const res = await this.llm.analyzeLayer(layerKey, {
        ticker,
        label: signal.label || '',
        direction: signal.direction,
        evidence: signal.evidence || [],
        facts: signal.facts || '',
      });
      if (res.degraded) {
        signal.llm = { provider: null, tilt: 0, narrative: '', degraded: true, sources_down: res.sources_down || [] };
        return signal;
      }
      const tilt = Number(res.tilt) || 0;
      const enriched = {
        ...signal,
        direction: clamp(signal.direction + tilt, -1, 1),
        llm: {
          provider: res.provider,
          model: res.model,
          tilt,
          narrative: res.narrative || '',
          degraded: false,
          tag: 'ESTIMATION',
        },
      };
      return enriched;
    } catch (err) {
      this.logger?.warn(`Enrichissement LLM en échec pour la couche ${layerKey}`, {
        job: 'pipeline', context: { layer: layerKey, error: 'Échec du connecteur LLM (détails masqués).' },
      });
      signal.llm = { provider: null, tilt: 0, narrative: '', degraded: true, sources_down: [] };
      return signal;
    }
  }

  /**
   * Identifiant idempotent par jour : `<prefix>_<date>_<ticker>`. Si la clé existe déjà mais que
   * la ligne est fermée (prévision `resolved`, recommandation `tenue`/`invalidée`), on frappe un
   * identifiant horodaté plutôt que d'écraser une prévision résolue — sinon `error_pct` (calculé
   * sur l'ancien P50) et le nouveau P50 divergent silencieusement dans la scorecard.
   */
  #mintDailyId(prefix, table, ticker, nowIso, openStatus) {
    const datePart = marketDate(new Date(nowIso), this.timezone);
    const base = `${prefix}_${datePart}_${ticker.replace('.', '_')}`;
    const timePart = nowIso.slice(11, 19).replace(/:/g, '');
    const probe = this.db.prepare(`SELECT status FROM ${table} WHERE id = ?`);
    let id = base;
    for (let n = 1; n <= 100; n++) {
      const row = probe.get(id);
      if (!row || row.status === openStatus) return { id, suffix: n === 1 ? null : id.slice(base.length + 1) };
      id = `${base}_${n === 1 ? timePart : `${timePart}-${n}`}`;
    }
    throw httpError(409, `Impossible de générer un identifiant unique pour ${base}`);
  }

  /**
   * Exécute le pipeline complet en 5 étages idempotents pour un ticker.
   * GARDE-FOU LOGICIEL (§10.5) : l'étape 2 (lecture vault) est obligatoire ;
   * si le vault est absent/inaccessible, le pipeline refuse de lancer une analyse aveugle.
   */
  async runForCompany(ticker, { horizon = '3M', now = new Date(), correlationId = null, forceDegradedLayers = [] } = {}) {
    const cid = correlationId || newCorrelationId('pipe');
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    const today = marketDate(now, this.timezone);
    const quoteToday = marketDate(now, marketSchedule(ticker)?.timezone || this.timezone);
    const artifacts = { correlation_id: cid, ticker, stages: {} };

    const company = this.db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker);
    if (!company) throw httpError(404, `Entreprise inconnue : ${ticker}`);

    // =========================================================================
    // ÉTAGE 1 — INGEST
    // =========================================================================
    let quoteRes = { data: null, degraded: false, sourcesDown: [] };
    try {
      quoteRes = await this.ingestion.fetchQuote(ticker);
    } catch (err) {
      this.logger?.warn(`Étage 1 INGEST dégradé pour ${ticker}`, { job: 'pipeline', correlationId: cid, context: { error: err.message } });
      quoteRes = { data: null, degraded: true, sourcesDown: ['quotes_primary', 'quotes_fallback'] };
    }
    const quotes = this.db.prepare('SELECT ticker, date, close, volume, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 60').all(ticker, quoteToday);
    const eligibleQuote = quoteRes.data?.date <= quoteToday ? quoteRes.data : null;
    const reference = eligibleQuote || quotes[0];
    const refPrice = reference?.close;
    if (!Number.isFinite(refPrice) || refPrice <= 0) throw httpError(422, `Aucun cours de référence disponible pour ${ticker}`);
    const quoteAgeDays = daysBetween(reference.date, nowMs);
    if (quoteAgeDays > 7) {
      quoteRes = { ...quoteRes, degraded: true, sourcesDown: [...new Set([...quoteRes.sourcesDown, 'quote_stale'])] };
    }
    quoteRes.data = reference;

    artifacts.stages.ingest = {
      at: new Date().toISOString(),
      reference_price: refPrice,
      reference_date: reference.date,
      reference_source: reference.source,
      degraded: quoteRes.degraded,
      sources_down: quoteRes.sourcesDown,
    };

    // =========================================================================
    // ÉTAGE 2 — CONTEXT (Consultation OBLIGATOIRE du vault Obsidian AVANT analyse)
    // =========================================================================
    if (!this.vault) {
      throw httpError(503, 'Garde-fou §10.5 : impossible de lancer une analyse sans client Obsidian Vault.');
    }
    const vaultContext = await this.vault.getCompanyContext(ticker);
    artifacts.stages.context = {
      at: vaultContext.read_at,
      vault_read: true,
      total_related_notes: vaultContext.total_related_notes,
      lessons_count: vaultContext.lessons.length,
      open_forecasts_count: vaultContext.open_forecasts.length,
      recent_news_count: vaultContext.recent_news.length,
    };

    // =========================================================================
    // ÉTAGE 3 — ANALYSIS (7 couches pondérées avec décroissance temporelle)
    // =========================================================================
    const weightRows = this.db.prepare('SELECT * FROM layer_weights WHERE regime = ?').all(this.regime);
    const weightMap = new Map(weightRows.map((w) => [w.layer, w]));
    const missingLayers = [...forceDegradedLayers];
    if (quotes.length < 21 && !missingLayers.includes('volatilite')) missingLayers.push('volatilite');
    const drivers = [];

    // Données de support en base
    const latestEarn = this.db.prepare('SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ORDER BY date_publication DESC LIMIT 1').get(ticker, today, nowIso);
    const latestDiv = this.db.prepare('SELECT * FROM dividends WHERE ticker = ? AND (announce_date IS NULL OR announce_date <= ?) AND julianday(created) <= julianday(?) ORDER BY fiscal_year DESC LIMIT 1').get(ticker, today, nowIso);
    const allMacros = this.db.prepare('SELECT * FROM macro_signals WHERE julianday(created) <= julianday(?)').all(nowIso);
    const recentNews = this.db.prepare('SELECT * FROM news WHERE date <= ? AND julianday(created) <= julianday(?) ORDER BY date DESC LIMIT 40').all(today, nowIso).filter((n) => {
      const ts = JSON.parse(n.tickers_json || '[]');
      const ss = JSON.parse(n.sectors_json || '[]');
      return ts.includes(ticker) || ss.includes(company.sector);
    });
    const sectorPeers = this.db.prepare('SELECT ticker FROM companies WHERE sector = ?').all(company.sector);
    const inputRows = [company, reference, latestEarn, latestDiv, ...weightRows, ...allMacros, ...recentNews, ...quotes].filter(Boolean);
    const demoInputs = inputRows.some((row) => isDemoSource(row.source));
    const untrustedInputs = inputRows.some((row) => isUntrustedSource(row.source) && !isDemoSource(row.source));
    if (demoInputs && !missingLayers.includes('donnees_demo')) missingLayers.push('donnees_demo');
    if (untrustedInputs && !missingLayers.includes('provenance_a_verifier')) missingLayers.push('provenance_a_verifier');
    const discordFcs = this.db.prepare(`
      SELECT df.*, c.shrunk_score, c.reliability_tier, c.layer_weight, c.n_resolved
      FROM discord_forecasts df
      LEFT JOIN contributors c ON c.handle = df.author
      WHERE df.ticker = ? AND df.status = 'open'
    `).all(ticker);

    const addLayer = async (layerKey, signal) => {
      const cfg = weightMap.get(layerKey) || { weight: 0.10, decay_days: 60 };
      // Enrichissement LLM : affine (sans remplacer) le signal déterministe.
      signal = await this.#enrichLayer(layerKey, signal, ticker);
      if (forceDegradedLayers.includes(layerKey) || !signal) {
        if (!missingLayers.includes(layerKey)) missingLayers.push(layerKey);
        return;
      }
      const decay = decayFactor(signal.ageDays ?? 0, cfg.decay_days);
      const direction = clamp(signal.direction, -1, 1);
      const intensity = clamp(signal.intensity, 0, 1);
      const seriousness = clamp(signal.seriousness, 0, 1);
      const sourceConf = clamp(signal.sourceConfidence, 0, 1);
      const effectiveScore = direction * intensity * seriousness * sourceConf * decay;
      drivers.push({
        layer: layerKey,
        direction: Number(direction.toFixed(3)),
        intensity: Number(intensity.toFixed(3)),
        seriousness: Number(seriousness.toFixed(3)),
        source_confidence: Number(sourceConf.toFixed(3)),
        decay: Number(decay.toFixed(3)),
        weight: cfg.weight,
        contribution: Number((effectiveScore * cfg.weight).toFixed(4)),
        horizon_days: signal.horizonDays || cfg.decay_days,
        expires_at: addDaysIso(cfg.decay_days, now, this.timezone),
        label: signal.label,
        evidence: signal.evidence || [],
        llm: signal.llm || null,
      });
    };

    // Couche 1 : Fondamentaux & résultats (25%)
    if (latestEarn) {
      const revSurprise = latestEarn.revenue && latestEarn.revenue_est
        ? (latestEarn.revenue - latestEarn.revenue_est) / latestEarn.revenue_est
        : 0;
      const epsSurprise = latestEarn.eps && latestEarn.eps_est
        ? (latestEarn.eps - latestEarn.eps_est) / Math.abs(latestEarn.eps_est)
        : revSurprise;
      const marginBonus = Number.isFinite(latestEarn.ebit_margin_pct) ? (latestEarn.ebit_margin_pct >= 15 ? 0.25 : 0.05) : 0;
      const dir = clamp(revSurprise * 8 + epsSurprise * 4 + marginBonus, -1, 1);
      await addLayer('fondamentaux', {
        direction: dir,
        intensity: 0.8,
        seriousness: 0.9,
        sourceConfidence: 0.95,
        ageDays: daysBetween(latestEarn.date_publication, nowMs),
        label: `${latestEarn.period} · Marge EBIT ${latestEarn.ebit_margin_pct ?? 'N/A'} %, FCF ${latestEarn.fcf ? `${(latestEarn.fcf / 1e9).toFixed(2)} Md€` : 'N/A'}`,
        evidence: [latestEarn.id],
      });
    } else {
      await addLayer('fondamentaux', null);
    }

    // Couche 2 : Dividendes (12%)
    if (latestDiv && Number.isFinite(latestDiv.yield_pct)) {
      const yld = latestDiv.yield_pct;
      const dir = clamp((yld - 1.5) / 4, -0.4, 0.85);
      await addLayer('dividendes', {
        direction: dir,
        intensity: 0.7,
        seriousness: 0.8,
        sourceConfidence: 0.9,
        ageDays: daysBetween(latestDiv.announce_date || latestDiv.updated, nowMs),
        label: `Dividende ${latestDiv.amount} ${latestDiv.currency} (${yld} %) · Ex ${latestDiv.ex_date || 'N/A'}`,
        evidence: [latestDiv.id],
      });
    } else {
      await addLayer('dividendes', null);
    }

    // Couche 3 : Macro & cycle (15%) — prend en compte durée d'impact et degré de sérieux
    const relevantMacros = allMacros.filter((m) => {
      const secs = JSON.parse(m.sectors_json || '[]');
      return secs.length === 0 || secs.includes(company.sector);
    });
    if (relevantMacros.length > 0) {
      const weightedSum = relevantMacros.reduce((acc, m) => acc + m.direction * m.severity, 0);
      const sevSum = relevantMacros.reduce((acc, m) => acc + m.severity, 0) || 1;
      const avgDir = weightedSum / sevSum;
      const avgSev = sevSum / relevantMacros.length;
      const avgDur = Math.round(relevantMacros.reduce((a, m) => a + m.impact_duration_days, 0) / relevantMacros.length);
      await addLayer('macro', {
        direction: avgDir,
        intensity: 0.75,
        seriousness: avgSev,
        sourceConfidence: 0.85,
        ageDays: 5,
        horizonDays: avgDur,
        label: `${relevantMacros.length} signaux macro (durée moy. ${avgDur} j, sérieux ${avgSev.toFixed(2)})`,
        evidence: relevantMacros.map((m) => m.id),
      });
    } else {
      await addLayer('macro', null);
    }

    // Couche 4 : Actualités & géopolitique (15%)
    const nonRegNews = recentNews.filter((n) => !n.regulation);
    if (nonRegNews.length > 0) {
      const avgSent = nonRegNews.reduce((a, n) => a + n.sentiment, 0) / nonRegNews.length;
      await addLayer('actualites', {
        direction: avgSent,
        intensity: 0.75,
        seriousness: nonRegNews.some((n) => n.impact === 'fort') ? 0.9 : 0.65,
        sourceConfidence: 0.8,
        ageDays: daysBetween(nonRegNews[0].date, nowMs),
        label: `${nonRegNews.length} dépêches récentes (${nonRegNews[0].title.slice(0, 60)})`,
        evidence: nonRegNews.map((n) => n.id),
      });
    } else {
      await addLayer('actualites', null);
    }

    // Couche 5 : Politique & réglementation (10%)
    const regNews = recentNews.filter((n) => Boolean(n.regulation));
    if (regNews.length > 0) {
      const avgReg = regNews.reduce((a, n) => a + n.sentiment, 0) / regNews.length;
      await addLayer('politique', {
        direction: avgReg,
        intensity: 0.8,
        seriousness: 0.85,
        sourceConfidence: 0.85,
        ageDays: daysBetween(regNews[0].date, nowMs),
        label: `${regNews.length} élément(s) réglementaire(s) actif(s)`,
        evidence: regNews.map((n) => n.id),
      });
    } else if (recentNews.length) {
      await addLayer('politique', { direction: 0, intensity: 0.25, seriousness: 0.5, sourceConfidence: 0.8, ageDays: 10, label: 'Aucun article réglementaire dans les dépêches enregistrées', evidence: [] });
    } else {
      await addLayer('politique', null);
    }

    // Couche 6 : Secteur & perspectives (13%) — momentum relatif sur 30 séances
    const pNow = quotes[0]?.close ?? refPrice;
    const p30 = quotes[Math.min(quotes.length - 1, 29)]?.close ?? refPrice;
    const mom30 = (pNow - p30) / Math.max(0.01, p30);
    await addLayer('secteur', quotes.length < 2 ? null : {
      direction: clamp(mom30 * 5, -0.85, 0.85),
      intensity: 0.7,
      seriousness: 0.75,
      sourceConfidence: 0.9,
      ageDays: 0,
      label: `Secteur ${company.sector} (${sectorPeers.length} pairs suivis, momentum 30j ${(mom30 * 100).toFixed(1)} %)`,
      evidence: [company.ticker],
    });

    // Couche 7 : Signal Discord pondéré par la fiabilité bayésienne (n >= 20 uniquement)
    const verifiedScores = new Map();
    const eligibleDiscord = discordFcs.map((d) => {
      if (!verifiedScores.has(d.author)) verifiedScores.set(d.author, getVerifiedContributorScore(this.db, d.author, { now, timezone: this.timezone }));
      return { ...d, ...verifiedScores.get(d.author) };
    }).filter((d) => d.n_resolved >= 20 && d.layer_weight > 0 && d.needs_human_review === 0 &&
      ['bull', 'bear'].includes(d.direction) && hasExplicitReferencePrice(d) &&
      Number.isFinite(Date.parse(d.posted_at)) && Date.parse(d.posted_at) <= nowMs &&
      d.deadline >= marketDate(now, this.timezone) && !/seed:|demo|démonstration/i.test(d.source || ''));
    if (eligibleDiscord.length > 0) {
      let weightedDir = 0;
      let wSum = 0;
      for (const df of eligibleDiscord) {
        const sign = df.direction === 'bull' ? 1 : df.direction === 'bear' ? -1 : 0;
        const w = Math.min(0.4, df.layer_weight || 0);
        weightedDir += sign * w;
        wSum += w;
      }
      await addLayer('discord', {
        direction: wSum > 0 ? weightedDir / wSum : 0,
        intensity: clamp(wSum * 2, 0.2, 0.8),
        seriousness: 0.65,
        sourceConfidence: 0.75,
        ageDays: daysBetween(eligibleDiscord[0].posted_at, nowMs),
        label: `${eligibleDiscord.length} signal(aux) contributeur(s) vérifié(s) (n ≥ 20)`,
        evidence: eligibleDiscord.map((d) => d.id),
      });
    } else {
      await addLayer('discord', {
        direction: 0,
        intensity: 0,
        seriousness: 0.5,
        sourceConfidence: 0.5,
        ageDays: 0,
        label: 'Aucun contributeur Discord éligible (n < 20 exclu)',
        evidence: [],
      });
    }

    // Normalisation sur la somme des poids actifs (§9.2)
    const activeWeightSum = drivers.reduce((acc, d) => acc + d.weight, 0) || 1;
    const rawComposite = drivers.reduce((acc, d) => acc + d.contribution, 0);
    const compositeScore = clamp(rawComposite / activeWeightSum, -1, 1);

    // Ajustement par les leçons apprises lues dans le vault (réduction de confiance si erreurs passées)
    const lessonById = this.db.prepare('SELECT trigger_forecast FROM lessons WHERE id = ?');
    const forecastById = this.db.prepare('SELECT * FROM forecasts WHERE id = ?');
    const verifiedLessons = vaultContext.lessons.filter((note) => {
      const trigger = lessonById.get(note.id)?.trigger_forecast;
      const forecast = trigger ? forecastById.get(trigger) : null;
      return forecast && hasVerifiedOutcome(forecast, { now, timezone: this.timezone });
    });
    const lessonPenalty = Math.min(0.12, verifiedLessons.length * 0.03);
    const degraded = quoteRes.degraded || missingLayers.length > 0;

    artifacts.stages.analysis = {
      at: new Date().toISOString(),
      composite_score: Number(compositeScore.toFixed(4)),
      active_layers: drivers.length,
      missing_layers: missingLayers,
      verified_lessons_count: verifiedLessons.length,
      lesson_penalty: lessonPenalty,
    };

    // =========================================================================
    // ÉTAGE 4 — FORECAST (P10 / P50 / P90, scénarios, invalidations, épistémique)
    // =========================================================================
    const horizonDays = horizon === '1M' ? 30 : horizon === '6M' ? 180 : horizon === '1A' ? 365 : 90;
    // Estimation bornée sur la série ; si l'historique manque, plancher explicite du modèle.
    const returns = [];
    for (let i = 0; i < Math.min(quotes.length - 1, 30); i++) {
      returns.push((quotes[i].close - quotes[i + 1].close) / Math.max(0.01, quotes[i + 1].close));
    }
    const meanR = returns.reduce((a, b) => a + b, 0) / Math.max(1, returns.length);
    const variance = returns.reduce((a, r) => a + (r - meanR) ** 2, 0) / Math.max(1, returns.length);
    const annVol = returns.length < 20 ? 0.12 : clamp(Math.sqrt(variance) * Math.sqrt(252), 0.12, 0.45);
    const periodVol = annVol * Math.sqrt(horizonDays / 252);

    const expectedReturn = clamp(compositeScore * 0.14 * (horizonDays / 90), -0.25, 0.25);
    const p50 = Number((refPrice * (1 + expectedReturn)).toFixed(2));
    const p10 = Number((p50 * (1 - 1.28 * periodVol)).toFixed(2));
    const p90 = Number((p50 * (1 + 1.28 * periodVol)).toFixed(2));
    const confidence = Number(clamp(0.50 + Math.abs(compositeScore) * 0.35 - lessonPenalty - (degraded ? 0.08 : 0), 0.35, 0.85).toFixed(2));

    const provenanceRows = [reference, company, latestEarn, latestDiv, ...weightRows, ...allMacros, ...recentNews, ...quotes].filter(Boolean);
    const sources = [...new Map(provenanceRows.filter((row) => row.source).map((row) => [row.source,
      { name: row.source, url: null, retrieved_at: row.updated || row.date || nowIso }])).values()];
    const pipelineSource = demoInputs ? 'seed:derived-forecast / méridien-engine'
      : untrustedInputs ? 'unverified:legacy-derived / méridien-engine' : 'méridien-engine';
    const fcMint = this.#mintDailyId('fc', 'forecasts', ticker, nowIso, 'open');
    const forecastId = fcMint.id;
    const fcNoteName = forecastNoteName({ id: forecastId, issued_at: nowIso, ticker });
    const forecast = {
      id: forecastId,
      ticker,
      issued_at: nowIso,
      horizon,
      target_date: addDaysIso(horizonDays, now, this.timezone),
      reference_price: refPrice,
      p10,
      p50,
      p90,
      expected_return_pct: Number((expectedReturn * 100).toFixed(2)),
      confidence,
      scenarios: {
        base: { probability: 0.55, thesis: `Trajectoire centrale vers ${p50} ${company.currency} portée par les fondamentaux et le cycle sectoriel.`, triggers: ['Maintien de la guidance publiée'] },
        bull: { probability: 0.25, thesis: `Extension vers ${p90} ${company.currency} sur surprise positive de marge ou détente taux.`, triggers: ['Surprise résultats > +5 %'] },
        bear: { probability: 0.20, thesis: `Repli vers ${p10} ${company.currency} en cas de choc macro ou dégradation opérationnelle.`, triggers: [`Clôture sous ${p10} ${company.currency}`] },
      },
      drivers,
      invalidation: [
        { condition: `clôture < ${p10} ${company.currency} deux séances consécutives`, action: 'revoir la thèse et recalculer les pondérations' },
        { condition: `révision baissière de la guidance annuelle > 8 %`, action: 'passage immédiat en scénario bear' },
      ],
      epistemic: {
        faits: [
          `Cours de référence ${isDemoSource(reference.source) ? 'de démonstration (fictif)' : hasVerifiedClose({ ...reference, ticker }, { now }) ? 'de clôture attestée' : 'enregistré mais non attesté'} au ${reference.date} : ${refPrice} ${company.currency} (source : ${reference.source || 'SQLite'}).`,
          latestEarn ? `Dernière publication en base${isDemoSource(latestEarn.source) ? ' de démonstration (fictive)' : ''} ${latestEarn.period} (${latestEarn.date_publication}) : ${latestEarn.guidance || 'guidance non renseignée'}.` : `Entreprise classée dans le secteur ${company.sector}.`,
          latestDiv ? `Dividende enregistré${isDemoSource(latestDiv.source) ? ' de démonstration (fictif)' : ''} FY${latestDiv.fiscal_year} : ${latestDiv.amount} ${latestDiv.currency} (rendement ${latestDiv.yield_pct === null ? 'donnée manquante' : `${latestDiv.yield_pct} %`}), statut ${latestDiv.status}, ex-dividende ${latestDiv.ex_date || 'N/A'}.` : 'Aucun dividende enregistré en base.',
        ],
        estimations: [
          `Score composite 7 couches : ${compositeScore.toFixed(3)} → cible P50 ${p50} ${company.currency} (${(expectedReturn * 100).toFixed(2)} %).`,
          returns.length < 20
            ? `Historique insuffisant (${returns.length} rendements) : hypothèse de volatilité plancher ${(annVol * 100).toFixed(1)} %, non mesurée, pour la bande P10–P90 [${p10} ; ${p90}].`
            : `Volatilité estimée et bornée entre 12 et 45 % : ${(annVol * 100).toFixed(1)} % → bande P10–P90 [${p10} ; ${p90}].`,
        ],
        hypotheses: [
          `Continuité du régime de marché « ${this.regime} » sur l’horizon ${horizon}.`,
          verifiedLessons.length > 0
            ? `Application d’une décote de confiance de −${(lessonPenalty * 100).toFixed(0)} pts suite aux ${verifiedLessons.length} enseignement(s) associés à des résultats attestés.`
            : 'Absence de choc réglementaire imprévu hors calendrier publié.',
        ],
      },
      sources,
      source: pipelineSource,
      regime: this.regime,
      degraded,
      missing_layers: missingLayers,
      status: 'open',
      correlation_id: cid,
    };

    const fcCheck = validateForecast(forecast);
    if (!fcCheck.valid) {
      this.logger?.error(`Forecast rejeté par le validateur (${ticker})`, { job: 'pipeline', correlationId: cid, context: { errors: fcCheck.errors } });
      throw httpError(422, `Forecast invalide : ${fcCheck.errors.join('; ')}`);
    }

    artifacts.stages.forecast = { at: new Date().toISOString(), id: forecast.id, p10, p50, p90, confidence };

    // =========================================================================
    // ÉTAGE 5 — DECISION (Recommandation validée + garde-fou Discord)
    // =========================================================================
    let rawAction = 'conserver';
    if (degraded) rawAction = 'surveiller';
    else if (expectedReturn >= 0.04 && confidence >= 0.55) rawAction = 'acheter';
    else if (expectedReturn <= -0.04 && confidence >= 0.55) rawAction = 'vendre';

    const guardrail = applyDiscordGuardrail(rawAction, drivers);
    const finalAction = guardrail.action;

    const recoMint = this.#mintDailyId('reco', 'recommendations', ticker, nowIso, 'en_cours');
    const recoId = recoMint.id;
    const recoNoteName = recommendationNoteName({ id: recoId, created: nowIso, ticker });
    const recommendation = {
      id: recoId,
      ticker,
      forecast_id: forecast.id,
      action: finalAction,
      conviction: confidence,
      thesis: `${finalAction.toUpperCase()} sur ${company.name} (${ticker}) visant ${p50} ${company.currency} à ${horizon} (${(expectedReturn * 100).toFixed(1)} %), invalidé sous ${p10} ${company.currency}.`.slice(0, 280),
      arguments: [
        { tag: 'FAIT', text: forecast.epistemic.faits[0], source: quoteRes.data?.source || 'SQLite', date: reference.date },
        { tag: 'FAIT', text: forecast.epistemic.faits[1], source: latestEarn?.source || 'base', date: latestEarn?.date_publication || today },
        { tag: 'ESTIMATION', text: forecast.epistemic.estimations[0], source: 'méridien-engine', date: today },
        { tag: 'HYPOTHÈSE', text: forecast.epistemic.hypotheses[0], source: 'méridien-engine', date: today },
      ],
      risks: [
        { description: `Rupture du seuil technique et fondamental à ${p10} ${company.currency}`, probability: 0.20, impact: 'fort', mitigation: 'Revue immédiate après 2 clôtures sous le seuil' },
        { description: `Dégradation macro sur le secteur ${company.sector}`, probability: 0.30, impact: 'moyen', mitigation: 'Suivi hebdomadaire des indicateurs couche 3' },
      ],
      potential: {
        court: `${(expectedReturn * 100).toFixed(1)} % (3M)`,
        moyen: `${(expectedReturn * 180).toFixed(1)} % (12M estimé)`,
        long: Number.isFinite(latestDiv?.yield_pct) ? `${(expectedReturn * 300 + latestDiv.yield_pct * 3).toFixed(1)} % (3A, hypothèse de rendement constant)` : 'Donnée manquante : rendement du dividende non renseigné',
      },
      expected_return: Number.isFinite(latestDiv?.yield_pct) ? Number((expectedReturn * 100 + latestDiv.yield_pct * (horizonDays / 365)).toFixed(2)) : null,
      volatility: Number((annVol * 100).toFixed(2)),
      sector_comparison: { sector: company.sector, peers_count: sectorPeers.length, rank: null },
      invalidation_level: `Clôture < ${p10} ${company.currency} (2 séances consécutives)`,
      review_date: addDaysIso(21, now, this.timezone),
      data_sources: forecast.sources.map((s) => s.name),
      guardrail,
      status: 'en_cours',
      source: pipelineSource,
    };

    const recoCheck = validateRecommendation(recommendation);
    if (!recoCheck.valid) {
      this.logger?.error(`Recommandation rejetée par le validateur (${ticker})`, { job: 'pipeline', correlationId: cid, context: { errors: recoCheck.errors } });
      throw httpError(422, `Recommandation invalide : ${recoCheck.errors.join('; ')}`);
    }

    artifacts.stages.decision = { at: new Date().toISOString(), id: recommendation.id, action: finalAction, guardrail };

    // =========================================================================
    // Revue humaine : une prévision dégradée (couche manquante), peu confiante, ou dont la part Discord
    // a déclenché le garde-fou §9.6 est marquée `review_flagged` jusqu'à validation explicite.
    const reviewFlagged = (forecast.degraded || forecast.confidence < 0.45 || guardrail.downgraded || guardrail.discordShare > 0.35) ? 1 : 0;

    // PERSIST — DB (vérité transactionnelle) → Vault (mémoire durable)
    // =========================================================================
    this.db.exec('BEGIN IMMEDIATE;');
    try {
    const persistedForecast = this.db.prepare(`
      INSERT INTO forecasts
      (id, ticker, issued_at, horizon, target_date, reference_price, p10, p50, p90, expected_return_pct, confidence, scenarios_json, drivers_json, invalidation_json, epistemic_json, sources_json, regime, degraded, missing_layers_json, status, review_flagged, correlation_id, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        issued_at=excluded.issued_at, horizon=excluded.horizon, target_date=excluded.target_date, reference_price=excluded.reference_price,
        p10=excluded.p10, p50=excluded.p50, p90=excluded.p90, expected_return_pct=excluded.expected_return_pct,
        confidence=excluded.confidence, scenarios_json=excluded.scenarios_json, drivers_json=excluded.drivers_json,
        invalidation_json=excluded.invalidation_json, epistemic_json=excluded.epistemic_json, sources_json=excluded.sources_json,
        degraded=excluded.degraded, missing_layers_json=excluded.missing_layers_json, review_flagged=excluded.review_flagged,
        correlation_id=excluded.correlation_id, source=excluded.source, updated=excluded.updated
      WHERE forecasts.status = 'open'
    `).run(
      forecast.id, forecast.ticker, forecast.issued_at, forecast.horizon, forecast.target_date,
      forecast.reference_price, forecast.p10, forecast.p50, forecast.p90, forecast.expected_return_pct,
      forecast.confidence, JSON.stringify(forecast.scenarios), JSON.stringify(forecast.drivers),
      JSON.stringify(forecast.invalidation), JSON.stringify(forecast.epistemic), JSON.stringify(forecast.sources),
      forecast.regime, forecast.degraded ? 1 : 0, JSON.stringify(forecast.missing_layers),
      reviewFlagged, cid, forecast.source, nowIso, nowIso
    );
    if (persistedForecast.changes === 0) throw httpError(409, 'La prévision a été résolue pendant l’analyse ; relancer le pipeline.');

    const persistedRecommendation = this.db.prepare(`
      INSERT INTO recommendations
      (id, ticker, forecast_id, action, conviction, thesis, arguments_json, risks_json, potential_json, expected_return, volatility, sector_comparison_json, invalidation_level, review_date, data_sources_json, status, source, schema_version, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en_cours', ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        forecast_id=excluded.forecast_id, action=excluded.action, conviction=excluded.conviction, thesis=excluded.thesis,
        arguments_json=excluded.arguments_json, risks_json=excluded.risks_json, potential_json=excluded.potential_json,
        expected_return=excluded.expected_return, volatility=excluded.volatility, sector_comparison_json=excluded.sector_comparison_json,
        invalidation_level=excluded.invalidation_level, review_date=excluded.review_date, data_sources_json=excluded.data_sources_json,
        source=excluded.source, updated=excluded.updated
      WHERE recommendations.status = 'en_cours'
    `).run(
      recommendation.id, recommendation.ticker, recommendation.forecast_id, recommendation.action,
      recommendation.conviction, recommendation.thesis, JSON.stringify(recommendation.arguments),
      JSON.stringify(recommendation.risks), JSON.stringify(recommendation.potential),
      recommendation.expected_return, recommendation.volatility, JSON.stringify(recommendation.sector_comparison),
      recommendation.invalidation_level, recommendation.review_date, JSON.stringify(recommendation.data_sources),
      recommendation.source, nowIso, nowIso
    );
    if (persistedRecommendation.changes === 0) throw httpError(409, 'La recommandation a été clôturée pendant l’analyse ; relancer le pipeline.');
    this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    // Écriture immédiate dans le vault (avec file de repli si verrouillé)
    const vaultFc = await this.vault.upsertNote({
      id: forecast.id,
      type: 'forecast',
      ticker,
      filename: `${fcNoteName}.md`,
      status: 'open',
      confidence: forecast.confidence,
      links: [ticker, recommendation.id],
      tags: ['prevision', ticker.toLowerCase(), horizon.toLowerCase()],
      source: { name: forecast.source, url: null, retrieved_at: nowIso },
      autoBody: `# Prévision ${ticker} (${horizon})

## Contexte (vault consulté à ${vaultContext.read_at})
- Notes liées lues avant analyse : **${vaultContext.total_related_notes}** (dont ${vaultContext.lessons.length} leçon(s)).
- Cours réf. ${isDemoSource(reference.source) ? 'de démonstration (fictif)' : hasVerifiedClose({ ...reference, ticker }, { now }) ? 'de clôture attestée' : 'non attesté'} au ${reference.date} (source ${reference.source || 'inconnue'}) : **${refPrice} ${company.currency}** → P10 **${p10}** · P50 **${p50}** (${forecast.expected_return_pct}%) · P90 **${p90}**.
- Confiance : **${confidence}** · Mode dégradé : ${degraded ? `OUI (${[...missingLayers, ...quoteRes.sourcesDown].join(', ')})` : 'non'}.
- Invalidation : ${forecast.invalidation[0].condition}.

## Couches & pondérations
${drivers.map((d) => `- **${d.layer}** (poids ${d.weight}, dir ${d.direction}) : ${d.label}`).join('\n')}`,
    });

    const vaultReco = await this.vault.upsertNote({
      id: recommendation.id,
      type: 'recommendation',
      ticker,
      filename: `${recoNoteName}.md`,
      status: 'en_cours',
      confidence: recommendation.conviction,
      links: [ticker, forecast.id],
      tags: ['recommandation', finalAction, ticker.toLowerCase()],
      source: { name: recommendation.source, url: null, retrieved_at: nowIso },
      autoBody: `# Recommandation ${ticker} : ${finalAction.toUpperCase()}

## Thèse
${recommendation.thesis}

## Arguments étiquetés
${recommendation.arguments.map((a) => `- **[${a.tag}]** ${a.text} _(${a.source}, ${a.date})_`).join('\n')}

## Garde-fous
- Invalidation : ${recommendation.invalidation_level}
- Date de revue obligatoire : ${recommendation.review_date}
- Prévision liée : [[${forecast.id}]]`,
    });

    artifacts.stages.persist = { at: new Date().toISOString(), vault_forecast: vaultFc, vault_reco: vaultReco };
    return { forecast, recommendation, vaultContext, artifacts };
  }
}
