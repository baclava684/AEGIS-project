// Fragment du client SPA — Table des routes du terminal.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------
  const ROUTES = [
    [/^\/$/, renderDashboard],
    [/^\/analyses$/, renderAnalyses],
    [/^\/analyses\/(.+)$/, (m) => renderCompany(decodeURIComponent(m[1]))],
    [/^\/previsions$/, renderPrevisions],
    [/^\/registre$/, renderRegistry],
    [/^\/recommandations$/, renderRecommendations],
    [/^\/strategies$/, renderStrategies],
    [/^\/calendrier$/, renderCalendar],
    [/^\/recherche$/, () => renderResearch()],
    [/^\/politique$/, () => renderPolitical()],
    [/^\/politique\/person\/(.+)$/, (m) => renderPolitical({ person_id: decodeURIComponent(m[1]) })],
    [/^\/insider\/([^/]+)$/, (m) => renderInsider({ ticker: decodeURIComponent(m[1]) })],
    [/^\/cross-ref\/([^/]+)$/, (m) => renderCrossRef({ ticker: decodeURIComponent(m[1]) })],
    [/^\/movers$/, () => renderMovers()],
    [/^\/dividendes$/, () => renderDividends()],
    [/^\/alertes$/, () => renderAlerts()],
    [/^\/assistant$/, () => renderAssistant()],
    [/^\/donnees$/, () => renderData()],
    [/^\/cross-ref$/, () => renderCrossRef()],
    [/^\/insider$/, () => renderInsider()],
    [/^\/discord$/, renderDiscord],
    [/^\/rapports$/, renderReports],
    [/^\/journal$/, renderJournal],
    [/^\/journal\/([^/]+)$/, (m) => renderJournalPost(decodeURIComponent(m[1]))],
    [/^\/methode$/, renderMethode],
    [/^\/acces$/, renderAcces],
    [/^\/styleguide$/, renderStyleguide],
    [/^\/status$/, renderStatus],
    [/^\/admin$/, renderAdmin],
    [/^\/settings$/, renderSettings],
    [/^\/operations$/, () => renderOperations()],
    [/^\/parametres$/, renderSettings],
  ];

