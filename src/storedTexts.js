/**
 * French of the fixed sentences and names that the engine, the API and the database keep in English (ADR-021): the interface shows them in the chosen language. A test
 * (`tests/222-french-texts.test.js`) fails when one of them is missing here.
 */
const OECD = (area) => [`OECD composite leading indicator, ${area[1]}`, `Indicateur avancé de l’OCDE, ${area[0]}`];

const FRENCH = {
  'Simulated portfolio': 'Portefeuille simulé',

  // Macroeconomic indicators
  'ECB deposit facility rate': 'Taux de la facilité de dépôt de la BCE',
  'ECB main refinancing rate': 'Taux principal de refinancement de la BCE',
  'ECB real policy rate (DFR − HICP)': 'Taux réel de la BCE (facilité de dépôt − inflation)',
  '€STR (euro short-term rate)': '€STR (taux à court terme en euros)',
  'AAA sovereign yield 10Y euro area': 'Taux des États AAA à 10 ans, zone euro',
  'AAA sovereign yield 2Y euro area': 'Taux des États AAA à 2 ans, zone euro',
  'AAA sovereign slope 10Y − 2Y (euro area)': 'Écart des taux AAA 10 ans − 2 ans, zone euro',
  'AAA curve euro area, 10Y rate': 'Courbe AAA de la zone euro, taux à 10 ans',
  'AAA curve euro area, 2Y rate': 'Courbe AAA de la zone euro, taux à 2 ans',
  'Headline HICP euro area (year on year)': 'Inflation de la zone euro (sur un an)',
  'Core HICP excluding energy and food': 'Inflation hors énergie et alimentation, zone euro',
  'Euro area HICP, year on year': 'Inflation de la zone euro, sur un an',
  'Euro area HICP — year on year (Eurostat)': 'Inflation de la zone euro, sur un an (Eurostat)',
  'Euro area HICP index (base 2015=100, Eurostat)': 'Indice des prix de la zone euro (base 2015 = 100, Eurostat)',
  'Euro area unemployment rate (Eurostat EA21)': 'Taux de chômage de la zone euro (Eurostat, 21 pays)',
  'France HICP, year on year': 'Inflation en France, sur un an',
  'France unemployment (SA, % of labour force)': 'Chômage en France (corrigé des saisons, % des actifs)',
  ...Object.fromEntries([['France', 'France'], ['Allemagne', 'Germany'], ['États-Unis', 'United States'], ['G7', 'G7']].map(OECD)),
  'OECD composite leading indicator CLI': 'Indicateur avancé de l’OCDE',
  'Real GDP growth': 'Croissance du PIB réel',
  'IMF real GDP growth, estimate of the year': 'Croissance du PIB réel selon le FMI, estimation de l’année',
  'BIS policy rate': 'Taux directeur (BRI)',
  'INSEE BDM': 'INSEE, banque de données macroéconomiques',
  'US CPI-U (BLS)': 'Prix à la consommation, États-Unis (BLS)',
  'US Core CPI (BLS)': 'Prix hors énergie et alimentation, États-Unis (BLS)',
  'US CPI-U price index (CPIAUCSL)': 'Indice des prix à la consommation, États-Unis (CPIAUCSL)',
  'US 10Y inflation expectations (breakeven T10YIE)': 'Inflation attendue à 10 ans, États-Unis (T10YIE)',
  'US nonfarm payrolls NFP (BLS)': 'Emplois salariés non agricoles, États-Unis (BLS)',
  'US unemployment rate (BLS)': 'Taux de chômage, États-Unis (BLS)',
  'US unemployment rate (UNRATE)': 'Taux de chômage, États-Unis (UNRATE)',
  'Effective Fed Funds rate': 'Taux effectif de la Réserve fédérale',
  'US Treasury 3M yield (CMT)': 'Taux du Trésor américain à 3 mois (CMT)',
  'US Treasury 2Y yield (CMT)': 'Taux du Trésor américain à 2 ans (CMT)',
  'US Treasury 5Y yield (CMT)': 'Taux du Trésor américain à 5 ans (CMT)',
  'US Treasury 10Y yield (CMT)': 'Taux du Trésor américain à 10 ans (CMT)',
  'US Treasury 30Y yield (CMT)': 'Taux du Trésor américain à 30 ans (CMT)',
  'US Treasury 2Y yield (FRED)': 'Taux du Trésor américain à 2 ans (FRED)',
  'US Treasury 10Y yield (FRED)': 'Taux du Trésor américain à 10 ans (FRED)',
  'US Treasury slope 10Y − 2Y (FRED)': 'Écart des taux américains 10 ans − 2 ans (FRED)',
  'US Treasury slope 10Y − 2Y (CMT)': 'Écart des taux américains 10 ans − 2 ans (CMT)',
  'US Treasury slope 10Y − 3M (CMT)': 'Écart des taux américains 10 ans − 3 mois (CMT)',
  '10-year sovereign spread USD − EUR AAA': 'Écart des taux à 10 ans, États-Unis − zone euro AAA',
  'US Treasury 10-year real yield (TIPS DFII10)': 'Taux réel américain à 10 ans (TIPS DFII10)',
  'US High Yield OAS credit spread': 'Prime de risque des obligations américaines à haut rendement (OAS)',
  'US Investment Grade OAS credit spread': 'Prime de risque des obligations américaines bien notées (OAS)',
  'Broad weighted US dollar index (DTWEXBGS)': 'Indice large du dollar américain (DTWEXBGS)',
  'VIX index (CBOE)': 'Indice de volatilité VIX (CBOE)',
  index: 'indice',
  pp: 'pt',

  // What the pages of dividends, movers and data say of their limits
  'Calendar limited to local companies and sources; not exhaustive market coverage.': 'Calendrier limité aux sociétés et aux sources locales ; il ne couvre pas tout le marché.',
  'A past or estimated event guarantees no future payment.': 'Un versement passé ou estimé ne garantit aucun versement futur.',
  'The record date is not stored: shown as missing data.': 'La date d’enregistrement n’est pas conservée : elle apparaît comme donnée manquante.',
  'At a past reference date, a future event is listed only if it was already announced (or stored) by then; amounts are those known today.':
    'À une date passée, un événement futur n’apparaît que s’il était déjà annoncé (ou enregistré) ; les montants sont ceux connus aujourd’hui.',
  'A high yield is not a better investment: it may reflect a falling price, a special dividend or an unsustainable distribution.':
    'Un rendement élevé n’est pas un meilleur placement : il peut venir d’un cours en baisse, d’un dividende exceptionnel ou d’une distribution intenable.',
  'Historical (trailing) yield, not a forecast: future payments may be reduced or cancelled.': 'Rendement passé (glissant), pas une prévision : les versements futurs peuvent être réduits ou annulés.',
  'Amounts as published by the source (possibly adjusted for stock splits depending on the provider); no currency conversion.':
    'Montants tels que publiés par la source (parfois ajustés des divisions d’actions, selon le fournisseur) ; aucune conversion de devise.',
  'Payout ratio computed only with 4 consecutive published quarters (EPS assumed in quote currency); free cash flow coverage not computed (share count unavailable).':
    'Taux de distribution calculé seulement avec 4 trimestres publiés consécutifs (bénéfice par action supposé dans la devise du cours) ; couverture par la trésorerie non calculée (nombre d’actions indisponible).',
  'Window by ex-date: a dividend that has gone ex may not yet be paid. Cancelled or estimated payments are excluded from the calculation.':
    'Période selon la date de détachement : un dividende détaché peut ne pas être encore versé. Les versements annulés ou estimés sont exclus du calcul.',
  'Amounts as known today (possible corrections and provider adjustments); no point-in-time reconstruction.':
    'Montants tels que connus aujourd’hui (corrections et ajustements possibles) ; pas de reconstitution à une date passée.',
  'Local ranking, not an exhaustive market league table.': 'Classement local, pas un palmarès de tout le marché.',
  'A source without a demo or rejection marker is not thereby certified or independently validated.':
    'Une source sans marque de démonstration ni de rejet n’est pas pour autant certifiée ou validée de façon indépendante.',
  'Raw change not corrected for splits/dividends; compare the dates and sources.': 'Variation brute, non corrigée des divisions et des dividendes ; comparez les dates et les sources.',
  'Storage and update dates do not prove when a price was collected: the collection time is missing when it is unknown.':
    'Les dates d’enregistrement ne prouvent pas quand un cours a été relevé : l’heure de collecte manque quand elle est inconnue.',
  'Attestation of the current close does not amount to attestation of the comparison; check both observations.':
    'L’attestation de la clôture actuelle ne vaut pas pour la comparaison ; vérifiez les deux observations.',
  'Volumes in shares, not in value; no comparison of economic liquidity across securities.': 'Volumes en nombre d’actions, pas en valeur ; ils ne comparent pas la liquidité de deux titres.',
  'Raw prices not adjusted for splits or dividends: a gap may come from a corporate action.': 'Cours bruts, non ajustés des divisions ni des dividendes : un écart peut venir d’une opération sur titre.',
  'Local universe only; observations older than 4 days are ignored (delayed data).': 'Titres locaux seulement ; les observations de plus de 4 jours sont ignorées (données retardées).',
  '52 weeks: at least 200 eligible observations over 365 days; volatility: 20 recent returns against 60 earlier ones.':
    '52 semaines : au moins 200 observations éligibles sur 365 jours ; volatilité : 20 rendements récents contre 60 plus anciens.',
  'Descriptive signal, not an explanation: correlation is not causation.': 'Signal descriptif, pas une explication : corrélation n’est pas causalité.',
  'Documentary co-occurrence, not independent confirmation or financial advice.': 'Documents rapprochés, sans confirmation indépendante ni conseil financier.',
  'The HATVP catalog provides no ticker mapping; it is excluded from this cross-reference.': 'Le catalogue de la HATVP n’indique aucun symbole ; il est exclu de ce croisement.',
  'Amended filings and co-filers are not consolidated; do not add up the rows.': 'Les déclarations corrigées ou faites à plusieurs ne sont pas regroupées ; n’additionnez pas les lignes.',
  'A local insertion date does not replace a retrieval time; unknown retrievals remain null.': 'Une date d’enregistrement local ne remplace pas l’heure de collecte ; une collecte inconnue reste vide.',
  'SEC acceptance does not attest instant publication and does not replace the filing date used for this timeline.':
    'L’heure d’acceptation par la SEC ne prouve pas une publication immédiate et ne remplace pas la date de dépôt utilisée ici.',
  'Data available today is not a historical point-in-time database: no use in backtests.': 'Les données d’aujourd’hui ne disent pas ce qui était connu à l’époque : à ne pas utiliser dans un test sur le passé.',
  'Eligible means “without an exclusion marker”, not “certified”: provenance still needs to be checked source by source.':
    '« Éligible » veut dire « sans marque d’exclusion », pas « certifié » : la provenance reste à vérifier source par source.',
  'Dates are those of the data (price, ex-date, publication, filing), not collection dates.': 'Les dates sont celles des données (cours, détachement, publication, dépôt), pas celles de leur collecte.',

  // Strategy assistant
  'No tracked stock or sector recognized: name a symbol (e.g. AIR.PA) or a sector present in the database.':
    'Aucune action suivie ni aucun secteur reconnu : nommez un symbole (par exemple AIR.PA) ou un secteur présent dans la base.',
  'Risk level not specified: “moderate” used by default in the proposed configuration.': 'Niveau de risque non précisé : « modéré » par défaut dans la configuration proposée.',
  'Horizon not specified: 3 years used by default.': 'Horizon non précisé : 3 ans par défaut.',
  'Maximum tolerated loss not specified: 15% used by default.': 'Perte maximale tolérée non précisée : 15 % par défaut.',
  'No hypothesis family recognized (momentum, mean reversion, volatility, dividends): no experiment proposed.':
    'Aucune famille d’hypothèse reconnue (tendance, retour à la moyenne, volatilité, dividendes) : aucune expérience proposée.',
  'Configuration derived from keyword analysis: review it before saving.': 'Configuration tirée des mots-clés : relisez-la avant de l’enregistrer.',
  'Past performance, including in simulation, is no guarantee of future performance.': 'Les performances passées, même simulées, ne garantissent pas les performances futures.',
  'Transaction costs used for experiments are 10 basis points per turnover.': 'Les expériences comptent 10 points de base de frais par rotation.',

  // Tests on the past
  'Historical price reconstruction — current allocation': 'Reconstitution sur les cours passés, avec l’allocation actuelle',
  'Unverified earlier simulation or result': 'Ancienne simulation ou ancien résultat, non vérifié',
  'Missing data': 'Donnée manquante',
  'Insufficient attested history': 'Historique vérifié insuffisant',
  'Incompatible currencies': 'Devises incompatibles',
  'Current allocation applied retrospectively: look-ahead and selection bias.': 'L’allocation actuelle est appliquée au passé : elle profite de ce qu’on ne savait pas encore, et du choix des titres.',
  'Raw closes, excluding dividends, taxes and FX; flat costs with no spread or market impact.':
    'Clôtures brutes, sans dividendes, impôts ni change ; frais fixes, sans écart entre achat et vente ni effet de l’ordre sur le cours.',
  'Daily returns on the same date are correlated across configurations: the paired bootstrap accounts for this, not the independence assumption.':
    'Les rendements d’un même jour se ressemblent d’une configuration à l’autre : le tirage apparié en tient compte.',

  // Limits of the models
  'No decision has yet been followed to completion: the quality of the conclusions is not measured.': 'Aucune décision n’a encore été suivie jusqu’à son terme : la qualité des conclusions n’est pas mesurée.',
  'Validation by historical replay; direction has no demonstrated edge (ADR-013, ADR-019).': 'Validation par rejeu du passé ; aucun avantage démontré sur le sens du cours (ADR-013, ADR-019).',
  'Series broken by a corporate action not adjusted at the source: excluded from the universe and the benchmark (list in data.excluded).':
    'Les cours rompus par une opération sur titre que la source n’a pas ajustée sont exclus, des stratégies comme de la référence.',
  'Survivorship bias: only securities still listed today are in the database; absolute performance is overstated.':
    'Biais du survivant : la base ne contient que des titres encore cotés aujourd’hui. Les performances absolues sont donc surestimées.',
  'Dividends excluded from returns, for the strategies as for the benchmark.': 'Dividendes exclus des rendements, pour les stratégies comme pour la référence.',
  'Taxes on share purchases not counted: a strategy that trades more than the benchmark looks better than it would be.':
    'Taxes sur les achats d’actions non comptées : une stratégie qui négocie plus que la référence paraît meilleure qu’elle ne le serait.',
  'Past results: they do not predict future results.': 'Résultats passés : ils ne prédisent pas les résultats futurs.',
  'Past regimes do not repeat identically.': 'Les régimes passés ne se répètent pas à l’identique.',

  // Price of the providers
  public: 'public',
  'public with free key': 'public, avec une clé gratuite',
  'freemium — free Basic tier: 8 credits/min, 800 credits/day': 'gratuit limité — offre Basic : 8 crédits/min, 800 crédits/jour',
  'freemium — free Starter: 50 req/h, 1,000 req/day, 500 symbols/month': 'gratuit limité — offre Starter : 50 requêtes/h, 1 000 requêtes/jour, 500 symboles/mois',
  'freemium — free tier and covered endpoints to be verified': 'gratuit limité — offre et données couvertes à vérifier',
  'freemium — free tier: 20 req/day, 1 year of EOD history': 'gratuit limité — 20 requêtes/jour, 1 an de clôtures',
  'freemium — free tier: 25 req/day, 5 req/min (personal use)': 'gratuit limité — 25 requêtes/jour, 5 requêtes/min (usage personnel)',
  'freemium — free tier: 5 req/min': 'gratuit limité — 5 requêtes/min',
  'freemium — free tier: 60 req/min': 'gratuit limité — 60 requêtes/min',
};

/** English text → [French, English], the format of `VALUE_LABELS`. */
export const STORED_TEXTS = Object.freeze(Object.fromEntries(Object.entries(FRENCH).map(([english, french]) => [english, [french, english]])));
