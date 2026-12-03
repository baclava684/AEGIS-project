/**
 * Registre et génération automatique de variables.
 *
 * Chaque variable possède une définition mathématique stable, une famille,
 * une version, un coût de calcul et une empreinte. Les calculs sont alignés
 * sur la barre d'émission et n'utilisent que la fenêtre courante et passée.
 *
 * Le registre standard couvre momentum, moyennes, volatilité, queues,
 * liquidité, tendance, régimes, autocorrélation, entropie et fréquence.
 * Les transformations cross-sectionnelles (rangs/z-scores par date) et les
 * interactions sont ajoutées explicitement : pas d'explosion combinatoire
 * silencieuse.
 *
 * @module engine/discovery/features
 */

import { averageRanks, clamp, mean, quantile, stableId, standardDeviation } from './canonical.js';
import { groupBarsBySymbol, forwardLabels, marketReturnByDate } from './data.js';

const EPSILON = 1e-12;

/**
 * Fenêtres glissantes en O(n) : sommes préfixes pour les moments, files
 * monotones pour les extrêmes. Aucune allocation par fenêtre. La sémantique
 * est identique à l'ancienne version (fenêtre invalide si une valeur n'est pas
 * finie, `ddof` respecté), seule la complexité change.
 */
function windowInvalidCounts(values) {
  const counts = new Int32Array(values.length + 1);
  for (let index = 0; index < values.length; index += 1) {
    counts[index + 1] = counts[index] + (Number.isFinite(values[index]) ? 0 : 1);
  }
  return counts;
}

function rollingWindow(values, index, window) {
  if (index + 1 < window) return null;
  const slice = values.slice(index + 1 - window, index + 1);
  return slice.every(Number.isFinite) ? slice : null;
}

function returnsFromCloses(bars) {
  const returns = new Array(bars.length).fill(null);
  for (let index = 1; index < bars.length; index += 1) {
    const previous = bars[index - 1].close;
    const current = bars[index].close;
    returns[index] = previous > 0 && current > 0 ? Math.log(current / previous) : null;
  }
  return returns;
}

/** Séries dérivées partagées entre variables d'un même symbole (mémoïsées). */
function createSeriesContext(bars) {
  const memo = new Map();
  const recall = (key, factory) => {
    if (!memo.has(key)) memo.set(key, factory());
    return memo.get(key);
  };
  return {
    closes: () => recall('closes', () => bars.map((bar) => bar.close)),
    returns: () => recall('returns', () => returnsFromCloses(bars)),
    volumes: () => recall('volumes', () => bars.map((bar) => bar.volume)),
    logCloses: () => recall('log_closes', () => bars.map((bar) => Math.log(bar.close))),
    parkinsonTerms: () => recall('parkinson_terms', () => bars.map((bar) => (bar.high > 0 && bar.low > 0 ? Math.log(bar.high / bar.low) ** 2 : null))),
  };
}

function emaSeries(values, window) {
  const alpha = 2 / (window + 1);
  const result = new Array(values.length).fill(null);
  let current = null;
  let count = 0;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!Number.isFinite(value)) continue;
    current = current === null ? value : alpha * value + (1 - alpha) * current;
    count += 1;
    if (count >= window) result[index] = current;
  }
  return result;
}

function rsiSeries(bars, window) {
  const result = new Array(bars.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let index = 1; index < bars.length; index += 1) {
    const change = bars[index].close - bars[index - 1].close;
    gain += Math.max(0, change);
    loss += Math.max(0, -change);
    if (index > window) {
      const old = bars[index - window].close - bars[index - window - 1].close;
      gain -= Math.max(0, old);
      loss -= Math.max(0, -old);
    }
    if (index >= window) {
      const averageGain = gain / window;
      const averageLoss = loss / window;
      result[index] = averageLoss <= EPSILON ? 100 : 100 - 100 / (1 + averageGain / averageLoss);
    }
  }
  return result;
}

function rollingMean(values, window) {
  const result = new Array(values.length).fill(null);
  if (!(window >= 1)) return result;
  const sums = new Float64Array(values.length + 1);
  const invalid = windowInvalidCounts(values);
  for (let index = 0; index < values.length; index += 1) {
    sums[index + 1] = sums[index] + (Number.isFinite(values[index]) ? values[index] : 0);
  }
  for (let index = window - 1; index < values.length; index += 1) {
    if (invalid[index + 1] !== invalid[index + 1 - window]) continue;
    result[index] = (sums[index + 1] - sums[index + 1 - window]) / window;
  }
  return result;
}

function rollingStd(values, window, { ddof = 1 } = {}) {
  const result = new Array(values.length).fill(null);
  const denominator = window - ddof;
  if (!(denominator > 0)) return result;
  const sums = new Float64Array(values.length + 1);
  const squares = new Float64Array(values.length + 1);
  const invalid = windowInvalidCounts(values);
  for (let index = 0; index < values.length; index += 1) {
    const value = Number.isFinite(values[index]) ? values[index] : 0;
    sums[index + 1] = sums[index] + value;
    squares[index + 1] = squares[index] + value * value;
  }
  for (let index = window - 1; index < values.length; index += 1) {
    if (invalid[index + 1] !== invalid[index + 1 - window]) continue;
    const total = sums[index + 1] - sums[index + 1 - window];
    const totalSquares = squares[index + 1] - squares[index + 1 - window];
    const variance = (totalSquares - (total * total) / window) / denominator;
    result[index] = Math.sqrt(Math.max(0, variance));
  }
  return result;
}

function rollingExtreme(values, window, { max = true } = {}) {
  const result = new Array(values.length).fill(null);
  if (!(window >= 1)) return result;
  const invalid = windowInvalidCounts(values);
  const deque = new Int32Array(values.length);
  let head = 0;
  let tail = 0;
  for (let index = 0; index < values.length; index += 1) {
    if (Number.isFinite(values[index])) {
      while (tail > head) {
        const candidate = values[deque[tail - 1]];
        if (max ? candidate <= values[index] : candidate >= values[index]) tail -= 1;
        else break;
      }
      deque[tail] = index;
      tail += 1;
    }
    const first = index - window + 1;
    while (tail > head && deque[head] < first) head += 1;
    if (index + 1 < window) continue;
    if (invalid[index + 1] !== invalid[first]) continue;
    if (tail > head) result[index] = values[deque[head]];
  }
  return result;
}

function rollingMin(values, window) {
  return rollingExtreme(values, window, { max: false });
}

function rollingMax(values, window) {
  return rollingExtreme(values, window, { max: true });
}

function rollingPowerMeans(values, window) {
  const result = new Array(values.length).fill(null);
  if (!(window >= 1)) return result;
  const size = values.length + 1;
  const s1 = new Float64Array(size);
  const s2 = new Float64Array(size);
  const s3 = new Float64Array(size);
  const s4 = new Float64Array(size);
  const invalid = windowInvalidCounts(values);
  for (let index = 0; index < values.length; index += 1) {
    const value = Number.isFinite(values[index]) ? values[index] : 0;
    const square = value * value;
    s1[index + 1] = s1[index] + value;
    s2[index + 1] = s2[index] + square;
    s3[index + 1] = s3[index] + square * value;
    s4[index + 1] = s4[index] + square * square;
  }
  for (let index = window - 1; index < values.length; index += 1) {
    if (invalid[index + 1] !== invalid[index + 1 - window]) continue;
    const start = index + 1 - window;
    const m1 = (s1[index + 1] - s1[start]) / window;
    const m2 = (s2[index + 1] - s2[start]) / window;
    const m3 = (s3[index + 1] - s3[start]) / window;
    const m4 = (s4[index + 1] - s4[start]) / window;
    result[index] = { m1, m2: Math.max(0, m2 - m1 * m1), m3: m3 - 3 * m1 * m2 + 2 * m1 ** 3, m4: m4 - 4 * m1 * m3 + 6 * m1 * m1 * m2 - 3 * m1 ** 4 };
  }
  return result;
}

function rollingSkew(values, window) {
  const result = new Array(values.length).fill(null);
  for (const [index, moment] of rollingPowerMeans(values, window).entries()) {
    if (!moment) continue;
    const sd = Math.sqrt(moment.m2);
    result[index] = sd > EPSILON ? moment.m3 / (sd ** 3) : 0;
  }
  return result;
}

function rollingKurtosis(values, window) {
  const result = new Array(values.length).fill(null);
  for (const [index, moment] of rollingPowerMeans(values, window).entries()) {
    if (!moment) continue;
    const variance = moment.m2;
    result[index] = variance > EPSILON ? moment.m4 / (variance * variance) - 3 : 0;
  }
  return result;
}

function rollingAutocorrelation(values, window, lag = 1) {
  const result = new Array(values.length).fill(null);
  if (!(window > lag + 2)) return result;
  const size = values.length + 1;
  const sums = new Float64Array(size);
  const squares = new Float64Array(size);
  const invalid = windowInvalidCounts(values);
  const pairCount = window - lag;
  for (let index = 0; index < values.length; index += 1) {
    const value = Number.isFinite(values[index]) ? values[index] : 0;
    sums[index + 1] = sums[index] + value;
    squares[index + 1] = squares[index] + value * value;
  }
  for (let index = window - 1; index < values.length; index += 1) {
    const start = index + 1 - window;
    if (invalid[index + 1] !== invalid[start]) continue;
    let product = 0;
    for (let position = start + lag; position <= index; position += 1) product += values[position] * values[position - lag];
    const leftTotal = sums[index + 1] - sums[start + lag];
    const rightTotal = sums[index - lag + 1] - sums[start];
    const leftMean = leftTotal / pairCount;
    const rightMean = rightTotal / pairCount;
    const leftSquares = squares[index + 1] - squares[start + lag] - pairCount * leftMean * leftMean;
    const rightSquares = squares[index - lag + 1] - squares[start] - pairCount * rightMean * rightMean;
    const numerator = product - pairCount * leftMean * rightMean;
    result[index] = leftSquares > EPSILON && rightSquares > EPSILON
      ? clamp(numerator / Math.sqrt(leftSquares * rightSquares), -1, 1)
      : null;
  }
  return result;
}

function trendStats(values, window) {
  const result = new Array(values.length).fill(null);
  if (!(window >= 2)) return result;
  const size = values.length + 1;
  const sums = new Float64Array(size);
  const weighted = new Float64Array(size);
  const squares = new Float64Array(size);
  const invalid = windowInvalidCounts(values);
  for (let index = 0; index < values.length; index += 1) {
    const value = Number.isFinite(values[index]) ? values[index] : 0;
    sums[index + 1] = sums[index] + value;
    weighted[index + 1] = weighted[index] + index * value;
    squares[index + 1] = squares[index] + value * value;
  }
  const xMean = (window - 1) / 2;
  const xVariance = window * (window * window - 1) / 12;
  for (let index = window - 1; index < values.length; index += 1) {
    const start = index + 1 - window;
    if (invalid[index + 1] !== invalid[start]) continue;
    const total = sums[index + 1] - sums[start];
    const yMean = total / window;
    const weightedTotal = weighted[index + 1] - weighted[start];
    const slope = (weightedTotal - start * total - window * xMean * yMean) / xVariance;
    const totalVariance = Math.max(0, (squares[index + 1] - squares[start]) - window * yMean * yMean);
    result[index] = {
      slope,
      r2: totalVariance > EPSILON ? clamp((slope * slope * xVariance) / totalVariance, 0, 1) : 0,
    };
  }
  return result;
}

function efficiencyRatio(bars, window) {
  const result = new Array(bars.length).fill(null);
  const changes = new Array(bars.length).fill(null);
  for (let index = 1; index < bars.length; index += 1) {
    const previous = bars[index - 1].close;
    const current = bars[index].close;
    changes[index] = previous > 0 && current > 0 ? Math.abs(current - previous) : null;
  }
  const size = bars.length + 1;
  const sums = new Float64Array(size);
  const invalid = windowInvalidCounts(changes);
  for (let index = 0; index < changes.length; index += 1) {
    sums[index + 1] = sums[index] + (Number.isFinite(changes[index]) ? changes[index] : 0);
  }
  for (let index = window; index < bars.length; index += 1) {
    const start = index + 1 - window;
    const end = index + 1;
    // La fenêtre couvre les changements d'indices [start..index].
    if (invalid[end] !== invalid[start]) continue;
    const path = sums[end] - sums[start];
    const direction = Math.abs(bars[index].close - bars[index - window].close);
    result[index] = path > EPSILON ? direction / path : 0;
  }
  return result;
}

function ordinalPatternKey(values, start, order) {
  // Rangs moyens (gère les ex æquo) sur les `order` valeurs du motif.
  const ranks = new Array(order).fill(0);
  for (let left = 0; left < order; left += 1) {
    let below = 0;
    let equal = -1;
    for (let right = 0; right < order; right += 1) {
      if (values[start + right] < values[start + left]) below += 1;
      else if (values[start + right] === values[start + left]) equal += 1;
    }
    ranks[left] = below + equal / 2;
  }
  return ranks.join(',');
}

/**
 * Entropie de permutation en O(n × ordre) : les motifs de la fenêtre sont
 * maintenus de façon incrémentale (un motif sort, un motif entre), puis
 * l'entropie est recalculée sur au plus `ordre!` compteurs.
 */
function permutationEntropy(returns, window, order = 3) {
  const result = new Array(returns.length).fill(null);
  if (!(window >= order)) return result;
  let factorial = 1;
  for (let value = 2; value <= order; value += 1) factorial *= value;
  const invalid = windowInvalidCounts(returns);
  const counts = new Map();
  let active = 0;
  let primed = false;
  const add = (start) => {
    const key = ordinalPatternKey(returns, start, order);
    counts.set(key, (counts.get(key) || 0) + 1);
    active += 1;
  };
  const remove = (start) => {
    const key = ordinalPatternKey(returns, start, order);
    const next = (counts.get(key) || 0) - 1;
    if (next > 0) counts.set(key, next);
    else counts.delete(key);
    active -= 1;
  };
  for (let index = window; index < returns.length; index += 1) {
    const start = index + 1 - window;
    if (invalid[index + 1] === invalid[start]) {
      if (!primed) {
        counts.clear();
        active = 0;
        for (let position = start; position <= index - order + 1; position += 1) add(position);
        primed = true;
      } else {
        remove(start - 1);
        add(index - order + 1);
      }
      if (active > 0) {
        let entropy = 0;
        for (const occurrences of counts.values()) {
          const probability = occurrences / active;
          entropy -= probability * Math.log(probability);
        }
        result[index] = factorial > 1 ? entropy / Math.log(factorial) : 0;
      }
    } else {
      // Fenêtre invalide : les compteurs ne sont plus alignés, on repart à zéro.
      counts.clear();
      active = 0;
      primed = false;
    }
  }
  return result;
}

function fft(real, imag) {
  const n = real.length;
  for (let index = 1, swap = 0; index < n; index += 1) {
    let bit = n >> 1;
    for (; swap & bit; bit >>= 1) swap ^= bit;
    swap ^= bit;
    if (index < swap) {
      [real[index], real[swap]] = [real[swap], real[index]];
      [imag[index], imag[swap]] = [imag[swap], imag[index]];
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = -2 * Math.PI / length;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    for (let start = 0; start < n; start += length) {
      let currentReal = 1;
      let currentImag = 0;
      for (let position = 0; position < length / 2; position += 1) {
        const even = start + position;
        const odd = even + length / 2;
        const oddReal = real[odd] * currentReal - imag[odd] * currentImag;
        const oddImag = real[odd] * currentImag + imag[odd] * currentReal;
        real[odd] = real[even] - oddReal;
        imag[odd] = imag[even] - oddImag;
        real[even] += oddReal;
        imag[even] += oddImag;
        const nextReal = currentReal * stepReal - currentImag * stepImag;
        currentImag = currentReal * stepImag + currentImag * stepReal;
        currentReal = nextReal;
      }
    }
  }
}

function spectralEntropy(returns, window = 64) {
  const result = new Array(returns.length).fill(null);
  const size = 2 ** Math.floor(Math.log2(window));
  for (let index = size - 1; index < returns.length; index += 1) {
    const slice = returns.slice(index - size + 1, index + 1);
    if (!slice.every(Number.isFinite)) continue;
    const avg = mean(slice);
    const real = slice.map((value, position) => (value - avg) * (0.5 - 0.5 * Math.cos(2 * Math.PI * position / (size - 1))));
    const imag = new Array(size).fill(0);
    fft(real, imag);
    const power = [];
    for (let frequency = 1; frequency < size / 2; frequency += 1) power.push(real[frequency] ** 2 + imag[frequency] ** 2);
    const total = power.reduce((sum, value) => sum + value, 0);
    if (!(total > EPSILON)) { result[index] = 0; continue; }
    let entropy = 0;
    for (const value of power) {
      const probability = value / total;
      if (probability > 0) entropy -= probability * Math.log(probability);
    }
    result[index] = entropy / Math.log(power.length);
  }
  return result;
}

function baseFeatureDefinitions({ windows = [5, 10, 21, 42, 63, 126], momentumWindows = [2, 3, 5, 10, 21, 42, 63, 126, 252] } = {}) {
  const definitions = [];
  const add = (name, family, inputs, lookback, params, formula, compute, complexity = 1) => {
    definitions.push({ name, family, version: '1.0.0', inputs, lookback, params, formula, compute, complexity });
  };

  add('log_return_1', 'returns', ['close'], 2, {}, 'ln(close[t]/close[t-1])',
    (bars, context) => context.series.returns());

  for (const window of [...new Set(momentumWindows)].sort((a, b) => a - b)) {
    add(`momentum_${window}`, 'momentum', ['close'], window + 1, { window }, `close[t]/close[t-${window}]-1`,
      (bars) => bars.map((bar, index) => {
        if (index < window) return null;
        const previous = bars[index - window].close;
        return previous > 0 ? bar.close / previous - 1 : null;
      }));
  }

  for (const window of [...new Set(windows)].sort((a, b) => a - b)) {
    add(`sma_gap_${window}`, 'moving_average', ['close'], window, { window }, `close[t]/SMA(close,${window})-1`,
      (bars, context) => {
        const closes = context.series.closes();
        const sma = rollingMean(closes, window);
        return closes.map((close, index) => Number.isFinite(sma[index]) && sma[index] > 0 ? close / sma[index] - 1 : null);
      });
    add(`ema_gap_${window}`, 'moving_average', ['close'], window * 2, { window }, `close[t]/EMA(close,${window})-1`,
      (bars, context) => {
        const closes = context.series.closes();
        const ema = emaSeries(closes, window);
        return closes.map((close, index) => Number.isFinite(ema[index]) && ema[index] > 0 ? close / ema[index] - 1 : null);
      });
    add(`volatility_${window}`, 'volatility', ['close'], window + 1, { window, annualization: 252 }, `std(log_returns,${window})*sqrt(252)`,
      (bars, context) => {
        const returns = context.series.returns();
        const values = rollingStd(returns, window);
        return values.map((value) => value === null ? null : value * Math.sqrt(252));
      });
    add(`downside_volatility_${window}`, 'volatility', ['close'], window + 1, { window, annualization: 252 }, `downside_deviation(log_returns,${window})*sqrt(252)`,
      (bars, context) => {
        const returns = context.series.returns();
        const squared = rollingMean(returns.map((value) => (Number.isFinite(value) ? Math.min(0, value) ** 2 : null)), window);
        return squared.map((value) => (value === null ? null : Math.sqrt(value) * Math.sqrt(252)));
      });
    add(`zscore_${window}`, 'normalization', ['close'], window, { window }, `(close-mean)/std sur ${window}`,
      (bars, context) => {
        const closes = context.series.closes();
        const avg = rollingMean(closes, window);
        const sd = rollingStd(closes, window);
        return closes.map((close, index) => Number.isFinite(sd[index]) && sd[index] > EPSILON ? (close - avg[index]) / sd[index] : null);
      });
    add(`range_position_${window}`, 'normalization', ['close'], window, { window }, `(close-min)/(max-min) sur ${window}`,
      (bars, context) => {
        const closes = context.series.closes();
        const low = rollingMin(closes, window);
        const high = rollingMax(closes, window);
        return closes.map((close, index) => Number.isFinite(low[index]) && high[index] - low[index] > EPSILON ? (close - low[index]) / (high[index] - low[index]) : null);
      });
    add(`drawdown_${window}`, 'risk', ['close'], window, { window }, `close/max(close,${window})-1`,
      (bars, context) => {
        const closes = context.series.closes();
        const high = rollingMax(closes, window);
        return closes.map((close, index) => Number.isFinite(high[index]) && high[index] > 0 ? close / high[index] - 1 : null);
      });
    add(`trend_r2_${window}`, 'trend', ['close'], window, { window }, `R² de la régression log(close) sur le temps (${window})`,
      (bars, context) => trendStats(context.series.logCloses(), window).map((value) => value?.r2 ?? null));
    add(`efficiency_${window}`, 'trend', ['close'], window + 1, { window }, `|close[t]-close[t-w]|/somme|Δclose|`,
      (bars) => efficiencyRatio(bars, window));
    add(`volume_z_${window}`, 'liquidity', ['volume'], window, { window }, `(volume-moyenne)/std sur ${window}`,
      (bars, context) => {
        const volumes = context.series.volumes();
        const avg = rollingMean(volumes, window);
        const sd = rollingStd(volumes, window);
        return volumes.map((volume, index) => Number.isFinite(volume) && Number.isFinite(sd[index]) && sd[index] > EPSILON ? (volume - avg[index]) / sd[index] : null);
      });
    add(`amihud_${window}`, 'liquidity', ['close', 'volume'], window + 1, { window, scale: 1e9 }, `moyenne(|r|/(close*volume))*1e9 sur ${window}`,
      (bars) => {
        const values = bars.map((bar, index) => {
          if (index === 0 || !(bar.volume > 0) || !(bar.close > 0) || !(bars[index - 1].close > 0)) return null;
          return Math.abs(Math.log(bar.close / bars[index - 1].close)) / (bar.close * bar.volume) * 1e9;
        });
        return rollingMean(values, window);
      }, 2);
    add(`parkinson_${window}`, 'volatility', ['high', 'low'], window, { window, annualization: 252 }, `sqrt(mean(ln(high/low)^2)/(4ln2)*252)`,
      (bars, context) => {
        const terms = context.series.parkinsonTerms();
        const average = rollingMean(terms, window);
        return average.map((value) => (value === null ? null : Math.sqrt(value / (4 * Math.log(2)) * 252)));
      }, 2);
  }

  for (const window of [21, 63]) {
    add(`autocorrelation_${window}`, 'dependence', ['close'], window + 2, { window, lag: 1 }, `autocorrélation lag 1 des rendements sur ${window}`,
      (bars, context) => rollingAutocorrelation(context.series.returns(), window, 1));
    add(`realized_skew_${window}`, 'distribution', ['close'], window + 1, { window }, `skewness des log-rendements sur ${window}`,
      (bars, context) => rollingSkew(context.series.returns(), window));
    add(`realized_kurtosis_${window}`, 'distribution', ['close'], window + 1, { window }, `excès de kurtosis des log-rendements sur ${window}`,
      (bars, context) => rollingKurtosis(context.series.returns(), window));
    add(`permutation_entropy_${window}`, 'entropy', ['close'], window + 1, { window, order: 3 }, `entropie de permutation normalisée (ordre 3)`,
      (bars, context) => permutationEntropy(context.series.returns(), window, 3), 3);
  }

  for (const window of [14, 28]) {
    add(`rsi_${window}`, 'momentum', ['close'], window + 1, { window }, `RSI(${window})`,
      (bars) => rsiSeries(bars, window));
  }

  add('spectral_entropy_64', 'frequency', ['close'], 65, { window: 64 }, 'entropie spectrale normalisée de la FFT (fenêtre Hann)',
    (bars, context) => spectralEntropy(context.series.returns(), 64), 5);

  return definitions;
}

/** Registre des définitions de variables (immuable après scellement). */
export class FeatureRegistry {
  constructor({ name = 'standard', version = '1.0.0' } = {}) {
    this.name = name;
    this.version = version;
    this.definitions = new Map();
    this.sealed = false;
  }

  register(definition) {
    if (this.sealed) throw new Error('Le registre est scellé : impossible d’ajouter une variable.');
    const required = ['name', 'family', 'inputs', 'lookback', 'params', 'formula', 'compute'];
    for (const key of required) if (!(key in definition)) throw new TypeError(`Définition incomplète : ${key}`);
    if (!Number.isInteger(definition.lookback) || definition.lookback < 1) throw new RangeError('lookback invalide.');
    const id = stableId('feat', {
      name: definition.name,
      family: definition.family,
      version: definition.version || '1.0.0',
      inputs: definition.inputs,
      lookback: definition.lookback,
      params: definition.params,
      formula: definition.formula,
    });
    if (this.definitions.has(id)) throw new Error(`Variable déjà enregistrée : ${id}`);
    const stored = { ...definition, version: definition.version || '1.0.0', id, complexity: definition.complexity || 1 };
    this.definitions.set(id, stored);
    return stored;
  }

  seal() {
    this.sealed = true;
    return this;
  }

  get(id) {
    const definition = this.definitions.get(id);
    if (!definition) throw new RangeError(`Variable inconnue : ${id}`);
    return definition;
  }

  list({ family = null } = {}) {
    return [...this.definitions.values()].filter((definition) => !family || definition.family === family);
  }

  findByName(name) {
    return this.list().filter((definition) => definition.name === name);
  }

  manifest() {
    return this.list().map((definition) => ({
      id: definition.id,
      name: definition.name,
      family: definition.family,
      version: definition.version,
      inputs: definition.inputs,
      lookback: definition.lookback,
      params: definition.params,
      formula: definition.formula,
      complexity: definition.complexity,
    }));
  }
}

/** Construit le registre standard (≈100 variables). */
export function createStandardFeatureRegistry(options = {}) {
  const registry = new FeatureRegistry({ name: 'meridien-standard', version: '1.0.0' });
  for (const definition of baseFeatureDefinitions(options)) registry.register(definition);
  return registry.seal();
}

/** Cache LRU simple des séries calculées (clé dataset + variable + symbole). */
export class FeatureCache {
  constructor({ maxEntries = 5000 } = {}) {
    this.maxEntries = maxEntries;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  key(datasetHash, featureId, symbol) {
    return `${datasetHash}|${featureId}|${symbol}`;
  }

  get(key) {
    if (!this.map.has(key)) { this.misses += 1; return undefined; }
    this.hits += 1;
    const value = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key, value) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
      this.evictions += 1;
    }
  }

  stats() {
    const requests = this.hits + this.misses;
    return { entries: this.map.size, hits: this.hits, misses: this.misses, evictions: this.evictions, hit_rate: requests ? this.hits / requests : null };
  }
}

/** Calcule les variables sélectionnées pour un symbole. */
export function computeSymbolFeatures(bars, registry, featureIds, { cache = null, datasetHash = null, symbol = null } = {}) {
  const ids = featureIds || registry.list().map((definition) => definition.id);
  const output = {};
  const missing = [];
  const context = createSeriesContext(bars);
  for (const id of ids) {
    const key = cache && datasetHash && symbol ? cache.key(datasetHash, id, symbol) : null;
    const cached = key ? cache.get(key) : undefined;
    if (cached) output[id] = cached;
    else missing.push(id);
  }
  for (const id of missing) {
    const definition = registry.get(id);
    const values = definition.compute(bars, { registry, featureId: id, series: context });
    if (!Array.isArray(values) || values.length !== bars.length) throw new Error(`Variable ${definition.name} : sortie non alignée.`);
    output[id] = values;
    if (cache && datasetHash && symbol) cache.set(cache.key(datasetHash, id, symbol), values);
  }
  return { featureIds: ids, series: output };
}

/**
 * Construit une matrice de variables alignée sur les barres.
 *
 * Les lignes sont triées par date puis symbole pour les splits de panel.
 * Chaque ligne conserve `barIndex` (position dans son symbole) et les labels
 * forward `h${horizon}` avec leur date de fin pour le purge.
 */
export function buildFeatureDataset(bars, {
  registry = createStandardFeatureRegistry(),
  featureIds = null,
  horizons = [1],
  crossSectional = [],
  interactions = [],
  datasetHash = null,
  cache = null,
  // Aligné par défaut sur runBacktest (signal à t, exécution à t+1).
  executionLag = 1,
} = {}) {
  if (!Number.isInteger(executionLag) || executionLag < 0) throw new RangeError('executionLag doit être un entier >= 0.');
  const bySymbol = groupBarsBySymbol(bars);
  const baseIds = featureIds || registry.list().map((definition) => definition.id);
  for (const id of baseIds) registry.get(id); // validation précoce
  const derived = [];
  for (const specification of crossSectional) {
    const source = specification.source;
    const transform = specification.transform || 'rank';
    if (!baseIds.includes(source)) throw new RangeError(`Variable cross-sectionnelle inconnue : ${source}`);
    if (!['rank', 'zscore'].includes(transform)) throw new RangeError(`Transformation cross-sectionnelle inconnue : ${transform}`);
    const id = stableId('feat', { kind: 'cross_sectional', source, transform, version: '1.0.0' });
    derived.push({ id, source, transform, name: `xs_${transform}_${registry.get(source).name}`, family: 'cross_section', formula: `${transform} par date de ${registry.get(source).name}` });
  }
  for (const specification of interactions) {
    const [left, right] = specification.sources || [];
    if (!baseIds.includes(left) || !baseIds.includes(right)) throw new RangeError('Interaction : variable source inconnue.');
    const id = stableId('feat', { kind: 'interaction', left, right, operation: specification.operation || 'multiply', version: '1.0.0' });
    derived.push({ id, sources: [left, right], operation: specification.operation || 'multiply', name: `interaction_${registry.get(left).name}_${specification.operation || 'multiply'}_${registry.get(right).name}`, family: 'interaction', formula: `${registry.get(left).name} ${specification.operation || 'multiply'} ${registry.get(right).name}` });
  }

  const allIds = [...baseIds, ...derived.map((item) => item.id)];
  const rows = [];
  const labelsBySymbol = new Map();
  for (const [symbol, symbolBars] of bySymbol) {
    const computed = computeSymbolFeatures(symbolBars, registry, baseIds, { cache, datasetHash, symbol });
    const labelMap = forwardLabels(symbolBars, horizons, { executionLag });
    labelsBySymbol.set(symbol, labelMap);
    for (let index = 0; index < symbolBars.length; index += 1) {
      const bar = symbolBars[index];
      const features = {};
      for (const id of baseIds) {
        const value = computed.series[id][index];
        if (Number.isFinite(value)) features[id] = value;
      }
      rows.push({
        symbol,
        date: bar.date,
        bar_index: index,
        features,
        labels: labelMap.get(index),
      });
    }
  }

  // Transformations cross-sectionnelles : uniquement les symboles présents à
  // la même date, jamais de statistique calculée sur une autre date.
  const rowsByDate = new Map();
  for (const row of rows) {
    if (!rowsByDate.has(row.date)) rowsByDate.set(row.date, []);
    rowsByDate.get(row.date).push(row);
  }
  for (const dateRows of rowsByDate.values()) {
    for (const specification of derived.filter((item) => item.transform)) {
      const present = dateRows.filter((row) => Number.isFinite(row.features[specification.source]));
      if (specification.transform === 'rank') {
        if (present.length < 2) continue;
        const ranks = averageRanks(present.map((row) => row.features[specification.source]));
        present.forEach((row, index) => { row.features[specification.id] = present.length > 1 ? (ranks[index] - 1) / (present.length - 1) : 0.5; });
      } else {
        if (present.length < 3) continue;
        const values = present.map((row) => row.features[specification.source]);
        const avg = mean(values);
        const sd = standardDeviation(values, { ddof: 0 });
        if (!(sd > EPSILON)) continue;
        present.forEach((row) => { row.features[specification.id] = clamp((row.features[specification.source] - avg) / sd, -8, 8); });
      }
    }
  }
  for (const row of rows) {
    for (const specification of derived.filter((item) => item.sources)) {
      const [left, right] = specification.sources;
      const a = row.features[left];
      const b = row.features[right];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (specification.operation === 'multiply') row.features[specification.id] = a * b;
      else if (specification.operation === 'add') row.features[specification.id] = a + b;
      else if (specification.operation === 'subtract') row.features[specification.id] = a - b;
      else throw new RangeError(`Opération d'interaction inconnue : ${specification.operation}`);
    }
  }

  const marketReturns = marketReturnByDate(labelsBySymbol, Math.min(...horizons));
  for (const row of rows) {
    for (const horizon of horizons) {
      const label = row.labels?.[`h${horizon}`];
      if (label && horizon === Math.min(...horizons)) {
        const benchmark = marketReturns.get(row.date);
        if (Number.isFinite(benchmark)) label.excess_return = label.value - benchmark;
      }
    }
  }

  rows.sort((left, right) => left.date.localeCompare(right.date) || left.symbol.localeCompare(right.symbol));
  const dates = [...new Set(rows.map((row) => row.date))].sort();
  const dateIndex = new Map(dates.map((date, index) => [date, index]));
  for (const row of rows) row.date_index = dateIndex.get(row.date);
  return {
    rows,
    featureIds: allIds,
    baseFeatureIds: baseIds,
    derivedFeatures: derived,
    dates,
    symbols: [...bySymbol.keys()].sort(),
    horizons,
    executionLag,
    registry,
    manifest: registry.manifest().filter((definition) => baseIds.includes(definition.id)),
  };
}

/** Vraisemblance d'une variable : couverture, variance, coût. */
export function profileFeature(dataset, featureId, indices = null) {
  const selected = indices || dataset.rows.map((_, index) => index);
  const values = selected.map((index) => dataset.rows[index].features[featureId]).filter(Number.isFinite);
  const coverage = selected.length ? values.length / selected.length : 0;
  const avg = mean(values);
  const variance = values.length > 1 ? mean(values.map((value) => (value - avg) ** 2)) : 0;
  return {
    feature_id: featureId,
    n: selected.length,
    finite: values.length,
    coverage: Number(coverage.toFixed(6)),
    mean: avg,
    std: variance > 0 ? Math.sqrt(variance) : 0,
    constant: variance <= EPSILON,
  };
}
