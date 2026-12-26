// Fragment du client SPA — Utilitaires : configuration, i18n, échappement, API, formats, Markdown, graphique SVG.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  'use strict';

  const cfgEl = document.getElementById('app-config');
  let config = {};
  try {
    config = cfgEl ? JSON.parse(cfgEl.textContent || '{}') : {};
  } catch {
    config = {};
  }
  const I18N = globalThis.AEGIS_TEXTS || {}; // the texts of one language, loaded just before by /start.js
  const normalizeLocale = (value) => {
    const raw = String(value || '').trim().toLowerCase().replace('_', '-');
    if (raw === 'fr' || raw.startsWith('fr-')) return 'fr-FR';
    return 'en';
  };
  let locale = normalizeLocale(config.locale);
  try {
    const savedLocale = localStorage.getItem('aegis_locale');
    if (savedLocale && I18N[normalizeLocale(savedLocale)]) locale = normalizeLocale(savedLocale);
  } catch { /* stockage local indisponible */ }
  document.documentElement.setAttribute('lang', locale === 'en' ? 'en' : 'fr');
  const root = document.getElementById('app-main');
  const markNode = document.querySelector?.('.c-brand__logo');
  const BRAND_MARK = markNode?.innerHTML ? `<svg viewBox="0 0 64 64" focusable="false">${markNode.innerHTML}</svg>` : '';
  const navLinks = [...document.querySelectorAll('#main-nav a')];
  // Traduction : locale active -> en -> clé. Les valeurs peuvent contenir du HTML.
  const t = (key, vars) => {
    const dict = I18N[locale] || I18N.en || {};
    let value = dict[key];
    if (value === undefined) value = (I18N.en || {})[key];
    // Clé absente : renvoyée échappée (une clé dynamique ne doit jamais devenir du HTML brut ; cf. i18n.translate).
    if (value === undefined) value = String(key).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    if (vars && typeof value === 'string') {
      for (const [name, replacement] of Object.entries(vars)) {
        value = value.split(`{${name}}`).join(String(replacement));
      }
    }
    return value;
  };

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  /** A number in the language of the page. An unknown one is a dash: never "null", and never 0. */
  const fmt = (n, d = 2) => (n === null || n === undefined || Number.isNaN(Number(n))
    ? t('common.dash')
    : new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n)));
  /** Decimals that a price of this size needs: a share of 0.0116 euro read “0.01”, and one of 0.0008 “0.00”. */
  const priceDigits = (n) => { const size = Math.abs(Number(n)); return !(size > 0) || size >= 1 ? 2 : size >= 0.01 ? 4 : 6; };
  /** A price: two decimals, more when it has them, or when it is below one. The noise of the providers (1.590000033) is not a decimal. */
  const price = (n) => {
    const value = Number(n); if (n === null || n === undefined || Number.isNaN(value)) return fmt(n);
    let digits = 2; while (digits < (Math.abs(value) >= 1 ? 4 : 6) && Math.abs(value - Number(value.toFixed(digits))) > Math.abs(value) * 2e-6) digits += 1;
    return fmt(value, digits);
  };
  /** Amount for one share: two decimals, four when it has more. A payment of 0.0158 pounds is not 0.02. */
  const perShare = (n) => fmt(n, Math.abs(Number(n) * 100 - Math.round(Number(n) * 100)) < 1e-6 ? 2 : 4);
  // Display label of a value stored in French (action, status, sector…): translated when known, shown as is otherwise.
  const storedText = (value) => (I18N[locale] || {})[`value.${value}`] ?? value ?? '';
  const storedLabel = (value) => esc(storedText(value));
  let sentences = null;
  /** The known sentences that hold names or numbers (`{0}`, `{1}`…) of the page's language, each with what recognises it, and the values that the engine writes in English. */
  function knownSentences() {
    if (sentences?.locale === locale) return sentences;
    const [shown, english] = [I18N[locale] || {}, I18N.en || I18N.words || {}];
    const known = Object.keys(shown).filter((key) => key.startsWith('value.'));
    const list = known.filter((key) => key.includes('{0}')).map((key) => ({
      text: shown[key], pattern: new RegExp(`^${key.slice(6).split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`, 's'),
    }));
    // A word that is stored as the page writes it ('Industrie') has no text of its own in its language: only its English one says how to recognise it.
    const words = new Set([...known, ...Object.keys(english).filter((key) => key.startsWith('value.'))]);
    sentences = { locale, list, values: new Map([...words].map((key) => [String(english[key] ?? key.slice(6)).toLowerCase(), shown[key] ?? key.slice(6)])) };
    return sentences;
  }
  /** A name, a number or a date held by a sentence, as the page writes them. */
  function heldValue(value) {
    if (/^-?\d+(\.\d+)?$/.test(value)) return fmt(value, (value.split('.')[1] || '').length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateFr(value);
    const publisher = value.includes(':') ? publisherOf(value) : null;
    if (publisher) return publisher;
    const word = knownSentences().values.get(value.toLowerCase());
    if (!word) return value;
    return /^[A-Z ]{2,}$/.test(value) ? word.toUpperCase() : word;
  }
  /** A sentence that the engine or the server wrote in English, in the language of the page; one that is not known stays as it is. */
  const storedSentence = (message) => {
    const whole = storedText(message);
    if (locale === 'en' || whole !== message) return whole;
    for (const { pattern, text } of knownSentences().list) {
      const held = pattern.exec(message);
      if (held) return text.replace(/\{(\d)\}/g, (_, n) => heldValue(held[Number(n) + 1]));
    }
    return message;
  };
  /** Name of a macroeconomic indicator: known whole, or made of a known name and a pair of currencies or a country. */
  const indicatorLabel = (name) => {
    const [, pair] = /^([A-Z]{3}\/[A-Z]{3}) rate$/.exec(name) || [];
    const [, base, area] = /^(.+) \(([A-Z]{2,5})\)$/.exec(name) || [];
    if (pair) return t('macro.fxRate', { pair });
    return area && storedText(name) === name ? `${storedLabel(base)} (${area})` : storedLabel(name);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // The only way to link to another site. An address without credentials, in https (or http on request), and on one of `hosts` when they are known.
  // `label` is HTML, already escaped. Otherwise `otherwise` is shown: an address that is not usable never becomes a link.
  const externalLink = (url, label, { hosts = null, http = false, otherwise = '' } = {}) => {
    let target;
    try { target = new URL(url); } catch { return otherwise; }
    const protocol = target.protocol === 'https:' || (http && target.protocol === 'http:');
    return protocol && !target.username && !target.password && (!hosts || hosts.includes(target.hostname))
      ? `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : otherwise;
  };
  // A session, an ex-dividend date or a deadline is a day, not an instant: JavaScript reads it as midnight UTC, which is the day before in America.
  // It is written in UTC, so that it stays the same day everywhere. An instant is written in the time zone of the reader.
  /** Today for the market, as the server counts it: neither the day in UTC, late every night in Paris, nor the day of the reader's computer. */
  const marketToday = (now = new Date()) => {
    const part = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: config.timezone || 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]));
    return `${part.year}-${part.month}-${part.day}`;
  };
  const isDay = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const dateFr = (iso) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? esc(String(iso).slice(0, 10)) : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', ...(isDay(iso) ? { timeZone: 'UTC' } : {}) }).format(d);
  };
  /** Period of a publication: a day, a month ("2026-11"), or what the source wrote ("2026-Q3"). */
  const periodText = (period) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${period}-01`)) : isDay(period) ? dateFr(period) : esc(period ?? ''));
  const dateTimeFr = (iso) => {
    if (!iso) return null;
    if (isDay(iso)) return dateFr(iso); // no time is known: none is shown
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

  /**
   * Groupe de choix toujours visibles (remplace les listes déroulantes <select>).
   * Rend un <fieldset class="c-choice"> de boutons radio natifs : FormData, `form.elements[name].value`
   * et l'événement `change` (qui remonte au fieldset) fonctionnent comme avec un <select>.
   * @param {{ name: string, id?: string, label?: string, options: Array<{ value: string, label: string }>,
   *   selected?: string, required?: boolean, disabled?: boolean, compact?: boolean, attrs?: string }} spec
   */
  function choiceGroup({ name, id = '', label = '', options = [], selected, required = false, disabled = false, compact = false, attrs = '' }) {
    const current = selected === undefined && options.length ? options[0].value : selected;
    const items = options.map((o, i) => {
      const value = String(o.value ?? '');
      const checked = value === String(current ?? '') ? ' checked' : '';
      return `<label class="c-choice__opt"><input type="radio" name="${esc(name)}" value="${esc(value)}"${checked}${required && i === 0 ? ' required' : ''}${disabled ? ' disabled' : ''}><span>${o.label}</span></label>`;
    }).join('');
    return `<fieldset class="c-choice${compact ? ' c-choice--compact' : ''}"${id ? ` id="${esc(id)}"` : ''} data-choice="${esc(name)}"${attrs ? ` ${attrs}` : ''}>${label ? `<legend>${label}</legend>` : ''}<div class="c-choice__opts">${items}</div></fieldset>`;
  }
  /** Valeur cochée d'un groupe de choix (ou '' si aucune), dans `scope` (formulaire, carte, document). */
  function choiceValue(scope, name) {
    const el = (scope || document).querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`);
    return el ? el.value : '';
  }

  /** Appels API : en-tête anti-CSRF sur toute écriture, erreurs typées. */
  let navigationId = 0;
  /**
   * Large answers already received: the server then says "unchanged" (304) instead of sending them again. In memory only, because the answers of
   * the API must not reach the disk (`no-store`). Any write starts a new memory, signing out included: an answer still on its way goes to the old one.
   */
  let answers = new Map();
  const ANSWERS_KEPT = 20;
  function keepAnswer(memory, url, res, text) {
    const etag = res.status === 200 ? res.headers.get('etag') : null;
    if (!etag) return;
    memory.delete(url);
    memory.set(url, { etag, text });
    if (memory.size > ANSWERS_KEPT) memory.delete(memory.keys().next().value);
  }
  /**
   * `fetch`, with words for "no answer at all". The browser only says "Failed to fetch", in English, in the middle of a French page. A reading can be
   * tried again; an action may have been done before the connection was lost, and must be checked first.
   */
  const send = (url, options) => fetch(url, options).catch((cause) => {
    throw Object.assign(new Error(t(options.method === 'GET' ? 'common.noAnswer' : 'common.noAnswerAction'), { cause }), { noAnswer: true });
  });

  /**
   * Draws a page again after an action, unless the person has gone to another page meanwhile. An analysis takes seconds: its end brought them back to its page, under the address of the
   * other one. Prepared when the page is drawn: `const again = drawAgain(renderReports)`, then `await again()` once the action is done.
   */
  const drawAgain = (draw) => {
    const address = window.location.pathname;
    return async (...args) => { if (window.location.pathname === address) await draw(...args); };
  };

  /**
   * A double click on "Create" made two alerts, or two strategies: the second click gets the answer of the first. The browser says which click is the second
   * of a double click, and which key is held down. The same action asked again on purpose, once the first is finished, is a new one.
   */
  let lastAction = null; let repeated = false;
  document.addEventListener('click', (e) => { if (e.detail) repeated = e.detail > 1; }, true);
  document.addEventListener('keydown', (e) => { repeated = e.repeat; }, true);
  function api(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase(); if (method === 'GET' || method === 'HEAD') return request(url, options);
    const key = `${method} ${url} ${options.body ?? ''}`; if (lastAction?.key === key && (lastAction.running || repeated)) return lastAction.answer;
    const action = { key, running: true, answer: request(url, options) }; lastAction = action; const finished = () => { action.running = false; };
    action.answer.then(finished, finished); return action.answer;
  }

  /** `background: true` : appel indépendant de la page affichée (badges, santé). */
  async function request(url, { background = false, ...opts } = {}) {
    const mine = navigationId;
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') { headers['X-Requested-With'] = 'aegis-spa'; answers = new Map(); }
    const memory = answers;
    const kept = method === 'GET' ? memory.get(url) : undefined;
    if (kept) headers['If-None-Match'] = kept.etag;
    // La page a changé pendant la lecture : la réponse, ou son absence, ne doit plus rien dessiner. L'attente est abandonnée.
    const left = () => !background && method === 'GET' && mine !== navigationId;
    let res;
    try { res = await send(url, { ...opts, method, headers, credentials: 'same-origin' }); } catch (err) { if (left()) return new Promise(() => {}); throw err; }
    // Pendant l'initialisation, le serveur refuse une écriture avant tout traitement : la rejouer est sans risque.
    const retries = method === 'GET' ? 0 : 20;
    for (let i = 0; i < retries && res.status === 503 && res.headers.get('retry-after') === '1'; i += 1) {
      if (i === 0) notify(t('health.bootWait'));
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      res = await send(url, { ...opts, method, headers, credentials: 'same-origin' });
    }
    const unchanged = Boolean(kept) && res.status === 304;
    const text = unchanged ? kept.text : await res.text();
    if (method === 'GET') keepAnswer(memory, url, res, text);
    if (left()) return new Promise(() => {});
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // Something else answered in place of AEGIS (a proxy, another program on the same port): said as such, before the page looks for figures in it.
        if (res.ok) throw new Error(t('common.notAegis'));
        data = { error: text.slice(0, 200) };
      }
    }
    if (!res.ok && !unchanged) {
      const err = new Error(data.error ? storedSentence(String(data.error)) : t('common.apiError', { status: res.status }));
      err.status = res.status;
      if (Array.isArray(data.errors)) err.errors = data.errors.map(String); // each on its own line, in the language of the page
      if (res.status === 401 && !background) refreshSessionBadge(); // the session has ended: the header still named it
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
      ? `<p>${t('common.apiKeyOrSession')} (<a href="/admin" data-link>${t('common.adminConsole')}</a>).</p>`
      : '';
    return `<div class="c-card"><h2>${t('common.error')}</h2><p>${esc(err?.message || t('common.unknownError'))}</p>${hint}</div>`;
  }

  /** Nom lisible d'une tâche ou d'une source de cours ; l'identifiant technique sert de repli. */
  const jobLabel = (name) => { const key = `job.${name}`; const label = t(key); return label === key ? esc(name) : label; };
  const PUBLISHERS = (config.publishers || []).map(([name, pattern]) => [name, new RegExp(pattern)]);
  /** The same rule as `publisherOf` of src/sourceNames.js, which gives the table. */
  function publisherOf(code) {
    const text = String(code ?? ''); if (!/^[a-z][\w.:+/-]*$/.test(text) || text.includes('//')) return null;
    const names = text.split('+').map((part) => PUBLISHERS.find(([, pattern]) => pattern.test(part))?.[0] ?? null);
    return names.every(Boolean) ? [...new Set(names)].join(' + ') : null;
  }
  function sourceLabel(code) {
    if (!code) return t('common.sourceUnknown');
    const [own] = String(code).split(':'); const feed = /^news_rss_(\d+)$/.exec(own);
    const name = publisherOf(code) || (own === 'quotes_primary' ? t('source.primary') : feed ? t('source.feed', { n: feed[1] }) : null);
    return name ? `<span title="${esc(code)}">${esc(name)}</span>` : esc(code);
  }

  /** État du service en une phrase, avec sa cause : jamais un code brut. */
  function healthLabel(h) {
    if (h.bootstrap && h.bootstrap !== 'ready') return t(h.bootstrap === 'failed' ? 'health.bootFailed' : 'health.booting');
    if (h.status === 'ok') return t('health.allOk');
    if (h.status === 'down') return t('health.downShort');
    const down = (h.sources?.sourcesDown || []).length;
    const jobs = (h.jobs_with_issues || []).length;
    const drive = h.drive?.state === 'full' ? t('health.driveFull') : h.drive?.state === 'low' ? t('health.driveLow', { n: fmt(h.drive.free_mb, 0) }) : '';
    return [t('health.partial'), drive, jobs ? t('health.jobs', { n: jobs }) : '', down ? t('health.sources', { n: down }) : ''].filter(Boolean).join(' · ');
  }

  let bootPoll = null;
  async function refreshHealth() {
    try {
      const h = await api('/health', { background: true });
      const footer = document.getElementById('footer-health');
      footer.className = `c-status c-status--${h.status === 'ok' ? 'ok' : h.status === 'degraded' ? 'degraded' : 'down'}`;
      footer.innerHTML = `<span class="c-status__dot"></span><a href="/status" data-link>${healthLabel(h)}</a>`
        + (h.bootstrap === 'starting' ? '' : `<span class="c-status__more"> · ${t('status.vaultShort')}${t('common.colon')}${h.vault.checked_at || h.vault.synced_at ? dateTimeFr(h.vault.checked_at || h.vault.synced_at) : t('common.notSynced')}</span>`)
        + (h.vault.pending_writes ? ` · ${t('status.pendingFile')} ${h.vault.pending_writes}` : '');

      const banner = document.getElementById('degraded-banner');
      // Un service partiel tient dans la barre d'état ; le bandeau est réservé à ce qui change la lecture des chiffres
      // ou bloque toute modification.
      const bootFailed = h.bootstrap === 'failed';
      const driveFull = h.drive?.state === 'full';
      if (bootFailed || driveFull || h.status === 'down' || h.newer_database || h.demo_data || h.unverified_legacy_data) {
        banner.hidden = false;
        document.getElementById('degraded-banner-text').textContent =
          (bootFailed ? t('health.bootNotice') : '')
          + (driveFull ? t('health.driveFullNotice') : '')
          + (h.newer_database ? t('health.newerDatabaseNotice') : '')
          + (h.demo_data ? t('common.demoDataNotice') : '')
          + (h.unverified_legacy_data ? t('common.unverifiedHistory') : '')
          + (h.status === 'down' ? t('health.downNotice') : '');
      } else {
        banner.hidden = true;
      }
      clearTimeout(bootPoll);
      if (h.bootstrap === 'starting') bootPoll = setTimeout(refreshHealth, 1500);
      return h;
    } catch (err) {
      const footer = document.getElementById('footer-health');
      footer.className = 'c-status c-status--down';
      footer.innerHTML = `<span class="c-status__dot"></span>${t('common.apiUnavailable')}${t('common.colon')}${esc(err.message)}`;
      return null;
    }
  }

  /** Rendu Markdown minimal et sûr (échappement systématique avant toute transformation). */
  function renderMarkdown(md) {
    const inline = (raw) => esc(raw)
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
    let table = [];
    const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const flushTable = () => {
      if (!table.length) return;
      const [head, ...rest] = table.filter((row) => !/^\|?[\s:|-]+\|?$/.test(row)).map(cells); table = [];
      out.push(`<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table" data-export="off"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    };

    for (const line of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
      if (line.trim().startsWith('```')) {
        flushPara();
        closeList();
        if (inCode) {
          out.push(`<pre class="c-code" tabindex="0">${esc(codeBuf.join('\n'))}</pre>`);
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); closeList(); table.push(line); continue; }
      flushTable();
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
    flushTable();
    if (inCode) out.push(`<pre class="c-code" tabindex="0">${esc(codeBuf.join('\n'))}</pre>`);
    return out.join('\n');
  }

  function renderSvgChart(quotes, fc) {
    if (!quotes || quotes.length === 0) return `<p class="t-micro">${t('common.noPriceSeries')}</p>`;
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
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;" role="img" aria-label="${t('common.chartAria')}">`
      + grid + proj
      + `<path d="${mmPath}" fill="none" stroke="var(--info)" stroke-width="1.2" stroke-dasharray="3 3"/>`
      + `<path d="${path}" fill="none" stroke="var(--text-hi)" stroke-width="1.8"/>`
      + `<text x="${pL}" y="${H - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${esc(ordered[0].date)}</text>`
      + `<text x="${xEnd.toFixed(1)}" y="${H - 6}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">${esc(ordered[ordered.length - 1].date)}</text>`
      + '</svg>';
  }

