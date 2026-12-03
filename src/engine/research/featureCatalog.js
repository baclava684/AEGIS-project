import crypto from 'node:crypto';

export const FEATURE_ENGINE_VERSION = 'meridien-feature-engine-1.0.0';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_WINDOWS = Object.freeze([5, 10, 20, 63, 126, 252]);

function isCivilDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function finiteOrNaN(value) {
  if (value === null || value === undefined || value === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function featureDefinition(id, formula, options = {}) {
  return {
    feature_id: id,
    mathematical_definition: formula,
    source_data: options.source_data || ['quotes_daily.close'],
    timestamp_requirements: options.timestamp_requirements || 'Clôture connue à la date t ; n’utilise aucune observation postérieure à t.',
    availability: options.availability || 'daily_bar_close',
    lookback_observations: options.lookback_observations ?? 1,
    unit: options.unit || 'dimensionless',
    point_in_time_safe: true,
    engine_version: FEATURE_ENGINE_VERSION,
  };
}

function prefixStats(values) {
  const sum = new Float64Array(values.length + 1);
  const sumSq = new Float64Array(values.length + 1);
  const count = new Uint32Array(values.length + 1);
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    const valid = Number.isFinite(value);
    sum[i + 1] = sum[i] + (valid ? value : 0);
    sumSq[i + 1] = sumSq[i] + (valid ? value * value : 0);
    count[i + 1] = count[i] + (valid ? 1 : 0);
  }
  return { sum, sumSq, count };
}

function rollingMeanStd(values, window) {
  const outMean = new Float64Array(values.length).fill(NaN);
  const outStd = new Float64Array(values.length).fill(NaN);
  const prefix = prefixStats(values);
  for (let i = window - 1; i < values.length; i += 1) {
    const from = i + 1 - window;
    const n = prefix.count[i + 1] - prefix.count[from];
    if (n !== window) continue;
    const total = prefix.sum[i + 1] - prefix.sum[from];
    const totalSq = prefix.sumSq[i + 1] - prefix.sumSq[from];
    const mean = total / window;
    const variance = Math.max(0, (totalSq - (total * total) / window) / (window - 1));
    outMean[i] = mean;
    outStd[i] = Math.sqrt(variance);
  }
  return { mean: outMean, std: outStd };
}

function rollingSum(values, window) {
  const out = new Float64Array(values.length).fill(NaN);
  const prefix = prefixStats(values);
  for (let i = window - 1; i < values.length; i += 1) {
    const from = i + 1 - window;
    if (prefix.count[i + 1] - prefix.count[from] !== window) continue;
    out[i] = prefix.sum[i + 1] - prefix.sum[from];
  }
  return out;
}

function makeMissingArray(length) {
  return new Float64Array(length).fill(NaN);
}

/**
 * Contrôle les bougies journalières et les ordonne chronologiquement.
 * Les prix douteux sont exclus ; un OHLC incohérent est neutralisé sans supprimer
 * une clôture autrement valide. `requireVerified` ne remplace pas une vérification
 * métier telle que `hasVerifiedClose` : il vérifie seulement les champs d'attestation.
 */
export function validateDailyBars(rows, {
  asOf = new Date().toISOString().slice(0, 10),
  requireVerified = false,
} = {}) {
  if (!Array.isArray(rows)) throw new TypeError('rows doit être un tableau de bougies.');
  if (!isCivilDate(asOf)) throw new RangeError('asOf doit être une date civile YYYY-MM-DD valide.');

  const quality = {
    input_rows: rows.length,
    accepted_rows: 0,
    excluded_invalid_date: 0,
    excluded_after_cutoff: 0,
    excluded_invalid_close: 0,
    excluded_unverified: 0,
    duplicate_dates: 0,
    invalid_ohlc_neutralized: 0,
    missing_volume: 0,
  };
  const byDate = new Map();
  for (const row of rows) {
    const date = String(row?.date || '');
    if (!isCivilDate(date)) {
      quality.excluded_invalid_date += 1;
      continue;
    }
    if (date > asOf) {
      quality.excluded_after_cutoff += 1;
      continue;
    }
    const close = finiteOrNaN(row?.close);
    if (!(close > 0)) {
      quality.excluded_invalid_close += 1;
      continue;
    }
    if (requireVerified) {
      const verifiedAt = Date.parse(String(row?.close_verified_at || ''));
      if (!Number.isFinite(verifiedAt) || verifiedAt > Date.now() ||
          !String(row?.close_verification || '').trim() || !String(row?.source || '').trim()) {
        quality.excluded_unverified += 1;
        continue;
      }
    }
    if (byDate.has(date)) {
      quality.duplicate_dates += 1;
      continue;
    }

    let high = finiteOrNaN(row?.high);
    let low = finiteOrNaN(row?.low);
    if ((Number.isFinite(high) && (high < close || high <= 0)) ||
        (Number.isFinite(low) && (low > close || low <= 0)) ||
        (Number.isFinite(high) && Number.isFinite(low) && high < low)) {
      high = NaN;
      low = NaN;
      quality.invalid_ohlc_neutralized += 1;
    }
    const volume = finiteOrNaN(row?.volume);
    if (!(volume >= 0)) quality.missing_volume += 1;
    byDate.set(date, {
      date,
      open: finiteOrNaN(row?.open),
      high,
      low,
      close,
      volume: volume >= 0 ? volume : NaN,
      source: String(row?.source || 'unknown'),
      ticker: row?.ticker == null ? null : String(row.ticker),
      close_verified_at: row?.close_verified_at ?? null,
      close_verification: row?.close_verification ?? null,
    });
  }

  const bars = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  quality.accepted_rows = bars.length;
  quality.duplicate_dates += Math.max(0, rows.length - quality.accepted_rows - quality.excluded_invalid_date - quality.excluded_after_cutoff - quality.excluded_invalid_close - quality.excluded_unverified - quality.duplicate_dates);
  return {
    bars,
    quality,
    data_cutoff: bars.at(-1)?.date ?? null,
    source_names: [...new Set(bars.map((row) => row.source))].sort(),
  };
}

/**
 * Construit un espace de features OHLCV explicite, borné et point-in-time.
 * Toutes les transformations sont retardées par leur propre lookback et renvoient
 * NaN (jamais zéro) avant d'être observables.
 */
export function buildMarketFeatureMatrix(rows, {
  windows = DEFAULT_WINDOWS,
  asOf = new Date().toISOString().slice(0, 10),
  requireVerified = false,
} = {}) {
  if (!Array.isArray(windows) || windows.some((w) => !Number.isInteger(w) || w < 2 || w > 2520)) {
    throw new RangeError('windows doit contenir des entiers de 2 à 2520 observations.');
  }
  const windowList = [...new Set(windows)].sort((a, b) => a - b);
  const validated = validateDailyBars(rows, { asOf, requireVerified });
  const bars = validated.bars;
  const n = bars.length;
  const closes = Float64Array.from(bars, (bar) => bar.close);
  const logCloses = Float64Array.from(closes, (value) => Math.log(value));
  const volumes = Float64Array.from(bars, (bar) => Number.isFinite(bar.volume) && bar.volume > 0 ? Math.log(bar.volume) : NaN);
  const turnovers = Float64Array.from(bars, (bar) => Number.isFinite(bar.volume) && bar.volume > 0 ? Math.log(bar.close * bar.volume) : NaN);
  const simpleReturns = makeMissingArray(n);
  const logReturns = makeMissingArray(n);
  for (let i = 1; i < n; i += 1) {
    simpleReturns[i] = closes[i] / closes[i - 1] - 1;
    logReturns[i] = logCloses[i] - logCloses[i - 1];
  }

  const features = Object.create(null);
  const definitions = Object.create(null);
  const add = (id, values, formula, options = {}) => {
    features[id] = values;
    definitions[id] = featureDefinition(id, formula, options);
  };
  add('return_1d', simpleReturns, 'r_t = C_t / C_(t-1) - 1', { lookback_observations: 2, unit: 'simple_return' });
  add('log_return_1d', logReturns, 'r_t = ln(C_t / C_(t-1))', { lookback_observations: 2, unit: 'log_return' });

  for (const window of windowList) {
    const momentum = makeMissingArray(n);
    const drawdown = makeMissingArray(n);
    const rollingVolatility = rollingMeanStd(logReturns, window).std;
    const priceStats = rollingMeanStd(logCloses, window);
    const volumeStats = rollingMeanStd(volumes, window);
    const turnoverStats = rollingMeanStd(turnovers, window);
    for (let i = window; i < n; i += 1) {
      momentum[i] = closes[i] / closes[i - window] - 1;
    }
    for (let i = window - 1; i < n; i += 1) {
      let peak = -Infinity;
      for (let j = i - window + 1; j <= i; j += 1) peak = Math.max(peak, closes[j]);
      if (peak > 0) drawdown[i] = closes[i] / peak - 1;
    }
    const priceZ = makeMissingArray(n);
    const volumeZ = makeMissingArray(n);
    const turnoverZ = makeMissingArray(n);
    for (let i = 0; i < n; i += 1) {
      if (priceStats.std[i] > 1e-12) priceZ[i] = (logCloses[i] - priceStats.mean[i]) / priceStats.std[i];
      if (volumeStats.std[i] > 1e-12 && Number.isFinite(volumes[i])) volumeZ[i] = (volumes[i] - volumeStats.mean[i]) / volumeStats.std[i];
      if (turnoverStats.std[i] > 1e-12 && Number.isFinite(turnovers[i])) turnoverZ[i] = (turnovers[i] - turnoverStats.mean[i]) / turnoverStats.std[i];
    }
    const suffix = `${window}d`;
    add(`momentum_${suffix}`, momentum, `m_t(${window}) = C_t / C_(t-${window}) - 1`, { lookback_observations: window + 1, unit: 'simple_return' });
    add(`volatility_${suffix}`, rollingVolatility, `sigma_t(${window}) = écart-type échantillonnal de ln(C_i/C_(i-1)) sur les ${window} dernières observations, non annualisé`, { lookback_observations: window + 1, unit: 'daily_log_return_std' });
    add(`price_zscore_${suffix}`, priceZ, `z_t(${window}) = (ln(C_t) - moyenne[ln(C)]_{t-${window}+1:t}) / écart-type-échantillon[ln(C)]_{t-${window}+1:t}`, { lookback_observations: window, unit: 'standard_deviations' });
    add(`drawdown_${suffix}`, drawdown, `dd_t(${window}) = C_t / max(C_{t-${window}+1:t}) - 1`, { lookback_observations: window, unit: 'simple_return' });
    add(`volume_zscore_${suffix}`, volumeZ, `z_t(${window}) = z-score de ln(V_t) dans la fenêtre courante de ${window} séances ; V doit être strictement positif`, {
      source_data: ['quotes_daily.volume'], lookback_observations: window, unit: 'standard_deviations',
    });
    add(`turnover_zscore_${suffix}`, turnoverZ, `z_t(${window}) = z-score de ln(C_t × V_t) dans la fenêtre courante de ${window} séances ; V doit être strictement positif`, {
      source_data: ['quotes_daily.close', 'quotes_daily.volume'], lookback_observations: window, unit: 'standard_deviations',
    });
  }

  const rsiWindow = 14;
  const gains = makeMissingArray(n);
  const losses = makeMissingArray(n);
  for (let i = 1; i < n; i += 1) {
    if (!Number.isFinite(simpleReturns[i])) continue;
    gains[i] = Math.max(0, simpleReturns[i]);
    losses[i] = Math.max(0, -simpleReturns[i]);
  }
  const gainSum = rollingSum(gains, rsiWindow);
  const lossSum = rollingSum(losses, rsiWindow);
  const rsi = makeMissingArray(n);
  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(gainSum[i]) || !Number.isFinite(lossSum[i])) continue;
    if (lossSum[i] === 0 && gainSum[i] === 0) continue;
    rsi[i] = lossSum[i] === 0 ? 100 : 100 - 100 / (1 + gainSum[i] / lossSum[i]);
  }
  add('rsi_14d', rsi, 'RSI_t(14) = 100 - 100/(1 + somme(max(r_i,0))/somme(max(-r_i,0))) sur les 14 dernières variations simples ; moyenne simple, non Wilder', { lookback_observations: 15, unit: 'index_0_100' });

  const volumeChange = makeMissingArray(n);
  const turnover = makeMissingArray(n);
  const rangePct = makeMissingArray(n);
  const trueRangePct = makeMissingArray(n);
  const trueRange = makeMissingArray(n);
  for (let i = 0; i < n; i += 1) {
    const volume = bars[i].volume;
    if (Number.isFinite(volume) && volume > 0) {
      turnover[i] = bars[i].close * volume;
      if (i > 0 && Number.isFinite(bars[i - 1].volume) && bars[i - 1].volume > 0) {
        volumeChange[i] = Math.log(volume / bars[i - 1].volume);
      }
    }
    if (Number.isFinite(bars[i].high) && Number.isFinite(bars[i].low)) {
      rangePct[i] = (bars[i].high - bars[i].low) / bars[i].close;
      const priorClose = i > 0 ? closes[i - 1] : closes[i];
      trueRange[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - priorClose), Math.abs(bars[i].low - priorClose));
      trueRangePct[i] = trueRange[i] / bars[i].close;
    }
  }
  add('volume_change_1d', volumeChange, 'ln(V_t/V_(t-1)) si V_t et V_(t-1) > 0', { source_data: ['quotes_daily.volume'], lookback_observations: 2, unit: 'log_volume_change' });
  add('dollar_turnover_1d', turnover, 'T_t = C_t × V_t si le volume est strictement positif', { source_data: ['quotes_daily.close', 'quotes_daily.volume'], unit: 'currency_volume' });
  add('range_pct_1d', rangePct, '(H_t - L_t) / C_t ; proxy OHLC et non spread coté', { source_data: ['quotes_daily.high', 'quotes_daily.low', 'quotes_daily.close'], unit: 'range_over_close' });
  const atrWindow = 14;
  const atr = makeMissingArray(n);
  const atrSums = rollingSum(trueRange, atrWindow);
  for (let i = 0; i < n; i += 1) if (Number.isFinite(atrSums[i])) atr[i] = atrSums[i] / atrWindow / closes[i];
  add('atr_pct_14d', atr, `ATR_t(14)/C_t, ATR = moyenne simple de TR_i sur 14 séances ; TR_i=max(H_i-L_i, |H_i-C_(i-1)|, |L_i-C_(i-1)|)`, {
    source_data: ['quotes_daily.high', 'quotes_daily.low', 'quotes_daily.close'], lookback_observations: 15, unit: 'range_over_close',
  });

  if (features.momentum_5d && features.momentum_20d) {
    const vol5 = features.volatility_5d;
    const vol20 = features.volatility_20d;
    const ratio = makeMissingArray(n);
    for (let i = 0; i < n; i += 1) if (Number.isFinite(vol5[i]) && Number.isFinite(vol20[i]) && vol20[i] > 1e-12) ratio[i] = vol5[i] / vol20[i];
    add('volatility_ratio_5_20', ratio, 'sigma_t(5) / sigma_t(20), où sigma est l’écart-type des rendements logarithmiques journaliers', { lookback_observations: 21, unit: 'volatility_ratio' });
  }

  const dataDigest = crypto.createHash('sha256');
  for (const bar of bars) dataDigest.update(`${bar.date}|${bar.open}|${bar.high}|${bar.low}|${bar.close}|${bar.volume}|${bar.source}\n`);
  const firstUsableDate = bars.find((_, index) => Object.values(features).some((values) => Number.isFinite(values[index])))?.date ?? null;

  return {
    dates: bars.map((bar) => bar.date),
    bars,
    features,
    definitions,
    quality: validated.quality,
    source_names: validated.source_names,
    data_cutoff: validated.data_cutoff,
    dataset_version: `sha256:${dataDigest.digest('hex')}`,
    first_usable_date: firstUsableDate,
    engine_version: FEATURE_ENGINE_VERSION,
  };
}

/**
 * Construit des relations cross-sectionnelles à partir de séries datées.
 * Chaque feature à t n'utilise que les rendements constatés à la clôture de t.
 * Il faut traiter un univers sans biais de survivance et des dates cohérentes en amont.
 */
export function buildCrossSectionalFeatureMatrix(seriesByTicker, { window = 20 } = {}) {
  if (!seriesByTicker || typeof seriesByTicker !== 'object' || Array.isArray(seriesByTicker)) {
    throw new TypeError('seriesByTicker doit être un objet ticker → bougies.');
  }
  if (!Number.isInteger(window) || window < 2 || window > 2520) throw new RangeError('window invalide.');
  const tickers = Object.keys(seriesByTicker).sort();
  if (tickers.length < 2) return { tickers, window, by_ticker: {}, status: 'insufficient_universe' };

  const validated = new Map(tickers.map((ticker) => [ticker, validateDailyBars(seriesByTicker[ticker]).bars]));
  const dates = [...new Set([...validated.values()].flatMap((bars) => bars.map((bar) => bar.date)))].sort();
  const closes = new Map(tickers.map((ticker) => [ticker, new Map(validated.get(ticker).map((bar) => [bar.date, bar.close]))]));
  const returns = new Map(tickers.map((ticker) => [ticker, new Map()]));
  for (const ticker of tickers) {
    let priorClose = null;
    let priorIndex = -2;
    for (let index = 0; index < dates.length; index += 1) {
      const date = dates[index];
      const close = closes.get(ticker).get(date);
      if (!Number.isFinite(close)) {
        priorClose = null;
        priorIndex = index;
        continue;
      }
      if (priorClose > 0 && priorIndex === index - 1) returns.get(ticker).set(date, Math.log(close / priorClose));
      priorClose = close;
      priorIndex = index;
    }
  }

  const byTicker = {};
  for (const ticker of tickers) {
    const relative = new Float64Array(dates.length).fill(NaN);
    const correlation = new Float64Array(dates.length).fill(NaN);
    const rank = new Float64Array(dates.length).fill(NaN);
    const peerReturns = [];
    const ownReturns = [];
    for (let i = 0; i < dates.length; i += 1) {
      const date = dates[i];
      const own = returns.get(ticker).get(date);
      if (!Number.isFinite(own)) continue;
      const peers = tickers.map((other) => other === ticker ? NaN : returns.get(other).get(date)).filter(Number.isFinite);
      if (!peers.length) continue;
      relative[i] = own - peers.reduce((sum, value) => sum + value, 0) / peers.length;
      const crossSection = tickers.map((other) => ({ ticker: other, value: returns.get(other).get(date) })).filter((row) => Number.isFinite(row.value));
      crossSection.sort((a, b) => a.value - b.value || a.ticker.localeCompare(b.ticker));
      const rankPosition = crossSection.findIndex((row) => row.ticker === ticker);
      if (rankPosition >= 0 && crossSection.length > 1) rank[i] = rankPosition / (crossSection.length - 1);
      peerReturns.push(peers.reduce((sum, value) => sum + value, 0) / peers.length);
      ownReturns.push(own);
      if (ownReturns.length >= window) {
        const ownWindow = ownReturns.slice(-window);
        const peerWindow = peerReturns.slice(-window);
        const ownMean = ownWindow.reduce((sum, value) => sum + value, 0) / window;
        const peerMean = peerWindow.reduce((sum, value) => sum + value, 0) / window;
        let covariance = 0, ownVariance = 0, peerVariance = 0;
        for (let j = 0; j < window; j += 1) {
          const a = ownWindow[j] - ownMean;
          const b = peerWindow[j] - peerMean;
          covariance += a * b;
          ownVariance += a * a;
          peerVariance += b * b;
        }
        if (ownVariance > 0 && peerVariance > 0) correlation[i] = covariance / Math.sqrt(ownVariance * peerVariance);
      }
    }
    byTicker[ticker] = {
      dates,
      features: {
        cross_sectional_relative_return_1d: relative,
        cross_sectional_peer_correlation: correlation,
        cross_sectional_return_rank: rank,
      },
      definitions: {
        cross_sectional_relative_return_1d: featureDefinition('cross_sectional_relative_return_1d', 'r_(i,t) - moyenne_{j≠i}(r_(j,t)) sur les titres présents à la date t', {
          source_data: ['quotes_daily.close'], availability: 'same_close_cross_section', lookback_observations: 2,
          timestamp_requirements: 'Calculé à la clôture t sur les actifs ayant une clôture disponible à t ; exiger un univers historisé sans biais de survivance.',
        }),
        cross_sectional_peer_correlation: featureDefinition('cross_sectional_peer_correlation', `corrélation de Pearson glissante sur ${window} rendements journaliers avec le portefeuille égal-pondéré des autres actifs disponibles`, {
          source_data: ['quotes_daily.close'], availability: 'same_close_cross_section', lookback_observations: window + 1,
          timestamp_requirements: 'Fenêtre strictement rétrospective, alignée sur la date ; les actifs absents ne sont pas remplis par anticipation.',
        }),
        cross_sectional_return_rank: featureDefinition('cross_sectional_return_rank', 'rang fractionnaire du rendement journalier au sein des actifs observés à la date t ; rang = position/(N-1)', {
          source_data: ['quotes_daily.close'], availability: 'same_close_cross_section', lookback_observations: 2,
          timestamp_requirements: 'Le rang n’inclut que les actifs dont la clôture est connue à la date t ; vérifier l’univers historique.',
        }),
      },
    };
  }
  return { tickers, window, dates, by_ticker: byTicker, status: 'ok' };
}

/**
 * Porte une donnée publiée sur les bougies uniquement après sa date de publication.
 * Par prudence, un événement date-only n'est disponible qu'à partir du jour civil suivant.
 * Le carry-forward ne rend pas une source « point-in-time » si ses révisions historiques
 * (vintages) ne sont pas conservées ; les métadonnées le déclarent explicitement.
 */
export function alignPointInTimeEvents(bars, events, {
  values = [],
  availabilityField = 'date_publication',
  maxStalenessDays = null,
  sourceLabel = 'external_event',
} = {}) {
  if (!Array.isArray(bars) || !Array.isArray(events) || !Array.isArray(values)) throw new TypeError('bars, events et values doivent être des tableaux.');
  if (maxStalenessDays !== null && (!Number.isInteger(maxStalenessDays) || maxStalenessDays < 1)) throw new RangeError('maxStalenessDays invalide.');
  const sortedBars = [...bars].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const sortedEvents = events.filter((event) => isCivilDate(String(event?.[availabilityField] || '')))
    .sort((a, b) => String(a[availabilityField]).localeCompare(String(b[availabilityField])));
  const features = Object.create(null);
  const definitions = Object.create(null);
  for (const field of values) {
    if (!field || typeof field.name !== 'string' || typeof field.valueField !== 'string') throw new TypeError('Chaque variable doit définir name et valueField.');
    const output = makeMissingArray(sortedBars.length);
    let eventIndex = 0;
    let current = NaN;
    let eventDate = null;
    for (let i = 0; i < sortedBars.length; i += 1) {
      const barDate = String(sortedBars[i].date || '');
      while (eventIndex < sortedEvents.length && String(sortedEvents[eventIndex][availabilityField]) < barDate) {
        const next = finiteOrNaN(sortedEvents[eventIndex][field.valueField]);
        if (Number.isFinite(next)) {
          current = next;
          eventDate = String(sortedEvents[eventIndex][availabilityField]);
        }
        eventIndex += 1;
      }
      const ageDays = eventDate ? (Date.parse(`${barDate}T00:00:00Z`) - Date.parse(`${eventDate}T00:00:00Z`)) / 86400000 : Infinity;
      if (Number.isFinite(current) && (maxStalenessDays === null || ageDays <= maxStalenessDays)) output[i] = current;
    }
    features[field.name] = output;
    definitions[field.name] = featureDefinition(field.name, `Dernière valeur de ${field.valueField} dont ${availabilityField} < date de la bougie ; portée en avant${maxStalenessDays ? ` au plus ${maxStalenessDays} jours` : ''}`, {
      source_data: [sourceLabel, field.valueField], availability: 'after_publication_date_only',
      lookback_observations: 0, point_in_time_safe: false,
      timestamp_requirements: 'La publication date-only est exclue le jour même (disponible le lendemain). Ce calcul n’est pas vintage-safe : l’historique des révisions doit être fourni avant usage prédictif.',
    });
    definitions[field.name].point_in_time_safe = false;
  }
  return { dates: sortedBars.map((bar) => bar.date), features, definitions, status: 'publication_date_only_not_vintage_safe' };
}
