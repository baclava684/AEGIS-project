import { computeCalibrationScorecard } from './learning.js';
import { listStrategies } from './strategies.js';
import { httpError } from '../errors.js';
import { addCalendarDays, marketDate, hasVerifiedClose, isDemoSource } from './marketQuotes.js';
import { countDemoRows, countUnverifiedLegacyRows } from '../db/demoData.js';

export const BANNED_PLATITUDES = [
  'il faudra surveiller',
  'le marché est volatil',
  'le marche est volatil',
  'diversifier son portefeuille',
  'rendement garanti',
  'sans risque',
  'imbattable',
];

const REQUIRED_SECTIONS = [
  /##\s*1\.\s*le fait marquant/i,
  /##\s*2\.\s*tableau des d[ée]cisions/i,
  /##\s*3\.\s*trois dossiers approfondis/i,
  /##\s*4\.\s*scorecard de calibration/i,
  /##\s*5\.\s*revue des strat[ée]gies/i,
  /##\s*6\.\s*agenda de la semaine/i,
  /##\s*7\.\s*registre des risques/i,
  /##\s*8\.\s*ce que je ne sais pas/i,
  /##\s*9\.\s*annexe/i,
];

export function countWords(text) {
  return String(text || '')
    .replace(/[|#*>_`]+/g, ' ')
    .replace(/--+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-zA-ZÀ-ÿ0-9]/.test(w)).length;
}

/**
 * Validateur anti-banalité (§9.7).
 * Rejette tout rapport < 1200 mots, sans les 9 sections, sans étiquettes épistémiques,
 * sans niveaux d'invalidation, ou contenant des banalités interdites.
 */
export function validateWeeklyReport(markdown) {
  const text = String(markdown || '');
  const lower = text.toLowerCase();
  const words = countWords(text);
  const errors = [];

  if (words < 1200) {
    errors.push(`Longueur insuffisante : ${words} mots (minimum contractuel : 1200 mots).`);
  }

  REQUIRED_SECTIONS.forEach((re, idx) => {
    if (!re.test(text)) {
      errors.push(`Section obligatoire manquante : section ${idx + 1}.`);
    }
  });

  const faitsCount = (text.match(/\[FAIT\]/g) || []).length;
  const estCount = (text.match(/\[ESTIMATION\]/g) || []).length;
  const hypCount = (text.match(/\[HYPOTH[ÈE]SE\]/g) || []).length;
  if (faitsCount < 3 || estCount < 3 || hypCount < 3) {
    errors.push(`Étiquettes épistémiques insuffisantes ([FAIT]=${faitsCount}, [ESTIMATION]=${estCount}, [HYPOTHÈSE]=${hypCount} ; min 3 de chaque).`);
  }

  for (const phrase of BANNED_PLATITUDES) {
    if (lower.includes(phrase)) {
      errors.push(`Formulation banale ou interdite détectée : « ${phrase} ».`);
    }
  }

  if (!/invalidation/i.test(text)) {
    errors.push('Aucun niveau d’invalidation associé aux décisions.');
  }

  const datesFound = (text.match(/\b20\d{2}-\d{2}-\d{2}\b|\b\d{2}\/\d{2}\/20\d{2}\b/g) || []).length;
  if (datesFound < 5) {
    errors.push(`Chiffres et événements insuffisamment datés (${datesFound} dates trouvées, min 5).`);
  }

  return {
    valid: errors.length === 0,
    word_count: words,
    epistemic_counts: { faits: faitsCount, estimations: estCount, hypotheses: hypCount },
    errors,
  };
}

export function getIsoWeek(date = new Date(), timezone = 'Europe/Paris') {
  const d = new Date(`${marketDate(date, timezone)}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** Génère la semaine courante à partir des seules données disponibles et datées. */
export async function generateWeeklyReport(db, vault, { weekIso = null, now = new Date(), sourcesHealth = null, timezone = 'Europe/Paris' } = {}) {
  const currentIso = getIsoWeek(now, timezone);
  if (weekIso && weekIso !== currentIso) {
    throw httpError(400, 'Seule la semaine courante peut être générée ; les données historiques ne permettent pas une reconstitution fidèle.');
  }
  const iso = currentIso;
  const nowIso = now.toISOString();
  const today = marketDate(now, timezone);
  const weekStart = addCalendarDays(today, -7);
  const nextWeek = addCalendarDays(today, 7);
  // Rapport centré sur la liste de suivi (l'univers élargi n'a pas de prévision individuelle).
  const companies = db.prepare('SELECT * FROM companies WHERE watchlist = 1 ORDER BY ticker ASC').all();
  const openFcs = db.prepare("SELECT * FROM forecasts WHERE status = 'open' AND julianday(issued_at) <= julianday(?) ORDER BY julianday(issued_at) DESC").all(nowIso);
  const recos = db.prepare("SELECT * FROM recommendations WHERE status = 'en_cours' AND julianday(created) <= julianday(?) ORDER BY julianday(created) DESC").all(nowIso);
  const strategies = listStrategies(db);
  const news = db.prepare('SELECT * FROM news WHERE date BETWEEN ? AND ? AND julianday(created) <= julianday(?) ORDER BY date DESC LIMIT 10').all(weekStart, today, nowIso);
  const macros = db.prepare('SELECT * FROM macro_signals WHERE julianday(created) <= julianday(?) ORDER BY severity DESC LIMIT 5').all(nowIso);
  const lessons = db.prepare('SELECT * FROM lessons WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 10').all(weekStart, today);
  const scorecard = await computeCalibrationScorecard(db, vault, { now, timezone });
  const downSources = Array.isArray(sourcesHealth?.sourcesDown) ? sourcesHealth.sourcesDown : [];
  const issues = [];
  if (!sourcesHealth) issues.push('État des sources non communiqué');
  if (downSources.length) issues.push(`Sources dégradées : ${downSources.join(', ')}`);
  if (sourcesHealth?.mode === 'local') issues.push('Connecteurs externes désactivés : seules les données locales sont utilisées');
  if (sourcesHealth?.sourcesUnverified?.length) issues.push(`Sources non vérifiées : ${sourcesHealth.sourcesUnverified.join(', ')}`);
  if (sourcesHealth?.sourcesDisabled?.length) issues.push(`Sources non configurées : ${sourcesHealth.sourcesDisabled.join(', ')}`);
  const demo = countDemoRows(db) > 0;
  const unverifiedLegacy = countUnverifiedLegacyRows(db) > 0;
  const reportSource = demo ? 'seed:derived-report / weekly-report-engine'
    : unverifiedLegacy ? 'unverified:legacy-derived / weekly-report-engine' : 'weekly-report-engine';
  if (demo) issues.push('Jeu de démonstration présent : les données ne représentent pas nécessairement le marché réel');
  if (unverifiedLegacy) issues.push('Provenance historique incertaine : revue humaine requise avant utilisation en production');
  if (!news.length) issues.push('Aucune actualité enregistrée sur les sept derniers jours');
  if (scorecard.n_unverified) issues.push(`${scorecard.n_unverified} résolution(s) historique(s), manuelle(s) ou de démonstration exclue(s) de la calibration faute de provenance fiable`);

  const latestQuote = db.prepare('SELECT ticker, date, close, source, close_verified_at, close_verification FROM quotes_daily WHERE ticker = ? AND date <= ? AND close > 0 ORDER BY date DESC LIMIT 1');
  const quotesByTicker = new Map();
  for (const co of companies) {
    const quote = latestQuote.get(co.ticker, today);
    quotesByTicker.set(co.ticker, quote || null);
    if (!quote) issues.push(`Cours absent : ${co.ticker}`);
    else {
      if (!hasVerifiedClose(quote, { now })) issues.push(`Cours non attesté ou de démonstration : ${co.ticker} (${quote.date})`);
      if (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${quote.date}T00:00:00Z`) > 7 * 86400000) issues.push(`Cours ancien : ${co.ticker} (${quote.date})`);
    }
  }
  if (!companies.length) issues.push('Aucune société suivie');
  if (!openFcs.length) issues.push('Aucune prévision ouverte enregistrée');

  const dossiers = companies.slice(0, 8).map((co) => {
    const fc = openFcs.find((f) => f.ticker === co.ticker) || null;
    const rec = recos.find((r) => r.ticker === co.ticker && (!fc || r.forecast_id === fc.id)) || null;
    return { co, fc, rec, quote: quotesByTicker.get(co.ticker) };
  });
  const decisionRows = dossiers.map(({ co, fc, rec, quote }) => {
    return {
      ticker: co.ticker, name: co.name, currency: co.currency,
      action: rec?.action ?? null, conviction: rec?.conviction ?? null,
      p50: fc?.p50 ?? null, expected_return_pct: fc?.expected_return_pct ?? null,
      target_date: fc?.target_date ?? null, invalidation: rec?.invalidation_level ?? null,
      quote_date: quote?.date ?? null,
      forecast_id: fc?.id ?? null, recommendation_id: rec?.id ?? null,
    };
  });
  const display = (value, unit = '') => value === null || value === undefined ? 'Donnée manquante' : `${value}${unit}`;
  const table = (value) => String(value ?? 'Donnée manquante').replace(/\|/g, '/').replace(/[\r\n]+/g, ' ');
  const latestDividend = db.prepare('SELECT * FROM dividends WHERE ticker = ? AND (announce_date IS NULL OR announce_date <= ?) AND julianday(created) <= julianday(?) ORDER BY fiscal_year DESC LIMIT 1');
  const latestEarnings = db.prepare('SELECT * FROM earnings WHERE ticker = ? AND date_publication <= ? AND julianday(created) <= julianday(?) ORDER BY date_publication DESC LIMIT 1');
  const detailed = dossiers.slice(0, 3);
  const deepTargets = detailed.map(({ co }) => co);
  const deepDives = detailed.map(({ co, fc, rec, quote }, i) => {
    const earn = latestEarnings.get(co.ticker, today, nowIso);
    const div = latestDividend.get(co.ticker, today, nowIso);
    const relevantNews = news.find((n) => { try { return JSON.parse(n.tickers_json || '[]').includes(co.ticker); } catch { return false; } });
    const quoteLabel = quote && isDemoSource(quote.source) ? 'de démonstration (fictif)' : quote && hasVerifiedClose(quote, { now }) ? 'de clôture attestée' : 'enregistré, non attesté';
    const quoteText = quote ? `Le dernier cours ${quoteLabel} est **${quote.close} ${co.currency}**, daté du ${quote.date} (source : ${quote.source}). Il ne doit pas être confondu avec une cotation en temps réel si la date est ancienne.` : 'Aucun cours exploitable n’est enregistré pour cette société à la date du rapport ; aucune valeur de substitution n’est utilisée.';
    const earnText = earn ? `La dernière publication en base est ${earn.period}, datée du ${earn.date_publication} (source : ${earn.source}) ; chiffre d’affaires ${display(earn.revenue)}, marge EBIT ${display(earn.ebit_margin_pct, ' %')}, FCF ${display(earn.fcf)} et guidance « ${earn.guidance || 'non communiquée'} ».` : 'Aucune publication de résultats datée n’est disponible en base pour cette société.';
    const forecastText = fc ? `La prévision ${fc.id}, émise le ${fc.issued_at.slice(0, 10)} pour l’échéance ${fc.target_date}, fournit P10 ${fc.p10}, P50 ${fc.p50} et P90 ${fc.p90} ${co.currency}, avec une confiance ${fc.confidence}. Il s’agit d’une estimation du modèle, pas d’un résultat observé.` : 'Aucune prévision ouverte n’est disponible : aucune cible P10, P50 ou P90 n’est inventée.';
    const recommendationText = rec ? `La recommandation enregistrée est « ${rec.action} » avec une conviction de ${rec.conviction} ; son niveau d’invalidation est ${rec.invalidation_level} et sa date de revue est ${rec.review_date}.` : 'Aucune recommandation active associée n’est disponible ; aucun conseil ni niveau d’invalidation de substitution n’est créé.';
    const divText = div ? `Dernier dividende déclaré dans la base : exercice ${div.fiscal_year}, ${div.amount} ${div.currency}, statut ${div.status}, source ${div.source}. Les dates de détachement et de versement sont ${div.ex_date || 'non renseignée'} et ${div.pay_date || 'non renseignée'}.` : 'Aucun dividende connu à la date du rapport n’est disponible dans la base.';
    const newsText = relevantNews ? `Actualité récente liée : « ${relevantNews.title} », le ${relevantNews.date}, source ${relevantNews.source}.` : 'Aucune actualité liée à cette valeur n’a été enregistrée sur les sept derniers jours.';
    return `### 3.${i + 1} ${co.ticker} — ${co.name} (${co.sector})\n\n[FAIT] ${quoteText} ${earnText}\n\n[FAIT] ${divText} ${newsText}\n\n[ESTIMATION] ${forecastText} ${recommendationText} Les données de prix, de résultats et de dividendes peuvent provenir de périodes différentes ; leurs dates et leurs sources doivent être vérifiées séparément avant toute interprétation.\n\n[HYPOTHÈSE] Une évolution différente des résultats ou de la situation sectorielle peut modifier la thèse associée à ${co.ticker}. ${rec ? `Une revue est prévue le ${rec.review_date} ; le seuil d’invalidation indiqué ci-dessus décrit la règle enregistrée et non une garantie de protection.` : 'Sans recommandation active, aucun seuil d’invalidation n’est attribué automatiquement.'} L’absence d’un événement dans la base ne prouve pas son absence dans le marché ; elle limite ce dossier aux informations effectivement collectées.`;
  }).join('\n\n') || 'Aucun dossier approfondi disponible : aucune société n’est enregistrée.';

  const dividends = db.prepare('SELECT * FROM dividends WHERE julianday(created) <= julianday(?)').all(nowIso);
  const calendar = [];
  for (const d of dividends) {
    for (const [field, label] of [['announce_date', 'Annonce'], ['ex_date', 'Détachement'], ['pay_date', 'Versement']]) {
      const date = d[field];
      if (date && date >= today && date <= nextWeek) calendar.push({ date, description: `${label} dividende ${d.ticker} FY${d.fiscal_year} : ${d.amount} ${d.currency} (statut ${d.status}, source ${d.source})` });
    }
  }
  const earnings = db.prepare('SELECT ticker, period, date_publication, source FROM earnings WHERE date_publication BETWEEN ? AND ? AND julianday(created) <= julianday(?) ORDER BY date_publication').all(today, nextWeek, nowIso);
  for (const e of earnings) calendar.push({ date: e.date_publication, description: `Résultats ${e.ticker} ${e.period} (source ${e.source})` });
  calendar.sort((a, b) => a.date.localeCompare(b.date));
  const risks = [];
  for (const rec of recos.slice(0, 8)) {
    let items = [];
    try { items = JSON.parse(rec.risks_json || '[]'); } catch { /* donnée invalide : aucune valeur inventée */ }
    if (!Array.isArray(items)) continue;
    for (const risk of items.slice(0, 2)) {
      if (risk?.description) risks.push({ ticker: rec.ticker, description: risk.description, probability: risk.probability ?? null, impact: risk.impact ?? null, invalidation: rec.invalidation_level });
    }
  }
  const unknowns = [...new Set(issues)];
  const strategyLines = strategies.map((s) => {
    const kind = s.run_kind === 'historical_price_only' ? 'reconstitution historique des cours, allocation actuelle' : s.run_kind === 'legacy_simulation' ? 'ancienne simulation non vérifiée' : 'donnée manquante';
    const isDemo = s.methodology?.demo_data || /seed:/i.test(s.source || '');
    return `- **${s.name}** : ${kind}${isDemo ? ' — données de démonstration' : ''}${s.methodology?.selection_unverified_data ? ' — provenance de sélection à vérifier' : ''} ; période ${s.period || 'non renseignée'} ; CAGR ${display(s.cagr, ' %')} ; volatilité ${display(s.volatility, ' %')} ; drawdown ${display(s.max_drawdown, ' %')}.`;
  }).join('\n') || '- Aucune stratégie enregistrée.';
  const macroLines = macros.map((m) => `- ${m.indicator} : ${display(m.value, ` ${m.unit || ''}`)} ; période ${m.period} ; source ${m.source} ; sérieux interne ${m.severity}.`).join('\n') || '- Aucun indicateur macro enregistré.';
  const newsLines = news.map((n) => `- ${n.date} — ${n.title} (source : ${n.source}).`).join('\n') || '- Aucune actualité collectée pour la période.';
  const decisionTable = decisionRows.map((r) => `| ${table(r.ticker)} | ${table(r.name)} | ${table(r.action)} | ${table(r.conviction)} | ${table(r.p50)} ${table(r.currency)} | ${table(r.target_date)} | ${table(r.invalidation)} |`).join('\n') || '| Donnée manquante | Aucune société | — | — | — | — | — |';
  const riskLines = risks.map((r) => `- **${r.ticker}** : ${r.description} ; probabilité modèle ${r.probability === null ? 'non renseignée' : `${r.probability * 100} %`} ; impact ${r.impact || 'non renseigné'} ; invalidation : ${r.invalidation || 'non renseignée'}.`).join('\n') || '- Aucun risque structuré issu d’une recommandation active n’est enregistré.';
  const annex = [
    ...openFcs.slice(0, 6).map((f) => `- [[${f.id}]] — prévision ${f.ticker}, échéance ${f.target_date}.`),
    ...recos.slice(0, 4).map((r) => `- [[${r.id}]] — recommandation ${r.ticker}, revue ${r.review_date}.`),
    ...(scorecard.n_resolved > 0 && vault ? ['- [[11_Apprentissage/CALIBRATION]] — scorecard courante.'] : []),
  ].join('\n') || '- Aucune prévision ou recommandation active à relier.';

  const markdown = `# Rapport hebdomadaire d'aide à la décision — Semaine ${iso}

- **Période observée :** ${weekStart} au ${today} · **Généré le :** ${nowIso}
- **Qualité :** ${issues.length ? `incomplet — ${[...new Set(issues)].join(' ; ')}` : 'aucune anomalie de couverture détectée par ces contrôles'}.
- **Périmètre :** ${companies.length} sociétés · ${openFcs.length} prévisions ouvertes · ${scorecard.n_resolved} prévisions résolues en base.
- **Provenance :** les données affichées sont celles de la base et de leurs sources déclarées ; leur présence ne constitue pas une vérification indépendante.

## 1. Le fait marquant de la semaine

[FAIT] Actualités enregistrées entre le ${weekStart} et le ${today} :
${newsLines}

[FAIT] Derniers signaux macro disponibles dans la base, avec leur période d’observation :
${macroLines}

[ESTIMATION] Les indications de sérieux, de sentiment et les prévisions sont des sorties du modèle interne. Elles ne mesurent pas une probabilité statistique validée et ne permettent pas, à elles seules, de conclure à un lien de causalité entre actualité, secteur et prix. Les séries dont la période est antérieure à la semaine doivent être lues comme contexte et non comme une publication nouvelle.

[HYPOTHÈSE] Une actualisation des sources, ou une information contradictoire, peut changer l’interprétation des signaux enregistrés. Lorsque la collecte n’a pas fourni de nouvelle dépêche, le rapport le signale explicitement plutôt que d’affirmer qu’aucun événement ne s’est produit. La date et la nature de chaque source restent essentielles à la vérification humaine.

## 2. Tableau des décisions

| Ticker | Société | Action enregistrée | Conviction | Cible P50 | Échéance | Invalidation enregistrée |
|---|---|---|---:|---:|---|---|
${decisionTable}

[ESTIMATION] La cible et la conviction proviennent uniquement des prévisions et recommandations actives associées. Une cellule « Donnée manquante » ne représente ni zéro, ni une instruction implicite d’achat ou de conservation. Les seuils d’invalidation sont ceux enregistrés par le moteur ; ils ne garantissent ni exécution ni résultat.

## 3. Trois dossiers approfondis

${deepDives}

## 4. Scorecard de calibration

[FAIT] La base contient ${scorecard.n_resolved} prévisions résolues et ${scorecard.n_open} ouvertes. Parmi elles, ${scorecard.n_verified} résolution(s) attestée(s) sont retenues et ${scorecard.n_unverified} sont exclues faute de provenance fiable ou parce qu’elles proviennent de la démonstration. Le taux de direction correcte disponible est ${display(scorecard.hit_rate, ' %')}, le score de Brier moyen ${display(scorecard.brier_mean)}, le log-loss moyen ${display(scorecard.log_loss_mean)}, la compétence de Brier ${display(scorecard.brier_skill_score)}, la couverture P10–P90 ${display(scorecard.coverage_p10_p90, ' %')}, le Pinball P50 normalisé ${display(scorecard.interval_metrics?.pinball_p50)} et le biais directionnel ${display(scorecard.directional_bias)}. Ces mesures décrivent uniquement l’échantillon retenu et non une performance future.

[ESTIMATION] Fenêtre de douze mois : ${scorecard.windows['12M']?.n ?? 0} observation(s) et score de Brier ${display(scorecard.windows['12M']?.brier)}. Alerte interne de dégradation : ${scorecard.brier_alert_3w ? 'active' : 'non déclenchée ou données insuffisantes'}. Le nombre d’observations, leur provenance et les conditions de résolution doivent être examinés avant de tirer une conclusion sur la calibration.

**Leçons enregistrées dans la période :**
${lessons.map((l) => `- ${l.date} — ${l.ticker || 'global'} : ${l.description} Action enregistrée : ${l.policy_change}`).join('\n') || '- Aucune leçon enregistrée pendant cette période.'}

## 5. Revue des stratégies

[FAIT] Résultats et méthodes actuellement enregistrés :
${strategyLines}

[ESTIMATION] Les reconstitutions historiques appliquent l’allocation actuelle aux cours passés : elles présentent un biais d’anticipation et ne sont pas un test prédictif indépendant. Les cours bruts excluent dividendes, frais, impôts et change. Les anciennes simulations ou données de démonstration ne sont pas assimilées à des performances réelles. Sans historique de référence vérifié, aucune comparaison à un indice n’est inventée.

[HYPOTHÈSE] Une allocation sélectionnée avec les informations disponibles aujourd’hui aurait pu être différente dans le passé. Il faut donc comparer les dates et les sources, puis réaliser un test hors échantillon avant de considérer les indicateurs comme représentatifs d’un processus de décision reproductible.

## 6. Agenda de la semaine à venir

[FAIT] Événements datés présents en base entre le ${today} et le ${nextWeek} :
${calendar.map((e) => `- ${e.date} — ${e.description}.`).join('\n') || '- Aucun événement enregistré dans cette fenêtre.'}

Les dates sont restituées telles qu’enregistrées, avec leur statut et leur source. Un dividende estimé ne devient pas une annonce officielle parce qu’il figure dans cet agenda. Une absence de données dans le calendrier ne démontre pas qu’aucun événement n’est prévu ; il convient de vérifier les communications officielles avant utilisation.

## 7. Registre des risques

[ESTIMATION] Risques provenant des recommandations actives ; les probabilités éventuellement affichées sont des hypothèses du modèle, pas des fréquences mesurées :
${riskLines}

La qualité de ce registre dépend du contenu enregistré et de la fraîcheur des données. Les niveaux d’invalidation ne remplacent pas une validation humaine, notamment lorsque le cours ou la source associée est ancien. Les risques sans valeur chiffrée restent non renseignés ; aucune probabilité fixe n’est attribuée pour compléter la liste.

## 8. Ce que je ne sais pas

[HYPOTHÈSE] Les limites et informations manquantes identifiées à la génération sont :
${unknowns.map((item) => `- ${item}.`).join('\n') || '- Aucune anomalie automatique détectée ; la vérification indépendante des sources reste nécessaire.'}
- Les données non publiées, les flux non configurés et les événements non ingérés ne sont pas observables ici.
- Les cours de clôture, dividendes et résultats peuvent être révisés par leurs fournisseurs ; l’historique doit être contrôlé avant toute analyse de performance.
- Les prévisions, probabilités et scénarios sont des estimations conditionnelles : ils ne constituent pas des faits futurs.

## 9. Annexe — Notes du vault créées ou liées cette semaine

${annex}

Les liens ci-dessus utilisent les identifiants des notes, exposés comme alias Obsidian. Ils renvoient aux enregistrements du vault lorsqu’il est synchronisé. La base transactionnelle demeure la référence pour les chiffres ; en cas de divergence ou de lien cassé, le contrôle d’intégrité doit être consulté avant toute exploitation.
`;

  const validation = validateWeeklyReport(markdown);
  const status = validation.valid ? (issues.length ? 'incomplet' : 'published') : 'rejected';
  const id = `weekly_report_${iso.replace('-', '_')}`;
  const summary = `Semaine ${iso} : ${decisionRows.length} sociétés, Brier ${scorecard.brier_mean ?? 'donnée manquante'}, statut ${status}.`;
  db.prepare(`
    INSERT INTO weekly_reports
    (id, week_iso, published_at, status, word_count, summary, decisions_json, deep_dives_json, calibration_json, risks_json, unknowns_json, markdown, validation_errors_json, source, schema_version, created, updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(week_iso) DO UPDATE SET
      published_at=excluded.published_at, status=excluded.status, word_count=excluded.word_count, summary=excluded.summary,
      decisions_json=excluded.decisions_json, deep_dives_json=excluded.deep_dives_json, calibration_json=excluded.calibration_json,
      risks_json=excluded.risks_json, unknowns_json=excluded.unknowns_json, markdown=excluded.markdown,
      validation_errors_json=excluded.validation_errors_json, source=excluded.source, updated=excluded.updated
  `).run(id, iso, nowIso, status, validation.word_count, summary, JSON.stringify(decisionRows), JSON.stringify(deepTargets.map((c) => c.ticker)),
    JSON.stringify(scorecard), JSON.stringify(risks), JSON.stringify(unknowns), markdown, JSON.stringify(validation.errors), reportSource, nowIso, nowIso);

  if (vault && validation.valid) {
    await vault.upsertNote({
      id, type: 'weekly_report', folder: '12_Rapports_Hebdo', filename: `RAPPORT--${iso}.md`, status,
      links: [...deepTargets.map((c) => c.ticker), ...(scorecard.n_resolved > 0 ? ['calibration_scorecard'] : [])],
      tags: ['rapport-hebdo', iso], source: { name: reportSource, url: null, retrieved_at: nowIso }, autoBody: markdown,
    });
  }
  return { id, week_iso: iso, status, source: reportSource, issues: unknowns, validation, markdown };
}
