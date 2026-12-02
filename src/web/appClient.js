/* Terminal web Méridien — client SPA (zéro dépendance, ES2022).
 * Servi par le serveur sous /app.js ; toutes les URLs sont relatives (aucun hôte codé en dur).
 * Configuration injectée par le shell dans <script type="application/json" id="app-config">.
 */
(() => {
  'use strict';

  const cfgEl = document.getElementById('app-config');
  let config = {};
  try {
    config = cfgEl ? JSON.parse(cfgEl.textContent || '{}') : {};
  } catch {
    config = {};
  }
  const locale = config.locale || 'fr-FR';
  const root = document.getElementById('app-main');
  const navLinks = [...document.querySelectorAll('#main-nav a')];

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  const fmt = (n, d = 2) => (n === null || n === undefined || Number.isNaN(Number(n))
    ? null
    : new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n)));
  const missing = '<span class="c-chip c-chip--missing">Donnée manquante</span>';
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dateFr = (iso) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? esc(String(iso).slice(0, 10)) : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(d);
  };
  const dateTimeFr = (iso) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? esc(String(iso)) : new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(d);
  };
  const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const parseJson = (raw, fallback) => {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };

  /** Appels API : en-tête anti-CSRF sur toute écriture, erreurs typées. */
  async function api(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') headers['X-Requested-With'] = 'meridien-spa';
    const res = await fetch(url, { ...opts, method, headers, credentials: 'same-origin' });
    const text = await res.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: text.slice(0, 200) };
      }
    }
    if (!res.ok) {
      const err = new Error(data.error || `Erreur API ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer = null;
  function notify(message, kind = 'info') {
    let el = document.getElementById('app-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'app-toast';
      el.className = 'c-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.className = `c-toast c-toast--${kind}`;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
  }

  function errorCard(err) {
    const hint = err && err.status === 401
      ? '<p>Cette action exige une clé API ou une session administrateur (<a href="/admin" data-link>console d’administration</a>).</p>'
      : '';
    return `<div class="c-card"><h2>Erreur</h2><p>${esc(err?.message || 'Erreur inconnue')}</p>${hint}</div>`;
  }

  async function refreshHealth() {
    try {
      const h = await api('/health');
      const footer = document.getElementById('footer-health');
      footer.className = `c-status c-status--${h.status === 'ok' ? 'ok' : h.status === 'degraded' ? 'degraded' : 'down'}`;
      footer.innerHTML = `<span class="c-status__dot"></span>Statut : ${esc(h.status.toUpperCase())}`
        + ` · Vault : ${h.vault.synced_at ? esc(h.vault.synced_at.slice(0, 19).replace('T', ' ')) : 'non sync'}`
        + ` · File attente : ${h.vault.pending_writes}`;

      const banner = document.getElementById('degraded-banner');
      if (h.status !== 'ok' || h.demo_data || h.unverified_legacy_data) {
        banner.hidden = false;
        document.getElementById('degraded-banner-text').textContent =
          (h.demo_data ? 'Données de démonstration présentes : chiffres fictifs, ne pas utiliser pour une décision réelle. ' : '')
          + (h.unverified_legacy_data ? 'Provenance historique incertaine : revue humaine requise. ' : '')
          + (h.status !== 'ok' ? `Données partielles — mode ${h.status.toUpperCase()}`
            + ` · Sources indisponibles : ${((h.sources?.sourcesDown || []).join(', ') || 'aucune')}`
            + ` · Dernière synchro vault : ${h.vault.synced_at || 'inconnue'}` : '');
      } else {
        banner.hidden = true;
      }
      return h;
    } catch (err) {
      const footer = document.getElementById('footer-health');
      footer.className = 'c-status c-status--down';
      footer.innerHTML = `<span class="c-status__dot"></span>API indisponible : ${esc(err.message)}`;
      return null;
    }
  }

  /** Rendu Markdown minimal et sûr (échappement systématique avant toute transformation). */
  function renderMarkdown(md) {
    const inline = (t) => esc(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
    const out = [];
    let inList = false;
    let inCode = false;
    let codeBuf = [];
    let para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };

    for (const line of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
      if (line.trim().startsWith('```')) {
        flushPara();
        closeList();
        if (inCode) {
          out.push(`<pre class="c-code">${esc(codeBuf.join('\n'))}</pre>`);
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushPara();
        closeList();
        const level = Math.min(6, heading[1].length + 1);
        out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
        continue;
      }
      const item = line.match(/^\s*[-*]\s+(.*)$/);
      if (item) {
        flushPara();
        if (!inList) { out.push('<ul>'); inList = true; }
        out.push(`<li>${inline(item[1])}</li>`);
        continue;
      }
      const quote = line.match(/^>\s?(.*)$/);
      if (quote) {
        flushPara();
        closeList();
        out.push(`<blockquote>${inline(quote[1])}</blockquote>`);
        continue;
      }
      if (!line.trim()) { flushPara(); closeList(); continue; }
      para.push(line.trim());
    }
    flushPara();
    closeList();
    if (inCode) out.push(`<pre class="c-code">${esc(codeBuf.join('\n'))}</pre>`);
    return out.join('\n');
  }

  function renderSvgChart(quotes, fc) {
    if (!quotes || quotes.length === 0) return '<p class="t-micro">Aucune série de cours.</p>';
    const ordered = [...quotes].reverse();
    const vals = ordered.map((q) => q.close);
    const all = [...vals, ...(fc ? [fc.p10, fc.p50, fc.p90] : [])];
    const minV = Math.min(...all) * 0.97;
    const maxV = Math.max(...all) * 1.03;
    const W = 680;
    const H = 260;
    const pL = 48;
    const pR = 20;
    const pT = 16;
    const pB = 26;
    const xEnd = fc ? pL + (W - pL - pR) * 0.72 : W - pR;
    const sx = (i) => pL + (i / Math.max(1, vals.length - 1)) * (xEnd - pL);
    const sy = (v) => pT + ((maxV - v) / Math.max(0.01, maxV - minV)) * (H - pT - pB);
    const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(' ');
    const mm = vals.map((_, i) => {
      const slice = vals.slice(Math.max(0, i - 19), i + 1);
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    });
    const mmPath = mm.map((v, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(' ');
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = minV + (i / 4) * (maxV - minV);
      const y = sy(v);
      grid += `<line x1="${pL}" y1="${y.toFixed(1)}" x2="${W - pR}" y2="${y.toFixed(1)}" stroke="var(--viz-grid)"/>`
        + `<text x="${pL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${v.toFixed(0)}</text>`;
    }
    let proj = '';
    if (fc) {
      const lx = sx(vals.length - 1);
      const ly = sy(vals[vals.length - 1]);
      proj = `<polygon points="${lx.toFixed(1)},${ly.toFixed(1)} ${W - pR},${sy(fc.p90).toFixed(1)} ${W - pR},${sy(fc.p10).toFixed(1)}" fill="var(--viz-band)" stroke="var(--accent-line)"/>`
        + `<line x1="${lx.toFixed(1)}" y1="${ly.toFixed(1)}" x2="${W - pR}" y2="${sy(fc.p50).toFixed(1)}" stroke="var(--accent)" stroke-width="2"/>`
        + `<line x1="${lx.toFixed(1)}" y1="${ly.toFixed(1)}" x2="${W - pR}" y2="${sy(fc.p10).toFixed(1)}" stroke="var(--down)" stroke-dasharray="5 4"/>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;" role="img" aria-label="Historique des cours, moyenne mobile 20 séances et bande de prévision P10–P90">`
      + grid + proj
      + `<path d="${mmPath}" fill="none" stroke="var(--info)" stroke-width="1.2" stroke-dasharray="3 3"/>`
      + `<path d="${path}" fill="none" stroke="var(--text-hi)" stroke-width="1.8"/>`
      + `<text x="${pL}" y="${H - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${esc(ordered[0].date)}</text>`
      + `<text x="${xEnd.toFixed(1)}" y="${H - 6}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">${esc(ordered[ordered.length - 1].date)}</text>`
      + '</svg>';
  }

  const reviewChip = (f) => (f && f.review_flagged === 1 ? ' <span class="c-chip c-chip--warn" title="Revue humaine demandée">À revoir</span>' : '');
  const pageHeader = (kicker, title, actions = '') => `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
      <div><span class="t-micro">${kicker}</span><h1>${title}</h1></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">${actions}</div>
    </div>`;

  // ---------------------------------------------------------------------------
  // Vue globale & analyses
  // ---------------------------------------------------------------------------
  async function renderDashboard() {
    const [overview, health] = await Promise.all([api('/api/v1/overview'), refreshHealth()]);
    const sc = overview.scorecard;
    root.innerHTML = `
      <div style="display:grid;gap:24px;">
        ${pageHeader('Terminal autonome · SQLite + Obsidian Vault', 'Vue d’ensemble Méridien', `
          <a href="/analyses/AIR.PA" data-link class="c-btn c-btn--primary c-btn--sm">Ouvrir AIR.PA</a>
          <a href="/rapports" data-link class="c-btn c-btn--ghost c-btn--sm">Rapport hebdo</a>`)}

        <section class="c-hero3d" aria-label="Méridien — globe de données">
          <div class="c-hero3d__scene" aria-hidden="true">
            <div class="c-hero3d__globe">
              <span class="c-hero3d__ring c-hero3d__ring--y-0"></span>
              <span class="c-hero3d__ring c-hero3d__ring--y-45"></span>
              <span class="c-hero3d__ring c-hero3d__ring--y-90"></span>
              <span class="c-hero3d__ring c-hero3d__ring--y-135"></span>
              <span class="c-hero3d__ring c-hero3d__ring--x"></span>
              <span class="c-hero3d__meridian c-hero3d__meridian--a"></span>
              <span class="c-hero3d__meridian c-hero3d__meridian--b"></span>
              <span class="c-hero3d__core"></span>
              <span class="c-hero3d__orbit"><i></i></span>
            </div>
          </div>
          <div class="c-hero3d__body">
            <div class="c-card__label">Terminal en ligne</div>
            <h2 class="c-hero3d__title">Chaque couche de données converge vers une décision.</h2>
            <p class="t-micro" style="margin:0;">Fondamentaux, dividendes, macro, actualités et signaux de marché consolidés dans un même référentiel, avec mémoire Obsidian et calibration continue.</p>
          </div>
        </section>

        <div class="c-grid-4">
          <article class="c-card"><div class="c-card__label">Prévisions résolues</div><div class="c-card__value">${sc.n_resolved}</div><div class="t-micro">Ouvertes : ${sc.n_open} · Attestées : ${sc.n_verified} · Exclues : ${sc.n_unverified}</div></article>
          <article class="c-card"><div class="c-card__label">Direction correcte</div><div class="c-card__value t-up">${sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missing}</div><div class="t-micro">Couverture P10–P90 : ${sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : 'N/A'}</div></article>
          <article class="c-card"><div class="c-card__label">Brier score moyen</div><div class="c-card__value t-accent">${sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missing}</div><div class="t-micro">Cible contractuelle &lt; 0,22</div></article>
          <article class="c-card"><div class="c-card__label">Sociétés &amp; Vault</div><div class="c-card__value">${overview.companies.length}</div><div class="t-micro">Intégrité vault : ${esc(health?.vault?.integrity || 'ok')}</div></article>
        </div>

        <div class="c-asym">
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Ticker</th><th>Société</th><th>Secteur</th><th class="is-num">Cours</th><th class="is-num">Cible P50</th><th>Reco</th></tr></thead>
              <tbody>
                ${overview.companies.map((c) => `<tr>
                  <td class="t-mono"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                  <td>${esc(c.name)}</td>
                  <td style="color:var(--text-low);">${esc(c.sector)}</td>
                  <td class="is-num">${c.latest_close !== null ? `${fmt(c.latest_close)} ${esc(c.currency)}<br><span class="t-micro">${esc(c.latest_date || 'Date inconnue')} · ${esc(c.latest_source || 'Source inconnue')} · ${c.latest_close_verified ? 'clôture attestée' : 'clôture non attestée'}</span>` : missing}</td>
                  <td class="is-num t-accent">${c.latest_p50 !== null ? `${fmt(c.latest_p50)} ${esc(c.currency)}` : missing}</td>
                  <td>${c.latest_action ? `<span class="c-chip c-chip--estimation">${esc(c.latest_action)}</span>` : missing}${c.latest_review_flagged ? ' <span class="c-chip c-chip--warn">À revoir</span>' : ''}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="c-card">
            <div class="c-card__label">Prochains dividendes (3 dates)</div>
            ${overview.upcoming_dividends.slice(0, 5).map((d) => `
              <div style="padding:10px;background:var(--bg-void);border:1px solid var(--line-subtle);border-radius:6px;display:grid;gap:4px;">
                <div style="display:flex;justify-content:space-between;"><strong class="t-mono">${esc(d.ticker)}</strong><span class="t-mono t-accent">${fmt(d.amount)} ${esc(d.currency)} (${d.yield_pct ? `${fmt(d.yield_pct)} %` : 'N/A'})</span></div>
                <div class="t-micro">Annonce ${esc(d.announce_date || 'N/A')} · Ex ${esc(d.ex_date || 'N/A')} · Versement ${esc(d.pay_date || 'N/A')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>`;

    // L'écran de démarrage s'efface dès que le tableau de bord est rendu
    // (pas de délai artificiel : il disparaît dès que le contenu est prêt).
    const splash = document.getElementById('app-splash');
    if (splash) {
      splash.classList.add('is-hidden');
      splash.addEventListener('transitionend', () => splash.remove(), { once: true });
    }
  }

  async function renderAnalyses() {
    const overview = await api('/api/v1/overview');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(`Univers suivi · ${overview.companies.length} valeurs`, 'Analyses par société', '<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">Lire la méthode</a>')}
        <p>Chaque fiche déclenche le pipeline en 5 étages : lecture obligatoire du vault, 7 couches pondérées, prévision P10–P90, recommandation datée et persistance en base puis dans Obsidian.</p>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Ticker</th><th>Société</th><th>Secteur</th><th>Pays</th><th class="is-num">Cours</th><th class="is-num">P50</th><th>Recommandation</th><th>Revue</th><th></th></tr></thead>
            <tbody>
              ${overview.companies.map((c) => `<tr>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                <td>${esc(c.name)}<br><span class="t-micro">${esc(c.isin || 'ISIN manquant')}</span></td>
                <td style="color:var(--text-low);">${esc(c.sector)}</td>
                <td class="t-mono">${esc(c.country || '—')}</td>
                <td class="is-num">${c.latest_close !== null ? `${fmt(c.latest_close)} ${esc(c.currency)}<br><span class="t-micro">${esc(c.latest_date || 'Date inconnue')} · ${esc(c.latest_source || 'Source inconnue')} · ${c.latest_close_verified ? 'clôture attestée' : 'clôture non attestée'}</span>` : missing}</td>
                <td class="is-num t-accent">${c.latest_p50 !== null ? `${fmt(c.latest_p50)} ${esc(c.currency)}` : missing}</td>
                <td>${c.latest_action ? `<span class="c-chip c-chip--estimation">${esc(c.latest_action)}</span>` : missing}</td>
                <td>${c.latest_review_flagged ? '<span class="c-chip c-chip--warn">À revoir</span>' : '<span class="t-micro">—</span>'}</td>
                <td class="is-num"><a class="c-btn c-btn--ghost c-btn--sm" href="/analyses/${encodeURIComponent(c.ticker)}" data-link>Ouvrir</a></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  async function renderCompany(ticker) {
    const data = await api(`/api/v1/companies/${encodeURIComponent(ticker)}`);
    const c = data.company;
    const fc = data.forecasts[0] || null;
    const rec = data.recommendations[0] || null;
    const div = data.dividends[0] || null;
    const earn = data.earnings[0] || null;
    const args = rec ? parseJson(rec.arguments_json, []) : [];
    const risks = rec ? parseJson(rec.risks_json, []) : [];
    const invs = fc ? parseJson(fc.invalidation_json, []) : [];

    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
          <div>
            <span class="t-micro">${esc(c.sector)} · ISIN ${esc(c.isin || 'N/A')} · Vault notes liées : ${data.vault_context.total_related_notes}</span>
            <h1>${esc(c.ticker)} — ${esc(c.name)}</h1>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <span><span class="t-num" style="font-size:1.5rem;font-weight:600;">${data.quotes[0] ? `${fmt(data.quotes[0].close)} ${esc(c.currency)}` : missing}</span>${data.quotes[0] ? `<br><span class="t-micro">${esc(data.quotes[0].date)} · ${esc(data.quotes[0].source)} · ${data.quotes[0].close_verified ? 'clôture attestée' : 'clôture non attestée'}</span>` : ''}</span>
            ${rec ? `<span class="c-chip c-chip--estimation">${esc(rec.action)} · ${fmt(rec.conviction)}</span>` : ''}
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="run-analysis-btn">Relancer l’analyse (Vault + 7 couches)</button>
          </div>
        </div>

        <div class="c-asym">
          <div class="c-card">
            <div class="c-card__label">Historique + MM20 + Bande P10–P90 <span class="t-accent">${fc ? `Horizon ${esc(fc.horizon)}` : ''}</span></div>
            ${renderSvgChart(data.quotes, fc)}
            <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;padding-top:10px;border-top:1px solid var(--line-subtle);">
              <div><div class="t-micro">Dividende (${esc(div?.status || 'statut inconnu')})</div><div class="t-num">${div ? `${fmt(div.amount)} ${esc(div.currency)}` : missing}</div></div>
              <div><div class="t-micro">Date d’annonce</div><div class="t-num">${esc(div?.announce_date || 'N/A')}</div></div>
              <div><div class="t-micro">Détachement (ex)</div><div class="t-num t-accent">${esc(div?.ex_date || 'N/A')}</div></div>
              <div><div class="t-micro">Versement</div><div class="t-num t-up">${esc(div?.pay_date || 'N/A')}</div></div>
            </div>
          </div>

          <div style="display:grid;gap:14px;">
            <div class="c-card">
              <div class="c-card__label">Prévision &amp; Invalidation ${fc?.degraded ? '<span class="c-chip c-chip--warn">Dégradée</span>' : ''}${reviewChip(fc)}</div>
              ${fc ? `
                <div class="c-grid-3">
                  <div><div class="t-micro">P10</div><div class="t-num t-down">${fmt(fc.p10)} €</div></div>
                  <div><div class="t-micro">P50 (${fc.expected_return_pct}%)</div><div class="t-num t-accent">${fmt(fc.p50)} €</div></div>
                  <div><div class="t-micro">P90</div><div class="t-num t-up">${fmt(fc.p90)} €</div></div>
                </div>
                <div style="font-size:13px;color:var(--text-mid);">${invs.map((i) => `<div>• <strong>Invalidation :</strong> ${esc(i.condition)}</div>`).join('')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="review-toggle-btn">${fc.review_flagged === 1 ? 'Lever le drapeau de revue' : 'Demander une revue humaine'}</button>
                </div>
              ` : missing}
            </div>

            <div class="c-card">
              <div class="c-card__label">Arguments épistémiques</div>
              ${args.map((a) => `<div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;"><span class="c-chip c-chip--${a.tag === 'FAIT' ? 'fait' : a.tag === 'ESTIMATION' ? 'estimation' : 'hypothese'}">${esc(a.tag)}</span><span>${esc(a.text)}</span></div>`).join('') || missing}
            </div>
          </div>
        </div>

        <div class="c-grid-3">
          <div class="c-card">
            <div class="c-card__label">Fondamentaux (${esc(earn?.period || 'N/A')})</div>
            <div style="font-size:13px;display:grid;gap:6px;">
              <div>CA : <strong class="t-num">${earn?.revenue ? `${fmt(earn.revenue / 1e9)} Md€` : missing}</strong></div>
              <div>FCF : <strong class="t-num">${earn?.fcf ? `${fmt(earn.fcf / 1e9)} Md€` : missing}</strong></div>
              <div>Marge EBIT : <strong class="t-num">${earn?.ebit_margin_pct !== null && earn?.ebit_margin_pct !== undefined ? `${fmt(earn.ebit_margin_pct, 1)} %` : missing}</strong></div>
              <div>PER : <strong class="t-num">${earn?.per ? `${fmt(earn.per, 1)}x` : missing}</strong></div>
              <p style="margin-top:6px;">${esc(earn?.guidance || '')}</p>
            </div>
          </div>
          <div class="c-card">
            <div class="c-card__label">Risques identifiés</div>
            ${risks.map((r) => `<div style="font-size:13px;"><strong>${esc(r.description)}</strong><br><span class="t-micro">Prob. ${Math.round((r.probability || 0) * 100)} % · Impact ${esc(r.impact)}</span></div>`).join('') || missing}
          </div>
          <div class="c-card">
            <div class="c-card__label">Enseignements Obsidian lus (${data.vault_context.lessons.length})</div>
            ${data.lessons.map((l) => `<div style="font-size:13px;"><span class="t-micro">${esc(l.date)} · ${esc(l.responsible_layer)}</span><p>${esc(l.description)}</p></div>`).join('') || '<p style="font-size:13px;">Aucune erreur significative archivée sur ce titre.</p>'}
          </div>
        </div>
      </div>`;

    document.getElementById('run-analysis-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Lecture vault & calcul…';
      try {
        await api(`/api/v1/companies/${encodeURIComponent(ticker)}/analyze`, { method: 'POST', body: JSON.stringify({ horizon: '3M' }) });
        notify('Analyse relancée et synchronisée dans le vault.', 'ok');
        await renderCompany(ticker);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Relancer l’analyse (Vault + 7 couches)';
      }
    });

    const reviewBtn = document.getElementById('review-toggle-btn');
    if (reviewBtn && fc) {
      reviewBtn.addEventListener('click', async () => {
        reviewBtn.disabled = true;
        try {
          await api(`/api/v1/forecasts/${encodeURIComponent(fc.id)}/review`, {
            method: 'POST',
            body: JSON.stringify({ flagged: fc.review_flagged !== 1, reason: 'Action depuis la fiche société' }),
          });
          notify(fc.review_flagged === 1 ? 'Drapeau de revue levé.' : 'Revue humaine demandée.', 'ok');
          await renderCompany(ticker);
        } catch (err) {
          notify(err.message, 'error');
          reviewBtn.disabled = false;
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Prévisions, recommandations, stratégies, calendrier, Discord, rapports, santé
  // ---------------------------------------------------------------------------
  async function renderPrevisions() {
    const data = await api('/api/v1/forecasts?limit=200');
    const sc = data.scorecard;
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>Prévisions &amp; Calibration</h1>
        <div class="c-grid-4">
          <div class="c-card"><div class="c-card__label">Résolues</div><div class="c-card__value">${sc.n_resolved}</div><div class="t-micro">Attestées : ${sc.n_verified} · Exclues : ${sc.n_unverified}</div></div>
          <div class="c-card"><div class="c-card__label">Hit rate</div><div class="c-card__value t-up">${sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missing}</div></div>
          <div class="c-card"><div class="c-card__label">Brier moyen</div><div class="c-card__value t-accent">${sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missing}</div></div>
          <div class="c-card"><div class="c-card__label">Couverture P10–P90</div><div class="c-card__value">${sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : missing}</div></div>
        </div>
        <div class="c-grid-3">
          <div class="c-card"><div class="c-card__label">Log-loss moyen</div><div class="c-card__value">${sc.log_loss_mean !== null && sc.log_loss_mean !== undefined ? fmt(sc.log_loss_mean, 3) : missing}</div><div class="t-micro">Plus bas = meilleur</div></div>
          <div class="c-card"><div class="c-card__label">Compétence Brier</div><div class="c-card__value">${sc.brier_skill_score !== null && sc.brier_skill_score !== undefined ? fmt(sc.brier_skill_score, 3) : missing}</div><div class="t-micro">Face au taux de base (0 = aucun apport)</div></div>
          <div class="c-card"><div class="c-card__label">Pinball P50</div><div class="c-card__value">${sc.interval_metrics?.pinball_p50 !== null && sc.interval_metrics?.pinball_p50 !== undefined ? fmt(sc.interval_metrics.pinball_p50, 3) : missing}</div><div class="t-micro">Perte normalisée au cours de référence</div></div>
        </div>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Émise le</th><th>Ticker</th><th>Horizon</th><th class="is-num">Réf.</th><th class="is-num">P50</th><th>Modèle</th><th class="is-num">Réalisé</th><th class="is-num">Erreur %</th><th class="is-num">Brier</th><th>Statut</th></tr></thead>
            <tbody>
              ${data.forecasts.map((f) => `<tr>
                <td class="t-mono">${esc(String(f.issued_at).slice(0, 10))}</td>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(f.ticker)}" data-link style="color:var(--accent);">${esc(f.ticker)}</a></td>
                <td class="t-mono">${esc(f.horizon)}</td>
                <td class="is-num">${fmt(f.reference_price)}</td>
                <td class="is-num t-accent">${fmt(f.p50)}</td>
                <td class="t-micro">${f.model ? `${esc(String(f.model.version || '—'))} · ν ${f.model.degrees_of_freedom ?? '—'} · ${esc(String(f.model.calibration_scope || '—'))}` : '—'}</td>
                <td class="is-num">${f.outcome_price !== null ? `${fmt(f.outcome_price)}<br><span class="t-micro">${f.outcome_verified ? 'attesté' : 'non vérifié ou démo'}</span>` : missing}</td>
                <td class="is-num">${f.error_pct !== null ? `${fmt(f.error_pct, 1)} %` : '—'}</td>
                <td class="is-num">${f.outcome_verified && f.brier !== null ? fmt(f.brier, 3) : '—'}</td>
                <td><span class="c-chip ${f.status === 'open' ? 'c-chip--estimation' : 'c-chip--fait'}">${esc(f.status)}</span>${reviewChip(f)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="t-micro">${data.pagination.total} prévisions · ${data.pagination.limit} affichées (pagination : ?limit=&amp;offset=)</p>
      </div>`;
  }

  async function renderRecommendations() {
    const data = await api('/api/v1/recommendations?limit=200');
    const groups = { acheter: [], conserver: [], vendre: [], surveiller: [] };
    for (const r of data.recommendations) (groups[r.action] || groups.conserver).push(r);
    const col = (title, items, cls) => `
      <div style="display:grid;gap:12px;align-content:start;">
        <div class="t-micro ${cls}">${title} (${items.length})</div>
        ${items.map((r) => `
          <article class="c-card">
            <div class="c-card__label"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link style="color:var(--accent);text-decoration:none;">${esc(r.ticker)}</a><span>Conviction ${fmt(r.conviction)}</span></div>
            <p style="font-size:13.5px;color:var(--text-hi);">${esc(r.thesis)}</p>
            <div class="t-micro">Invalidation : ${esc(r.invalidation_level)}</div>
            <div class="t-micro">Revue obligatoire : ${esc(r.review_date)}</div>
          </article>`).join('') || '<div class="c-card"><span class="t-micro">Aucune ligne</span></div>'}
      </div>`;
    root.innerHTML = `<div style="display:grid;gap:20px;"><h1>Recommandations datées</h1><div class="c-grid-3">${col('Acheter', groups.acheter, 't-up')}${col('Conserver / Surveiller', [...groups.conserver, ...groups.surveiller], 't-accent')}${col('Vendre', groups.vendre, 't-down')}</div></div>`;
  }

  async function renderStrategies() {
    const data = await api('/api/v1/strategies');
    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        ${pageHeader('Utilisateur &amp; propositions automatiques', 'Stratégies d’investissement')}
        <p class="t-micro">Les reconstitutions utilisent les cours disponibles et l’allocation actuelle : elles sont rétrospectives, hors dividendes et frais, et ne constituent pas une validation prédictive. Les anciennes simulations sont signalées.</p>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Stratégie</th><th>Auteur</th><th>Statut</th><th class="is-num">CAGR</th><th class="is-num">Volatilité</th><th class="is-num">Sharpe</th><th class="is-num">Max DD</th><th class="is-num">Div.</th></tr></thead>
            <tbody>
              ${data.strategies.map((s) => `<tr>
                <td><strong>${esc(s.name)}</strong><br><span class="t-micro">${esc(s.methodology?.label || 'Donnée manquante')} · ${esc(s.period || 'Période inconnue')}${s.methodology?.demo_data ? ' · Données de démonstration' : ''}${s.methodology?.selection_unverified_data ? ' · Provenance à vérifier' : ''}${s.methodology?.selection_missing_volatility?.length ? ' · Risque de sélection non vérifié' : ''}</span><br><span class="t-micro">${esc(String(s.thesis || '').slice(0, 90))}</span></td>
                <td><span class="c-chip ${s.author === 'engine' ? 'c-chip--estimation' : 'c-chip--fait'}">${esc(s.author)}</span></td>
                <td class="t-mono">${esc(s.status)}</td>
                <td class="is-num t-up">${s.cagr !== null ? `${fmt(s.cagr, 1)} %` : missing}</td>
                <td class="is-num">${s.volatility !== null ? `${fmt(s.volatility, 1)} %` : missing}</td>
                <td class="is-num t-accent">${s.sharpe !== null ? fmt(s.sharpe, 2) : missing}</td>
                <td class="is-num t-down">${s.max_drawdown !== null ? `${fmt(s.max_drawdown, 1)} %` : missing}</td>
                <td class="is-num">${s.dividend_yield !== null ? `${fmt(s.dividend_yield, 1)} %` : missing}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <form class="c-card" id="live-strat-form">
          <div class="c-card__label">Générer une nouvelle stratégie (enregistrée en DB + Obsidian)</div>
          <div class="c-grid-4">
            <div class="c-field"><label for="ls-name">Nom (optionnel)</label><input id="ls-name" placeholder="Ex : Europe Cash-Flow 2027"></div>
            <div class="c-field"><label for="ls-risk">Risque</label><select id="ls-risk"><option value="faible">Faible</option><option value="moderee" selected>Modérée</option><option value="elevee">Élevée</option></select></div>
            <div class="c-field"><label for="ls-dd">Drawdown max (%)</label><input id="ls-dd" type="number" min="5" max="35" value="15"></div>
            <div class="c-field"><label for="ls-yield">Part dividendes (%)</label><input id="ls-yield" type="number" min="0" max="100" value="50"></div>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="c-btn c-btn--primary c-btn--sm">Générer &amp; persister dans le vault</button>
          </div>
        </form>
      </div>`;

    document.getElementById('live-strat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/strategies/propose', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ls-name').value || null,
            risk_level: document.getElementById('ls-risk').value,
            max_drawdown_pct: num(document.getElementById('ls-dd').value),
            yield_ratio: num(document.getElementById('ls-yield').value),
          }),
        });
        notify('Stratégie proposée et écrite dans le vault.', 'ok');
        await renderStrategies();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function renderCalendar() {
    const data = await api('/api/v1/calendar');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>Calendrier boursier enrichi</h1>
        <p>Annonces de dividendes, dates de détachement (ex-dividende), dates de versement, montants et publications trimestrielles.</p>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Ticker</th><th>Exercice / Type</th><th class="is-num">Montant</th><th class="is-num">Rendement</th><th>Annonce</th><th>Détachement (Ex)</th><th>Versement</th></tr></thead>
            <tbody>
              ${data.dividends.map((d) => `<tr>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link style="color:var(--accent);">${esc(d.ticker)}</a></td>
                <td>FY${d.fiscal_year} · ${esc(d.label)}</td>
                <td class="is-num">${fmt(d.amount)} ${esc(d.currency)}</td>
                <td class="is-num">${d.yield_pct ? `${fmt(d.yield_pct)} %` : missing}</td>
                <td class="t-mono">${esc(d.announce_date || 'N/A')}</td>
                <td class="t-mono t-accent">${esc(d.ex_date || 'N/A')}</td>
                <td class="t-mono t-up">${esc(d.pay_date || 'N/A')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">Publications de résultats</div>
            ${data.earnings.map((e) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span class="t-mono">${esc(e.ticker)} · ${esc(e.period)}</span><span class="t-mono t-accent">${esc(e.date_publication)}</span></div>`).join('') || missing}
          </div>
          <div class="c-card">
            <div class="c-card__label">Signaux macro</div>
            ${data.macro.map((m) => `<div style="font-size:13px;"><span class="t-micro">${esc(m.date)} · sévérité ${esc(m.severity)}</span><p>${esc(m.title)}</p></div>`).join('') || missing}
          </div>
        </div>
      </div>`;
  }

  async function renderDiscord() {
    const data = await api('/api/v1/discord');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>Observatoire Discord — Fiabilité mesurée</h1>
        <p>Shrinkage bayésien (α = 20). Aucun contributeur n’est pondéré ni présenté comme fiable avant n ≥ 20 prévisions résolues.</p>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Contributeur</th><th>Serveur</th><th class="is-num">Résolues (n)</th><th class="is-num">Hit rate</th><th class="is-num">p̂ bayésien</th><th class="is-num">Poids C7</th><th>Tier</th></tr></thead>
            <tbody>
              ${data.contributors.map((c) => `<tr>
                <td class="t-mono">${esc(c.handle)}</td>
                <td>${esc(c.server)}</td>
                <td class="is-num">${c.n_resolved}</td>
                <td class="is-num">${c.hit_rate !== null ? `${fmt(c.hit_rate * 100, 1)} %` : missing}</td>
                <td class="is-num t-accent">${fmt(c.shrunk_score, 3)}</td>
                <td class="is-num">${fmt(c.layer_weight, 3)}</td>
                <td><span class="c-chip ${c.n_resolved < 20 ? 'c-chip--warn' : c.reliability_tier === 'reliable' ? 'c-chip--up' : 'c-chip--fait'}">${c.n_resolved < 20 ? 'Échantillon insuffisant (n < 20)' : esc(c.reliability_tier)}</span></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">Sources déclarées</div>
            ${data.sources.map((s) => `<div style="font-size:13px;display:grid;gap:2px;">
              <strong>${esc(s.server)} · <span class="t-mono">${esc(s.channel)}</span></strong>
              <span class="t-micro">Mode : ${esc(s.access_mode)} · Dernière synchro : ${s.last_synced_at ? esc(dateTimeFr(s.last_synced_at)) : 'jamais'}${s.channel_id ? ` · Canal ${esc(s.channel_id)}` : ''}</span>
            </div>`).join('') || missing}
            <p style="font-size:12.5px;">La synchronisation n’utilise que deux accès légitimes : un bot officiel (jeton <code>DISCORD_BOT_TOKEN</code>) ou un export JSON autorisé (<code>DISCORD_EXPORT_PATH</code>). Sans configuration, aucune donnée n’est lue.</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">Derniers signaux ingérés</div>
            ${data.forecasts.slice(0, 8).map((f) => `<div style="font-size:13px;display:grid;gap:2px;">
              <span class="t-micro">${esc(f.posted_at)} · ${esc(f.author)} · ${esc(f.source_slug)}</span>
              <span>${esc(f.ticker || '—')} ${esc(f.direction || '')} · réf. ${fmt(f.reference_price)} · cible ${fmt(f.target_price)} · <span class="t-mono">${esc(f.status)}</span></span>
            </div>`).join('') || '<p style="font-size:13px;">Aucun signal.</p>'}
          </div>
        </div>
      </div>`;
  }

  async function renderReports() {
    const data = await api('/api/v1/reports');
    const latest = data.reports[0] || null;
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
          <div><span class="t-micro">Validateur anti-banalité actif (min 1200 mots · 9 sections)</span><h1>Rapports hebdomadaires</h1></div>
          <button type="button" class="c-btn c-btn--primary c-btn--sm" id="gen-rep-btn">Générer le rapport de la semaine</button>
        </div>
        ${latest ? `
          <div class="c-card">
            <div class="c-card__label"><span>${esc(latest.week_iso)} · ${latest.word_count} mots · statut : ${esc(latest.status)}</span>
              <a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/reports/${encodeURIComponent(latest.week_iso)}/markdown" download="RAPPORT--${esc(latest.week_iso)}.md">Télécharger .md</a>
            </div>
            <pre class="c-code">${esc(latest.markdown)}</pre>
          </div>` : '<p>Aucun rapport généré.</p>'}
        ${data.reports.length > 1 ? `<div class="c-card"><div class="c-card__label">Historique</div>${data.reports.map((r) => `<div style="font-size:13px;display:flex;justify-content:space-between;"><span class="t-mono">${esc(r.week_iso)}</span><span>${r.word_count} mots · ${esc(r.status)} · <a href="/api/v1/reports/${encodeURIComponent(r.week_iso)}/markdown" download style="color:var(--accent);">.md</a></span></div>`).join('')}</div>` : ''}
      </div>`;
    document.getElementById('gen-rep-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await api('/api/v1/reports/generate', { method: 'POST', body: '{}' });
        notify('Rapport généré et validé.', 'ok');
        await renderReports();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  async function renderStatus() {
    const h = await refreshHealth();
    if (!h) throw new Error('API indisponible');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <h1>Santé, Jobs &amp; Intégrité Vault</h1>
        <div class="c-grid-3">
          <div class="c-card"><div class="c-card__label">Statut global</div><div class="c-card__value">${esc(h.status.toUpperCase())}</div><div class="t-micro">Version ${esc(h.version)} · DB : ${esc(h.db)}</div></div>
          <div class="c-card"><div class="c-card__label">Vault Obsidian</div><div class="c-card__value">${esc(h.vault.integrity)}</div><div class="t-micro">File persistante : ${h.vault.pending_writes} · Mode : ${esc(h.vault.mode)}</div></div>
          <div class="c-card"><div class="c-card__label">Sources externes</div><div class="c-card__value">${esc(h.sources.overall)}</div><div class="t-micro">HS : ${(h.sources.sourcesDown || []).join(', ') || 'aucune'}</div></div>
        </div>
        <div class="c-table-wrap">
          <table class="c-table">
            <thead><tr><th>Job</th><th>Fenêtre</th><th>Dernier statut</th><th class="is-num">Lignes</th><th>Dernière fin</th><th>Erreur</th></tr></thead>
            <tbody>
              ${Object.entries(h.jobs).map(([name, j]) => `<tr>
                <td class="t-mono">${esc(name)}</td>
                <td>${esc(j.window)}</td>
                <td><span class="c-chip ${j.last_status === 'ok' ? 'c-chip--up' : j.last_status === 'failed' ? 'c-chip--down' : 'c-chip--fait'}">${esc(j.last_status)}</span></td>
                <td class="is-num">${j.last_rows}</td>
                <td class="t-mono">${esc(j.last_ended_at || '—')}</td>
                <td style="font-size:12px;color:var(--text-low);">${esc(j.last_error || '—')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Journal
  // ---------------------------------------------------------------------------
  async function renderJournal() {
    const data = await api('/api/v1/journal');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader('Notes d’analyse · DB + vault', 'Journal', '<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">Méthode</a>')}
        <div class="c-grid-2">
          ${data.posts.map((p) => `
            <article class="c-card">
              <div class="c-card__label"><span>${esc(dateFr(p.published_at) || p.published_at)}</span><span>${esc(p.source || '')}</span></div>
              <h2><a href="/journal/${encodeURIComponent(p.slug)}" data-link style="color:var(--text-hi);text-decoration:none;">${esc(p.title)}</a></h2>
              <p>${esc(p.excerpt)}</p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">${(p.tags || []).map((t) => `<span class="c-chip c-chip--fait">${esc(t)}</span>`).join('')}</div>
            </article>`).join('') || '<p>Aucun article publié.</p>'}
        </div>
        <p class="t-micro">${data.pagination.total} article(s) · pagination : ?limit=&amp;offset=</p>
      </div>`;
  }

  async function renderJournalPost(slug) {
    const { post } = await api(`/api/v1/journal/${encodeURIComponent(slug)}`);
    root.innerHTML = `
      <article style="display:grid;gap:18px;max-width:78ch;">
        <div>
          <a href="/journal" data-link class="c-btn c-btn--ghost c-btn--sm">← Journal</a>
        </div>
        <header style="display:grid;gap:8px;">
          <span class="t-micro">${esc(dateFr(post.published_at) || post.published_at)} · ${esc(post.source || '')}</span>
          <h1>${esc(post.title)}</h1>
          <p>${esc(post.excerpt)}</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${(post.tags || []).map((t) => `<span class="c-chip c-chip--fait">${esc(t)}</span>`).join('')}</div>
        </header>
        <div class="c-card c-prose">${renderMarkdown(post.body_md)}</div>
      </article>`;
  }

  // ---------------------------------------------------------------------------
  // Méthode, accès, styleguide
  // ---------------------------------------------------------------------------
  function renderMethode() {
    root.innerHTML = `
      <div style="display:grid;gap:22px;max-width:92ch;">
        <h1>Méthode Méridien</h1>
        <p>Le moteur applique une chaîne de décision explicite et rejouable. Chaque étape produit des artefacts datés, persistés dans SQLite (vérité transactionnelle) puis dans le vault Obsidian (mémoire durable et graphe).</p>

        <section class="c-card">
          <div class="c-card__label">Pipeline en 5 étages</div>
          <ol style="margin:0;padding-left:20px;display:grid;gap:6px;color:var(--text-mid);">
            <li><strong>INGEST</strong> — cours (2 sources), actualités (3 flux), dividendes, résultats, signaux Discord autorisés.</li>
            <li><strong>CONTEXT</strong> — lecture obligatoire du vault : analyses récentes, recommandations ouvertes, prévisions, leçons.</li>
            <li><strong>ANALYZE</strong> — 7 couches pondérées, chacune étiquetée FAIT / ESTIMATION / HYPOTHÈSE.</li>
            <li><strong>FORECAST</strong> — bande P10–P50–P90, conditions d’invalidation, confiance bornée [0,35 ; 0,85].</li>
            <li><strong>PERSIST</strong> — écriture idempotente en base puis dans le vault ; mise en file si le vault est indisponible.</li>
          </ol>
        </section>

        <section class="c-card">
          <div class="c-card__label">Les 7 couches (régime neutre)</div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Couche</th><th class="is-num">Poids</th><th class="is-num">Demi-vie (jours)</th><th>Rôle</th></tr></thead>
              <tbody>
                <tr><td>Fondamentaux</td><td class="is-num">25 %</td><td class="is-num">90</td><td>Résultats, flux de trésorerie, bilan</td></tr>
                <tr><td>Dividendes</td><td class="is-num">12 %</td><td class="is-num">180</td><td>Montant, détachement, couverture</td></tr>
                <tr><td>Macro</td><td class="is-num">15 %</td><td class="is-num">60</td><td>Taux, inflation, énergie</td></tr>
                <tr><td>Actualités</td><td class="is-num">15 %</td><td class="is-num">21</td><td>Flux RSS, sentiment, impact</td></tr>
                <tr><td>Politique</td><td class="is-num">10 %</td><td class="is-num">120</td><td>Réglementation, sanctions, tarifs</td></tr>
                <tr><td>Secteur</td><td class="is-num">13 %</td><td class="is-num">90</td><td>Positionnement relatif</td></tr>
                <tr><td>Discord</td><td class="is-num">10 %</td><td class="is-num">14</td><td>Signaux contributeurs, shrinkage bayésien</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">Calibration</div>
            <p>Chaque prévision résolue produit une erreur, un Brier score et, si l’écart dépasse 10 %, une leçon archivée. La recalibration des poids exige au moins 30 prévisions résolues dans le régime courant et reste bornée à ±0,03 par cycle dans [0,05 ; 0,35].</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">Modèle prévisionnel v2</div>
            <p>Distribution de Student-t à queues épaisses sur rendements logarithmiques, volatilité EWMA mêlée au long terme et à un estimateur robuste, degrés de liberté amortis par l’agrégation d’horizon. La confiance combine la qualité des données et la probabilité directionnelle de la distribution, puis une calibration de Platt estimée uniquement sur des résultats attestés déjà résolus. Les intervalles P10–P90 sont corrigés par une échelle empirique bornée, conditionnée au régime de volatilité.</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">Garde-fous Discord</div>
            <p>Score shrunk p̂ = (k + 20 × 0,5) / (n + 20). Aucun contributeur n’est pondéré avant n ≥ 20 résolutions, le poids individuel est plafonné à 0,40, et une contribution Discord supérieure à 35 % sans couche dure la corroborant rétrograde l’action en « surveiller ».</p>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Allocation hiérarchique du risque</div>
          <p>Les portefeuilles combinent une parité de risque hiérarchique (HRP) sur covariance rétrécie et dates strictement communes, une inclinaison modérée par score multifactoriel et des plafonds de position et de secteur appliqués par projections alternées. Les contributions au risque, le nombre effectif de paris et les résidus de contraintes sont exposés ; aucune volatilité cible n’est maquillée par un levier fictif.</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">Mémoire Obsidian</div>
          <p>Les notes distinguent un bloc AUTO (réécrit par le moteur) et un bloc HUMAN (jamais modifié). Une divergence sur le bloc AUTO crée une note de conflit sans perte. Un vault verrouillé ou injoignable place l’écriture en file persistante, rejouée au retour du service.</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">Données manquantes</div>
          <p>Une donnée absente reste affichée comme manquante : elle n’est jamais remplacée par une estimation silencieuse.</p>
        </section>
      </div>`;
  }

  async function renderAcces() {
    root.innerHTML = `
      <div style="display:grid;gap:20px;max-width:72ch;">
        <h1>Demander un accès</h1>
        <p>Les accès en lecture sont ouverts. Les écritures (analyses, résolutions, rapports, journal) exigent une clé API scoppée, délivrée après validation d’une demande par l’administrateur.</p>
        <form class="c-card" id="access-form" novalidate>
          <div class="c-card__label">Formulaire de demande</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-prenom">Prénom *</label><input id="ac-prenom" name="prenom" autocomplete="given-name" required></div>
            <div class="c-field"><label for="ac-nom">Nom *</label><input id="ac-nom" name="nom" autocomplete="family-name" required></div>
          </div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-email">E-mail *</label><input id="ac-email" name="email" type="email" autocomplete="email" required></div>
            <div class="c-field"><label for="ac-tel">Téléphone (optionnel)</label><input id="ac-tel" name="telephone" type="tel" autocomplete="tel"></div>
          </div>
          <div class="c-field"><label for="ac-profil">Profil *</label><select id="ac-profil" name="profil" required><option value="">Choisir…</option><option value="particulier">Particulier</option><option value="professionnel">Professionnel</option><option value="institutionnel">Institutionnel</option><option value="presse">Presse / recherche</option></select></div>
          <div class="c-field"><label for="ac-objectif">Objectif *</label><textarea id="ac-objectif" name="objectif" rows="3" maxlength="240" required placeholder="Ex. : suivi d’actions européennes à dividendes sur 3 ans"></textarea></div>
          <div class="c-field c-honeypot" aria-hidden="true"><label for="ac-company">Société (laisser vide)</label><input id="ac-company" name="_company" tabindex="-1" autocomplete="off"></div>
          <label style="display:flex;gap:10px;align-items:flex-start;font-size:13px;"><input id="ac-rgpd" type="checkbox" required> <span>J’accepte que ces informations soient utilisées pour traiter ma demande d’accès (RGPD). *</span></label>
          <div style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="submit" class="c-btn c-btn--primary" id="ac-submit">Envoyer la demande</button>
          </div>
          <div id="ac-result" role="status" aria-live="polite"></div>
        </form>
      </div>`;

    const form = document.getElementById('access-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const result = document.getElementById('ac-result');
      const submit = document.getElementById('ac-submit');
      const payload = {
        prenom: document.getElementById('ac-prenom').value.trim(),
        nom: document.getElementById('ac-nom').value.trim(),
        email: document.getElementById('ac-email').value.trim(),
        telephone: document.getElementById('ac-tel').value.trim() || null,
        profil: document.getElementById('ac-profil').value,
        objectif: document.getElementById('ac-objectif').value.trim(),
        rgpd: document.getElementById('ac-rgpd').checked,
        _company: document.getElementById('ac-company').value,
      };
      submit.disabled = true;
      try {
        const res = await api('/api/v1/access-requests', { method: 'POST', body: JSON.stringify(payload) });
        result.innerHTML = `<div class="c-card" style="border-color:var(--accent-line);"><div class="c-card__label">Demande enregistrée</div><p>Référence : <strong class="t-mono t-accent">${esc(res.reference)}</strong> · statut : ${esc(res.status)}. Conservez cette référence : elle sera demandée lors de la validation.</p></div>`;
        form.reset();
      } catch (err) {
        result.innerHTML = `<p class="t-down">${esc(err.message)}</p>`;
      } finally {
        submit.disabled = false;
      }
    });
  }

  function renderStyleguide() {
    const swatch = (name, value) => `<div style="display:grid;gap:6px;"><div style="height:56px;border-radius:6px;border:1px solid var(--line-base);background:${value};"></div><span class="t-micro">${name}</span><code style="font-size:11px;color:var(--text-low);">${value}</code></div>`;
    root.innerHTML = `
      <div style="display:grid;gap:26px;">
        <h1>Styleguide</h1>
        <p>Composants du terminal. Contraste WCAG AA vérifié, focus visible, respect de <code>prefers-reduced-motion</code>, aucune ressource externe.</p>

        <section class="c-card">
          <div class="c-card__label">Couleurs (thème sombre)</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;">
            ${swatch('Fond', 'var(--bg-base)')}
            ${swatch('Élévation 1', 'var(--bg-elev-1)')}
            ${swatch('Élévation 2', 'var(--bg-elev-2)')}
            ${swatch('Texte principal', 'var(--text-hi)')}
            ${swatch('Texte secondaire', 'var(--text-mid)')}
            ${swatch('Accent', 'var(--accent)')}
            ${swatch('Hausse', 'var(--up)')}
            ${swatch('Baisse', 'var(--down)')}
            ${swatch('Alerte', 'var(--warn)')}
            ${swatch('Info', 'var(--info)')}
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Typographie</div>
          <h1>Titre de niveau 1</h1>
          <h2>Titre de niveau 2</h2>
          <h3>Titre de niveau 3</h3>
          <p>Texte courant — les chiffres utilisent une police à chasse fixe avec chiffres tabulaires : <span class="t-num">1 234,56 €</span>.</p>
          <span class="t-micro">Micro-texte · étiquettes</span>
        </section>

        <section class="c-card">
          <div class="c-card__label">Boutons</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="c-btn c-btn--primary">Action principale</button>
            <button type="button" class="c-btn c-btn--ghost">Action secondaire</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm">Petit bouton</button>
            <button type="button" class="c-btn c-btn--primary" disabled>Désactivé</button>
            <a href="/styleguide" data-link class="c-btn c-btn--ghost c-btn--sm">Lien interne</a>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Étiquettes épistémiques &amp; statuts</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="c-chip c-chip--fait">FAIT</span>
            <span class="c-chip c-chip--estimation">ESTIMATION</span>
            <span class="c-chip c-chip--hypothese">HYPOTHÈSE</span>
            <span class="c-chip c-chip--up">Hausse</span>
            <span class="c-chip c-chip--down">Baisse</span>
            <span class="c-chip c-chip--warn">À revoir</span>
            ${missing}
          </div>
          <div style="display:flex;gap:16px;flex-wrap:wrap;">
            <span class="c-status c-status--ok"><span class="c-status__dot"></span>Opérationnel</span>
            <span class="c-status c-status--degraded"><span class="c-status__dot"></span>Dégradé</span>
            <span class="c-status c-status--down"><span class="c-status__dot"></span>Indisponible</span>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Champs de formulaire</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="sg-input">Champ texte</label><input id="sg-input" placeholder="Ex. : AIR.PA"></div>
            <div class="c-field"><label for="sg-select">Liste</label><select id="sg-select"><option>Option A</option><option>Option B</option></select></div>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Tableau</div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Colonne</th><th class="is-num">Numérique</th><th>Statut</th></tr></thead>
              <tbody>
                <tr><td>Ligne exemple</td><td class="is-num">172,90 €</td><td><span class="c-chip c-chip--up">OK</span></td></tr>
                <tr><td>Autre ligne</td><td class="is-num">${missing}</td><td><span class="c-chip c-chip--warn">À revoir</span></td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Accessibilité</div>
          <ul style="margin:0;padding-left:20px;color:var(--text-mid);display:grid;gap:6px;">
            <li>Lien d’évitement en tête de page, focus visible sur tous les contrôles.</li>
            <li>Navigation au clavier, cibles tactiles ≥ 38 px, étiquettes associées aux champs.</li>
            <li>État dégradé annoncé par une région <code>role="alert"</code>, notifications par <code>role="status"</code>.</li>
            <li>Thème clair/sombre, préférence système respectée pour les animations.</li>
          </ul>
        </section>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Administration
  // ---------------------------------------------------------------------------
  async function renderAdmin() {
    const me = await api('/api/v1/auth/me');
    if (!me.authenticated) {
      root.innerHTML = `
        <section class="c-login">
          <div class="c-login__card c-card" id="login-card">
            <div class="c-login__logo" aria-hidden="true">
              <svg viewBox="0 0 512 512" focusable="false"><circle cx="256" cy="256" r="152" fill="none" stroke="#969EA6" stroke-opacity="0.4" stroke-width="8"/><path d="M164 348 L208 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M208 194 L256 296" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/><path d="M256 296 L304 194" fill="none" stroke="#2FD37F" stroke-width="40" stroke-linecap="round"/><path d="M304 194 L348 348" fill="none" stroke="#F0554F" stroke-width="40" stroke-linecap="round"/></svg>
            </div>
            <h1 class="c-login__title">Connexion au terminal</h1>
            <p class="t-micro" style="margin:0;">Clé API disposant du scope <code>admin:jobs</code>. La session est portée par un cookie HttpOnly (SameSite=Strict) et expire automatiquement.</p>
            <form class="c-login__form" id="admin-login-form" novalidate>
              <div class="c-field">
                <label for="adm-key">Clé API</label>
                <input id="adm-key" type="password" autocomplete="current-password" required placeholder="mrd_…">
              </div>
              <button type="submit" class="c-btn c-btn--primary" id="login-submit">
                <span class="c-btn__spinner" aria-hidden="true"></span>
                <span id="login-submit-label">Se connecter</span>
              </button>
            </form>
            <div class="c-login__success" id="login-success" hidden>
              <svg class="c-login__check" viewBox="0 0 64 64" aria-hidden="true">
                <circle cx="32" cy="32" r="24" fill="none" stroke="var(--accent)" stroke-width="3"/>
                <path d="M21 33l8 8 16-16" fill="none" stroke="var(--accent)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <p class="t-micro" style="margin:0;">Session ouverte, chargement du terminal…</p>
            </div>
            <p class="t-micro" style="margin:0;">En développement, la clé par défaut est définie par <code>DEFAULT_ADMIN_API_KEY</code> (voir <code>.env.example</code>).</p>
          </div>
        </section>`;
      const loginForm = document.getElementById('admin-login-form');
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const card = document.getElementById('login-card');
        const button = document.getElementById('login-submit');
        const label = document.getElementById('login-submit-label');
        const keyField = document.getElementById('adm-key');
        if (!keyField.value.trim()) {
          card.classList.remove('is-error');
          card.classList.add('is-error');
          setTimeout(() => card.classList.remove('is-error'), 600);
          keyField.focus();
          notify('Renseignez votre clé API.', 'error');
          return;
        }
        button.classList.add('is-loading');
        card.classList.add('is-connecting');
        if (label) label.textContent = 'Connexion…';
        try {
          await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ api_key: keyField.value.trim() }) });
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          loginForm.hidden = true;
          const success = document.getElementById('login-success');
          if (success) success.hidden = false;
          notify('Session ouverte.', 'ok');
          await refreshSessionBadge();
          setTimeout(() => { renderAdmin().catch(() => {}); }, 700);
        } catch (err) {
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          if (label) label.textContent = 'Se connecter';
          card.classList.remove('is-error');
          void card.offsetWidth;
          card.classList.add('is-error');
          setTimeout(() => card.classList.remove('is-error'), 600);
          notify(err.message, 'error');
        }
      });
      return;
    }

    const [requests, keys, audit, jobs] = await Promise.all([
      api('/api/v1/admin/access-requests?status=pending'),
      api('/api/v1/admin/api-keys'),
      api('/api/v1/admin/audit?limit=20'),
      api('/api/v1/admin/jobs'),
    ]);

    root.innerHTML = `
      <div style="display:grid;gap:24px;">
        ${pageHeader(`Session : ${esc(me.principal.name)} · ${esc(me.principal.id)}`, 'Administration', '<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-logout">Se déconnecter</button>')}

        <section class="c-card">
          <div class="c-card__label">Demandes d’accès en attente (${requests.pagination.total})</div>
          ${requests.requests.map((r) => `
            <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;padding:10px;background:var(--bg-void);border:1px solid var(--line-subtle);border-radius:6px;">
              <div style="font-size:13px;">
                <strong>${esc(r.prenom)} ${esc(r.nom)}</strong> · <span class="t-mono">${esc(r.email)}</span> · ${esc(r.profil)}
                <br><span class="t-micro">${esc(r.reference)} · ${esc(dateTimeFr(r.created) || r.created)}</span>
                <br><span style="color:var(--text-mid);">${esc(r.objectif)}</span>
              </div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="c-btn c-btn--primary c-btn--sm" data-approve="${esc(r.reference)}">Approuver</button>
                <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-reject="${esc(r.reference)}">Refuser</button>
              </div>
            </div>`).join('') || '<p style="font-size:13px;">Aucune demande en attente.</p>'}
          <div id="adm-issued-key"></div>
        </section>

        <section class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">Clés API</div>
            <div class="c-table-wrap">
              <table class="c-table">
                <thead><tr><th>Nom</th><th>Scopes</th><th>État</th><th></th></tr></thead>
                <tbody>
                  ${keys.api_keys.map((k) => `<tr>
                    <td>${esc(k.name)}<br><span class="t-micro">${esc(k.id)}</span></td>
                    <td style="font-size:12px;">${esc(k.scopes.join(', '))}</td>
                    <td><span class="c-chip ${k.active ? 'c-chip--up' : 'c-chip--down'}">${k.active ? 'active' : 'révoquée'}</span></td>
                    <td class="is-num">${k.active && k.id !== me.principal.id ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-revoke="${esc(k.id)}">Révoquer</button>` : '—'}</td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
            <form id="adm-key-form" style="display:grid;gap:10px;">
              <div class="c-field"><label for="adm-key-name">Nouvelle clé</label><input id="adm-key-name" placeholder="Ex. : Intégration interne" required></div>
              <fieldset style="border:1px solid var(--line-base);border-radius:6px;padding:10px;display:grid;gap:6px;font-size:13px;">
                <legend class="t-micro">Scopes</legend>
                ${['read:data', 'read:vault', 'write:vault', 'write:analyses', 'admin:jobs'].map((s) => `<label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" name="adm-scope" value="${s}" ${s.startsWith('read') ? 'checked' : ''}> <span>${s}</span></label>`).join('')}
              </fieldset>
              <div style="display:flex;justify-content:flex-end;"><button type="submit" class="c-btn c-btn--ghost c-btn--sm">Créer la clé</button></div>
            </form>
          </div>

          <div class="c-card">
            <div class="c-card__label">Opérations vault</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-integrity">Contrôle d’intégrité</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-replay">Rejouer la file</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-snapshot">Snapshot</button>
            </div>
            <div id="adm-vault-result" style="font-size:13px;"></div>
            <div class="c-card__label" style="margin-top:8px;">Jobs</div>
            <div class="c-table-wrap">
              <table class="c-table">
                <thead><tr><th>Job</th><th>Statut</th><th class="is-num">Lignes</th><th></th></tr></thead>
                <tbody>
                  ${jobs.specs.map((s) => `<tr>
                    <td class="t-mono">${esc(s.name)}<br><span class="t-micro">${esc(s.window)}</span></td>
                    <td><span class="c-chip ${jobs.status[s.name]?.last_status === 'ok' ? 'c-chip--up' : jobs.status[s.name]?.last_status === 'failed' ? 'c-chip--down' : 'c-chip--fait'}">${esc(jobs.status[s.name]?.last_status || 'never_run')}</span></td>
                    <td class="is-num">${jobs.status[s.name]?.last_rows ?? 0}</td>
                    <td class="is-num"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-run-job="${esc(s.name)}">Exécuter</button></td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">Journal d’audit (20 dernières entrées)</div>
          <div class="c-table-wrap">
            <table class="c-table">
              <thead><tr><th>Horodatage</th><th>Acteur</th><th>Action</th><th>Ressource</th><th>Détails</th></tr></thead>
              <tbody>
                ${audit.entries.map((a) => `<tr>
                  <td class="t-mono">${esc(dateTimeFr(a.ts) || a.ts)}</td>
                  <td class="t-mono">${esc(a.actor)}</td>
                  <td class="t-mono">${esc(a.action)}</td>
                  <td class="t-mono">${esc(a.resource || '—')}</td>
                  <td style="font-size:12px;color:var(--text-low);">${esc(a.details_json)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>`;

    const showIssuedKey = (title, key) => {
      document.getElementById('adm-issued-key').innerHTML = `
        <div class="c-card" style="border-color:var(--accent-line);margin-top:10px;">
          <div class="c-card__label">${esc(title)} — affichée une seule fois</div>
          <code class="t-mono" style="word-break:break-all;color:var(--accent);">${esc(key)}</code>
          <p style="font-size:12.5px;">Transmettez-la par un canal sûr. Elle n’est stockée que hachée (SHA-256) et ne pourra pas être relue.</p>
        </div>`;
    };

    document.getElementById('adm-logout').addEventListener('click', async () => {
      await api('/api/v1/auth/logout', { method: 'POST' });
      notify('Session fermée.', 'ok');
      await refreshSessionBadge();
      await renderAdmin();
    });

    root.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.approve)}/approve`, { method: 'POST', body: '{}' });
        await renderAdmin();
        showIssuedKey(`Clé délivrée pour ${out.reference}`, out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-reject]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.reject)}/reject`, { method: 'POST', body: JSON.stringify({ note: 'Refusé depuis la console' }) });
        notify('Demande refusée.', 'ok');
        await renderAdmin();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/api-keys/${encodeURIComponent(btn.dataset.revoke)}/revoke`, { method: 'POST' });
        notify('Clé révoquée.', 'ok');
        await renderAdmin();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-run-job]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/jobs/${encodeURIComponent(btn.dataset.runJob)}/run`, { method: 'POST', body: '{}' });
        notify(`Job ${out.job} : ${out.status} (${out.rows} lignes).`, out.status === 'failed' ? 'error' : 'ok');
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    }));
    document.getElementById('adm-key-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const scopes = [...root.querySelectorAll('input[name="adm-scope"]:checked')].map((i) => i.value);
      try {
        const out = await api('/api/v1/admin/api-keys', { method: 'POST', body: JSON.stringify({ name: document.getElementById('adm-key-name').value.trim(), scopes }) });
        await renderAdmin();
        showIssuedKey(`Clé « ${out.api_key.name} »`, out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
      }
    });

    const vaultOp = async (id, url, label) => {
      const out = document.getElementById('adm-vault-result');
      try {
        const res = await api(url, { method: 'POST', body: '{}' });
        out.innerHTML = `<strong>${label}</strong> — <code>${esc(JSON.stringify(res).slice(0, 400))}</code>`;
      } catch (err) {
        out.innerHTML = `<span class="t-down">${label} : ${esc(err.message)}</span>`;
      }
    };
    document.getElementById('adm-integrity').addEventListener('click', () => vaultOp('integrity', '/api/v1/admin/vault/integrity', 'Intégrité'));
    document.getElementById('adm-replay').addEventListener('click', () => vaultOp('replay', '/api/v1/admin/vault/replay-queue', 'File rejouée'));
    document.getElementById('adm-snapshot').addEventListener('click', () => vaultOp('snapshot', '/api/v1/admin/vault/snapshot', 'Snapshot'));
  }

  function renderNotFound() {
    root.innerHTML = `
      <div style="display:grid;gap:16px;max-width:60ch;">
        <span class="t-micro">Erreur 404</span>
        <h1>Page introuvable</h1>
        <p>Cette adresse ne correspond à aucune page du terminal. Le tableau de bord reste accessible ci-dessous.</p>
        <div><a href="/" data-link class="c-btn c-btn--primary">Retour à la vue globale</a></div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------
  const ROUTES = [
    [/^\/$/, renderDashboard],
    [/^\/analyses$/, renderAnalyses],
    [/^\/analyses\/(.+)$/, (m) => renderCompany(decodeURIComponent(m[1]))],
    [/^\/previsions$/, renderPrevisions],
    [/^\/recommandations$/, renderRecommendations],
    [/^\/strategies$/, renderStrategies],
    [/^\/calendrier$/, renderCalendar],
    [/^\/discord$/, renderDiscord],
    [/^\/rapports$/, renderReports],
    [/^\/journal$/, renderJournal],
    [/^\/journal\/([^/]+)$/, (m) => renderJournalPost(decodeURIComponent(m[1]))],
    [/^\/methode$/, renderMethode],
    [/^\/acces$/, renderAcces],
    [/^\/styleguide$/, renderStyleguide],
    [/^\/status$/, renderStatus],
    [/^\/admin$/, renderAdmin],
  ];

  async function navigate(pathname, push = true) {
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (push && window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    navLinks.forEach((a) => {
      const href = a.getAttribute('href');
      const active = href === '/' ? clean === '/' : clean === href || clean.startsWith(`${href}/`);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const match = ROUTES.map(([re, fn]) => [re.exec(clean), fn]).find(([m]) => m);
    try {
      if (match) await match[1](match[0]);
      else renderNotFound();
    } catch (err) {
      root.innerHTML = errorCard(err);
    }
  }

  async function refreshSessionBadge() {
    const badge = document.getElementById('session-badge');
    if (!badge) return;
    try {
      const me = await api('/api/v1/auth/me');
      badge.textContent = me.authenticated ? `Session : ${me.principal.name}` : 'Non connecté';
      badge.className = `c-chip ${me.authenticated ? 'c-chip--up' : 'c-chip--fait'}`;
    } catch {
      badge.textContent = 'Session inconnue';
    }
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => navigate(window.location.pathname, false));

  const themeBtn = document.getElementById('app-theme-btn');
  const SUN_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const MOON_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  function applyTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    if (themeBtn) {
      themeBtn.innerHTML = t === 'dark' ? SUN_ICON : MOON_ICON;
      const label = t === 'dark' ? 'Passer en mode jour' : 'Passer en mode nuit';
      themeBtn.setAttribute('aria-label', label);
      themeBtn.setAttribute('title', label);
    }
  }
  const savedTheme = localStorage.getItem('meridien_theme') || config.themeDefault || 'dark';
  applyTheme(savedTheme);
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      localStorage.setItem('meridien_theme', next);
    });
  }

  // --- Interactions 3D : inclinaison douce des cartes au survol (désactivée si mouvement réduit) ---
  const prefersReducedMotion = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prefersReducedMotion && typeof document.addEventListener === 'function') {
    document.addEventListener('pointermove', (e) => {
      // Inclinaison douce des cartes au survol
      const card = e.target && e.target.closest ? e.target.closest('.c-card') : null;
      if (card && !card.classList.contains('c-login__card')) {
        const r = card.getBoundingClientRect();
        if (r.width && r.height) {
          const dx = (e.clientX - r.left) / r.width - 0.5;
          const dy = (e.clientY - r.top) / r.height - 0.5;
          card.style.transform = `perspective(900px) rotateY(${(dx * 4).toFixed(2)}deg) rotateX(${(-dy * 4).toFixed(2)}deg) translateY(-3px)`;
        }
      }
      // Inclinaison réactive de la scène 3D du globe selon le pointeur (profondeur)
      const scene = document.querySelector('.c-hero3d__scene');
      if (scene) {
        const r = scene.getBoundingClientRect();
        if (r.width && r.height) {
          const dx = (e.clientX - r.left) / r.width - 0.5;
          const dy = (e.clientY - r.top) / r.height - 0.5;
          scene.style.transform = `perspective(900px) rotateX(${(-dy * 6).toFixed(2)}deg) rotateY(${(dx * 6).toFixed(2)}deg)`;
        }
      }
    });
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.c-card').forEach((card) => { card.style.transform = ''; });
      const scene = document.querySelector('.c-hero3d__scene');
      if (scene) scene.style.transform = '';
    }, true);
  }

  refreshSessionBadge();
  refreshHealth();
  navigate(config.initialRoute || window.location.pathname, false);
})();
