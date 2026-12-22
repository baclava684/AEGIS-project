#!/usr/bin/env node
/**
 * Génère docs/oss/CATALOGUE.md à partir du registre (docs/oss/registry.json, balayage git) et des décisions
 * manuelles (docs/oss/decisions.json, dépôts dont le code a été lu). Outil de développement, sans réseau.
 * Usage : node scripts/oss-catalogue-doc.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/oss/registry.json'), 'utf8'));
const { decisions, scale } = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/oss/decisions.json'), 'utf8'));

const DOMAINS = {
  A: 'Données financières et intelligence de marché', B: 'Recherche quantitative', C: 'NLP financier, IA, recherche documentaire',
  D: 'Frontend, design system, graphiques (initial)', E: 'Backend, bases, ingénierie des données', F: 'Sécurité, authentification',
  G: 'Tests, performance, observabilité', H: 'Obsidian', I: 'Index de découverte', J: 'Frameworks frontend et build',
  K: 'Composants et design systems', L: 'Graphiques financiers', M: 'Animation et 3D', N: 'Multi-PC, temps réel, synchronisation',
  O: 'Backend et API', P: 'Bases, recherche, cache, stockage', Q: 'Sécurité, identité, chaîne d’approvisionnement',
  R: 'Tâches et workflows', S: 'DevOps et infrastructure', T: 'Observabilité', U: 'Tests et accessibilité',
  V: 'Desktop et mobile', W: 'Documentation et connaissance', X: 'Extraction documentaire', Y: 'Calcul scientifique',
  Z: 'Feature flags et releases', AA: 'Internationalisation et formats', AB: 'Index de découverte (suite)',
};
const FAMILY = { permissive: 'permissive', weak_copyleft: 'copyleft faible', strong_copyleft: 'copyleft fort', network_copyleft: 'copyleft réseau (AGPL)', source_available: 'source disponible / restrictions', unknown: 'non reconnue' };
const REUSE = { A: 'paquet / outil amont', B: 'module compatible', C: 'adaptation de code', D: 'réimplémentation du patron', E: 'référence seulement', F: 'rejeté' };

function category(r) {
  const d = decisions[r.slug];
  if (d) return { cat: d.category, why: d.outcome, inspected: true };
  if (r.status === 'unreachable') return { cat: 'E', why: 'Dépôt introuvable ou privé à l’URL fournie (git : authentification demandée).' };
  if (r.kind === 'organisation') return { cat: 'D', why: 'Organisation : chaque sous-dépôt est à évaluer séparément.' };
  const fam = r.licence_detected?.family;
  if (['network_copyleft', 'strong_copyleft', 'source_available'].includes(fam)) return { cat: 'E', why: `Code non réutilisable dans AEGIS (licence ${FAMILY[fam]}) ; usage éventuel comme outil séparé, non distribué.` };
  return { cat: 'D', why: 'Métadonnées et licence vérifiées ; code non inspecté (pile incompatible ou pas de besoin immédiat).' };
}

const rows = registry.repositories.map((r) => ({ r, ...category(r) }));
const count = (pred) => rows.filter(pred).length;
const total = (s) => (s ? Object.values(s).reduce((a, b) => a + b, 0) : null);
const out = [];
out.push('# Catalogue de dépôts open source — AEGIS', '');
out.push(`Généré par \`scripts/oss-catalogue-doc.js\` le ${new Date().toISOString().slice(0, 10)} à partir de \`docs/oss/registry.json\` (balayage git du ${registry.generated_at.slice(0, 10)} : ${registry.method}) et de \`docs/oss/decisions.json\`.`, '');
out.push(`- Entrées : ${rows.length} (dont ${count((x) => x.r.kind === 'organisation')} organisations) ; atteignables : ${count((x) => x.r.status === 'reachable')} ; introuvables : ${count((x) => x.r.status === 'unreachable')}.`);
const bases = Object.values(decisions).reduce((m, d) => m.set(d.basis, (m.get(d.basis) || 0) + 1), new Map());
out.push(`- Décisions manuelles : ${count((x) => x.inspected)} (${[...bases].map(([b, n]) => `${b} : ${n}`).join(' ; ')}). Les autres entrées sont classées par règle (licence, accessibilité) et **n’ont pas été inspectées** au-delà des métadonnées.`);
out.push(`- Catégories : A ${count((x) => x.cat === 'A')} · B ${count((x) => x.cat === 'B')} · C ${count((x) => x.cat === 'C')} · D ${count((x) => x.cat === 'D')} · E ${count((x) => x.cat === 'E')}.`);
out.push('- Les entrées en double du cahier (ex. ECharts n° 39 et 114, Semgrep n° 67 et 192) ne sont balayées qu’une fois.', '');
out.push('Catégories : **A** intégration exceptionnelle · **B** composant spécialisé solide · **C** référence d’architecture · **D** à étudier (métadonnées seulement) · **E** rejeté. La classification de licence est automatique et prudente (`scripts/oss-licence.js`) : toute licence non permissive ou multiple demande une relecture humaine.', '');

out.push('## Décisions manuelles (notées sur 100 quand le code a été lu ou l’outil exécuté)', '', `Barème : ${scale}`, '');
out.push('| Dépôt | Base de la décision | Cat. | Réutilisation | Score | Détail (tech/compat/maint/sécu/licence/perf/docs/coût) | Chemins, symboles, artefacts | Résultat |', '| --- | --- | --- | --- | ---: | --- | --- | --- |');
for (const [slug, d] of Object.entries(decisions)) {
  const s = d.score;
  out.push(`| \`${slug}\` | ${d.basis} | ${d.category} | ${REUSE[d.reuse]} | ${s ? total(s) : '—'} | ${s ? Object.values(s).join('/') : 'non noté'} | ${d.paths.map((p) => p.replace(/\|/g, '\\|')).join('<br>') || '—'} | ${d.outcome.replace(/\|/g, '\\|')} |`);
}
out.push('');
for (const [dom, label] of Object.entries(DOMAINS)) {
  const list = rows.filter((x) => x.r.domain === dom);
  if (!list.length) continue;
  out.push(`## ${dom}. ${label}`, '', '| N° | Dépôt | Licence détectée | Dernier commit | Dernière version | Cat. | Motif |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const { r, cat, why } of list) {
    const lic = r.licence_detected ? `${r.licence_detected.spdx} (${FAMILY[r.licence_detected.family]})` : r.kind === 'organisation' ? '—' : 'non lue';
    out.push(`| ${r.id} | [${r.slug}](${r.url}) | ${lic.replace(/\|/g, '\\|')} | ${r.last_commit_date ? r.last_commit_date.slice(0, 10) : '—'} | ${r.latest_version_tag ?? '—'} | ${cat} | ${why.replace(/\|/g, '\\|')} |`);
  }
  out.push('');
}
fs.writeFileSync(path.join(ROOT, 'docs/oss/CATALOGUE.md'), `${out.join('\n')}\n`);
console.log(`docs/oss/CATALOGUE.md : ${rows.length} entrées, ${Object.keys(decisions).length} décisions manuelles`);
