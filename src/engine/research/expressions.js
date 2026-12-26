import crypto from 'node:crypto';

export const EXPRESSION_GRAMMAR_VERSION = 'aegis-expression-grammar-1.0.0';
const UNARY_OPS = new Set(['neg', 'abs', 'signed_log', 'tanh', 'rolling_zscore', 'lag', 'delta']);
const BINARY_OPS = new Set(['add', 'sub', 'mul', 'safe_div', 'min', 'max']);

function hash(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function normalizeExpression(expression, { maxDepth = 5, maxNodes = 64, maxWindow = 2520 } = {}) {
  let nodes = 0;
  const visit = (node, depth) => {
    nodes += 1;
    if (nodes > maxNodes) throw new RangeError(`Expression exceeds maxNodes=${maxNodes}.`);
    if (depth > maxDepth) throw new RangeError(`Expression exceeds maxDepth=${maxDepth}.`);
    if (!node || typeof node !== 'object' || Array.isArray(node)) throw new TypeError('Invalid expression node.');
    if (node.type === 'feature') {
      if (typeof node.name !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(node.name)) throw new TypeError('Invalid feature name.');
      return { type: 'feature', name: node.name };
    }
    if (!UNARY_OPS.has(node.op) && !BINARY_OPS.has(node.op)) throw new TypeError(`Forbidden operator: ${String(node.op)}.`);
    if (BINARY_OPS.has(node.op)) {
      const left = visit(node.left, depth + 1);
      const right = visit(node.right, depth + 1);
      if (['add', 'mul', 'min', 'max'].includes(node.op)) {
        const [first, second] = [left, right].sort((a, b) => canonicalExpression(a).localeCompare(canonicalExpression(b)));
        return { op: node.op, left: first, right: second };
      }
      return { op: node.op, left, right };
    }
    const arg = visit(node.arg, depth + 1);
    if (['rolling_zscore', 'lag', 'delta'].includes(node.op)) {
      const window = Number(node.window);
      if (!Number.isInteger(window) || window < 1 || window > maxWindow || (node.op === 'rolling_zscore' && window < 2)) {
        throw new RangeError(`Invalid window for ${node.op}.`);
      }
      return { op: node.op, arg, window };
    }
    return { op: node.op, arg };
  };
  return visit(expression, 0);
}

export function canonicalExpression(expression) {
  if (expression?.type === 'feature') return `f(${JSON.stringify(expression.name)})`;
  if (!expression || typeof expression !== 'object') throw new TypeError('Invalid expression.');
  if (BINARY_OPS.has(expression.op)) return `${expression.op}(${canonicalExpression(expression.left)},${canonicalExpression(expression.right)})`;
  if (['rolling_zscore', 'lag', 'delta'].includes(expression.op)) return `${expression.op}[${expression.window}](${canonicalExpression(expression.arg)})`;
  if (UNARY_OPS.has(expression.op)) return `${expression.op}(${canonicalExpression(expression.arg)})`;
  throw new TypeError(`Forbidden operator: ${String(expression.op)}.`);
}

export function expressionId(expression) {
  const normalized = normalizeExpression(expression);
  return `expr_${hash(canonicalExpression(normalized)).slice(0, 24)}`;
}

function nodeDepth(node) {
  if (node?.type === 'feature') return 0;
  if (BINARY_OPS.has(node?.op)) return 1 + Math.max(nodeDepth(node.left), nodeDepth(node.right));
  return 1 + nodeDepth(node?.arg);
}

export function expressionComplexity(expression) {
  const normalized = normalizeExpression(expression);
  const count = (node) => node.type === 'feature'
    ? 1
    : BINARY_OPS.has(node.op) ? 1 + count(node.left) + count(node.right) : 1 + count(node.arg);
  return { nodes: count(normalized), depth: nodeDepth(normalized) };
}

const OP_FORMULAS = Object.freeze({
  neg: '−x',
  abs: '|x|',
  signed_log: 'sign(x) × ln(1 + |x|)',
  tanh: 'tanh(x)',
  add: 'x + y',
  sub: 'x − y',
  mul: 'x × y',
  safe_div: 'x / y if |y| > 10⁻¹², otherwise missing',
  min: 'min(x, y)',
  max: 'max(x, y)',
});

/** Days that an expression needs. Windows add up when one is inside the other; between the two sides of an operation, only the longer one counts. */
function lookbackOf(node, definitions) {
  if (node.type === 'feature') return Number(definitions[node.name]?.lookback_observations) || 0;
  if (BINARY_OPS.has(node.op)) return Math.max(lookbackOf(node.left, definitions), lookbackOf(node.right, definitions));
  const own = node.op === 'rolling_zscore' ? node.window - 1 : node.op === 'lag' || node.op === 'delta' ? node.window : 0;
  return lookbackOf(node.arg, definitions) + own;
}

export function describeExpression(expression, baseDefinitions = {}) {
  const normalized = normalizeExpression(expression);
  const inputs = new Set();
  const formulas = [];
  let allPointInTimeSafe = true;
  const sources = new Set();
  const walk = (node) => {
    if (node.type === 'feature') {
      inputs.add(node.name);
      const definition = baseDefinitions[node.name];
      if (definition) {
        if (definition.point_in_time_safe !== true) allPointInTimeSafe = false;
        for (const source of definition.source_data || []) sources.add(source);
      }
      return node.name;
    }
    if (BINARY_OPS.has(node.op)) {
      const left = walk(node.left);
      const right = walk(node.right);
      formulas.push(`${OP_FORMULAS[node.op]} [${node.op}]`);
      return `(${left} ${node.op} ${right})`;
    }
    const arg = walk(node.arg);
    const formula = node.op === 'rolling_zscore'
      ? `(x_t − mean(x, ${node.window})) / sd(x, ${node.window})`
      : node.op === 'lag' ? `x_(t-${node.window})`
        : node.op === 'delta' ? `x_t − x_(t-${node.window})`
          : OP_FORMULAS[node.op];
    formulas.push(`${formula} [${node.op}]`);
    return `${node.op}[${node.window ?? ''}](${arg})`;
  };
  const expressionText = walk(normalized);
  const complexity = expressionComplexity(normalized);
  return {
    feature_id: expressionId(normalized),
    mathematical_definition: expressionText,
    transformation_operators: formulas,
    input_features: [...inputs].sort(),
    source_data: [...sources].sort(),
    timestamp_requirements: 'Causal expression evaluated at close t on the features available at t; no operator reads a future observation.',
    availability: 'daily_bar_close_expression',
    lookback_observations: lookbackOf(normalized, baseDefinitions),
    point_in_time_safe: allPointInTimeSafe,
    complexity,
    grammar_version: EXPRESSION_GRAMMAR_VERSION,
  };
}

function isFiniteArrayLike(values) {
  return values && typeof values.length === 'number' && Number.isInteger(values.length);
}

function rollingZScore(values, window) {
  const result = new Float64Array(values.length).fill(NaN);
  let sum = 0;
  let sumSq = 0;
  let finiteCount = 0;
  const queue = new Array(window).fill(NaN);
  for (let i = 0; i < values.length; i += 1) {
    const value = Number(values[i]);
    const slot = i % window;
    const old = queue[slot];
    if (Number.isFinite(old)) {
      sum -= old;
      sumSq -= old * old;
      finiteCount -= 1;
    }
    queue[slot] = Number.isFinite(value) ? value : NaN;
    if (Number.isFinite(value)) {
      sum += value;
      sumSq += value * value;
      finiteCount += 1;
    }
    if (i + 1 < window || finiteCount !== window) continue;
    const mean = sum / window;
    const variance = Math.max(0, (sumSq - sum * mean) / (window - 1));
    const sd = Math.sqrt(variance);
    if (sd > 1e-12) result[i] = (value - mean) / sd;
  }
  return result;
}

/** Évalue un AST fermé ; aucun eval(), code utilisateur ou accès réseau. */
export function evaluateExpression(expression, featureValues, { maxWindow = 2520 } = {}) {
  const normalized = normalizeExpression(expression, { maxWindow });
  const memo = new Map();
  const evaluate = (node) => {
    const key = canonicalExpression(node);
    if (memo.has(key)) return memo.get(key);
    let out;
    if (node.type === 'feature') {
      out = featureValues?.[node.name];
      if (!isFiniteArrayLike(out)) throw new RangeError(`Feature not found or not a vector: ${node.name}.`);
      memo.set(key, out);
      return out;
    }
    if (BINARY_OPS.has(node.op)) {
      const left = evaluate(node.left);
      const right = evaluate(node.right);
      if (left.length !== right.length) throw new RangeError('The expression features must be aligned.');
      out = new Float64Array(left.length).fill(NaN);
      for (let i = 0; i < left.length; i += 1) {
        const a = Number(left[i]);
        const b = Number(right[i]);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        let value;
        switch (node.op) {
          case 'add': value = a + b; break;
          case 'sub': value = a - b; break;
          case 'mul': value = a * b; break;
          case 'safe_div': if (Math.abs(b) > 1e-12) value = a / b; break;
          case 'min': value = Math.min(a, b); break;
          case 'max': value = Math.max(a, b); break;
          default: throw new TypeError(`Forbidden operator: ${node.op}.`);
        }
        if (Number.isFinite(value)) out[i] = value;
      }
    } else {
      const input = evaluate(node.arg);
      if (node.op === 'lag' || node.op === 'delta') {
        out = new Float64Array(input.length).fill(NaN);
        for (let i = node.window; i < input.length; i += 1) {
          const current = Number(input[i]);
          const prior = Number(input[i - node.window]);
          if (Number.isFinite(prior)) out[i] = node.op === 'lag' ? prior : Number.isFinite(current) ? current - prior : NaN;
        }
      } else if (node.op === 'rolling_zscore') {
        out = rollingZScore(input, node.window);
      } else {
        out = new Float64Array(input.length).fill(NaN);
        for (let i = 0; i < input.length; i += 1) {
          const value = Number(input[i]);
          if (!Number.isFinite(value)) continue;
          let result;
          if (node.op === 'neg') result = -value;
          else if (node.op === 'abs') result = Math.abs(value);
          else if (node.op === 'signed_log') result = Math.sign(value) * Math.log1p(Math.abs(value));
          else if (node.op === 'tanh') result = Math.tanh(value);
          else throw new TypeError(`Forbidden operator: ${node.op}.`);
          if (Number.isFinite(result)) out[i] = result;
        }
      }
    }
    memo.set(key, out);
    return out;
  };
  return evaluate(normalized);
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function candidateRecord(expression, family = 'symbolic') {
  const normalized = normalizeExpression(expression);
  const canonical = canonicalExpression(normalized);
  return {
    id: `expr_${hash(canonical).slice(0, 24)}`,
    expression: normalized,
    canonical,
    family,
    complexity: expressionComplexity(normalized),
  };
}

/**
 * Parcourt un espace d'expressions symboliques de façon déterministe et bornée.
 * Les combinaisons sont échantillonnées sans matérialiser le produit cartésien.
 */
export function* generateExpressionCandidates(featureNames, {
  limit = 1000,
  seed = 20261203,
  unaryOperators = ['neg', 'abs', 'signed_log', 'tanh', 'rolling_zscore'],
  binaryOperators = ['add', 'sub', 'mul', 'safe_div'],
  windows = [5, 20, 63],
  maxDepth = 3,
} = {}) {
  if (!Array.isArray(featureNames) || featureNames.length === 0) return;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1_000_000) throw new RangeError('limit must be between 1 and 1,000,000.');
  if (!Number.isInteger(seed)) throw new TypeError('seed must be an integer.');
  const names = [...new Set(featureNames)].filter((name) => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name)).sort();
  if (!names.length) return;
  const seen = new Set();
  const pool = [];
  const rng = mulberry32(seed);
  const emit = function* (expression, family) {
    let candidate;
    try { candidate = candidateRecord(expression, family); } catch { return; }
    if (seen.has(candidate.canonical) || candidate.complexity.depth > maxDepth) return;
    seen.add(candidate.canonical);
    pool.push(candidate.expression);
    yield candidate;
  };

  for (const name of names) {
    if (seen.size >= limit) return;
    yield* emit({ type: 'feature', name }, 'primitive');
  }
  if (seen.size >= limit) return;

  // Réserver la majorité du budget aux interactions : une longue liste de unary
  // transformations ne doit pas masquer le but de découverte compositionnelle.
  const unaryCandidates = [];
  for (const name of names) {
    for (const op of unaryOperators) {
      const windowsForOp = op === 'rolling_zscore' ? windows : [null];
      for (const window of windowsForOp) {
        const expression = op === 'rolling_zscore' ? { op, arg: { type: 'feature', name }, window } : { op, arg: { type: 'feature', name } };
        try { unaryCandidates.push(candidateRecord(expression, 'unary')); } catch { /* opérateur/fenêtre invalide */ }
      }
    }
  }
  for (let i = unaryCandidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [unaryCandidates[i], unaryCandidates[j]] = [unaryCandidates[j], unaryCandidates[i]];
  }
  const unaryBudget = Math.min(unaryCandidates.length, Math.floor((limit - seen.size) * 0.35));
  for (const candidate of unaryCandidates.slice(0, unaryBudget)) {
    if (seen.size >= limit) return;
    yield* emit(candidate.expression, 'unary');
  }

  if (names.length < 2 || seen.size >= limit || binaryOperators.length === 0) return;
  const maxAttempts = Math.max(limit * 40, 500);
  let attempts = 0;
  while (seen.size < limit && attempts < maxAttempts) {
    attempts += 1;
    const left = pool[Math.floor(rng() * pool.length)];
    const right = pool[Math.floor(rng() * pool.length)];
    const op = binaryOperators[Math.floor(rng() * binaryOperators.length)];
    const leftKey = canonicalExpression(left);
    const rightKey = canonicalExpression(right);
    if (leftKey === rightKey) continue;
    const expression = { op, left, right };
    let candidate;
    try { candidate = candidateRecord(expression, 'interaction'); } catch { continue; }
    if (candidate.complexity.depth > maxDepth || seen.has(candidate.canonical)) continue;
    seen.add(candidate.canonical);
    pool.push(candidate.expression);
    yield candidate;
  }
}

/** Comptage de l'espace grammar (syntaxe ordonnée) ; renvoyé en chaîne pour éviter l'overflow Number. */
export function estimateExpressionSpaceSize(featureCount, {
  maxDepth = 3,
  unaryOperatorCount = 5,
  binaryOperatorCount = 4,
  includeLeaves = true,
} = {}) {
  if (!Number.isInteger(featureCount) || featureCount < 1 || !Number.isInteger(maxDepth) || maxDepth < 0 ||
      !Number.isInteger(unaryOperatorCount) || unaryOperatorCount < 0 || !Number.isInteger(binaryOperatorCount) || binaryOperatorCount < 0) {
    throw new RangeError('Invalid expression dimension parameters.');
  }
  const counts = [includeLeaves ? BigInt(featureCount) : 0n];
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const previous = counts.slice(0, depth).reduce((sum, value) => sum + value, 0n);
    const unary = BigInt(unaryOperatorCount) * previous;
    const binary = BigInt(binaryOperatorCount) * previous * previous;
    counts.push(unary + binary);
  }
  return counts.reduce((sum, value) => sum + value, 0n).toString();
}
