/**
 * The weekly report as a page shows it: the sources by their name, and in French when it is asked for. The report itself is written and kept in English with the codes of the sources
 * (ADR-021); this is made on reading, so the past reports have it too. The text of the report is a fixed frame with values in it: each sentence of the frame is known here, and a
 * sentence that is not known stays as it is. `tests/320-report-in-french.test.js` fails when one is missing.
 */
import { publisherOf } from '../sourceNames.js';
import { quotedTitle } from './weeklyReport.js';
import { STORED_TEXTS } from '../storedTexts.js';
import { VALUE_LABELS } from '../valueLabels.js';

const FRAME = {
  // Titles
  '# Weekly decision-support report — Week {0}': '# Rapport hebdomadaire d’aide à la décision — semaine {0}',
  '## 1. Key fact of the week': '## 1. Fait marquant de la semaine',
  '## 2. Decision table': '## 2. Tableau des décisions',
  '## 3. Three in-depth files': '## 3. Trois dossiers détaillés',
  '## 4. Calibration scorecard': '## 4. Bilan des prévisions',
  '## 5. Strategy review': '## 5. Revue des stratégies',
  '## 6. Week ahead': '## 6. Semaine à venir',
  '## 7. Risk register': '## 7. Registre des risques',
  '## 8. What I do not know': '## 8. Ce que je ne sais pas',
  '## 9. Appendix — Vault notes created or linked this week': '## 9. Annexe — notes créées ou liées cette semaine',

  // 1. Key fact
  'Closes of the week, the largest rise first (the {0} largest and the {1} smallest of {2}):': 'Clôtures de la semaine, de la plus forte hausse à la plus forte baisse (les {0} premières et les {1} dernières sur {2}) :',
  'Closes of the week, the largest rise first:': 'Clôtures de la semaine, de la plus forte hausse à la plus forte baisse :',
  'Over the week, {0} up and {1} down; mean change {2}.': 'Sur la semaine : {0} en hausse, {1} en baisse ; variation moyenne {2}.',
  'Official releases of the followed companies, filed with the AMF between {0} and {1}:': 'Communiqués officiels des sociétés suivies, déposés auprès de l’AMF entre le {0} et le {1} :',
  'News recorded between {0} and {1}:': 'Actualités enregistrées entre le {0} et le {1} :',
  'Latest macro signals available in the database, with their observation period:': 'Derniers indicateurs économiques enregistrés, avec leur période d’observation :',
  'The severity indications, the sentiment indications and the forecasts are outputs of the internal model. They do not measure a validated statistical probability and do not, on their own, allow any conclusion about a causal link between news, sector and price. Series whose period predates the week must be read as context and not as a new publication.': 'Les indications de sévérité et de sentiment, ainsi que les prévisions, sortent du modèle interne. Elles ne mesurent pas une probabilité statistique validée et ne permettent pas, à elles seules, de conclure à un lien de cause à effet entre une actualité, un secteur et un cours. Une série dont la période est antérieure à la semaine se lit comme un contexte, pas comme une nouvelle publication.',
  'An update of the sources, or contradictory information, may change the interpretation of the recorded signals. When collection has not provided any new news item, the report states this explicitly rather than claiming that no event occurred. The date and nature of each source remain essential for human verification.': 'Une mise à jour des sources, ou une information contraire, peut changer la lecture des signaux enregistrés. Quand la collecte n’a apporté aucune actualité, le rapport le dit au lieu d’affirmer qu’il ne s’est rien passé. La date et la nature de chaque source restent essentielles pour vérifier.',

  // 2. Decisions
  'The target and the conviction come only from the associated active forecasts and recommendations. A “Missing data” cell represents neither zero nor an implicit instruction to buy or to hold. The invalidation thresholds are those recorded by the engine; they guarantee neither execution nor outcome.': 'La cible et la conviction viennent seulement des prévisions et des recommandations en cours. Une case « Donnée manquante » ne veut dire ni zéro, ni consigne implicite d’acheter ou de conserver. Les seuils de remise en cause sont ceux que le moteur a enregistrés ; ils ne garantissent ni une exécution, ni un résultat.',

  // 3. In-depth files
  'The latest price ({0}) is **{1}**, dated {2} (source: {3}). It must not be mistaken for a real-time quote if the date is old.': 'Le dernier cours ({0}) est de **{1}**, au {2} (source : {3}). Il ne faut pas le prendre pour un cours en temps réel si la date est ancienne.',
  'No usable price is recorded for this company as of the report date; no substitute value is used.': 'Aucun cours utilisable n’est enregistré pour cette société à la date du rapport ; aucune valeur de remplacement n’est utilisée.',
  'The latest publication in the database is {0}, dated {1} (source: {2}); revenue {3}, EBIT margin {4}, FCF {5} and guidance “{6}”.': 'La dernière publication enregistrée est {0}, du {1} (source : {2}) : chiffre d’affaires {3}, marge opérationnelle {4}, flux de trésorerie disponible {5}, objectifs « {6} ».',
  'No dated earnings publication is available in the database for this company.': 'Aucune publication de résultats datée n’est enregistrée pour cette société.',
  'Latest dividend declared in the database: fiscal year {0}, {1}, status {2}, source {3}. Ex-dividend date: {4}; payment date: {5}.': 'Dernier dividende enregistré : exercice {0}, {1}, état : {2}, source : {3}. Détachement : {4} ; paiement : {5}.',
  'Latest dividend declared in the database: {0}, status {1}, source {2}. Ex-dividend date: {3}; payment date: {4}.': 'Dernier dividende enregistré : {0}, état : {1}, source : {2}. Détachement : {3} ; paiement : {4}.',
  'No dividend known as of the report date is available in the database.': 'Aucun dividende connu à la date du rapport n’est enregistré.',
  'Related recent news: “{0}”, on {1}, source {2}.': 'Actualité récente liée : « {0} », le {1}, source : {2}.',
  'No news related to this stock has been recorded over the last seven days.': 'Aucune actualité liée à ce titre n’a été enregistrée ces sept derniers jours.',
  'Forecast {0}, issued on {1} with target date {2}, gives P10 {3}, P50 {4} and P90 {5}, with a confidence of {6}. This is a model estimate, not an observed result.': 'La prévision {0}, émise le {1} pour le {2}, donne P10 {3}, P50 {4} et P90 {5}, avec une confiance de {6}. C’est une estimation du modèle, pas un résultat observé.',
  'No open forecast is available: no P10, P50 or P90 target is invented.': 'Aucune prévision ouverte : aucune cible P10, P50 ou P90 n’est inventée.',
  'The recorded recommendation is “{0}” with a conviction of {1}; its invalidation level is {2} and its review date is {3}.': 'La recommandation enregistrée est « {0} », avec une conviction de {1} ; elle est remise en cause par : {2}. Prochain examen le {3}.',
  'No associated active recommendation is available; no substitute advice or invalidation level is created.': 'Aucune recommandation en cours n’y est liée ; aucun avis ni seuil de remplacement n’est créé.',
  'Price, earnings and dividend data may come from different periods; their dates and sources must be checked separately before any interpretation.': 'Le cours, les résultats et le dividende peuvent venir de périodes différentes ; leurs dates et leurs sources sont à vérifier séparément avant toute interprétation.',
  'A different development in earnings or in the sector situation may change the thesis associated with {0}.': 'Une autre évolution des résultats ou du secteur peut changer la thèse sur {0}.',
  'A review is scheduled for {0}; the invalidation threshold given above describes the recorded rule and is not a guarantee of protection.': 'Un examen est prévu le {0} ; le seuil de remise en cause ci-dessus décrit la règle enregistrée, il ne garantit aucune protection.',
  'Without an active recommendation, no invalidation threshold is assigned automatically.': 'Sans recommandation en cours, aucun seuil de remise en cause n’est fixé automatiquement.',
  'The absence of an event from the database does not prove its absence from the market; it limits this file to the information actually collected.': 'Qu’un événement ne soit pas enregistré ne prouve pas qu’il n’a pas eu lieu ; ce dossier se limite aux informations réellement collectées.',
  'No in-depth file available: no company is recorded.': 'Aucun dossier détaillé : aucune société n’est enregistrée.',

  // 4. Record of the forecasts
  'The database contains {0} resolved forecasts and {1} open ones. Among them, {2} attested resolution(s) are retained and {3} are excluded for lack of reliable provenance or because they come from the demo. The available rate of correct direction is {4}, the mean Brier score {5}, the mean log-loss {6}, the Brier skill {7}, the P10–P90 coverage {8}, the normalised P50 Pinball {9} and the directional bias {10}. These measures describe only the retained sample and not future performance.': 'La base contient {0} prévision(s) résolue(s) et {1} ouverte(s). {2} résolution(s) attestée(s) sont retenues ; {3} sont écartées, faute de provenance fiable ou parce qu’elles viennent de la démonstration. Part des sens prévus justes : {4} ; score de Brier moyen : {5} ; log-loss moyenne : {6} ; gain de Brier : {7} ; couverture P10–P90 : {8} ; perte pinball normalisée du P50 : {9} ; biais de sens : {10}. Ces mesures décrivent seulement l’échantillon retenu, pas les résultats futurs.',
  'Twelve-month window: {0} observation(s) and a Brier score of {1}. Internal degradation alert: {2}. The number of observations, their provenance and the resolution conditions must be examined before drawing a conclusion about calibration.': 'Sur douze mois : {0} observation(s), score de Brier : {1}. Alerte interne de dégradation : {2}. Le nombre d’observations, leur provenance et les conditions de résolution sont à examiner avant de conclure sur la qualité des prévisions.',
  '**Lessons recorded in the period:**': '**Leçons enregistrées pendant la période :**',

  // 5. Strategies
  'Results and methods currently recorded:': 'Résultats et méthodes enregistrés à ce jour :',
  'Historical reconstructions apply the current allocation to past prices: they carry a look-ahead bias and are not an independent predictive test. Raw prices exclude dividends and foreign exchange; the method recorded with each strategy says which fees and which taxes on purchases it counts. Old simulations or demo data are not treated as real performance. Without a verified reference history, no comparison with an index is invented.': 'Une reconstitution applique la répartition d’aujourd’hui aux cours passés : elle profite de ce que l’on sait maintenant et ne prouve pas une capacité à prévoir. Les cours bruts ne comptent ni les dividendes ni le change ; la méthode enregistrée avec chaque stratégie dit quels frais et quelles taxes d’achat elle compte. Les anciennes simulations et les données de démonstration ne sont pas traitées comme de vrais résultats. Sans historique de référence vérifié, aucune comparaison avec un indice n’est inventée.',
  'An allocation selected with the information available today could have been different in the past. It is therefore necessary to compare the dates and the sources, then to run an out-of-sample test before considering the indicators representative of a reproducible decision process.': 'Une répartition choisie avec les informations d’aujourd’hui aurait pu être différente dans le passé. Il faut donc comparer les dates et les sources, puis faire un essai sur des données que le modèle n’a pas vues, avant de juger ces indicateurs représentatifs.',

  // 6. Week ahead
  'Dated events present in the database between {0} and {1}:': 'Événements datés enregistrés entre le {0} et le {1} :',
  'Dates are reported as recorded, with their status and source. An estimated dividend does not become an official announcement because it appears in this calendar. A lack of data in the calendar does not demonstrate that no event is planned; official communications should be checked before use.': 'Les dates sont données telles qu’enregistrées, avec leur état et leur source. Un dividende estimé ne devient pas une annonce officielle parce qu’il figure ici. Un calendrier vide ne montre pas que rien n’est prévu ; les communications officielles sont à vérifier avant usage.',

  // 7. Risks
  'Risks coming from the active recommendations; any probabilities shown are model assumptions, not measured frequencies:': 'Risques tirés des recommandations en cours ; les probabilités affichées sont des hypothèses du modèle, pas des fréquences mesurées :',
  'The quality of this register depends on the recorded content and on how fresh the data is. Invalidation levels do not replace human validation, particularly when the price or the associated source is old. Risks without a figure remain not provided; no fixed probability is assigned to complete the list.': 'La qualité de ce registre dépend de ce qui est enregistré et de la fraîcheur des données. Les seuils de remise en cause ne remplacent pas une vérification humaine, surtout si le cours ou sa source est ancien. Un risque sans chiffre reste sans chiffre ; aucune probabilité n’est ajoutée pour compléter la liste.',

  // 8. Unknowns
  'The limits and missing information identified at generation time are:': 'Limites et informations manquantes relevées à la création du rapport :',

  // 9. Appendix
  'The links above use the note identifiers, exposed as Obsidian aliases. They point to the vault records when the vault is synchronized. The transactional database remains the reference for figures; in case of a discrepancy or a broken link, the integrity check must be consulted before any use.': 'Les liens ci-dessus portent l’identifiant des notes, connu d’Obsidian comme alias. Ils mènent aux notes quand elles sont synchronisées. Pour les chiffres, la base de données fait foi ; en cas d’écart ou de lien rompu, consultez le contrôle des notes avant tout usage.',
};

/** Lines of a list: each is known whole. */
const ITEMS = {
  '**Observed period:** {0} to {1} · **Generated on:** {2}': '**Période observée :** du {0} au {1} · **Créé le :** {2}',
  '**Quality:** incomplete — {issues}.': '**Qualité :** incomplet — {issues}.',
  '**Quality:** no coverage anomaly detected by these checks.': '**Qualité :** ces contrôles n’ont relevé aucun manque.',
  '**Scope:** {0} companies · {1} open forecasts · {2} resolved forecasts in the database. Optional sources that are not configured: {3}.': '**Étendue :** {0} société(s) · {1} prévision(s) ouverte(s) · {2} prévision(s) résolue(s). Sources facultatives non configurées : {3}.',
  '**Scope:** {0} companies · {1} open forecasts · {2} resolved forecasts in the database.': '**Étendue :** {0} société(s) · {1} prévision(s) ouverte(s) · {2} prévision(s) résolue(s).',
  '**Provenance:** the data shown is that of the database and of its declared sources; its presence does not constitute independent verification.': '**Provenance :** les données sont celles de la base et des sources qu’elle déclare ; leur présence ne vaut pas vérification indépendante.',
  'No news collected for the period.': 'Aucune actualité collectée sur la période.',
  'No other news collected for the period.': 'Aucune autre actualité collectée sur la période.',
  'No macro indicator recorded.': 'Aucun indicateur économique enregistré.',
  'No lesson recorded during this period.': 'Aucune leçon enregistrée pendant cette période.',
  'No strategy recorded.': 'Aucune stratégie enregistrée.',
  'No event recorded in this window.': 'Aucun événement enregistré sur ces dates.',
  'No structured risk from an active recommendation is recorded.': 'Aucun risque tiré d’une recommandation en cours n’est enregistré.',
  'No automatic anomaly detected; independent verification of the sources is still necessary.': 'Aucune anomalie relevée automatiquement ; les sources restent à vérifier de façon indépendante.',
  'No active forecast or recommendation to link.': 'Aucune prévision ni recommandation en cours à lier.',
  'Unpublished data, unconfigured feeds and events that were not ingested cannot be observed here.': 'Les données non publiées, les sources non configurées et les événements non collectés ne peuvent pas être vus ici.',
  'Closing prices, dividends and earnings may be revised by their providers; the history must be checked before any performance analysis.': 'Les clôtures, les dividendes et les résultats peuvent être corrigés par leurs fournisseurs ; l’historique est à vérifier avant toute analyse de performance.',
  'Forecasts, probabilities and scenarios are conditional estimates: they are not future facts.': 'Les prévisions, les probabilités et les scénarios sont des estimations sous conditions, pas des faits à venir.',
  '{0}: {1}; period {2}; source {3}; internal severity {4}.': '{0} : {1} ; période {2} ; source : {3} ; sévérité interne {4}.',
  '**{0}**: {1} on {2}, {3} since {4}. Dividend of {5} detached on {6}, not counted.': '**{0}** : {1} le {2}, {3} depuis le {4}. Dividende de {5} détaché le {6}, non compté.',
  '**{0}**: {1} on {2}, {3} since {4}.': '**{0}** : {1} le {2}, {3} depuis le {4}.',
  '**{0}**: {kind}; period {period}; CAGR {2}; volatility {3}; drawdown {4}.': '**{0}** : {kind} ; période : {period} ; rendement annuel {2} ; volatilité {3} ; perte maximale {4}.',
  '**{0}**: {1}; model probability {her}; impact {3}; invalidation: {4}.': '**{0}** : {1} ; probabilité selon le modèle : {her} ; impact : {3} ; remise en cause : {4}.',
  '{0} — {event}, dividend of {1} FY{2}: {3} (status {4}, source {5}).': '{0} — {event}, dividende de {1}, exercice {2} : {3} (état : {4}, source : {5}).',
  '{0} — {event}, dividend of {1}: {2} (status {3}, source {4}).': '{0} — {event}, dividende de {1} : {2} (état : {3}, source : {4}).',
  '{0} — Earnings {1} (source {2}).': '{0} — Résultats {1} (source : {2}).',
  '{0} — global: {1} Recorded action: {2}': '{0} — général : {1} Action enregistrée : {2}',
  '{0} — {1}: {2} Recorded action: {3}': '{0} — {1} : {2} Action enregistrée : {3}',
  '[[{0}]] — forecast {1}, target date {2}.': '[[{0}]] — prévision {1}, échéance le {2}.',
  '[[{0}]] — recommendation {1}, review {2}.': '[[{0}]] — recommandation {1}, examen le {2}.',
  '[[{0}]] — current scorecard.': '[[{0}]] — bilan en cours.',
  '{0} — **{1}**: {2}': '{0} — **{1}** : {2}',
  '{0} — {1} (source: {2}).': '{0} — {1} (source : {2}).',
};

const ISSUES = {
  'Source status not provided': 'État des sources non fourni',
  'Degraded sources: {0}': 'Sources en difficulté : {0}',
  'External connectors disabled: only local data is used': 'Collecte en ligne coupée : seules les données locales servent',
  'Unverified sources: {0}': 'Sources non vérifiées : {0}',
  'Demo dataset present: the data does not necessarily represent the real market': 'Données de démonstration présentes : elles ne représentent pas forcément le vrai marché',
  'Uncertain historical provenance: human review required before production use': 'Provenance ancienne incertaine : une relecture humaine est nécessaire avant usage',
  'No news recorded over the last seven days': 'Aucune actualité enregistrée ces sept derniers jours',
  '{0} historical, manual or demo resolution(s) excluded from calibration for lack of reliable provenance': '{0} résolution(s) ancienne(s), manuelle(s) ou de démonstration écartée(s) du bilan, faute de provenance fiable',
  'Price missing: {0}': 'Cours manquant : {0}',
  'Unattested or demo price: {0}': 'Cours non attesté ou de démonstration : {0}',
  'Stale price: {0}': 'Cours ancien : {0}',
  'No tracked company': 'Aucune société suivie',
  'No open forecast recorded': 'Aucune prévision ouverte enregistrée',
};

const WORDS = {
  'Missing data': 'Donnée manquante', 'not provided': 'non précisé', 'not disclosed': 'non communiqués', 'demo (fictitious)': 'démonstration, fictif', 'attested close': 'clôture attestée',
  'recorded, not attested': 'enregistré, non attesté', active: 'active', 'not triggered or insufficient data': 'non déclenchée, ou données insuffisantes', 'No company': 'Aucune société',
  Ticker: 'Titre', Company: 'Société', 'Recorded action': 'Action enregistrée', Conviction: 'Conviction', 'P50 target': 'Cible P50', 'Target date': 'Échéance', 'Recorded invalidation': 'Remise en cause',
  Announcement: 'Annonce', 'Ex-dividend date': 'Détachement', Payment: 'Paiement', 'historical price reconstruction, current allocation': 'reconstitution sur les cours passés, répartition actuelle',
  'old unverified simulation': 'ancienne simulation non vérifiée', 'missing data': 'donnée manquante', unknown: 'non précisé', announced: 'annoncé', paid: 'versé', estimated: 'estimé', cancelled: 'annulé', 'demo data': 'données de démonstration', 'selection provenance to be checked': 'provenance de la sélection à vérifier',
};
const TAGS = { FACT: 'FAIT', ESTIMATE: 'ESTIMATION', HYPOTHESIS: 'HYPOTHÈSE' };

const frenchOf = new Map([...Object.values(VALUE_LABELS), ...Object.values(STORED_TEXTS)].map(([french, english]) => [english, french]));
/** A sentence with places, as a pattern: `{0}` holds anything up to the text that follows it. */
const compiled = (texts, flags, end = '') => Object.entries(texts).map(([english, french]) => {
  const names = [...english.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  const source = english.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)');
  return { pattern: new RegExp(source + end, flags), names, french };
});
// A sentence ends before a space or the end of the line: the point of "+2.36 %" or of "A.PA" ends nothing.
const frame = compiled(FRAME, 'y', '(?=\\s|$)'); const items = compiled(ITEMS, 'y', '$'); const issues = compiled(ISSUES, 'y', '$');
const stored = compiled(Object.fromEntries([...frenchOf].filter(([english]) => /\{\d\}/.test(english))), 'y', '$');

/** "16.4 billion EUR" → "16,4 milliards EUR"; "-3.5 %" → "-3,5 %". */
function frenchNumber(value) {
  const held = /^([-+]?[\d,]*\.?\d+)( billion| million)?( [^\s\d][^\s]{0,8}| \(currency not declared\))?$/.exec(value);
  if (!held) return null;
  const [, figure, scale = '', unit = ''] = held; const many = Math.abs(Number(figure.replaceAll(',', ''))) >= 2 ? 's' : '';
  return figure.replaceAll(',', '\u202f').replace('.', ',') + ({ ' billion': ` milliard${many}`, ' million': ` million${many}` }[scale] ?? '') + (unit === ' (currency not declared)' ? ' (devise non déclarée)' : unit);
}

const filled = ({ names, french }, held) => names.reduce((text, name, i) => text.replaceAll(`{${name}}`, () => ({
  issues: () => held[i + 1].split('; ').map((issue) => known(issues, issue) ?? issue).join(' ; '),
  kind: () => held[i + 1].split(' — ').map(frenchValue).join(' — '),
  period: () => (held[i + 1] === 'not provided' ? 'non précisée' : held[i + 1].replace(/^(\S+) to (\S+)$/, 'du $1 au $2')),
  her: () => (held[i + 1] === 'not provided' ? 'non précisée' : frenchValue(held[i + 1])),
}[name] ?? (() => frenchValue(held[i + 1])))()), french);

function known(list, text) {
  for (const entry of list) { entry.pattern.lastIndex = 0; const held = entry.pattern.exec(text); if (held) return filled(entry, held); }
  return null;
}

/** A value held by a sentence: a number, a word of the application, or something written by others, left as it is. */
const frenchValue = (value) => WORDS[value] ?? frenchNumber(value) ?? frenchOf.get(value) ?? known(stored, value) ?? value;

/** The sentences of a paragraph, one after the other; what is not known is copied up to the next sentence. */
function frenchParagraph(text) {
  let out = ''; let at = 0;
  while (at < text.length) {
    let found = null;
    for (const entry of frame) { entry.pattern.lastIndex = at; const held = entry.pattern.exec(text); if (held) { found = { size: held[0].length, text: filled(entry, held) }; break; } }
    if (!found) { const next = text.indexOf('. ', at); const size = (next < 0 ? text.length : next + 2) - at; found = { size, text: text.slice(at, at + size) }; }
    out += found.text; at += found.size;
    if (text[at] === ' ') { out += ' '; at += 1; }
  }
  return out;
}

function frenchReleases(text) {
  const start = text.indexOf('Official releases of the week: '); if (start < 0) return text;
  const end = text.indexOf(' (source: AMF).', start);
  const list = text.slice(start, end).replace('Official releases of the week: ', 'Communiqués officiels de la semaine : ').replace(/“([^”]*)”, on (\d{4}-\d{2}-\d{2})/g, '« $1 », le $2').replaceAll('; «', ' ; «');
  return `${text.slice(0, start)}\u0000${list} (source : AMF).\u0000${text.slice(end + ' (source: AMF).'.length)}`;
}

function frenchLine(line) {
  if (/^\|[-|:]+\|$/.test(line)) return line;
  if (line.startsWith('|')) return `| ${line.slice(1, -1).split('|').map((cell) => frenchValue(cell.trim())).join(' | ')} |`;
  if (line.startsWith('- ')) { const item = line.slice(2); return `- ${known(items, item) ?? (item.endsWith('.') && known(issues, item.slice(0, -1)) ? `${known(issues, item.slice(0, -1))}.` : item)}`; }
  const file = /^(### 3\.\d+ .+ \()(.+)\)$/.exec(line); if (file) return `${file[1]}${frenchValue(file[2])})`;
  const [, tag, rest] = /^(?:\[(FACT|ESTIMATE|HYPOTHESIS)\] )?(.*)$/s.exec(line);
  const text = frenchReleases(rest).split('\u0000').map((part, i) => (i % 2 ? part : frenchParagraph(part))).join('');
  return `${tag ? `[${TAGS[tag]}] ` : ''}${text}`;
}

const ownName = (/** @type {string} */ code) => (code === 'quotes_primary' ? 'première source des cours' : code.replace(/^news_rss_(\d+)$/, 'fil d’actualités $1'));
const names = (codes) => [...new Set(codes.split(', ').map((code) => publisherOf(code) ?? ownName(code)))].join(', ');
const withNames = (markdown) => markdown.replace(/(\bsource:? )([a-z][\w.:+/-]*[\w])/g, (whole, before, code) => `${before}${names(code)}`)
  .replace(/((?:Degraded sources|Unverified sources|Optional sources that are not configured): )([\w, ]+\w)/g, (whole, before, codes) => `${before}${names(codes)}`)
  .replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):[\d.]+Z/g, '$1 $2 UTC');

/** @param {string} markdown @param {{ language?: string, titles?: Map<string, string> }} [options] `titles`: French title of the releases that the report gives in English. */
export function readableReport(markdown, { language = 'en', titles = new Map() } = {}) {
  const named = withNames(String(markdown ?? '')); if (!/^fr/i.test(language)) return named;
  const french = [...titles].reduce((text, [english, title]) => text.replaceAll(`**: ${quotedTitle(english)}\n`, () => `**: ${quotedTitle(title)}\n`).replaceAll(`“${quotedTitle(english)}”`, () => `“${quotedTitle(title)}”`), named);
  return french.split('\n').map(frenchLine).join('\n');
}
