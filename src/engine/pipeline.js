import { newCorrelationId } from '../logger.js';
import { httpError } from '../errors.js';
import { forecastNoteName, recommendationNoteName } from '../vault/noteNames.js';
import { FORECAST_MODEL } from './forecasting.js';
import { resolveForecastHorizon } from './horizons.js';
import { marketDate, marketSchedule } from './marketQuotes.js';
import { validateForecast, validateRecommendation } from './validator.js';
import { analysisStage, summarizeAnalysis } from './pipeline/analysis.js';
import { chooseAction, composeRecommendation } from './pipeline/decision.js';
import { composeForecast, projectForecast } from './pipeline/forecast.js';
import { ingestPrices } from './pipeline/ingest.js';
import { initialMissingLayers, loadInputs } from './pipeline/inputs.js';
import { LAYER_SIGNALS, weighLayer } from './pipeline/layers.js';
import { forecastNote, recommendationNote, storeDecision } from './pipeline/persist.js';
import { clamp } from './pipeline/shared.js';

export class AnalysisPipeline {
  constructor({ db, vault, ingestion, logger, llm = null, regime = 'neutre', timezone = 'Europe/Paris', directionalSignalValidated = false }) {
    this.db = db;
    this.vault = vault;
    this.ingestion = ingestion;
    this.logger = logger;
    this.llm = llm;
    this.regime = regime;
    this.timezone = timezone;
    this.directionalSignalValidated = directionalSignalValidated === true;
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
      this.logger?.warn(`LLM enrichment failed for layer ${layerKey}`, {
        job: 'pipeline', context: { layer: layerKey, error: 'LLM connector failure (details hidden).' },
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
    throw httpError(409, `Unable to generate a unique identifier for ${base}`);
  }

  /** Évalue les sept couches l'une après l'autre ; une couche absente est ajoutée à `missingLayers`, jamais inventée. */
  async #weighLayers(run, market, inputs, missingLayers) {
    const weightMap = new Map(inputs.weightRows.map((w) => [w.layer, w]));
    const drivers = [];
    for (const [layer, signalOf] of LAYER_SIGNALS) {
      // Enrichissement LLM : affine (sans remplacer) le signal déterministe.
      const signal = await this.#enrichLayer(layer, signalOf({ db: this.db, run, market, inputs }), run.ticker);
      if (run.forceDegradedLayers.includes(layer) || !signal) {
        if (!missingLayers.includes(layer)) missingLayers.push(layer);
      } else drivers.push(weighLayer(layer, signal, weightMap.get(layer) || { weight: 0.10, decay_days: 60 }, run));
    }
    return drivers;
  }

  /** Un résultat refusé par le validateur n'est jamais enregistré. */
  #assertValid(kind, { valid, errors }, { ticker, correlationId }) {
    if (valid) return;
    this.logger?.error(`${kind} rejected by the validator (${ticker})`, { job: 'pipeline', correlationId, context: { errors } });
    throw httpError(422, `Invalid ${kind.toLowerCase()}: ${errors.join('; ')}`);
  }

  /**
   * Exécute le pipeline complet en 5 étages idempotents pour un ticker.
   * GARDE-FOU LOGICIEL (§10.5) : l'étape 2 (lecture vault) est obligatoire ;
   * si le vault est absent/inaccessible, le pipeline refuse de lancer une analyse aveugle.
   */
  async runForCompany(ticker, { horizon = '3M', now = new Date(), correlationId = null, forceDegradedLayers = [] } = {}) {
    // Valider avant toute ingestion ou écriture : une valeur non scalaire/inconnue
    // ne doit jamais laisser une prévision partiellement persistée.
    const resolvedHorizon = resolveForecastHorizon(horizon);
    const { db, timezone, regime } = this;
    const run = {
      ticker, now, timezone, regime, forceDegradedLayers,
      horizon: resolvedHorizon.horizon,
      horizonDays: resolvedHorizon.days,
      correlationId: correlationId || newCorrelationId('pipe'),
      nowIso: now.toISOString(),
      nowMs: now.getTime(),
      today: marketDate(now, timezone),
      quoteToday: marketDate(now, marketSchedule(ticker)?.timezone || timezone),
      company: db.prepare('SELECT * FROM companies WHERE ticker = ?').get(ticker),
    };
    if (!run.company) throw httpError(404, `Unknown company: ${ticker}`);
    const stages = {};
    const artifacts = { correlation_id: run.correlationId, ticker, stages };

    // ÉTAGE 1 — INGEST
    const market = await ingestPrices(this, run);
    stages.ingest = {
      at: new Date().toISOString(),
      reference_price: market.refPrice,
      reference_date: market.reference.date,
      reference_source: market.reference.source,
      degraded: market.quoteRes.degraded,
      sources_down: market.quoteRes.sourcesDown,
    };

    // ÉTAGE 2 — CONTEXT (Consultation OBLIGATOIRE du vault Obsidian AVANT analyse)
    if (!this.vault) {
      throw httpError(503, 'Safeguard §10.5: cannot start an analysis without an Obsidian Vault client.');
    }
    const vaultContext = await this.vault.getCompanyContext(ticker);
    stages.context = {
      at: vaultContext.read_at,
      vault_read: true,
      total_related_notes: vaultContext.total_related_notes,
      lessons_count: vaultContext.lessons.length,
      open_forecasts_count: vaultContext.open_forecasts.length,
      recent_news_count: vaultContext.recent_news.length,
    };

    // ÉTAGE 3 — ANALYSIS (7 couches pondérées avec décroissance temporelle)
    const inputs = loadInputs(db, run, market);
    const missingLayers = initialMissingLayers(forceDegradedLayers, market, inputs);
    const drivers = await this.#weighLayers(run, market, inputs, missingLayers);
    const analysis = summarizeAnalysis(db, run, { market, inputs, drivers, missingLayers, lessons: vaultContext.lessons });
    stages.analysis = analysisStage(analysis, market.marketFeatures);

    // ÉTAGE 4 — FORECAST (P10 / P50 / P90, scénarios, invalidations, épistémique)
    const outlook = projectForecast(db, run, market, analysis);
    const { projection, calibration } = outlook;
    const forecast = composeForecast(this.#mintDailyId('fc', 'forecasts', ticker, run.nowIso, 'open').id, run, { market, inputs, analysis, outlook });
    this.#assertValid('Forecast', validateForecast(forecast), run);
    stages.forecast = {
      at: new Date().toISOString(),
      id: forecast.id,
      p10: forecast.p10,
      p50: forecast.p50,
      p90: forecast.p90,
      confidence: forecast.confidence,
      model: FORECAST_MODEL,
      distribution: projection.model.distribution,
      data_quality: market.marketFeatures.quality,
      calibration: { scope: calibration.scope, n: calibration.n, weight: projection.model.calibration_weight },
      market_regime: forecast.market_regime,
    };

    // ÉTAGE 5 — DECISION (Recommandation validée + garde-fou Discord)
    const decision = chooseAction(analysis, projection, this.directionalSignalValidated);
    const recommendation = composeRecommendation(this.#mintDailyId('reco', 'recommendations', ticker, run.nowIso, 'en_cours').id, run, { market, inputs, forecast, projection, decision });
    this.#assertValid('Recommendation', validateRecommendation(recommendation), run);
    stages.decision = { at: new Date().toISOString(), id: recommendation.id, action: recommendation.action, guardrail: decision.guardrail };

    // PERSIST — DB (vérité transactionnelle) → Vault (mémoire durable, avec file de repli si verrouillé)
    storeDecision(db, run, { forecast, recommendation, projection, diagnosticFlagList: analysis.diagnosticFlagList });
    const nameOf = (noteName, { id }, date) => `${noteName({ id, ticker, ...date })}.md`;
    const vaultFc = await this.vault.upsertNote(forecastNote(nameOf(forecastNoteName, forecast, { issued_at: run.nowIso }), run, { forecast, recommendation, vaultContext, market, analysis, outlook }));
    const vaultReco = await this.vault.upsertNote(recommendationNote(nameOf(recommendationNoteName, recommendation, { created: run.nowIso }), run, { forecast, recommendation }));
    stages.persist = { at: new Date().toISOString(), vault_forecast: vaultFc, vault_reco: vaultReco };
    return { forecast, recommendation, vaultContext, artifacts };
  }
}
