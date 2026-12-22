/**
 * Agents de recherche à privilèges limités.
 *
 * Un agent peut proposer des configurations et résumer des expériences. Il ne
 * peut ni modifier les règles de validation, ni certifier une découverte, ni
 * déverrouiller le holdout. Les propositions restent des hypothèses : elles
 * passent par le même registre et le même protocole que les autres candidats.
 *
 * @module engine/discovery/agents
 */

import { seededRandom } from './canonical.js';
import { createDiscoverySearchSpace, candidateFromPoint } from './engine.js';

export const AGENT_PERMISSIONS = Object.freeze({
  propose: true,
  analyze: true,
  modify_validation: false,
  certify_discovery: false,
  access_holdout: false,
  execute_orders: false,
});

export class ResearchAgent {
  constructor({
    id = 'research-agent',
    registry,
    searchConfig = {},
    seed = 1,
    store = null,
    role = 'explorer',
  } = {}) {
    if (!registry) throw new TypeError('ResearchAgent requires a feature registry.');
    this.id = id;
    this.registry = registry;
    this.searchConfig = searchConfig;
    this.seed = seed;
    this.store = store;
    this.role = role;
    this.permissions = AGENT_PERMISSIONS;
    this.proposals = [];
  }

  /** Propose des candidats sans les évaluer. */
  propose({ count = 5, space = null, observations = [] } = {}) {
    const searchSpace = space || createDiscoverySearchSpace({ modelTypes: this.searchConfig.modelTypes });
    const random = seededRandom(`${this.id}|${this.seed}|${this.proposals.length}`);
    const proposals = [];
    const elites = observations
      .filter((item) => item?.candidate && Number.isFinite(item.score))
      .sort((left, right) => right.score - left.score)
      .slice(0, Math.max(1, Math.floor(observations.length / 4)));
    for (let index = 0; index < count; index += 1) {
      let point;
      if (elites.length && index % 2 === 1) {
        const parent = elites[Math.floor(random() * elites.length)].candidate;
        const parentPoint = this.pointFromCandidate(parent, searchSpace);
        point = searchSpace.mutate(parentPoint, random, { rate: 0.4, scale: 0.25 });
      } else {
        point = searchSpace.sample(random);
      }
      const candidate = candidateFromPoint(point, this.registry, { seed: this.seed, searchConfig: this.searchConfig });
      candidate.proposed_by = this.id;
      candidate.proposal_index = this.proposals.length;
      this.proposals.push(candidate);
      proposals.push(candidate);
    }
    if (this.store) {
      this.store.addNote({
        author: this.id,
        body: `${proposals.length} research proposal(s); no certification, no holdout access.`,
      });
    }
    return proposals;
  }

  pointFromCandidate(candidate, space) {
    // Reconstruction partielle : les dimensions absentes sont ré-échantillonnées.
    const random = seededRandom(`${this.id}|${candidate.seed}|${this.proposals.length}`);
    const point = space.sample(random);
    point.model_type = candidate.model?.type || point.model_type;
    point.horizon = candidate.target?.horizon || point.horizon;
    point.max_features = candidate.featureSelection?.maxFeatures || point.max_features;
    if (candidate.featurePool?.family) point.feature_family = candidate.featurePool.family;
    if (candidate.featurePool?.fraction) point.feature_fraction = candidate.featurePool.fraction;
    if (candidate.featurePool?.seed) point.feature_seed = candidate.featurePool.seed;
    if (candidate.portfolio?.mode) point.portfolio_mode = candidate.portfolio.mode;
    if (candidate.portfolio?.topK) point.top_k = candidate.portfolio.topK;
    if (candidate.portfolio?.topFraction) point.top_fraction = candidate.portfolio.topFraction;
    if (candidate.portfolio?.rebalanceEvery) point.rebalance_every = candidate.portfolio.rebalanceEvery;
    return space.normalize(point);
  }

  /** Analyse descriptive d'une expérience, sans changer son statut. */
  analyze(experiment) {
    if (!experiment) return { status: 'missing', observations: [], recommendation: 'No experiment to analyze.' };
    const metrics = experiment.metrics?.metrics || experiment.metrics || {};
    const objectives = experiment.objectives || {};
    const observations = [];
    if (Number.isFinite(metrics.rank_ic)) observations.push(`Out-of-sample rank IC: ${metrics.rank_ic.toFixed(4)}.`);
    if (Number.isFinite(metrics.p_value)) observations.push(`p-value HAC : ${metrics.p_value.toExponential(2)}.`);
    if (Number.isFinite(objectives.turnover)) observations.push(`Simulated turnover: ${objectives.turnover.toFixed(2)}.`);
    if (Number.isFinite(metrics.fold_sign_consistency)) observations.push(`Fold sign consistency: ${(metrics.fold_sign_consistency * 100).toFixed(0)}%.`);
    const recommendation = experiment.status === 'validated'
      ? 'Candidate validated by the independent protocol; only the engine can decide on the holdout.'
      : experiment.status === 'failed'
        ? 'Failure kept in the history; do not present it as a result.'
        : 'Uncertified hypothesis: continue the analysis or propose a variant, without touching the holdout.';
    return {
      status: experiment.status,
      observations,
      recommendation,
      permissions: this.permissions,
      agent_can_certify: false,
    };
  }

  certify() {
    throw new Error('Privilege denied: a research agent cannot certify its own discovery.');
  }

  modifyValidation() {
    throw new Error('Privilege denied: an agent cannot modify the validation rules.');
  }

  accessHoldout() {
    throw new Error('Privilege denied: an agent cannot access the final holdout.');
  }
}
