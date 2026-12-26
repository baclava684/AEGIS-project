/* AEGIS web terminal — SPA client (zero dependencies, ES2022).
 * Served by the server at /app.js; all URLs are relative (no hard-coded host).
 * Configuration injected by the shell in <script type="application/json" id="app-config">.
 *
 * GENERATED FILE from src/web/client/*.js by `npm run build:client`: edit the fragments, not this file.
 */
(() => {
  // ===== src/web/client/00-core.js =====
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
  const t = (key, vars) => {
    const dict = I18N[locale] || I18N.en || {};
    let value = dict[key];
    if (value === undefined) value = (I18N.en || {})[key];
    if (value === undefined) value = String(key).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    if (vars && typeof value === 'string') {
      for (const [name, replacement] of Object.entries(vars)) {
        value = value.split(`{${name}}`).join(String(replacement));
      }
    }
    return value;
  };

  const fmt = (n, d = 2) => (n === null || n === undefined || Number.isNaN(Number(n))
    ? t('common.dash')
    : new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n)));
  const priceDigits = (n) => { const size = Math.abs(Number(n)); return !(size > 0) || size >= 1 ? 2 : size >= 0.01 ? 4 : 6; };
  const price = (n) => {
    const value = Number(n); if (n === null || n === undefined || Number.isNaN(value)) return fmt(n);
    let digits = 2; while (digits < (Math.abs(value) >= 1 ? 4 : 6) && Math.abs(value - Number(value.toFixed(digits))) > Math.abs(value) * 2e-6) digits += 1;
    return fmt(value, digits);
  };
  const perShare = (n) => fmt(n, Math.abs(Number(n) * 100 - Math.round(Number(n) * 100)) < 1e-6 ? 2 : 4);
  const storedText = (value) => (I18N[locale] || {})[`value.${value}`] ?? value ?? '';
  const storedLabel = (value) => esc(storedText(value));
  let sentences = null;
  function knownSentences() {
    if (sentences?.locale === locale) return sentences;
    const [shown, english] = [I18N[locale] || {}, I18N.en || I18N.words || {}];
    const known = Object.keys(shown).filter((key) => key.startsWith('value.'));
    const list = known.filter((key) => key.includes('{0}')).map((key) => ({
      text: shown[key], pattern: new RegExp(`^${key.slice(6).split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`, 's'),
    }));
    const words = new Set([...known, ...Object.keys(english).filter((key) => key.startsWith('value.'))]);
    sentences = { locale, list, values: new Map([...words].map((key) => [String(english[key] ?? key.slice(6)).toLowerCase(), shown[key] ?? key.slice(6)])) };
    return sentences;
  }
  function heldValue(value) {
    if (/^-?\d+(\.\d+)?$/.test(value)) return fmt(value, (value.split('.')[1] || '').length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateFr(value);
    const publisher = value.includes(':') ? publisherOf(value) : null;
    if (publisher) return publisher;
    const word = knownSentences().values.get(value.toLowerCase());
    if (!word) return value;
    return /^[A-Z ]{2,}$/.test(value) ? word.toUpperCase() : word;
  }
  const storedSentence = (message) => {
    const whole = storedText(message);
    if (locale === 'en' || whole !== message) return whole;
    for (const { pattern, text } of knownSentences().list) {
      const held = pattern.exec(message);
      if (held) return text.replace(/\{(\d)\}/g, (_, n) => heldValue(held[Number(n) + 1]));
    }
    return message;
  };
  const indicatorLabel = (name) => {
    const [, pair] = /^([A-Z]{3}\/[A-Z]{3}) rate$/.exec(name) || [];
    const [, base, area] = /^(.+) \(([A-Z]{2,5})\)$/.exec(name) || [];
    if (pair) return t('macro.fxRate', { pair });
    return area && storedText(name) === name ? `${storedLabel(base)} (${area})` : storedLabel(name);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const externalLink = (url, label, { hosts = null, http = false, otherwise = '' } = {}) => {
    let target;
    try { target = new URL(url); } catch { return otherwise; }
    const protocol = target.protocol === 'https:' || (http && target.protocol === 'http:');
    return protocol && !target.username && !target.password && (!hosts || hosts.includes(target.hostname))
      ? `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : otherwise;
  };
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

  function choiceGroup({ name, id = '', label = '', options = [], selected, required = false, disabled = false, compact = false, attrs = '' }) {
    const current = selected === undefined && options.length ? options[0].value : selected;
    const items = options.map((o, i) => {
      const value = String(o.value ?? '');
      const checked = value === String(current ?? '') ? ' checked' : '';
      return `<label class="c-choice__opt"><input type="radio" name="${esc(name)}" value="${esc(value)}"${checked}${required && i === 0 ? ' required' : ''}${disabled ? ' disabled' : ''}><span>${o.label}</span></label>`;
    }).join('');
    return `<fieldset class="c-choice${compact ? ' c-choice--compact' : ''}"${id ? ` id="${esc(id)}"` : ''} data-choice="${esc(name)}"${attrs ? ` ${attrs}` : ''}>${label ? `<legend>${label}</legend>` : ''}<div class="c-choice__opts">${items}</div></fieldset>`;
  }
  function choiceValue(scope, name) {
    const el = (scope || document).querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`);
    return el ? el.value : '';
  }

  let navigationId = 0;
  let answers = new Map();
  const ANSWERS_KEPT = 20;
  function keepAnswer(memory, url, res, text) {
    const etag = res.status === 200 ? res.headers.get('etag') : null;
    if (!etag) return;
    memory.delete(url);
    memory.set(url, { etag, text });
    if (memory.size > ANSWERS_KEPT) memory.delete(memory.keys().next().value);
  }
  const send = (url, options) => fetch(url, options).catch((cause) => {
    throw Object.assign(new Error(t(options.method === 'GET' ? 'common.noAnswer' : 'common.noAnswerAction'), { cause }), { noAnswer: true });
  });

  const drawAgain = (draw) => {
    const address = window.location.pathname;
    return async (...args) => { if (window.location.pathname === address) await draw(...args); };
  };

  let lastAction = null; let repeated = false;
  document.addEventListener('click', (e) => { if (e.detail) repeated = e.detail > 1; }, true);
  document.addEventListener('keydown', (e) => { repeated = e.repeat; }, true);
  function api(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase(); if (method === 'GET' || method === 'HEAD') return request(url, options);
    const key = `${method} ${url} ${options.body ?? ''}`; if (lastAction?.key === key && (lastAction.running || repeated)) return lastAction.answer;
    const action = { key, running: true, answer: request(url, options) }; lastAction = action; const finished = () => { action.running = false; };
    action.answer.then(finished, finished); return action.answer;
  }

  async function request(url, { background = false, ...opts } = {}) {
    const mine = navigationId;
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') { headers['X-Requested-With'] = 'aegis-spa'; answers = new Map(); }
    const memory = answers;
    const kept = method === 'GET' ? memory.get(url) : undefined;
    if (kept) headers['If-None-Match'] = kept.etag;
    const left = () => !background && method === 'GET' && mine !== navigationId;
    let res;
    try { res = await send(url, { ...opts, method, headers, credentials: 'same-origin' }); } catch (err) { if (left()) return new Promise(() => {}); throw err; }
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

  const jobLabel = (name) => { const key = `job.${name}`; const label = t(key); return label === key ? esc(name) : label; };
  const PUBLISHERS = (config.publishers || []).map(([name, pattern]) => [name, new RegExp(pattern)]);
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

  // ===== src/web/client/05-preferences.js =====

  const PREFS_KEY = 'aegis_prefs';
  const ACCENT_PRESETS = [
    { id: 'platinum', dark: '#C6CFC9', light: '#2B3A33' },
    { id: 'blue-steel', dark: '#86B6E0', light: '#1D5283' },
    { id: 'gold', dark: '#C8A96A', light: '#735720' },
    { id: 'blue', dark: '#6AA8FF', light: '#1F5FB8' },
    { id: 'emerald', dark: '#3FCF98', light: '#0E7350' },
    { id: 'violet', dark: '#B49CFF', light: '#5B3FC2' },
    { id: 'coral', dark: '#FF8A73', light: '#B23A22' },
    { id: 'cyan', dark: '#4FD1E0', light: '#0B6E7A' },
  ];
  const MARKET_PALETTES = {
    classic: { dark: ['#35B881', '#E8675F'], light: ['#0F6B4B', '#AD2F29'] },
    colorblind: { dark: ['#5AA9FF', '#FF9F43'], light: ['#1F5FB8', '#A65300'] },
    inverted: { dark: ['#E8675F', '#35B881'], light: ['#AD2F29', '#0F6B4B'] },
  };
  const THEME_BG = { dark: '#090C0B', light: '#F2F4F1' };
  const PREF_DEFAULTS = Object.freeze({
    theme: 'dark',            // dark | light | system
    accent: 'platinum',          // id de preset ou couleur #RRGGBB
    market: 'classic',        // classic | colorblind | inverted
    density: 'comfortable',   // compact | comfortable | spacious
    fontScale: '100',         // 90 | 100 | 110 | 125
    font: 'default',          // default | system | readable
    radius: 'standard',       // square | standard | round
    motion: 'system',         // system | reduced | full
    cardTilt: 'off',          // on | off
    width: 'standard',        // standard | full
    sidebar: 'standard',      // narrow | standard | wide
    home: '/',
    refresh: '0',
  });
  const PREF_CHOICES = {
    theme: ['dark', 'light', 'system'],
    market: Object.keys(MARKET_PALETTES),
    density: ['compact', 'comfortable', 'spacious'],
    fontScale: ['90', '100', '110', '125'],
    font: ['default', 'system', 'readable'],
    radius: ['square', 'standard', 'round'],
    motion: ['system', 'reduced', 'full'],
    cardTilt: ['on', 'off'],
    width: ['standard', 'full'],
    sidebar: ['narrow', 'standard', 'wide'],
    home: ['/', '/marche', '/decisions', '/portefeuille', '/simulation', '/risque', '/modeles', '/analyses', '/previsions', '/recommandations', '/strategies', '/insider', '/movers', '/dividendes', '/alertes', '/recherche', '/journal'],
    refresh: ['0', '30', '60', '300'],
  };
  const HEX_RE = /^#[0-9a-f]{6}$/i;

  function sanitizePrefs(raw) {
    const out = { ...PREF_DEFAULTS };
    if (!raw || typeof raw !== 'object') return out;
    for (const [key, allowed] of Object.entries(PREF_CHOICES)) {
      if (allowed.includes(String(raw[key]))) out[key] = String(raw[key]);
    }
    if (typeof raw.accent === 'string' && (HEX_RE.test(raw.accent) || ACCENT_PRESETS.some((p) => p.id === raw.accent))) out.accent = raw.accent;
    return out;
  }

  function loadPrefs() {
    let stored = null;
    try { stored = parseJson(localStorage.getItem(PREFS_KEY), null); } catch { stored = null; }
    if (stored && stored.identity !== 2 && stored.accent === 'gold') stored.accent = PREF_DEFAULTS.accent;
    const prefs = sanitizePrefs(stored);
    if (!stored || !stored.theme) {
      try {
        const legacy = localStorage.getItem('aegis_theme');
        if (legacy === 'light' || legacy === 'dark') prefs.theme = legacy;
        else if (config.themeDefault === 'light') prefs.theme = 'light';
      } catch { /* stockage indisponible */ }
    }
    return prefs;
  }

  let prefs = loadPrefs();

  let prefsUnsaved = false; // the storage is full or refused: what it holds is older than this session
  function savePrefs(changes) {
    let stored = null; try { stored = localStorage.getItem(PREFS_KEY); } catch { /* no storage: the choices of this session are the base */ }
    prefs = sanitizePrefs({ ...(stored && !prefsUnsaved ? loadPrefs() : prefs), ...changes });
    prefsUnsaved = true;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, identity: 2 }));
      if (prefs.theme !== 'system') localStorage.setItem('aegis_theme', prefs.theme);
      prefsUnsaved = false;
    } catch {
    }
    applyPreferences();
    return prefs;
  }

  window.addEventListener('storage', (e) => { if (e.key === PREFS_KEY) { prefs = loadPrefs(); applyPreferences(); } }); // chosen in another tab

  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = (rgb) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  function relativeLuminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrastRatio(a, b) {
    const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  function ensureContrast(hex, bg, target = 4.5) {
    if (contrastRatio(hex, bg) >= target) return { color: hex.toUpperCase(), adjusted: false };
    const towards = relativeLuminance(bg) < 0.5 ? [255, 255, 255] : [0, 0, 0];
    const base = hexToRgb(hex);
    for (let step = 1; step <= 40; step += 1) {
      const mix = step / 40;
      const candidate = rgbToHex(base.map((v, i) => v + (towards[i] - v) * mix));
      if (contrastRatio(candidate, bg) >= target) return { color: candidate, adjusted: true };
    }
    return { color: rgbToHex(towards), adjusted: true };
  }
  const rgba = (hex, alpha) => `rgba(${hexToRgb(hex).join(',')},${alpha})`;

  function effectiveTheme(p = prefs) {
    if (p.theme === 'system') {
      const light = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
      return light ? 'light' : 'dark';
    }
    return p.theme === 'light' ? 'light' : 'dark';
  }

  function resolveAccent(p = prefs, theme = effectiveTheme(p)) {
    const preset = ACCENT_PRESETS.find((x) => x.id === p.accent);
    const raw = preset ? preset[theme] : (HEX_RE.test(p.accent) ? p.accent : ACCENT_PRESETS[0][theme]);
    const fixed = ensureContrast(raw, THEME_BG[theme]);
    return { ...fixed, requested: raw.toUpperCase(), ratio: contrastRatio(fixed.color, THEME_BG[theme]) };
  }

  function reducedMotionWanted(p = prefs) {
    if (p.motion === 'reduced') return true;
    if (p.motion === 'full') return false;
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  let refreshTimer = null;
  function applyPreferences() {
    const html = document.documentElement;
    const theme = effectiveTheme();
    if (typeof applyTheme === 'function') applyTheme(theme);
    else html.setAttribute('data-theme', theme);
    const accent = resolveAccent(prefs, theme).color;
    const [up, down] = MARKET_PALETTES[prefs.market][theme];
    const style = html.style;
    if (style && typeof style.setProperty === 'function') {
      style.setProperty('--accent', accent);
      style.setProperty('--accent-soft', rgba(accent, theme === 'dark' ? 0.14 : 0.12));
      style.setProperty('--accent-line', rgba(accent, theme === 'dark' ? 0.42 : 0.45));
      style.setProperty('--accent-glow', rgba(accent, 0.22));
      style.setProperty('--viz-band', rgba(accent, 0.12));
      style.setProperty('--up', up);
      style.setProperty('--up-soft', rgba(up, 0.12));
      style.setProperty('--down', down);
      style.setProperty('--down-soft', rgba(down, 0.12));
      const radius = { square: ['0', '0', '0'], standard: ['2px', '3px', '4px'], round: ['5px', '8px', '12px'] }[prefs.radius];
      style.setProperty('--r-sm', radius[0]);
      style.setProperty('--r-md', radius[1]);
      style.setProperty('--r-lg', radius[2]);
      style.setProperty('--side-w', { narrow: '208px', standard: '232px', wide: '264px' }[prefs.sidebar]);
      style.setProperty('--font-scale', String(Number(prefs.fontScale) / 100));
    }
    if (window.aegisDesktop) {
      const css = getComputedStyle(html);
      window.aegisDesktop.update({ chrome: { color: css.getPropertyValue('--bg-void').trim(), symbolColor: css.getPropertyValue('--text-mid').trim() } });
    }
    html.setAttribute('data-density', prefs.density);
    html.setAttribute('data-font', prefs.font);
    html.setAttribute('data-width', prefs.width);
    html.setAttribute('data-motion-pref', reducedMotionWanted() ? 'reduced' : 'full');
    if (refreshTimer && typeof clearInterval === 'function') clearInterval(refreshTimer);
    refreshTimer = null;
    const every = Number(prefs.refresh);
    if (every > 0 && typeof setInterval === 'function') {
      refreshTimer = setInterval(() => {
        if (document.hidden) return;
        refreshHealth().catch(() => {});
        if (typeof refreshSessionBadge === 'function') refreshSessionBadge();
      }, every * 1000);
    }
  }

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', () => { if (prefs.theme === 'system') applyPreferences(); });
  }
  // ===== src/web/client/10-charts.js =====
  let chartLibPromise = null;
  const activeCharts = new Set();
  function loadChartLib() {
    if (window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
    if (!config.chartLib) return Promise.reject(new Error('chart library unavailable'));
    if (!chartLibPromise) {
      chartLibPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = config.chartLib;
        script.async = true;
        script.onload = () => (window.LightweightCharts ? resolve(window.LightweightCharts) : reject(new Error('chart library missing')));
        script.onerror = () => { chartLibPromise = null; reject(new Error('chart library load failed')); };
        document.head.appendChild(script);
      });
    }
    return chartLibPromise;
  }
  function disposeCharts() {
    for (const dispose of activeCharts) { try { dispose(); } catch { /* ignore */ } }
    activeCharts.clear();
  }
  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function chartTheme() {
    return {
      text: cssVar('--text-low', '#7B848C'), grid: cssVar('--viz-grid', 'rgba(255,255,255,.055)'),
      up: cssVar('--up', '#35B881'), down: cssVar('--down', '#E8675F'), accent: cssVar('--accent', '#C6CFC9'),
      info: cssVar('--info', '#5B9BD5'), hi: cssVar('--text-hi', '#F2F5F6'), font: cssVar('--font-mono', 'monospace'),
    };
  }
  function sma(bars, n) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < bars.length; i += 1) {
      sum += bars[i].close;
      if (i >= n) sum -= bars[i - n].close;
      if (i >= n - 1) out.push({ time: bars[i].date, value: sum / n });
    }
    return out;
  }
  const CHART_RANGES = ['3m', '6m', '1y', '3y', '5y', 'max'];
  function businessDaysBetween(from, to) {
    const out = [];
    const d = new Date(`${from}T12:00:00Z`);
    const end = Date.parse(`${to}T12:00:00Z`);
    while (out.length < 800) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (d.getTime() > end) break;
      const wd = d.getUTCDay();
      if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }

  async function mountPriceChart(host, { ticker, currency, fc }) {
    if (!host) return;
    let LWC;
    try { LWC = await loadChartLib(); } catch { return; }
    const panel = host.querySelector('[data-chart-canvas]');
    const legend = host.querySelector('[data-chart-legend]');
    const status = host.querySelector('[data-chart-status]');
    const fallback = host.querySelector('[data-chart-fallback]');
    if (!panel) return;
    const theme = chartTheme();
    let digits = 2;
    const chart = LWC.createChart(panel, {
      autoSize: true,
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: theme.text, fontFamily: theme.font, fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderVisible: false, rightOffset: 6 },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      localization: { locale: locale === 'en' ? 'en-US' : 'fr-FR', priceFormatter: (v) => fmt(v, digits) },
    });
    const candles = chart.addSeries(LWC.CandlestickSeries, { upColor: theme.up, downColor: theme.down, borderVisible: false, wickUpColor: theme.up, wickDownColor: theme.down, priceLineColor: theme.accent });
    const line = chart.addSeries(LWC.LineSeries, { color: theme.hi, lineWidth: 2, visible: false, priceLineColor: theme.accent });
    const volume = chart.addSeries(LWC.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const ma20 = chart.addSeries(LWC.LineSeries, { color: theme.info, lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const ma50 = chart.addSeries(LWC.LineSeries, { color: theme.accent, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const fcSeries = ['p90', 'p50', 'p10'].map((k) => chart.addSeries(LWC.LineSeries, {
      color: k === 'p50' ? theme.accent : k === 'p90' ? theme.up : theme.down, lineWidth: k === 'p50' ? 2 : 1,
      lineStyle: k === 'p50' ? LWC.LineStyle.Solid : LWC.LineStyle.Dotted, lastValueVisible: true, priceLineVisible: false, title: k.toUpperCase(),
    }));
    const markers = LWC.createSeriesMarkers ? LWC.createSeriesMarkers(candles, []) : null;
    let barsByTime = new Map();
    let useLine = false;

    const fmtNum = (v) => (v === null || v === undefined ? t('common.missing') : price(v));
    const setLegend = (bar) => {
      if (!legend) return;
      if (!bar) { legend.textContent = ''; return; }
      legend.textContent = `${dateFr(bar.date)} · O ${fmtNum(bar.open)} · H ${fmtNum(bar.high)} · ${locale === 'en' ? 'L' : 'B'} ${fmtNum(bar.low)} · C ${fmtNum(bar.close)} ${currency || ''} · Vol ${bar.volume === null ? t('common.missing') : Number(bar.volume).toLocaleString(locale === 'en' ? 'en-US' : 'fr-FR')}`;
    };
    chart.subscribeCrosshairMove((param) => {
      const key = param?.time && typeof param.time === 'string' ? param.time : null;
      setLegend(key ? barsByTime.get(key) : null);
    });

    async function load(range) {
      host.querySelectorAll('[data-chart-range]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chartRange === range)));
      if (status) status.textContent = t('chart.loading');
      let data;
      try { data = await api(`/api/v1/companies/${encodeURIComponent(ticker)}/history?range=${range}`); }
      catch { if (status) status.textContent = t('chart.error'); return; }
      const bars = Array.isArray(data.bars) ? data.bars : [];
      if (!bars.length) { if (status) status.textContent = t('common.noPriceSeries'); return; }
      barsByTime = new Map(bars.map((b) => [b.date, b]));
      useLine = bars.some((b) => b.open === null || b.high === null || b.low === null);
      candles.applyOptions({ visible: !useLine });
      line.applyOptions({ visible: useLine });
      candles.setData(useLine ? [] : bars.map((b) => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })));
      line.setData(useLine ? bars.map((b) => ({ time: b.date, value: b.close })) : []);
      volume.setData(bars.filter((b) => b.volume !== null).map((b, i, arr) => ({
        time: b.date, value: b.volume,
        color: (i > 0 && b.close < arr[i - 1].close) ? `${theme.down}66` : `${theme.up}66`,
      })));
      ma20.setData(sma(bars, 20));
      ma50.setData(sma(bars, 50));
      const last = bars[bars.length - 1];
      digits = priceDigits(last.close);
      for (const series of [candles, line, ma20, ma50, ...fcSeries]) series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });
      const fcOk = fc && fc.target_date && fc.target_date > last.date && [fc.p10, fc.p50, fc.p90].every((v) => Number.isFinite(Number(v)));
      const fcDays = fcOk ? businessDaysBetween(last.date, fc.target_date) : [];
      ['p90', 'p50', 'p10'].forEach((k, i) => {
        const target = Number(fc?.[k]);
        fcSeries[i].setData(fcOk ? [{ time: last.date, value: last.close }, ...fcDays.map((d, j) => ({
          time: d, value: last.close + ((target - last.close) * (j + 1)) / fcDays.length,
        }))] : []);
      });
      if (markers) {
        markers.setMarkers(useLine ? [] : (data.dividends || []).filter((d) => barsByTime.has(d.ex_date)).map((d) => ({
          time: d.ex_date, position: 'belowBar', color: theme.accent, shape: 'circle', text: `D ${perShare(d.amount)}`,
        })));
      }
      if (fallback) fallback.hidden = true;
      panel.hidden = false;
      requestAnimationFrame(() => chart.timeScale().fitContent());
      setLegend(last);
      if (status) status.textContent = t('chart.summary', { n: data.count, from: data.from, to: data.to });
    }
    host.querySelectorAll('[data-chart-range]').forEach((btn) => btn.addEventListener('click', () => load(btn.dataset.chartRange)));

    const observer = new MutationObserver(() => {
      const th = chartTheme();
      chart.applyOptions({ layout: { textColor: th.text }, grid: { vertLines: { color: th.grid }, horzLines: { color: th.grid } } });
      candles.applyOptions({ upColor: th.up, downColor: th.down, wickUpColor: th.up, wickDownColor: th.down });
      line.applyOptions({ color: th.hi });
      ma20.applyOptions({ color: th.info });
      ma50.applyOptions({ color: th.accent });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    activeCharts.add(() => { observer.disconnect(); chart.remove(); });
    await load('1y');
  }

  async function renderFactorCard(host, ticker) {
    if (!host) return;
    const data = await api(`/api/v1/companies/${encodeURIComponent(ticker)}/factors`);
    if (!data || !data.available || !Array.isArray(data.factors) || !data.factors.length) return;
    const rows = data.factors.map((f) => {
      const pct = Math.max(0, Math.min(100, Number(f.percentile)));
      const favorable = f.favorable_extreme === 'high' ? pct >= 70 : f.favorable_extreme === 'low' ? pct <= 30 : false;
      const unfavorable = f.favorable_extreme === 'high' ? pct <= 30 : f.favorable_extreme === 'low' ? pct >= 70 : false;
      const tone = favorable ? 'var(--up)' : unfavorable ? 'var(--down)' : 'var(--text-low)';
      return `<tr>
        <th scope="row" class="t-num">${esc(f.factor)}</th>
        <td><div class="c-meter" role="img" aria-label="${t('factors.percentileAria', { p: fmt(pct) })}"><span style="width:${pct}%;background:${tone};"></span></div></td>
        <td class="t-num">${fmt(pct)}</td>
        <td>${f.favorable_extreme === 'high' ? t('factors.highFavorable') : f.favorable_extreme === 'low' ? t('factors.lowFavorable') : t('common.na')}</td>
        <td class="t-num">${f.rank_ic_mean === null ? t('common.missing') : fmt(f.rank_ic_mean)}</td>
      </tr>`;
    }).join('');
    host.querySelector('[data-factors-body]').innerHTML = `
      <p class="t-micro">${t('factors.intro', { date: esc(data.study.date || ''), n: data.study.universe ?? t('common.na'), h: data.study.horizon_sessions ?? t('common.na') })}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
        <thead><tr><th scope="col">${t('factors.colFactor')}</th><th scope="col">${t('factors.colPosition')}</th><th scope="col">${t('factors.colPercentile')}</th><th scope="col">${t('factors.colReading')}</th><th scope="col">${t('factors.colIc')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="t-micro">${t('factors.disclaimer')}</p>`;
    host.hidden = false;
  }

  function renderChartShell(quotes, fc) {
    return `<div class="c-chart" data-chart role="group" aria-label="${t('chart.groupAria')}">
      <div class="c-chart__bar">
        <div class="c-seg" role="group" aria-label="${t('chart.rangeAria')}">
          ${CHART_RANGES.map((r) => `<button type="button" class="c-seg__btn" data-chart-range="${r}" aria-pressed="false">${t(`chart.range.${r}`)}</button>`).join('')}
        </div>
        <span class="t-micro" data-chart-legend aria-hidden="true"></span>
      </div>
      <div class="c-chart__canvas" data-chart-canvas hidden></div>
      <div data-chart-fallback>${renderSvgChart(quotes, fc)}</div>
      <p class="t-micro" data-chart-status role="status" aria-live="polite"></p>
    </div>`;
  }

  const candleSize = (opts) => { const W = Math.max(480, Math.round(opts.width || 680)); return { W, tall: W > 900 ? 70 : 0 }; };

  function renderCandleChart(payload, opts = {}) {
    const candles = payload?.candles || [];
    if (candles.length < 2) return `<p class="t-micro">${esc(t('company.candlesUnavailable'))}</p>`;
    const showSma20 = opts.sma20 !== false;
    const showSma50 = opts.sma50 === true;
    const showRsi = opts.rsi === true;
    const ind = payload.indicators || {};
    const n = candles.length;
    const bars = candles.map((c) => {
      const close = Number(c.close);
      const open = Number.isFinite(c.open) ? Number(c.open) : close;
      const high = Number.isFinite(c.high) ? Math.max(Number(c.high), open, close) : Math.max(open, close);
      const low = Number.isFinite(c.low) ? Math.min(Number(c.low), open, close) : Math.min(open, close);
      return { date: c.date, open, high, low, close };
    });
    const { W, tall } = candleSize(opts);
    const pL = 52;
    const pR = 16;
    const priceTop = 16;
    const priceBottom = (showRsi ? 236 : 254) + tall;
    const rsiTop = 266 + tall;
    const rsiBottom = 342 + tall;
    const H = (showRsi ? 368 : 282) + tall;
    let minV = Math.min(...bars.map((b) => b.low));
    let maxV = Math.max(...bars.map((b) => b.high));
    const consider = (arr) => { for (const v of arr || []) if (typeof v === 'number' && Number.isFinite(v)) { if (v < minV) minV = v; if (v > maxV) maxV = v; } };
    if (showSma20) consider(ind.sma20);
    if (showSma50) consider(ind.sma50);
    const padV = (maxV - minV) * 0.05 || maxV * 0.01 || 0.01;
    minV -= padV;
    maxV += padV;
    const sy = (v) => priceTop + ((maxV - v) / (maxV - minV)) * (priceBottom - priceTop);
    const slot = (W - pL - pR) / n;
    const cx = (i) => pL + slot * (i + 0.5);
    const bodyW = Math.max(2, Math.min(14, slot * 0.62));
    const decimals = maxV >= 1000 ? 0 : maxV >= 100 ? 1 : priceDigits(maxV);

    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = minV + (i / 4) * (maxV - minV);
      const y = sy(v);
      grid += `<line x1="${pL}" y1="${y.toFixed(1)}" x2="${W - pR}" y2="${y.toFixed(1)}" stroke="var(--viz-grid)"/>`
        + `<text x="${pL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${fmt(v, decimals)}</text>`;
    }
    let bodies = '';
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      const up = b.close >= b.open;
      const color = up ? 'var(--up)' : 'var(--down)';
      const x = cx(i);
      const yOpen = sy(b.open);
      const yClose = sy(b.close);
      const top = Math.min(yOpen, yClose);
      const h = Math.max(1, Math.abs(yClose - yOpen));
      bodies += `<line x1="${x.toFixed(1)}" y1="${sy(b.high).toFixed(1)}" x2="${x.toFixed(1)}" y2="${sy(b.low).toFixed(1)}" stroke="${color}"/>`
        + `<rect x="${(x - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}"/>`;
    }
    const linePath = (arr) => {
      let d = '';
      let pen = false;
      for (let i = 0; i < n; i++) {
        const v = arr?.[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${sy(v).toFixed(1)} `;
        pen = true;
      }
      return d.trim();
    };
    let overlays = '';
    if (showSma20) overlays += `<path d="${linePath(ind.sma20)}" fill="none" stroke="var(--info)" stroke-width="1.5"/>`;
    if (showSma50) overlays += `<path d="${linePath(ind.sma50)}" fill="none" stroke="var(--accent)" stroke-width="1.5"/>`;

    let rsiSvg = '';
    if (showRsi) {
      const syR = (v) => rsiTop + ((100 - v) / 100) * (rsiBottom - rsiTop);
      let rsiLines = '';
      for (const level of [30, 50, 70]) {
        const y = syR(level);
        rsiLines += `<line x1="${pL}" y1="${y.toFixed(1)}" x2="${W - pR}" y2="${y.toFixed(1)}" stroke="var(--viz-grid)" stroke-dasharray="${level === 50 ? '2 4' : '4 4'}"/>`
          + `<text x="${pL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="9" fill="var(--text-low)">${level}</text>`;
      }
      let rsiPath = '';
      let pen = false;
      const rsi = ind.rsi14 || [];
      for (let i = 0; i < n; i++) {
        const v = rsi[i];
        if (typeof v !== 'number' || !Number.isFinite(v)) { pen = false; continue; }
        rsiPath += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${syR(v).toFixed(1)} `;
        pen = true;
      }
      rsiSvg = `<text x="${pL}" y="${rsiTop - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">RSI 14</text>`
        + rsiLines
        + `<path d="${rsiPath.trim()}" fill="none" stroke="var(--info)" stroke-width="1.4"/>`;
    }

    const firstDate = bars[0].date;
    const lastDate = bars[n - 1].date;
    return `<svg id="cndl-svg" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" tabindex="0" aria-label="${esc(t('company.candlesAria'))}">`
      + grid
      + bodies
      + overlays
      + rsiSvg
      + `<line x1="${pL}" y1="${priceTop}" x2="${pL}" y2="${priceBottom}" stroke="var(--accent-line)" visibility="hidden" id="cndl-v"/>`
      + `<text x="${pL}" y="${H - 6}" font-family="var(--font-mono)" font-size="10" fill="var(--text-low)">${esc(firstDate)}</text>`
      + `<text x="${W - pR}" y="${H - 6}" text-anchor="end" font-family="var(--font-mono)" font-size="10" fill="var(--text-mid)">${esc(lastDate)}</text>`
      + '</svg>';
  }

  function wireCandleCrosshair(container, caption, payload, opts = {}) {
    const bars = payload?.candles || [];
    const n = bars.length;
    if (n === 0) return;
    const svg = container.querySelector('#cndl-svg');
    if (!svg) return;
    const { W, tall } = candleSize(opts);
    const pL = 52;
    const pR = 16;
    const priceTop = 16;
    const priceBottom = (opts.rsi ? 236 : 254) + tall;
    const slot = (W - pL - pR) / n;
    const vLine = svg.querySelector('#cndl-v');
    let activeIdx = n - 1;
    const setCaption = (i) => {
      const c = bars[i];
      if (!caption) return;
      caption.textContent = t('company.candlesCaption', {
        date: dateFr(c.date),
        open: price(c.open),
        high: price(c.high),
        low: price(c.low),
        close: price(c.close),
      });
    };
    const focus = (i) => {
      activeIdx = Math.max(0, Math.min(n - 1, i));
      const x = pL + slot * (activeIdx + 0.5);
      vLine.setAttribute('x1', x.toFixed(1));
      vLine.setAttribute('x2', x.toFixed(1));
      vLine.setAttribute('y1', String(priceTop));
      vLine.setAttribute('y2', String(priceBottom));
      vLine.setAttribute('visibility', 'visible');
      setCaption(activeIdx);
    };
    const hide = () => { vLine.setAttribute('visibility', 'hidden'); setCaption(n - 1); };
    svg.addEventListener('mousemove', (e) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((e.clientX - rect.left) / rect.width) * W;
      focus(Math.floor((relX - pL) / slot));
    });
    svg.addEventListener('mouseleave', hide);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); focus(activeIdx - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); focus(activeIdx + 1); }
      else if (e.key === 'Escape') hide();
    });
    setCaption(n - 1);
  }

  const reviewChip = (f) => (f && f.review_flagged === 1 ? ` <span class="c-chip c-chip--warn" title="${t('common.reviewTitle')}">${t('common.review')}</span>` : '');
  const reviewReasons = (f) => (f?.review_flagged === 1 ? (parseJson(f.model_json, {}).review_reasons || []).map((reason) => t(`review.${reason}`)) : []);
  const strategySubnav = (current) => `<nav aria-label="${t('strategies.subnavLabel')}" style="display:flex;gap:8px;flex-wrap:wrap;">
    ${[['/strategies', t('strategies.subnavOverview')], ['/discord', t('strategies.subnavDiscord')], ['/assistant', t('strategies.subnavAssistant')]].map(([href, label]) => `<a href="${href}" data-link class="c-btn c-btn--sm ${href === current ? 'c-btn--primary' : 'c-btn--ghost'}" ${href === current ? 'aria-current="page"' : ''}>${label}</a>`).join('')}
  </nav>`;
  const pageHeader = (kicker, title, actions = '') => `
    <div class="c-page-head">
      <div style="min-width:0;overflow-wrap:anywhere;"><span class="t-micro">${kicker}</span><h1>${title}</h1></div>
      <div class="c-page-head__actions">${actions}</div>
    </div>`;

  // ===== src/web/client/12-viz.js =====

  const kindTag = (kind) => `<span class="c-kind c-kind--${kind}">${t(`kind.${kind}`)}</span>`;
  const isDemoRow = (source) => /^seed:/.test(String(source || ''));
  const sourceTag = (sources, kind = 'real') => (sources.length ? kindTag(sources.some(isDemoRow) ? 'demo' : kind) : '');
  const missingTag = () => `<span class="c-chip c-chip--missing">${t('kind.missing')}</span>`;
  const val = (v, d = 2, unit = '') => (num(v) === null ? missingTag() : `${fmt(v, d)}${unit}`);
  const rounded = (v, d) => Number(Number(v).toFixed(d)) || 0;
  const signed = (v, d = 2, unit = '') => (num(v) === null ? missingTag() : `${rounded(v, d) > 0 ? '+' : ''}${fmt(rounded(v, d), d)}${unit}`);
  const detached = (row) => (row?.dividend ? `<br><span class="t-micro">${t('common.dividendDetached', { amount: `${fmt(row.dividend.amount, 2)} ${esc(row.dividend.currency)}`, pct: signed(row.dividend.change_excluding_pct, 2, ' %') })}</span>` : '');
  const compact = (v) => new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 3 }).format(Number(v));
  const signedClass = (v, d = 6) => (num(v) === null || rounded(v, d) === 0 ? '' : Number(v) > 0 ? 't-up' : 't-down');

  const vizSpecs = new Map(); // by id, only from the text of the page to its drawing
  const vizOf = new WeakMap(); // element -> its chart: forgotten with the element. Kept by id, every chart ever seen stayed in memory
  let vizCount = 0;
  let vizObserver = null;

  function viz(spec) {
    vizCount += 1;
    const id = `viz-${vizCount}`;
    vizSpecs.set(id, spec);
    const legend = spec.series.length > 1
      ? `<div class="c-viz__legend">${spec.series.map((s) => `<span><i style="color:${s.color};${s.dash ? 'border-top-style:dashed;' : ''}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
    const last = new Map();
    spec.series.forEach((s, i) => s.points.forEach(([date, v]) => { const m = date.slice(0, 7); const row = last.get(m) || { date, v: [] }; if (date >= row.date) row.date = date; row.v[i] = v; last.set(m, row); }));
    const rows = [...last.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    return `<div class="c-viz-block l-stack" style="gap:8px;">${legend}<div class="c-viz" data-viz="${id}" style="min-height:${spec.height || 220}px;"></div>
      <details class="c-details"><summary>${t('cc.table')}</summary><div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(spec.label)}" style="max-height:300px;overflow:auto;"><table class="c-table"><thead><tr><th scope="col">${t('cc.date')}</th>${spec.series.map((s) => `<th scope="col" class="is-num">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.date)}</td>${spec.series.map((_, i) => `<td class="is-num">${val(r.v[i], spec.digits ?? 1)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details></div>`;
  }

  function niceTicks(lo, hi, count = 4) {
    const raw = (hi - lo) / count || 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    return out;
  }

  function drawViz(el) {
    const id = el.getAttribute('data-viz'); const spec = vizOf.get(el) ?? vizSpecs.get(id);
    if (!spec) return;
    vizOf.set(el, spec); vizSpecs.delete(id);
    const W = Math.max(240, Math.round(el.clientWidth || 640));
    const H = spec.height || 220;
    const dates = [...new Set(spec.series.flatMap((s) => s.points.map((p) => p[0])))].sort();
    const index = new Map(dates.map((d, i) => [d, i]));
    const values = spec.series.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite);
    if (dates.length < 2 || !values.length) return;
    let lo = Math.min(...values); let hi = Math.max(...values);
    if (spec.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
    lo -= spec.zero && lo === 0 ? 0 : pad; hi += spec.zero && hi === 0 ? 0 : pad;
    const axisDigits = hi - lo < 5 ? 1 : 0;
    const pL = Math.max(...niceTicks(lo, hi).map((v) => `${fmt(v, axisDigits)}${spec.unit || ''}`.length)) * 6.4 + 10;
    const pT = 8; const pB = 22; const pR = 6;
    const x = (i) => pL + (i / (dates.length - 1)) * (W - pL - pR);
    const y = (v) => pT + ((hi - v) / (hi - lo)) * (H - pT - pB);
    const grid = niceTicks(lo, hi).map((v) => `<line x1="${pL}" x2="${W - pR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--viz-grid)"/><text x="${pL - 8}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${fmt(v, axisDigits)}${spec.unit || ''}</text>`).join('');
    const years = (Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 31_557_600_000;
    const slots = Math.max(2, Math.min(7, Math.floor((W - pL) / 110)));
    let at0 = Array.from({ length: slots }, (_, k) => Math.round((k / (slots - 1)) * (dates.length - 1)));
    if (years > 3) {
      at0 = dates.map((d, i) => i).filter((i) => i && dates[i].slice(0, 4) !== dates[i - 1].slice(0, 4));
      const every = Math.ceil(at0.length / Math.max(2, Math.floor((W - pL) / 60)));
      at0 = at0.filter((_, k) => k % every === 0);
    }
    const dateLabel = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', year: years > 3 ? 'numeric' : '2-digit', ...(years > 3 ? {} : { month: 'short' }) });
    const xAxis = at0.map((i) => `<text x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="${x(i) - pL < 24 && years <= 3 ? 'start' : W - pR - x(i) < 24 ? 'end' : 'middle'}">${esc(dateLabel.format(new Date(dates[i])))}</text>`).join('');
    const lines = spec.series.map((s) => {
      const pts = s.points.filter((p) => Number.isFinite(p[1]));
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(index.get(p[0])).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
      const base = y(spec.zero ? 0 : lo).toFixed(1);
      const area = s.area && pts.length ? `<path d="${d}L${x(index.get(pts.at(-1)[0])).toFixed(1)} ${base}L${x(index.get(pts[0][0])).toFixed(1)} ${base}Z" fill="${s.color}" fill-opacity=".13"/>` : '';
      return `${area}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    }).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" tabindex="0" aria-label="${esc(`${spec.label}. ${t('cc.chartHint')}`)}">${grid}${xAxis}${lines}<g data-cursor hidden><line y1="${pT}" y2="${H - pB}" stroke="var(--line-strong)"/></g></svg><div class="c-viz__tip" hidden role="status"></div>`;
    const byDate = spec.series.map((s) => new Map(s.points));
    const svg = el.querySelector('svg'); const cursor = el.querySelector('[data-cursor]'); const tip = el.querySelector('.c-viz__tip');
    let at = dates.length - 1;
    const show = (i) => {
      at = Math.max(0, Math.min(dates.length - 1, i));
      cursor.removeAttribute('hidden'); cursor.setAttribute('transform', `translate(${x(at).toFixed(1)} 0)`);
      tip.innerHTML = `<div class="t-low">${dateFr(dates[at])}</div>${spec.series.map((s, k) => `<div style="display:flex;justify-content:space-between;gap:12px;"><span><i style="display:inline-block;width:8px;height:8px;margin-right:6px;background:${s.color};"></i>${esc(s.name)}</span><span class="t-num">${num(byDate[k].get(dates[at])) === null ? t('common.dash') : `${fmt(byDate[k].get(dates[at]), spec.digits ?? 1)}${spec.unit || ''}`}</span></div>`).join('')}`;
      tip.hidden = false;
      const left = x(at) > W / 2 ? x(at) - tip.offsetWidth - 10 : x(at) + 10;
      tip.style.transform = `translate(${Math.max(0, Math.min(W - tip.offsetWidth, left))}px, 4px)`;
    };
    const hide = () => { cursor.setAttribute('hidden', ''); tip.hidden = true; };
    svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); show(Math.round((((e.clientX - r.left) / r.width) * W - pL) / (W - pL - pR) * (dates.length - 1))); });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
      if (step) { e.preventDefault(); show(tip.hidden ? at : at + step); } else if (e.key === 'Escape') hide();
    });
  }

  function mountViz(scope = root) {
    const nodes = [...scope.querySelectorAll('[data-viz]')];
    if (vizObserver) vizObserver.disconnect();
    nodes.forEach(drawViz);
    if (typeof ResizeObserver !== 'function' || !nodes.length) return;
    const widths = new Map(nodes.map((n) => [n, n.clientWidth]));
    vizObserver = new ResizeObserver((entries) => requestAnimationFrame(() => entries.forEach(({ target }) => { if (target.isConnected && Math.abs(target.clientWidth - widths.get(target)) > 1) { widths.set(target, target.clientWidth); drawViz(target); } }))); // drawn at the next image: drawing now would change the size that is being told
    nodes.forEach((n) => vizObserver.observe(n));
  }

  function correlationHeat({ tickers, matrix }, label) {
    if (!matrix.some((row, i) => row.some((v, j) => i !== j && num(v) !== null))) return emptyState(t('market.correlationNone'));
    const cell = (v, i, j) => {
      if (i === j) return `<td class="t-low">1</td>`;
      if (num(v) === null) return `<td class="t-low" title="${t('kind.missing')}">${t('common.dash')}</td>`;
      const share = Math.min(46, Math.round(Math.abs(v) * 46));
      return `<td style="background:color-mix(in srgb, var(${v >= 0 ? '--cat-1' : '--cat-2'}) ${share}%, var(--bg-elev-1));">${fmt(v, 2)}</td>`;
    };
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(label)}" data-export="off"><table class="c-heat" data-export="off"><thead><tr><td></td>${tickers.map((x) => `<th scope="col">${esc(x.split('.')[0])}</th>`).join('')}</tr></thead><tbody>${matrix.map((row, i) => `<tr><th scope="row">${esc(tickers[i].split('.')[0])}</th>${row.map((v, j) => cell(v, i, j)).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  const barRow = ({ label, value, text, max, limit = null, tone = 'var(--cat-1)' }) => `<li><span>${label}</span><span class="c-bars__track" aria-hidden="true"><span class="c-bars__fill" style="width:${Math.max(0, Math.min(100, (value / max) * 100)).toFixed(1)}%;background:${tone};"></span>${limit === null ? '' : `<span class="c-bars__limit" style="left:${Math.min(100, (limit / max) * 100).toFixed(1)}%;"></span>`}</span><span class="t-num">${text}</span></li>`;

  function divergingBar(value, max, { width = 120 } = {}) {
    if (num(value) === null) return ''; // the number beside the bar already says that it is missing
    const half = Math.min(50, (Math.abs(value) / max) * 50);
    return `<span aria-hidden="true" style="position:relative;display:inline-block;width:${width}px;height:10px;background:var(--bg-elev-3);vertical-align:middle;"><span style="position:absolute;top:0;bottom:0;${value >= 0 ? 'left:50%' : `left:${(50 - half).toFixed(1)}%`};width:${half.toFixed(1)}%;background:var(${value >= 0 ? '--up' : '--down'});"></span><span style="position:absolute;top:-2px;bottom:-2px;left:50%;width:1px;background:var(--text-mid);"></span></span>`;
  }

  const panel = (title, body, { tag = '', link = '', foot = '', flush = false, attrs = '' } = {}) => `<section class="c-panel"${attrs ? ` ${attrs}` : ''}><div class="c-panel__head"><h2>${title}</h2><div class="c-list__row">${tag}${link}</div></div><div class="c-panel__body${flush ? ' c-panel__body--flush' : ''}">${body}</div>${foot ? `<div class="c-panel__foot">${foot}</div>` : ''}</section>`;
  const emptyState = (title, hint = '', action = '') => `<div class="c-empty"><strong>${title}</strong>${hint ? `<p>${hint}</p>` : ''}${action}</div>`;
  const strip = (items) => `<dl class="c-strip" data-n="${items.length}">${items.map(({ k, v, n = '', text = false }) => `<div><dt>${k}</dt><dd${text ? ' class="is-text"' : ''}>${v}</dd>${n ? `<dd class="c-strip__n" style="font-family:var(--font-ui);font-size:12px;font-weight:400;color:var(--text-low);">${n}</dd>` : ''}</div>`).join('')}</dl>`;
  const authGate = (title, text) => `<div class="l-stack">${pageHeader('', title)}<section class="c-panel">${emptyState(t('gate.title'), text, `<a href="/admin" data-link class="c-btn c-btn--primary c-btn--sm">${t('research.lockedCta')}</a>`)}</section></div>`;
  const emptyRow = (columns, text) => `<tr><td colspan="${columns}" class="t-low">${text}</td></tr>`;
  const seeLink = (href) => `<a href="${href}" data-link>${t('cc.see')}</a>`;
  const skeleton = () => `<div class="c-skel" role="status" aria-label="${t('common.loading')}"><i></i><i></i><i></i></div>`;

  async function sessionScopes() {
    try { const me = await api('/api/v1/auth/me'); return me.authenticated ? (me.principal.scopes || []) : []; } catch { return []; }
  }
  const canDo = (scopes, scope) => scopes.includes(scope) || scopes.includes('admin:jobs');
  const quotaText = (q) => ['minute', 'hour', 'day'].filter((unit) => q?.[`${unit}_limit`]).map((unit) => t(`quota.${unit}`, { used: fmt(q[`${unit}_used`] ?? 0, 0), limit: fmt(q[`${unit}_limit`], 0) })).join(' · ');
  const closeOrigin = (date, source, verified) => `${dateFr(date) || t('common.dateUnknown')} · ${sourceLabel(source)}${verified ? '' : `<br>${t('common.closedUnverified')}`}`;
  const loginHint = (scope) => `<p class="t-micro">${t('cc.loginNeeded', { scope: esc(scope) })} <a href="/admin" data-link>${t('cc.loginToAct')}</a></p>`;
  // ===== src/web/client/14-command.js =====
  const STATE_TONE = { simulation_candidate: 'up', opportunity_rejected: 'down', risk_restriction: 'down', elevated_uncertainty: 'warn', insufficient_information: 'missing', no_actionable_conclusion: 'fait' };
  const stateChip = (state) => `<span class="c-chip c-chip--${STATE_TONE[state] || 'fait'}">${t(`state.${state}`)}</span>`;
  const REGIME_TONE = { bullish: 'up', bearish: 'down', stress: 'down', sideways: 'fait' };
  const SHARE_REASONS = new Set(['coverage_too_low', 'signals_contradict', 'uncertainty_too_high']);
  const reasonText = (r) => {
    const d = (v) => (num(v) === null ? t('kind.missing') : fmt(v, Number.isInteger(v) ? 0 : Math.abs(v) < 0.1 ? 3 : 2));
    if (r.code.startsWith('risk_')) return brokenLimit({ rule: r.code.slice(5), observed: r.value, limit: r.limit });
    if (r.code === 'forecast_skill_not_demonstrated') return t(`reason.${r.code}`, { value: num(r.value) === null ? t('kind.missing') : signed(r.value * 100, 1, '\u00a0%'), limit: signed(r.limit * 100, 0, '\u00a0%') });
    const share = (v) => (num(v) === null ? t('kind.missing') : `${fmt(v * 100, 0)}\u00a0%`);
    if (SHARE_REASONS.has(r.code)) return t(`reason.${r.code}`, { value: share(r.value), limit: share(r.limit) });
    return t(`reason.${r.code}`, { value: d(r.value), limit: d(r.limit) });
  };
  const protectionLabel = (p) => (p ? t(`risk.protection.${p.state}`) : t('risk.protection.none'));

  const againstLimit = (rule, observed, limit) => { const counted = rule === 'position_count' || rule === 'order_rate'; return `${val(observed, counted ? 0 : 1)} / ${fmt(limit, Number.isInteger(Number(limit)) ? 0 : Number.isInteger(Number(limit) * 10) ? 1 : 2)}${counted ? '' : ' %'}`; };

  function limitBars(limits) {
    return `<ul class="c-bars">${limits.map((l) => barRow({
      label: t(`rule.${l.rule}`), value: num(l.usage_pct) ?? 0, max: 120, limit: 100,
      tone: l.breached ? 'var(--down)' : l.usage_pct >= 80 ? 'var(--warn)' : 'var(--cat-1)',
      text: againstLimit(l.rule, l.observed, l.limit),
    })).join('')}</ul>`;
  }

  function regimeSummary(r) {
    return strip([
      { k: t('cc.regime'), v: `<span class="c-chip c-chip--${REGIME_TONE[r.regime] || 'missing'}">${t(`regime.${r.regime}`)}</span>`, text: true },
      { k: t('regime.volatility'), v: t(`regime.${r.volatility_state}`), text: true },
      { k: t('regime.liquidity'), v: t(`regime.${r.liquidity_state}`), text: true },
      { k: t('regime.uncertainty'), v: num(r.uncertainty) === null ? missingTag() : `${fmt(r.uncertainty * 100, 0)} %` },
    ]);
  }

  const regimeChart = (r, height) => viz({ label: t('regime.index'), height, digits: 1, series: [{ name: t('regime.index'), color: 'var(--cat-1)', points: r.index, area: true }] });

  function decisionTable(items) {
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('cc.decisions')}"><table class="c-table">
      <thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('decisions.state')}</th><th scope="col">${t('decisions.score')}</th><th scope="col" class="is-num">${t('decisions.uncertainty')}</th><th scope="col">${t('decisions.why')}</th></tr></thead>
      <tbody>${items.map((d) => `<tr><td><a href="/decisions/${encodeURIComponent(d.ticker)}" data-link class="t-mono" title="${esc(d.name || '')}">${esc(d.ticker)}</a></td><td>${stateChip(d.state)}</td>
        <td data-value="${d.score ?? ''}" style="white-space:nowrap;">${divergingBar(d.score, 1, { width: 72 })} <span class="t-num">${signed(d.score)}</span></td><td class="is-num">${num(d.uncertainty) === null ? missingTag() : `${fmt(d.uncertainty * 100, 0)} %`}</td>
        <td style="min-width:150px;">${d.reasons[0] ? reasonText(d.reasons[0]) : t('common.dash')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function exchangeHours(exchanges) {
    const same = Map.groupBy(exchanges, (e) => [e.open, e.closed_for, e.holiday, e.changes_at].join('|'));
    return [...same.values()].slice(0, 3).map((list) => { const [e] = list; const names = list.map((x) => t(`exchange.${x.exchange}`)).join(', '); const at = esc(new Intl.DateTimeFormat(locale, { ...(e.open ? {} : { weekday: 'short', day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' }).format(new Date(e.changes_at)));
      return e.open ? t('cc.exchangeOpen', { names, at }) : t('cc.exchangeClosed', { names: e.holiday ? `${names} (${storedLabel(e.holiday)})` : names, at }); });
  }

  function collectionText(system) {
    const { sequence, last_bar: lastBar } = system;
    if (sequence) return `<strong>${t(sequence.first ? 'cc.firstCollection' : sequence.missed ? 'cc.catchingUp' : 'cc.collecting')}</strong><span>${t('cc.collectingStep', { step: sequence.step, total: sequence.total, job: jobLabel(sequence.job) })}</span>${sequence.first ? `<span class="t-micro">${t('cc.firstCollectionHint')}</span>` : ''}`;
    if (lastBar) return '';
    return `<strong>${t('cc.noPrices')}</strong><span>${t(system.data_mode === 'live' ? 'cc.noPricesLive' : 'cc.noPricesLocal')}</span>`;
  }
  let collectionTimer = null;
  const resultsOf = (cc) => `${cc.system.last_bar}|${cc.decisions.as_of}`;
  function collectionNotice(cc) {
    const { system } = cc;
    const text = collectionText(system);
    clearTimeout(collectionTimer);
    if (system.sequence || (!system.last_bar && system.data_mode === 'live')) collectionTimer = setTimeout(() => followCollection(Boolean(system.sequence), text, resultsOf(cc)), 5000);
    return text ? `<div id="collection-notice" class="c-card" role="status">${text}</div>` : '';
  }
  async function followCollection(running, shown, results) {
    const notice = document.getElementById('collection-notice');
    if (!notice) return;
    const answer = await api('/api/v1/command-center').catch(() => null); // no answer: tried again in 5 s
    const system = answer?.system;
    if (!notice.isConnected) return;
    const arrived = answer && resultsOf(answer) !== results && !root.contains(document.activeElement);
    if (arrived || (running && system && !system.sequence)) { await renderDashboard(); return; }
    const text = system ? collectionText(system) : shown;
    if (text !== shown) notice.innerHTML = text;
    collectionTimer = setTimeout(() => followCollection(running || Boolean(system?.sequence), text, results), 5000);
  }

  const trendCaveat = (models = []) => (models.some((m) => m.name === 'aegis-regime-trend' && m.status === 'validated') ? '' : t('regime.trendCaveat'));

  function commandSections(cc, regimePayload) {
    const s = cc.system;
    const src = s.sources;
    const pf = cc.portfolio;
    const locked = cc.portfolio_locked ? emptyState(t('cc.private'), '', `<a href="/admin" data-link class="c-btn c-btn--sm">${t('cc.loginToRead')}</a>`) : '';
    const r = regimePayload?.regime;
    const alertText = (a) => (a.code === 'stock_stopped' ? t('alert.stock_stopped', { ticker: esc(a.detail), date: dateFr(a.at) })
      : `${t(`alert.${a.code}`)}${a.detail ? `${t('common.colon')}${a.code === 'limit_breached' ? `${t(`rule.${a.detail}`)} ${againstLimit(a.detail, a.observed, a.limit)}` : a.code === 'sources_down' ? sourceNames(a.detail.split(', ')) : jobLabel(a.detail)}` : ''}`);
    const alerts = cc.alerts.length ? `<ul class="c-list">${cc.alerts.map((a) => `<li class="c-list__row"><span class="c-status c-status--${a.level === 'critical' ? 'down' : a.level === 'warning' ? 'degraded' : 'info'}"><span class="c-status__dot"></span><span>${alertText(a)}</span></span><span class="t-micro">${a.at && a.code !== 'stock_stopped' ? dateTimeFr(a.at) : ''}</span></li>`).join('')}</ul>` : `<div class="c-empty"><p>${t('cc.noAlerts')}</p></div>`;
    return `
      ${strip([
        { k: t('cc.engine'), v: s.running.length ? t('cc.running') : t(`cc.engine.${s.engine}`), n: t(`cc.engineNote.${s.data_mode === 'live' ? 'live' : 'local'}`), text: true },
        s.data_mode === 'live' ? { k: t('cc.sources'), v: `${src.ok} / ${src.total}`, n: src.ok === src.total ? t('cc.sourcesOk') : t('cc.sourcesNote', { degraded: src.degraded, down: src.down, never: src.never_run }) }
          : { k: t('cc.sources'), v: t('cc.sourcesOff'), n: t('cc.sourcesOffNote', { n: src.total }), text: true },
        { k: t('cc.lastSync'), v: s.last_sync ? dateTimeFr(s.last_sync.ended_at) : s.data_mode === 'live' ? missingTag() : t('cc.lastSyncOff'), n: s.last_sync ? jobLabel(s.last_sync.job) : '', text: true },
        { k: t('cc.lastBar'), v: s.last_bar ? dateFr(s.last_bar) : missingTag(), n: [t('cc.lastBarNote', { n: s.tickers_with_quotes }), ...exchangeHours(s.exchanges)].join('<br>'), text: true },
        { k: t('cc.simulation'), v: locked ? t('cc.privateShort') : protectionLabel(cc.risk.protection), n: pf ? storedLabel(pf.name) : '', text: true },
        { k: t('cc.modelsValidated'), v: `${cc.models.validated} / ${cc.models.total}`, n: t('cc.modelsNote', { rejected: cc.models.rejected, active: cc.models.active }) },
      ])}
      <div class="c-desk">
        ${panel(t('cc.decisions'), cc.decisions.items.length ? decisionTable(cc.decisions.items) : emptyState(t('decisions.empty'), t('decisions.emptyHint')), { flush: true, tag: cc.decisions.as_of ? `<span class="t-micro">${t('cc.asOf', { date: dateFr(cc.decisions.as_of) })}</span>` : '', link: seeLink('/decisions') })}
        ${panel(t('cc.regime'), r ? `${regimeSummary(r)}<div style="padding:12px 14px;">${regimeChart(r, 150)}</div>` : emptyState(t('regime.empty')), { flush: true, tag: r ? kindTag('estimated') : '', link: seeLink('/marche'), foot: r ? trendCaveat(regimePayload.validation) : '' })}
        ${panel(t('cc.alerts'), alerts, { flush: true, link: `<a href="/status" data-link>${t('cc.see')}</a>` })}
        ${panel(t('cc.risk'), locked || cc.risk.limits ? locked || limitBars(cc.risk.limits) : `<p>${t('risk.limitsEmpty')}</p>`, { link: seeLink('/risque') })}
        ${panel(t('cc.portfolio'), locked || pf ? locked || `${strip([{ k: t('sim.equity'), v: `${fmt(pf.equity, 0)} ${esc(pf.currency)}` }, { k: t('sim.return'), v: `<span class="${signedClass(pf.return_pct)}">${signed(pf.return_pct, 2, ' %')}</span>` }])}${pf.curve.length > 1 ? `<div style="padding:12px 14px;">${viz({ label: t('sim.curve'), height: 190, digits: 0, series: [{ name: t('sim.curve'), color: 'var(--info)', points: pf.curve, area: true }] })}</div>` : ''}` : emptyState(t('sim.none'), '', `<a href="/simulation" data-link class="c-btn c-btn--sm">${t('sim.create')}</a>`), { flush: true, tag: kindTag('simulated'), link: seeLink('/portefeuille') })}
        ${panel(t('cc.modules'), s.modules.length ? `<ul class="c-bars">${s.modules.map((m) => barRow({ label: t(`module.${m.id}`), value: m.coverage.ok, max: Math.max(1, m.coverage.total), text: `${m.coverage.ok} / ${m.coverage.total}`, tone: m.coverage.ok ? 'var(--cat-1)' : 'transparent' })).join('')}</ul>` : `<p>${t('cc.modulesEmpty')}</p>`, { foot: s.modules.length ? t('cc.modulesNote') : '' })}
      </div>`;
  }

  function validityRows(validation) {
    return validation.map((m) => {
      const v = m.validation; const pts = (x) => (num(x) === null ? null : x * 100);
      return `<li><div class="c-list__row"><span>${t(`market.validity.${m.name}`)}</span><span class="c-chip c-chip--${m.status === 'rejected' ? 'down' : m.status === 'candidate' ? 'missing' : 'up'}">${t(`modelStatus.${m.status}`)}</span></div>
        <span class="t-num">${signed(pts(v.edge?.mean), 1)} pt <span class="t-low">${t('models.ci', { low: val(pts(v.edge?.ci_low), 1), high: val(pts(v.edge?.ci_high), 1) })}</span></span></li>`;
    }).join('');
  }

  async function renderMarket() {
    root.innerHTML = skeleton();
    const [payload, risk, macro, news] = await Promise.all([api('/api/v1/regime'), api('/api/v1/risk').catch(() => null), api('/api/v1/macro').catch(() => null), api('/api/v1/news?limit=8').catch(() => null)]);
    const r = payload.regime;
    const m = r?.metrics || {};
    const pctOf = (v) => (num(v) === null ? missingTag() : `${fmt(v * 100, 1)} %`);
    const measures = [['trend_vs_ma200', pctOf], ['return_63', pctOf], ['drawdown', pctOf], ['volatility_20', pctOf], ['volatility_percentile', pctOf], ['breadth_above_ma200', pctOf], ['liquidity_ratio', (v) => val(v, 2)], ['markov_p_high_volatility', pctOf]];
    const drift = payload.drift;
    const macroRows = macro ? [...macro.policy_rates, ...macro.yields, ...macro.derived, ...macro.inflation] : [];
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('market.kicker', { date: r ? t('cc.asOf', { date: dateFr(r.as_of) }) : '' }), t('market.title'), `<a href="/movers" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.movers')}</a><a href="/calendrier" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.calendar')}</a>`)}
      ${r ? regimeSummary(r) : emptyState(t('regime.empty'), t('decisions.emptyHint'))}
      ${r ? `<div class="c-asym">
        ${panel(t('regime.index'), regimeChart(r, 280), { tag: kindTag('historical'), foot: t('regime.indexNote', { n: r.basket?.size ?? t('common.na') }) })}
        <div class="l-stack" style="gap:12px;">
          ${panel(t('market.measures'), `<dl class="c-kv">${measures.map(([k, f]) => `<dt>${t(`market.m.${k}`)}</dt><dd>${f(m[k])}</dd>`).join('')}</dl><div class="c-list__row" style="justify-content:flex-start;">${Object.entries(r.votes || {}).map(([k, v]) => `<span class="c-chip">${t(`market.vote.${k}`)}${t('common.colon')}${t(`market.vote.${v > 0 ? 'up' : v < 0 ? 'down' : 'flat'}`)}</span>`).join('')}</div>`, { tag: kindTag('estimated') })}
        </div></div>` : ''}
      <div class="c-grid-2">
        ${panel(t('market.validity'), payload.validation.length ? `<ul class="c-list">${validityRows(payload.validation)}</ul>` : emptyState(t('market.validity.none')), { flush: true, link: seeLink('/modeles'), foot: publishedStudyNote(payload.validation) })}
        ${panel(t('market.drift'), `<span><span class="c-chip c-chip--${drift.status === 'stable' ? 'up' : drift.status === 'drift_detected' ? 'warn' : 'missing'}">${t(`market.drift.${drift.status}`)}</span></span>${drift.market_distribution ? `<p>${t('market.driftNote', { recent: drift.recent_sessions, reference: drift.reference_sessions, p: fmt(drift.market_distribution.p_value, 2) })}</p>` : ''}<p class="t-micro">${t('market.historyNote', { n: payload.history.length })}</p>`)}
      </div>
      <div class="c-grid-2">
        ${panel(t('market.macro'), macroRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('market.macro')}"><table class="c-table"><thead><tr><th scope="col">${t('market.indicator')}</th><th scope="col" class="is-num">${t('cc.value')}</th><th scope="col">${t('market.period')}</th></tr></thead><tbody>${macroRows.map((x) => `<tr><td title="${esc(x.source || x.formula || '')}">${indicatorLabel(x.indicator)}</td><td class="is-num">${val(x.value, 2)} ${storedLabel(x.unit)}</td><td class="u-nowrap" data-value="${esc(x.period)}">${periodText(x.period)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty">${missingTag()}</div>`, { flush: true, tag: sourceTag(macroRows.map((x) => x.source)), foot: t('market.macroSource') })}
        ${risk ? panel(t('market.correlation'), correlationHeat(risk.correlation, t('market.correlation')), { tag: kindTag('historical'), foot: t('market.correlationNote', { n: risk.correlation.window }) }) : ''}
      </div>
      ${panel(t('market.news'), news?.news.length ? `<ul class="c-list">${news.news.map((n) => `<li>${externalLink(n.url, esc(n.title), { http: true, otherwise: `<span>${esc(n.title)}</span>` })}<span class="t-micro">${dateFr(n.date)} · ${sourceLabel(n.source)}${n.tickers.length ? ` · ${esc(n.tickers.join(', '))}` : ''}</span></li>`).join('')}</ul>` : emptyState(t('market.newsEmpty')), { flush: true, tag: sourceTag((news?.news || []).map((n) => n.source)) })}
    </div>`;
    mountViz();
  }
  // ===== src/web/client/16-decisions.js =====
  async function renderDecisions(state = '') {
    const again = drawAgain(renderDecisions);
    if (!state) root.innerHTML = skeleton();
    const [data, scopes] = await Promise.all([api('/api/v1/decisions'), sessionScopes()]);
    const all = data.decisions;
    const shown = state ? all.filter((d) => d.state === state) : all;
    const asOf = all.map((d) => d.as_of).sort().at(-1);
    const count = (s) => all.filter((d) => d.state === s).length;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('decisions.kicker', { date: asOf ? t('cc.asOf', { date: dateFr(asOf) }) : '' }), t('decisions.title'), canDo(scopes, 'write:analyses') ? `<button type="button" class="c-btn c-btn--primary c-btn--sm" id="decisions-refresh"><span class="c-btn__spinner" aria-hidden="true"></span>${t('decisions.refresh')}</button>` : `<a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('cc.loginToAct')}</a>`)}
      ${all.length ? `<div class="c-seg" role="group" aria-label="${t('decisions.state')}">${['', ...data.states].map((s) => `<button type="button" class="c-seg__btn" data-state="${s}" aria-pressed="${s === state}">${s ? t(`state.${s}`) : t('decisions.all')} (${s ? count(s) : all.length})</button>`).join('')}</div>
        ${state ? `<p>${t(`stateHelp.${state}`)}</p>` : ''}
        <section class="c-panel"><div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('decisions.title')}"><table class="c-table">
          <thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('decisions.state')}</th><th scope="col">${t('cc.reason')}</th><th scope="col">${t('decisions.score')}</th><th scope="col" class="is-num">${t('decisions.uncertainty')}</th><th scope="col" class="is-num">${t('decisions.coverage')}</th><th scope="col" class="is-num">${t('decisions.contradiction')}</th><th scope="col" class="is-num">${t('decisions.netEdge')}</th></tr></thead>
          <tbody>${shown.map((d) => `<tr><td><a href="/decisions/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a><br><span class="t-micro">${esc(d.name || '')}</span></td><td>${stateChip(d.state)}</td>
            <td style="min-width:220px;">${d.reasons.map((x) => `<div>${reasonText(x)}</div>`).join('')}</td>
            <td data-value="${d.score ?? ''}" style="white-space:nowrap;">${divergingBar(d.score, 1, { width: 50 })} <span class="t-num">${signed(d.score)}</span></td>
            <td class="is-num">${val(d.uncertainty * 100, 0, ' %')}</td><td class="is-num">${val(d.coverage * 100, 0, ' %')}</td><td class="is-num">${val(d.contradiction * 100, 0, ' %')}</td><td class="is-num ${signedClass(d.net_edge_pct)}">${signed(d.net_edge_pct, 1, ' %')}</td></tr>`).join('') || `<tr><td colspan="8">${t('decisions.empty')}</td></tr>`}</tbody></table></div>
          <div class="c-panel__foot">${t('decisions.signalNote')}</div></section>` : `<section class="c-panel">${emptyState(t('decisions.empty'), t('decisions.emptyHint'))}</section>`}
    </div>`;
    root.querySelectorAll('[data-state]').forEach((b) => b.addEventListener('click', () => renderDecisions(b.dataset.state)));
    const refresh = document.getElementById('decisions-refresh');
    if (refresh) refresh.addEventListener('click', async () => {
      refresh.classList.add('is-loading'); refresh.setAttribute('aria-busy', 'true');
      try {
        const out = await api('/api/v1/decisions/refresh', { method: 'POST', body: '{}' });
        notify(t('decisions.refreshed', { n: out.decisions }), 'ok');
        await again(state);
      } catch (err) { notify(err.message, 'error'); } finally { refresh.classList.remove('is-loading'); refresh.removeAttribute('aria-busy'); }
    });
  }

  function moduleDetails(m) {
    const value = (e) => (e.value === null ? missingTag() : typeof e.value === 'number' ? `${fmt(e.value, Math.abs(e.value) >= 1000 ? 0 : 2)}${e.unit && !['percentile', 'index', 'pct'].includes(e.unit) ? ` ${esc(e.unit)}` : e.unit === 'pct' ? ' %' : ''}` : esc(e.id === 'market_regime' ? t(`regime.${e.value}`) : e.value));
    const kind = { observed: 'real', derived: 'historical', estimated: 'estimated' };
    return `<details class="c-details"><summary><span style="flex:1;">${t(`module.${m.id}`)}</span>
        <span class="t-micro">${t(`decision.role.${m.role}`)}</span>
        ${m.role === 'directional' && m.status === 'ok' ? `<span style="white-space:nowrap;">${divergingBar(m.score, 1, { width: 72 })} <span class="t-num">${signed(m.score)}</span></span>` : ''}
        <span class="c-chip c-chip--${m.status === 'ok' ? 'up' : m.status === 'invalid' ? 'down' : 'missing'}">${t(`decision.moduleStatus.${m.status}`)}</span></summary>
      <div class="c-details__body">
        ${m.evidence.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t(`module.${m.id}`)}"><table class="c-table"><tbody>${m.evidence.map((e) => `<tr><th scope="row">${t(`evidence.${e.id}`)}</th><td ${typeof e.value === 'number' ? 'class="is-num"' : ''}>${value(e)}</td><td>${sourceTag([e.source], kind[e.kind] || 'estimated')}</td><td class="t-micro">${esc(e.source || t('common.sourceUnknown'))}${e.observed_at ? ` · ${esc(String(e.observed_at).slice(0, 10))}` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${m.warnings.length ? `<ul class="c-list">${m.warnings.map((w) => w.split(':')).map(([code, detail]) => `<li><span class="t-warn">${t(`warning.${code}`)}${detail ? ` (${esc(detail)})` : ''}</span></li>`).join('')}</ul>` : ''}
        <span class="t-micro">${esc(m.id)} ${esc(m.version)}</span>
      </div></details>`;
  }

  const conclusionsByDay = (history) => { const days = new Map(); for (const h of history) { const day = days.get(h.as_of); if (day) day.times += 1; else days.set(h.as_of, { ...h, times: 1 }); } return [...days.values()]; };

  async function renderDecision(ticker) {
    root.innerHTML = skeleton();
    let d;
    try { d = await api(`/api/v1/decisions/${encodeURIComponent(ticker)}`); } catch (err) {
      if (err.status !== 404) throw err;
      root.innerHTML = `<div class="l-stack">${pageHeader(t('decisions.title'), esc(ticker))}<section class="c-panel">${emptyState(t('decision.none', { ticker: esc(ticker) }), t('decisions.emptyHint'), `<a href="/decisions" data-link class="c-btn c-btn--sm">${t('decision.back')}</a>`)}</section></div>`;
      return;
    }
    const f = d.facts;
    const weights = { model: 35, regime: 25, contradiction: 20, data: 20 };
    const scale = Math.max(5, ...d.scenarios.map((s) => Math.abs(num(s.net_pct) ?? 0)));
    const facts = [['price', `${(num(f.price) === null ? missingTag() : price(f.price))} ${esc(f.currency || '')}`], ['data_age_sessions', val(f.data_age_sessions, 0)], ['history_sessions', val(f.history_sessions, 0)], ['median_turnover', num(f.median_turnover) === null ? missingTag() : `${fmt(f.median_turnover / 1e6, 1)} M ${esc(f.currency || '')}`], ['annual_volatility_pct', val(f.annual_volatility_pct, 1, ' %')], ['last_move_pct', signed(f.last_move_pct, 2, ' %')]];
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(`<a href="/decisions" data-link>${t('decision.back')}</a> · ${t('cc.asOf', { date: dateFr(d.as_of) })}`, `${esc(d.ticker)}${d.name ? ` — ${esc(d.name)}` : ''}`, `<a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="c-btn c-btn--ghost c-btn--sm">${t('decision.company')}</a>${d.state === 'simulation_candidate' ? `<a href="/simulation" data-link class="c-btn c-btn--primary c-btn--sm">${t('decision.simulate')}</a>` : ''}`)}
      ${strip([{ k: t('decisions.state'), v: stateChip(d.state), n: t(`stateHelp.${d.state}`), text: true }, { k: t('decisions.score'), v: signed(d.score), n: t('decision.scoreNote') },
        ...['uncertainty', 'confidence', 'coverage', 'contradiction'].map((k) => ({ k: t(`decisions.${k}`), v: val(d[k] * 100, 0, ' %'), n: t(`decision.${k}Note`) }))])}
      <div class="c-asym">
        <div class="l-stack" style="gap:12px;">
          ${panel(t('decision.reasons'), `<ul class="c-list">${d.reasons.map((r) => `<li>${reasonText(r)}</li>`).join('')}</ul>`, { flush: true })}
          ${panel(t('decision.evidence'), d.modules.map(moduleDetails).join(''), { flush: true, foot: t('decision.evidenceNote') })}
        </div>
        <div class="l-stack" style="gap:12px;">
          ${panel(t('decision.scenarios'), d.scenarios.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('decision.scenarios')}"><table class="c-table"><thead><tr><th scope="col">${t('risk.scenario')}</th><th scope="col" class="is-num">${t('decision.price')}</th><th scope="col">${t('decision.net')}</th></tr></thead><tbody>${d.scenarios.map((s) => `<tr><th scope="row">${t(`decision.scenario.${s.id}`)}</th><td class="is-num">${(num(s.price) === null ? missingTag() : price(s.price))}</td><td data-value="${s.net_pct ?? ''}" style="white-space:nowrap;">${divergingBar(s.net_pct, scale, { width: 80 })} <span class="t-num">${signed(s.net_pct, 1, ' %')}</span></td></tr>`).join('')}</tbody></table></div>` : emptyState(t('reason.no_open_forecast')), { flush: true, tag: kindTag(d.scenarios.length ? 'estimated' : 'missing'), foot: d.forecast ? t('decision.scenariosNote', { issued: dateFr(d.forecast.issued_at), target: dateFr(d.forecast.target_date), costs: val(d.costs.pct) }) + (d.forecast.split_ratio ? ` ${t('decision.splitNote')}` : '') + (d.costs.purchase_tax_pct > 0 ? ` ${t('decision.taxNote', { tax: val(d.costs.purchase_tax_pct) })}` : '') : '' })}
          ${panel(t('decision.uncertaintyParts'), `<ul class="c-bars">${Object.entries(d.uncertainty_parts).map(([k, v]) => barRow({ label: `${t(`decision.part.${k}`)} <span class="t-micro">${t('decision.partWeight', { w: weights[k] })}</span>`, value: num(v) ?? 0, max: 1, text: val(v * 100, 0, ' %') })).join('')}</ul>`)}
          ${panel(t('decision.riskCheck'), d.risk ? (d.risk.breaches.length ? `<ul class="c-list">${d.risk.breaches.map((b) => `<li class="c-list__row"><span>${t(`rule.${b.rule}`)}</span><span class="t-num">${val(b.observed)} / ${val(b.limit)}</span></li>`).join('')}</ul>` : `<p>${t('decision.riskOk')}</p>`) : `<p>${t('decision.riskNone')}</p>`, { link: seeLink('/risque'), flush: Boolean(d.risk?.breaches.length) })}
          ${panel(t('decision.facts'), `<dl class="c-kv">${facts.map(([k, v]) => `<dt>${t(`decision.f.${k}`)}</dt><dd>${v}</dd>`).join('')}</dl>`, { tag: f.source_ok ? sourceTag([d.modules.flatMap((m) => m.evidence).find((e) => e.id === 'median_turnover')?.source]) : kindTag('missing') })}
          ${panel(t('decision.history'), `<ol class="c-timeline">${conclusionsByDay(d.history).map((h) => `<li><div class="c-list__row"><span>${dateFr(h.as_of)}${h.times > 1 ? ` <span class="t-micro">${t('decision.times', { n: h.times })}</span>` : ''}</span>${stateChip(h.state)}</div></li>`).join('')}</ol>`)}
        </div>
      </div>
      <p class="t-micro" style="overflow-wrap:anywhere;max-width:none;">${t('decision.traceNote', { engine: esc(d.engine_version), hash: esc(d.input_hash) })}</p>
    </div>`;
  }
  // ===== src/web/client/17-simulation-risk.js =====
  const ORDER_TONE = { filled: 'up', rejected: 'down', error: 'down', cancelled: 'missing', expired: 'missing', accepted: 'accent', partially_filled: 'accent' };
  const orderChip = (s) => `<span class="c-chip c-chip--${ORDER_TONE[s] || 'fait'}">${t(`order.${s}`)}</span>`;
  const ORDER_REASONS = new Set(['not_triggered', 'no_market_bar', 'bar_incomplete', 'no_reported_volume', 'volume_cap', 'capacity', 'time_in_force', 'portfolio_archived', 'stock_split']);
  const RULE_CODES = /^risk:([a-z_,]+)$/;
  const orderReason = (reason) => {
    if (!reason) return '';
    const m = RULE_CODES.exec(reason);
    if (m) return m[1].split(',').map((r) => t(`rule.${r}`)).join(', ');
    const fill = /^([\d.]+) @ ([\d.]+)$/.exec(reason);
    if (fill) return `${fmt(fill[1], 0)} × ${fmt(fill[2])}`;
    if (reason === 'user_request') return t('sim.byUser');
    if (['emergency_shutdown', 'simulation_suspended'].includes(reason)) return t(`rule.${reason}`);
    return ORDER_REASONS.has(reason) ? t(`orderReason.${reason}`) : esc(reason);
  };
  const PERCENT_RULES = new Set(['order_size', 'position_size', 'gross_exposure', 'sector_exposure', 'liquidity', 'volatility', 'market_anomaly']);
  function brokenLimit(k) {
    if (k.missing || num(k.observed) === null || num(k.limit) === null) return t(`rule.${k.rule}`);
    const unit = PERCENT_RULES.has(k.rule) ? ' %' : ''; const observed = Math.abs(k.observed);
    let digits = k.rule === 'correlation' || (unit && !Number.isInteger(k.limit * 10)) ? 2 : unit ? 1 : 0; while (digits < 4 && observed !== k.limit && fmt(observed, digits) === fmt(k.limit, digits)) digits += 1;
    return `${t(`rule.${k.rule}`)}${t('common.colon')}${t(['history', 'no_short_selling'].includes(k.rule) ? `sim.over.${k.rule}` : 'sim.over', { value: `${fmt(observed, digits)}${unit}`, limit: `${fmt(k.limit, digits)}${unit}` })}`;
  }

  function refusal(order) {
    const { breaches = [], largest_quantity: largest } = order.risk ?? {};
    if (order.status !== 'rejected' || !breaches.length) return orderReason(order.reason);
    const said = breaches.map(brokenLimit);
    return `${said.join('<br>')}${num(largest) === null ? '' : `<br><strong>${largest > 0 ? t('sim.largest', { n: fmt(largest, 0) }) : t('sim.largestNone')}</strong>`}`;
  }

  const heldBackDividends = (list) => (list?.length ? `<div class="c-card" role="note"><strong>${t('sim.heldTitle')}</strong>${list.slice(0, 5).map((d) => `<p class="t-micro" style="margin:0;">${t(`sim.held.${d.reason}`, {
    ticker: esc(d.ticker), date: dateFr(d.ex_date), amounts: d.sources.map((s) => esc(`${perShare(s.amount)} ${s.currency ?? ''}`.trim())).join(' · ') })}</p>`).join('')}</div>` : '');
  const eventDetail = (detail) => {
    const m = /^(buy|sell) (\d+) (\S+) — (.+)$/.exec(detail || '');
    return m ? `${t(`sim.${m[1]}`)} ${fmt(m[2], 0)} ${esc(m[3])}${t('common.colon')}${orderReason(m[4])}` : esc(detail || '');
  };
  const orderKey = () => `ui-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;

  const splitWords = (ratio) => { for (let old = 1; old <= 100; old += 1) if (Math.abs(ratio * old - Math.round(ratio * old)) < 1e-6 && Math.round(ratio * old) > 0) return t('sim.splitRatio', { a: Math.round(ratio * old), b: old }); return `× ${fmt(ratio, 4)}`; };
  const splitNotes = (pf) => (pf.splits || []).map((s) => `<p class="t-micro">${t('sim.splitNote', { ticker: esc(s.ticker), ratio: splitWords(s.ratio), date: dateFr(s.ex_date), before: fmt(s.quantity_before, 0), after: fmt(s.quantity_after, 0) })}${s.cash > 0 ? ` ${t('sim.splitCash', { amount: `${val(s.cash)} ${esc(pf.currency)}` })}` : ''}</p>`).join('');

  function sharePanel(title, rows, foot = '') {
    const max = Math.max(1, ...rows.map((r) => r.pct));
    return panel(title, rows.length ? `<ul class="c-bars">${rows.map((r) => barRow({ label: esc(r.label), value: r.pct, max, text: `${fmt(r.pct, 1)} %` })).join('')}</ul>` : `<p>${t('sim.noPositions')}</p>`, { foot });
  }

  function marketBeside(equity, index = []) {
    if (equity.length < 2 || !index?.length) return null;
    const [from, to] = [equity[0], equity.at(-1)]; const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 7 * 86_400_000;
    const inside = index.filter(([date]) => date >= from[0] && date <= to[0]); const before = index.filter(([date]) => date <= from[0]).at(-1) ?? inside[0];
    if (inside.length < 2 || !near(before[0], from[0]) || !near(inside.at(-1)[0], to[0]) || !(before[1] > 0)) return null;
    return { change: (inside.at(-1)[1] / before[1] - 1) * 100, points: inside.map(([date, level]) => [date, level / before[1] * from[1]]) };
  }

  async function renderPortfolio(view = 'overview') {
    const again = drawAgain(renderPortfolio);
    root.innerHTML = skeleton();
    const [{ portfolio: pf }, ordersPayload, scopes, market] = await Promise.all([api('/api/v1/paper'), api('/api/v1/paper/orders?limit=100'), sessionScopes(), view === 'overview' ? api('/api/v1/regime').catch(() => null) : null]);
    const writer = canDo(scopes, 'write:analyses');
    if (!pf) {
      root.innerHTML = `<div class="l-stack">${pageHeader(t('nav.g.portfolio'), t('sim.title'))}
        <section class="c-panel">${emptyState(t('sim.none'), t('sim.noneHint'), writer ? '' : loginHint('write:analyses'))}
        ${writer ? `<form id="sim-create" class="c-panel__body"><div class="c-form"><div class="c-field"><label for="sim-name">${t('sim.name')}</label><input id="sim-name" maxlength="80" value="${t('sim.defaultName')}"></div><div class="c-field"><label for="sim-cash">${t('sim.capital')}</label><input id="sim-cash" type="number" min="1000" max="100000000" step="1000" value="100000" required></div><button class="c-btn c-btn--primary">${t('sim.create')}</button></div></form>` : ''}</section></div>`;
      const form = document.getElementById('sim-create');
      if (writer && form) form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('/api/v1/paper/portfolio', { method: 'POST', body: JSON.stringify({ name: document.getElementById('sim-name').value, initial_cash: Number(document.getElementById('sim-cash').value) }) }); await again(view); } catch (err) { notify(err.message, 'error'); }
      });
      return;
    }
    const cur = esc(pf.currency);
    const orders = ordersPayload.orders;
    const equityPoints = pf.curve.map((p) => [p.date, p.equity]); const basket = marketBeside(equityPoints, market?.regime?.index);
    const orders_ = view === 'orders'; const overview = view === 'overview';
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('sim.kicker', { date: pf.last_session ? t('cc.asOf', { date: dateFr(pf.last_session) }) : '' }), view === 'exposure' ? t('nav.exposure') : orders_ ? t('nav.simulation') : storedLabel(pf.name), writer && !orders_ ? '' : writer ? `<button type="button" class="c-btn c-btn--sm" id="sim-process">${t('sim.process')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="sim-archive">${t('sim.archive')}</button>` : `<a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('cc.loginToAct')}</a>`)}
      ${pf.protection.state !== 'active' ? `<div class="c-card" role="alert" style="border-color:var(--down);"><strong>${t(`risk.protection.${pf.protection.state}`)}</strong><span>${esc(storedSentence(pf.protection.reason || ''))}</span></div>` : ''}
      ${strip([
        { k: t('sim.equity'), v: `${val(pf.equity, 0)} ${cur}`, n: kindTag('simulated') },
        { k: t('sim.return'), v: `<span class="${signedClass(pf.return_pct)}">${signed(pf.return_pct, 2, ' %')}</span>`, n: `${t('sim.returnNote', { capital: `${fmt(pf.initial_cash, 0)} ${cur}` })}${basket ? `<br>${t('sim.marketReturn', { change: signed(basket.change, 2, '\u00a0%') })}` : ''}` },
        { k: t('sim.drawdown'), v: val(pf.drawdown_pct, 2, ' %') },
        { k: t('sim.cash'), v: `${val(pf.cash, 0)} ${cur}` },
        { k: t('sim.costs'), v: `${val(pf.costs.fees + pf.costs.taxes + pf.costs.slippage)} ${cur}`,
          n: [t('sim.costsNote', { n: pf.costs.fills, tax: `${val(pf.costs.taxes)} ${cur}` }), pf.costs.purchases_without_tax ? t('sim.untaxed', { n: pf.costs.purchases_without_tax }) : '', pf.costs.tax_list_outdated ? t('sim.taxListOutdated') : ''].filter(Boolean).join('<br>') },
        { k: t('sim.dividends'), v: `${val(pf.dividends)} ${cur}`, n: pf.reconciliation.ok ? t('sim.reconciled') : `<span class="t-down">${t('sim.notReconciled')}</span>` },
      ])}
      ${heldBackDividends(pf.dividends_held_back)}
      ${overview ? `<div class="c-asym">
        ${panel(t('sim.curve'), equityPoints.length > 1 ? viz({ label: t('sim.curve'), height: 240, digits: 0, series: [{ name: t('sim.curve'), color: 'var(--info)', points: equityPoints, area: true }, ...(basket ? [{ name: t('sim.market'), color: 'var(--text-mid)', dash: true, points: basket.points }] : [])] }) : `<p>${t('sim.curveEmpty')}</p>`, { tag: kindTag('simulated'), foot: basket ? t('sim.marketNote', { n: fmt(market.regime.basket?.size, 0), invested: `${fmt(pf.equity > 0 ? (1 - pf.cash / pf.equity) * 100 : 0, 0)} %` }) : '' })}
        ${equityPoints.length > 1 ? panel(t('sim.drawdownCurve'), viz({ label: t('sim.drawdownCurve'), height: 240, digits: 2, unit: ' %', zero: true, series: [{ name: t('sim.drawdown'), color: 'var(--down)', points: pf.curve.map((p) => [p.date, -p.drawdown_pct]), area: true }] }), { tag: kindTag('simulated'), link: seeLink('/risque') }) : ''}
      </div>
        ${panel(t('sim.positions'), pf.positions.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sim.positions')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col" class="is-num">${t('sim.quantity')}</th><th scope="col" class="is-num">${t('sim.costBasis')}</th><th scope="col" class="is-num">${t('sim.price')}</th><th scope="col" class="is-num">${t('sim.value')}</th><th scope="col" class="is-num">${t('sim.weight')}</th><th scope="col" class="is-num">${t('sim.pnl')}</th></tr></thead><tbody>${pf.positions.map((p) => `<tr><td><a href="/decisions/${encodeURIComponent(p.ticker)}" data-link class="t-mono">${esc(p.ticker)}</a><br><span class="t-micro">${esc(p.name || '')}</span></td><td class="is-num">${fmt(p.quantity, 0)}</td><td class="is-num">${val(p.cost_basis)}</td><td class="is-num" title="${esc(p.price_date || '')}">${(num(p.price) === null ? missingTag() : price(p.price))}</td><td class="is-num">${val(p.value)}</td><td class="is-num">${val(p.weight_pct, 1, ' %')}</td><td class="is-num ${signedClass(p.unrealized_pnl, 2)}">${signed(p.unrealized_pnl)}${p.cost_basis > 0 && num(p.unrealized_pnl) !== null ? `<br><span class="t-micro">${signed(p.unrealized_pnl / p.cost_basis * 100, 1, ' %')}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('sim.noPositions')}</p></div>`, { flush: true, link: seeLink('/portefeuille/exposition'), foot: splitNotes(pf) })}` : ''}
      ${view === 'exposure' ? `<div class="c-grid-2">
        ${sharePanel(t('sim.allocation'), [...pf.exposure.weights.map((w) => ({ label: [w.ticker, pf.positions.find((p) => p.ticker === w.ticker)?.name].filter(Boolean).join(' · '), pct: w.weight_pct })), { label: t('sim.cash'), pct: (pf.cash / pf.equity) * 100 }])}
        ${sharePanel(t('risk.exposure'), pf.exposure.sectors.map((x) => ({ label: x.sector ? storedText(x.sector) : t('risk.unknownSector'), pct: x.weight_pct })))}
        ${panel(t('risk.limits'), limitBars(pf.exposure.limits), { link: seeLink('/risque/politique') })}
      </div>` : ''}
      ${orders_ && writer ? panel(t('sim.newOrder'), `<form id="sim-order" class="l-stack" novalidate><div class="c-form">
          <div class="c-field"><label for="so-ticker">${t('decisions.ticker')}</label><input id="so-ticker" required maxlength="32" autocapitalize="characters" autocomplete="off" placeholder="AIR.PA"></div>
          <div class="c-field"><label for="so-qty">${t('sim.quantity')}</label><input id="so-qty" type="number" min="1" step="1" required></div>
          <div class="c-field"><label for="so-price">${t('sim.orderPrice')}</label><input id="so-price" type="number" min="0" step="any" disabled></div>
        </div><div class="c-list__row" style="justify-content:flex-start;gap:20px;align-items:flex-end;">
          ${choiceGroup({ name: 'so-side', label: t('sim.side'), options: ['buy', 'sell'].map((v) => ({ value: v, label: t(`sim.${v}`) })) })}
          ${choiceGroup({ name: 'so-type', label: t('sim.type'), options: ['market', 'limit', 'stop'].map((v) => ({ value: v, label: t(`sim.type.${v}`) })) })}
          ${choiceGroup({ name: 'so-tif', label: t('sim.tif'), options: ['day', 'gtc'].map((v) => ({ value: v, label: t(`sim.tif.${v}`) })) })}
          <button class="c-btn c-btn--primary">${t('sim.submit')}</button></div><p id="so-result" role="status" class="t-micro"></p></form>`, { tag: kindTag('simulated') }) : ''}
      ${orders_ ? panel(t('sim.orders'), orders.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sim.orders')}"><table class="c-table"><thead><tr><th scope="col">${t('sim.created')}</th><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('sim.side')}</th><th scope="col">${t('sim.type')}</th><th scope="col" class="is-num">${t('sim.quantity')}</th><th scope="col">${t('cc.status')}</th><th scope="col">${t('cc.reason')}</th><th scope="col"></th></tr></thead><tbody>${orders.map((o) => `<tr><td class="t-num" style="white-space:nowrap;">${dateTimeFr(o.created)}</td><td class="t-mono">${esc(o.ticker)}</td><td>${t(`sim.${o.side}`)}</td><td style="white-space:nowrap;">${t(`sim.type.${o.type}`)}${o.limit_price || o.stop_price ? ` ${fmt(o.limit_price || o.stop_price)}` : ''}</td><td class="is-num">${fmt(o.filled_quantity, 0)} / ${fmt(o.quantity, 0)}</td><td>${orderChip(o.status)}</td><td>${refusal(o)}</td><td style="white-space:nowrap;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-order="${esc(o.id)}">${t('sim.detail')}</button>${o.opened_session ? ` <span class="t-micro">${t('sim.sessionOpened', { date: dateFr(o.opened_session) })}</span>` : writer && ['accepted', 'partially_filled'].includes(o.status) ? ` <button type="button" class="c-btn c-btn--danger c-btn--sm" data-cancel-order="${esc(o.id)}">${t('sim.cancel')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('sim.noOrders')}</p></div>`, { flush: true }) : ''}
      <div id="sim-order-detail" tabindex="-1"></div>
    </div>`;
    mountViz();
    const act = async (fn, done) => { try { const out = await fn(); notify(done(out), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); } };
    root.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', () => showOrder(b.dataset.order)));
    root.querySelectorAll('[data-cancel-order]').forEach((b) => b.addEventListener('click', () => act(() => api(`/api/v1/paper/orders/${b.dataset.cancelOrder}/cancel`, { method: 'POST', body: '{}' }), () => t('sim.cancelled'))));
    if (!writer || !orders_) return;
    document.getElementById('sim-process').addEventListener('click', () => act(() => api('/api/v1/paper/process', { method: 'POST', body: '{}' }), (o) => `${t('sim.processed', { n: o.sessions })}${o.waiting_for?.length ? ` ${t('sim.waiting', { tickers: o.waiting_for.join(', ') })}` : ''}`));
    document.getElementById('sim-archive').addEventListener('click', () => { if (window.confirm(t('sim.archiveConfirm'))) act(() => api('/api/v1/paper/portfolio', { method: 'POST', body: JSON.stringify({ action: 'archive' }) }), () => t('sim.archive')); });
    const form = document.getElementById('sim-order');
    const priceField = document.getElementById('so-price');
    let key = orderKey();
    form.addEventListener('change', () => { priceField.disabled = choiceValue(form, 'so-type') === 'market'; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = choiceValue(form, 'so-type');
      const body = { ticker: document.getElementById('so-ticker').value.trim().toUpperCase(), side: choiceValue(form, 'so-side'), type, quantity: Number(document.getElementById('so-qty').value), time_in_force: choiceValue(form, 'so-tif'), client_order_id: key };
      if (type !== 'market') body[`${type}_price`] = Number(priceField.value);
      const result = document.getElementById('so-result');
      try {
        const { order, duplicate } = await api('/api/v1/paper/orders', { method: 'POST', body: JSON.stringify(body) });
        key = orderKey();
        notify(duplicate ? t('sim.duplicate') : order.status === 'rejected' ? t('sim.rejected', { reason: refusal(order).replaceAll('<br>', '. ').replace(/<[^>]+>/g, '') }) : t('sim.accepted'), order.status === 'rejected' ? 'error' : 'ok');
        await again(view);
      } catch (err) { result.textContent = err.message; result.className = 't-down'; }
    });
  }

  async function showOrder(id) {
    const host = document.getElementById('sim-order-detail');
    try {
      const { order, events, fills } = await api(`/api/v1/paper/orders/${encodeURIComponent(id)}`);
      const checks = order.risk?.checks || [];
      host.innerHTML = panel(`${esc(order.ticker)} · ${t(`sim.${order.side}`)} ${fmt(order.quantity, 0)}`, `<div class="c-grid-3">
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.events')}</h3><ol class="c-timeline">${events.map((ev) => `<li><div>${orderChip(ev.to_status)}</div><span class="t-micro">${dateTimeFr(ev.at)}${ev.session_date ? ` · ${esc(ev.session_date)}` : ''}${ev.detail ? ` · ${orderReason(ev.detail)}` : ''}</span></li>`).join('')}</ol></div>
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.checks')}</h3><dl class="c-kv">${checks.map((k) => `<dt>${t(`rule.${k.rule}`)}</dt><dd class="${k.ok ? '' : 't-down'}">${k.missing ? t('kind.missing') : num(k.observed) === null ? (k.ok ? t('models.pass') : t('models.fail')) : `${fmt(k.observed)}${num(k.limit) === null ? '' : ` / ${fmt(k.limit)}`}`}</dd>`).join('')}</dl></div>
        <div class="l-stack" style="gap:8px;"><h3>${t('sim.fills')}</h3>${fills.length ? `<dl class="c-kv">${fills.map((x) => `<dt>${esc(x.session_date)} · ${fmt(x.quantity, 0)} × ${price(x.price)}</dt><dd>${t('sim.costs')} ${fmt(x.fee + (x.tax ?? 0) + x.slippage)}</dd>`).join('')}</dl>` : `<p>${t('common.dash')}</p>`}</div></div>`, { tag: kindTag('simulated') });
      host.focus();
      host.scrollIntoView({ block: 'nearest' });
    } catch (err) { notify(err.message, 'error'); }
  }

  function policyPanel(policy, admin) {
    const rows = Object.entries(policy.values);
    const table = `<dl class="c-kv">${rows.map(([k, v]) => `<dt>${t(`policy.${k}`)} <span class="t-micro">${t('risk.bounds', { min: fmt(policy.bounds[k].min, policy.bounds[k].min % 1 ? 1 : 0), max: fmt(policy.bounds[k].max, policy.bounds[k].max % 1 ? 2 : 0) })}</span></dt><dd>${fmt(v, v % 1 ? 2 : 0)}</dd>`).join('')}</dl>`;
    const form = admin ? `<details class="c-details"><summary>${t('risk.policyEdit')}</summary><form id="risk-policy" class="c-details__body"><div class="c-form">${rows.map(([k, v]) => `<div class="c-field"><label for="rp-${k}">${t(`policy.${k}`)}</label><input id="rp-${k}" name="${k}" type="number" step="any" min="${policy.bounds[k].min}" max="${policy.bounds[k].max}" value="${v}"></div>`).join('')}</div><div class="c-field"><label for="rp-reason">${t('risk.reasonField')}</label><input id="rp-reason" minlength="5" maxlength="500" required></div><div><button class="c-btn c-btn--primary">${t('risk.policySave')}</button></div></form></details>` : '';
    return panel(t('risk.policy'), table + form, { tag: `<span class="t-micro">${policy.version ? t('risk.policyVersion', { v: policy.version }) : t('risk.policyDefault')}</span>`, foot: t('risk.policyNote') });
  }

  const heldName = (ticker, name) => `<span class="t-mono">${esc(ticker)}</span>${name ? `<br><span class="t-micro">${esc(name)}</span>` : ''}`;

  function riskSharesPanel(x, names = {}) {
    const max = Math.max(1, ...x.positions.map((p) => Math.abs(p.risk_share_pct)));
    return panel(t('risk.shares'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.shares')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col">${t('risk.share')}</th><th scope="col" class="is-num">${t('risk.weight')}</th><th scope="col" class="is-num">${t('risk.calmWeight')}</th></tr></thead><tbody>${[...x.positions].sort((a, b) => b.risk_share_pct - a.risk_share_pct).map((p) => `<tr><th scope="row">${heldName(p.ticker, names[p.ticker])}</th><td data-value="${p.risk_share_pct}"><div class="c-meter" aria-hidden="true"><span style="width:${Math.max(0, p.risk_share_pct / max * 100).toFixed(0)}%;background:var(--cat-1);"></span></div><span class="t-num">${fmt(p.risk_share_pct, 1)} %</span></td><td class="is-num">${fmt(p.weight_pct, 1)} %</td><td class="is-num">${fmt(p.calmer_weight_pct, 1)} %</td></tr>`).join('')}</tbody></table></div>`,
      { flush: true, tag: kindTag('estimated'), foot: `${t('risk.sharesNote', { now: `${fmt(x.volatility_pct, 1)} %`, calm: `${fmt(x.calmer_volatility_pct, 1)} %` })}${x.partial ? ` ${t('risk.sharesPartial')}` : ''}` });
  }

  async function renderRisk(view = 'overview') {
    const again = drawAgain(renderRisk);
    root.innerHTML = skeleton();
    const [r, scopes] = await Promise.all([api('/api/v1/risk'), sessionScopes()]);
    const writer = canDo(scopes, 'write:analyses');
    const admin = scopes.includes('admin:jobs');
    const s = r.stress;
    const state = r.protection?.state;
    const amount = (pct) => (num(pct) === null || !(r.equity > 0) ? '' : `≈ ${fmt(pct / 100 * r.equity, 0)} ${esc(r.currency ?? '')}`.trim());
    const scale = s ? Math.max(1, ...s.scenarios.map((x) => Math.abs(num(x.impact_pct) ?? 0))) : 1;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('risk.kicker'), t(view === 'stress' ? 'nav.stress' : view === 'policy' ? 'nav.policy' : 'risk.title'), `<a href="/portefeuille" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.g.portfolio')}</a>`)}
      ${strip([
        { k: t('risk.protection'), v: `<span class="c-chip c-chip--${state === 'active' ? 'up' : state ? 'down' : 'missing'}">${protectionLabel(r.protection)}</span>`, n: esc(storedSentence(r.protection?.reason || '')), text: true },
        { k: t('sim.drawdown'), v: val(r.drawdown_pct, 2, ' %') },
        { k: t('risk.var'), v: val(s?.var_95_1d_pct, 2, ' %'), n: s ? [amount(s.var_95_1d_pct), t('cc.sessions', { n: s.observations })].filter(Boolean).join(' · ') : '' },
        { k: t('risk.cvar'), v: val(s?.cvar_95_1d_pct, 2, ' %'), n: amount(s?.cvar_95_1d_pct) },
        { k: t('risk.cdar'), v: val(s?.cdar_95_pct, 1, ' %'), n: s ? t('risk.cdarNote') : '' },
        { k: t('risk.vol'), v: val(s?.volatility_pct, 1, ' %'), n: s ? `${t('risk.volOne')}${t('common.colon')}${val(s.volatility_correlation_one_pct, 1, ' %')}` : '' },
        { k: t('risk.beta'), v: val(s?.beta), n: r.exposure ? `${t('risk.effective')}${t('common.colon')}${val(r.exposure.effective_positions, 1)}` : '' },
      ])}
      ${s?.uncovered.length ? `<div class="c-card" role="note" id="risk-uncovered"><p style="margin:0;">${t('risk.uncovered', { list: `<strong class="t-mono">${s.uncovered.map(esc).join(', ')}</strong>` })}</p></div>` : ''}
      ${view === 'stress' ? `<div class="c-asym">
        ${panel(t('risk.stress'), s ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.stress')}"><table class="c-table"><thead><tr><th scope="col">${t('risk.scenario')}</th><th scope="col">${t('risk.impact')}</th><th scope="col">${t('cc.status')}</th><th scope="col" class="is-num">${t('risk.covered')}</th></tr></thead><tbody>${s.scenarios.map((x) => `<tr><th scope="row">${t(`risk.sc.${x.id}`)}${x.start ? `<br><span class="t-micro">${esc(x.start)} – ${esc(x.end)}</span>` : ''}</th><td data-value="${x.impact_pct ?? ''}" style="white-space:nowrap;">${divergingBar(x.impact_pct, scale, { width: 110 })} <span class="t-num">${signed(x.impact_pct, 1, ' %')}</span></td><td>${kindTag(x.kind === 'historical' ? 'historical' : 'estimated')}</td><td class="is-num">${val(x.coverage_pct, 0, ' %')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="c-empty"><p>${t('risk.limitsEmpty')}</p></div>`, { flush: true, foot: s ? t('risk.stressNote') : '' })}
        ${panel(t('risk.correlation'), correlationHeat(r.correlation, t('risk.correlation')), { tag: kindTag('historical'), foot: t('market.correlationNote', { n: r.correlation.window }) })}
      </div>` : view === 'policy' ? `<div class="c-asym">
        ${policyPanel(r.policy, admin)}
        ${panel(t('risk.events'), r.events.length ? `<div style="padding:14px;max-height:360px;overflow:auto;" tabindex="0" role="region" aria-label="${t('risk.events')}"><ol class="c-timeline">${r.events.map((e) => `<li><strong>${t(`riskEvent.${e.kind}`)}</strong><div>${eventDetail(e.detail)}</div><span class="t-micro">${dateTimeFr(e.at)}</span></li>`).join('')}</ol></div>` : `<div class="c-empty"><p>${t('risk.noEvents')}</p></div>`, { flush: true })}
      </div>` : `<div class="c-asym">
        <div class="l-stack" style="gap:12px;">
          ${s?.risk_shares ? riskSharesPanel(s.risk_shares, r.names) : ''}
          ${s ? panel(t('risk.byPosition'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('risk.byPosition')}"><table class="c-table"><thead><tr><th scope="col">${t('decisions.ticker')}</th><th scope="col" class="is-num">${t('risk.beta')}</th><th scope="col" class="is-num">${t('risk.vol')}</th><th scope="col" class="is-num">${t('risk.worstGap')}</th><th scope="col" class="is-num">${t('risk.liquidate')}</th></tr></thead><tbody>${s.positions.map((p) => `<tr><td>${heldName(p.ticker, r.names?.[p.ticker])}</td><td class="is-num">${val(p.beta)}</td><td class="is-num">${val(p.volatility_pct, 1, ' %')}</td><td class="is-num" title="${esc(p.worst_gap_date || '')}">${val(p.worst_gap_pct, 1, ' %')}</td><td class="is-num">${num(p.days_to_liquidate) !== null && p.days_to_liquidate < 0.01 ? `&lt; ${fmt(0.01, 2)}` : val(p.days_to_liquidate)}</td></tr>`).join('')}</tbody></table></div>`, { flush: true }) : ''}
        </div>
        <div class="l-stack" style="gap:12px;">
          ${panel(t('risk.protection'), `<p>${t('risk.protectionNote')}</p>${!state ? '' : writer ? `<form id="risk-protect" class="l-stack" style="gap:10px;"><div class="c-field"><label for="rk-reason">${t('risk.reasonField')}</label><input id="rk-reason" minlength="5" maxlength="500" required></div><div class="c-list__row" style="justify-content:flex-start;">${state === 'active' ? `<button class="c-btn c-btn--danger" value="suspend">${t('risk.suspend')}</button>` : ''}${state !== 'shutdown' ? `<button class="c-btn c-btn--danger" value="shutdown">${t('risk.shutdown')}</button>` : ''}${state !== 'active' && admin ? `<button class="c-btn c-btn--primary" value="resume">${t('risk.resume')}</button>` : ''}</div></form>` : loginHint('write:analyses')}`)}
          ${panel(t('risk.limits'), r.exposure ? limitBars(r.exposure.limits) : `<p>${t('risk.limitsEmpty')}</p>`)}
        </div>
      </div>`}
    </div>`;
    const protect = document.getElementById('risk-protect');
    if (state && writer && protect) protect.addEventListener('submit', async (e) => {
      e.preventDefault();
      const action = e.submitter?.value;
      if (!action || (action === 'shutdown' && !window.confirm(t('risk.shutdownConfirm')))) return;
      try { await api(`/api/v1/risk/${action}`, { method: 'POST', body: JSON.stringify({ reason: document.getElementById('rk-reason').value }) }); notify(t('risk.done'), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); }
    });
    const policyForm = document.getElementById('risk-policy');
    if (admin && policyForm) policyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const changes = Object.fromEntries(Object.entries(r.policy.values).map(([k, v]) => [k, document.getElementById(`rp-${k}`).value, v]).filter(([, raw, v]) => raw !== '' && Number(raw) !== v).map(([k, raw]) => [k, Number(raw)]));
      if (!Object.keys(changes).length) { notify(t('risk.policyUnchanged')); return; }
      try { const out = await api('/api/v1/risk/policy', { method: 'PUT', body: JSON.stringify({ changes, reason: document.getElementById('rp-reason').value }) }); notify(t('risk.policySaved', { v: out.version }), 'ok'); await again(view); } catch (err) { notify(err.message, 'error'); }
    });
  }
  // ===== src/web/client/18-models.js =====
  const MODEL_TONE = { validated: 'up', simulation_active: 'accent', rejected: 'down', candidate: 'missing', retired: 'missing' };
  const modelChip = (s) => `<span class="c-chip c-chip--${MODEL_TONE[s] || 'fait'}">${t(`modelStatus.${s}`)}</span>`;
  const criterionText = (v) => (Array.isArray(v) ? v.map((x) => fmt(x, 2)).join(' – ') : val(v, Number.isInteger(v) ? 0 : 3));

  const publishedStudyNote = (models) => (models.some((m) => m.validation?.published_report) ? t('models.published') : '');

  function modelCard(m, admin) {
    const v = m.validation || {};
    const folds = v.folds || [];
    const protection = v.role === 'protection';
    const gain = (f) => (protection ? f.drawdown_saved_pct : f.excess_pct);
    const scale = Math.max(1, ...folds.map((f) => Math.abs(num(gain(f)) ?? 0)));
    const actions = admin ? `<div class="c-list__row" style="justify-content:flex-start;">${m.status === 'validated' ? `<button type="button" class="c-btn c-btn--primary c-btn--sm" data-model="${esc(m.id)}" data-status="simulation_active">${t('models.activate')}</button>` : ''}${m.status === 'simulation_active' ? `<button type="button" class="c-btn c-btn--sm" data-model="${esc(m.id)}" data-status="candidate">${t('models.deactivate')}</button>` : ''}${m.status !== 'retired' ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-model="${esc(m.id)}" data-status="retired">${t('models.retire')}</button>` : `<button type="button" class="c-btn c-btn--sm" data-model="${esc(m.id)}" data-status="candidate">${t('models.restore')}</button>`}</div>` : '';
    return `<details class="c-details"><summary><span style="flex:1;">${t(`models.name.${m.name}`)}</span><span class="t-micro">${t(`models.kind.${m.kind}`)}</span>${modelChip(m.status)}</summary>
      <div class="c-details__body"><div class="c-grid-2">
        <div class="l-stack" style="gap:8px;"><h3>${t('models.gate')}</h3>${protection ? `<p class="t-micro">${t('models.role.protection')}</p>` : ''}<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.gate')}"><table class="c-table"><thead><tr><th scope="col"></th><th scope="col" class="is-num">${t('cc.observed')}</th><th scope="col" class="is-num">${t('cc.limit')}</th><th scope="col"></th></tr></thead><tbody>${m.gate.criteria.map((c) => `<tr><th scope="row">${t(`gate.${c.id}`)}</th><td class="is-num">${criterionText(c.value)}</td><td class="is-num">${criterionText(c.limit)}</td><td><span class="c-chip c-chip--${c.ok === null ? 'missing' : c.ok ? 'up' : 'down'}">${t(`models.${c.ok === null ? 'unknown' : c.ok ? 'pass' : 'fail'}`)}</span></td></tr>`).join('')}</tbody></table></div>
          ${folds.length ? `<h3>${t('models.folds')}</h3><div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.folds')}"><table class="c-table"><thead><tr><th scope="col">${t('models.period')}</th><th scope="col" class="is-num">${t('models.foldReturn')}</th><th scope="col">${t(protection ? 'models.saved' : 'models.foldExcess')}</th></tr></thead><tbody>${folds.map((f) => `<tr><td class="t-num">${esc(f.start.slice(0, 7))} – ${esc(f.end.slice(0, 7))}</td><td class="is-num">${signed(f.return_pct, 1, ' %')}</td><td data-value="${gain(f) ?? ''}" style="white-space:nowrap;">${divergingBar(gain(f), scale, { width: 80 })} <span class="t-num">${signed(gain(f), 1, ' %')}</span></td></tr>`).join('')}</tbody></table></div>` : ''}</div>
        <div class="l-stack" style="gap:8px;"><h3>${t('models.parameters')}</h3><dl class="c-kv"><dt>${t('models.trainingPeriod')}</dt><dd>${m.training_start ? `${esc(m.training_start)} – ${esc(m.training_end)}` : missingTag()}</dd>${v.test_start ? `<dt>${t('models.testPeriod')}</dt><dd>${esc(v.test_start)} – ${esc(v.test_end)}</dd>` : ''}${v.evaluated_at ? `<dt>${t('models.evaluatedAt')}</dt><dd>${dateFr(v.evaluated_at)}</dd>` : ''}<dt>${t('models.sources')}</dt><dd>${esc((m.data_sources || []).join(', '))}</dd>${Object.entries(m.parameters || {}).map(([k, x]) => `<dt class="t-mono">${esc(k)}</dt><dd>${typeof x === 'object' ? esc(JSON.stringify(x)) : storedLabel(x)}</dd>`).join('')}</dl>
          <h3>${t('models.limitations')}</h3><ul class="c-list">${m.limitations.map((l) => `<li>${storedLabel(l)}</li>`).join('')}</ul></div>
      </div>${actions}<span class="t-micro">${esc(m.id)}</span></div></details>`;
  }

  async function renderModels() {
    const again = drawAgain(renderModels);
    root.innerHTML = skeleton();
    const [{ models }, scopes] = await Promise.all([api('/api/v1/models?detail=full'), sessionScopes()]);
    const detailed = [...models].sort((a, b) => (a.status === 'retired') - (b.status === 'retired'));
    const curves = detailed.filter((m) => m.kind === 'strategy' && m.status !== 'retired' && m.validation?.curve)
      .sort((a, b) => (num(b.validation.metrics.sharpe) ?? -9) - (num(a.validation.metrics.sharpe) ?? -9));
    const first = curves[0]?.validation;
    const years = first ? (Date.parse(first.test_end) - Date.parse(first.test_start)) / 31_557_600_000 : null;
    const metricRow = (name, x, excess, status, dash) => `<tr><th scope="row">${name}</th><td class="is-num">${signed(x.cagr_pct, 1, ' %')}</td><td class="is-num">${val(x.volatility_annualized_pct, 1, ' %')}</td><td class="is-num">${val(x.sharpe)}</td><td class="is-num">${val(x.sortino)}</td><td class="is-num">${val(x.max_drawdown_pct, 1, ' %')}</td><td class="is-num">${val(x.average_exposure_pct, 0, ' %')}</td><td class="is-num">${val(num(x.total_turnover_pct) === null || !years ? null : x.total_turnover_pct / years, 0, ' %')}</td><td class="is-num">${dash ? t('common.dash') : `${signed(excess?.mean_pct, 1, ' %')}<br><span class="t-micro">${t('models.ci', { low: val(excess?.ci_low_pct, 1), high: val(excess?.ci_high_pct, 1) })}</span>`}</td><td>${status}</td></tr>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('models.kicker'), t('models.title'), `<a href="/recherche" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.researchLab')}</a><a href="/registre" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.trackRecord')}</a>`)}
      <p>${t('models.intro')}</p>
      ${publishedStudyNote(models) ? `<div class="c-card" role="note">${kindTag('real')}<span>${publishedStudyNote(models)}</span></div>` : ''}
      ${first ? `${panel(t('models.curves'), viz({ label: t('models.curves'), height: 320, digits: 1, series: [{ name: t('models.benchmark'), color: 'var(--text-mid)', dash: true, points: first.benchmark_curve }, ...curves.slice(0, 4).map((m, i) => ({ name: t(`models.name.${m.name}`), color: `var(--cat-${i + 1})`, points: m.validation.curve }))] }), { tag: kindTag('simulated'), foot: t('models.curvesNote', { start: dateFr(first.test_start), n: first.universe_size ?? t('common.na') }) })}
      ${panel(t('models.compare'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('models.compare')}"><table class="c-table"><thead><tr><th scope="col">${t('models.model')}</th>${['cagr', 'vol', 'sharpe', 'sortino', 'maxDd', 'exposure', 'turnover', 'excess'].map((k) => `<th scope="col" class="is-num">${t(`models.${k}`)}</th>`).join('')}<th scope="col">${t('cc.status')}</th></tr></thead><tbody>${metricRow(t('models.benchmark'), first.benchmark_metrics, null, '', true)}${curves.map((m) => metricRow(t(`models.name.${m.name}`), m.validation.metrics, m.validation.excess, modelChip(m.status))).join('')}</tbody></table></div>`, { flush: true, tag: kindTag('simulated'), foot: t(first.benchmark_metrics?.ratio_definition ? 'models.ratioNote' : 'models.ratioNoteOld') })}` : ''}
      ${models.length ? detailed.map((m) => modelCard(m, scopes.includes('admin:jobs'))).join('') : `<section class="c-panel">${emptyState(t('models.empty'), t('models.emptyHint'))}</section>`}
    </div>`;
    mountViz();
    root.querySelectorAll('[data-model]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.status === 'retired' && !window.confirm(t('models.confirmRetire'))) return;
      try { await api(`/api/v1/models/${encodeURIComponent(b.dataset.model)}/status`, { method: 'POST', body: JSON.stringify({ status: b.dataset.status }) }); notify(t('models.statusSaved'), 'ok'); await again(); } catch (err) { notify(err.message, 'error'); }
    }));
  }
  // ===== src/web/client/19-accounts.js =====
  const ACCOUNTS_SHOWN = 4;
  const accountsPeriod = (period, { inside = false } = {}) => {
    const year = /^(?:FY(\d{4})|(\d{4})-FY)$/.exec(period); if (year) return t(inside ? 'accounts.yearInside' : 'accounts.year', { n: year[1] ?? year[2] });
    const quarter = /^(\d{4})-Q([1-4])$/.exec(period); return quarter ? t('accounts.quarter', { q: quarter[2], n: quarter[1] }) : esc(period);
  };

  function accountsPanel({ earnings, price_to_earnings: ratio }) {
    const rows = earnings.slice(0, ACCOUNTS_SHOWN); if (!rows.length) return panel(t('accounts.title'), `<p>${t('accounts.none')}</p>`);
    const none = t('common.dash'); const amount = (value, currency) => { const n = num(value); return n === null ? none : t('company.billions', { v: fmt(n / 1e9), currency: esc(currency) }); };
    const cells = (e) => [amount(e.revenue, e.currency), num(e.revenue_change_pct) === null ? none : signed(e.revenue_change_pct, 1, ' %'), num(e.ebit_margin_pct) === null ? none : `${fmt(e.ebit_margin_pct, 1)} %`, num(e.eps_today) === null ? none : `${fmt(e.eps_today, 2)} ${esc(e.currency)}`, amount(e.fcf, e.currency)];
    const periods = (ratio?.periods ?? []).map((period) => accountsPeriod(period, { inside: true })).join(', '); const said = ratio?.value ? t('accounts.per', { per: fmt(ratio.value, 1), periods }) : ['loss', 'other_share_or_currency'].includes(ratio?.reason) ? t(`accounts.per.${ratio.reason}`, { periods }) : '';
    return panel(t('accounts.title'), `${said ? `<p><strong>${said}</strong></p>` : ''}
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('accounts.title')}"><table class="c-table">
        <thead><tr><th>${t('accounts.period')}</th>${['revenue', 'change', 'margin', 'eps', 'fcf'].map((key) => `<th class="is-num">${t(`accounts.${key}`)}</th>`).join('')}<th>${t('accounts.published')}</th><th>${t('accounts.source')}</th></tr></thead>
        <tbody>${rows.map((e) => `<tr><td style="white-space:nowrap;"><strong>${accountsPeriod(e.period)}</strong></td>${cells(e).map((cell) => `<td class="is-num">${cell}</td>`).join('')}<td style="white-space:nowrap;">${dateFr(e.date_publication)}</td><td style="overflow-wrap:anywhere;">${sourceLabel(e.source)}</td></tr>`).join('')}</tbody></table></div>
      <p class="t-micro">${t('accounts.note')}</p>`);
  }
  // ===== src/web/client/20-overview.js =====
  const releasesPanel = (releases) => (!releases.length ? '' : panel(t('cc.releases'), `<ul class="c-reg-list" style="margin:0;">${releases.map((r) => `<li>
    <span class="t-micro"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a> · <time datetime="${esc(r.date)}">${dateFr(r.date)}</time></span>
    ${externalLink(r.url, `${esc(r.title)}<span class="u-sr-only"> — ${t('company.regOpen')}</span>`, { otherwise: `<span>${esc(r.title)}</span>` })}</li>`).join('')}</ul>`, { foot: t('cc.releasesNote') }));

  async function renderDashboard() {
    const [overview, health, cc, regimePayload] = await Promise.all([api('/api/v1/overview'), refreshHealth(), api('/api/v1/command-center'), api('/api/v1/regime').catch(() => null)]);
    const sc = overview.scorecard;
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader(t('dashboard.kicker'), t('dashboard.title'), `
          <a href="/decisions" data-link class="c-btn c-btn--primary c-btn--sm">${t('nav.decisions')}</a>
          <a href="/rapports" data-link class="c-btn c-btn--ghost c-btn--sm">${t('dashboard.weeklyReport')}</a>
          <a href="/cross-ref" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.crossref')}</a>
          <a href="/movers" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.movers')}</a>`)}
        ${collectionNotice(cc)}
        ${commandSections(cc, regimePayload)}

        ${releasesPanel(overview.releases?.[locale] ?? [])}

        ${panel(t('cc.forecastRecord'), strip([
          { k: t('dashboard.resolved'), v: sc.n_resolved, n: `${t('dashboard.open')}${t('common.colon')}${sc.n_open} · ${t('dashboard.attested')}${t('common.colon')}${sc.n_verified} · ${t('dashboard.excluded')}${t('common.colon')}${sc.n_unverified}` },
          ...(sc.n_resolved ? [
            { k: t('dashboard.correctDirection'), v: sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missingTag(), n: `${t('dashboard.coverage')}${t('common.colon')}${sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : t('common.na')}` },
            { k: t('dashboard.brierMean'), v: sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missingTag(), n: t('dashboard.contractualTarget') },
          ] : [{ k: t('dashboard.firstDue'), v: overview.first_due ? dateFr(overview.first_due) : t('common.dash'), n: t('dashboard.firstDueNote'), text: true }]),
          { k: t('dashboard.companiesVault'), v: overview.companies.length, n: `${t('dashboard.vaultIntegrity')}${t('common.colon')}${t(`health.${['ok', 'degraded'].includes(health?.vault?.integrity) ? health.vault.integrity : 'unchecked'}`)}` },
        ]), { flush: true, link: seeLink('/registre') })}

        <h2>${t('cc.companies')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(t('dashboard.tableAria'))}">
          <table class="c-table c-dashboard-table">
            <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th><th class="is-num">${t('dashboard.price')}</th><th class="is-num">${t('dashboard.dayChange')}</th><th class="is-num">${t('dashboard.weekChange')}</th><th class="is-num">${t('dashboard.targetP50')}</th><th>${t('dashboard.reco')}</th></tr></thead>
            <tbody>
              ${overview.companies.map((c) => `<tr>
                <td class="t-mono" data-label="${esc(t('dashboard.ticker'))}"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                <td data-label="${esc(t('dashboard.company'))}">${esc(c.name)}</td>
                <td data-label="${esc(t('dashboard.sector'))}" style="color:var(--text-low);">${storedLabel(c.sector)}</td>
                <td class="is-num" data-label="${esc(t('dashboard.price'))}">${c.latest_close !== null ? `<span class="c-dash-price">${price(c.latest_close)} ${esc(c.currency)}</span><span class="t-micro c-dash-price__meta">${closeOrigin(c.latest_date, c.latest_source, c.latest_close_verified)}</span>` : t('common.missing')}</td>
                ${[['dashboard.dayChange', c.day_change_pct], ['dashboard.weekChange', c.week_change_pct]].map(([label, change]) => `<td class="is-num ${signedClass(change)}" data-label="${esc(t(label))}">${change === null ? t('common.dash') : signed(change, 2, ' %')}</td>`).join('')}
                <td class="is-num t-accent" data-label="${esc(t('dashboard.targetP50'))}">${c.latest_p50 !== null ? `${price(c.latest_p50)} ${esc(c.currency)}` : t('common.missing')}</td>
                <td data-label="${esc(t('dashboard.reco'))}">${c.latest_action ? `<span class="c-chip c-chip--estimation">${storedLabel(c.latest_action)}</span>` : t('common.missing')}${c.latest_review_flagged ? ` <span class="c-chip c-chip--warn">${t('common.review')}</span>` : ''}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="c-card">
          <div class="c-card__label">${t('dashboard.upcomingDividends')}</div>
          ${overview.upcoming_dividends.length ? `<div class="c-dash-dividends">
            ${overview.upcoming_dividends.map((d) => `
              <div>
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong class="t-mono">${esc(d.ticker)}</strong><span class="t-mono t-accent">${perShare(d.amount)} ${esc(d.currency)} (${d.yield_pct ? `${fmt(d.yield_pct)} %` : t('common.na')})</span></div>
                <div class="t-micro">${t('dashboard.announcement')} ${esc(d.announce_date || t('common.na'))} · ${t('dashboard.exDate')} ${esc(d.ex_date || t('common.na'))} · ${t('dashboard.payment')} ${esc(d.pay_date || t('common.na'))}</div>
              </div>
            `).join('')}
          </div>` : `<p class="t-micro">${t('dashboard.noUpcoming')}</p>`}
        </div>
      </div>`;

    mountViz();
  }

  async function renderAnalyses() {
    const overview = await api('/api/v1/overview');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('analyses.kicker', { n: overview.companies.length }), t('analyses.title'), `<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">${t('analyses.methodLink')}</a>`)}
        <p>${t('analyses.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th><th>${t('analyses.country')}</th><th class="is-num">${t('dashboard.price')}</th><th class="is-num">${t('analyses.p50')}</th><th>${t('analyses.recommendation')}</th><th>${t('analyses.review')}</th><th></th></tr></thead>
            <tbody>
              ${overview.companies.map((c) => `<tr>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(c.ticker)}" data-link style="color:var(--accent);text-decoration:none;font-weight:600;">${esc(c.ticker)}</a></td>
                <td>${esc(c.name)}<br><span class="t-micro">${esc(c.isin || t('analyses.isinMissing'))}</span></td>
                <td style="color:var(--text-low);">${storedLabel(c.sector)}</td>
                <td class="t-mono">${esc(c.country || t('common.dash'))}</td>
                <td class="is-num">${c.latest_close !== null ? `${price(c.latest_close)} ${esc(c.currency)}<br><span class="t-micro">${closeOrigin(c.latest_date, c.latest_source, c.latest_close_verified)}</span>` : t('common.missing')}</td>
                <td class="is-num t-accent">${c.latest_p50 !== null ? `${price(c.latest_p50)} ${esc(c.currency)}` : t('common.missing')}</td>
                <td>${c.latest_action ? `<span class="c-chip c-chip--estimation">${storedLabel(c.latest_action)}</span>` : t('common.missing')}</td>
                <td>${c.latest_review_flagged ? `<span class="c-chip c-chip--warn">${t('common.review')}</span>` : `<span class="t-micro">${t('common.dash')}</span>`}</td>
                <td class="is-num"><a class="c-btn c-btn--ghost c-btn--sm" href="/analyses/${encodeURIComponent(c.ticker)}" data-link>${t('analyses.open')}</a></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  async function mountRegulatoryPublications(ticker) {
    const host = document.getElementById('company-regulatory');
    if (!host) return;
    let payload;
    try { payload = await api(`/api/v1/regulatory-publications?ticker=${encodeURIComponent(ticker)}&limit=12`); }
    catch { host.innerHTML = `<h2 id="company-reg-title">${t('company.regTitle')}</h2><p>${t('company.regError')}</p>`; return; }
    if (document.getElementById('company-regulatory') !== host) return;
    const rows = payload.data || [];
    const label = (r) => (locale === 'en' ? (r.subtype_label_en || r.type_label_en) : null) || r.subtype_label_fr || r.type_label_fr || t('common.missing');
    host.innerHTML = `
      <h2 id="company-reg-title">${t('company.regTitle')}</h2>
      <p class="t-micro">${t('company.regIntro', { total: payload.meta?.total ?? 0 })}</p>
      ${rows.length ? `<ul class="c-reg-list">${rows.map((r) => `<li>
          <span class="t-micro"><time datetime="${esc(r.published_date)}" title="${esc(r.published_at_raw)}">${esc(r.published_date)}</time> · ${esc(label(r))}${r.update_status && r.update_status !== 'NEW' ? ` · <span class="c-chip c-chip--warn">${esc(r.update_status)}</span>` : ''}</span>
          ${externalLink(r.document_url, `${esc(r.title)}<span class="u-sr-only"> — ${t('company.regOpen')}</span>`, { otherwise: `<span>${esc(r.title)}</span> <span class="t-micro">${t('company.regNoDocument')}</span>` })}
        </li>`).join('')}</ul>` : `<p>${t('company.regNone')}</p>`}
      <p class="t-micro">${esc(payload.meta?.attribution || '')} · ${esc(payload.meta?.licence || '')} · ${t('company.regRetrieved', { at: rows[0]?.retrieved_at ? dateTimeFr(rows[0].retrieved_at) : t('common.na') })}</p>`;
  }

  function priceChanges(data) {
    const known = [['dashboard.dayChange', data.day_change_pct], ['dashboard.weekChange', data.week_change_pct]].filter(([, change]) => change !== null && change !== undefined);
    return known.length ? `<br><span class="t-micro">${known.map(([label, change]) => `${t(label)} <span class="t-num ${signedClass(change)}">${signed(change, 2, ' %')}</span>`).join(' · ')}</span>` : '';
  }

  async function renderCompany(ticker) {
    const again = drawAgain(renderCompany);
    const [data, candlePayload] = await Promise.all([
      api(`/api/v1/companies/${encodeURIComponent(ticker)}`),
      api(`/api/v1/charts/${encodeURIComponent(ticker)}?sessions=120`).catch(() => null),
    ]);
    const candleOpts = { sma20: true, sma50: false, rsi: false };
    const c = data.company;
    const published = data.forecasts[0] || null; const shares = published?.shares_since ?? 1;
    const fc = published && shares !== 1 ? { ...published, ...Object.fromEntries(['p10', 'p50', 'p90', 'reference_price'].map((key) => [key, published[key] / shares])) } : published;
    const missingLayers = parseJson(fc?.missing_layers_json, []).filter((layer) => layer !== 'secteur'); // withdrawn for every stock (ADR-013)
    const rec = data.recommendations[0] || null;
    const div = data.dividends[0] || null;
    const dividendStatus = (status) => { const key = `dividends.status.${status}`; const label = t(key); return !status || label === key ? t('common.unknownStatus') : label; };
    const args = rec ? parseJson(rec.arguments_json, []) : [];
    const risks = rec ? parseJson(rec.risks_json, []) : [];
    const invs = fc ? parseJson(fc.invalidation_json, []) : [];

    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px;">
          <div>
            <span class="t-micro">${storedLabel(c.sector)} · ISIN ${esc(c.isin || t('common.na'))} · ${data.vault_context ? t('company.relatedNotes', { n: data.vault_context.total_related_notes }) : t('company.notesUnavailable')}</span>
            <h1>${esc(c.ticker)} — ${esc(c.name)}</h1>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <span><span class="t-num" style="font-size:1.5rem;font-weight:600;">${data.quotes[0] ? `${price(data.quotes[0].close)} ${esc(c.currency)}` : t('common.missing')}</span>${data.quotes[0] ? `<br><span class="t-micro">${closeOrigin(data.quotes[0].date, data.quotes[0].source, data.quotes[0].close_verified)}</span>${priceChanges(data)}` : ''}</span>
            ${rec ? `<span class="c-chip c-chip--estimation">${storedLabel(rec.action)} · ${fmt(rec.conviction)}</span>` : ''}
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="run-analysis-btn">${t('company.restart')}</button>
          </div>
        </div>

        <div class="c-asym">
          <div class="c-card">
            <div class="c-card__label">${t('company.historyTitle')} <span class="t-accent">${fc ? t('company.horizon', { h: esc(fc.horizon) }) : ''}</span></div>
            ${renderChartShell(data.quotes, fc)}
            <div><a href="/api/v1/data/export?dataset=quotes&amp;ticker=${encodeURIComponent(c.ticker)}&amp;format=csv" class="c-btn c-btn--ghost c-btn--sm" download="aegis-quotes-${esc(c.ticker)}.csv">${t('company.exportHistory')}</a></div>
            <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;padding-top:10px;border-top:1px solid var(--line-subtle);">
              <div><div class="t-micro">${t('company.dividendStatus', { status: dividendStatus(div?.status) })}</div><div class="t-num">${div ? `${perShare(div.amount)} ${esc(div.currency)}` : t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.announceDate')}</div><div class="t-num">${dateFr(div?.announce_date) || t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.exDate')}</div><div class="t-num t-accent">${dateFr(div?.ex_date) || t('common.missing')}</div></div>
              <div><div class="t-micro">${t('company.paymentDate')}</div><div class="t-num">${dateFr(div?.pay_date) || t('common.missing')}</div></div>
            </div>
          </div>

          <div style="display:grid;gap:14px;">
            <div class="c-card">
              <div class="c-card__label">${t('company.forecastTitle')} ${reviewChip(fc)}</div>
              ${fc ? `
                <div class="c-grid-3">
                  <div><div class="t-micro">${t('company.p10')}</div><div class="t-num t-down">${price(fc.p10)} ${esc(c.currency)}</div></div>
                  <div><div class="t-micro">${t('company.p50', { x: fmt(fc.expected_return_pct) })}</div><div class="t-num t-accent">${price(fc.p50)} ${esc(c.currency)}</div></div>
                  <div><div class="t-micro">${t('company.p90')}</div><div class="t-num t-up">${price(fc.p90)} ${esc(c.currency)}</div></div>
                </div>
                ${shares === 1 ? '' : `<div class="t-micro" id="forecast-split">${t('company.beforeSplit', { n: fmt(shares, Number.isInteger(shares) ? 0 : 4) })}</div>`}
                ${reviewReasons(fc).length ? `<div class="t-micro">${t('company.reviewWhy', { list: reviewReasons(fc).join(', ') })}</div>` : ''}
                ${missingLayers.length ? `<div class="t-micro">${t('company.withoutLayers', { list: missingLayers.map((layer) => storedLabel(layer)).join(', ') })}</div>` : ''}
                <div style="font-size:13px;color:var(--text-mid);">${invs.map((i) => `<div>• <strong>${t('company.invalidation')}</strong> ${esc(storedSentence(i.condition))}</div>`).join('')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="review-toggle-btn">${fc.review_flagged === 1 ? t('company.reviewClear') : t('company.reviewRequest')}</button>
                </div>
              ` : t('common.missing')}
            </div>

            <div class="c-card">
              <div class="c-card__label">${t('company.epistemicArgs')}</div>
              ${args.map((a) => `<div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;"><span class="c-chip c-chip--${a.tag === 'FAIT' ? 'fait' : a.tag === 'ESTIMATION' ? 'estimation' : 'hypothese'}">${storedLabel(a.tag)}</span><span>${esc(storedSentence(a.text))}</span></div>`).join('') || t('common.missing')}
            </div>
          </div>
        </div>

        <section class="c-card" aria-label="${t('company.candlesTitle')}">
          <div class="c-card__label">${t('company.candlesTitle')}${candlePayload?.mode === 'demo' ? ` <span class="c-chip c-chip--warn">${t('company.candlesDemoChip')}</span>` : ''}</div>
          ${candlePayload && (candlePayload.candles || []).length >= 2 ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;" role="group" aria-label="${t('company.candlesTitle')}">
              <button type="button" class="c-btn c-btn--sm c-btn--primary" id="tg-sma20" aria-pressed="true">${t('company.candlesSma20')}</button>
              <button type="button" class="c-btn c-btn--sm c-btn--ghost" id="tg-sma50" aria-pressed="false">${t('company.candlesSma50')}</button>
              <button type="button" class="c-btn c-btn--sm c-btn--ghost" id="tg-rsi" aria-pressed="false">${t('company.candlesRsi')}</button>
            </div>` : ''}
          <div class="c-chart" id="candle-chart">${renderCandleChart(candlePayload, candleOpts)}</div>
          <p class="t-micro" id="candle-caption" aria-live="polite" style="min-height:1.2em;margin:6px 0 0;"></p>
        </section>

        <section class="c-card" aria-label="${t('company.crossrefAria')}">
          <h2>${t('company.crossrefTitle')}</h2>
          <p>${t('company.crossrefCoverage', { insider: data.intelligence?.coverage?.insider ?? 0, political: data.intelligence?.coverage?.political ?? 0, news: data.intelligence?.coverage?.news ?? 0 })}</p>
          <p>${t('company.crossrefHatvp')}</p>
          <button class="c-btn" id="company-crossref" type="button">${t('company.crossrefButton')}</button>
        </section>

        <section class="c-card" data-factors hidden aria-labelledby="factors-title">
          <h2 id="factors-title">${t('factors.title')}</h2>
          <div data-factors-body></div>
        </section>

        ${accountsPanel(data)}

        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('company.risks')}</div>
            ${risks.map((r) => `<div style="font-size:13px;"><strong>${esc(storedSentence(r.description))}</strong><br><span class="t-micro">${t('company.probability')} ${Number.isFinite(r.probability) ? `${Math.round(r.probability * 100)} %` : t('company.notEstimated')} · ${t('company.impact')} ${storedLabel(r.impact)}</span></div>`).join('') || t('common.missing')}
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('company.lessons', { n: data.vault_context?.counts.lessons ?? data.lessons.length })}${data.lessons.length < (data.vault_context?.counts.lessons ?? 0) ? ` · ${t('company.lessonsLatest', { n: data.lessons.length })}` : ''}</div>
            ${data.lessons.map((l) => `<div style="font-size:13px;"><span class="t-micro">${esc(l.date)} · ${storedLabel(l.responsible_layer)}</span><p>${esc(l.description)}</p></div>`).join('') || `<p style="font-size:13px;">${t('company.noLessons')}</p>`}
          </div>
        </div>

        <section class="c-card" aria-labelledby="company-reg-title" id="company-regulatory">
          <h2 id="company-reg-title">${t('company.regTitle')}</h2>
          <p class="t-micro">${t('common.loading')}</p>
        </section>
      </div>`;
    mountRegulatoryPublications(ticker);

    renderFactorCard(root.querySelector('[data-factors]'), c.ticker).catch(() => {});
    mountPriceChart(root.querySelector('[data-chart]'), { ticker: c.ticker, currency: c.currency, fc }).catch(() => {});
    const paintCandles = () => {
      const container = document.getElementById('candle-chart');
      if (!container) return;
      candleOpts.width = container.clientWidth;
      container.innerHTML = renderCandleChart(candlePayload, candleOpts);
      wireCandleCrosshair(container, document.getElementById('candle-caption'), candlePayload, candleOpts);
    };
    paintCandles();
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(([e], observer) => {
        if (!e.target.isConnected) observer.disconnect();
        else if (Math.abs(e.contentRect.width - candleOpts.width) > 24) requestAnimationFrame(paintCandles);
      }).observe(document.getElementById('candle-chart'));
    }
    const bindCandleToggle = (id, key) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        candleOpts[key] = !candleOpts[key];
        btn.setAttribute('aria-pressed', String(candleOpts[key]));
        btn.className = `c-btn c-btn--sm ${candleOpts[key] ? 'c-btn--primary' : 'c-btn--ghost'}`;
        paintCandles();
      });
    };
    bindCandleToggle('tg-sma20', 'sma20');
    bindCandleToggle('tg-sma50', 'sma50');
    bindCandleToggle('tg-rsi', 'rsi');

    document.getElementById('company-crossref').addEventListener('click', () => {
      navigate(`/cross-ref/${encodeURIComponent(ticker)}`);
    });
    document.getElementById('run-analysis-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = t('company.restarting');
      try {
        await api(`/api/v1/companies/${encodeURIComponent(ticker)}/analyze`, { method: 'POST', body: JSON.stringify({ horizon: '3M' }) });
        notify(t('company.restartDone'), 'ok');
        await again(ticker);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
        btn.textContent = t('company.restart');
      }
    });

    const reviewBtn = document.getElementById('review-toggle-btn');
    if (reviewBtn && fc) {
      reviewBtn.addEventListener('click', async () => {
        reviewBtn.disabled = true;
        try {
          await api(`/api/v1/forecasts/${encodeURIComponent(fc.id)}/review`, {
            method: 'POST',
            body: JSON.stringify({ flagged: fc.review_flagged !== 1, reason: t('company.reviewReason') }),
          });
          notify(fc.review_flagged === 1 ? t('company.reviewFlagCleared') : t('company.reviewRequested'), 'ok');
          await again(ticker);
        } catch (err) {
          notify(err.message, 'error');
          reviewBtn.disabled = false;
        }
      });
    }
  }

  // ===== src/web/client/30-forecasts-strategies.js =====
  function walkForwardCard(v) {
    if (!v) return `<section class="c-card" aria-labelledby="wf-title"><h2 id="wf-title">${t('wf.title')}</h2><p>${t('wf.none')}</p></section>`;
    const pct = (x) => (x === null || x === undefined ? t('common.missing') : `${fmt(x * 100, 1)} %`);
    const num = (x, d = 3) => (x === null || x === undefined ? t('common.missing') : fmt(x, d));
    const s = v.details?.summary || {};
    return `<section class="c-card" aria-labelledby="wf-title">
      <h2 id="wf-title">${t('wf.title')}</h2>
      <p class="t-micro">${t('wf.intro', { n: fmt(v.n, 0), tickers: fmt(v.tickers, 0), date: esc(dateTimeFr(v.created) || v.created), size: s.effective_sample_size ? t('wf.size', { neff: fmt(s.effective_sample_size, 0) }) : '' })}</p>
      <div class="c-grid-4">
        <div><div class="c-card__label">${t('wf.coverage')}</div><div class="c-card__value">${pct(v.coverage_p10_p90)}</div><div class="t-micro">${t('wf.coverageTarget')}</div></div>
        <div><div class="c-card__label">${t('wf.bss')}</div><div class="c-card__value ${v.skill_demonstrated ? 't-up' : v.brier_skill_score < 0 ? 't-down' : ''}">${num(v.brier_skill_score)}</div><div class="t-micro">${v.skill_demonstrated ? t('wf.skill') : t('wf.noSkill')}</div></div>
        <div><div class="c-card__label">${t('wf.pinball')}</div><div class="c-card__value">${num(v.pinball_mean, 4)}</div><div class="t-micro">${t('forecasts.lowerIsBetter')}</div></div>
        <div><div class="c-card__label">${t('wf.scale')}</div><div class="c-card__value">${num(v.interval_scale, 2)}</div><div class="t-micro">${t('wf.bias', { bias: pct(v.location_bias) })}</div></div>
      </div>
      <p class="t-micro">${t('wf.method')}</p>
    </section>`;
  }

  function errorByMonthCard(error) {
    if (!error?.by_month?.length) return '';
    const verdict = (m) => (!m.enough ? `<span class="t-micro">${t('forecasts.tooFew')}</span>` : `<span class="c-chip ${m.better ? 'c-chip--up' : 'c-chip--warn'}">${t(m.better ? 'forecasts.better' : 'forecasts.notBetter')}</span>`);
    return `<section class="c-card" aria-labelledby="err-title">
      <h2 id="err-title">${t('forecasts.errorTitle')}</h2>
      <p>${error.months_compared ? t('forecasts.errorStability', { better: error.months_better, months: error.months_compared }) : t('forecasts.errorNoMonth')}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('forecasts.errorTable')}">
        <table class="c-table">
          <thead><tr><th>${t('forecasts.month')}</th><th class="is-num">${t('forecasts.checked')}</th><th class="is-num">${t('forecasts.meanError')}</th><th class="is-num">${t('forecasts.noChange')}</th><th>${t('forecasts.comparison')}</th></tr></thead>
          <tbody>${[...error.by_month].reverse().map((m) => `<tr><td class="t-mono">${esc(m.month)}</td><td class="is-num">${fmt(m.n, 0)}</td><td class="is-num">${fmt(m.mean_error_pct, 1)} %</td><td class="is-num">${fmt(m.no_change_error_pct, 1)} %</td><td>${verdict(m)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="t-micro">${t('forecasts.errorCaveat')}</p>
    </section>`;
  }

  async function renderRegistry() {
    const record = await api('/api/v1/track-record');
    const missing = t('common.missing');
    const share = (x) => (x === null || x === undefined ? missing : `${fmt(x * 100, 1)} %`);
    const ci = (pair) => (Array.isArray(pair) ? `<br><span class="t-micro">${t('registry.ci', { lo: fmt(pair[0] * 100, 1), hi: fmt(pair[1] * 100, 1) })}</span>` : '');
    const verdictChip = (v) => (v ? `<span class="c-chip ${{ conforme: 'c-chip--up', trop_tot: 'c-chip--missing' }[v] || 'c-chip--warn'}">${t(`registry.verdict.${v}`)}</span>` : missing);
    const statsRows = (byHorizon) => Object.entries(byHorizon).map(([h, s]) => `<tr>
        <td>${esc(h)}</td>
        <td class="is-num" data-value="${s.n}">${fmt(s.n, 0)}</td>
        <td class="is-num" data-value="${s.band ? s.band.coverage : ''}">${s.band ? `${share(s.band.coverage)}${ci(s.band.coverage_ci95)}` : missing}</td>
        <td class="is-num" data-value="${s.band ? `${s.band.below_p10} / ${s.band.above_p90}` : ''}">${s.band ? `${share(s.band.below_p10)} / ${share(s.band.above_p90)}` : missing}</td>
        <td>${s.band ? verdictChip(s.band.verdict) : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.hit_rate : ''}">${s.direction ? `${share(s.direction.hit_rate)}${ci(s.direction.hit_rate_ci95)}` : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.best_constant_rule : ''}">${s.direction ? `${share(s.direction.best_constant_rule)}<br><span class="t-micro">${t(`registry.rule.${s.direction.best_constant_rule_label}`)}</span>` : missing}</td>
        <td class="is-num" data-value="${s.direction ? s.direction.balanced_accuracy : ''}">${s.direction ? share(s.direction.balanced_accuracy) : missing}</td>
      </tr>`).join('');
    const statsTable = (caption, byHorizon) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(caption)}"><table class="c-table"><caption class="t-micro" style="text-align:left;padding:8px 12px;">${esc(caption)} ${t('registry.captionKey')}</caption>
      <thead><tr><th>${t('registry.colHorizon')}</th><th class="is-num">${t('registry.colN')}</th><th class="is-num">${t('registry.colCoverage')}</th><th class="is-num">${t('registry.colOutside')}</th><th>${t('registry.colVerdict')}</th><th class="is-num">${t('registry.colHit')}</th><th class="is-num">${t('registry.colConstant')}</th><th class="is-num">${t('registry.colBalanced')}</th></tr></thead>
      <tbody>${statsRows(byHorizon) || `<tr><td colspan="8">${t('registry.noData')}</td></tr>`}</tbody></table></div>`;
    const live = record.live;
    const gate = record.directional_call;
    root.innerHTML = `<div style="display:grid;gap:20px;">
      <h1>${t('registry.title')}</h1>
      <p style="max-width:80ch;">${t('registry.intro')}</p>
      <section class="c-card" aria-labelledby="registry-direction">
        <h2 id="registry-direction">${t('registry.directionTitle')}</h2>
        <p><span class="c-chip ${gate.validated ? 'c-chip--up' : 'c-chip--warn'}">${gate.validated ? t('registry.directionValidated') : t('registry.directionNotValidated')}</span></p>
        <p class="t-micro">${gate.validated ? t('registry.directionSummaryValidated') : t('registry.directionSummary')} · ${esc(gate.decision)} · <code>${esc(gate.report)}</code></p>
      </section>
      <section class="c-card" aria-labelledby="registry-live">
        <h2 id="registry-live">${t('registry.liveTitle')}</h2>
        <div class="c-grid-4">
          <div><div class="c-card__label">${t('registry.published')}</div><div class="c-card__value">${live.published}</div></div>
          <div><div class="c-card__label">${t('registry.open')}</div><div class="c-card__value">${live.open}</div></div>
          <div><div class="c-card__label">${t('registry.resolvedVerified')}</div><div class="c-card__value">${live.resolved_verified}</div></div>
          <div><div class="c-card__label">${t('registry.resolvedUnverified')}</div><div class="c-card__value">${live.resolved_unverified}</div><div class="t-micro">${t('registry.unverifiedNote')}</div></div>
        </div>
        ${live.resolved_verified ? statsTable(t('registry.liveCaption'), live.by_horizon) : `<p>${t('registry.liveEmpty')}</p>`}
        <div style="margin-top:12px;"><h3 style="margin:0;font-size:15px;">${t('registry.fingerprintTitle')}</h3>
          <p class="t-micro">${t('registry.fingerprintHelp', { n: live.fingerprint.count, fields: esc(live.fingerprint.fields.join(', ')) })}</p>
          <p><code style="word-break:break-all;">${esc(live.fingerprint.head)}</code></p>
        </div>
      </section>
      ${live.recent.length ? `<section class="c-card" aria-labelledby="registry-recent">
        <h2 id="registry-recent">${t('registry.recentTitle')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('registry.recentTitle')}"><table class="c-table">
          <thead><tr><th>${t('registry.colTicker')}</th><th>${t('registry.colHorizon')}</th><th>${t('registry.colIssued')}</th><th class="is-num">P10</th><th class="is-num">P50</th><th class="is-num">P90</th><th class="is-num">${t('registry.colOutcome')}</th><th>${t('registry.colBand')}</th></tr></thead>
          <tbody>${live.recent.map((r) => `<tr><td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a></td><td>${esc(r.horizon)}</td>
            <td>${esc(dateFr(r.issued_at) || r.issued_at)}<br><span class="t-micro">→ ${esc(dateFr(r.outcome_date) || r.outcome_date || '')}</span></td>
            <td class="is-num" data-value="${r.p10}">${price(r.p10)}</td><td class="is-num" data-value="${r.p50}">${price(r.p50)}</td><td class="is-num" data-value="${r.p90}">${price(r.p90)}</td>
            <td class="is-num" data-value="${r.outcome_price}">${price(r.outcome_price)}</td>
            <td><span class="c-chip ${r.side === 'inside' ? 'c-chip--up' : 'c-chip--warn'}">${t(`registry.side.${r.side}`)}</span></td></tr>`).join('')}</tbody></table></div>
      </section>` : ''}
      <section class="c-card" aria-labelledby="registry-replay">
        <h2 id="registry-replay">${t('registry.replayTitle')}</h2>
        <p class="t-micro">${t('registry.replayNote')} · ${esc(record.replay.model_version)}</p>
        ${statsTable(t('registry.replayCaption'), record.replay.by_horizon)}
      </section>
      <p class="t-micro">${t('registry.methodNote')}</p>
    </div>`;
  }

  const CALIBRATION_SCOPES = ['ticker_horizon', 'regime', 'global', 'walk_forward_universe'];
  const calibrationText = (scope) => (scope ? String(scope).split('+').map((part) => (CALIBRATION_SCOPES.includes(part) ? t(`forecasts.scope.${part}`) : esc(part))).join(', ') : t('common.dash'));

  const modelsUsed = (forecasts) => [...new Set(forecasts.filter((f) => f.model?.version).map((f) => t('forecasts.modelUsed', { version: esc(String(f.model.version)), scope: calibrationText(f.model.calibration_scope) })))].map((text) => `${text}<br>`).join('');

  async function renderPrevisions() {
    const [data, validation] = await Promise.all([api('/api/v1/forecasts?limit=200&view=list'), api('/api/v1/model/validation').catch(() => ({ validation: null }))]);
    const sc = data.scorecard; const severalModels = new Set(data.forecasts.map((f) => f.model?.version ?? null)).size > 1;
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('nav.g.quant'), t('forecasts.title'), `<a href="/registre" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.trackRecord')}</a>`)}
        ${strip([
          { k: t('forecasts.resolved'), v: sc.n_resolved, n: `${t('dashboard.attested')}${t('common.colon')}${sc.n_verified} · ${t('dashboard.excluded')}${t('common.colon')}${sc.n_unverified}` },
          { k: t('forecasts.hitRate'), v: sc.hit_rate !== null ? `${fmt(sc.hit_rate, 1)} %` : missingTag(), n: t('forecasts.hitRateCaveat') },
          { k: t('forecasts.brierMean'), v: sc.brier_mean !== null ? fmt(sc.brier_mean, 3) : missingTag() },
          { k: t('forecasts.coverage'), v: sc.coverage_p10_p90 !== null ? `${fmt(sc.coverage_p10_p90, 1)} %` : missingTag() },
          { k: t('forecasts.logLoss'), v: num(sc.log_loss_mean) !== null ? fmt(sc.log_loss_mean, 3) : missingTag(), n: t('forecasts.lowerIsBetter') },
          { k: t('forecasts.brierSkill'), v: num(sc.brier_skill_score) !== null ? fmt(sc.brier_skill_score, 3) : missingTag(), n: t('forecasts.baseRate') },
          { k: t('forecasts.meanError'), v: num(sc.median_error?.mean_error_pct) !== null ? `${fmt(sc.median_error.mean_error_pct, 1)} %` : missingTag(), n: num(sc.median_error?.no_change_error_pct) !== null ? t('forecasts.noChangeError', { error: fmt(sc.median_error.no_change_error_pct, 1) }) : '' },
        ])}
        ${errorByMonthCard(sc.median_error)}
        ${walkForwardCard(validation.validation)}
        ${data.forecasts.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('forecasts.issued')}</th><th>${t('dashboard.ticker')}</th><th>${t('forecasts.horizon')}</th><th class="is-num">${t('forecasts.reference')}</th><th class="is-num">${t('analyses.p50')}</th><th class="is-num">${t('forecasts.range')}</th>${severalModels ? `<th>${t('forecasts.model')}</th>` : ''}<th class="is-num">${t('forecasts.realized')}</th><th class="is-num">${t('forecasts.errorPct')}</th><th class="is-num">${t('forecasts.brier')}</th><th>${t('common.status')}</th></tr></thead>
            <tbody>
              ${data.forecasts.map((f) => `<tr>
                <td class="t-mono" style="white-space:nowrap;">${esc(String(f.issued_at).slice(0, 10))}</td>
                <td class="t-mono"><a href="/analyses/${encodeURIComponent(f.ticker)}" data-link style="color:var(--accent);">${esc(f.ticker)}</a></td>
                <td class="t-mono">${esc(f.horizon)}</td>
                <td class="is-num">${price(f.reference_price)}</td>
                <td class="is-num t-accent">${price(f.p50)}</td>
                <td class="is-num" style="white-space:nowrap;">${num(f.p10) === null || num(f.p90) === null ? t('common.dash') : `${price(f.p10)} – ${price(f.p90)}`}</td>
                ${severalModels ? `<td class="t-micro">${esc(String(f.model?.version || t('common.dash')))}</td>` : ''}
                <td class="is-num">${f.outcome_price !== null ? `${price(f.outcome_price)}<br><span class="t-micro">${f.outcome_verified ? t('forecasts.attested') : t('forecasts.unverified')}</span>` : f.status === 'open' ? `<span class="t-micro">${t('forecasts.due', { date: dateFr(f.target_date) })}</span>` : t('common.missing')}</td>
                <td class="is-num">${f.error_pct !== null ? `${fmt(f.error_pct, 1)} %` : t('common.dash')}</td>
                <td class="is-num">${f.outcome_verified && f.brier !== null ? fmt(f.brier, 3) : t('common.dash')}</td>
                <td><span class="c-chip ${f.status === 'open' ? 'c-chip--estimation' : 'c-chip--fait'}">${storedLabel(f.status)}</span>${reviewChip(f)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <p class="t-micro">${modelsUsed(data.forecasts)}${t('forecasts.pagination', { total: data.pagination.total, shown: data.forecasts.length })}</p>` : `<section class="c-panel">${emptyState(t('forecasts.none'), t('forecasts.noneHint'))}</section>`}
      </div>`;
  }

  async function renderRecommendations() {
    const [now, past] = await Promise.all([api('/api/v1/recommendations?current=1&limit=500'), api('/api/v1/recommendations?limit=200')]);
    const rows = now.recommendations;
    const current = new Set(rows.map((r) => r.id));
    const previous = past.recommendations.filter((r) => !current.has(r.id));
    const count = (...actions) => rows.filter((r) => actions.includes(r.action)).length;
    const TONE = { acheter: 'up', vendre: 'down' };
    const table = (list) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
        <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('recommendations.dateCol')}</th><th>${t('dashboard.reco')}</th><th class="is-num">${t('recommendations.convictionCol')}</th><th>${t('recommendations.thesisCol')}</th><th>${t('recommendations.invalidationCol')}</th><th>${t('recommendations.reviewCol')}</th></tr></thead>
        <tbody>${list.map((r) => `<tr><td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a></td><td class="t-num" style="white-space:nowrap;">${dateFr(String(r.created).slice(0, 10))}</td><td><span class="c-chip c-chip--${TONE[r.action] || 'fait'}">${storedLabel(r.action)}</span></td><td class="is-num">${fmt(r.conviction)}</td>
          <td style="min-width:260px;">${esc(storedSentence(r.thesis))}</td><td>${esc(storedSentence(r.invalidation_level))}</td><td class="t-num" style="white-space:nowrap;">${dateFr(r.review_date) || missingTag()}</td></tr>`).join('') || emptyRow(7, t('common.noRows'))}</tbody></table></div>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader('', t('recommendations.title'), `<a href="/decisions" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.decisions')}</a>`)}
      ${strip([{ k: t('recommendations.buy'), v: count('acheter') }, { k: t('recommendations.hold'), v: rows.length - count('acheter', 'vendre') }, { k: t('recommendations.sell'), v: count('vendre') }])}
      <p class="t-micro">${t('recommendations.currentIntro')}</p>
      ${table(rows)}
      ${previous.length ? `<details><summary>${t('recommendations.previous', { n: fmt(previous.length, 0), total: fmt(past.pagination.total - rows.length, 0) })}</summary>${table(previous)}</details>` : ''}
    </div>`;
  }

  function strategySummary(s) {
    if (!String(s.source || '').includes('strategy-engine')) return esc(String(s.thesis || ''));
    const { max_drawdown_pct: drawdown } = JSON.parse(s.constraints_json || '{}');
    return t('strategies.summary', { horizon: t(`strategies.horizon.${s.horizon}`), risk: storedLabel(s.risk_level), drawdown: fmt(drawdown, 0) });
  }

  async function renderStrategies() {
    const again = drawAgain(renderStrategies);
    const data = await api('/api/v1/strategies');
    const [sharpe, dividends] = ['sharpe', 'dividend_yield'].map((k) => data.strategies.some((s) => num(s[k]) !== null));
    root.innerHTML = `
      <div style="display:grid;gap:22px;">
        ${pageHeader(t('strategies.kicker'), t('strategies.title'))}
        ${strategySubnav('/strategies')}
        <p class="t-micro">${t('strategies.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('strategies.column')}</th><th>${t('strategies.author')}</th><th>${t('strategies.status')}</th><th class="is-num">${t('strategies.cagr')}</th><th class="is-num">${t('strategies.volatility')}</th>${sharpe ? `<th class="is-num">${t('strategies.sharpe')}</th>` : ''}<th class="is-num">${t('strategies.maxDrawdown')}</th>${dividends ? `<th class="is-num">${t('strategies.dividendYield')}</th>` : ''}<th>${t('sweep.column')}</th></tr></thead>
            <tbody>
              ${data.strategies.map((s) => `<tr>
                <td style="min-width:260px;"><strong>${esc(s.name)}</strong><br><span class="t-micro">${s.methodology?.label ? storedLabel(s.methodology.label) : t('common.missing')} · ${s.start_date && s.end_date ? `${dateFr(s.start_date)} → ${dateFr(s.end_date)}` : s.period ? storedLabel(s.period) : t('strategies.periodUnknown')}${s.methodology?.rebalancing && !s.methodology.rebalancing.purchase_taxes ? ` · ${t('strategies.withoutTaxes')}` : ''}${s.methodology?.demo_data ? ` · ${t('strategies.demoData')}` : ''}${s.methodology?.selection_unverified_data ? ` · ${t('strategies.provenance')}` : ''}${s.methodology?.selection_missing_volatility?.length ? ` · ${t('strategies.selectionRisk')}` : ''}</span><br><span class="t-micro">${strategySummary(s)}</span></td>
                <td><span class="c-chip ${s.author === 'engine' ? 'c-chip--estimation' : 'c-chip--fait'}">${t(s.author === 'engine' ? 'strategies.byEngine' : 'strategies.byUser')}</span></td>
                <td>${storedLabel(s.status)}</td>
                <td class="is-num ${signedClass(s.cagr)}">${s.cagr !== null ? `${fmt(s.cagr, 1)} %` : t('common.missing')}</td>
                <td class="is-num">${s.volatility !== null ? `${fmt(s.volatility, 1)} %` : t('common.missing')}</td>
                ${sharpe ? `<td class="is-num t-accent">${s.sharpe !== null ? fmt(s.sharpe, 2) : t('common.dash')}</td>` : ''}
                <td class="is-num t-down">${s.max_drawdown !== null ? `${fmt(s.max_drawdown, 1)} %` : t('common.missing')}</td>
                ${dividends ? `<td class="is-num">${s.dividend_yield !== null ? `${fmt(s.dividend_yield, 1)} %` : t('common.dash')}</td>` : ''}
                <td><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-sweep="${esc(s.slug)}" aria-label="${esc(t('sweep.runAria', { name: s.name }))}">${t('sweep.run')}</button></td>
              </tr>`).join('') || emptyRow(7 + sharpe + dividends, t('strategies.none'))}
            </tbody>
          </table>
        </div>
        <section id="sweep-panel" class="c-card" aria-live="polite" hidden></section>
        ${data.strategies.map((s, i) => strategyDetail(s, { open: i === 0 })).join('')}

        <form class="c-card" id="live-strat-form">
          <div class="c-card__label">${t('strategies.formTitle')}</div>
          <div class="c-grid-4">
            <div class="c-field"><label for="ls-name">${t('strategies.name')}</label><input id="ls-name" placeholder="${t('strategies.namePlaceholder')}"></div>
            ${choiceGroup({ name: 'risk', id: 'ls-risk', label: t('strategies.risk'), selected: 'moderee', options: [{ value: 'faible', label: t('strategies.riskLow') }, { value: 'moderee', label: t('strategies.riskModerate') }, { value: 'elevee', label: t('strategies.riskHigh') }] })}
            <div class="c-field"><label for="ls-dd">${t('strategies.maxDrawdownLabel')}</label><input id="ls-dd" type="number" min="5" max="35" value="15"></div>
            <div class="c-field"><label for="ls-yield">${t('strategies.dividendShareLabel')}</label><input id="ls-yield" type="number" min="0" max="100" value="50"></div>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="c-btn c-btn--primary c-btn--sm">${t('strategies.submit')}</button>
          </div>
        </form>
      </div>`;

    mountViz();
    const sweepPanel = document.getElementById('sweep-panel');
    const diffCell = (cmp) => {
      if (!cmp || cmp.difference === null || cmp.difference === undefined) return t('common.missing');
      const chip = cmp.distinguishable ? (cmp.difference > 0 ? 'c-chip--up' : 'c-chip--down') : 'c-chip--missing';
      return `${fmt(cmp.difference, 3)}<br><span class="t-micro">[${fmt(cmp.ci95[0], 3)} ; ${fmt(cmp.ci95[1], 3)}]</span> <span class="c-chip ${chip}">${cmp.distinguishable ? t('sweep.distinguishable') : t('sweep.noise')}</span>`;
    };
    const chance = (p) => (p === null || p === undefined ? '—' : `${fmt(p * 100, 1)} %`);
    const metricPct = (v) => (v === null || v === undefined ? t('common.missing') : `${fmt(v, 1)} %`);
    root.querySelectorAll('[data-sweep]').forEach((button) => button.addEventListener('click', async () => {
      sweepPanel.hidden = false;
      sweepPanel.innerHTML = `<p>${t('sweep.running')}</p>`;
      try {
        const { strategy, sweep } = await api(`/api/v1/strategies/${encodeURIComponent(button.dataset.sweep)}/sweep`);
        if (sweep.status !== 'calculated') {
          sweepPanel.innerHTML = `<h2>${t('sweep.title', { name: esc(strategy.name) })}</h2><p>${t('sweep.insufficient')}</p>`;
          return;
        }
        const v = sweep.verdict;
        const best = sweep.configs.find((c) => c.id === v.best_config);
        const baseline = sweep.baselines[String(sweep.grid.costs_bps[0])];
        sweepPanel.innerHTML = `<h2>${t('sweep.title', { name: esc(strategy.name) })}</h2>
          <p class="t-micro">${dateFr(sweep.start_date)} → ${dateFr(sweep.end_date)} · ${t('sweep.meta', { n: fmt(sweep.observations, 0), configs: v.configs_tested, samples: sweep.bootstrap.samples })}</p>
          <p><span class="c-chip ${v.beats_buy_and_hold ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_buy_and_hold ? t('sweep.beatsBh') : t('sweep.notBeatsBh')}</span>
            <span class="c-chip ${v.beats_equal_weight ? 'c-chip--up' : 'c-chip--warn'}">${v.beats_equal_weight ? t('sweep.beatsEw') : t('sweep.notBeatsEw')}</span></p>
          <p class="t-micro">${t('sweep.trials', { n: v.configs_tested, bh: chance(v.p_buy_and_hold), ew: chance(v.p_equal_weight) })}</p>
          <p class="t-micro">${t('sweep.deflated', { p: v.deflated_sharpe_probability === null ? '—' : fmt(v.deflated_sharpe_probability * 100, 1), pbo: v.pbo === null ? '—' : fmt(v.pbo * 100, 1), best: best ? `${t(`sweep.rebalance.${best.rebalance}`)}, ${t('sweep.cost', { bps: best.cost_bps })}` : '—' })}</p>
          <p class="t-micro">${t('sweep.baselines', { bhSharpe: fmt(baseline.buy_and_hold.sharpe, 3), bhReturn: metricPct(baseline.buy_and_hold.total_return_pct), ewSharpe: fmt(baseline.equal_weight_monthly.sharpe, 3), ewReturn: metricPct(baseline.equal_weight_monthly.total_return_pct), cost: sweep.grid.costs_bps[0] })} ${t('sweep.rate', { rate: fmt(sweep.risk_free_rate_pct, 2) })}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('sweep.tableAria')}"><table class="c-table">
            <thead><tr><th>${t('sweep.colConfig')}</th><th class="is-num">${t('strategies.sharpe')}</th><th class="is-num">${t('sweep.colReturn')}</th><th class="is-num">${t('strategies.maxDrawdown')}</th><th class="is-num">${t('sweep.colTurnover')}</th><th class="is-num">${t('sweep.colVsBh')}</th><th class="is-num">${t('sweep.colVsEw')}</th></tr></thead>
            <tbody>${sweep.configs.map((c) => `<tr>
              <td>${t(`sweep.rebalance.${c.rebalance}`)}<br><span class="t-micro">${t('sweep.cost', { bps: c.cost_bps })}</span></td>
              <td class="is-num" data-value="${c.metrics.sharpe ?? ''}">${c.metrics.sharpe === null ? t('common.missing') : fmt(c.metrics.sharpe, 3)}</td>
              <td class="is-num" data-value="${c.metrics.total_return_pct ?? ''}">${metricPct(c.metrics.total_return_pct)}</td>
              <td class="is-num" data-value="${c.metrics.max_drawdown_pct ?? ''}">${metricPct(c.metrics.max_drawdown_pct)}</td>
              <td class="is-num" data-value="${c.metrics.turnover_pct ?? ''}">${metricPct(c.metrics.turnover_pct)}</td>
              <td class="is-num" data-value="${c.vs_buy_and_hold?.difference ?? ''}">${c.rebalance === 'none' ? t('sweep.reference') : diffCell(c.vs_buy_and_hold)}</td>
              <td class="is-num" data-value="${c.vs_equal_weight?.difference ?? ''}">${diffCell(c.vs_equal_weight)}</td>
            </tr>`).join('')}</tbody></table></div>
          <ul class="t-micro">${sweep.limitations.map((l) => `<li>${storedLabel(l)}</li>`).join('')}</ul>`;
        sweepPanel.scrollIntoView({ block: 'start', behavior: 'auto' });
      } catch (err) {
        sweepPanel.innerHTML = `<p>${esc(err.message)}</p>`;
      }
    }));

    const defaultName = () => t('strategies.defaultName', { risk: storedText(choiceValue(document.getElementById('live-strat-form'), 'risk')), share: num(document.getElementById('ls-yield').value) ?? 0 });
    document.getElementById('live-strat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/strategies/propose', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ls-name').value.trim() || defaultName(),
            risk_level: choiceValue(document.getElementById('live-strat-form'), 'risk'),
            max_drawdown_pct: num(document.getElementById('ls-dd').value),
            yield_ratio: num(document.getElementById('ls-yield').value),
          }),
        });
        notify(t('strategies.saved'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  const yearLaterPanel = (rows) => rows.length ? panel(t('calendar.yearLater'), `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('calendar.yearLater')}"><table class="c-table">
          <thead><tr><th>${t('calendar.around')}</th><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th class="is-num">${t('calendar.lastAmount')}</th><th>${t('calendar.lastExDate')}</th><th class="is-num">${t('calendar.yearsInARow')}</th></tr></thead>
          <tbody>${rows.map((d) => `<tr><td class="t-num" style="white-space:nowrap;">${dateFr(d.around)}</td><td><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a></td><td>${esc(d.name)}</td><td class="is-num">${d.last_amount === null ? missingTag() : `${perShare(d.last_amount)} ${esc(d.currency)}`}</td><td class="t-num" style="white-space:nowrap;">${dateFr(d.last_ex_date)}</td><td class="is-num">${d.years}</td></tr>`).join('')}</tbody></table></div>`, { flush: true, foot: t('calendar.yearLaterNote') }) : '';

  async function renderCalendar({ all = false } = {}) {
    const data = await api('/api/v1/calendar');
    const today = marketToday();
    const upcoming = data.dividends.filter((d) => d.ex_date && d.ex_date >= today);
    const past = data.dividends.filter((d) => !d.ex_date || d.ex_date < today).reverse();
    const shown = all ? past : past.slice(0, 40);
    const optional = [['kind', t('calendar.kindCol'), (d) => storedLabel(d.kind)], ['yield_pct', t('calendar.yield'), (d) => `${fmt(d.yield_pct)} %`, true], ['announce_date', t('calendar.announcement'), (d) => dateFr(d.announce_date)], ['pay_date', t('calendar.payment'), (d) => dateFr(d.pay_date)], ['declared_fiscal_year', t('calendar.fiscalYearCol'), (d) => esc(d.declared_fiscal_year)]];
    const dividendPanel = (title, rows, foot = '', none = 'calendar.noUpcoming') => {
      const present = optional.filter(([k]) => rows.some((d) => d[k]));
      const absent = optional.filter((c) => !present.includes(c)).map(([, label]) => label);
      return panel(title, rows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${title}"><table class="c-table">
        <thead><tr><th>${t('calendar.exDate')}</th><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th class="is-num">${t('calendar.amount')}</th>${present.map(([, label, , numeric]) => `<th${numeric ? ' class="is-num"' : ''}>${label}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((d) => `<tr><td class="t-num" style="white-space:nowrap;">${dateFr(d.ex_date) || missingTag()}</td><td><a href="/analyses/${encodeURIComponent(d.ticker)}" data-link class="t-mono">${esc(d.ticker)}</a></td><td>${esc(d.company_name)}</td><td class="is-num">${perShare(d.amount)} ${esc(d.currency)}</td>${present.map(([k, , show, numeric]) => `<td class="${numeric ? 'is-num' : 't-num'}">${d[k] ? show(d) : missingTag()}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
        : emptyState(t(none)), { flush: true, foot: [rows.length && absent.length ? t('calendar.absent', { list: absent.join(', ').toLowerCase() }) : '', foot].filter(Boolean).join(' ') });
    };
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader('', t('calendar.title'), `<a href="/dividendes" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.dividends')}</a>`)}
        ${dividendPanel(t('calendar.upcoming'), upcoming)}
        ${yearLaterPanel(data.a_year_later)}
        ${dividendPanel(t('calendar.past'), shown, past.length > shown.length ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="calendar-all">${t('calendar.showAll', { n: fmt(past.length, 0) })}</button>` : '', 'calendar.noPast')}
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('calendar.earnings')}</div>${data.earnings.length > 20 ? `<p class="t-micro">${t('calendar.earningsShown', { n: 20, total: fmt(data.earnings.length, 0) })}</p>` : ''}
            ${[...data.earnings].sort((a, b) => b.date_publication.localeCompare(a.date_publication)).slice(0, 20).map((e) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span><a href="/analyses/${encodeURIComponent(e.ticker)}" data-link class="t-mono">${esc(e.ticker)}</a> · ${accountsPeriod(e.period)}</span><span class="t-num">${dateFr(e.date_publication)}</span></div>`).join('') || t('common.missing')}
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('calendar.macro')}</div>
            ${data.macro.map((m) => `<div style="font-size:13px;display:flex;justify-content:space-between;gap:10px;"><span style="min-width:0;overflow-wrap:anywhere;">${indicatorLabel(m.indicator)}<br><span class="t-micro">${periodText(m.period)} · ${t('calendar.severity')} ${fmt(m.severity, 2)} · ${sourceLabel(m.source)}</span></span><span class="t-mono t-accent u-nowrap">${num(m.value) === null ? missingTag() : m.unit === 'rate' ? fmt(m.value, 4) : `${fmt(m.value, 2)} ${storedLabel(m.unit)}`}</span></div>`).join('') || t('common.missing')}
          </div>
        </div>
      </div>`;
    document.getElementById('calendar-all')?.addEventListener('click', () => renderCalendar({ all: true }));
  }

  // ===== src/web/client/31-strategy-detail.js =====
  function strategyDetail(s, { open = false } = {}) {
    const parts = parseJson(s.allocations_json, []).filter((part) => part?.ticker).sort((a, b) => b.weight - a.weight);
    const dates = s.methodology?.dates ?? []; const curve = parseJson(s.curve_json, []); const share = (v, d = 1) => (num(v) === null ? t('common.dash') : `${fmt(v, d)} %`);
    if (!parts.length) return '';
    return `<details class="c-details"${open ? ' open' : ''}><summary>${t('strategies.detail', { name: esc(s.name), n: parts.length })}</summary><div class="c-details__body">
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(t('strategies.detail', { name: s.name, n: parts.length }))}"><table class="c-table">
        <thead><tr><th>${t('dashboard.ticker')}</th><th>${t('dashboard.company')}</th><th>${t('dashboard.sector')}</th>${['weight', 'riskShare', 'partYield', 'partVolatility'].map((key) => `<th class="is-num">${t(`strategies.${key}`)}</th>`).join('')}</tr></thead>
        <tbody>${parts.map((part) => `<tr><td><a href="/analyses/${encodeURIComponent(part.ticker)}" data-link class="t-mono">${esc(part.ticker)}</a></td><td>${esc(part.name || t('common.dash'))}</td><td class="t-low">${part.sector ? storedLabel(part.sector) : t('common.dash')}</td>
          <td class="is-num"><strong>${share(num(part.weight) === null ? null : part.weight * 100)}</strong></td><td class="is-num">${share(part.risk_contribution_pct)}</td><td class="is-num">${share(part.dividend_yield, 2)}</td><td class="is-num">${share(part.volatility)}</td></tr>`).join('')}</tbody></table></div>
      ${curve.length > 1 && curve.length === dates.length ? `<h3 style="margin:0;font-size:15px;">${t('strategies.curve')}</h3>${viz({ label: t('strategies.curve'), height: 220, digits: 1, series: [{ name: s.name, color: 'var(--cat-1)', points: dates.map((date, i) => [date, curve[i]]), area: true }] })}<p class="t-micro">${t('strategies.curveNote')}</p>` : ''}
    </div></details>`;
  }
  // ===== src/web/client/34-laboratory.js =====
  const LAB_PAGE = 25;
  let labTyped = null; // what was typed stays in the form after a run
  const signalName = (expression) => {
    const indicator = (id) => { const [, name, days] = /^([a-z_]+?)_(\d+)d$/.exec(id) || [null, id, '']; const label = t(`lab.signal.${name}`, { n: days }); return label.startsWith('lab.signal.') ? esc(id) : label; };
    const alone = /^f\("([a-z0-9_]+)"\)$/.exec(expression || ''); return alone ? indicator(alone[1]) : `<code class="t-mono">${esc(String(expression || '').replace(/f\("([a-z0-9_]+)"\)/g, '$1'))}</code>`;
  };
  const labPct = (v, d = 2) => signed(num(v) === null ? null : v * 100, d, ' %');
  const labTone = { human_review_required: 'up', no_candidate_passed: 'missing', rejected_data_quality: 'warn', failed: 'down' };
  const labDecision = (decision) => (labTone[decision] ? t(`lab.decision.${decision}`) : storedLabel(decision));
  const labState = (e) => `<span class="c-chip c-chip--${labTone[e.final_decision] || 'missing'}">${labDecision(e.final_decision ?? e.status)}</span>`;

  function labVerdict(e, finalists, kept, tried) {
    if (e.final_decision === 'failed') return `${t('lab.verdict.failed')} ${esc(storedSentence(e.error_message || ''))}`;
    if (e.final_decision === 'rejected_data_quality') return t('lab.verdict.data', { n: fmt(e.hyperparameters?.prices_needed ?? 60 * (e.hyperparameters?.horizon ?? 5) + 1, 0) });
    return kept.length ? t('lab.verdict.kept', { tried: fmt(tried, 0), finalists: fmt(finalists.length, 0), n: fmt(kept.length, 0) }) : t('lab.verdict.none', { tried: fmt(tried, 0), finalists: fmt(finalists.length, 0) });
  }

  function labFinalists(finalists, reference) {
    const row = (name, dev, test, missing) => `<tr><th scope="row">${name}</th><td class="is-num">${dev ? labPct(dev.net_mean_return) : t('common.dash')}</td><td class="is-num">${labPct(test?.net_mean_return)}</td><td class="is-num">${val(num(test?.hit_rate) === null ? null : test.hit_rate * 100, 0, ' %')}</td><td class="is-num">${val(test?.annualized_net_sharpe)}</td><td>${missing}</td></tr>`;
    const reasons = (c) => { const list = c.statistical_results?.rejection_reasons; if (c.decision === 'candidate_for_human_review') return `<span class="c-chip c-chip--up">${t('lab.keptChip')}</span>`; return list?.length ? `<ul style="margin:0;padding-left:16px;font-size:12.5px;">${list.map((r) => `<li>${t(`lab.reason.${r}`)}</li>`).join('')}</ul>` : `<span class="t-micro">${t('lab.reason.unknown')}</span>`; };
    const known = [['buyAndHold', null, reference.buy_and_hold], ['momentum', reference.simple_momentum?.development?.metrics, reference.simple_momentum?.locked_out_of_sample?.metrics]].filter(([, , test]) => num(test?.net_mean_return) !== null);
    return `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('lab.finalists')}"><table class="c-table"><thead><tr><th scope="col">${t('lab.colSignal')}</th><th scope="col" class="is-num">${t('lab.colDev')}</th><th scope="col" class="is-num">${t('lab.colTest')}</th><th scope="col" class="is-num">${t('lab.colHit')}</th><th scope="col" class="is-num">${t('lab.colSharpe')}</th><th scope="col">${t('lab.colMissing')}</th></tr></thead><tbody>
      ${finalists.map((c) => row(signalName(c.definition?.canonical_expression), c.development?.development?.metrics, c.out_of_sample?.metrics, reasons(c))).join('')}
      ${known.map(([key, dev, test]) => row(t(`lab.reference.${key}`), dev, test, `<span class="t-micro">${t('lab.referenceNote')}</span>`)).join('')}</tbody></table></div>`;
  }

  function labBest(best) {
    const regimes = Object.entries(best.out_of_sample?.regime_metrics || {}).filter(([name]) => /^tendance_(positive|negative)\+volatilite_(haute|basse)$/.test(name)); const costs = Object.values(best.out_of_sample?.cost_sensitivity || {}).filter((c) => num(c.net_mean_return) !== null);
    const line = (name, m) => `<tr><th scope="row">${name}</th><td class="is-num">${fmt(m.n, 0)}</td><td class="is-num">${labPct(m.net_mean_return)}</td></tr>`; const table = (label, first, rows) => `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${label}"><table class="c-table"><thead><tr><th scope="col">${first}</th><th scope="col" class="is-num">${t('lab.colPeriods')}</th><th scope="col" class="is-num">${t('lab.colTest')}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    return `<div class="c-grid-2">${regimes.length ? `<div class="l-stack" style="gap:8px;"><h3>${t('lab.byRegime')}</h3>${table(t('lab.byRegime'), t('lab.colRegime'), regimes.map(([name, m]) => { const [trend, volatility] = name.split('+'); return line(`${t(`lab.regime.${trend}`)}, ${t(`lab.regime.${volatility}`)}`, m); }).join(''))}</div>` : ''}
      ${costs.length ? `<div class="l-stack" style="gap:8px;"><h3>${t('lab.byCosts')}</h3>${table(t('lab.byCosts'), t('lab.colCosts'), costs.map((c) => line(t('lab.costs', { n: fmt(c.costs_bps, 0) }), c)).join(''))}</div>` : ''}</div>`;
  }

  const labRank = (a, b) => (a.statistical_results?.rejection_reasons?.length ?? 99) - (b.statistical_results?.rejection_reasons?.length ?? 99) || (num(b.out_of_sample.metrics.annualized_net_sharpe) ?? -99) - (num(a.out_of_sample.metrics.annualized_net_sharpe) ?? -99);

  function labResult(data) {
    const e = data.experiment; const finalists = data.candidates.filter((c) => c.out_of_sample?.metrics).sort(labRank); const kept = finalists.filter((c) => c.decision === 'candidate_for_human_review'); const [best] = finalists; const stats = e.statistical_results || {}; const setup = e.hyperparameters || {};
    const left = {}; for (const c of data.candidates) if (!finalists.includes(c)) left[c.decision] = (left[c.decision] || 0) + 1; const pbo = num(stats.pbo?.pbo); const period = (p) => (p?.date_start ? `${dateFr(p.date_start)} – ${dateFr(p.date_end)}` : missingTag());
    return panel(`${esc(e.ticker)} — ${t('lab.result')}`, `<div class="l-stack" style="gap:16px;">
      <blockquote style="margin:0;padding-left:12px;border-left:2px solid var(--line-base);">${esc(storedSentence(e.hypothesis || ''))}</blockquote>
      <p><strong>${labVerdict(e, finalists, kept, data.candidate_pagination.total)}</strong></p>
      ${best ? `${strip([
        { k: t('lab.dev'), v: period(best.development?.development), n: t('lab.devNote'), text: true }, { k: t('lab.test'), v: period(best.out_of_sample), n: t('lab.testNote'), text: true },
        { k: t('lab.horizon'), v: t('lab.sessions', { n: fmt(setup.horizon ?? 0, 0) }), n: t('lab.costs', { n: fmt(setup.costs_bps ?? 0, 0) }), text: true }, { k: t('lab.pbo'), v: pbo === null ? missingTag() : `${fmt(pbo * 100, 0)} %`, n: t('lab.pboNote') }])}
      <h3>${t('lab.finalists')}</h3>${labFinalists(finalists, e.benchmark_results || {})}
      ${Object.keys(left).length ? `<p class="t-micro">${t('lab.left')} ${Object.entries(left).map(([code, n]) => `${fmt(n, 0)} ${t(`lab.leftAt.${code}`)}`).join(' · ')}.</p>` : ''}
      <h3>${t('lab.best')}${t('common.colon')}${signalName(best.definition?.canonical_expression)}</h3>${labBest(best)}` : ''}
      <p class="t-micro">${t('lab.warning')}</p>
      <details class="c-details"><summary>${t('lab.technical')}</summary><div class="c-details__body"><dl class="c-kv"><dt>${t('lab.dataUntil')}</dt><dd>${dateFr(e.data_cutoff) || missingTag()}</dd><dt>${t('lab.engine')}</dt><dd class="t-mono">${esc(e.reproducibility?.code_version || t('common.dash'))}</dd><dt>${t('lab.seed')}</dt><dd class="t-mono">${esc(e.reproducibility?.seed ?? t('common.dash'))}</dd><dt>${t('lab.fingerprint')}</dt><dd class="t-mono" style="word-break:break-all;">${esc(e.dataset_version || t('common.dash'))}</dd></dl></div></details>
      <div><a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/admin/research/experiments/${encodeURIComponent(e.id)}?limit=100" download="aegis-${esc(e.ticker)}-${esc(e.id)}.json">${t('lab.download')}</a></div></div>`, { tag: labState(e), attrs: 'id="research-detail" tabindex="-1"' });
  }

  async function renderResearch(offset = 0, opened = null) {
    let list; let data;
    try { [list, data] = await Promise.all([api(`/api/v1/admin/research/experiments?limit=${LAB_PAGE}&offset=${offset}`), opened && api(`/api/v1/admin/research/experiments/${encodeURIComponent(opened)}?limit=100`)]); }
    catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('research.lockedTitle'), t('research.lockedBody')); return;
    }
    const again = drawAgain(renderResearch); const field = (name, label, attrs, note = '') => `<div class="c-field"><label for="lab-${name}">${label}</label><input id="lab-${name}" name="${name}" ${attrs} required>${note ? `<span class="t-micro">${note}</span>` : ''}</div>`;
    root.innerHTML = `<div class="l-stack">
      ${pageHeader(t('lab.kicker'), t('research.title'), `<a href="/modeles" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.models')}</a>`)}
      <p>${t('research.intro')}</p>
      <form id="research-run" class="c-card"><h2>${t('research.hypothesisTitle')}</h2>
        <div class="c-grid-2">${field('ticker', t('research.symbol'), 'maxlength="32" placeholder="AIR.PA"')}${field('horizon', t('research.horizon'), 'type="number" min="1" max="252" value="5"', t('lab.horizonHelp'))}</div>
        <div class="c-field"><label for="lab-hypothesis">${t('research.hypothesis')}</label><textarea id="lab-hypothesis" name="hypothesis" maxlength="500" rows="2" required placeholder="${t('lab.hypothesisExample')}"></textarea></div>
        <div class="c-grid-2">${field('candidate_limit', t('research.candidateBudget'), 'type="number" min="10" max="250" value="32"', t('lab.budgetHelp'))}${field('costs_bps', t('research.costsBps'), 'type="number" min="0" max="500" value="10"', t('lab.costsHelp'))}</div>
        <p class="t-micro">${t('research.guardrails')}</p>
        <div><button type="submit" class="c-btn c-btn--primary">${t('research.launch')}</button></div><p id="research-run-status" role="status"></p>
      </form>
      ${data ? labResult(data) : ''}
      ${panel(t('research.registry', { n: fmt(list.pagination.total, 0) }), list.experiments.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('research.registry', { n: fmt(list.pagination.total, 0) })}"><table class="c-table"><thead><tr><th scope="col">${t('research.colTitle')}</th><th scope="col">${t('research.colHypothesis')}</th><th scope="col">${t('research.colState')}</th><th scope="col">${t('research.colCreated')}</th><th scope="col">${t('research.colDetails')}</th></tr></thead><tbody>${list.experiments.map((e) => `<tr><td class="t-mono">${esc(e.ticker)}</td><td>${esc(storedSentence(e.hypothesis))}</td><td>${labState(e)}</td><td class="t-num">${dateTimeFr(e.created_at)}</td><td><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-research-detail="${esc(e.id)}" aria-label="${t('research.inspect')} — ${esc(e.ticker)}, ${esc(dateTimeFr(e.created_at))}"${e.id === opened ? ' aria-current="true"' : ''}>${t('research.inspect')}</button></td></tr>`).join('')}</tbody></table></div>
        ${list.pagination.total > LAB_PAGE ? `<div style="display:flex;gap:12px;padding:12px;"><button type="button" class="c-btn" id="research-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button type="button" class="c-btn" id="research-next" ${list.pagination.has_more ? '' : 'disabled'}>${t('common.next')}</button></div>` : ''}` : emptyState(t('research.empty'), t('lab.emptyHint')), { flush: list.experiments.length > 0 })}
    </div>`;
    const go = (to, id = null) => again(to, id).then(() => { const shown = id && document.getElementById('research-detail'); shown?.scrollIntoView({ block: 'start' }); shown?.focus({ preventScroll: true }); }).catch((err) => notify(err.message, 'error'));
    root.querySelectorAll('[data-research-detail]').forEach((button) => button.addEventListener('click', () => go(offset, button.dataset.researchDetail)));
    document.getElementById('research-prev')?.addEventListener('click', () => go(Math.max(0, offset - LAB_PAGE))); document.getElementById('research-next')?.addEventListener('click', () => go(offset + LAB_PAGE));
    const form = document.getElementById('research-run'); for (const [name, value] of Object.entries(labTyped ?? {})) form.elements[name].value = value;
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); const typed = Object.fromEntries(new FormData(form)); labTyped = typed; const status = document.getElementById('research-run-status'); const button = form.querySelector('button[type="submit"]'); button.disabled = true; status.className = ''; status.textContent = t('research.running');
      try {
        const result = await api('/api/v1/admin/research/run', { method: 'POST', body: JSON.stringify({ ticker: typed.ticker.trim().toUpperCase(), hypothesis: typed.hypothesis, horizon: Number(typed.horizon), candidate_limit: Number(typed.candidate_limit), costs_bps: Number(typed.costs_bps) }) });
        notify(t('research.saved'), 'ok'); await go(0, result.experiment?.id ?? null);
      } catch (err) { status.className = 't-down'; status.textContent = err.message; button.disabled = false; }
    });
  }
  // ===== src/web/client/35-research-data.js =====
  const intelligenceSource = (url) => externalLink(url, t('common.sourceLink'), { http: true, otherwise: t('common.missing') });

  async function renderPolitical(filters = {}, offset = 0) {
    const query = new URLSearchParams({ limit: '50', offset: String(offset), ...filters });
    const [result, scopes] = await Promise.all([api(`/api/v1/political?${query}`), sessionScopes()]); const admin = scopes.includes('admin:jobs');
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('political.title')}</h1>
      <p>${t('political.intro')}</p>
      <form id="political-filters" class="c-card c-filters">
        <label class="c-field">${t('political.declarant')} <input name="search" value="${esc(filters.search || '')}" maxlength="150"></label>
        ${choiceGroup({ name: 'country', label: t('political.country'), selected: filters.country || '', options: [{ value: '', label: t('political.all') }, ...['FR', 'US'].map((c) => ({ value: c, label: c }))] })}
        ${choiceGroup({ name: 'kind', label: t('political.kind'), selected: filters.kind || '', options: [{ value: '', label: t('political.allKinds') }, { value: 'document', label: t('political.documents') }, { value: 'transaction', label: t('political.operations') }] })}
        <label class="c-field">${t('political.verifiedTicker')} <input name="ticker" value="${esc(filters.ticker || '')}" maxlength="24"></label>
        <button type="submit" class="c-btn">${t('political.search')}</button>
      </form>
      <p>${t('political.summary', { total: esc(result.meta.total), from: offset + (result.data.length ? 1 : 0), to: offset + result.data.length })}</p>
      <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table"><caption>${t('political.caption')}</caption>
      <thead><tr><th>${t('political.colPerson')}</th><th>${t('political.colCountryKind')}</th><th>${t('political.colAsset')}</th><th>${t('political.colTransaction')}</th><th>${t('political.colAmount')}</th><th>${t('political.colFiling')}</th><th>${t('political.colSource')}</th></tr></thead>
      <tbody>${result.data.map((r) => `<tr><td><a href="/politique/person/${encodeURIComponent(r.person_id)}" data-link>${esc(r.person_name)}</a><br>${esc(r.role || '')}<br><span class="t-micro">${esc(r.person_id)}</span></td><td>${esc(r.country)} · ${esc(r.document_type)}<br>${r.record_kind === 'document' ? t('political.documentNotTransaction') : t('political.operationHumanReviewed')}</td><td>${r.ticker ? `<a href="/cross-ref/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a>` : t('common.missing')}<br>${esc(r.asset_name || '')}</td><td>${esc(r.transaction_type || '')}<br>${dateFr(r.transaction_date) || t('common.missing')}</td><td>${r.amount_min === null && r.amount_max === null ? t('common.missing') : `${r.amount_min === null ? '?' : fmt(r.amount_min)} – ${r.amount_max === null && r.amount_range_text ? t('political.noUpperBound') : r.amount_max === null ? '?' : fmt(r.amount_max)} ${esc(r.currency || t('political.unknownCurrency'))}`}${r.amount_range_text ? `<br><span class="t-micro">${t('political.printedRange', { text: esc(r.amount_range_text) })}</span>` : ''}${r.owner_type ? `<br><span class="c-chip">${t(`political.owner.${['self', 'spouse', 'joint', 'dependent'].includes(r.owner_type) ? r.owner_type : 'unknown'}`)}</span>` : ''}</td><td>${dateFr(r.filing_date) || t('common.missing')}<br>${dateFr(r.publication_date) || t('common.missing')}</td><td>${intelligenceSource(r.source_url)}<br>${storedLabel(r.verification_status)}<br>${dateTimeFr(r.retrieved_at) || t('common.missing')}</td></tr>`).join('') || `<tr><td colspan="7">${t(result.meta.collected || Object.values(filters).some(Boolean) ? 'political.empty' : 'political.off')}</td></tr>`}</tbody></table></div>
      <div style="display:flex;gap:12px;"><button id="political-prev" class="c-btn" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button id="political-next" class="c-btn" ${offset + result.data.length >= result.meta.total ? 'disabled' : ''}>${t('common.next')}</button></div>
      ${admin ? `<details class="c-card"><summary>${t('political.importTitle')}</summary>
        <p>${t('political.importIntro')}</p>
        <form id="political-import"><label class="c-field">${t('political.importJson')} <textarea id="political-json" rows="8" required spellcheck="false" placeholder='{"records":[]}'></textarea></label><button type="submit" class="c-btn">${t('political.importButton')}</button><p id="political-import-result" role="status"></p></form>
      </details>` : ''}
    </section>`;
    const run = (nextFilters, nextOffset = 0) => renderPolitical(nextFilters, nextOffset).catch((err) => notify(err.message));
    document.getElementById('political-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      run(Object.fromEntries([...form.entries()].map(([k,v]) => [k,String(v).trim()])));
    });
    document.getElementById('political-prev').addEventListener('click', () => run(filters, Math.max(0,offset-50)));
    document.getElementById('political-next').addEventListener('click', () => run(filters,offset+50));
    document.getElementById('political-import')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = document.getElementById('political-import-result');
      try {
        const body = JSON.parse(document.getElementById('political-json').value);
        const result = await api('/api/v1/political/import', { method: 'POST', body: JSON.stringify(body) });
        status.textContent = t('political.imported', { n: result.rows });
        document.getElementById('political-json').value = '';
      } catch (err) { status.textContent = err.message; }
    });
  }

  async function renderMovers(filters = {}) {
    filters = { ...filters };
    if (!filters.country) delete filters.country;
    const [result, signals] = await Promise.all([api(`/api/v1/movers?${new URLSearchParams(filters)}`), api(`/api/v1/movers/signals?${new URLSearchParams(filters)}`)]);
    const unattested = (r) => (r.close_attested ? '' : `<span class="t-low"><span aria-hidden="true"> ○</span><span class="u-sr-only"> ${t('movers.attestationMissing')}</span></span>`);
    const origin = (r) => [r.date, r.source, ...(r.close_attested ? [] : [t('common.closedUnverified')])].join(' · ');
    const range = (from, to) => (isDay(from) && isDay(to) && Date.parse(to) - Date.parse(from) <= 7 * 86_400_000
      ? esc(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(from), new Date(to))) : `${dateFr(from)} → ${dateFr(to)}`);
    const signalTable = (title, rows, value, extra) => `<section class="c-card"><h3 style="margin:0;font-size:15px;">${title}</h3><div class="c-table-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="c-table c-table--tight"><thead><tr><th>${t('signals.colTicker')}</th><th class="is-num">${t('signals.colValue')}</th><th>${t('signals.colDetail')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="u-nowrap" data-value="${esc(`${r.ticker}\n${origin(r)}`)}" title="${esc(origin(r))}"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a>${unattested(r)}${r.date === result.as_of ? '' : `<br><span class="t-micro">${dateFr(r.date)}</span>`}<br><span class="t-micro" style="white-space:normal;">${esc(r.name)}</span></td><td class="is-num">${value(r)}</td><td style="font-size:12px;">${extra(r)}</td></tr>`).join('') || `<tr><td colspan="3">${t('signals.none')}</td></tr>`}</tbody></table></div></section>`;
    const listed = [...result.gainers, ...result.losers, ...result.active, ...signals.new_52w_highs, ...signals.new_52w_lows, ...signals.largest_gaps, ...signals.relative_volume, ...signals.volatility_change];
    const provenance = (r) => [sourceLabel(r.source), r.close_attested ? t('movers.attestationPresent') : t('movers.attestationMissing'), `${t('movers.retrieved')} ${dateTimeFr(r.retrieved_at) || t('kind.missing')}`].join(' · ');
    const ranking = (title, rows) => panel(title, `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${title}"><table class="c-table c-table--tight"><thead><tr><th>${t('movers.colTicker')}</th><th class="is-num">${t('movers.colChange')}</th><th class="is-num">${t('movers.colVolume')}</th><th>${t('movers.colSource')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td data-value="${esc(`${r.ticker} ${r.currency} ${r.name}`)}"><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link class="t-mono">${esc(r.ticker)}</a><br><span class="t-micro">${esc(r.name)}</span></td><td class="is-num ${signedClass(r.change_pct, 2)}">${signed(r.change_pct, 2, ' %')}${detached(r)}</td><td class="is-num" data-value="${num(r.traded_value) ?? ''}" title="${num(r.volume) === null ? '' : t('movers.shares', { n: fmt(r.volume, 0) })}">${num(r.traded_value) === null ? missingTag() : `${compact(r.traded_value)} ${esc(r.currency)}`}</td><td class="t-micro u-nowrap" title="${esc(provenance(r).replace(/<[^>]*>/g, ''))}" data-value="${esc(`${r.previous_date} → ${r.date} · ${provenance(r).replace(/<[^>]*>/g, '')}`)}">${range(r.previous_date, r.date)}${unattested(r)}</td></tr>`).join('') || emptyRow(4, t('movers.empty'))}</tbody></table></div>`, { flush: true });
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('movers.title')}</h1>
      <p>${t('movers.intro')}</p>
      <form id="movers-filters" class="c-card c-filters"><label class="c-field">${t('movers.dateLimit')} <input type="date" name="date" value="${esc(filters.date || result.requested_date)}"></label><label class="c-field">${t('movers.companyCountry')} <input name="country" value="${esc(filters.country || '')}" maxlength="2" pattern="[A-Za-z]{2}" placeholder="FR"></label><button type="submit" class="c-btn">${t('movers.refresh')}</button></form>
      <p>${t('movers.summary', { date: result.as_of ? dateFr(result.as_of) : t('movers.none'), comparable: result.coverage.comparable, excluded: result.coverage.excluded })}${result.more_recent ? ` ${t('movers.moreRecent', { n: result.more_recent })}` : ''}${listed.some((r) => !r.close_attested) ? `<br><span class="t-micro">○ ${t('movers.attestationMissing')}</span>` : ''}</p>
      <div class="c-grid-tables">${ranking(t('movers.gainers'),result.gainers)}${ranking(t('movers.losers'),result.losers)}${ranking(result.active_currency ? t('movers.mostActive', { currency: esc(result.active_currency) }) : t('movers.mostActiveNone'),result.active)}</div>
      <div class="c-card">${result.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      <h2>${t('signals.title')}</h2>
      <p class="t-micro" style="margin:0;">${t('signals.coverage', { evaluated: signals.coverage.evaluated, total: signals.coverage.companies, stale: signals.coverage.stale_or_missing })}</p>
      <div class="c-grid-tables">
        ${signalTable(t('signals.highs'), signals.new_52w_highs, (r) => `+${fmt(r.beyond_pct, 2)} %`, (r) => t('signals.highDetail', { close: price(r.close), prev: price(r.previous_high), n: r.observations }))}
        ${signalTable(t('signals.lows'), signals.new_52w_lows, (r) => `−${fmt(r.beyond_pct, 2)} %`, (r) => t('signals.lowDetail', { close: price(r.close), prev: price(r.previous_low), n: r.observations }))}
        ${signalTable(t('signals.gaps'), signals.largest_gaps, (r) => `${fmt(r.gap_pct, 2)} %${detached(r)}`, (r) => t('signals.gapDetail', { open: price(r.open), prev: price(r.previous_close), date: esc(r.previous_date) }))}
        ${signalTable(t('signals.relVolume'), signals.relative_volume, (r) => `× ${fmt(r.ratio, 2)}`, (r) => t('signals.relVolumeDetail', { v: fmt(r.volume, 0), avg: fmt(r.average_20, 0) }))}
        ${signalTable(t('signals.volChange'), signals.volatility_change, (r) => `× ${fmt(r.ratio, 2)}`, (r) => t('signals.volDetail', { recent: fmt(r.recent_20_annualized_pct, 1), prior: fmt(r.prior_60_annualized_pct, 1) }))}
      </div>
      <div class="c-card">${signals.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
    </section>`;
    document.getElementById('movers-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      renderMovers({ date: String(form.get('date')), country: String(form.get('country') || '').trim().toUpperCase() }).catch((err) => notify(err.message));
    });
  }

  function watchlistStocks({ companies = [], pagination }, isAdmin) {
    const shown = companies.filter((c, i) => c.watchlist || i < 40);
    const hidden = (pagination?.total ?? shown.length) - shown.length;
    return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          ${shown.map((c) => isAdmin
            ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wl-toggle="${esc(c.ticker)}" data-wl="${c.watchlist ? '1' : '0'}">${esc(c.ticker)} · ${c.watchlist ? t('data.watchlistActive') : t('data.watchlistPaused')}</button>`
            : `<span class="c-chip ${c.watchlist ? 'c-chip--up' : 'c-chip--missing'}">${esc(c.ticker)}</span>`).join('')}
        </div>
        ${hidden > 0 ? `<p class="t-micro" style="margin:0;">${t('data.watchlistHidden', { n: fmt(hidden, 0) })}</p>` : ''}`;
  }

  async function renderData() {
    const again = drawAgain(renderData);
    const [q, me, macro, companiesRes, fabric, featPack, consensusRes, diag, cap] = await Promise.all([
      api('/api/v1/data/quality'),
      api('/api/v1/auth/me'),
      api('/api/v1/macro').catch(() => ({ policy_rates: [], yields: [], inflation: [], stress: [], labor: [], fx_rates: [], derived: [], total_series: 0 })),
      api('/api/v1/companies?limit=200&order=followed').catch(() => ({ companies: [] })),
      api('/api/v1/data/providers/health').catch(() => ({ total_providers: 0, zero_key_count: 0, free_key_count: 0, cache: { entries: 0, total_hits: 0, total_bytes: 0, expired_entries: 0, coalesced_hits: 0, retries_executed: 0, stale_fallbacks: 0 }, providers: [] })),
      api('/api/v1/macro/features').catch(() => ({ regime: 'unknown', regime_reasons: [], observed_count: 0, total_features: 28, coverage_pct: 0, features: {} })),
      api('/api/v1/data/consensus?limit=30').catch(() => ({ consensus: [] })),
      api('/api/v1/data/diagnostics').catch(() => ({ summary: { watchlist_total: 0, algo_ready_count: 0, stale_tickers: 0, tickers_with_splits: 0, tickers_with_ohlc_errors: 0, avg_readiness_score: 0 }, tickers: [] })),
      api('/api/v1/data/capacity').catch(() => ({ providers: { total: 0, zero_key: 0, free_key: 0 }, breakers: { total: 0, open: 0 }, database: { approx_bytes: 0, journal_mode: 'wal' }, processing: { backfill_concurrency_default: 4, bulk_chunk_size: 500 } })),
    ]);
    const macroRows = [...(macro.policy_rates || []), ...(macro.yields || []), ...(macro.derived || []), ...(macro.stress || []), ...(macro.inflation || []), ...(macro.labor || []), ...(macro.fx_rates || [])];
    const consensusRows = consensusRes.consensus || [];
    const diagRows = diag.tickers || [];
    const featEntries = Object.entries(featPack.features || {});
    const macroRegime = (regime) => t(`data.regime.${['constructive', 'late_cycle', 'stress', 'crisis'].includes(regime) ? regime : 'unknown'}`);
    const regimeChipClass = (r) => (r === 'constructive' ? 'c-chip--up' : r === 'crisis' ? 'c-chip--down' : r === 'unknown' ? 'c-chip--missing' : 'c-chip--warn');
    const scoreChipClass = (s) => (s >= 80 ? 'c-chip--up' : s >= 55 ? 'c-chip--warn' : 'c-chip--down');
    const isAdmin = Boolean(me.authenticated && (me.principal.scopes || []).includes('admin:jobs'));
    const pct = (a, b) => (b > 0 ? `${fmt((a / b) * 100, 1)} %` : t('common.dash'));
    const statusChip = (st) => `<span class="c-chip ${st === 'ok' ? 'c-chip--up' : st === 'down' ? 'c-chip--down' : st === 'disabled' ? 'c-chip--missing' : 'c-chip--warn'}">${t(`data.sourceStatus.${['ok', 'down', 'degraded', 'never_run', 'disabled'].includes(st) ? st : 'degraded'}`)}</span>`;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('data.title')}</h1>
      <p>${t('data.intro')}</p>
      <section class="c-card" aria-labelledby="data-fabric-title">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h2 id="data-fabric-title" style="margin:0;">${t('data.fabricTitle')}</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${isAdmin ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-consensus-batch">${t('data.consensusBatchBtn')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-breakers-reset">${t('data.breakersResetBtn')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-cache-prune">${t('data.fabricPruneBtn')}</button>` : ''}
          </div>
        </div>
        <p class="t-micro" style="margin:4px 0 4px;">${t('data.capacityIntro', { providers: cap.providers?.total || 0, zero: cap.providers?.zero_key || 0, free: cap.providers?.free_key || 0, open: cap.breakers?.open || 0, dbmb: fmt((cap.database?.approx_bytes || 0) / 1048576, 0) })}</p>
        <p class="t-micro" style="margin:0 0 8px;">${t('data.fabricIntro', { hits: fabric.cache?.total_hits || 0, entries: fabric.cache?.entries || 0, kb: fmt((fabric.cache?.total_bytes || 0) / 1024, 1), expired: fabric.cache?.expired_entries || 0, coalesced: fabric.cache?.coalesced_hits || 0, retries: fabric.cache?.retries_executed || 0, stale: fabric.cache?.stale_fallbacks || 0 })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.fabricTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.fabricColProvider')}</th><th>${t('data.fabricColTier')}</th><th class="is-num">${t('data.fabricColScore')}</th><th class="is-num">${t('data.fabricColLatency')}</th><th>${t('data.fabricColQuota')}</th><th>${t('data.fabricColBreaker')}</th></tr></thead>
          <tbody>${(fabric.providers || []).map((p) => {
            return `<tr>
              <td>${esc(p.name)}</td>
              <td><span class="c-chip ${p.auth_type === 'api_key' ? 'c-chip--fait' : 'c-chip--up'}">${p.auth_type === 'api_key' ? t('data.fabricTierFreeKey') : t('data.fabricTierKeyless')}</span></td>
              <td class="is-num">${p.reliability_score === null ? `<span class="c-chip c-chip--missing">${t('data.fabricNotCalled')}</span>` : `<span class="c-chip ${scoreChipClass(p.reliability_score)}" title="${t('data.fabricCalls', { n: fmt(p.requests_total, 0) })}">${p.reliability_score}/100</span>`}</td>
              <td class="is-num t-micro">${p.ewma_latency_ms !== null ? `${fmt(p.ewma_latency_ms, 0)} ms` : t('common.dash')} / ${p.cache_304_rate_pct === null ? t('common.dash') : `${p.cache_304_rate_pct}%`}</td>
              <td class="t-micro">${quotaText(p.quota) || t('common.dash')}</td>
              <td><span class="c-chip ${p.breaker_state === 'CLOSED' ? 'c-chip--up' : p.breaker_state === 'OPEN' ? 'c-chip--down' : 'c-chip--warn'}">${t(`data.breaker.${p.breaker_state}`)}</span></td>
            </tr>`;
          }).join('')}</tbody></table></div>
      </section>
      <section class="c-card" aria-labelledby="data-features-title">
        <h2 id="data-features-title">${t('data.featuresTitle')}</h2>
        <p style="margin:0 0 8px;"><span class="c-chip ${regimeChipClass(featPack.regime)}">${macroRegime(featPack.regime)}</span> <span class="t-micro">${t('data.featuresCoverage', { obs: featPack.observed_count || 0, total: featPack.total_features || 0, pct: fmt(featPack.coverage_pct || 0, 0) })}</span></p>
        ${featEntries.length ? `<div style="display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));">${featEntries.map(([k, v]) => `<div style="border:1px solid var(--line-base);border-radius:6px;padding:8px;">
          <div class="t-micro">${t(`data.feat.${k}`)}</div>
          <div style="font-size:15px;font-weight:600;">${v ? `${fmt(v.value, v.unit === 'rate' ? 4 : v.unit === 'bps' ? 0 : 2)}${v.unit && v.unit !== 'rate' && v.unit !== 'index' ? ` ${esc(v.unit)}` : ''}` : t('common.dash')}</div>
          <div class="t-micro">${v ? `${periodText(v.period || '')}${v.kind === 'calculated' ? ` · ${t('data.macroCalculated')}` : ''}` : t('common.missing')}</div>
        </div>`).join('')}</div>` : `<p class="t-micro" style="margin:0;">${t('data.featuresEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-consensus-title">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h2 id="data-consensus-title" style="margin:0;">${t('data.consensusTitle')}</h2>
          ${isAdmin ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-consensus-run">${t('data.consensusRunBtn')}</button>` : ''}
        </div>
        <p class="t-micro" style="margin:4px 0 8px;">${t('data.consensusHint')}</p>
        ${consensusRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.consensusTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.consensusColTicker')}</th><th>${t('data.consensusColDate')}</th><th class="is-num">${t('data.consensusColClose')}</th><th class="is-num">${t('data.consensusColSpread')}</th><th class="is-num">${t('data.consensusColSources')}</th><th>${t('data.consensusColStatus')}</th></tr></thead>
          <tbody>${consensusRows.map((c) => `<tr>
            <td class="t-mono">${esc(c.ticker)}</td>
            <td>${esc(c.quote_date)}</td>
            <td class="is-num">${price(c.consensus_close)}</td>
            <td class="is-num">${fmt(c.spread_bps, 1)}</td>
            <td class="is-num">${c.valid_count}/${c.providers_count}</td>
            <td><span class="c-chip ${c.status === 'consensus' ? 'c-chip--up' : c.status === 'disputed' ? 'c-chip--down' : 'c-chip--warn'}">${t(`data.consensusStatus.${['consensus', 'single_source', 'disputed'].includes(c.status) ? c.status : 'single_source'}`)}</span></td>
          </tr>`).join('')}</tbody></table></div>` : `<p class="t-micro" style="margin:0;">${t('data.consensusEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-diag-title">
        <h2 id="data-diag-title">${t('data.diagTitle')}</h2>
        <p class="t-micro" style="margin:0 0 8px;">${t('data.diagIntro', { ready: diag.summary?.algo_ready_count || 0, total: diag.summary?.watchlist_total || 0, score: fmt(diag.summary?.avg_readiness_score || 0, 1), stale: diag.summary?.stale_tickers || 0, splits: diag.summary?.tickers_with_splits || 0, ohlc: diag.summary?.tickers_with_ohlc_errors || 0 })}</p>
        ${diagRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.diagTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.diagColTicker')}</th><th class="is-num">${t('data.diagColBars')}</th><th class="is-num">${t('data.diagColAge')}</th><th>${t('data.diagColIssues')}</th><th class="is-num">${t('data.diagColFund')}</th><th class="is-num">${t('data.diagColScore')}</th></tr></thead>
          <tbody>${diagRows.map((d) => {
            const flags = [];
            if (d.stale) flags.push(`<span class="c-chip c-chip--warn">${t('data.diagStale')}</span>`);
            if (d.ohlc_violations > 0) flags.push(`<span class="c-chip c-chip--down">${t('data.diagOhlc', { n: d.ohlc_violations })}</span>`);
            if (d.suspected_splits?.length) flags.push(`<span class="c-chip c-chip--warn">${t('data.diagSplit', { n: d.suspected_splits.length })}</span>`);
            return `<tr>
              <td class="t-mono">${esc(d.ticker)}</td>
              <td class="is-num">${d.bars}<br><span class="t-micro">${d.first_date ? `${esc(d.first_date)} → ${esc(d.last_date)}` : t('common.dash')}</span></td>
              <td class="is-num">${d.age_days !== null ? t('data.diagAge', { n: d.age_days }) : t('common.dash')}</td>
              <td>${flags.length ? flags.join(' ') : `<span class="c-chip c-chip--up">${t('data.diagOk')}</span>`}</td>
              <td class="is-num t-micro">${d.earnings_count} / ${d.dividends_count}</td>
              <td class="is-num"><span class="c-chip ${scoreChipClass(d.readiness_score)}">${d.readiness_score}/100</span></td>
            </tr>`;
          }).join('')}</tbody></table></div>` : `<p class="t-micro" style="margin:0;">${t('data.diagEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-quality-title">
        <h2 id="data-quality-title">${t('data.qualityTitle')}</h2>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.qualityTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.colDataset')}</th><th class="is-num">${t('data.colTotal')}</th><th class="is-num">${t('data.colEligible')}</th><th class="is-num">${t('data.colExcluded')}</th><th>${t('data.colLatest')}</th><th>${t('data.colSources')}</th></tr></thead>
          <tbody>${q.datasets.map((d) => `<tr>
            <td>${esc(d.label)}</td>
            <td class="is-num">${d.total}</td>
            <td class="is-num">${d.eligible}<br><span class="t-micro">${pct(d.eligible, d.total)}</span></td>
            <td class="is-num">${d.excluded.demo + d.excluded.unverified + d.excluded.blank_or_other}<br><span class="t-micro">${t('data.excludedDetail', { demo: d.excluded.demo, unverified: d.excluded.unverified })}</span></td>
            <td>${d.latest_eligible_date ? esc(dateFr(String(d.latest_eligible_date).slice(0, 10)) || d.latest_eligible_date) : t('common.missing')}</td>
            <td style="font-size:12px;">${d.top_sources.map((src) => `${sourceLabel(src.source)} (${src.rows})${src.eligible ? '' : ` <span class="c-chip c-chip--missing">${t('data.excludedChip')}</span>`}`).join('<br>') || t('common.dash')}</td>
          </tr>`).join('')}</tbody></table></div>
        ${q.notes.map((n) => `<p class="t-micro" style="margin:0;">${storedLabel(n)}</p>`).join('')}
      </section>
      <section class="c-card" aria-labelledby="data-sources-title">
        <h2 id="data-sources-title">${t('data.sourcesTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.mode', { mode: esc(q.sources.mode), overall: esc(q.sources.overall) })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.sourcesTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.colSource')}</th><th>${t('data.colState')}</th><th>${t('data.colLastSuccess')}</th><th class="is-num">${t('data.colFailures')}</th></tr></thead>
          <tbody>${Object.entries(q.sources.sources).map(([name, st]) => `<tr><td class="t-mono">${esc(name)}</td><td>${statusChip(st.status)}</td><td>${st.last_success_at ? esc(dateTimeFr(st.last_success_at) || st.last_success_at) : t('common.missing')}</td><td class="is-num">${Number.isFinite(st.consecutive_failures) ? st.consecutive_failures : t('common.dash')}</td></tr>`).join('')}</tbody></table></div>
      </section>
      <section class="c-card" aria-labelledby="data-macro-title">
        <h2 id="data-macro-title">${t('data.macroTitle')}</h2>
        ${macroRows.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('data.macroTitle')}"><table class="c-table">
          <thead><tr><th>${t('data.macroColIndicator')}</th><th class="is-num">${t('data.macroColValue')}</th><th>${t('data.macroColPeriod')}</th><th>${t('data.macroColSource')}</th></tr></thead>
          <tbody>${macroRows.map((m) => `<tr><td>${indicatorLabel(m.indicator)}${m.kind === 'calculated' ? ` <span class="c-chip c-chip--warn">${t('data.macroCalculated')}</span>` : ''}</td><td class="is-num">${fmt(m.value, m.unit === 'rate' ? 4 : 2)}${m.unit && m.unit !== 'rate' ? ` ${storedLabel(m.unit)}` : ''}</td><td class="u-nowrap" data-value="${esc(m.period)}">${periodText(m.period)}</td><td class="t-micro">${esc(m.source || (m.sources || []).join(', '))}</td></tr>`).join('')}</tbody>
        </table></div>` : `<p class="t-micro" style="margin:0;">${t('data.macroEmpty')}</p>`}
      </section>
      <section class="c-card" aria-labelledby="data-watchlist-title">
        <h2 id="data-watchlist-title">${t('data.watchlistTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.watchlistHint')}</p>
        ${isAdmin ? `<form id="watchlist-add-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:10px 0;">
          <label class="c-field">${t('data.watchlistTicker')} <input name="ticker" required maxlength="24" placeholder="AAPL" style="width:110px;"></label>
          <label class="c-field">${t('data.watchlistName')} <input name="name" required maxlength="120" placeholder="Apple Inc."></label>
          <label class="c-field">${t('data.watchlistSector')} <input name="sector" maxlength="80" placeholder="Technologie"></label>
          <button type="submit" class="c-btn c-btn--primary c-btn--sm">${t('data.watchlistAdd')}</button>
        </form>` : ''}
        ${watchlistStocks(companiesRes, isAdmin)}
      </section>
      <section class="c-card" aria-labelledby="data-export-title">
        <h2 id="data-export-title">${t('data.exportTitle')}</h2>
        <p class="t-micro" style="margin:0;">${t('data.exportHint')}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          ${[['quotes', 'data.exportQuotes'], ['dividends', 'data.exportDividends'], ['earnings', 'data.exportEarnings'], ['macro', 'data.exportMacro'], ['news', 'data.exportNews']].map(([ds, lbl]) => `
            <a href="/api/v1/data/export?dataset=${ds}&amp;format=csv" class="c-btn c-btn--ghost c-btn--sm" download="aegis-${ds}.csv">${t(lbl)} (CSV)</a>
            <a href="/api/v1/data/export?dataset=${ds}&amp;format=json" class="c-btn c-btn--ghost c-btn--sm" target="_blank" rel="noopener noreferrer">${t(lbl)} (JSON)</a>
          `).join('')}
        </div>
      </section>
      ${isAdmin ? '<section id="providers" class="c-card" aria-labelledby="providers-title"></section>'
        : `<section class="c-card"><h2>${t('providers.title')}</h2><p>${t('data.providersAdminOnly')}</p><a href="/admin" data-link class="c-btn c-btn--ghost">${t('nav.adminConsole')}</a></section>`}
    </section>`;
    if (isAdmin) {
      document.getElementById('btn-consensus-batch')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/consensus/batch', { method: 'POST', body: JSON.stringify({ concurrency: 4 }) });
          const st = out.throughput || {};
          notify(t('data.consensusBatchDone', { ok: st.succeeded || 0, total: st.total || 0, rps: fmt(st.items_per_sec || 0, 1), peak: st.peak_concurrency || 1 }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-breakers-reset')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/breakers/reset', { method: 'POST', body: '{}' });
          notify(t('data.breakersResetDone', { n: (out.reset || []).length }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-cache-prune')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const out = await api('/api/v1/data/cache/prune', { method: 'POST', body: '{}' });
          const removed = (out.cache?.deleted_expired || 0) + (out.cache?.deleted_overflow || 0);
          notify(t('data.fabricPruneDone', { cache: removed, obs: out.observations_deleted || 0 }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
        }
      });
      document.getElementById('btn-consensus-run')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = t('data.consensusRunning');
        try {
          const out = await api('/api/v1/data/consensus/run', { method: 'POST', body: '{}' });
          notify(t('data.consensusDone', { n: (out.results || []).length }), 'ok');
          await again();
        } catch (err) {
          notify(err.message, 'error');
          btn.disabled = false;
          btn.textContent = t('data.consensusRunBtn');
        }
      });
      document.getElementById('watchlist-add-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const ticker = String(f.get('ticker') || '').trim().toUpperCase();
        try {
          await api('/api/v1/companies', { method: 'POST', body: JSON.stringify({ ticker, name: f.get('name'), sector: f.get('sector') || 'Autre', watchlist: true }) });
          notify(t('data.watchlistSaved', { ticker }), 'ok');
          await again();
        } catch (err) { notify(err.message, 'error'); }
      });
      root.querySelectorAll('[data-wl-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
        try {
          await api(`/api/v1/companies/${encodeURIComponent(btn.dataset.wlToggle)}/watchlist`, { method: 'POST', body: JSON.stringify({ watchlist: btn.dataset.wl !== '1' }) });
          await again();
        } catch (err) { notify(err.message, 'error'); }
      }));
      mountProviders(document.getElementById('providers'));
    }
  }

  // ===== src/web/client/40-assistant.js =====
  let assistantView = 0; // an answer that arrives late does not bring back the conversation that was left meanwhile
  async function renderAssistant(selectedId = null) {
    const again = drawAgain(renderAssistant);
    const view = (assistantView += 1);
    let list;
    try { list = await api('/api/v1/assistant/conversations'); }
    catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('assistant.title'), err.status === 401 ? t('assistant.loginRequired') : esc(err.message));
      return;
    }
    const currentId = selectedId || list.conversations[0]?.id || null;
    const conv = currentId ? (await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}`)).conversation : null;
    if (view !== assistantView) return;
    const actionLabel = (a) => (a.kind === 'save_strategy'
      ? t('assistant.action.save', { risk: storedLabel(a.payload.risk_level), horizon: t(`assistant.years.${a.payload.horizon}`), dd: fmt(a.payload.max_drawdown_pct, 0) })
      : t('assistant.action.run', { ticker: esc(a.payload.ticker), windows: esc(a.payload.windows.join('/')) }));
    const statusChip = (st) => `<span class="c-chip ${st === 'executed' ? 'c-chip--up' : st === 'failed' ? 'c-chip--down' : st === 'rejected' ? 'c-chip--missing' : 'c-chip--warn'}">${t(`assistant.status.${st}`)}</span>`;
    const resultText = (a) => {
      if (!a.result) return '';
      if (a.result.error) return `<br><span class="t-micro">${esc(storedSentence(a.result.error))}</span>`;
      if (a.kind === 'save_strategy') return `<br><a href="/strategies" data-link>${t('assistant.savedAs', { slug: esc(a.result.strategy_slug) })}</a>`;
      return `<br><span class="t-micro">${t('assistant.experimentResult', { id: esc(a.result.experiment_id), decision: labDecision(a.result.decision), n: a.result.candidates_generated })}</span> <a href="/recherche/${encodeURIComponent(a.result.experiment_id)}" data-link>${t('assistant.openLab')}</a>`;
    };
    const assistantSays = (m) => {
      const p = m.structured; if (!p) return m.content; if (p.refusal) return storedSentence(p.refusal);
      const { tickers, sectors, hypothesis_families: families } = p.understanding; const found = [...tickers, ...sectors.map((sector) => storedText(sector))].join(', '); const conflicts = p.discord_import?.contradictions?.length;
      return [p.discord_import && t('assistant.said.imported'), found ? t('assistant.said.understood', { found }) : t('assistant.said.nothing'), families.length && t('assistant.said.families', { families: families.map((name) => storedText(name)).join(', ') }),
        p.actions.length && t('assistant.said.actions', { n: p.actions.length }), p.missing.length && t('assistant.said.missing', { n: p.missing.length }), conflicts && t('assistant.said.conflicts', { n: conflicts })].filter(Boolean).join(' ');
    };
    const structuredCard = (m) => {
      const p = m.structured;
      if (!p || p.refusal) return '';
      const actions = conv.actions.filter((a) => a.message_id === m.id);
      return `<div style="display:grid;gap:8px;margin-top:8px;">
        ${p.data_requirements.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('assistant.dataTable')}"><table class="c-table"><thead><tr><th>${t('assistant.colTicker')}</th><th class="is-num">${t('assistant.colQuotes')}</th><th>${t('assistant.colPeriod')}</th><th class="is-num">${t('assistant.colDividends')}</th><th>${t('assistant.colReady')}</th></tr></thead><tbody>
          ${p.data_requirements.map((d) => `<tr><td>${esc(d.ticker)}</td><td class="is-num">${fmt(d.eligible_quotes, 0)}${d.excluded_quotes ? `<br><span class="t-micro">${t('assistant.excluded', { n: fmt(d.excluded_quotes, 0) })}</span>` : ''}</td><td>${d.first_date ? `${dateFr(d.first_date)} → ${dateFr(d.last_date)}` : t('common.missing')}</td><td class="is-num">${d.eligible_dividends}</td><td>${d.research_ready ? t('assistant.ready') : t('assistant.notReady')}</td></tr>`).join('')}
        </tbody></table></div>` : ''}
        <p style="margin:0;font-size:13px;"><strong>${t('assistant.config')}</strong> ${t('assistant.configLine', { risk: storedLabel(p.proposed_configuration.risk_level), horizon: t(`assistant.years.${p.proposed_configuration.horizon}`), dd: fmt(p.proposed_configuration.max_drawdown_pct, 0), sectors: esc(p.proposed_configuration.sectors.join(', ') || '—'), excl: esc(p.proposed_configuration.exclusions.join(', ') || '—') })}</p>
        ${p.missing.length ? `<div><strong style="font-size:13px;">${t('assistant.missing')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${p.missing.map((x) => `<li>${esc(storedSentence(x))}</li>`).join('')}</ul></div>` : ''}
        <div><strong style="font-size:13px;">${t('assistant.assumptions')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${p.assumptions.map((x) => `<li>${storedLabel(x)}</li>`).join('')}</ul></div>
        ${actions.length ? `<ul style="list-style:none;margin:0;padding:0;display:grid;gap:6px;">${actions.map((a) => `<li style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;border:1px solid var(--line-base);border-radius:6px;padding:8px;">
          <span style="font-size:13px;">${actionLabel(a)} ${statusChip(a.status)}${resultText(a)}</span>
          ${a.status === 'proposed' ? `<span style="display:flex;gap:6px;"><button type="button" class="c-btn c-btn--primary c-btn--sm" data-action-confirm="${esc(a.id)}" data-action-label="${esc(actionLabel(a))}">${t('assistant.confirm')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-action-reject="${esc(a.id)}">${t('assistant.reject')}</button></span>` : ''}
        </li>`).join('')}</ul>` : ''}
      </div>`;
    };
    const discordHosts = ['', 'ptb.', 'canary.'].flatMap((edition) => [`${edition}discord.com`, `${edition}discordapp.com`]);
    const discordLink = (url) => externalLink(url, `${t('assistant.import.openOriginal')} ↗`, { hosts: discordHosts });
    const listBlock = (title, items, warn = false) => (items.length
      ? `<div><strong style="font-size:13px;">${title}</strong>${warn ? ` <span class="c-chip c-chip--warn">${items.length}</span>` : ''}<ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '');
    const originCard = (o) => {
      const x = o.extraction;
      const v = o.verification;
      const meta = [
        [t('assistant.import.server'), o.server_label ? esc(o.server_label) : t('common.missing')],
        [t('assistant.import.author'), o.author_label ? esc(o.author_label) : t('common.missing')],
        [t('assistant.import.postedAt'), o.posted_at ? esc(dateTimeFr(o.posted_at) || o.posted_at) : t('common.missing')],
        [t('assistant.import.importedAt'), `${esc(dateTimeFr(o.imported_at) || o.imported_at)} · ${esc(o.imported_by)}`],
        [t('assistant.import.link'), o.message_url ? discordLink(o.message_url) || esc(o.message_url) : t('common.missing')],
      ];
      const levelText = (l) => `${t(`assistant.import.level.${l.kind}`)} ${price(l.value)} <span class="t-micro">(${t('common.quoted', { text: esc(l.text) })})</span>`;
      return `<section aria-labelledby="assistant-origin-title" style="display:grid;gap:10px;border:1px solid var(--line-base);border-radius:8px;padding:12px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
          <h3 id="assistant-origin-title" style="margin:0;font-size:15px;">${t('assistant.import.originTitle')}</h3>
          <span><span class="c-chip c-chip--warn">${t('assistant.import.notValidated')}</span> <span class="c-chip ${v.status === 'teste' ? 'c-chip--up' : 'c-chip--missing'}">${t(`assistant.import.verification.${v.status}`)}</span></span>
        </div>
        <p class="t-micro" style="margin:0;">${esc(storedSentence(x.validation.label))} ${esc(storedSentence(v.note))}</p>
        <dl style="display:grid;grid-template-columns:max-content 1fr;gap:4px 12px;margin:0;font-size:13px;">${meta.map(([k, val]) => `<dt style="color:var(--text-lo);">${k}</dt><dd style="margin:0;min-width:0;overflow-wrap:anywhere;">${val}</dd>`).join('')}</dl>
        <blockquote style="margin:0;padding:8px 12px;border-left:3px solid var(--line-strong);white-space:pre-wrap;overflow-wrap:anywhere;max-height:16em;overflow:auto;font-size:13px;" tabindex="0" aria-label="${t('assistant.import.originalText')}">${esc(o.original_text)}</blockquote>
        <p style="margin:0;font-size:13px;"><strong>${t('assistant.import.direction')}</strong> ${t(`assistant.import.dir.${x.direction}`)} · <strong>${t('assistant.import.symbols')}</strong> ${x.symbols.tracked.length ? esc(x.symbols.tracked.join(', ')) : t('common.missing')}${x.symbols.unknown.length ? ` <span class="t-micro">(${t('assistant.import.unknownSymbols', { list: esc(x.symbols.unknown.join(', ')) })})</span>` : ''}</p>
        ${listBlock(t('assistant.import.levels'), x.levels.map(levelText))}
        ${listBlock(t('assistant.import.entry'), x.entry_conditions.map(esc))}
        ${listBlock(t('assistant.import.exit'), x.exit_conditions.map(esc))}
        ${listBlock(t('assistant.import.contradictions'), x.contradictions.map(esc), true)}
        ${listBlock(t('assistant.import.promises'), x.unverifiable_promises.map((w) => t('common.quoted', { text: esc(w) })), true)}
        ${listBlock(t('assistant.import.priceChecks'), x.price_checks.map((c) => t('assistant.import.priceCheck', { level: levelText(c), close: price(c.last_close), date: esc(c.last_close_date), gap: fmt(c.gap_pct, 1) })), true)}
        ${listBlock(t('assistant.import.missing'), x.missing.map(esc))}
        ${listBlock(t('assistant.import.related'), x.related_strategies.map((r) => `${esc(r.name)} <span class="t-micro">${esc([...r.shared_sectors, ...r.mentioned_tickers].join(', '))}</span>`))}
        ${listBlock(t('assistant.import.links'), x.links.map((l) => `<code style="overflow-wrap:anywhere;">${esc(l)}</code>`))}
        <div><strong style="font-size:13px;">${t('assistant.import.biases')}</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:13px;">${x.potential_biases.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>
      </section>`;
    };
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <p class="t-micro" style="margin:0;"><a href="/strategies" data-link>${t('nav.strategies')}</a> › ${t('strategies.subnavAssistant')}</p>
      <h1>${t('assistant.title')}</h1>
      ${strategySubnav('/assistant')}
      <p>${t('assistant.intro')}</p>
      <div style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));align-items:start;">
        <nav class="c-card" aria-label="${t('assistant.conversations')}" style="display:grid;gap:8px;">
          <h2 style="margin:0;font-size:16px;">${t('assistant.conversations')}</h2>
          <form id="assistant-new" style="display:flex;gap:6px;flex-wrap:wrap;"><label class="c-field" style="flex:1;min-width:140px;"><span>${t('assistant.newTitle')}</span><input name="title" maxlength="120" placeholder="${t('assistant.newPlaceholder')}"></label><button class="c-btn c-btn--ghost c-btn--sm" type="submit" style="align-self:end;">${t('assistant.newConversation')}</button></form>
          <div id="assistant-import-box"><h3 style="margin:0;font-size:14px;">${t('assistant.import.cta')}</h3>
            <form id="assistant-import" style="display:grid;gap:6px;margin-top:8px;">
              <p class="t-micro" style="margin:0;">${t('assistant.import.hint')}</p>
              <label class="c-field"><span>${t('assistant.import.text')}</span><textarea name="text" rows="5" maxlength="4000" required></textarea></label>
              <label class="c-field"><span>${t('assistant.import.link')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="message_url" type="url" inputmode="url" placeholder="https://discord.com/channels/…"></label>
              <label class="c-field"><span>${t('assistant.import.server')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="server_label" maxlength="120"></label>
              <label class="c-field"><span>${t('assistant.import.author')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="author_label" maxlength="120"></label>
              <label class="c-field"><span>${t('assistant.import.postedAt')} <span class="t-micro">(${t('assistant.import.optional')})</span></span><input name="posted_at" type="date"></label>
              <div><button class="c-btn c-btn--primary c-btn--sm" type="submit">${t('assistant.import.submit')}</button></div>
            </form>
          </div>
          <ul style="list-style:none;margin:0;padding:0;display:grid;gap:4px;">${list.conversations.map((c) => `<li><a href="/assistant" data-conv="${esc(c.id)}" ${c.id === currentId ? 'aria-current="true"' : ''} style="color:var(--text-hi);${c.id === currentId ? 'font-weight:600;' : ''}">${esc(c.title)}</a><br><span class="t-micro">${esc(dateTimeFr(c.updated_at) || c.updated_at)}</span></li>`).join('') || `<li class="t-micro">${t('assistant.noConversation')}</li>`}</ul>
        </nav>
        <section class="c-card" aria-labelledby="assistant-thread-title" style="display:grid;gap:12px;grid-column:span 2;min-width:0;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:baseline;justify-content:space-between;">
            <h2 id="assistant-thread-title" style="margin:0;font-size:16px;">${conv ? esc(conv.title) : t('assistant.startHint')}</h2>
            ${conv ? `<span class="t-micro">${t('assistant.export')} <a href="/api/v1/assistant/conversations/${encodeURIComponent(conv.id)}/export" download>Markdown</a> · <a href="/api/v1/assistant/conversations/${encodeURIComponent(conv.id)}/export?format=json" download>JSON</a> · <button type="button" id="assistant-delete" class="c-btn c-btn--ghost c-btn--sm">${t('assistant.delete')}</button></span>` : ''}
          </div>
          ${conv?.origin ? originCard(conv.origin) : ''}
          <ol style="list-style:none;margin:0;padding:0;display:grid;gap:10px;" aria-live="polite">${conv ? conv.messages.map((m) => `<li style="border-left:3px solid ${m.role === 'user' ? 'var(--line-strong)' : 'var(--accent-line)'};padding:4px 10px;">
            <span class="t-micro">${m.role === 'user' ? t('assistant.you') : t('assistant.assistant')} · ${esc(dateTimeFr(m.created_at) || m.created_at)}</span>
            <p style="margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;">${conv.origin && m.role === 'user' && m.content === conv.origin.original_text ? `<em>${t('assistant.import.seeAbove')}</em>` : esc(m.role === 'assistant' ? assistantSays(m) : m.content)}</p>${m.role === 'assistant' ? structuredCard(m) : ''}
          </li>`).join('') : ''}</ol>
          ${conv ? `<form id="assistant-form" style="display:grid;gap:8px;"><label class="c-field"><span>${t('assistant.yourIdea')}</span><textarea name="text" rows="3" maxlength="2000" required placeholder="${t('assistant.placeholder')}"></textarea></label><div><button class="c-btn c-btn--primary" type="submit">${t('assistant.send')}</button></div></form>` : ''}
          <p class="t-micro" style="margin:0;">${t('assistant.boundary')}</p>
        </section>
      </div>
    </section>`;
    root.querySelectorAll('[data-conv]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); renderAssistant(a.dataset.conv).catch((err) => notify(err.message, 'error')); }));
    document.getElementById('assistant-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const out = await api('/api/v1/assistant/conversations', { method: 'POST', body: JSON.stringify({ title: String(new FormData(e.currentTarget).get('title') || '').trim() }) });
        await again(out.conversation.id);
      } catch (err) { notify(err.message, 'error'); }
    });
    document.getElementById('assistant-import').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const field = (name) => String(f.get(name) || '').trim() || null;
      const btn = e.currentTarget.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const out = await api('/api/v1/assistant/imports/discord', { method: 'POST', body: JSON.stringify({ text: field('text'), message_url: field('message_url'), server_label: field('server_label'), author_label: field('author_label'), posted_at: field('posted_at') }) });
        await again(out.conversation.id);
        notify(t('assistant.import.done'), 'ok');
      } catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    document.getElementById('assistant-delete')?.addEventListener('click', async (e) => {
      if (!window.confirm(t('assistant.confirmDelete', { title: conv.title }))) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}`, { method: 'DELETE' }); await again(); notify(t('assistant.deleted'), 'ok'); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    document.getElementById('assistant-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = String(new FormData(e.currentTarget).get('text') || '').trim();
      if (!text) return;
      const btn = e.currentTarget.querySelector('button[type="submit"]');
      btn.disabled = true;
      try { await api(`/api/v1/assistant/conversations/${encodeURIComponent(currentId)}/messages`, { method: 'POST', body: JSON.stringify({ text }) }); if (view === assistantView) await again(currentId); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    });
    root.querySelectorAll('[data-action-confirm]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(t('assistant.confirmPrompt', { action: btn.dataset.actionLabel }))) return;
      btn.disabled = true;
      try { const out = await api(`/api/v1/assistant/actions/${encodeURIComponent(btn.dataset.actionConfirm)}/confirm`, { method: 'POST', body: '{}' }); await again(currentId); notify(t(`assistant.status.${out.action.status}`), out.action.status === 'executed' ? 'ok' : 'error'); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    }));
    root.querySelectorAll('[data-action-reject]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await api(`/api/v1/assistant/actions/${encodeURIComponent(btn.dataset.actionReject)}/reject`, { method: 'POST', body: '{}' }); await again(currentId); }
      catch (err) { notify(err.message, 'error'); btn.disabled = false; }
    }));
  }

  // ===== src/web/client/45-alerts.js =====
  async function renderAlerts() {
    const again = drawAgain(renderAlerts);
    let rules, events, me;
    try {
      [rules, events, me] = await Promise.all([api('/api/v1/alerts/rules'), api('/api/v1/alerts/events?limit=100'), api('/api/v1/auth/me').catch(() => ({ authenticated: false }))]);
    } catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('alerts.title'), err.status === 401 ? t('alerts.loginRequired') : esc(err.message));
      return;
    }
    const kindLabel = (k) => t(`alerts.kind.${k}`);
    const canWatchJobs = Boolean(me && me.authenticated && (me.principal.scopes || []).includes('admin:jobs'));
    const formKinds = ['price_change_pct', 'volume_ratio', 'price_cross', 'forecast_band_exit', 'insider_filing', 'insider_cluster', 'political_transaction',
      'disclosure_delay', 'dividend_event', 'regulatory_publication', ...(canWatchJobs ? ['job_health'] : [])];
    const isJob = (k) => k === 'job_health';
    const describe = (r) => {
      const p = r.params;
      if (r.kind === 'forecast_band_exit') return t('alerts.desc.band', { side: t(`alerts.side.${p.side}`), horizon: p.horizon ? esc(p.horizon) : t('alerts.anyHorizon') });
      if (r.kind === 'regulatory_publication') return t('alerts.desc.regulatory', { days: p.window_days, types: p.type_codes ? esc(p.type_codes.join(', ')) : t('alerts.allTypes') });
      if (r.kind === 'job_health') return t('alerts.desc.jobHealth', { jobs: p.jobs ? esc(p.jobs.join(', ')) : t('alerts.allJobs'), degraded: p.include_degraded ? t('alerts.withDegraded') : '' });
      const level = (value) => (Number.isInteger(value) ? fmt(value, 0) : price(value));
      if (r.kind === 'price_change_pct') return t('alerts.desc.change', { pct: fmt(p.threshold_pct, 2), dir: t(`alerts.dir.${p.direction}`) });
      if (r.kind === 'volume_ratio') return t('alerts.desc.volume', { ratio: fmt(p.min_ratio, 2), n: p.lookback });
      if (r.kind === 'insider_filing') return t('alerts.desc.insiderFiling', { days: p.window_days, codes: p.codes ? esc(p.codes.join(', ')) : t('alerts.allCodes') });
      if (r.kind === 'insider_cluster') return t('alerts.desc.insiderCluster', { n: p.min_owners, days: p.window_days });
      if (r.kind === 'political_transaction') return t('alerts.desc.political', { days: p.window_days });
      if (r.kind === 'disclosure_delay') return t('alerts.desc.delay', { n: p.max_days, scope: t(`alerts.scope.${p.scope}`), days: p.window_days });
      if (r.kind === 'dividend_event') return `${t('alerts.desc.dividend', { days: p.horizon_days })}${p.sources && p.sources !== 'any' ? ` · ${t(`alerts.sources.${p.sources}`)}` : ''}`;
      return `${t('alerts.desc.cross', { level: level(p.level), dir: t(`alerts.dir.${p.direction}`).toLowerCase() })}${p.split_date ? ` ${t('alerts.desc.afterSplit', { typed: level(p.typed_level), date: dateFr(p.split_date) })}` : ''}`;
    };
    const isInsider = (k) => k === 'insider_filing' || k === 'insider_cluster';
    const isDocument = (k) => ['political_transaction', 'disclosure_delay', 'dividend_event', 'regulatory_publication', 'job_health'].includes(k);
    const safeLink = (url, label) => externalLink(url, `${esc(label)} ↗`);
    const range = (r) => (r.min === null && r.max === null ? t('common.missing') : `${r.min !== null ? fmt(r.min, 0) : '?'} – ${r.max !== null ? fmt(r.max, 0) : '?'} ${esc(r.currency || '')}`);
    const documentCells = (e) => {
      const d = e.details;
      if (e.kind === 'political_transaction') {
        return [`${t('alerts.publishedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.disclosures.map((x) => `${esc(x.person)}${x.role ? ` (${esc(x.role)})` : ''} · ${esc(x.transaction_type || '')} · ${t('alerts.declaredRange')} ${range(x.amount_range)}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(x.transaction_date || '?')} · ${t('alerts.filedOn')} ${esc(x.filing_date || '?')}${x.disclosure_delay_days !== null ? ` · ${t('alerts.delay', { n: x.disclosure_delay_days })}` : ''}</span> ${safeLink(x.source_url, t('alerts.document'))}`).join('<br>')];
      }
      if (e.kind === 'regulatory_publication') {
        return [`${t('alerts.publishedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.publications.map((x) => `${esc(x.title)}<br><span class="t-micro">${esc([x.type_label, x.subtype_label].filter(Boolean).join(' · ') || x.type_code || '')} · ${esc(x.source)}</span> ${x.document_url ? safeLink(x.document_url, t('alerts.document')) : ''}`).join('<br>')];
      }
      if (e.kind === 'job_health') {
        return [`${esc(dateTimeFr(d.ended_at) || d.ended_at || e.observation_date)}<br><span class="t-micro">${t('alerts.attempt', { n: d.attempt ?? '?' })}${d.correlation_id ? ` · ${esc(d.correlation_id)}` : ''}</span>`,
          `${d.error ? esc(d.error) : t('common.missing')}<br><a href="/admin" data-link>${t('alerts.openAdmin')}</a>`];
      }
      if (e.kind === 'disclosure_delay') {
        return [`${t('alerts.filedOn')} ${esc(dateFr(e.observation_date) || e.observation_date)}`,
          d.late.map((x) => `${esc(x.who)} · ${t(`alerts.scope.${x.kind}`)} · ${t('alerts.delay', { n: x.delay_days })}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(x.transaction_date)}</span> ${x.url ? safeLink(x.url, t('alerts.document')) : ''}`).join('<br>')];
      }
      return [`${t('alerts.exDate')} ${esc(dateFr(d.ex_date) || d.ex_date)}<br><span class="t-micro">${t('alerts.inDays', { n: d.days_until_ex })}${d.pay_date ? ` · ${t('alerts.payDate')} ${esc(dateFr(d.pay_date) || d.pay_date)}` : ''}</span>`,
        `${(Array.isArray(d.sources) && d.sources.length ? d.sources.map((x) => x.source) : [d.source]).map((x) => sourceLabel(x)).join('<br>')}<br><span class="t-micro">${esc(t(`dividends.status.${['announced', 'paid', 'estimated', 'cancelled'].includes(d.status) ? d.status : 'unknown'}`))}</span>`];
    };
    const dividendAmount = (d) => {
      if (d.concordance === 'divergent') {
        return `<span class="c-chip c-chip--warn">${t('alerts.sources.divergent')}</span><br><span class="t-micro">${(d.sources || []).map((x) => `${sourceLabel(x.source)}${t('common.colon')}${x.amount === null || x.amount === undefined ? t('common.missing') : `${fmt(x.amount, 4)} ${esc(x.currency || '')}`}`).join('<br>')}</span>`;
      }
      const amount = d.amount === null || d.amount === undefined ? t('common.missing') : `${fmt(d.amount, 4)} ${esc(d.currency || '')}`;
      return d.concordance === 'concordant' ? `${amount}<br><span class="t-micro">${t('alerts.sources.concordantN', { n: d.source_count })}</span>` : amount;
    };
    const measured = (e) => (e.kind === 'dividend_event' ? dividendAmount(e.details)
      : e.kind === 'regulatory_publication' ? t('alerts.publications', { n: e.measured_value })
      : e.kind === 'job_health' ? `<span class="c-chip ${e.details.status === 'failed' ? 'c-chip--down' : 'c-chip--warn'}">${t(`alerts.jobStatus.${e.details.status === 'failed' ? 'failed' : 'degraded'}`)}</span>`
      : e.kind === 'forecast_band_exit' ? `${price(e.measured_value)}<br><span class="t-micro">${t('alerts.bandRange', { p10: price(e.details.forecast.p10), p90: price(e.details.forecast.p90), horizon: esc(e.details.forecast.horizon) })}</span>`
      : e.kind === 'political_transaction' ? t('alerts.filings', { n: e.measured_value })
        : e.kind === 'disclosure_delay' ? t('alerts.delay', { n: e.measured_value }) : e.kind === 'price_change_pct' ? `${fmt(e.measured_value, 2)} %` : e.kind === 'volume_ratio' ? `× ${fmt(e.measured_value, 2)}`
      : e.kind === 'insider_filing' ? t('alerts.filings', { n: e.measured_value }) : e.kind === 'insider_cluster' ? t('alerts.owners', { n: e.measured_value }) : price(e.measured_value)) + detached(e.details);
    const secLink = (url) => externalLink(url, 'Form 4 ↗', { hosts: ['www.sec.gov'] });
    const observationCell = (e) => (isInsider(e.kind)
      ? `${t('alerts.filedOn')} ${esc(dateFr(e.details.filing_dates.from) || e.details.filing_dates.from)}${e.details.filing_dates.to !== e.details.filing_dates.from ? ` → ${esc(dateFr(e.details.filing_dates.to) || e.details.filing_dates.to)}` : ''}<br><span class="t-micro">${t('alerts.transactedOn')} ${esc(dateFr(e.details.transaction_dates.from) || e.details.transaction_dates.from)}${e.details.transaction_dates.to !== e.details.transaction_dates.from ? ` → ${esc(dateFr(e.details.transaction_dates.to) || e.details.transaction_dates.to)}` : ''}</span>${e.details.amendments ? `<br><span class="c-chip c-chip--warn">${t('alerts.amended')}</span>` : ''}`
      : `${esc(dateFr(e.details.previous_date) || e.details.previous_date)} → ${esc(dateFr(e.observation_date) || e.observation_date)}<br><span class="t-micro">${t('alerts.evaluatedAt')} ${esc(dateTimeFr(e.triggered_at) || e.triggered_at)}</span>${e.details.gap_days > 4 ? `<br><span class="c-chip c-chip--warn">${t('alerts.gap', { n: e.details.gap_days })}</span>` : ''}`);
    const sourceCell = (e) => (isInsider(e.kind)
      ? `${e.details.owners.map((o) => `${esc(o.name)}${o.title ? ` (${esc(o.title)})` : ''}`).join('<br>')}<br><span class="t-micro">${t('alerts.codes')} ${esc(e.details.codes.join(', '))}</span><br>${e.details.filing_urls.map(secLink).filter(Boolean).join(' ')}`
      : `${sourceLabel(e.details.source)}<br>${e.details.close_attested ? t('common.closedVerified') : t('common.closedUnverified')}`);
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('alerts.title')}</h1>
      <p>${t('alerts.intro')}</p>
      <section class="c-card" aria-labelledby="alerts-new-title">
        <h2 id="alerts-new-title">${t('alerts.newRule')}</h2>
        <form id="alert-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;" novalidate>
          <div class="c-field"><label for="al-name">${t('alerts.name')}</label><input id="al-name" name="name" maxlength="120" required></div>
          ${choiceGroup({ name: 'kind', id: 'al-kind', label: t('alerts.kindLabel'), attrs: 'style="flex-basis:100%;"', options: formKinds.map((k) => ({ value: k, label: kindLabel(k) })) })}
          <div class="c-field"><label for="al-ticker">${t('alerts.ticker')}</label><input id="al-ticker" name="ticker" maxlength="24" placeholder="${t('alerts.tickerPlaceholder')}"></div>
          <div class="c-field" data-kind-field="price_change_pct"><label for="al-pct">${t('alerts.thresholdPct')}</label><input id="al-pct" name="threshold_pct" type="number" min="0.1" max="100" step="0.1" value="5"></div>
          ${choiceGroup({ name: 'direction', id: 'al-dir', label: t('alerts.direction'), attrs: 'data-kind-field="price_change_pct"', options: ['up', 'down', 'either'].map((d) => ({ value: d, label: t(`alerts.dir.${d}`) })) })}
          <div class="c-field" data-kind-field="volume_ratio" hidden><label for="al-ratio">${t('alerts.minRatio')}</label><input id="al-ratio" name="min_ratio" type="number" min="1" max="100" step="0.1" value="3"></div>
          <div class="c-field" data-kind-field="volume_ratio" hidden><label for="al-lookback">${t('alerts.lookback')}</label><input id="al-lookback" name="lookback" type="number" min="5" max="60" step="1" value="20"></div>
          <div class="c-field" data-kind-field="price_cross" hidden><label for="al-level">${t('alerts.level')}</label><input id="al-level" name="level" type="number" min="0" step="any"></div>
          <div class="c-field" data-kind-field="disclosure_delay" hidden><label for="al-maxdays">${t('alerts.maxDelay')}</label><input id="al-maxdays" name="max_days" type="number" min="1" max="365" step="1" value="45"></div>
          ${choiceGroup({ name: 'scope', id: 'al-scope', label: t('alerts.scopeLabel'), attrs: 'data-kind-field="disclosure_delay" hidden', options: ['both', 'insider', 'political'].map((v) => ({ value: v, label: t(`alerts.scope.${v}`) })) })}
          <div class="c-field" data-kind-field="dividend_event" hidden><label for="al-horizon">${t('alerts.horizonDays')}</label><input id="al-horizon" name="horizon_days" type="number" min="1" max="90" step="1" value="14"></div>
          ${choiceGroup({ name: 'div_sources', id: 'al-div-sources', label: t('alerts.sources.label'), attrs: 'data-kind-field="dividend_event" hidden', options: ['any', 'concordant', 'divergent'].map((v) => ({ value: v, label: t(`alerts.sources.${v}`) })) })}
          <div class="c-field" data-kind-field="insider_filing insider_cluster political_transaction disclosure_delay" hidden><label for="al-window">${t('alerts.windowDays')}</label><input id="al-window" name="window_days" type="number" min="1" max="90" step="1" value="7"></div>
          ${choiceGroup({ name: 'band_side', id: 'al-band-side', label: t('alerts.sideLabel'), attrs: 'data-kind-field="forecast_band_exit" hidden', options: ['either', 'above', 'below'].map((v) => ({ value: v, label: t(`alerts.side.${v}`) })) })}
          ${choiceGroup({ name: 'band_horizon', id: 'al-band-horizon', label: t('alerts.horizonLabel'), attrs: 'data-kind-field="forecast_band_exit" hidden', options: [{ value: '', label: t('alerts.anyHorizon') }, ...['1M', '3M', '6M', '1A'].map((v) => ({ value: v, label: v }))] })}
          <div class="c-field" data-kind-field="regulatory_publication" hidden><label for="al-reg-window">${t('alerts.windowDays')}</label><input id="al-reg-window" name="reg_window_days" type="number" min="1" max="30" step="1" value="3"></div>
          <div class="c-field" data-kind-field="regulatory_publication" hidden><label for="al-reg-types">${t('alerts.typeCodes')}</label><input id="al-reg-types" name="reg_type_codes" maxlength="200" placeholder="${t('alerts.typeCodesPlaceholder')}"></div>
          <div class="c-field" data-kind-field="job_health" hidden><label for="al-jobs">${t('alerts.jobsLabel')}</label><input id="al-jobs" name="jobs" maxlength="400" placeholder="${t('alerts.jobsPlaceholder')}"></div>
          <label class="c-field" data-kind-field="job_health" hidden style="flex-direction:row;gap:6px;align-items:center;"><input type="checkbox" name="include_degraded"> ${t('alerts.includeDegraded')}</label>
          <div class="c-field" data-kind-field="insider_cluster" hidden><label for="al-owners">${t('alerts.minOwners')}</label><input id="al-owners" name="min_owners" type="number" min="2" max="20" step="1" value="3"></div>
          <fieldset class="c-field" data-kind-field="insider_filing" hidden style="border:1px solid var(--line-base);border-radius:6px;padding:6px 10px;"><legend class="t-micro">${t('alerts.codesLegend')}</legend>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">${['P', 'S', 'A', 'M', 'F', 'G'].map((c) => `<label style="display:flex;gap:4px;align-items:center;"><input type="checkbox" name="codes" value="${c}"> ${c}</label>`).join('')}</div></fieldset>
          ${choiceGroup({ name: 'cross_direction', id: 'al-cross-dir', label: t('alerts.direction'), attrs: 'data-kind-field="price_cross" hidden', options: ['above', 'below'].map((d) => ({ value: d, label: t(`alerts.dir.${d}`) })) })}
          <button type="submit" class="c-btn c-btn--primary">${t('alerts.create')}</button>
        </form>
        <p class="t-micro" data-kind-field="price_change_pct volume_ratio price_cross">${t('alerts.formNote')}</p>
        <p class="t-micro" data-kind-field="insider_filing insider_cluster political_transaction disclosure_delay dividend_event regulatory_publication" hidden>${t('alerts.formNoteDocuments')}</p>
        <p class="t-micro" data-kind-field="forecast_band_exit" hidden>${t('alerts.formNoteBand')}</p>
        <p class="t-micro" data-kind-field="job_health" hidden>${t('alerts.formNoteJobs')}</p>
      </section>
      <section class="c-card" aria-labelledby="alerts-rules-title">
        <h2 id="alerts-rules-title">${t('alerts.myRules', { n: rules.rules.length })}</h2>
        <ul style="list-style:none;margin:0;padding:0;display:grid;gap:8px;">${rules.rules.map((r) => `<li style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line-base);padding:8px 0;">
          <span><strong>${esc(r.name)}</strong> · ${kindLabel(r.kind)} · ${isJob(r.kind) ? t('alerts.systemScope') : r.ticker ? esc(r.ticker) : t('alerts.watchlist')}<br><span style="font-size:12.5px;color:var(--text-mid);">${describe(r)}</span></span>
          <span style="display:flex;gap:6px;flex-wrap:wrap;"><span class="c-chip ${r.active ? 'c-chip--up' : 'c-chip--missing'}">${r.active ? t('alerts.active') : t('alerts.paused')}</span>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-toggle="${esc(r.id)}" data-active="${r.active ? '1' : '0'}" aria-label="${r.active ? t('alerts.pause') : t('alerts.resume')} — ${esc(r.name)}">${r.active ? t('alerts.pause') : t('alerts.resume')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-delete="${esc(r.id)}" aria-label="${t('alerts.delete')} — ${esc(r.name)}">${t('alerts.delete')}</button></span>
        </li>`).join('') || `<li>${t('alerts.noRules')}</li>`}</ul>
      </section>
      <section class="c-card" aria-labelledby="alerts-events-title">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;">
          <h2 id="alerts-events-title" style="margin:0;">${t('alerts.events', { unread: events.unread })}</h2>
          <span style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" id="alerts-evaluate">${t('alerts.evaluateNow')}</button>
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="alerts-read-all" ${events.unread ? '' : 'disabled'}>${t('alerts.markAllRead')}</button></span>
        </div>
        <p id="alerts-status" role="status" aria-live="polite" class="t-micro"></p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('alerts.eventsTable')}"><table class="c-table">
          <thead><tr><th>${t('alerts.colRule')}</th><th>${t('alerts.colTicker')}</th><th class="is-num">${t('alerts.colMeasured')}</th><th>${t('alerts.colObservation')}</th><th>${t('alerts.colSource')}</th><th></th></tr></thead>
          <tbody>${events.data.map((e) => `<tr>
            <td>${esc(e.rule_name)}<br><span class="t-micro">${kindLabel(e.kind)}</span></td>
            <td>${isJob(e.kind) ? esc(e.details.job) : `<a href="/analyses/${encodeURIComponent(e.ticker)}" data-link>${esc(e.ticker)}</a>`}</td>
            <td class="is-num">${measured(e)}${isInsider(e.kind) || isDocument(e.kind) ? '' : `<br><span class="t-micro">${t('alerts.threshold')} ${e.kind === 'price_change_pct' ? `${fmt(e.threshold, 2)} %` : e.kind === 'volume_ratio' ? `× ${fmt(e.threshold, 2)}` : price(e.threshold)}</span>`}</td>
            <td>${isDocument(e.kind) ? documentCells(e)[0] : observationCell(e)}</td>
            <td style="font-size:12px;">${isDocument(e.kind) ? documentCells(e)[1] : sourceCell(e)}</td>
            <td>${e.read_at ? `<span class="c-chip c-chip--fait">${t('alerts.read')}</span>` : `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-alert-read="${esc(e.id)}" aria-label="${t('alerts.markRead')} — ${esc(e.ticker)}">${t('alerts.markRead')}</button>`}</td>
          </tr>`).join('') || `<tr><td colspan="6">${t('alerts.noEvents')}</td></tr>`}</tbody></table></div>
        ${events.pagination.has_more ? `<p class="t-micro">${t('alerts.truncated', { shown: events.data.length, total: events.pagination.total })}</p>` : ''}
        <p class="t-micro">${t('alerts.causalityNote')}</p>
      </section>
      <section class="c-card" id="alerts-webhooks-card" aria-labelledby="alerts-webhooks-title">
        <h2 id="alerts-webhooks-title">${t('alerts.webhooksTitle')}</h2>
        <p class="t-micro">${t('alerts.webhooksHint')}</p>
        <div id="alerts-webhooks-body"></div>
      </section>
    </section>`;
    const mountWebhooks = async () => {
      const box = document.getElementById('alerts-webhooks-body');
      if (!box) return;
      try {
        const wh = await api('/api/v1/alerts/webhooks');
        const notes = [
          !wh.enabled_globally ? `<span class="c-chip c-chip--warn">${t('alerts.webhooksDisabledGlobal')}</span>` : '',
          !wh.secrets_ready ? `<span class="c-chip c-chip--warn">${t('alerts.webhooksNoKey')}</span>` : '',
        ].filter(Boolean).join(' ');
        box.innerHTML = `${notes ? `<p style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px;">${notes}</p>` : ''}
          <ul style="list-style:none;margin:0 0 10px;padding:0;display:grid;gap:6px;">${(wh.webhooks || []).map((w) => `<li style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line-base);padding:6px 0;">
            <span><strong>${esc(w.label)}</strong> · ${esc(w.kind)} · <code class="t-mono">${esc(w.fingerprint)}</code>${w.last_status ? ` · <span class="t-micro">${t(w.last_status === 'ok' ? 'alerts.webhookSent' : 'alerts.webhookNotSent')}</span>` : ''}${w.waiting ? ` · <span class="t-micro">${t('alerts.webhookWaiting', { n: w.waiting })}</span>` : ''}</span>
            <span style="display:flex;gap:6px;"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-test="${esc(w.id)}">${t('alerts.webhookTest')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-toggle="${esc(w.id)}" data-enabled="${w.enabled ? '1' : '0'}">${w.enabled ? t('alerts.pause') : t('alerts.resume')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-wh-delete="${esc(w.id)}">${t('alerts.delete')}</button></span>
          </li>`).join('') || `<li class="t-micro">${t('alerts.webhookEmpty')}</li>`}</ul>
          <form id="webhook-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
            <label class="c-field">${t('alerts.webhookLabel')} <input name="label" required maxlength="100" placeholder="Discord Desk" ${wh.secrets_ready ? '' : 'disabled'}></label>
            ${choiceGroup({ name: 'kind', label: t('alerts.webhookKind'), disabled: !wh.secrets_ready, options: [{ value: 'discord', label: 'Discord' }, { value: 'slack', label: 'Slack' }, { value: 'generic', label: 'HTTPS JSON (HMAC)' }] })}
            <label class="c-field" style="flex:1;min-width:220px;">${t('alerts.webhookUrl')} <input name="url" type="url" required placeholder="https://discord.com/api/webhooks/..." autocomplete="off" ${wh.secrets_ready ? '' : 'disabled'}></label>
            <button type="submit" class="c-btn c-btn--primary c-btn--sm" ${wh.secrets_ready ? '' : 'disabled'}>${t('alerts.webhookAdd')}</button>
          </form>`;
        box.querySelector('#webhook-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          try {
            const out = await api('/api/v1/alerts/webhooks', { method: 'POST', body: JSON.stringify({ label: f.get('label'), kind: f.get('kind'), url: f.get('url') }) });
            notify(t('alerts.webhookSaved', { fp: out.webhook.fingerprint }), 'ok');
            await mountWebhooks();
          } catch (err) { notify(err.message, 'error'); }
        });
        box.querySelectorAll('[data-wh-test]').forEach((b) => b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            const out = await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whTest)}/test`, { method: 'POST', body: '{}' });
            notify(t('alerts.webhookTested', { status: out.result.status }), out.result.status === 'ok' ? 'ok' : 'error');
            await mountWebhooks();
          } catch (err) { notify(err.message, 'error'); b.disabled = false; }
        }));
        box.querySelectorAll('[data-wh-toggle]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whToggle)}/enabled`, { method: 'POST', body: JSON.stringify({ enabled: b.dataset.enabled !== '1' }) }); await mountWebhooks(); }
          catch (err) { notify(err.message, 'error'); }
        }));
        box.querySelectorAll('[data-wh-delete]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/api/v1/alerts/webhooks/${encodeURIComponent(b.dataset.whDelete)}/delete`, { method: 'POST', body: '{}' }); notify(t('alerts.webhookDeleted'), 'ok'); await mountWebhooks(); }
          catch (err) { notify(err.message, 'error'); }
        }));
      } catch { /* non bloquant si lecture restreinte */ }
    };
    mountWebhooks();
    refreshSessionBadge();
    const kindSelect = document.getElementById('al-kind');
    const syncKind = () => root.querySelectorAll('[data-kind-field]').forEach((el) => { el.hidden = !el.dataset.kindField.split(' ').includes(choiceValue(kindSelect, 'kind')); });
    kindSelect.addEventListener('change', syncKind);
    const status = document.getElementById('alerts-status');
    const act = async (fn, okMessage) => {
      try { await fn(); await again(); if (okMessage) notify(okMessage, 'ok'); }
      catch (err) { notify(err.message, 'error'); if (status) status.textContent = err.message; }
    };
    document.getElementById('alert-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const kind = String(f.get('kind'));
      const num = (name) => (String(f.get(name) ?? '').trim() === '' ? null : Number(f.get(name)));
      const codes = f.getAll('codes').map(String);
      const list = (name) => { const v = String(f.get(name) || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean); return v.length ? v : null; };
      const params = kind === 'price_change_pct' ? { threshold_pct: num('threshold_pct'), direction: String(f.get('direction')) }
        : kind === 'volume_ratio' ? { min_ratio: num('min_ratio'), lookback: num('lookback') }
          : kind === 'insider_filing' ? { window_days: num('window_days'), codes: codes.length ? codes : null }
            : kind === 'insider_cluster' ? { window_days: num('window_days'), min_owners: num('min_owners') }
              : kind === 'political_transaction' ? { window_days: num('window_days') }
                : kind === 'disclosure_delay' ? { max_days: num('max_days'), scope: String(f.get('scope')), window_days: num('window_days') }
                  : kind === 'dividend_event' ? { horizon_days: num('horizon_days'), sources: String(f.get('div_sources') || 'any') }
                    : kind === 'forecast_band_exit' ? { side: String(f.get('band_side') || 'either'), horizon: String(f.get('band_horizon') || '') || null }
                      : kind === 'regulatory_publication' ? { window_days: num('reg_window_days'), type_codes: list('reg_type_codes') }
                        : kind === 'job_health' ? { jobs: list('jobs'), include_degraded: f.get('include_degraded') === 'on' }
              : { level: num('level'), direction: String(f.get('cross_direction')) };
      const ticker = String(f.get('ticker') || '').trim().toUpperCase();
      act(() => api('/api/v1/alerts/rules', { method: 'POST', body: JSON.stringify({ name: String(f.get('name') || '').trim(), kind, ticker: ticker || null, params }) }), t('alerts.created'));
    });
    root.querySelectorAll('[data-alert-toggle]').forEach((btn) => btn.addEventListener('click', () => {
      act(() => api(`/api/v1/alerts/rules/${encodeURIComponent(btn.dataset.alertToggle)}/active`, { method: 'POST', body: JSON.stringify({ active: btn.dataset.active !== '1' }) }));
    }));
    root.querySelectorAll('[data-alert-delete]').forEach((btn) => btn.addEventListener('click', () => {
      if (!window.confirm(t('alerts.confirmDelete'))) return;
      act(() => api(`/api/v1/alerts/rules/${encodeURIComponent(btn.dataset.alertDelete)}/delete`, { method: 'POST', body: '{}' }), t('alerts.deleted'));
    }));
    root.querySelectorAll('[data-alert-read]').forEach((btn) => btn.addEventListener('click', () => {
      act(() => api('/api/v1/alerts/events/read', { method: 'POST', body: JSON.stringify({ ids: [btn.dataset.alertRead] }) }));
    }));
    document.getElementById('alerts-read-all').addEventListener('click', () => act(() => api('/api/v1/alerts/events/read', { method: 'POST', body: JSON.stringify({ all: true }) })));
    document.getElementById('alerts-evaluate').addEventListener('click', async () => {
      try {
        const out = await api('/api/v1/alerts/evaluate', { method: 'POST', body: '{}' });
        await again();
        const msg = t('alerts.evaluated', { triggered: out.report.triggered, checked: out.report.checked, insufficient: out.report.skipped.insufficient_data, stale: out.report.skipped.stale_observation, open: out.report.skipped.session_not_closed });
        const st = document.getElementById('alerts-status');
        if (st) st.textContent = msg;
        notify(msg, 'ok');
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  // ===== src/web/client/50-dividends.js =====
  async function renderDividends(state = {}) {
    const tab = ['yields', 'month'].includes(state.tab) ? state.tab : 'calendar';
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(state.month || '') ? state.month : marketToday().slice(0, 7);
    const [monthYear, monthIndex] = month.split('-').map(Number);
    const monthDays = new Date(Date.UTC(monthYear, monthIndex, 0)).getUTCDate();
    const shiftMonth = (delta) => { const d = new Date(Date.UTC(monthYear, monthIndex - 1 + delta, 1)); return d.toISOString().slice(0, 7); };
    const filters = { timing: 'upcoming', ...(state.filters || {}) };
    const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''));
    const wl = filters.watchlist ? '1' : '';
    const calendarQuery = clean({ timing: filters.timing === 'all' ? '' : filters.timing, country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '200' });
    const yieldsQuery = clean({ country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '200' });
    const monthQuery = clean({ from: `${month}-01`, to: `${month}-${String(monthDays).padStart(2, '0')}`, country: filters.country, currency: filters.currency, ticker: filters.ticker, watchlist: wl, limit: '500' });
    const [events, yields, monthEvents] = await Promise.all([
      api(`/api/v1/dividends?${new URLSearchParams(calendarQuery)}`),
      api(`/api/v1/dividends/yields?${new URLSearchParams(yieldsQuery)}`),
      api(`/api/v1/dividends?${new URLSearchParams(monthQuery)}`),
    ]);
    let pastHint = ''; let landmarks = '';
    if (filters.timing === 'upcoming' && !events.data.length) {
      const [past, calendar] = await Promise.all([api(`/api/v1/dividends?${new URLSearchParams(clean({ ...calendarQuery, timing: 'past', limit: '1' }))}`).catch(() => null), api('/api/v1/calendar').catch(() => null)]);
      const asked = (filters.ticker || '').trim().toUpperCase(); if (!filters.country && !filters.currency) landmarks = yearLaterPanel((calendar?.a_year_later ?? []).filter((d) => !asked || d.ticker === asked));
      const n = past?.pagination.total ?? 0;
      if (n > 0) pastHint = ` ${t('dividends.pastAvailable', { n })}`;
    }
    const missing = t('common.missing');
    const money = (amount, currency) => (amount === null || amount === undefined ? missing : `${fmt(amount, 4)} ${esc(currency || '')}`);
    const day = (d) => (d ? esc(dateFr(d) || d) : missing);
    const reasonLabel = (r) => t(`dividends.reason.${r}`);
    const flagChip = (f) => `<span class="c-chip ${f.startsWith('high_yield') ? 'c-chip--warn' : 'c-chip--fait'}">${t(`dividends.flag.${f}`)}</span>`;
    const calendarRows = events.data.map((e) => `<tr>
        <td><a href="/analyses/${encodeURIComponent(e.ticker)}" data-link>${esc(e.ticker)}</a><br><span class="t-micro">${esc(e.name)} · ${esc(e.country)}</span></td>
        <td class="is-num">${money(e.amount, e.currency)}${e.currency_differs_from_listing ? `<br><span class="c-chip c-chip--warn">${t('dividends.currencyDiffers', { listing: esc(e.listing_currency) })}</span>` : ''}</td>
        <td>${day(e.ex_date)}<br>${e.status === 'cancelled' ? '' : `<span class="c-chip ${e.status === 'estimated' ? 'c-chip--estimation' : e.timing === 'undated' ? 'c-chip--missing' : 'c-chip--fait'}">${t(`dividends.timing.${e.timing}`)}</span>`}</td>
        <td>${day(e.pay_date)}</td>
        <td>${day(e.announce_date)}${e.known_at ? `<br><span class="t-micro">${t('dividends.knownAt', { date: esc(dateFr(e.known_at) || e.known_at), basis: t(`dividends.knownBasis.${e.known_at_basis}`) })}</span>` : ''}</td>
        <td>${esc(t(`dividends.status.${['announced', 'paid', 'estimated', 'cancelled'].includes(e.status) ? e.status : 'unknown'}`))}<br><span class="t-micro">${storedLabel(e.label)}</span></td>
        <td style="font-size:12px;">${sourceLabel(e.source)}<br><span class="t-micro">${t('dividends.storedAt')} ${esc(dateTimeFr(e.stored_at) || e.stored_at || '')}</span></td>
      </tr>`).join('') || `<tr><td colspan="7">${t('dividends.noEvents')}${pastHint}</td></tr>`;
    const yieldRows = yields.data.map((r) => {
      const c = r.calculation;
      const calc = r.yield_pct !== null
        ? t('dividends.calcLine', { sum: fmt(c.trailing_sum, 4), cur: esc(r.listing_currency), n: c.payments_in_window.length, close: price(c.reference_price.close), date: esc(dateFr(c.reference_price.date) || c.reference_price.date) })
        : `<span class="c-chip c-chip--missing">${reasonLabel(r.unavailable_reason)}</span>${r.unavailable_reason === 'divergent_sources' ? `<br><span style="font-size:12px;">${c.payments_in_window.filter((p) => p.divergent).map((p) => `${esc(p.ex_date)}${t('common.colon')}${p.sources.map((src) => `${fmt(src.amount, 4)} ${esc(src.currency)} (${sourceLabel(src.source)})`).join(' ≠ ')}`).join('<br>')}</span>` : ''}`;
      return `<tr>
        <td><a href="/analyses/${encodeURIComponent(r.ticker)}" data-link>${esc(r.ticker)}</a><br><span class="t-micro">${esc(r.name)} · ${esc(r.country)}</span></td>
        <td class="is-num">${r.yield_pct !== null ? `${fmt(r.yield_pct, 2)} %` : missing}</td>
        <td style="font-size:12.5px;">${calc}</td>
        <td>${t(`dividends.freq.${r.observed_frequency.label}`)}<br><span class="t-micro">${t('dividends.freqCount', { n: r.observed_frequency.payments_24m })}</span></td>
        <td>${r.flags.map(flagChip).join(' ') || t('common.dash')}</td>
        <td style="font-size:12.5px;">${r.sustainability.payout_ratio !== null
          ? `${t('dividends.payout', { pct: fmt(r.sustainability.payout_ratio * 100, 1) })}<br><span class="t-micro">${t('dividends.cover', { x: fmt(r.sustainability.earnings_cover, 2), periods: esc([...new Set([r.sustainability.eps_periods.at(-1), r.sustainability.eps_periods[0]])].join(' → ')) })}${r.sustainability.currency_assumption ? ` ${t('dividends.epsCurrencyAssumed')}` : ''}</span>${(r.sustainability.flags || []).includes('payout_above_earnings') ? `<br><span class="c-chip c-chip--warn">${t('dividends.payoutAbove')}</span>` : ''}`
          : `${missing}<br><span class="t-micro">${esc(storedSentence(r.sustainability.reason || ''))}</span>`}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="6">${t('dividends.noYields')}</td></tr>`;
    const byDay = new Map();
    for (const e of monthEvents.data) if (e.ex_date) byDay.set(e.ex_date, [...(byDay.get(e.ex_date) || []), e]);
    const eventChip = (rows) => {
      const first = rows[0];
      const sources = [...new Set(rows.map((r) => r.source))];
      const totals = sources.map((src) => rows.filter((r) => r.source === src && r.status !== 'cancelled').reduce((sum, r) => sum + (r.amount ?? 0), 0));
      const divergent = sources.length > 1 && new Set(totals.map((v) => Math.round(v * 1e6))).size > 1;
      const detail = rows.map((r) => `${money(r.amount, r.currency)}${r.status === 'cancelled' || r.status === 'estimated' ? ` · ${esc(t(`dividends.status.${r.status}`))}` : ''} (${sourceLabel(r.source)})`).join('<br>');
      return `<li><a href="/analyses/${encodeURIComponent(first.ticker)}" data-link>${esc(first.ticker)}</a>${divergent ? ` <span class="c-chip c-chip--warn">${t('alerts.sources.divergent')}</span>` : sources.length > 1 ? ` <span class="t-micro">${t('dividends.monthSources', { n: sources.length })}</span>` : ''}<br><span class="t-micro">${detail}</span></li>`;
    };
    const groupTickers = (list) => [...list.reduce((m, e) => m.set(e.ticker, [...(m.get(e.ticker) || []), e]), new Map()).values()];
    const firstWeekday = (new Date(Date.UTC(monthYear, monthIndex - 1, 1)).getUTCDay() + 6) % 7; // lundi = 0
    const cells = [...Array(firstWeekday).fill(null), ...Array.from({ length: monthDays }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
    const today = marketToday();
    const isoDay = (d) => `${month}-${String(d).padStart(2, '0')}`;
    const monthLabel = new Date(Date.UTC(monthYear, monthIndex - 1, 1)).toLocaleDateString(document.documentElement.lang || 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const weekdayNames = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(document.documentElement.lang || 'fr-FR', { weekday: 'short', timeZone: 'UTC' }));
    const monthGrid = `<div class="c-table-wrap c-month-grid" tabindex="0" role="region" aria-label="${esc(monthLabel)}"><table class="c-table" data-export="off" style="table-layout:fixed;">
        <caption class="t-micro" style="text-align:left;caption-side:top;padding:4px 0;">${t('dividends.monthCaption', { month: esc(monthLabel) })}</caption>
        <thead><tr>${weekdayNames.map((w) => `<th scope="col">${esc(w)}</th>`).join('')}</tr></thead>
        <tbody>${weeks.map((week) => `<tr>${week.map((d) => (d === null ? '<td aria-hidden="true"></td>' : `<td style="vertical-align:top;${isoDay(d) === today ? 'outline:2px solid var(--accent-line);outline-offset:-2px;' : ''}"><span class="t-micro"${isoDay(d) === today ? ' aria-current="date"' : ''}>${d}</span>${byDay.has(isoDay(d)) ? `<ul style="list-style:none;margin:4px 0 0;padding:0;display:grid;gap:2px;font-size:12.5px;">${groupTickers(byDay.get(isoDay(d))).map(eventChip).join('')}</ul>` : ''}</td>`)).join('')}</tr>`).join('')}</tbody>
      </table></div>`;
    const monthAgenda = `<ol class="c-month-agenda" style="list-style:none;margin:0;padding:0;display:grid;gap:8px;">${[...byDay.keys()].sort().map((d) => `<li class="c-card" style="padding:10px;"><strong>${day(d)}</strong><ul style="list-style:none;margin:4px 0 0;padding:0;display:grid;gap:2px;">${groupTickers(byDay.get(d)).map(eventChip).join('')}</ul></li>`).join('') || `<li>${t('dividends.monthEmpty')}</li>`}</ol>`;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('dividends.title')}</h1>
      <p>${t('dividends.intro')}</p>
      <form id="dividend-filters" class="c-card c-filters">
        ${choiceGroup({ name: 'timing', id: 'div-timing', label: t('dividends.filterTiming'), selected: filters.timing || 'upcoming', options: ['upcoming', 'past', 'undated', 'all'].map((v) => ({ value: v, label: t(`dividends.timingFilter.${v}`) })) })}
        <div class="c-field"><label for="div-ticker">${t('dividends.filterTicker')}</label><input id="div-ticker" name="ticker" maxlength="24" value="${esc(filters.ticker || '')}" placeholder="TTE.PA"></div>
        <div class="c-field"><label for="div-country">${t('dividends.filterCountry')}</label><input id="div-country" name="country" maxlength="2" value="${esc(filters.country || '')}" placeholder="FR"></div>
        <div class="c-field"><label for="div-currency">${t('dividends.filterCurrency')}</label><input id="div-currency" name="currency" maxlength="3" value="${esc(filters.currency || '')}" placeholder="EUR"></div>
        <label style="display:flex;gap:6px;align-items:center;min-height:44px;"><input type="checkbox" name="watchlist" value="1" ${filters.watchlist ? 'checked' : ''}> ${t('dividends.filterWatchlist')}</label>
        <button class="c-btn" type="submit">${t('dividends.apply')}</button>
      </form>
      <div role="tablist" aria-label="${t('dividends.title')}" style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" role="tab" id="div-tab-calendar" aria-controls="div-panel-calendar" aria-selected="${tab === 'calendar'}" tabindex="${tab === 'calendar' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'calendar' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabCalendar')}</button>
        <button type="button" role="tab" id="div-tab-month" aria-controls="div-panel-month" aria-selected="${tab === 'month'}" tabindex="${tab === 'month' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'month' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabMonth')}</button>
        <button type="button" role="tab" id="div-tab-yields" aria-controls="div-panel-yields" aria-selected="${tab === 'yields'}" tabindex="${tab === 'yields' ? '0' : '-1'}" class="c-btn c-btn--sm ${tab === 'yields' ? 'c-btn--primary' : 'c-btn--ghost'}">${t('dividends.tabYields')}</button>
      </div>
      <section role="tabpanel" id="div-panel-calendar" aria-labelledby="div-tab-calendar" ${tab === 'calendar' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <p class="t-micro">${t('dividends.calendarCoverage', { total: events.pagination.total, excluded: events.coverage.excluded_ineligible_sources })} ${events.pagination.has_more ? t('dividends.truncated', { shown: events.data.length, total: events.pagination.total }) : ''}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('dividends.tabCalendar')}"><table class="c-table">
          <thead><tr><th>${t('dividends.colCompany')}</th><th class="is-num">${t('dividends.colAmount')}</th><th>${t('dividends.colExDate')}</th><th>${t('dividends.colPayDate')}</th><th>${t('dividends.colAnnounce')}</th><th>${t('dividends.colStatus')}</th><th>${t('dividends.colSource')}</th></tr></thead>
          <tbody>${calendarRows}</tbody></table></div>
        ${landmarks}
        <div class="c-card">${events.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      </section>
      <section role="tabpanel" id="div-panel-month" aria-labelledby="div-tab-month" ${tab === 'month' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="div-month-prev" aria-label="${t('dividends.monthPrev')}">←</button>
          <h2 style="margin:0;font-size:18px;text-transform:capitalize;" aria-live="polite">${esc(monthLabel)}</h2>
          <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="div-month-next" aria-label="${t('dividends.monthNext')}">→</button>
          <span class="t-micro">${t('dividends.monthCount', { n: monthEvents.pagination.total, days: byDay.size })}${monthEvents.pagination.has_more ? ` · ${t('dividends.truncated', { shown: monthEvents.data.length, total: monthEvents.pagination.total })}` : ''}</span>
        </div>
        ${monthGrid}
        ${monthAgenda}
        <p class="t-micro" style="margin:0;">${t('dividends.monthNote')}</p>
      </section>
      <section role="tabpanel" id="div-panel-yields" aria-labelledby="div-tab-yields" ${tab === 'yields' ? '' : 'hidden'} style="display:grid;gap:12px;">
        <div class="c-card" role="note"><strong>${t('dividends.yieldWarningTitle')}</strong><p style="margin:6px 0 0;">${t('dividends.yieldWarning')}</p></div>
        <p class="t-micro">${esc(storedSentence(yields.method.definition))} ${t('dividends.priceAge', { days: yields.method.price_max_age_days })}</p>
        <p class="t-micro">${t('dividends.yieldsCoverage', { ranked: yields.coverage.ranked, unavailable: yields.coverage.unavailable, excluded: yields.coverage.excluded_ineligible_sources_in_window })} ${yields.pagination.has_more ? t('dividends.truncated', { shown: yields.data.length, total: yields.pagination.total }) : ''}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('dividends.tabYields')}"><table class="c-table">
          <thead><tr><th>${t('dividends.colCompany')}</th><th class="is-num">${t('dividends.colYield')}</th><th>${t('dividends.colCalc')}</th><th>${t('dividends.colFrequency')}</th><th>${t('dividends.colFlags')}</th><th>${t('dividends.colSustainability')}</th></tr></thead>
          <tbody>${yieldRows}</tbody></table></div>
        <div class="c-card">${yields.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
      </section>
    </section>`;
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const select = (next, focus = false) => {
      for (const btn of tabs) {
        const on = btn === next;
        btn.setAttribute('aria-selected', String(on));
        btn.tabIndex = on ? 0 : -1;
        btn.classList.toggle('c-btn--primary', on);
        btn.classList.toggle('c-btn--ghost', !on);
        document.getElementById(btn.getAttribute('aria-controls')).hidden = !on;
      }
      if (focus) next.focus();
    };
    tabs.forEach((btn, i) => {
      btn.addEventListener('click', () => select(btn));
      btn.addEventListener('keydown', (e) => {
        const map = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 };
        if (e.key in map) { e.preventDefault(); select(tabs[map[e.key]], true); }
      });
    });
    const currentTab = () => ({ 'div-tab-yields': 'yields', 'div-tab-month': 'month' })[tabs.find((b) => b.getAttribute('aria-selected') === 'true')?.id] || 'calendar';
    for (const [id, delta] of [['div-month-prev', -1], ['div-month-next', 1]]) {
      document.getElementById(id).addEventListener('click', () => renderDividends({ tab: 'month', month: shiftMonth(delta), filters })
        .then(() => document.getElementById(id)?.focus()).catch((err) => notify(err.message, 'error')));
    }
    document.getElementById('dividend-filters').addEventListener('submit', (e) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const current = currentTab();
      renderDividends({ tab: current, month, filters: {
        timing: String(form.get('timing') || 'upcoming'),
        ticker: String(form.get('ticker') || '').trim().toUpperCase(),
        country: String(form.get('country') || '').trim().toUpperCase(),
        currency: String(form.get('currency') || '').trim().toUpperCase(),
        watchlist: form.get('watchlist') === '1',
      } }).catch((err) => notify(err.message, 'error'));
    });
  }

  // ===== src/web/client/55-intelligence.js =====
  async function renderCrossRef(filters = {}) {
    const ticker = filters.ticker || '';
    const result = ticker ? await api(`/api/v1/cross-ref/${encodeURIComponent(ticker)}?${new URLSearchParams({ days: filters.days || '90' })}`) : null;
    root.innerHTML = `<section style="display:grid;gap:20px;">
      <h1>${t('crossref.title')}</h1>
      <p>${t('crossref.intro')}</p>
      <form id="crossref-filters" class="c-card c-filters"><label class="c-field">${t('crossref.exactTicker')} <input name="ticker" required maxlength="24" value="${esc(ticker)}" placeholder="MC.PA"></label><label class="c-field">${t('crossref.windowDays')} <input type="number" name="days" min="1" max="366" value="${esc(filters.days || '90')}"></label><button type="submit" class="c-btn">${t('crossref.run')}</button></form>
      ${result ? `<h2>${esc(result.ticker)} · ${esc(result.from_date)} → ${esc(result.as_of)}</h2>
        <div class="c-grid-3"><div class="c-card">${t('crossref.insiders', { n: result.coverage.insider })}</div><div class="c-card">${t('crossref.politics', { n: result.coverage.political })}</div><div class="c-card">${t('crossref.news', { n: result.coverage.news })}</div></div>
        <p>${result.coverage.truncated ? t('crossref.truncated') : t('crossref.maxRows')} ${t('crossref.disclaimer')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table"><caption>${t('crossref.caption')}</caption><thead><tr><th>${t('crossref.colFamily')}</th><th>${t('crossref.colDocument')}</th><th>${t('crossref.colTransaction')}</th><th>${t('crossref.colDisclosed')}</th><th>${t('crossref.colSource')}</th></tr></thead><tbody>${result.entries.map((r) => `<tr><td>${storedLabel(r.type)}</td><td>${esc(r.label)}</td><td>${dateFr(r.event_date) || t('common.missing')}</td><td>${dateFr(r.disclosed_at) || t('common.missing')}</td><td>${dateTimeFr(r.retrieved_at) || t('common.missing')}<br>${esc(r.source)} · ${intelligenceSource(r.source_url)}</td></tr>`).join('') || `<tr><td colspan="5">${t('crossref.empty')}</td></tr>`}</tbody></table></div>
        <div class="c-card">${result.warnings.map((w) => `<p>${storedLabel(w)}</p>`).join('')}</div>
        <a href="/api/v1/cross-ref/${encodeURIComponent(result.ticker)}?days=${encodeURIComponent(result.days)}">${t('crossref.openJson')}</a>` : `<p>${t('crossref.prompt')}</p>`}
    </section>`;
    document.getElementById('crossref-filters').addEventListener('submit', (e) => {
      e.preventDefault(); const form = new FormData(e.currentTarget);
      renderCrossRef({ ticker: String(form.get('ticker')).trim().toUpperCase(), days: String(form.get('days') || '90') }).catch((err) => notify(err.message));
    });
  }

  const insiderNotes = (r) => { try { return r.footnotes_json ? JSON.parse(r.footnotes_json) : []; } catch { return []; } };
  const insiderFootnoted = (r, field) => insiderNotes(r).some((n) => Array.isArray(n.fields) && n.fields.includes(field));
  const insiderFootnotes = (r) => {
    const notes = insiderNotes(r);
    if (!notes.length) return '';
    return `<div style="margin-top:4px;min-width:200px;"><span class="t-micro">${t('insider.notes', { n: notes.length })}</span><ul style="margin:4px 0 0;padding-left:16px;font-size:12px;">${notes.map((n) => `<li><strong>${esc(n.id)}</strong> (${esc((n.fields || []).join(', '))}) : ${n.text ? esc(n.text) : t('common.missing')}</li>`).join('')}</ul></div>`;
  };

  async function renderInsider(filters = {}, offset = 0) {
    const query = new URLSearchParams({ limit: '50', offset: String(offset), ...filters });
    const [result, amfResult] = await Promise.all([
      api(`/api/v1/insider?${query}`),
      api(`/api/v1/insider/amf?${new URLSearchParams({ limit: '25', ...(filters.ticker ? { ticker: filters.ticker } : {}) })}`).catch(() => ({ data: [], total: 0 })),
    ]);
    const rows = result.data || [];
    const amfRows = amfResult.data || [];
    const amfLink = (url) => externalLink(url, t('insider.amfPdf'), { hosts: ['bdif.amf-france.org'], otherwise: t('common.missing') });
    const sourceLink = (url) => externalLink(url, t('common.form4Link'), { hosts: ['www.sec.gov'], otherwise: t('common.missing') });
    root.innerHTML = `
      <section style="display:grid;gap:20px;">
        <h1>${t('insider.title')}</h1>
        <p>${t('insider.intro')}</p>
        <form id="insider-filters" class="c-card c-filters">
          <label class="c-field">${t('insider.symbol')} <input name="ticker" value="${esc(filters.ticker || '')}" placeholder="MC.PA" maxlength="24"></label>
          ${choiceGroup({ name: 'transaction_code', label: t('insider.operation'), selected: filters.transaction_code || '', options: [{ value: '', label: t('insider.all') }, { value: 'P', label: t('insider.buys') }, { value: 'S', label: t('insider.sells') }] })}
          <button class="c-btn" type="submit">${t('insider.filter')}</button>
        </form>
        <section class="c-card" aria-labelledby="amf-bdif-title">
          <h2 id="amf-bdif-title">${t('insider.amfTitle')}</h2>
          <p class="t-micro" style="margin:0;">${t('insider.amfHint')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('insider.amfTitle')}"><table class="c-table">
            <thead><tr><th>${t('insider.amfColIssuer')}</th><th>${t('insider.amfColRef')}</th><th>${t('insider.amfColType')}</th><th>${t('insider.amfColDate')}</th><th>${t('insider.amfColDoc')}</th></tr></thead>
            <tbody>${amfRows.map((r) => `<tr><td>${esc(r.issuer_name)}${r.ticker ? `<br><span class="t-mono">${esc(r.ticker)}</span>` : ''}</td><td class="t-mono">${esc(r.source_id)}</td><td>${esc(r.document_type)}${r.language ? ` · ${esc(r.language)}` : ''}</td><td>${r.publication_date ? esc(dateFr(r.publication_date) || r.publication_date) : t('common.missing')}</td><td>${amfLink(r.document_url)}</td></tr>`).join('') || `<tr><td colspan="5">${t('insider.amfEmpty')}</td></tr>`}</tbody>
          </table></div>
        </section>
        <h2 style="margin:0;">${t('insider.usTitle')}</h2>
        <p>${t('insider.summary', { total: esc(result.meta.total) })}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}"><table class="c-table">
          <caption>${t('insider.caption')}</caption>
          <thead><tr><th>${t('insider.colCompany')}</th><th>${t('insider.colOwner')}</th><th>${t('insider.colOperation')}</th><th>${t('insider.colCode')}</th><th>${t('insider.colShares')}</th><th>${t('insider.colPrice')}</th><th>${t('insider.colValue')}</th><th>${t('insider.colSource')}</th></tr></thead>
          <tbody>${rows.map((r) => `<tr><td>${esc(r.ticker)}<br>${esc(r.issuer_name)}</td><td>${esc(r.reporting_owner_name)}<br>${esc(r.officer_title || '')}${r.ownership_nature === 'Indirect' ? `<br><span class="t-micro">${r.nature_of_ownership ? t('insider.indirectNature', { nature: esc(r.nature_of_ownership) }) : t('insider.indirect')}</span>` : ''}</td><td>${dateFr(r.transaction_date) || t('common.missing')}<br>${dateFr(r.filing_date) || t('common.missing')}${r.transaction_timeliness === 'L' ? `<br><span class="c-chip c-chip--warn">${t('insider.late')}</span>` : ''}</td><td>${esc(r.transaction_code)}${r.acquired_disposed ? ` · ${t(r.acquired_disposed === 'A' ? 'insider.acquired' : 'insider.disposed')}` : ''}<br>${r.instrument_type === 'derivative' ? t('insider.derivative') : t('insider.nonDerivative')}${r.security_title ? `<br><span class="t-micro">${esc(r.security_title)}</span>` : ''}${insiderFootnotes(r)}</td><td>${r.shares === null ? t('common.missing') : fmt(r.shares)}</td><td>${r.price_per_share === null ? t('common.missing') : fmt(r.price_per_share)}${insiderFootnoted(r, 'transactionPricePerShare') ? `<br><span class="t-micro">${t('insider.seeNote')}</span>` : ''}</td><td>${r.total_value === null ? t('common.missing') : fmt(r.total_value)}</td><td>${sourceLink(r.filing_url)}<br>${esc(r.created_at)}</td></tr>`).join('') || `<tr><td colspan="8">${t('insider.empty')}</td></tr>`}</tbody>
        </table></div>
        <div style="display:flex;gap:12px;"><button class="c-btn" id="insider-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button class="c-btn" id="insider-next" ${offset + rows.length >= result.meta.total ? 'disabled' : ''}>${t('common.next')}</button></div>
        <p>${t('insider.coverage')}</p>
      </section>`;
    document.getElementById('insider-prev').addEventListener('click', () => renderInsider(filters,Math.max(0,offset-50)).catch((err) => notify(err.message)));
    document.getElementById('insider-next').addEventListener('click', () => renderInsider(filters,offset+50).catch((err) => notify(err.message)));
    document.getElementById('insider-filters').addEventListener('submit', (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      renderInsider({ ticker: String(form.get('ticker') || '').trim().toUpperCase(), transaction_code: String(form.get('transaction_code') || '') })
        .catch((err) => notify(err.message));
    });
  }

  async function renderDiscord() {
    const data = await api('/api/v1/discord');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        <p class="t-micro" style="margin:0;"><a href="/strategies" data-link>${t('nav.strategies')}</a> › ${t('strategies.subnavDiscord')}</p>
        <h1>${t('discord.title')}</h1>
        ${strategySubnav('/discord')}
        <p>${t('discord.intro')}</p>
        <p class="t-micro" style="margin:0;">${t('discord.importHint')} <a href="/assistant" data-link>${t('assistant.import.cta')} →</a></p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('discord.contributor')}</th><th>${t('discord.server')}</th><th class="is-num">${t('discord.resolved')}</th><th class="is-num">${t('discord.hitRate')}</th><th class="is-num">${t('discord.estimator')}</th><th class="is-num">${t('discord.weight')}</th><th>${t('discord.tier')}</th></tr></thead>
            <tbody>
              ${data.contributors.map((c) => `<tr>
                <td class="t-mono">${esc(c.handle)}</td>
                <td>${c.server === 'unknown' ? t('common.dash') : esc(c.server)}</td>
                <td class="is-num">${c.n_resolved}</td>
                <td class="is-num">${c.hit_rate !== null ? `${fmt(c.hit_rate * 100, 1)} %` : t('common.missing')}</td>
                <td class="is-num t-accent">${fmt(c.shrunk_score, 3)}</td>
                <td class="is-num">${fmt(c.layer_weight, 3)}</td>
                <td><span class="c-chip ${c.n_resolved < 20 ? 'c-chip--warn' : c.reliability_tier === 'reliable' ? 'c-chip--up' : 'c-chip--fait'}">${c.n_resolved < 20 ? t('discord.insufficientSample') : storedLabel(c.reliability_tier)}</span></td>
              </tr>`).join('') || emptyRow(7, t('discord.noContributor'))}
            </tbody>
          </table>
        </div>
        <div class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('discord.sources')}</div>
            ${data.sources.map((s) => `<div style="font-size:13px;display:grid;gap:2px;">
              <strong>${esc(s.server)} · <span class="t-mono">${esc(s.channel)}</span></strong>
              <span class="t-micro">${t('discord.mode')} ${esc(s.access_mode)} · ${t('discord.lastSync')} ${s.last_synced_at ? esc(dateTimeFr(s.last_synced_at)) : t('discord.never')}${s.channel_id ? ` · ${t('discord.channel', { id: esc(s.channel_id) })}` : ''}</span>
            </div>`).join('') || t('common.missing')}
            <p style="font-size:12.5px;">${t('discord.syncNote')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('discord.recentSignals')}</div>
            ${data.forecasts.slice(0, 8).map((f) => `<div style="font-size:13px;display:grid;gap:2px;">
              <span class="t-micro">${esc(dateTimeFr(f.posted_at))} · ${esc(f.author)}${f.source_slug ? ` · ${esc(f.source_slug)}` : ''}</span>
              <span>${esc(f.ticker || t('common.dash'))} ${storedLabel(f.direction)} · ${t('discord.reference')} ${price(f.reference_price)}${f.target_price === null ? '' : ` · ${t('discord.target')} ${price(f.target_price)}`} · ${storedLabel(f.status)}</span>
              <span class="t-micro" style="overflow-wrap:anywhere;">${t('discord.message', { text: `${esc([...f.raw_text].slice(0, 160).join(''))}${[...f.raw_text].length > 160 ? '…' : ''}` })}</span>
              <span class="t-micro">${f.not_counted ? t('discord.notCounted', { why: t(`discord.why.${f.not_counted}`) }) : t('discord.counted')}</span>
            </div>`).join('') || `<p style="font-size:13px;">${t('discord.noSignals')}</p>`}
          </div>
        </div>
      </div>`;
  }

  const REPORT_KINDS = { FACT: 'fait', FAIT: 'fait', ESTIMATE: 'estimation', ESTIMATION: 'estimation', HYPOTHESIS: 'hypothese', 'HYPOTHÈSE': 'hypothese' };
  function reportHtml(markdown) {
    let kept = '';
    return renderMarkdown(markdown).split(/(<[^>]+>)/).map((part) => {
      if (part.startsWith('<')) { const tag = /^<(\/?)(code|pre|a)\b/.exec(part); if (tag) kept = tag[1] ? '' : tag[2]; return part; }
      return kept ? part : part.replace(/^\[([A-ZÈ]+)\]/, (text, word) => (REPORT_KINDS[word] ? `<span class="c-chip c-chip--${REPORT_KINDS[word]}">${word[0]}${word.slice(1).toLowerCase()}</span>` : text))
        .replace(/(?<=^|[\s(])\d{4}-\d{2}(?:-\d{2})?(?=$|[\s.,;:)])/g, periodText);
    }).join('');
  }

  async function renderReports(week = null) {
    const again = drawAgain(renderReports);
    const data = await api(`/api/v1/reports?language=${locale}`);
    const latest = data.reports.find((r) => r.week_iso === week) || data.reports[0] || null;
    const sections = latest ? [...latest.markdown.matchAll(/^## (.+)$/gm)].map((x) => x[1].trim()) : [];
    root.innerHTML = `
      <div class="l-stack">
        ${pageHeader(t('reports.kicker'), t('reports.title'), `${latest ? `<a class="c-btn c-btn--ghost c-btn--sm" href="/api/v1/reports/${encodeURIComponent(latest.week_iso)}/markdown?language=${locale}" download="RAPPORT--${esc(latest.week_iso)}.md">${t('reports.download')}</a>` : ''}<button type="button" class="c-btn c-btn--primary c-btn--sm" id="gen-rep-btn">${t('reports.generate')}</button>`)}
        ${latest ? `<div class="c-doc">
          <article class="c-panel c-prose" id="report-body">${reportHtml(latest.markdown)}</article>
          <aside class="l-stack" style="gap:12px;">
            ${panel(esc(latest.week_iso), `<dl class="c-kv"><dt>${t('reports.statusCol')}</dt><dd>${storedLabel(latest.status)}</dd><dt>${t('reports.lengthCol')}</dt><dd>${t('reports.words', { n: fmt(latest.word_count, 0) })}</dd></dl>`)}
            ${panel(t('reports.contents'), `<nav aria-label="${t('reports.contents')}"><ol class="c-toc">${sections.map((s, i) => `<li><a href="#section-${i + 1}" data-toc="${i}">${esc(s.replace(/^\d+\.\s*/, ''))}</a></li>`).join('')}</ol></nav>`)}
            ${data.reports.length > 1 ? panel(t('reports.history'), `<ul class="c-list">${data.reports.map((r) => `<li class="c-list__row"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-report="${esc(r.week_iso)}"${r === latest ? ' aria-current="true"' : ''}>${esc(r.week_iso)}</button><span class="t-micro">${t('reports.words', { n: fmt(r.word_count, 0) })} · ${storedLabel(r.status)}</span></li>`).join('')}</ul>`) : ''}
          </aside>
        </div>` : panel(t('reports.title'), emptyState(t('reports.noReport')))}
      </div>`;
    const headings = [...root.querySelectorAll('#report-body h3')];
    root.querySelectorAll('[data-toc]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); headings[Number(a.dataset.toc)]?.scrollIntoView({ behavior: reducedMotionWanted() ? 'auto' : 'smooth', block: 'start' }); }));
    root.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', () => renderReports(b.dataset.report)));
    document.getElementById('gen-rep-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await api('/api/v1/reports/generate', { method: 'POST', body: '{}' });
        notify(t('reports.saved'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  const JOB_TONE = { ok: 'up', failed: 'down', down: 'down', degraded: 'warn', running: 'accent' };
  const jobChip = (s) => `<span class="c-chip c-chip--${JOB_TONE[s] || 'missing'}">${['ok', 'failed', 'down', 'degraded', 'running', 'never_run', 'unchecked'].includes(s) ? t(`health.${s}`) : esc(s)}</span>`;

  const sourceNames = (codes) => [...new Map((codes || []).map((code) => [sourceLabel(code).replace(/<[^>]+>/g, ''), sourceLabel(code)])).values()].join(', ');

  const urgency = (job) => ['degraded', 'failed'].indexOf(job.last_status);

  function jobReason(job) {
    if (job.last_error && !job.reasons?.length) return t('reason.failed');
    return (job.reasons || []).map(({ code, count, items = [] }) => t(`reason.${code}`, { n: count, items: code === 'sources_down' ? sourceNames(items) : items.map(storedLabel).join(', ') })).join('<br>') || t('common.dash');
  }

  async function renderStatus() {
    const h = await refreshHealth();
    if (!h) throw new Error('API unavailable');
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('nav.g.command'), t('nav.status'), `<a href="/operations" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.operations')}</a><a href="/donnees" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.data')}</a>`)}
        ${strip([
          { k: t('status.global'), v: healthLabel(h), n: ['low', 'full'].includes(h.drive?.state) ? t('status.driveNeeds', { free: fmt(h.drive.free_mb, 0), needed: fmt(h.drive.needed_mb, 0) }) : `${t('status.version')} ${esc(h.version)} · ${t('status.db')} ${esc(h.db)} · ${externalLink(`https://github.com/baclava684/AEGIS-project/blob/stable/docs/WHATS-NEW${locale.startsWith('fr') ? '.fr' : ''}.md`, t('status.whatsNew'), { hosts: ['github.com'] })}`, text: true },
          { k: t('status.vault'), v: jobChip(h.vault.integrity), n: `${t('status.pendingFile')} ${h.vault.pending_writes} · ${t('status.mode')} ${esc(h.vault.mode)}`, text: true },
          { k: t('status.externalSources'), v: jobChip(h.sources.overall), n: `${t('status.sourcesDownShort')}${t('common.colon')}${sourceNames(h.sources.sourcesDown) || t('status.noneDown')}`, text: true },
          { k: t('status.jobsIssues'), v: (h.jobs_with_issues || []).length, n: (h.jobs_with_issues || []).map(jobLabel).join(', ') },
        ])}
        <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
          <table class="c-table">
            <thead><tr><th>${t('status.job')}</th><th>${t('status.window')}</th><th>${t('status.lastStatus')}</th><th class="is-num">${t('status.rows')}</th><th>${t('status.lastEnd')}</th><th>${t('status.error')}</th></tr></thead>
            <tbody>
              ${Object.entries(h.jobs).sort(([, a], [, b]) => urgency(b) - urgency(a)).map(([name, j]) => `<tr>
                <td>${jobLabel(name)} <span class="t-micro t-mono">${esc(name)}</span></td>
                <td>${storedLabel(j.window)}</td>
                <td>${jobChip(j.last_status)}</td>
                <td class="is-num">${j.last_ended_at ? fmt(j.last_rows, 0) : t('common.dash')}</td>
                <td class="t-num" style="white-space:nowrap;">${j.last_ended_at ? dateTimeFr(j.last_ended_at) : t('common.dash')}</td>
                <td style="font-size:12px;color:var(--text-low);">${jobReason(j)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ===== src/web/client/60-journal-method-access.js =====
  const accessProfile = (value) => { const name = { particulier: 'private', professionnel: 'professional', institutionnel: 'institutional', presse: 'press' }[value]; return name ? t(`access.profile.${name}`) : esc(value); };
  const JOURNAL_PAGE = 20;
  async function renderJournal(offset = 0) {
    const data = await api(`/api/v1/journal?limit=${JOURNAL_PAGE}&offset=${offset}`);
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('journal.kicker'), t('journal.title'), `<a href="/methode" data-link class="c-btn c-btn--ghost c-btn--sm">${t('journal.methodLink')}</a>`)}
        ${data.posts.length ? `<div class="c-grid-2">
          ${data.posts.map((p) => `
            <article class="c-card">
              <div class="c-card__label"><span>${esc(dateFr(p.published_at) || p.published_at)}</span><span>${esc(p.source || '')}</span></div>
              <h2><a href="/journal/${encodeURIComponent(p.slug)}" data-link style="color:var(--text-hi);text-decoration:none;">${esc(p.title)}</a></h2>
              <p>${esc(p.excerpt)}</p>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">${(p.tags || []).map((t) => `<span class="c-chip c-chip--fait">${esc(t)}</span>`).join('')}</div>
            </article>`).join('')}
        </div>` : `<section class="c-panel">${emptyState(t('journal.noPosts'), t('journal.noPostsHint'))}</section>`}
        ${data.posts.length ? `<p class="t-micro">${data.pagination.total > data.posts.length ? t('journal.shown', { from: offset + 1, to: offset + data.posts.length, total: data.pagination.total }) : t('journal.articles', { total: data.pagination.total })}</p>` : ''}
        ${data.pagination.total > JOURNAL_PAGE ? `<div style="display:flex;gap:12px;"><button type="button" class="c-btn" id="journal-prev" ${offset === 0 ? 'disabled' : ''}>${t('common.previous')}</button><button type="button" class="c-btn" id="journal-next" ${data.pagination.has_more ? '' : 'disabled'}>${t('common.next')}</button></div>` : ''}
      </div>`;
    const turn = (to) => renderJournal(Math.max(0, to)).then(() => { window.scrollTo(0, 0); }).catch((err) => notify(err.message, 'error'));
    document.getElementById('journal-prev')?.addEventListener('click', () => turn(offset - JOURNAL_PAGE)); document.getElementById('journal-next')?.addEventListener('click', () => turn(offset + JOURNAL_PAGE));
  }

  async function renderJournalPost(slug) {
    const { post } = await api(`/api/v1/journal/${encodeURIComponent(slug)}`);
    root.innerHTML = `
      <article style="display:grid;gap:18px;max-width:78ch;">
        <div>
          <a href="/journal" data-link class="c-btn c-btn--ghost c-btn--sm">${t('journal.back')}</a>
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

  function renderMethode() {
    root.innerHTML = `
      <div style="display:grid;gap:22px;max-width:92ch;">
        <h1>${t('method.title')}</h1>
        <p>${t('method.intro')}</p>

        <section class="c-card">
          <div class="c-card__label">${t('method.pipelineTitle')}</div>
          <ol style="margin:0;padding-left:20px;display:grid;gap:6px;color:var(--text-mid);">
            <li><strong>INGEST</strong> — ${t('method.stage.ingest')}</li>
            <li><strong>CONTEXT</strong> — ${t('method.stage.context')}</li>
            <li><strong>ANALYZE</strong> — ${t('method.stage.analyze')}</li>
            <li><strong>FORECAST</strong> — ${t('method.stage.forecast')}</li>
            <li><strong>PERSIST</strong> — ${t('method.stage.persist')}</li>
          </ol>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.layersTitle')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('method.layer')}</th><th class="is-num">${t('method.weight')}</th><th class="is-num">${t('method.halfLife')}</th><th>${t('method.role')}</th></tr></thead>
              <tbody>
                <tr><td>${t('method.layer.fundamentals')}</td><td class="is-num">25 %</td><td class="is-num">90</td><td>${t('method.role.fundamentals')}</td></tr>
                <tr><td>${t('method.layer.dividends')}</td><td class="is-num">12 %</td><td class="is-num">180</td><td>${t('method.role.dividends')}</td></tr>
                <tr><td>${t('method.layer.macro')}</td><td class="is-num">15 %</td><td class="is-num">60</td><td>${t('method.role.macro')}</td></tr>
                <tr><td>${t('method.layer.news')}</td><td class="is-num">15 %</td><td class="is-num">21</td><td>${t('method.role.news')}</td></tr>
                <tr><td>${t('method.layer.policy')}</td><td class="is-num">10 %</td><td class="is-num">120</td><td>${t('method.role.policy')}</td></tr>
                <tr><td>${t('method.layer.sector')}</td><td class="is-num">13 %</td><td class="is-num">90</td><td>${t('method.role.sector')}</td></tr>
                <tr><td>${t('method.layer.discord')}</td><td class="is-num">10 %</td><td class="is-num">14</td><td>${t('method.role.discord')}</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-grid-2">
          <div class="c-card">
            <div class="c-card__label">${t('method.calibration')}</div>
            <p>${t('method.calibrationBody')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('method.modelTitle')}</div>
            <p>${t('method.modelBody')}</p>
          </div>
          <div class="c-card">
            <div class="c-card__label">${t('method.discordTitle')}</div>
            <p>${t('method.discordBody')}</p>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.riskTitle')}</div>
          <p>${t('method.riskBody')}</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.memoryTitle')}</div>
          <p>${t('method.memoryBody')}</p>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('method.missingTitle')}</div>
          <p>${t('method.missingBody')}</p>
        </section>
      </div>`;
  }

  async function renderAcces() {
    root.innerHTML = `
      <div style="display:grid;gap:20px;max-width:72ch;">
        <h1>${t('access.title')}</h1>
        <p>${t('access.intro')}</p>
        <form class="c-card" id="access-form" novalidate>
          <div class="c-card__label">${t('access.formTitle')}</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-prenom">${t('access.firstName')}</label><input id="ac-prenom" name="prenom" autocomplete="given-name" required></div>
            <div class="c-field"><label for="ac-nom">${t('access.lastName')}</label><input id="ac-nom" name="nom" autocomplete="family-name" required></div>
          </div>
          <div class="c-grid-2">
            <div class="c-field"><label for="ac-email">${t('access.email')}</label><input id="ac-email" name="email" type="email" autocomplete="email" required></div>
            <div class="c-field"><label for="ac-tel">${t('access.phone')}</label><input id="ac-tel" name="telephone" type="tel" autocomplete="tel"></div>
          </div>
          ${choiceGroup({ name: 'profil', id: 'ac-profil', label: t('access.profile'), selected: null, required: true, options: [{ value: 'particulier', label: t('access.profile.private') }, { value: 'professionnel', label: t('access.profile.professional') }, { value: 'institutionnel', label: t('access.profile.institutional') }, { value: 'presse', label: t('access.profile.press') }] })}
          <div class="c-field"><label for="ac-objectif">${t('access.objective')}</label><textarea id="ac-objectif" name="objectif" rows="3" maxlength="240" required placeholder="${t('access.objectivePlaceholder')}"></textarea></div>
          <div class="c-field c-honeypot" aria-hidden="true"><label for="ac-company">${t('access.companyHoneypot')}</label><input id="ac-company" name="_company" tabindex="-1" autocomplete="off"></div>
          <label style="display:flex;gap:10px;align-items:flex-start;font-size:13px;"><input id="ac-rgpd" type="checkbox" required> <span>${t('access.rgpd')}</span></label>
          <div style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="submit" class="c-btn c-btn--primary" id="ac-submit">${t('access.submit')}</button>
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
        profil: choiceValue(form, 'profil'),
        objectif: document.getElementById('ac-objectif').value.trim(),
        rgpd: document.getElementById('ac-rgpd').checked,
        _company: document.getElementById('ac-company').value,
      };
      submit.disabled = true;
      try {
        const res = await api('/api/v1/access-requests', { method: 'POST', body: JSON.stringify(payload) });
        result.innerHTML = `<div class="c-card" style="border-color:var(--accent-line);"><div class="c-card__label">${t('access.saved')}</div><p>${t('access.reference')} <strong class="t-mono t-accent">${esc(res.reference)}</strong> · ${t('access.status')} ${t(`access.state.${res.status}`)}. ${t('access.keepReference')}</p></div>`;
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
        <h1>${t('styleguide.title')}</h1>
        <p>${t('styleguide.intro')}</p>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.colors')}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;">
            ${swatch(t('styleguide.swatch.background'), 'var(--bg-base)')}
            ${swatch(t('styleguide.swatch.elev1'), 'var(--bg-elev-1)')}
            ${swatch(t('styleguide.swatch.elev2'), 'var(--bg-elev-2)')}
            ${swatch(t('styleguide.swatch.text'), 'var(--text-hi)')}
            ${swatch(t('styleguide.swatch.textMid'), 'var(--text-mid)')}
            ${swatch(t('styleguide.swatch.accent'), 'var(--accent)')}
            ${swatch(t('styleguide.swatch.up'), 'var(--up)')}
            ${swatch(t('styleguide.swatch.down'), 'var(--down)')}
            ${swatch(t('styleguide.swatch.warn'), 'var(--warn)')}
            ${swatch(t('styleguide.swatch.info'), 'var(--info)')}
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.brand')}</div>
          <div class="c-list__row" style="justify-content:flex-start;gap:24px;align-items:center;">${['dark', 'light'].map((v) => `<img src="/brand/aegis-primary-${v}.svg" alt="" height="44" style="padding:14px 18px;background:${v === 'dark' ? '#0A0F14' : '#FFFFFF'};border:1px solid var(--line-base);">`).join('')}<img src="/brand/aegis-app-icon.svg" alt="" width="64" height="64"></div>
        </section>
        <section class="c-card">
          <div class="c-card__label">${t('styleguide.dataKinds')}</div>
          <div class="c-list__row" style="justify-content:flex-start;gap:18px;">${['real', 'historical', 'simulated', 'estimated', 'demo', 'missing'].map(kindTag).join('')}</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;">${[1, 2, 3, 4].map((n) => swatch(t('styleguide.series', { n }), `var(--cat-${n})`)).join('')}</div>
        </section>
        <section class="c-card">
          <div class="c-card__label">${t('styleguide.typography')}</div>
          <h1>${t('styleguide.h1')}</h1>
          <h2>${t('styleguide.h2')}</h2>
          <h3>${t('styleguide.h3')}</h3>
          <p>${t('styleguide.body')}</p>
          <span class="t-micro">${t('styleguide.micro')}</span>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.buttons')}</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="c-btn c-btn--primary">${t('styleguide.primaryAction')}</button>
            <button type="button" class="c-btn c-btn--ghost">${t('styleguide.secondaryAction')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm">${t('styleguide.smallButton')}</button>
            <button type="button" class="c-btn c-btn--primary" disabled>${t('styleguide.disabled')}</button>
            <a href="/styleguide" data-link class="c-btn c-btn--ghost c-btn--sm">${t('styleguide.internalLink')}</a>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.labels')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span class="c-chip c-chip--fait">${t('common.fact')}</span>
            <span class="c-chip c-chip--estimation">${t('common.estimate')}</span>
            <span class="c-chip c-chip--hypothese">${t('common.hypothesis')}</span>
            <span class="c-chip c-chip--up">${t('common.rise')}</span>
            <span class="c-chip c-chip--down">${t('common.fall')}</span>
            <span class="c-chip c-chip--warn">${t('common.review')}</span>
            ${t('common.missing')}
          </div>
          <div style="display:flex;gap:16px;flex-wrap:wrap;">
            <span class="c-status c-status--ok"><span class="c-status__dot"></span>${t('common.operational')}</span>
            <span class="c-status c-status--degraded"><span class="c-status__dot"></span>${t('common.degraded')}</span>
            <span class="c-status c-status--down"><span class="c-status__dot"></span>${t('common.unavailable')}</span>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.formFields')}</div>
          <div class="c-grid-2">
            <div class="c-field"><label for="sg-input">${t('styleguide.textField')}</label><input id="sg-input" placeholder="${t('styleguide.textPlaceholder')}"></div>
            ${choiceGroup({ name: 'sg-choice', id: 'sg-select', label: t('styleguide.listField'), options: [{ value: 'a', label: 'Option A' }, { value: 'b', label: 'Option B' }] })}
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.table')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('styleguide.column')}</th><th class="is-num">${t('styleguide.numeric')}</th><th>${t('common.status')}</th></tr></thead>
              <tbody>
                <tr><td>${t('styleguide.exampleRow')}</td><td class="is-num">172,90 €</td><td><span class="c-chip c-chip--up">OK</span></td></tr>
                <tr><td>${t('styleguide.otherRow')}</td><td class="is-num">${t('common.missing')}</td><td><span class="c-chip c-chip--warn">${t('common.review')}</span></td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="c-card">
          <div class="c-card__label">${t('styleguide.a11y')}</div>
          <ul style="margin:0;padding-left:20px;color:var(--text-mid);display:grid;gap:6px;">
            <li>${t('styleguide.a11y.skip')}</li>
            <li>${t('styleguide.a11y.keyboard')}</li>
            <li>${t('styleguide.a11y.status')}</li>
            <li>${t('styleguide.a11y.theme')}</li>
          </ul>
        </section>
      </div>`;
  }

  // ===== src/web/client/70-admin.js =====
  function mountSessions(target) {
    if (!target) return;
    const load = async () => {
      let data;
      try { data = await api('/api/v1/auth/sessions'); } catch (err) { target.innerHTML = `<p>${esc(err.message)}</p>`; return; }
      const active = data.sessions.filter((x) => x.status === 'active');
      const statusChip = (x) => (x.current ? `<span class="c-chip c-chip--up">${t('sessions.current')}</span>`
        : `<span class="c-chip ${x.status === 'active' ? 'c-chip--fait' : 'c-chip--missing'}">${t(`sessions.status.${x.status}`)}</span>${x.revoked_reason ? `<br><span class="t-micro">${t(`sessions.reason.${x.revoked_reason}`)}</span>` : ''}`);
      target.innerHTML = `<h2 id="sessions-title" style="margin:0 0 6px;font-size:16px;">${t('sessions.title')}</h2>
        <p style="font-size:13px;margin:0 0 8px;">${t('sessions.intro')}</p>
        <div class="c-table-wrap" tabindex="0" role="region" aria-labelledby="sessions-title"><table class="c-table">
          <thead><tr><th>${t('sessions.device')}</th><th>${t('sessions.opened')}</th><th>${t('sessions.lastSeen')}</th><th>${t('sessions.expires')}</th><th>${t('sessions.state')}</th><th><span class="u-sr-only">${t('sessions.actions')}</span></th></tr></thead>
          <tbody>${data.sessions.map((x) => `<tr>
            <td style="font-size:12.5px;overflow-wrap:anywhere;">${x.user_agent ? esc(x.user_agent) : t('common.missing')}</td>
            <td>${esc(dateTimeFr(x.created_at) || x.created_at)}</td>
            <td>${x.last_seen_at ? esc(dateTimeFr(x.last_seen_at) || x.last_seen_at) : t('common.missing')}</td>
            <td>${esc(dateTimeFr(x.expires_at) || x.expires_at)}</td>
            <td>${statusChip(x)}</td>
            <td>${x.status === 'active' && !x.current ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-session-revoke="${esc(x.id)}">${t('sessions.revoke')}</button>` : ''}</td>
          </tr>`).join('') || `<tr><td colspan="6">${t('sessions.none')}</td></tr>`}</tbody></table></div>
        ${active.length > 1 ? `<p style="margin:10px 0 0;"><button type="button" class="c-btn c-btn--sm" id="sessions-revoke-others">${t('sessions.revokeOthers', { n: active.length - (data.current_session_id ? 1 : 0) })}</button></p>` : ''}`;
      target.querySelectorAll('[data-session-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await api(`/api/v1/auth/sessions/${encodeURIComponent(btn.dataset.sessionRevoke)}/revoke`, { method: 'POST', body: '{}' }); notify(t('sessions.revoked'), 'ok'); await load(); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      document.getElementById('sessions-revoke-others')?.addEventListener('click', async (e) => {
        if (!window.confirm(t('sessions.confirmOthers'))) return;
        e.currentTarget.disabled = true;
        try { const out = await api('/api/v1/auth/sessions/revoke-others', { method: 'POST', body: '{}' }); notify(t('sessions.revokedN', { n: out.revoked }), 'ok'); await load(); }
        catch (err) { notify(err.message, 'error'); }
      });
    };
    load().catch((err) => notify(err.message, 'error'));
  }

  function mountProviders(target) {
    const stateChip = (state) => {
      const kind = state === 'verified' ? 'c-chip--up'
        : ['test_failed', 'credential_unreadable', 'missing_credential'].includes(state) ? 'c-chip--warn'
          : state === 'disabled' ? 'c-chip--down' : 'c-chip--missing';
      return `<span class="c-chip ${kind}">${t(`providers.state.${state}`)}</span>`;
    };
    const render = (data) => {
      const storage = data.storage || {};
      const banner = storage.secrets_key === 'ok'
        ? `<p class="t-micro">${t('providers.storageOk', { v: esc(storage.key_version) })}</p>`
        : `<p class="t-micro" role="note"><span class="c-chip c-chip--warn">${storage.secrets_key === 'invalid' ? t('providers.storageInvalid') : t('providers.storageMissing')}</span></p>`;
      const usage = data.usage || {};
      const usageLine = (id) => {
        const used = quotaText(usage[id]);
        return used ? `<dt class="t-micro">${t('providers.usageLabel')}</dt><dd style="margin:0;">${used}</dd>` : '';
      };
      const keyed = data.providers.filter((p) => p.credential_storable);
      target.innerHTML = `
        <h2 id="providers-title">${t('providers.title')}</h2>
        <p>${t('providers.intro')}</p>
        ${banner}
        <ul class="c-provider-grid" aria-label="${t('providers.title')}" style="list-style:none;margin:0;padding:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));">
          ${data.providers.map((p) => {
            const cred = p.credential || {};
            const last = cred.last_test;
            const links = [externalLink(p.docs_url, t('providers.docs')), externalLink(p.signup_url, t('providers.signup'))].filter(Boolean).join(' · ');
            return `<li class="c-card" data-provider-card="${esc(p.id)}" style="display:grid;gap:10px;align-content:start;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap;">
                <h3 style="margin:0;font-size:15px;">${esc(p.name)}</h3>
                ${stateChip(p.connection_state)}
              </div>
              <dl style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;font-size:13px;">
                <dt class="t-micro">${t('providers.colAccess')}</dt><dd style="margin:0;">${t(`providers.auth.${p.auth_type}`)} · ${storedLabel(p.pricing)}</dd>
                <dt class="t-micro">${t('providers.colIntegration')}</dt><dd style="margin:0;">${p.integration_status === 'integrated' ? t('providers.integrated') : t('providers.registryOnly')}</dd>
                <dt class="t-micro">${t('providers.colCredential')}</dt><dd style="margin:0;">${t(`providers.origin.${cred.origin || 'none'}`)}${cred.fingerprint ? ` · <code class="t-mono">${esc(cred.fingerprint)}</code>` : ''}</dd>
                <dt class="t-micro">${t('providers.colTest')}</dt><dd style="margin:0;">${last ? `${esc(dateTimeFr(last.at) || last.at)} — ${esc(storedSentence(last.message || last.status))}` : t('providers.never')}</dd>
                ${usageLine(p.id)}
              </dl>
              ${links ? `<p class="t-micro" style="margin:0;">${links}</p>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-toggle="${esc(p.id)}" data-enabled="${p.enabled ? '1' : '0'}" aria-label="${p.enabled ? t('providers.disable') : t('providers.enable')} — ${esc(p.name)}">${p.enabled ? t('providers.disable') : t('providers.enable')}</button>
                ${p.test_supported ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-test="${esc(p.id)}" aria-label="${t('providers.test')} — ${esc(p.name)}" ${p.enabled ? '' : 'disabled'}>${t('providers.test')}</button>` : ''}
                ${cred.origin === 'stored' ? `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-provider-revoke="${esc(p.id)}" aria-label="${t('providers.revoke')} — ${esc(p.name)}">${t('providers.revoke')}</button>` : ''}
              </div>
            </li>`;
          }).join('')}
        </ul>
        <form id="provider-key-form" style="display:grid;gap:10px;max-width:520px;margin-top:12px;" novalidate>
          <h3 style="margin:0;font-size:15px;">${t('providers.formTitle')}</h3>
          ${choiceGroup({ name: 'provider', id: 'provider-key-id', label: t('providers.formProvider'), disabled: storage.secrets_key !== 'ok', options: keyed.map((p) => ({ value: p.id, label: esc(p.name) })) })}
          <div class="c-field"><label for="provider-key-secret">${t('providers.formSecret')}</label>
            <input id="provider-key-secret" name="secret" type="password" autocomplete="off" spellcheck="false" minlength="8" maxlength="512" required ${storage.secrets_key === 'ok' ? '' : 'disabled'}></div>
          <p class="t-micro" style="margin:0;">${t('providers.formNote')}</p>
          <div><button type="submit" class="c-btn c-btn--primary c-btn--sm" ${storage.secrets_key === 'ok' ? '' : 'disabled'}>${t('providers.formSubmit')}</button></div>
        </form>
        <p id="providers-status" role="status" aria-live="polite"></p>
        <div style="border-top:1px solid var(--line-base);padding-top:12px;margin-top:8px;display:grid;gap:8px;">
          <h3 style="margin:0;font-size:15px;">${t('providers.backfillTitle')}</h3>
          <p class="t-micro" style="margin:0;">${t('providers.backfillHint')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-backfill-dry">${t('providers.backfillDryRun')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="btn-backfill-inc">${t('providers.backfillIncremental')}</button>
            <button type="button" class="c-btn c-btn--primary c-btn--sm" id="btn-backfill-run">${t('providers.backfillRun')}</button>
          </div>
          <p id="backfill-status" class="t-micro" role="status" aria-live="polite" style="margin:0;"></p>
        </div>`;
      const runBackfillBtn = (dryRun, incremental = false) => async () => {
        const bfSt = target.querySelector('#backfill-status');
        if (bfSt) bfSt.textContent = '…';
        try {
          const out = await api('/api/v1/admin/backfill', { method: 'POST', body: JSON.stringify({ dry_run: dryRun, incremental }) });
          const msg = t('providers.backfillStatus', { status: t(`providers.backfillState.${out.status}`), written: fmt(out.totals?.written ?? 0, 0), errors: fmt(out.totals?.errors ?? 0, 0) });
          if (!dryRun) await load(); // before the result is written: the section is drawn again
          const line = target.querySelector('#backfill-status'); if (line) line.textContent = out.message ? `${msg} ${storedSentence(out.message)}` : msg;
          notify(msg, out.status === 'error' ? 'error' : out.status === 'live_disabled' ? 'info' : 'ok');
        } catch (err) {
          if (bfSt) bfSt.textContent = err.message;
          notify(err.message, 'error');
        }
      };
      target.querySelector('#btn-backfill-dry')?.addEventListener('click', runBackfillBtn(true));
      target.querySelector('#btn-backfill-inc')?.addEventListener('click', runBackfillBtn(false, true));
      target.querySelector('#btn-backfill-run')?.addEventListener('click', runBackfillBtn(false, false));
      const nameOf = (id) => data.providers.find((p) => p.id === id)?.name || id;
      const status = target.querySelector('#providers-status');
      target.querySelectorAll('[data-provider-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerToggle;
        const enable = btn.dataset.enabled !== '1';
        if (!enable && !window.confirm(t('providers.confirmDisable', { name: nameOf(id) }))) return;
        btn.disabled = true;
        try { await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/enabled`, { method: 'POST', body: JSON.stringify({ enabled: enable }) }); await load(); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelectorAll('[data-provider-test]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerTest;
        btn.disabled = true;
        try {
          const out = await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
          await load();
          const msg = t('providers.testResult', { name: nameOf(id), message: storedSentence(out.result.message) });
          const st = target.querySelector('#providers-status');
          if (st) st.textContent = msg;
          notify(msg, out.result.status === 'ok' ? 'ok' : 'error');
        } catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelectorAll('[data-provider-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.providerRevoke;
        if (!window.confirm(t('providers.confirmRevoke', { name: nameOf(id) }))) return;
        btn.disabled = true;
        try { await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/credential/revoke`, { method: 'POST', body: '{}' }); await load(); notify(t('providers.revoked', { name: nameOf(id) }), 'ok'); }
        catch (err) { notify(err.message, 'error'); btn.disabled = false; }
      }));
      target.querySelector('#provider-key-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = target.querySelector('#provider-key-secret');
        const id = choiceValue(target.querySelector('#provider-key-form'), 'provider');
        const body = JSON.stringify({ secret: input.value });
        input.value = '';
        try {
          const out = await api(`/api/v1/admin/providers/${encodeURIComponent(id)}/credential`, { method: 'POST', body });
          await load();
          notify(t('providers.saved', { name: nameOf(id), fp: out.provider.credential.fingerprint }), 'ok');
        } catch (err) { notify(err.message, 'error'); status.textContent = err.message; }
      });
    };
    const load = async () => {
      target.setAttribute('aria-busy', 'true');
      try {
        const data = await api('/api/v1/admin/providers');
        const form = target.querySelector('#provider-key-form'); const typed = form && { provider: choiceValue(form, 'provider'), secret: target.querySelector('#provider-key-secret').value }; // as it is now: it may have been saved, or typed, during the reading
        render(data);
        const chosen = typed?.provider && target.querySelector(`#provider-key-form input[name="provider"][value="${CSS.escape(typed.provider)}"]`);
        if (chosen) { chosen.checked = true; target.querySelector('#provider-key-secret').value = typed.secret; }
      }
      catch (err) { target.innerHTML = `<h2 id="providers-title">${t('providers.title')}</h2><p role="alert">${esc(err.message)}</p>`; }
      finally { target.removeAttribute('aria-busy'); }
    };
    target.innerHTML = `<h2 id="providers-title">${t('providers.title')}</h2><p role="status">${t('providers.loading')}</p>`;
    return load();
  }

  function mountSecDiagnostics(target) {
    const labels = {
      discovered: t('secDiag.status.discovered'),
      fetch_failed: t('secDiag.status.fetch_failed'),
      parse_failed: t('secDiag.status.parse_failed'),
      no_usable_rows: t('secDiag.status.no_usable_rows'),
      parsed: t('secDiag.status.parsed'),
    };
    target.innerHTML = `<h2 id="sec-diagnostics-title">${t('secDiag.title')}</h2>
      <p>${t('secDiag.intro')}</p>
      <form id="sec-diagnostics-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
        <label class="c-field">${t('secDiag.ticker')} <input name="ticker" maxlength="24" pattern="[A-Za-z0-9.^_-]{1,24}" placeholder="AAPL"></label>
        ${choiceGroup({ name: 'status', id: 'sec-diagnostics-state', label: t('secDiag.state'), selected: '', options: [{ value: '', label: t('secDiag.allStates') }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))] })}
        <label class="c-field">${t('secDiag.accession')} <input name="accession_number" pattern="[0-9]{10}-[0-9]{2}-[0-9]{6}" placeholder="0000000000-00-000000"></label>
        <label class="c-field">${t('secDiag.from')} <input type="date" name="from_date"></label>
        <label class="c-field">${t('secDiag.to')} <input type="date" name="to_date"></label>
        <button class="c-btn" type="submit">${t('secDiag.filter')}</button>
        <button class="c-btn c-btn--ghost" type="button" id="sec-diagnostics-reset">${t('secDiag.reset')}</button>
      </form>
      <p>${t('secDiag.windowNote')}</p>
      <p id="sec-diagnostics-status" tabindex="-1" role="status" aria-live="polite"></p>
      <p id="sec-diagnostics-error" role="alert"></p>
      <div id="sec-diagnostics-results" style="min-width:0;"></div>`;
    const form = target.querySelector('form');
    const status = target.querySelector('#sec-diagnostics-status');
    const error = target.querySelector('#sec-diagnostics-error');
    const results = target.querySelector('#sec-diagnostics-results');
    let windows = [null], offset = 0, generation = 0;
    const load = async (focusStatus = false) => {
      const current = ++generation;
      const params = new URLSearchParams({ limit:'25', offset:String(offset) });
      for (const [key,value] of new FormData(form)) if (String(value).trim()) params.set(key,key==='ticker'?String(value).trim().toUpperCase():String(value).trim());
      if (windows.at(-1)!==null) params.set('before_id',String(windows.at(-1)));
      target.setAttribute('aria-busy','true');
      target.querySelectorAll('button,input').forEach((el)=>{el.disabled=true;});
      status.textContent=t('secDiag.loading'); error.textContent=''; results.innerHTML='';
      try {
        const report=await api(`/api/v1/admin/insider/observations?${params}`);
        if (current!==generation || !target.isConnected) return;
        const pg=report.pagination, cv=report.coverage;
        status.textContent=t('secDiag.windowStatus', { window: windows.length, scanned: cv.scanned, matched: pg.total_in_window, filings: report.summary.distinct_filings, page: Math.floor(offset/25)+1 });
        results.innerHTML=`<p>${cv.history_truncated?t('secDiag.truncated'):t('secDiag.end')}</p>
          <ul>${Object.entries(report.summary.counts_by_status).map(([key,count])=>`<li>${esc(labels[key]||key)}${t('common.colon')}${esc(count)}</li>`).join('')}</ul>
          <p>${t('secDiag.note')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('secDiag.tableAria')}"><table class="c-table">
            <caption>${t('secDiag.caption')}</caption>
            <thead><tr><th scope="col">${t('secDiag.colFiling')}</th><th scope="col">${t('secDiag.colState')}</th><th scope="col">${t('secDiag.colFilingDate')}</th><th scope="col">${t('secDiag.colAccepted')}</th><th scope="col">${t('secDiag.colObserved')}</th><th scope="col">${t('secDiag.colRetrieved')}</th><th scope="col">${t('secDiag.colRows')}</th></tr></thead>
            <tbody>${report.data.map((row)=>`<tr><td>${esc(row.accession_number)}<br>${esc(row.ticker)} · ${esc(row.form_type)}<br>CIK ${esc(row.cik)}</td><td>${esc(labels[row.status]||row.status)}<br>${esc(row.error_code||'')}</td><td>${dateFr(row.filing_date)||t('common.missing')}</td><td>${dateTimeFr(row.accepted_at)||t('common.missing')}</td><td>${esc(row.observed_at)}</td><td>${dateTimeFr(row.retrieved_at)||t('common.missing')}</td><td>${row.row_count===null?t('common.missing'):esc(row.row_count)}</td></tr>`).join('')||`<tr><td colspan="7">${t('secDiag.empty')}</td></tr>`}</tbody></table></div>
          <p>${t('secDiag.timeNote')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn" data-sec-nav="previous" ${offset===0?'disabled':''}>${t('secDiag.prev')}</button>
            <button type="button" class="c-btn" data-sec-nav="next" ${pg.has_more_in_window?'':'disabled'}>${t('secDiag.next')}</button>
            <button type="button" class="c-btn" data-sec-nav="newer" ${windows.length>1?'':'disabled'}>${t('secDiag.newer')}</button>
            <button type="button" class="c-btn" data-sec-nav="older" ${cv.history_truncated?'':'disabled'}>${t('secDiag.older')}</button>
          </div>`;
        results.querySelectorAll('[data-sec-nav]').forEach((button)=>button.addEventListener('click',()=>{
          if(button.dataset.secNav==='previous')offset=Math.max(0,offset-25);
          if(button.dataset.secNav==='next')offset+=25;
          if(button.dataset.secNav==='older'){windows.push(cv.next_before_id);offset=0;}
          if(button.dataset.secNav==='newer'){windows.pop();offset=0;}
          load(true);
        }));
      } catch (err) {
        if (current!==generation || !target.isConnected) return;
        status.textContent=t('secDiag.unavailable');
        error.textContent=err.message;
      } finally {
        if (current===generation && target.isConnected) {
          target.removeAttribute('aria-busy');
          form.querySelectorAll('button,input').forEach((el)=>{el.disabled=false;});
          if (focusStatus) status.focus({ preventScroll:true });
        }
      }
    };
    form.addEventListener('submit',(event)=>{event.preventDefault();windows=[null];offset=0;load(true);});
    target.querySelector('#sec-diagnostics-reset').addEventListener('click',()=>{form.reset();windows=[null];offset=0;load(true);});
    load();
  }

  function mountSecQueue(target) {
    target.innerHTML=`<h2 id="sec-queue-title">${t('secQueue.title')}</h2>
      <p>${t('secQueue.intro')}</p>
      <form id="sec-queue-filters" style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
        <label class="c-field">${t('secQueue.ticker')} <input id="sec-queue-ticker" maxlength="24" pattern="[A-Za-z0-9.^_-]{1,24}"></label>
        ${choiceGroup({ name: 'state', id: 'sec-queue-state', label: t('secQueue.state'), selected: 'needs_review', options: [{ value: 'needs_review', label: t('secQueue.needsReview') }, { value: 'pending', label: t('secQueue.pending') }, { value: '', label: t('secQueue.allStates') }] })}
        <button type="submit" class="c-btn">${t('secQueue.refresh')}</button>
      </form>
      <p>${t('secQueue.windowNote')}</p>
      <p id="sec-queue-status" role="status" tabindex="-1"></p><p id="sec-queue-message" role="status"></p><p id="sec-queue-error" role="alert"></p>
      <div id="sec-queue-results" style="min-width:0;"></div><div id="sec-queue-confirm"></div>`;
    const form=target.querySelector('#sec-queue-filters'),status=target.querySelector('#sec-queue-status');
    const message=target.querySelector('#sec-queue-message'),error=target.querySelector('#sec-queue-error');
    const results=target.querySelector('#sec-queue-results'),confirmation=target.querySelector('#sec-queue-confirm');
    let windows=[null],offset=0,generation=0;
    const load=async(focus=false)=>{
      const current=++generation;
      const params=new URLSearchParams({limit:'25',offset:String(offset)});
      const ticker=target.querySelector('#sec-queue-ticker').value.trim().toUpperCase(),state=choiceValue(form,'state');
      if(ticker)params.set('ticker',ticker);if(state)params.set('state',state);
      if(windows.at(-1)!==null)params.set('before_id',String(windows.at(-1)));
      target.setAttribute('aria-busy','true');form.querySelectorAll('input,button').forEach((el)=>{el.disabled=true;});
      results.innerHTML='';confirmation.innerHTML='';error.textContent='';status.textContent=t('secQueue.loading');
      try {
        const report=await api(`/api/v1/admin/insider/queue?${params}`);
        if(current!==generation||!target.isConnected)return;
        status.textContent=t('secQueue.windowStatus', { window: windows.length, scanned: report.coverage.scanned, matched: report.pagination.total_in_window, page: Math.floor(offset/25)+1 });
        results.innerHTML=`<p>${report.coverage.history_truncated?t('secQueue.truncated'):t('secQueue.end')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('secQueue.tableAria')}"><table class="c-table"><caption>${t('secQueue.caption')}</caption>
          <thead><tr><th scope="col">${t('secQueue.colFiling')}</th><th scope="col">${t('secQueue.colState')}</th><th scope="col">${t('secQueue.colAttempts')}</th><th scope="col">${t('secQueue.colLastAttempt')}</th><th scope="col">${t('secQueue.colAction')}</th></tr></thead>
          <tbody>${report.data.map((row,index)=>`<tr><td>${esc(row.accession_number)}<br>${esc(row.ticker)} · CIK ${esc(row.cik)}</td><td>${row.state==='needs_review'?t('secQueue.needsReview'):t('secQueue.pending')}<br>${row.in_watchlist?t('secQueue.inWatchlist'):t('secQueue.outWatchlist')}</td><td>${esc(row.attempt_count)} / ${esc(row.failure_count)}</td><td>${dateTimeFr(row.last_attempt_at)||t('common.missing')}<br>${esc(row.last_error_code||'')}</td><td>${row.state==='needs_review'&&row.in_watchlist?`<button type="button" class="c-btn" data-sec-review="${index}">${t('secQueue.review', { accession: esc(row.accession_number) })}</button>`:t('secQueue.noAction')}</td></tr>`).join('')||`<tr><td colspan="5">${t('secQueue.empty')}</td></tr>`}</tbody></table></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">${[['previous',t('secQueue.navPrev'),offset>0],['next',t('secQueue.navNext'),report.pagination.has_more_in_window],['newer',t('secQueue.navNewer'),windows.length>1],['older',t('secQueue.navOlder'),report.coverage.history_truncated]].map(([key,label,enabled])=>`<button type="button" class="c-btn" data-sec-queue-nav="${key}" ${enabled?'':'disabled'}>${label}</button>`).join('')}</div>`;
        results.querySelectorAll('[data-sec-queue-nav]').forEach((button)=>button.addEventListener('click',()=>{
          if(button.dataset.secQueueNav==='previous')offset=Math.max(0,offset-25);
          if(button.dataset.secQueueNav==='next')offset+=25;
          if(button.dataset.secQueueNav==='older'){windows.push(report.coverage.next_before_id);offset=0;}
          if(button.dataset.secQueueNav==='newer'){windows.pop();offset=0;}
          load(true);
        }));
        results.querySelectorAll('[data-sec-review]').forEach((button)=>button.addEventListener('click',()=>{
          const row=report.data[Number(button.dataset.secReview)];
          confirmation.innerHTML=`<form id="sec-queue-review-form" class="c-card"><h3>${t('secQueue.reviewTitle', { accession: esc(row.accession_number) })}</h3>
            <p>${t('secQueue.reviewIntro')}</p>
            ${choiceGroup({ name: 'reason', id: 'sec-queue-reason', label: t('secQueue.reason'), selected: null, required: true, options: [{ value: 'source_recovered', label: t('secQueue.reasonSource') }, { value: 'parser_updated', label: t('secQueue.reasonParser') }, { value: 'manual_review_completed', label: t('secQueue.reasonManual') }] })}
            <label style="display:flex;gap:8px;align-items:center;"><input id="sec-queue-consent" type="checkbox" required> ${t('secQueue.consent')}</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="submit" class="c-btn">${t('secQueue.confirm')}</button><button type="button" id="sec-queue-cancel" class="c-btn c-btn--ghost">${t('secQueue.cancel')}</button></div></form>`;
          const reviewForm=confirmation.querySelector('form');
          confirmation.querySelector('#sec-queue-reason input')?.focus();
          confirmation.querySelector('#sec-queue-cancel').addEventListener('click',()=>{confirmation.innerHTML='';button.focus();});
          reviewForm.addEventListener('submit',async(event)=>{
            event.preventDefault();
            const reason=choiceValue(reviewForm,'reason'),confirm=confirmation.querySelector('#sec-queue-consent').checked;
            if(!confirm||!reason)return;
            target.querySelectorAll('input,button').forEach((el)=>{el.disabled=true;});
            message.textContent='';error.textContent='';
            try {
              await api('/api/v1/admin/insider/queue/retry',{method:'POST',body:JSON.stringify({cik:row.cik,accession_number:row.accession_number,expected_last_attempt_id:row.last_attempt_id,expected_failure_count:row.failure_count,reason,confirm:true})});
              if(!target.isConnected)return;
              await load(true);message.textContent=t('secQueue.requeued');
            } catch(err) {
              if(!target.isConnected)return;
              await load(true);error.textContent=t('secQueue.requeueFailed', { message: err.message });
            }
          });
        }));
      } catch(err) {if(current===generation&&target.isConnected){status.textContent=t('secQueue.unavailable');error.textContent=err.message;}}
      finally {if(current===generation&&target.isConnected){target.removeAttribute('aria-busy');form.querySelectorAll('input,button').forEach((el)=>{el.disabled=false;});if(focus)status.focus({preventScroll:true});}}
    };
    form.addEventListener('submit',(event)=>{event.preventDefault();windows=[null];offset=0;message.textContent='';load(true);});
    load();
  }

  async function signOut() {
    try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch (err) { notify(`${t('admin.stillSignedIn')} ${err.message}`, 'error'); return; }
    issuedKeys = [];
    notify(t('admin.loggedOut'), 'ok');
    await refreshSessionBadge();
    await navigate(window.location.pathname, false); // the page on the screen may show what only the session could read
  }

  const auditDetails = (json) => {
    const say = (v) => (v === null ? t('common.dash') : typeof v === 'boolean' ? t(v ? 'cc.yes' : 'cc.no') : Array.isArray(v) ? v.map(say).join(', ') : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k} ${say(x)}`).join(', ') : String(v));
    const details = parseJson(json, null); return details && typeof details === 'object' ? esc(Object.entries(details).map(([k, v]) => `${k}${t('common.colon')}${say(v)}`).join(' · ')) || t('common.dash') : esc(json);
  };

  let issuedKeys = [];
  function showIssuedKeys(me) {
    const host = document.getElementById('adm-issued-key'); if (!host) return;
    issuedKeys = issuedKeys.filter((k) => k.owner === me.principal.id);
    host.innerHTML = issuedKeys.map((k) => `<section class="c-card" style="border-color:var(--accent-line);" aria-label="${esc(k.title)}" tabindex="-1">
        <h2>${esc(k.title)} — ${t('admin.keyShownOnce')}</h2>
        <code class="t-mono" style="word-break:break-all;color:var(--accent);">${esc(k.key)}</code>
        <p style="font-size:12.5px;">${t('admin.keySecureNote')}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="button" class="c-btn c-btn--primary c-btn--sm" data-key-copy>${t('admin.keyCopy')}</button><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-key-done>${t('admin.keyDone')}</button></div>
      </section>`).join('');
    host.querySelectorAll('section').forEach((card, i) => {
      const issued = issuedKeys[i];
      card.querySelector('[data-key-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(issued.key); notify(t('admin.keyCopied'), 'ok'); } catch { getSelection()?.selectAllChildren(card.querySelector('code')); notify(t('admin.keyCopyByHand')); }
      });
      card.querySelector('[data-key-done]').addEventListener('click', () => { issuedKeys = issuedKeys.filter((k) => k !== issued); showIssuedKeys(me); });
    });
  }
  async function presentIssuedKey(owner, title, key) {
    issuedKeys = [{ owner, title, key }, ...issuedKeys];
    await (window.location.pathname === '/admin' ? renderAdmin() : navigate('/admin'));
    const card = document.querySelector('#adm-issued-key section'); card?.scrollIntoView({ block: 'center' }); card?.focus({ preventScroll: true });
  }

  async function renderAdmin() {
    const again = drawAgain(renderAdmin);
    const me = await api('/api/v1/auth/me');
    if (!me.authenticated) {
      root.innerHTML = `
        <section class="c-login">
          <div class="c-login__card c-card" id="login-card">
            <div class="c-login__logo" aria-hidden="true">
              ${BRAND_MARK}
            </div>
            <h1 class="c-login__title">${t('admin.loginTitle')}</h1>
            <p class="t-micro" style="margin:0;">${t('admin.loginHint')}</p>
            <form class="c-login__form" id="admin-login-form" novalidate>
              <div class="c-field">
                <label for="adm-key">${t('admin.apiKey')}</label>
                <input id="adm-key" type="password" autocomplete="current-password" required placeholder="${t('admin.apiKeyPlaceholder')}">
              </div>
              <button type="submit" class="c-btn c-btn--primary" id="login-submit">
                <span class="c-btn__spinner" aria-hidden="true"></span>
                <span id="login-submit-label">${t('admin.login')}</span>
              </button>
            </form>
            <div class="c-login__success" id="login-success" hidden>
              <svg class="c-login__check" viewBox="0 0 64 64" aria-hidden="true">
                <circle cx="32" cy="32" r="24" fill="none" stroke="var(--accent)" stroke-width="3"/>
                <path d="M21 33l8 8 16-16" fill="none" stroke="var(--accent)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <p class="t-micro" style="margin:0;">${t('admin.sessionOpened')} ${t('common.loadingTerminal')}</p>
            </div>
            <p class="t-micro" style="margin:0;">${t('admin.defaultKeyHint')}</p>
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
          notify(t('admin.apiKeyRequired'), 'error');
          return;
        }
        button.classList.add('is-loading');
        card.classList.add('is-connecting');
        if (label) label.textContent = t('admin.connecting');
        try {
          await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ api_key: keyField.value.trim() }) });
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          loginForm.hidden = true;
          const success = document.getElementById('login-success');
          if (success) success.hidden = false;
          notify(t('admin.sessionOpened'), 'ok');
          await refreshSessionBadge();
          setTimeout(() => { again().catch(() => {}); }, 700);
        } catch (err) {
          button.classList.remove('is-loading');
          card.classList.remove('is-connecting');
          if (label) label.textContent = t('admin.login');
          card.classList.remove('is-error');
          void card.offsetWidth;
          card.classList.add('is-error');
          setTimeout(() => card.classList.remove('is-error'), 600);
          notify(err.message, 'error');
        }
      });
      return;
    }

    const myScopes = me.principal.scopes || [];
    if (!myScopes.includes('admin:jobs')) {
      const canResearch = myScopes.includes('research:run');
      root.innerHTML = `
        <div style="display:grid;gap:24px;">
          ${pageHeader(`${t('common.session')}${t('common.colon')}${esc(me.principal.name)} · ${esc(me.principal.id)}`, t('admin.sessionTitle'), `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-logout">${t('admin.logout')}</button>`)}
          <section class="c-card">
            <div class="c-card__label">${t('admin.role')}</div>
            <p><span class="c-chip c-chip--fait">${esc(t(`role.${me.principal.role || 'custom'}`))}</span></p>
            <p style="font-size:13px;">${t('admin.sessionScopes')} ${myScopes.map((sc) => `<code>${esc(sc)}</code>`).join(', ') || t('common.dash')}</p>
            <p>${t('admin.sessionNoAdmin')}</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${canResearch ? `<a href="/recherche" data-link class="c-btn c-btn--primary c-btn--sm">${t('admin.openResearch')}</a>` : ''}
              <a href="/" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.dashboard')}</a>
            </div>
          </section>
          <section id="sessions" class="c-card" aria-labelledby="sessions-title"></section>
        </div>`;
      mountSessions(document.getElementById('sessions'));
      document.getElementById('adm-logout').addEventListener('click', signOut);
      return;
    }

    const [requests, keys, audit, jobs, permissions] = await Promise.all([
      api('/api/v1/admin/access-requests?status=pending'),
      api('/api/v1/admin/api-keys'),
      api('/api/v1/admin/audit?limit=20'),
      api('/api/v1/admin/jobs'),
      api('/api/v1/admin/permissions'),
    ]);
    const roleIds = permissions.roles.map((r) => r.id);
    const roleLabel = (id) => (roleIds.includes(id) ? t(`role.${id}`) : t('role.custom'));
    const canManageAdmins = (me.principal.scopes || []).includes('admin:owner');
    const grantableRoles = roleIds.filter((r) => canManageAdmins || !['admin', 'owner'].includes(r));

    root.innerHTML = `
      <div style="display:grid;gap:24px;">
        ${pageHeader(`${t('common.session')}${t('common.colon')}${esc(me.principal.name)} · ${esc(me.principal.id)}`, t('admin.title'), `<button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-logout">${t('admin.logout')}</button>`)}
        <div id="adm-issued-key"></div>

        <section class="c-card">
          <div class="c-card__label">${t('admin.pendingAccess', { n: requests.pagination.total })}</div>
          ${requests.requests.map((r) => `
            <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;padding:10px;background:var(--bg-void);border:1px solid var(--line-subtle);border-radius:6px;">
              <div style="font-size:13px;">
                <strong>${esc(r.prenom)} ${esc(r.nom)}</strong> · <span class="t-mono">${esc(r.email)}</span>${r.telephone ? ` · <span class="t-mono">${esc(r.telephone)}</span>` : ''} · ${accessProfile(r.profil)}
                <br><span class="t-micro">${esc(r.reference)} · ${esc(dateTimeFr(r.created) || r.created)}</span>
                <br><span style="color:var(--text-mid);">${esc(r.objectif)}</span>
              </div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="c-btn c-btn--primary c-btn--sm" data-approve="${esc(r.reference)}">${t('admin.approve')}</button>
                <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-reject="${esc(r.reference)}" data-name="${esc(`${r.prenom} ${r.nom}`)}">${t('admin.reject')}</button>
              </div>
            </div>`).join('') || `<p style="font-size:13px;">${t('admin.noPending')}</p>`}
        </section>

        <section style="display:grid;gap:20px;grid-template-columns:minmax(0,1fr);">
          <div class="c-card">
            <div class="c-card__label">${t('admin.apiKeys')}</div>
            <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
              <table class="c-table">
                <thead><tr><th>${t('admin.keyName')}</th><th>${t('admin.role')}</th><th>${t('admin.lastUsed')}</th><th>${t('admin.state')}</th><th>${t('admin.keyActions')}</th></tr></thead>
                <tbody>
                  ${keys.api_keys.map((k) => {
                    const privileged = k.scopes.includes('admin:jobs') || k.scopes.includes('admin:owner');
                    const manageable = k.active && k.id !== me.principal.id && (!privileged || canManageAdmins);
                    return `<tr>
                    <td>${esc(k.name)}<br><span class="t-micro">${esc(k.id)}</span></td>
                    <td><span class="c-chip c-chip--fait">${esc(roleLabel(k.role))}</span><br><span style="font-size:11.5px;color:var(--text-low);">${esc(k.scopes.join(', '))}</span></td>
                    <td class="t-mono">${k.last_used_at ? esc(dateTimeFr(k.last_used_at) || k.last_used_at) : `<span class="c-chip c-chip--missing">${t('admin.neverUsed')}</span>`}</td>
                    <td><span class="c-chip ${k.active ? 'c-chip--up' : 'c-chip--down'}">${k.active ? t('admin.active') : t('admin.revoked')}</span></td>
                    <td>${manageable ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                      ${choiceGroup({ name: `adm-role-${k.id}`, id: `adm-role-${k.id}`, compact: true, selected: k.role ?? null, attrs: `style="flex-basis:100%;" data-role-select="${esc(k.id)}" aria-label="${t('admin.changeRoleFor', { name: esc(k.name) })}"`, options: grantableRoles.map((r) => ({ value: r, label: esc(roleLabel(r)) })) })}
                      <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-role-apply="${esc(k.id)}">${t('admin.changeRole')}</button>
                      <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-revoke="${esc(k.id)}">${t('admin.revoke')}</button>
                    </div>` : t('common.dash')}</td>
                  </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
            <form id="adm-key-form" style="display:grid;gap:10px;">
              <div class="c-field"><label for="adm-key-name">${t('admin.newKey')}</label><input id="adm-key-name" placeholder="${t('admin.keyPlaceholder')}" required></div>
              ${choiceGroup({ name: 'role', id: 'adm-key-role', label: t('admin.role'), selected: 'viewer', options: [...grantableRoles.map((r) => ({ value: r, label: esc(roleLabel(r)) })), { value: 'custom', label: t('role.custom') }] })}
              <ul class="t-micro" style="margin:0;padding-left:16px;">${grantableRoles.map((r) => `<li><strong>${esc(roleLabel(r))}</strong> — ${esc(permissions.roles.find((x) => x.id === r).scopes.join(', '))}</li>`).join('')}</ul>
              <fieldset id="adm-custom-scopes" hidden style="border:1px solid var(--line-base);border-radius:6px;padding:10px;font-size:13px;">
                <legend class="t-micro">${t('admin.scopes')}</legend>
                <div style="display:grid;gap:6px;">${permissions.scopes.filter((sc) => canManageAdmins || !['admin:jobs', 'admin:owner'].includes(sc.id)).map((sc) => `<label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" name="adm-scope" value="${esc(sc.id)}" ${sc.id.startsWith('read:d') || sc.id === 'read:vault' ? 'checked' : ''}> <span><code>${esc(sc.id)}</code> — ${storedLabel(sc.description)}</span></label>`).join('')}</div>
              </fieldset>
              <div style="display:flex;justify-content:flex-end;"><button type="submit" class="c-btn c-btn--ghost c-btn--sm">${t('admin.createKey')}</button></div>
            </form>
          </div>

          <div class="c-card">
            <div class="c-card__label">${t('admin.vaultOps')}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-integrity">${t('admin.integrity')}</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-replay">${t('admin.replay')}</button>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="adm-snapshot">${t('admin.snapshot')}</button>
            </div>
            <div id="adm-vault-result" style="font-size:13px;"></div>
            <div class="c-card__label" style="margin-top:8px;">${t('admin.jobs')}</div>
            <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
              <table class="c-table">
                <thead><tr><th>${t('admin.job')}</th><th>${t('common.status')}</th><th class="is-num">${t('status.rows')}</th><th>${t('status.lastEnd')}</th><th></th></tr></thead>
                <tbody>
                  ${jobs.specs.map((s) => { const last = jobs.status[s.name]; return `<tr>
                    <td>${jobLabel(s.name)} <span class="t-micro t-mono">${esc(s.name)}</span><br><span class="t-micro">${storedLabel(s.window)}</span></td>
                    <td>${jobChip(last?.last_status || 'never_run')}</td>
                    <td class="is-num">${last?.last_ended_at ? fmt(last.last_rows, 0) : t('common.dash')}</td>
                    <td class="t-num" style="white-space:nowrap;">${last?.last_ended_at ? dateTimeFr(last.last_ended_at) : t('common.dash')}</td>
                    <td class="is-num"><button type="button" class="c-btn c-btn--ghost c-btn--sm" data-run-job="${esc(s.name)}">${t('admin.run')}</button></td>
                  </tr>`; }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="c-card" aria-labelledby="adm-permissions-title">
          <h2 id="adm-permissions-title">${t('admin.permissionsTitle')}</h2>
          <p>${t('admin.permissionsIntro')}</p>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('admin.permissionsTitle')}">
            <table class="c-table">
              <thead><tr><th>${t('admin.capability')}</th><th>${t('admin.requiredScope')}</th>${roleIds.map((r) => `<th class="is-num">${esc(roleLabel(r))}</th>`).join('')}</tr></thead>
              <tbody>
                ${permissions.matrix.map((row) => `<tr>
                  <td>${storedLabel(row.capability)}<br><span style="font-size:11.5px;color:var(--text-low);">${esc(row.examples.join(' · '))}</span></td>
                  <td><code class="t-mono">${esc(row.scope)}</code></td>
                  ${roleIds.map((r) => `<td class="is-num">${row.roles.includes(r) ? `<span aria-label="${t('admin.granted')}">✓</span>` : `<span aria-label="${t('admin.notGranted')}" style="color:var(--text-low);">—</span>`}</td>`).join('')}
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section id="providers" class="c-card" aria-labelledby="providers-title"></section>
        <section id="sessions" class="c-card" aria-labelledby="sessions-title"></section>
        <section id="sec-diagnostics" class="c-card" aria-labelledby="sec-diagnostics-title"></section>
        <section id="sec-queue" class="c-card" aria-labelledby="sec-queue-title"></section>

        <section class="c-card">
          <div class="c-card__label">${t('admin.audit')}</div>
          <div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('common.scrollTable')}">
            <table class="c-table">
              <thead><tr><th>${t('admin.timestamp')}</th><th>${t('admin.actor')}</th><th>${t('admin.action')}</th><th>${t('admin.resource')}</th><th>${t('admin.details')}</th></tr></thead>
              <tbody>
                ${audit.entries.map((a) => `<tr>
                  <td class="t-mono">${esc(dateTimeFr(a.ts) || a.ts)}</td>
                  <td class="t-mono">${esc(a.actor)}</td>
                  <td class="t-mono">${esc(a.action)}</td>
                  <td class="t-mono">${esc(a.resource || t('common.dash'))}</td>
                  <td style="font-size:12px;color:var(--text-low);overflow-wrap:anywhere;">${auditDetails(a.details_json)}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>`;

    mountProviders(document.getElementById('providers'));
    mountSessions(document.getElementById('sessions'));
    mountSecDiagnostics(document.getElementById('sec-diagnostics'));
    mountSecQueue(document.getElementById('sec-queue'));

    showIssuedKeys(me);

    document.getElementById('adm-logout').addEventListener('click', signOut);

    root.querySelectorAll('[data-approve]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.approve)}/approve`, { method: 'POST', body: '{}' });
        await presentIssuedKey(me.principal.id, t('admin.keyIssuedFor', { ref: out.reference }), out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-reject]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(t('admin.confirmReject', { name: btn.dataset.name }))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/access-requests/${encodeURIComponent(btn.dataset.reject)}/reject`, { method: 'POST', body: JSON.stringify({ note: t('admin.rejectNote') }) });
        notify(t('admin.requestRejected'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!window.confirm(t('admin.confirmRevoke'))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/api-keys/${encodeURIComponent(btn.dataset.revoke)}/revoke`, { method: 'POST' });
        notify(t('admin.keyRevoked'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    root.querySelectorAll('[data-run-job]').forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const out = await api(`/api/v1/jobs/${encodeURIComponent(btn.dataset.runJob)}/run`, { method: 'POST', body: '{}' });
        const [, status, rows, ended] = btn.closest('tr').cells;
        status.innerHTML = jobChip(out.status);
        rows.textContent = fmt(out.rows ?? 0, 0);
        ended.textContent = dateTimeFr(new Date().toISOString());
        notify(`${jobLabel(out.job)}${t('common.colon')}${status.textContent}`, out.status === 'failed' ? 'error' : 'ok');
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    }));
    const roleSelect = document.getElementById('adm-key-role');
    roleSelect.addEventListener('change', () => { document.getElementById('adm-custom-scopes').hidden = choiceValue(roleSelect, 'role') !== 'custom'; });
    root.querySelectorAll('[data-role-apply]').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.dataset.roleApply;
      const role = choiceValue(root, `adm-role-${id}`);
      if (!role) { notify(t('admin.pickRole'), 'error'); return; }
      if (!window.confirm(t('admin.confirmRole', { role: roleLabel(role) }))) return;
      btn.disabled = true;
      try {
        await api(`/api/v1/admin/api-keys/${encodeURIComponent(id)}/role`, { method: 'POST', body: JSON.stringify({ role }) });
        notify(t('admin.roleChanged'), 'ok');
        await again();
      } catch (err) {
        notify(err.message, 'error');
        btn.disabled = false;
      }
    }));
    document.getElementById('adm-key-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const role = choiceValue(roleSelect, 'role');
      const grant = role === 'custom'
        ? { scopes: [...root.querySelectorAll('input[name="adm-scope"]:checked')].map((i) => i.value) }
        : { role };
      try {
        const out = await api('/api/v1/admin/api-keys', { method: 'POST', body: JSON.stringify({ name: document.getElementById('adm-key-name').value.trim(), ...grant }) });
        await presentIssuedKey(me.principal.id, t('admin.keyCreated', { name: out.api_key.name }), out.api_key.key);
      } catch (err) {
        notify(err.message, 'error');
      }
    });

    const notesWith = (res) => ['missing_frontmatter', 'malformed_human_blocks', 'duplicate_ids', 'hash_mismatches', 'missing_index_entries', 'orphaned_index_entries', 'broken_links', 'ambiguous_links']
      .map((kind) => [kind, res[`${kind}_count`] ?? res[kind]?.length ?? 0]).filter(([, n]) => n > 0).map(([kind, n]) => `${fmt(n, 0)} ${t(`admin.notes.${kind}`)}`);
    const vaultWords = {
      integrity: (res) => { const found = notesWith(res); return `${t('admin.notes.checked', { n: fmt(res.total_files ?? 0, 0) })} ${found.length ? `${found.join(' · ')}.` : t('admin.notes.allGood')}`; },
      replay: (res) => t('admin.notes.replayed', { n: fmt(res.replayed ?? 0, 0), left: fmt(res.remaining ?? 0, 0) }),
      snapshot: (res) => (res.created ? `${t('admin.notes.copied')} <code class="t-mono" style="word-break:break-all;">${esc(res.path)}</code>. ${t('admin.notes.kept', { kept: fmt(res.retention?.kept ?? 1, 0), removed: fmt(res.retention?.removed ?? 0, 0) })}` : t('admin.notes.notCopied')),
    };
    const vaultOp = async (id, url, label) => {
      const out = document.getElementById('adm-vault-result');
      try {
        const res = await api(url, { method: 'POST', body: '{}' });
        out.innerHTML = `<strong>${label}</strong> — ${vaultWords[id](res)}`;
      } catch (err) {
        out.innerHTML = `<span class="t-down">${label} : ${esc(err.message)}</span>`;
      }
    };
    document.getElementById('adm-integrity').addEventListener('click', () => vaultOp('integrity', '/api/v1/admin/vault/integrity', t('admin.integrity')));
    document.getElementById('adm-replay').addEventListener('click', () => vaultOp('replay', '/api/v1/admin/vault/replay-queue', t('admin.replay')));
    document.getElementById('adm-snapshot').addEventListener('click', () => vaultOp('snapshot', '/api/v1/admin/vault/snapshot', t('admin.snapshot')));
  }

  // ===== src/web/client/72-operations.js =====
  const OPS_GROUPS = ['data', 'quality', 'research'];
  const OPS_STATUS_CHIP = { running: 'c-chip--warn', succeeded: 'c-chip--up', failed: 'c-chip--down', interrupted: 'c-chip--missing' };

  const opsLabel = (key, fallback) => {
    const value = t(key);
    return value === key ? esc(fallback) : value;
  };

  const opsSize = (bytes) => (num(bytes) === null ? t('common.missing') : `${fmt(bytes / 1048576, 2)} ${t('ops.unit.mb')}`);

  function opsValue(key, value) {
    if (value === null || value === undefined || value === '') return t('common.missing');
    if (typeof value === 'boolean') return value ? t('ops.opt.yes') : t('ops.opt.no');
    if (key.endsWith('bytes')) return opsSize(value);
    if (key.endsWith('_at')) return dateTimeFr(value);
    if (key === 'status' || key === 'mode') return opsLabel(`ops.value.${value}`, value);
    return esc(String(value));
  }

  function opsParamField(op, param, backups) {
    const label = opsLabel(`ops.param.${param.name}`, param.name);
    const id = `ops-${op.id}-${param.name}`;
    if (param.type === 'choice') {
      return choiceGroup({
        name: param.name, id, label, compact: true, selected: param.default,
        options: param.options.map((o) => ({ value: o.value, label: opsLabel(`ops.opt.${o.value}`, o.value) })),
      });
    }
    if (param.type === 'snapshot') {
      if (!backups.length) return `<p class="t-micro">${t('ops.noBackup')}</p>`;
      return choiceGroup({
        name: param.name, id, label, compact: true,
        options: backups.slice(0, 14).map((b) => ({ value: b.name, label: `${dateTimeFr(b.created_at)} · ${opsSize(b.bytes)}` })),
      });
    }
    const attrs = `id="${id}" name="${esc(param.name)}"`;
    let input;
    if (param.type === 'int') input = `<input ${attrs} type="number" min="${param.min}" max="${param.max}" value="${param.default ?? ''}">`;
    else if (param.type === 'date') input = `<input ${attrs} type="date">`;
    else if (param.type === 'json_file') input = `<input ${attrs} type="file" accept=".json,application/json">`;
    else input = `<input ${attrs} type="text" maxlength="320" placeholder="${t('ops.tickersPlaceholder')}" autocomplete="off">`;
    return `<div class="c-field"><label for="${id}">${label}</label>${input}</div>`;
  }

  function opsStatusChip(run) {
    if (!run) return `<span class="c-chip c-chip--missing">${t('ops.neverRun')}</span>`;
    return `<span class="c-chip ${OPS_STATUS_CHIP[run.status] || ''}">${opsLabel(`ops.status.${run.status}`, run.status)}</span>`;
  }

  function opsRunHtml(run) {
    if (!run) return '';
    const result = run.result || {};
    const when = run.ended_at || run.started_at;
    const parts = [`<p class="t-micro" style="margin:0;">${t('ops.lastRun', { when: dateTimeFr(when) })}</p>`];
    if (run.status === 'running') {
      const p = run.progress;
      const seconds = Math.max(0, Math.round((Date.now() - Date.parse(run.started_at)) / 1000));
      parts.push(`<progress style="width:100%;" ${p?.total ? `max="${p.total}" value="${p.done}"` : ''} aria-label="${t('ops.status.running')}"></progress>`);
      parts.push(`<p class="t-micro" style="margin:0;">${p?.total ? `${p.done} / ${p.total} · ${opsLabel(`ops.step.${p.step}`, p.step)} · ` : ''}${t('ops.elapsed', { seconds })}</p>`);
    }
    if (run.error) parts.push(`<p class="t-down" role="alert" style="margin:0;">${esc(storedSentence(run.error))}</p>`);
    for (const notice of result.notices || []) parts.push(`<p style="margin:0;"><strong>${opsLabel(`ops.notice.${notice}`, notice)}</strong></p>`);
    const metrics = Object.entries(result.metrics || {});
    if (metrics.length) {
      parts.push(`<dl style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:10px;margin:0;">${metrics
        .map(([key, value]) => `<div style="min-width:0;overflow-wrap:anywhere;"><dt class="t-micro">${opsLabel(`ops.metric.${key}`, key)}</dt><dd style="margin:0;">${opsValue(key, value)}</dd></div>`).join('')}</dl>`);
    }
    if (result.messages?.length) parts.push(`<ul style="margin:0;padding-left:18px;">${result.messages.map((m) => `<li>${/^[a-z][a-z0-9_]*$/.test(m) ? jobLabel(m) : esc(storedSentence(m))}</li>`).join('')}</ul>`);
    if (result.report_markdown) parts.push(`<div tabindex="0" role="region" aria-label="${t('ops.report')}" style="max-height:360px;overflow:auto;border:1px solid var(--line-base);border-radius:6px;padding:0 12px;">${renderMarkdown(result.report_markdown)}</div>`);
    if (result.detail) {
      parts.push(`<pre class="c-code" data-ops-detail-body tabindex="0" aria-label="${t('ops.showDetail')}" style="max-height:320px;overflow:auto;">${esc(JSON.stringify(result.detail, null, 2))}</pre>`);
    }
    return parts.join('');
  }

  function opsCardHtml(op, backups) {
    return `<article class="c-card" data-ops-card="${esc(op.id)}">
      <div class="c-card__label"><span>${opsLabel(`ops.group.${op.group}`, op.group)}${op.destructive ? ` · <span class="c-chip c-chip--warn">${t('ops.destructive')}</span>` : ''}</span><span data-ops-chip>${opsStatusChip(op.last_run)}</span></div>
      <h3 style="margin:0;font-size:16px;">${opsLabel(op.label_key, op.id)}</h3>
      <p style="margin:0;font-size:13px;">${opsLabel(op.description_key, '')}</p>
      <form data-ops-form="${esc(op.id)}" novalidate style="display:grid;gap:10px;">
        ${op.params.map((p) => opsParamField(op, p, backups)).join('')}
        <div data-ops-confirm hidden role="alertdialog" aria-label="${t('ops.confirmTitle')}" style="border:1px solid var(--warn);background:var(--warn-soft);border-radius:6px;padding:12px;">
          <p style="margin:0 0 8px;"><strong>${t('ops.confirmTitle')}</strong> ${opsLabel(`ops.op.${op.id}.confirm`, '')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="c-btn c-btn--primary c-btn--sm" data-ops-yes>${t('ops.confirm')}</button>
            <button type="button" class="c-btn c-btn--ghost c-btn--sm" data-ops-no>${t('ops.cancel')}</button>
          </div>
        </div>
        ${op.allowed ? '' : `<p class="t-micro">${t('ops.ownerOnly')}</p>`}
        <div><button type="submit" class="c-btn c-btn--primary c-btn--sm" data-ops-launch ${op.allowed && !(op.params.some((p) => p.type === 'snapshot') && !backups.length) ? '' : 'disabled'}>${t('ops.run')}</button></div>
      </form>
      <div data-ops-result role="status" aria-live="polite" style="display:grid;gap:10px;min-width:0;">${opsRunHtml(op.last_run)}</div>
    </article>`;
  }

  async function opsReadParams(op, form) {
    const params = {};
    for (const param of op.params) {
      if (param.type === 'choice' || param.type === 'snapshot') {
        const value = choiceValue(form, param.name);
        if (value) params[param.name] = value;
        continue;
      }
      const input = form.querySelector(`[name="${param.name}"]`);
      if (param.type === 'json_file') {
        const file = input.files?.[0];
        if (!file) throw new Error(t('ops.fileRequired'));
        if (file.size > param.max_bytes) throw new Error(t('ops.fileTooLarge', { max: opsSize(param.max_bytes) }));
        try { params[param.name] = JSON.parse(await file.text()); } catch { throw new Error(t('ops.fileInvalid')); }
        continue;
      }
      const value = String(input.value || '').trim();
      if (value) params[param.name] = param.type === 'int' ? Number(value) : value;
    }
    return params;
  }

  function opsPaint(card, run) {
    card.querySelector('[data-ops-chip]').innerHTML = opsStatusChip(run);
    const out = card.querySelector('[data-ops-result]');
    out.innerHTML = opsRunHtml(run);
  }

  async function opsFollow(op, card, run) {
    const button = card.querySelector('[data-ops-launch]');
    let current = run;
    let delay = 700;
    button.disabled = true;
    opsPaint(card, current);
    while (current.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(3000, delay + 300);
      if (!card.isConnected) return;
      try { current = (await api(`/api/v1/admin/operations/runs/${encodeURIComponent(current.id)}`)).run; }
      catch (err) { if (err.status === 401 || err.status === 403) { notify(err.message, 'error'); return; } continue; }
      opsPaint(card, current);
    }
    button.disabled = !op.allowed;
    notify(`${opsLabel(op.label_key, op.id)}${t('common.colon')}${opsLabel(`ops.status.${current.status}`, current.status)}`, current.status === 'succeeded' ? 'ok' : 'error');
    if (current.status !== 'succeeded' || current.result?.shutting_down) return;
    if (['backup', 'restore_prepare', 'restore_cancel'].includes(op.id) && card.isConnected) await renderOperations({ keep: { id: op.id, run: current } });
  }

  async function opsLaunch(op, card, confirmed) {
    const form = card.querySelector('[data-ops-form]');
    const button = card.querySelector('[data-ops-launch]');
    button.disabled = true;
    try {
      const params = await opsReadParams(op, form);
      const body = confirmed ? { params, confirm: op.id } : { params };
      const { run } = await api(`/api/v1/admin/operations/${encodeURIComponent(op.id)}/run`, { method: 'POST', body: JSON.stringify(body) });
      await opsFollow(op, card, run);
    } catch (err) {
      notify(err.message, 'error');
      button.disabled = false;
    }
  }

  function opsRestoreBanner(data) {
    const lines = [];
    if (data.pending_restore) lines.push(t('ops.restore.pending', { file: esc(data.pending_restore.snapshot) }));
    const last = data.last_restore;
    if (last) {
      lines.push(last.applied
        ? t('ops.restore.applied', { when: dateTimeFr(last.at), file: esc(last.snapshot) })
        : t('ops.restore.failed', { when: dateTimeFr(last.at), error: esc(storedSentence(last.error || '')) }));
    }
    return lines.length ? `<div class="c-card">${lines.map((l) => `<p style="margin:0;">${l}</p>`).join('')}</div>` : '';
  }

  async function renderOperations({ keep = null } = {}) {
    let data;
    try {
      data = await api('/api/v1/admin/operations');
    } catch (err) {
      if (![401, 403].includes(err.status)) throw err;
      root.innerHTML = authGate(t('ops.title'), err.status === 401 ? t('ops.loginRequired') : esc(err.message));
      return;
    }
    const elsewhere = [['/admin', 'jobs'], ['/recherche', 'research'], ['/donnees', 'quality']];
    root.innerHTML = `
      <div style="display:grid;gap:20px;">
        ${pageHeader(t('ops.kicker'), t('ops.title'))}
        <p style="margin:0;max-width:82ch;">${t('ops.intro')}</p>
        ${opsRestoreBanner(data)}
        ${OPS_GROUPS.map((group) => `<section aria-labelledby="ops-group-${group}" style="display:grid;gap:12px;">
          <h2 id="ops-group-${group}" style="margin:0;font-size:18px;">${t(`ops.group.${group}`)}</h2>
          <div class="c-grid-2" style="align-items:start;">${data.operations.filter((op) => op.group === group).map((op) => opsCardHtml(op, data.backups)).join('')}</div>
        </section>`).join('')}
        <section data-local-ai aria-labelledby="ops-group-ai" style="display:grid;gap:12px;"><h2 id="ops-group-ai" style="margin:0;font-size:18px;">${t('ai.title')}</h2></section>
        <section class="c-card">
          <div class="c-card__label">${t('ops.elsewhere')}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">${elsewhere.map(([href, key]) => `<a href="${href}" data-link class="c-btn c-btn--ghost c-btn--sm">${t(`ops.link.${key}`)}</a>`).join('')}</div>
        </section>
      </div>`;
    fillLocalAi(root.querySelector('[data-local-ai]'));
    for (const op of data.operations) {
      const card = root.querySelector(`[data-ops-card="${op.id}"]`);
      if (!card) continue;
      const form = card.querySelector('[data-ops-form]');
      const confirmation = card.querySelector('[data-ops-confirm]');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (op.destructive) { confirmation.hidden = false; card.querySelector('[data-ops-no]').focus(); return; }
        opsLaunch(op, card, false);
      });
      card.querySelector('[data-ops-yes]').addEventListener('click', () => { confirmation.hidden = true; opsLaunch(op, card, true); });
      card.querySelector('[data-ops-no]').addEventListener('click', () => { confirmation.hidden = true; card.querySelector('[data-ops-launch]').focus(); });
      const run = keep?.id === op.id ? keep.run : op.last_run;
      if (run?.status === 'running') opsFollow(op, card, run);
      else opsPaint(card, run);
    }
  }
  // ===== src/web/client/73-local-ai.js =====
  const AI_STATE_CHIP = { ready: 'c-chip--up', disabled: 'c-chip--missing', unchecked: 'c-chip--missing' };
  const aiGigabytes = (mb) => (num(mb) === null ? t('common.missing') : `${fmt(mb / 1024, 1)} ${t('ai.unit.gb')}`);

  function aiFacts(rows) {
    return `<dl style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:10px;margin:0;">${rows
      .map(([key, value]) => `<div style="min-width:0;overflow-wrap:anywhere;"><dt class="t-micro">${t(key)}</dt><dd style="margin:0;">${value}</dd></div>`).join('')}</dl>`;
  }

  function aiCard(title, state, body) {
    return `<article class="c-card"><div class="c-card__label"><span>${title}</span><span class="c-chip ${AI_STATE_CHIP[state] || 'c-chip--warn'}">${opsLabel(`ai.state.${state}`, state)}</span></div>${body}</article>`;
  }

  function aiModelRow(model) {
    const speed = model.speed?.tokens_per_second;
    return `<tr><th scope="row">${esc(model.name)}</th><td>${esc(model.quantization || t('common.missing'))}</td><td class="is-num">${num(model.size_bytes) === null ? t('common.missing') : aiGigabytes(model.size_bytes / 1048576)}</td>
      <td>${opsLabel(`ai.fit.${model.remote ? 'remote' : model.fit.verdict}`, model.fit.verdict)}</td><td class="is-num">${num(speed) === null ? t('common.missing') : fmt(speed, 1)}</td></tr>`;
  }

  function aiSectionHtml(d) {
    const { runtime, knowledge, hardware, queue } = d;
    const gpu = hardware.gpus?.length ? hardware.gpus.map((g) => `${esc(g.name)} (${aiGigabytes(g.memory_mb)})`).join(', ') : t(hardware.unified_memory ? 'ai.gpu.unified' : 'ai.gpu.unknown');
    const models = d.models.filter((m) => m.available).map((m) => ({ ...m, speed: d.inference.find((i) => i.model === m.name && num(i.tokens_per_second) !== null) }));
    const none = `<p class="t-micro" style="margin:0;">${t('ai.off')}</p>`;
    return `<h2 id="ops-group-ai" style="margin:0;font-size:18px;">${t('ai.title')}</h2>
      <p style="margin:0;max-width:82ch;">${t('ai.intro')}</p>
      <div class="c-grid-2" style="align-items:start;">
        ${aiCard(t('ai.model'), runtime.state, runtime.state === 'disabled' ? none : `${runtime.problem ? `<p style="margin:0;">${esc(runtime.problem)}</p>` : ''}${aiFacts([
          ['ai.chatModel', esc(runtime.roles.chat.model || t('ai.notChosen'))], ['ai.embedModel', esc(runtime.roles.embed.model || t('ai.notChosen'))],
          ['ai.waiting', fmt(queue.pending + queue.running, 0)], ['ai.setAside', fmt(queue.dead, 0)]])}`)}
        ${aiCard(t('ai.index'), knowledge.state, knowledge.state !== 'ready' ? none : aiFacts([
          ['ai.documents', fmt(knowledge.documents, 0)], ['ai.passages', fmt(knowledge.passages, 0)], ['ai.vectors', fmt(knowledge.vectors, 0)],
          ['ai.lastPass', knowledge.last_pass_at ? dateTimeFr(knowledge.last_pass_at) : t('common.missing')]]))}
      </div>
      <article class="c-card"><div class="c-card__label">${t('ai.computer')}</div>${aiFacts([
        ['ai.memory', aiGigabytes(hardware.memory_mb)], ['ai.threads', num(hardware.cpu.threads) === null ? t('common.missing') : fmt(hardware.cpu.threads, 0)], ['ai.gpu', gpu],
        ['ai.disk', aiGigabytes(hardware.disk_free_mb)], ['ai.largest', aiGigabytes((hardware.largest_model_gb.gpu ?? hardware.largest_model_gb.cpu) * 1024)]])}
        <p class="t-micro" style="margin:0;">${t('ai.estimate')}</p>
        ${models.length ? `<div class="c-table-wrap" tabindex="0" role="region" aria-label="${t('ai.models')}"><table class="c-table"><thead><tr>${['ai.col.model', 'ai.col.quantization', 'ai.col.size', 'ai.col.fit', 'ai.col.speed'].map((key) => `<th scope="col">${t(key)}</th>`).join('')}</tr></thead><tbody>${models.map(aiModelRow).join('')}</tbody></table></div>` : ''}
      </article>`;
  }

  async function fillLocalAi(section) {
    try {
      const html = aiSectionHtml(await api('/api/v1/admin/local-ai'));
      if (section.isConnected) section.innerHTML = html;
    } catch { section.remove(); }
  }
  // ===== src/web/client/75-obsidian.js =====
  async function renderObsidianSettings(container) {
    if (!container) return;
    container.innerHTML = `<section class="c-card" aria-busy="true"><div class="c-card__label">${t('obsidian.title')}</div><p class="t-micro">${t('obsidian.loading')}</p></section>`;
    let data;
    try {
      data = await api('/api/v1/admin/vault/settings');
    } catch (err) {
      const needsAdmin = err && (err.status === 401 || err.status === 403);
      container.innerHTML = `<section class="c-card">
          <div class="c-card__label">${t('obsidian.title')}</div>
          <p>${t('obsidian.help')}</p>
          ${needsAdmin
    ? `<p role="note"><span class="c-chip c-chip--warn">${t('obsidian.adminRequired')}</span></p>
             <p>${t('obsidian.adminRequiredHelp')} <a href="/admin" data-link>${t('common.adminConsole')}</a></p>`
    : `<p role="alert"><span class="c-chip c-chip--down">${t('common.error')}</span> ${esc(err?.message || t('common.unknownError'))}</p>`}
        </section>`;
      return;
    }
    obsidianRender(container, data);
  }

  function obsidianWhen(iso, neverKey = 'obsidian.never') {
    if (iso === undefined) return t('common.missing');
    if (!iso) return `<span class="c-chip c-chip--missing">${t(neverKey)}</span>`;
    return esc(dateTimeFr(iso) || iso);
  }

  function obsidianStatusHtml(status) {
    const s = status || {};
    const modeLabel = s.mode === 'rest' ? t('obsidian.modeRest') : s.mode === 'filesystem' ? t('obsidian.modeFilesystem') : null;
    const where = s.mode === 'rest' ? s.rest_origin : s.path;
    const last = s.last_sync || null;
    const lastFull = s.last_full_sync || null;
    const watcherState = s.watcher?.state || 'stopped';
    const watcherChip = watcherState === 'watching' ? 'c-chip--up' : watcherState === 'error' ? 'c-chip--warn' : 'c-chip--missing';
    const syncChip = !last ? 'c-chip--missing' : last.status === 'ok' ? 'c-chip--up' : last.status === 'failed' ? 'c-chip--down' : 'c-chip--warn';
    const auto = s.auto_sync || {};
    const autoLabel = auto.enabled
      ? t('obsidian.autoEvery', { n: esc(auto.interval_minutes) })
      : t('obsidian.autoOff');
    const pending = s.pending_writes === null || s.pending_writes === undefined ? t('common.missing') : esc(s.pending_writes);
    const notes = lastFull ? esc(lastFull.written) : last ? esc(last.rows) : t('common.missing');
    const integrity = s.integrity === 'ok' ? `<span class="c-chip c-chip--up">${t('obsidian.integrityOk')}</span>`
      : s.integrity === 'degraded' ? `<span class="c-chip c-chip--warn">${t('obsidian.integrityDegraded')}</span>`
        : `<span class="c-chip c-chip--missing">${t('obsidian.integrityUnchecked')}</span>`;
    const row = (label, value) => `<div style="display:grid;gap:2px;"><dt class="t-micro">${label}</dt><dd style="margin:0;">${value}</dd></div>`;
    return `
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <span class="c-chip ${s.available ? 'c-chip--up' : 'c-chip--down'}">${s.available ? t('obsidian.available') : t('obsidian.unavailable')}</span>
        ${modeLabel ? `<span class="c-chip c-chip--fait">${modeLabel}</span>` : t('common.missing')}
        <span class="c-chip ${syncChip}">${last ? esc(t(`obsidian.syncStatus.${last.status}`)) : t('obsidian.neverSynced')}</span>
        <span class="c-chip ${auto.enabled ? 'c-chip--fait' : 'c-chip--missing'}">${autoLabel}</span>
        <span class="c-chip ${watcherChip}">${esc(t(`obsidian.watcher.${watcherState}`))}</span>
        ${s.fallback_to_server_config ? `<span class="c-chip c-chip--warn">${t('obsidian.fallback')}</span>` : ''}
      </div>
      <dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:14px 0 0;">
        ${row(t('obsidian.location'), where ? `<span class="t-mono" style="word-break:break-all;">${esc(where)}</span>` : t('common.missing'))}
        ${row(t('obsidian.lastSync'), obsidianWhen(last ? (last.ended_at || last.started_at) : null, 'obsidian.never'))}
        ${row(t('obsidian.notesWritten'), notes)}
        ${row(t('obsidian.pending'), pending)}
        ${row(t('obsidian.nextRun'), auto.enabled ? obsidianWhen(auto.next_run_at, auto.scheduler_running ? 'obsidian.notScheduled' : 'obsidian.schedulerOff') : `<span class="c-chip c-chip--missing">${t('obsidian.manualOnly')}</span>`)}
        ${row(t('obsidian.integrity'), integrity)}
        ${row(t('obsidian.lastExternalChange'), obsidianWhen(s.watcher?.last_refresh_at ?? null, 'obsidian.none'))}
      </dl>
      ${s.notes_refused?.length ? `<div role="note" style="margin-top:12px;display:grid;gap:6px;"><span class="c-chip c-chip--warn" style="justify-self:start;">${t('obsidian.refused', { n: s.notes_refused.length })}</span>
        <ul style="margin:0;padding-left:18px;font-size:13px;display:grid;gap:3px;">${s.notes_refused.map((n) => `<li><span class="t-mono">${esc(n.id)}</span> : ${t(`obsidian.refused.${n.code}`)}</li>`).join('')}</ul><p class="t-micro">${t('obsidian.refusedHint')}</p></div>` : ''}
      ${s.last_error ? `<p role="alert" style="margin-top:12px;"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(s.last_error))}</p>` : ''}`;
  }

  function obsidianGitStateHtml(status) {
    return status?.git_repository
      ? `<span class="c-chip c-chip--up">${t('obsidian.git.repoPresent')}</span>`
      : `<span class="c-chip c-chip--missing">${t('obsidian.git.repoAbsent')}</span>`;
  }

  function obsidianGitHtml(settings, status) {
    const s = settings || {};
    const rest = status?.mode === 'rest';
    let body;
    if (rest) {
      body = `<p class="t-micro" style="margin:0;">${t('obsidian.git.restUnavailable')}</p>`;
    } else if (status?.git_consent_required) {
      body = `
        <div role="note" style="display:grid;gap:10px;">
          <p style="margin:0;"><span class="c-chip c-chip--warn">${t('obsidian.git.consentTitle')}</span></p>
          <p style="margin:0;">${t('obsidian.git.consentText')}</p>
          ${status.path ? `<p class="t-mono" style="margin:0;word-break:break-all;">${esc(status.path)}</p>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:10px;">
            <button type="button" class="c-btn c-btn--primary" data-obs-action="git-on">${t('obsidian.git.enable')}</button>
            <button type="button" class="c-btn c-btn--ghost" data-obs-action="git-off">${t('obsidian.git.decline')}</button>
          </div>
        </div>`;
    } else {
      body = `
        ${choiceGroup({
    name: 'git_backup',
    id: 'obsidian-git-mode',
    label: t('obsidian.git.choice'),
    selected: s.git_backup || 'ask',
    options: [
      { value: 'ask', label: t('obsidian.git.ask') },
      { value: 'on', label: t('obsidian.git.on') },
      { value: 'off', label: t('obsidian.git.off') },
    ],
  })}
        <span class="t-micro">${t('obsidian.git.choiceHelp')}</span>
        <span class="t-micro">${s.sources?.git_backup === 'app' ? t('obsidian.sourceApp') : t('obsidian.sourceServer')}</span>`;
    }
    return `
      <div data-obs-group="filesystem" id="obsidian-git" style="display:grid;gap:8px;">
        <h3 style="margin:0;font-size:1rem;">${t('obsidian.git.title')}</h3>
        <p style="margin:0;">${t('obsidian.git.help')}</p>
        ${rest ? '' : `<div id="obsidian-git-state">${obsidianGitStateHtml(status)}</div>`}
        ${body}
      </div>`;
  }

  function obsidianRelocationBannerHtml(status) {
    const s = status || {};
    const parts = [];
    const last = s.last_relocation;
    if (last && last.to && s.path && last.to === s.path) {
      parts.push(`<div role="status" class="c-card" style="display:grid;gap:6px;padding:12px;border-left:4px solid var(--up);">
          <p style="margin:0;"><span class="c-chip c-chip--up">${t('obsidian.registry.relocatedTitle')}</span> ${obsidianWhen(last.at)}</p>
          <p style="margin:0;">${t('obsidian.registry.relocatedText')}</p>
          <p class="t-mono" style="margin:0;word-break:break-all;">${esc(last.from || '')} → ${esc(last.to)}</p>
          <p class="t-micro" style="margin:0;">${t('obsidian.registry.relocatedOldKept')}</p>
        </div>`);
    }
    const r = s.relocation;
    if (r && r.stale) {
      const candidates = Array.isArray(r.candidates) ? r.candidates : [];
      if (r.reason !== 'cloud_synced' || candidates.length) {
        const known = ['cloud_synced', 'missing', 'not_obsidian', 'not_registered', 'default_with_aegis_vault'];
        const reasonKey = known.includes(r.reason) ? r.reason : 'other';
        let next = '';
        if (r.suggested) {
          next = `<p style="margin:0;">${t('obsidian.registry.suggested')} <span class="t-mono" style="word-break:break-all;">${esc(r.suggested)}</span></p>
            <div><button type="button" class="c-btn c-btn--primary" data-obs-action="use-vault" data-obs-path="${esc(r.suggested)}">${t('obsidian.registry.use')}</button></div>
            ${s.auto_relocate === false ? `<p class="t-micro" style="margin:0;">${t('obsidian.registry.autoOffHint')}</p>` : ''}`;
        } else if (r.ambiguous) {
          next = `<p style="margin:0;">${t('obsidian.registry.ambiguous')}</p>`;
        } else if (candidates.length) {
          next = `<p style="margin:0;">${t('obsidian.registry.pickBelow')}</p>`;
        } else {
          next = `<p style="margin:0;">${t('obsidian.registry.noCandidate')}</p>`;
        }
        parts.push(`<div role="alert" class="c-card" style="display:grid;gap:8px;padding:12px;border-left:4px solid var(--warn);">
            <p style="margin:0;"><span class="c-chip c-chip--warn">${t('obsidian.registry.staleTitle')}</span></p>
            <p style="margin:0;">${t(`obsidian.registry.stale.${reasonKey}`)}</p>
            ${s.path ? `<p class="t-mono" style="margin:0;word-break:break-all;">${esc(s.path)}</p>` : ''}
            ${next}
          </div>`);
      }
    }
    return parts.length ? `<div style="display:grid;gap:10px;margin-top:14px;">${parts.join('')}</div>` : '';
  }

  function obsidianRegistryHtml(status) {
    const reg = status?.obsidian_registry || {};
    let body;
    if (reg.enabled === false) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.disabled')}</p>`;
    else if (!reg.found) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.notFound')}</p>`;
    else if (!reg.vaults?.length) body = `<p class="t-micro" style="margin:0;">${t('obsidian.registry.empty')}</p>`;
    else {
      const items = reg.vaults.map((v) => {
        const chips = [
          v.in_use ? `<span class="c-chip c-chip--up">${t('obsidian.registry.inUse')}</span>` : '',
          v.has_aegis_marker ? `<span class="c-chip c-chip--fait">${t('obsidian.registry.marker')}</span>` : '',
          v.open ? `<span class="c-chip c-chip--fait">${t('obsidian.registry.open')}</span>` : '',
          v.is_cloud_synced ? `<span class="c-chip c-chip--warn">${t('obsidian.registry.cloud')}</span>` : '',
          !v.exists ? `<span class="c-chip c-chip--down">${t('obsidian.registry.missing')}</span>` : '',
          v.exists && !v.has_obsidian_dir ? `<span class="c-chip c-chip--missing">${t('obsidian.registry.noObsidianDir')}</span>` : '',
        ].filter(Boolean).join(' ');
        const usable = !v.in_use && v.exists && v.has_obsidian_dir;
        return `<li style="display:grid;gap:6px;padding:10px 0;border-top:1px solid var(--line-subtle);">
            <span class="t-mono" style="word-break:break-all;">${esc(v.path)}</span>
            <span style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">${chips}
              ${v.last_opened_at ? `<span class="t-micro">${t('obsidian.registry.lastOpened')} ${obsidianWhen(v.last_opened_at)}</span>` : ''}</span>
            ${usable ? `<span><button type="button" class="c-btn c-btn--ghost" data-obs-action="use-vault" data-obs-path="${esc(v.path)}">${t('obsidian.registry.use')}</button></span>` : ''}
          </li>`;
      }).join('');
      body = `<ul style="list-style:none;margin:0;padding:0;">${items}</ul>`;
    }
    return `
      <div data-obs-group="filesystem" id="obsidian-registry" style="display:grid;gap:8px;">
        <h3 style="margin:0;font-size:1rem;">${t('obsidian.registry.title')}</h3>
        <p style="margin:0;">${t('obsidian.registry.help')}</p>
        ${reg.path_hint ? `<p class="t-micro" style="margin:0;">${t('obsidian.registry.source')} <span class="t-mono" style="word-break:break-all;">${esc(reg.path_hint)}</span></p>` : ''}
        ${body}
      </div>`;
  }

  function obsidianRender(container, data) {
    const s = data.settings || {};
    const keyStorageOk = data.secrets_storage === 'ok';
    const keyHint = s.has_rest_key
      ? t(s.rest_key_origin === 'server' ? 'obsidian.keyFromServer' : 'obsidian.keySaved')
      : t('obsidian.keyNone');
    const sourceNote = (field) => (s.sources && s.sources[field] === 'app'
      ? `<span class="t-micro">${t('obsidian.sourceApp')}</span>`
      : `<span class="t-micro">${t('obsidian.sourceServer')}</span>`);
    const checkbox = (name, checked, label, help) => `
      <label style="display:flex;gap:10px;align-items:flex-start;min-height:44px;">
        <input type="checkbox" name="${name}" ${checked ? 'checked' : ''} style="margin-top:3px;">
        <span><span>${label}</span>${help ? `<br><span class="t-micro">${help}</span>` : ''}</span>
      </label>`;
    container.innerHTML = `
      <section class="c-card" id="obsidian-card" aria-labelledby="obsidian-card-title">
        <div class="c-card__label" id="obsidian-card-title">${t('obsidian.title')}</div>
        <p>${t('obsidian.help')}</p>
        <div id="obsidian-status" role="status" aria-live="polite">${obsidianStatusHtml(data.status)}</div>
        <form id="obsidian-form" novalidate style="display:grid;gap:16px;margin-top:20px;">
          ${obsidianRelocationBannerHtml(data.status)}
          <div style="display:grid;gap:6px;">
            ${choiceGroup({
    name: 'vault_mode',
    id: 'obsidian-mode',
    label: t('obsidian.mode'),
    selected: s.vault_mode || 'auto',
    options: [
      { value: 'auto', label: t('obsidian.modeAuto') },
      { value: 'filesystem', label: t('obsidian.modeFilesystem') },
      { value: 'rest', label: t('obsidian.modeRest') },
    ],
  })}
            <span class="t-micro">${t('obsidian.modeHelp')}</span>
          </div>
          <div class="c-field" data-obs-group="filesystem">
            <label for="obsidian-path">${t('obsidian.path')}</label>
            <input id="obsidian-path" name="vault_path" type="text" autocomplete="off" spellcheck="false" maxlength="1024" value="${esc(s.vault_path || '')}" placeholder="${esc(t('obsidian.pathPlaceholder'))}">
            <span class="t-micro">${t('obsidian.pathHelp')}</span>
            ${sourceNote('vault_path')}
          </div>
          ${obsidianRegistryHtml(data.status)}
          <div data-obs-group="filesystem" style="display:grid;gap:6px;">
            ${choiceGroup({
    name: 'auto_relocate',
    id: 'obsidian-auto-relocate',
    label: t('obsidian.registry.auto'),
    selected: s.auto_relocate === false ? 'off' : 'on',
    options: [
      { value: 'on', label: t('obsidian.registry.autoOn') },
      { value: 'off', label: t('obsidian.registry.autoOff') },
    ],
  })}
            <span class="t-micro">${t('obsidian.registry.autoHelp')}</span>
            ${sourceNote('auto_relocate')}
          </div>
          <div data-obs-group="rest" style="display:grid;gap:12px;">
            <div class="c-field">
              <label for="obsidian-rest-url">${t('obsidian.restUrl')}</label>
              <input id="obsidian-rest-url" name="rest_url" type="url" autocomplete="off" spellcheck="false" maxlength="2048" value="${esc(s.rest_url || '')}" placeholder="${esc(t('obsidian.restUrlPlaceholder'))}">
              <span class="t-micro">${t('obsidian.restUrlHelp')}</span>
            </div>
            <div class="c-field">
              <label for="obsidian-rest-key">${t('obsidian.restKey')}</label>
              <input id="obsidian-rest-key" name="rest_key" type="password" autocomplete="new-password" spellcheck="false" maxlength="512" value="" placeholder="${esc(s.has_rest_key ? t('obsidian.keyPlaceholderSaved') : t('obsidian.keyPlaceholder'))}" ${keyStorageOk ? '' : 'disabled'}>
              <span class="t-micro">${keyHint}</span>
              ${keyStorageOk ? '' : `<span class="c-chip c-chip--warn" role="note">${data.secrets_storage === 'invalid' ? t('obsidian.keyStorageInvalid') : t('obsidian.keyStorageMissing')}</span>`}
              ${s.rest_key_error ? `<span class="c-chip c-chip--warn" role="note">${esc(storedSentence(s.rest_key_error))}</span>` : ''}
            </div>
            ${s.has_rest_key && s.rest_key_origin === 'app' ? checkbox('clear_rest_key', false, t('obsidian.clearKey'), '') : ''}
            ${checkbox('rest_tls_verify', s.rest_tls_verify !== false, t('obsidian.tlsVerify'), data.production ? t('obsidian.tlsVerifyProd') : t('obsidian.tlsVerifyHelp'))}
          </div>
          <div class="c-field" style="max-width:260px;">
            <label for="obsidian-interval">${t('obsidian.interval')}</label>
            <input id="obsidian-interval" name="sync_interval_minutes" type="number" inputmode="numeric" min="${esc(s.limits?.sync_interval_minutes?.min ?? 1)}" max="${esc(s.limits?.sync_interval_minutes?.max ?? 1440)}" step="1" value="${esc(s.sync_interval_minutes ?? '')}" required>
            <span class="t-micro">${t('obsidian.intervalHelp')}</span>
          </div>
          <div style="display:grid;gap:4px;">
            ${checkbox('auto_sync', s.auto_sync !== false, t('obsidian.autoSync'), t('obsidian.autoSyncHelp'))}
            ${checkbox('watch_changes', s.watch_changes !== false, t('obsidian.watch'), t('obsidian.watchHelp'))}
          </div>
          ${obsidianGitHtml(s, data.status)}
          <div style="display:flex;flex-wrap:wrap;gap:10px;">
            <button type="button" class="c-btn c-btn--ghost" data-obs-action="test">${t('obsidian.test')}</button>
            <button type="submit" class="c-btn c-btn--primary" data-obs-action="save">${t('obsidian.save')}</button>
            <button type="button" class="c-btn" data-obs-action="sync">${t('obsidian.syncNow')}</button>
            ${Object.values(s.sources || {}).includes('app') ? `<button type="button" class="c-btn c-btn--ghost" data-obs-action="reset">${t('obsidian.reset')}</button>` : ''}
          </div>
          <div id="obsidian-result" aria-live="polite"></div>
          <p class="t-micro">${t('obsidian.footnote')}</p>
        </form>
      </section>`;

    const form = container.querySelector('#obsidian-form');
    const result = container.querySelector('#obsidian-result');
    const statusBox = container.querySelector('#obsidian-status');
    const buttons = [...form.querySelectorAll('[data-obs-action]')];

    const syncGroups = () => {
      const mode = choiceValue(form, 'vault_mode') || 'auto';
      form.querySelectorAll('[data-obs-group="filesystem"]').forEach((el) => {
        el.hidden = mode === 'rest';
        if (el.style.display) el.style.display = mode === 'rest' ? 'none' : 'grid';
      });
      form.querySelector('[data-obs-group="rest"]').hidden = mode === 'filesystem';
    };
    form.querySelector('#obsidian-mode').addEventListener('change', syncGroups);
    syncGroups();

    const collect = () => {
      const body = {};
      const mode = choiceValue(form, 'vault_mode') || 'auto';
      if (mode !== (s.vault_mode || 'auto')) body.vault_mode = mode;
      const pathValue = form.elements.vault_path.value.trim();
      if (pathValue && pathValue !== (s.vault_path || '')) body.vault_path = pathValue;
      const urlValue = form.elements.rest_url.value.trim().replace(/\/+$/, '');
      if (urlValue !== (s.rest_url || '')) body.rest_url = urlValue || null;
      const keyValue = form.elements.rest_key.value;
      if (keyValue) body.rest_key = keyValue;
      if (form.elements.clear_rest_key && form.elements.clear_rest_key.checked) body.clear_rest_key = true;
      const tls = form.elements.rest_tls_verify.checked;
      if (tls !== (s.rest_tls_verify !== false)) body.rest_tls_verify = tls;
      const interval = Number(form.elements.sync_interval_minutes.value);
      if (form.elements.sync_interval_minutes.value !== '' && interval !== s.sync_interval_minutes) body.sync_interval_minutes = interval;
      const auto = form.elements.auto_sync.checked;
      if (auto !== (s.auto_sync !== false)) body.auto_sync = auto;
      const watch = form.elements.watch_changes.checked;
      if (watch !== (s.watch_changes !== false)) body.watch_changes = watch;
      const git = choiceValue(form, 'git_backup');
      if (git && git !== (s.git_backup || 'ask')) body.git_backup = git;
      const relocateChoice = choiceValue(form, 'auto_relocate');
      if (relocateChoice && (relocateChoice === 'on') !== (s.auto_relocate !== false)) body.auto_relocate = relocateChoice === 'on';
      return body;
    };

    const showErrors = (errors) => {
      result.innerHTML = `<div role="alert" style="display:grid;gap:6px;">${errors.map((e) => `<p style="margin:0;"><span class="c-chip c-chip--down">${t('common.error')}</span> ${esc(storedSentence(e))}</p>`).join('')}</div>`;
    };

    const busy = async (button, work) => {
      buttons.forEach((b) => { b.disabled = true; });
      button.setAttribute('aria-busy', 'true');
      try {
        await work();
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          result.innerHTML = `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.adminRequired')}</span> <a href="/admin" data-link>${t('common.adminConsole')}</a></p>`;
        } else {
          showErrors([err?.message || t('common.unknownError')]);
        }
        notify(err?.message || t('common.unknownError'), 'error');
      } finally {
        buttons.forEach((b) => { b.disabled = false; });
        button.removeAttribute('aria-busy');
      }
    };

    const interval = form.elements.sync_interval_minutes;
    const intervalValid = () => {
      const v = Number(interval.value);
      const min = Number(interval.min) || 1;
      const max = Number(interval.max) || 1440;
      return Number.isInteger(v) && v >= min && v <= max;
    };

    form.querySelector('[data-obs-action="test"]').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.testing')}</p>`;
      const out = await api('/api/v1/admin/vault/settings/test', { method: 'POST', body: JSON.stringify(collect()) });
      if (!out.ok) { showErrors(out.errors || []); return; }
      const c = out.checks || {};
      const facts = [];
      if (out.mode === 'filesystem') {
        facts.push(c.will_create ? t('obsidian.testWillCreate') : t('obsidian.testExists'));
        if (c.looks_like_obsidian) facts.push(t('obsidian.testObsidianFound'));
        if (c.markdown_files !== null && c.markdown_files !== undefined) facts.push(t('obsidian.testNotes', { n: esc(c.markdown_files) }));
      } else if (out.rest) {
        facts.push(t('obsidian.testRestOk', { origin: esc(out.rest_origin || '') }));
      }
      result.innerHTML = `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.testOk')}</span> ${facts.join(' · ')}</p>`;
    }));

    const save = async (body) => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.saving')}</p>`;
      let out;
      try {
        out = await api('/api/v1/admin/vault/settings', { method: 'PUT', body: JSON.stringify(body) });
      } catch (err) {
        if (err && err.status === 400) { showErrors(err.errors || [err.message]); return; }
        throw err;
      }
      notify(t('obsidian.saved'), 'ok');
      obsidianRender(container, out);
      const next = container.querySelector('#obsidian-result');
      if (next) {
        next.innerHTML = out.warning
          ? `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(out.warning))}</p>`
          : `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.saved')}</span> ${out.sync ? esc(t(`obsidian.syncStatus.${out.sync.status}`)) : ''}</p>`;
      }
    };

    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const button = form.querySelector('[data-obs-action="save"]');
      if (!intervalValid()) { showErrors([t('obsidian.intervalInvalid')]); interval.focus(); return; }
      const body = collect();
      if (!Object.keys(body).length) {
        if (!data.status?.folder_missing || !window.confirm(t('obsidian.confirmRecreate', { path: s.vault_path }))) { notify(t('obsidian.noChange'), 'info'); return; }
        body.vault_path = s.vault_path;
      }
      busy(button, () => save(body));
    });

    form.querySelectorAll('[data-obs-action="git-on"], [data-obs-action="git-off"]').forEach((button) => {
      button.addEventListener('click', () => busy(button, () => save({ git_backup: button.dataset.obsAction === 'git-on' ? 'on' : 'off' })));
    });

    form.querySelectorAll('[data-obs-action="use-vault"]').forEach((button) => {
      button.addEventListener('click', () => busy(button, async () => {
        result.innerHTML = `<p class="t-micro">${t('obsidian.saving')}</p>`;
        let out;
        try {
          out = await api('/api/v1/admin/vault/relocate', { method: 'POST', body: JSON.stringify({ path: button.dataset.obsPath }) });
        } catch (err) {
          if (err && (err.status === 400 || err.status === 409)) { showErrors([err.message]); return; }
          throw err;
        }
        notify(t('obsidian.registry.switched'), 'ok');
        obsidianRender(container, out);
        const next = container.querySelector('#obsidian-result');
        if (next) {
          next.innerHTML = out.warning
            ? `<p role="alert"><span class="c-chip c-chip--warn">${t('obsidian.lastError')}</span> ${esc(storedSentence(out.warning))}</p>`
            : `<p role="status"><span class="c-chip c-chip--up">${t('obsidian.registry.switched')}</span> ${out.sync ? esc(t(`obsidian.syncStatus.${out.sync.status}`)) : ''}</p>`;
        }
      }));
    });

    form.querySelector('[data-obs-action="sync"]').addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      result.innerHTML = `<p class="t-micro">${t('obsidian.syncing')}</p>`;
      let out;
      try {
        out = await api('/api/v1/admin/vault/sync', { method: 'POST' });
      } catch (err) {
        if (err && err.status === 409) { result.innerHTML = `<p role="status"><span class="c-chip c-chip--warn">${t('obsidian.syncBusy')}</span></p>`; return; }
        throw err;
      }
      const d = out.sync?.details || {};
      statusBox.innerHTML = obsidianStatusHtml(out.status);
      if (out.sync?.status === 'running') { result.innerHTML = `<p role="status"><span class="c-chip c-chip--warn">${t('obsidian.syncStatus.running')}</span> ${t('obsidian.syncGoesOn')}</p>`; return; }
      const parts = [t('obsidian.syncWritten', { n: esc(d.written ?? out.sync?.rows ?? 0) })];
      if (d.git?.committed) parts.push(t('obsidian.syncGit', { n: esc(d.git.files) }));
      if (d.git?.skipped === 'consent_required') parts.push(t('obsidian.git.syncConsent'));
      if (d.git?.error) parts.push(esc(storedSentence(d.git.error)));
      const gitState = form.querySelector('#obsidian-git-state');
      if (gitState) gitState.innerHTML = obsidianGitStateHtml(out.status);
      if (d.integrity_ok === false) parts.push(t('obsidian.integrityDegraded'));
      result.innerHTML = `<p role="status"><span class="c-chip c-chip--up">${esc(t(`obsidian.syncStatus.${out.sync?.status || 'ok'}`))}</span> ${parts.join(' · ')}</p>`;
      notify(t('obsidian.syncDone'), 'ok');
    }));

    const reset = form.querySelector('[data-obs-action="reset"]');
    if (reset) {
      reset.addEventListener('click', (ev) => {
        if (!window.confirm(t('obsidian.resetConfirm'))) return;
        busy(ev.currentTarget, async () => {
          const out = await api('/api/v1/admin/vault/settings', { method: 'DELETE' });
          notify(t('obsidian.resetDone'), 'ok');
          obsidianRender(container, out);
        });
      });
    }
  }
  // ===== src/web/client/80-settings.js =====
  function renderNotFound() {
    root.innerHTML = `
      <div style="display:grid;gap:16px;max-width:60ch;">
        <span class="t-micro">${t('notfound.kicker')}</span>
        <h1>${t('notfound.title')}</h1>
        <p>${t('notfound.body')}</p>
        <div><a href="/" data-link class="c-btn c-btn--primary">${t('notfound.back')}</a></div>
      </div>`;
  }

  function renderSettings() {
    const L = (key) => t(`settings.${key}`);
    const opts = (field, keys) => PREF_CHOICES[field].map((value, i) => ({ value, label: L(`${field}.${keys ? keys[i] : value}`) }));
    const homeOptions = PREF_CHOICES.home.map((value) => ({ value, label: esc(navLinks.find((a) => a.getAttribute('href') === value)?.textContent.trim() || value) }));
    const swatches = ACCENT_PRESETS.map((p) => {
      const color = p[effectiveTheme()];
      const on = prefs.accent === p.id;
      return `<button type="button" class="c-swatch" role="radio" aria-checked="${on}" data-accent="${p.id}" style="background:${color};" aria-label="${L(`accent.${p.id}`)}" title="${L(`accent.${p.id}`)}"></button>`;
    }).join('');
    const customValue = HEX_RE.test(prefs.accent) ? prefs.accent : resolveAccent().color;
    root.innerHTML = `
      <div style="display:grid;gap:20px;" data-motion="off">
        ${pageHeader(t('settings.kicker'), t('settings.title'))}
        <p style="max-width:80ch;">${L('introFull')}</p>
        <div id="desktop-card"></div>
        <form id="prefs-form" class="c-settings-grid" novalidate>
          <section class="c-card">
            <div class="c-card__label">${t('settings.language')}</div>
            <p>${t('settings.languageHelp')}</p>
            <div class="c-seg" role="radiogroup" aria-label="${t('settings.language')}">
              <button type="button" class="c-seg__btn ${locale === 'fr-FR' ? 'is-active' : ''}" data-locale="fr-FR" role="radio" aria-checked="${locale === 'fr-FR'}">${t('common.french')}</button>
              <button type="button" class="c-seg__btn ${locale === 'en' ? 'is-active' : ''}" data-locale="en" role="radio" aria-checked="${locale === 'en'}">${t('common.english')}</button>
            </div>
            <p class="t-micro">${t('settings.note')}</p>
          </section>
          <section class="c-card">
            <div class="c-card__label">${t('settings.theme')}</div>
            <p>${L('themeHelpFull')}</p>
            ${choiceGroup({ name: 'theme', label: t('settings.theme'), options: opts('theme'), selected: prefs.theme })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('accentTitle')}</div>
            <p>${L('accentHelp')}</p>
            <div class="c-swatches" role="radiogroup" aria-label="${L('accentTitle')}">
              ${swatches}
              <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;">${L('accentCustom')}
                <input type="color" class="c-color-input" id="pref-accent-custom" value="${esc(customValue)}"></label>
            </div>
            <p class="t-micro" id="pref-contrast" aria-live="polite"></p>
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('marketTitle')}</div>
            <p>${L('marketHelp')}</p>
            ${choiceGroup({ name: 'market', label: L('marketTitle'), options: opts('market'), selected: prefs.market })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('layoutTitle')}</div>
            ${choiceGroup({ name: 'density', label: L('densityLabel'), options: opts('density'), selected: prefs.density })}
            ${choiceGroup({ name: 'width', label: L('widthLabel'), options: opts('width'), selected: prefs.width })}
            ${choiceGroup({ name: 'sidebar', label: L('sidebarLabel'), options: opts('sidebar'), selected: prefs.sidebar })}
            ${choiceGroup({ name: 'radius', label: L('radiusLabel'), options: opts('radius'), selected: prefs.radius })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('typeTitle')}</div>
            ${choiceGroup({ name: 'fontScale', label: L('fontScaleLabel'), options: PREF_CHOICES.fontScale.map((v) => ({ value: v, label: `${v} %` })), selected: prefs.fontScale })}
            ${choiceGroup({ name: 'font', label: L('fontLabel'), options: opts('font'), selected: prefs.font })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('motionTitle')}</div>
            <p>${L('motionHelp')}</p>
            ${choiceGroup({ name: 'motion', label: L('motionLabel'), options: opts('motion'), selected: prefs.motion })}
            ${choiceGroup({ name: 'cardTilt', label: L('tiltLabel'), options: opts('cardTilt'), selected: prefs.cardTilt })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('startTitle')}</div>
            ${choiceGroup({ name: 'home', label: L('homeLabel'), options: homeOptions, selected: prefs.home, compact: true })}
            ${choiceGroup({ name: 'refresh', label: L('refreshLabel'), options: opts('refresh'), selected: prefs.refresh })}
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('previewTitle')}</div>
            <div class="c-preview">
              <button type="button" class="c-btn c-btn--primary c-btn--sm" tabindex="-1">${L('previewButton')}</button>
              <span class="c-chip c-chip--up">+2,41 %</span>
              <span class="c-chip c-chip--down">−1,18 %</span>
              <span class="t-accent">${L('previewAccent')}</span>
              <span class="t-up">▲ 128,40</span><span class="t-down">▼ 96,12</span>
            </div>
          </section>
          <section class="c-card">
            <div class="c-card__label">${L('backupTitle')}</div>
            <p>${L('backupHelp')}</p>
            <div style="display:flex;flex-wrap:wrap;gap:8px;">
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="prefs-export">${L('export')}</button>
              <label class="c-btn c-btn--ghost c-btn--sm" style="cursor:pointer;">${L('import')}<input type="file" id="prefs-import" accept="application/json,.json" hidden></label>
              <button type="button" class="c-btn c-btn--ghost c-btn--sm" id="prefs-reset">${L('reset')}</button>
            </div>
          </section>
        </form>
        <section class="c-card" id="settings-obsidian"></section>
        <section class="c-card">
          <div class="c-card__label">${L('opsTitle')}</div>
          <p>${L('opsHelp')}</p>
          <div><a href="/operations" data-link class="c-btn c-btn--ghost c-btn--sm">${L('opsLink')}</a> <a href="/admin" data-link class="c-btn c-btn--ghost c-btn--sm">${t('nav.adminConsole')}</a></div>
        </section>
      </div>`;

    const form = root.querySelector('#prefs-form');
    const contrastEl = root.querySelector('#pref-contrast');
    const showContrast = () => {
      const a = resolveAccent();
      const ratio = a.ratio.toFixed(2).replace('.', locale === 'en' ? '.' : ',');
      contrastEl.textContent = a.adjusted
        ? L('contrastAdjusted').replace('{from}', a.requested).replace('{to}', a.color).replace('{ratio}', ratio)
        : L('contrastOk').replace('{ratio}', ratio);
    };
    mountDesktopCard(document.getElementById('desktop-card'));
    const syncSwatches = () => root.querySelectorAll('[data-accent]').forEach((b) => b.setAttribute('aria-checked', String(prefs.accent === b.dataset.accent)));
    showContrast();
    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('change', (e) => {
      if (!e.target || e.target.type !== 'radio') return;
      if (!Object.hasOwn(PREF_CHOICES, e.target.name)) return;
      savePrefs({ [e.target.name]: e.target.value });
      showContrast();
      if (e.target.name === 'theme') renderSettings();
    });
    root.querySelectorAll('[data-accent]').forEach((btn) => btn.addEventListener('click', () => {
      savePrefs({ accent: btn.dataset.accent });
      syncSwatches();
      showContrast();
    }));
    root.querySelector('#pref-accent-custom').addEventListener('input', (e) => {
      if (!HEX_RE.test(e.target.value)) return;
      savePrefs({ accent: e.target.value.toUpperCase() });
      syncSwatches();
      showContrast();
    });
    root.querySelector('#prefs-export').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ format: 'aegis-prefs', version: 1, prefs, locale }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aegis-preferences.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    root.querySelector('#prefs-import').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        if (file.size > 64 * 1024) throw new Error(L('importTooLarge'));
        const data = JSON.parse(await file.text());
        if (!data || !/^[a-z]+-prefs$/.test(data.format)) throw new Error(L('importInvalid'));
        savePrefs(data.prefs);
        if (data.locale && normalizeLocale(data.locale) !== locale) await switchLocale(data.locale);
        else renderSettings();
        notify(L('importDone'), 'ok');
      } catch (err) {
        notify(err.message || L('importInvalid'), 'error');
      }
    });
    root.querySelector('#prefs-reset').addEventListener('click', () => {
      savePrefs({ ...PREF_DEFAULTS });
      renderSettings();
      notify(L('resetDone'), 'ok');
    });
    root.querySelectorAll('[data-locale]').forEach((btn) => btn.addEventListener('click', () => { switchLocale(btn.dataset.locale); }));
    const obsidian = root.querySelector('#settings-obsidian');
    if (typeof renderObsidianSettings === 'function') {
      Promise.resolve(renderObsidianSettings(obsidian)).catch((err) => { obsidian.innerHTML = errorCard(err); });
    } else {
      obsidian.hidden = true;
    }
  }

  const textsOf = (language) => (I18N[language] ? Promise.resolve(true) : new Promise((resolve) => {
    const script = document.createElement('script'); script.src = document.querySelector('script[data-app]').dataset[language === 'en' ? 'en' : 'fr'];
    script.onload = () => resolve(Boolean(I18N[language])); script.onerror = () => { script.remove(); resolve(false); };
    document.head.append(script);
  }));

  async function switchLocale(next) {
    const normalized = normalizeLocale(next);
    if (normalized === locale) return;
    if (!(await textsOf(normalized))) return notify(t('settings.languageUnavailable'), 'error');
    locale = normalized;
    document.documentElement.setAttribute('lang', normalized === 'en' ? 'en' : 'fr');
    try { localStorage.setItem('aegis_locale', normalized); } catch { /* stockage indisponible */ }
    syncDesktopLocale();
    applyStaticLabels();
    refreshHealth(); refreshSessionBadge(); // the state of the service, its notice and the name of the session are written in the language too
    await navigate(window.location.pathname, false);
    notify(t('settings.languageSaved', { lang: t(normalized === 'en' ? 'common.english' : 'common.french') }), 'ok');
  }

  function syncDesktopLocale() { window.aegisDesktop?.update({ locale: locale === 'en' ? 'en' : 'fr' }); }

  async function mountDesktopCard(host) {
    const desk = window.aegisDesktop;
    if (!desk || !host) return;
    const s = await desk.settings();
    if (!s) return;
    const up = s.updates; // null: a version run from the sources does not update itself
    const version = (v) => (v ? `${esc(v.commit)}${v.date ? ` · ${dateTimeFr(v.date)}` : ''}${v.title ? `<br><span class="t-micro">${esc(v.title)}</span>` : ''}` : '');
    const state = up && (up.pending ? 'ready' : up.status); const button = ([id, k, main]) => `<button type="button" class="c-btn c-btn--sm${main ? ' c-btn--primary' : ''}" data-desk="${id}">${t(`desktop.${k}`)}</button>`;
    host.innerHTML = panel(t('desktop.title'), `
      ${choiceGroup({ name: 'desk-intro', label: t('desktop.intro'), options: ['full', 'short', 'none'].map((v) => ({ value: v, label: t(`desktop.intro.${v}`) })), selected: s.intro })}
      ${choiceGroup({ name: 'desk-bg', label: t('desktop.background'), options: ['on', 'off'].map((v) => ({ value: v, label: t(`desktop.background.${v}`) })), selected: s.background ? 'on' : 'off' })}
      ${up ? choiceGroup({ name: 'desk-updates', label: t('desktop.updates'), options: ['on', 'off'].map((v) => ({ value: v, label: t(`desktop.updates.${v}`) })), selected: up.enabled ? 'on' : 'off' }) : ''}
      <dl class="c-kv" style="max-width:680px;"><dt>${t('desktop.folder')}</dt><dd style="overflow-wrap:anywhere;">${esc(s.workspace || '')}</dd><dt>${t('desktop.version')}</dt><dd>${esc(s.version)}${up?.current ? ` · ${version(up.current)}` : ''}</dd>${up ? `<dt>${t('desktop.update')}</dt><dd id="desk-update" role="status">${t(`desktop.update.${state}`)}${up.pending ? `<br>${version(up.pending)}` : up.checkedAt ? `<br><span class="t-micro">${t('desktop.checkedAt', { date: dateTimeFr(up.checkedAt) })}</span>` : ''}</dd>` : ''}</dl>
      ${up ? `<div class="c-list__row" style="justify-content:flex-start;">${[...(up.pending ? [['update-apply', 'updateApply', true]] : []), ...(state === 'signin' ? [['update-signin', 'updateSignin', true]] : []), ['update-check', 'updateCheck']].map(button).join('')}</div>` : ''}
      <div class="c-list__row" style="justify-content:flex-start;">${[['data', 'openFolder'], ['folder', 'changeFolder'], ['log', 'openLog'], ['quit', 'quit']].map(button).join('')}</div>`, { foot: t('desktop.note', desk.platform === 'darwin' ? { full: 'Ctrl Cmd F', quit: 'Cmd Q' } : { full: 'F11', quit: 'Ctrl Q' }) });
    host.onchange = async () => { await desk.update({ intro: choiceValue(host, 'desk-intro'), background: choiceValue(host, 'desk-bg') === 'on', ...(up ? { updates: choiceValue(host, 'desk-updates') === 'on' } : {}) }); notify(t('desktop.saved'), 'ok'); };
    host.querySelectorAll('[data-desk]').forEach((b) => b.addEventListener('click', async () => {
      const looking = ['update-check', 'update-signin'].includes(b.dataset.desk);
      if (looking) { b.disabled = true; document.getElementById('desk-update').textContent = t('desktop.update.checking'); }
      await desk.act(b.dataset.desk);
      if (looking && host.isConnected) await mountDesktopCard(host);
    }));
  }

  function applyStaticLabels() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))));
    document.title = t('app.title', { brand: config.brandName });
  }

  // ===== src/web/client/90-routes.js =====
  const ROUTES = [
    [/^\/$/, renderDashboard],
    [/^\/marche$/, renderMarket],
    [/^\/decisions$/, () => renderDecisions()],
    [/^\/decisions\/([^/]+)$/, (m) => renderDecision(decodeURIComponent(m[1]).toUpperCase())],
    [/^\/portefeuille$/, () => renderPortfolio()],
    [/^\/portefeuille\/exposition$/, () => renderPortfolio('exposure')],
    [/^\/simulation$/, () => renderPortfolio('orders')],
    [/^\/risque$/, () => renderRisk()],
    [/^\/risque\/resistance$/, () => renderRisk('stress')],
    [/^\/risque\/politique$/, () => renderRisk('policy')],
    [/^\/modeles$/, renderModels],
    [/^\/analyses$/, renderAnalyses],
    [/^\/analyses\/(.+)$/, (m) => renderCompany(decodeURIComponent(m[1]))],
    [/^\/previsions$/, renderPrevisions],
    [/^\/registre$/, renderRegistry],
    [/^\/recommandations$/, renderRecommendations],
    [/^\/strategies$/, renderStrategies],
    [/^\/calendrier$/, renderCalendar],
    [/^\/recherche$/, () => renderResearch()],
    [/^\/recherche\/([^/]+)$/, (m) => renderResearch(0, decodeURIComponent(m[1]))],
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
    [/^\/journal$/, () => renderJournal()],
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

  // ===== src/web/client/92-table-export.js =====
  let csvCorePromise = null;
  const loadCsvCore = () => {
    if (!csvCorePromise) csvCorePromise = import('/csv-core.js').catch((err) => { csvCorePromise = null; throw err; });
    return csvCorePromise;
  };

  function readCell(cell, cellText) {
    const raw = cell.dataset?.value; if (raw !== undefined) return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    const copy = cell.cloneNode(true);
    copy.querySelectorAll('button, input, select, textarea, svg, .c-table-tools, [data-export-skip]').forEach((el) => el.remove());
    copy.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    copy.querySelectorAll('p, div, li, .c-dash-price').forEach((el) => el.append('\n'));
    return cellText(copy.textContent);
  }

  function tableMatrix(table, cellText) {
    const headRows = table.tHead ? [...table.tHead.rows] : [];
    const headerCells = headRows.length ? [...headRows[headRows.length - 1].cells] : [];
    let header = headerCells.map((cell) => readCell(cell, cellText));
    const bodies = table.tBodies.length ? [...table.tBodies] : [table];
    const rows = [];
    for (const body of bodies) {
      for (const tr of body.rows) {
        if (tr.parentElement && tr.parentElement.tagName === 'THEAD') continue;
        const cells = [...tr.cells];
        if (cells.length === 1 && Number(cells[0].colSpan) > 1) continue; // empty-state row
        rows.push(cells.map((cell) => readCell(cell, cellText)));
      }
    }
    const width = Math.max(header.length, ...rows.map((r) => r.length), 0);
    const keep = [];
    for (let c = 0; c < width; c += 1) {
      if ((header[c] || '') !== '' || rows.some((r) => (r[c] ?? '') !== '')) keep.push(c);
    }
    header = header.length ? keep.map((c) => header[c] || '') : [];
    return { header, rows: rows.map((r) => keep.map((c) => r[c] ?? '')) };
  }

  function tableTitle(table) {
    const caption = table.caption && table.caption.textContent.trim();
    if (caption) return caption;
    const wrap = table.closest('.c-table-wrap');
    const label = wrap && wrap.getAttribute('aria-label');
    if (label && label !== t('common.scrollTable')) return label;
    const card = table.closest('section, .c-card, article');
    const heading = card && card.querySelector('h1, h2, h3');
    if (heading && heading.textContent.trim()) return heading.textContent.trim();
    const pageHeading = root.querySelector('h1');
    return pageHeading ? pageHeading.textContent.trim() : 'tableau';
  }

  async function exportTable(table, profile, button) {
    const status = button.parentElement.querySelector('[data-export-status]');
    try {
      const core = await loadCsvCore();
      const { header, rows } = tableMatrix(table, core.cellText);
      if (!rows.length) { if (status) status.textContent = t('export.empty'); return; }
      const body = core.toCsv(rows, { header, profile });
      const name = core.csvFilename([tableTitle(table)]).replace(/\.csv$/, profile === 'excel' ? '-excel.csv' : '.csv');
      const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      if (status) status.textContent = t('export.done', { n: rows.length, file: name });
    } catch (err) {
      if (status) status.textContent = t('export.failed', { message: err && err.message ? err.message : String(err) });
    }
  }

  function enhanceTables(scope) {
    scope.querySelectorAll('table.c-table:not([data-export-ready]):not([data-export="off"])').forEach((table) => {
      if (![...table.tBodies].some((body) => [...body.rows].some((row) => row.cells.length > 1))) return;
      table.setAttribute('data-export-ready', '');
      const anchor = table.closest('.c-table-wrap') || table;
      if (anchor.closest('[data-export="off"]')) return;
      const title = tableTitle(table);
      const tools = document.createElement('div');
      tools.className = 'c-table-tools';
      tools.innerHTML = `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-export-profile="csv" aria-label="${esc(t('export.aria', { name: title, format: 'CSV' }))}">${t('export.csv')}</button>`
        + `<button type="button" class="c-btn c-btn--ghost c-btn--sm" data-export-profile="excel" aria-label="${esc(t('export.aria', { name: title, format: 'Excel' }))}">${t('export.excel')}</button>`
        + '<span class="t-micro" role="status" aria-live="polite" data-export-status></span>';
      tools.querySelectorAll('[data-export-profile]').forEach((button) => {
        button.addEventListener('click', () => exportTable(table, button.dataset.exportProfile, button));
      });
      const head = table.closest('details') ? null : table.closest('.c-panel')?.querySelector('.c-panel__head');
      const title2 = anchor.previousElementSibling;
      if (head && !head.querySelector('.c-table-tools')) head.lastElementChild.before(tools);
      else if (title2?.tagName === 'H2') {
        const row = document.createElement('div');
        row.className = 'c-head-row';
        title2.before(row);
        row.append(title2, tools);
      } else anchor.before(tools);
    });
  }

  const smallScreen = typeof matchMedia === 'function' ? matchMedia('(max-width: 640px)') : null;
  const LONG_TEXT = 34;
  function stackTables(scope) {
    if (!smallScreen?.matches) return;
    scope.querySelectorAll('.c-table-wrap:not(.c-month-grid) > table.c-table:not(.c-table--cards):not(.c-dashboard-table)').forEach((table) => {
      const headings = table.tHead ? [...table.tHead.rows[table.tHead.rows.length - 1].cells].map((cell) => cell.textContent.trim()) : [];
      const wrap = table.parentElement;
      const columns = headings.length || Math.max(0, ...[...table.rows].map((row) => row.cells.length));
      if (columns < 3 || wrap.scrollWidth <= wrap.clientWidth + 1) return;
      table.classList.add('c-table--cards');
      const role = (elements, name) => [...elements].forEach((el) => { if (!el.hasAttribute('role')) el.setAttribute('role', name); });
      role([table], 'table'); role([table.tHead, ...table.tBodies].filter(Boolean), 'rowgroup'); role(table.rows, 'row'); role(table.querySelectorAll('thead th'), 'columnheader');
      for (const body of table.tBodies) for (const row of body.rows) [...row.cells].forEach((cell, i) => {
        role([cell], cell.tagName === 'TH' ? 'rowheader' : 'cell');
        if (row.cells.length !== columns) return; // a message over the whole width
        if (headings[i]) cell.dataset.label = headings[i];
        if (i === 0 || cell.textContent.trim().length > LONG_TEXT || cell.querySelector('button, input, a.c-btn')) cell.dataset.wide = '';
      });
    });
  }

  function tightenTables(scope) {
    if (smallScreen?.matches) return;
    const cut = [...scope.querySelectorAll('.c-table-wrap > table.c-table:not(.c-table--snug)')].filter(({ parentElement: wrap }) => wrap.clientWidth > 0 && wrap.scrollWidth > wrap.clientWidth + 1);
    cut.forEach((table) => table.classList.add('c-table--snug'));
  }

  const LISTS = { small: { first: 10, more: 50, screens: 2 }, wide: { first: 25, more: Infinity, screens: 3 } };
  const rowsShown = new Map(); // by list: a page that refreshes itself keeps what was unfolded
  const shortened = new WeakMap(); // table -> its last row and its button, to see that the content was replaced
  function shortenTables(scope) {
    const size = smallScreen?.matches ? 'small' : 'wide'; const { first, more: step, screens } = LISTS[size];
    [...scope.querySelectorAll('table.c-table')].forEach((table, index) => {
      const rows = [...table.tBodies].flatMap((body) => [...body.rows]); const before = shortened.get(table);
      if (before && before.last === rows.at(-1) && before.size === size) return;
      if (before) { before.more.remove(); shortened.delete(table); for (const row of rows) row.removeAttribute('data-rest'); }
      if (rows.length <= first + 2 || table.getBoundingClientRect().height <= screens * window.innerHeight) return;
      const list = `${location.pathname} ${index}`; const more = document.createElement('button');
      more.type = 'button'; more.className = 'c-btn c-btn--ghost c-table-more'; more.setAttribute('data-more-rows', '');
      const show = (count) => {
        rows.forEach((row, i) => row.toggleAttribute('data-rest', i >= count)); more.hidden = count >= rows.length;
        more.textContent = t('table.more', { n: Math.min(step, rows.length - count), shown: count, total: rows.length });
      };
      let count = Math.min(Math.max(rowsShown.get(list) ?? 0, first), rows.length); show(count);
      more.addEventListener('click', () => {
        const next = rows[count]; count = Math.min(count + step, rows.length); rowsShown.set(list, count); show(count);
        next.tabIndex = -1; next.focus({ preventScroll: true }); // the keyboard and the screen reader go on from the first new row
      });
      (table.closest('.c-table-wrap') || table).after(more); shortened.set(table, { last: rows.at(-1), more, size });
    });
  }

  let enhanceScheduled = false;
  const fitTables = () => { stackTables(root); shortenTables(root); tightenTables(root); };
  const scheduleFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
  if (root && typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (enhanceScheduled) return;
      enhanceScheduled = true;
      scheduleFrame(() => { enhanceScheduled = false; enhanceTables(root); fitTables(); });
    }).observe(root, { childList: true, subtree: true });
    smallScreen?.addEventListener?.('change', fitTables); // a phone that is turned, a window made narrower
    let resizing = false; addEventListener('resize', () => { if (resizing) return; resizing = true; scheduleFrame(() => { resizing = false; tightenTables(root); }); });
    root.addEventListener('toggle', fitTables, true); // a closed section has no width: its table is measured when it opens
  }

  // ===== src/web/client/94-keep-focus.js =====
  const focusMarks = (e) => [e.id && `#${e.id}`, `${e.name || ''}|${JSON.stringify({ ...e.dataset })}|${e.getAttribute('href') || ''}|${e.getAttribute('aria-label') || e.textContent.trim().replace(/[\d\s.,]+/g, ' ')}`, `${e.name || ''}|${JSON.stringify({ ...e.dataset })}`]
    .map((mark, i) => (i === 2 && mark === '|{}' ? null : mark));
  let held = null;
  const sameAsHeld = () => {
    const all = [...root.querySelectorAll(held.tag)].filter((e) => !e.disabled && e.checkVisibility?.() !== false);
    for (const [i, mark] of held.marks.entries()) {
      const found = mark ? all.filter((e) => focusMarks(e)[i] === mark) : [];
      if (found.length) return found[Math.min(held.rank[i], found.length - 1)];
    }
    return null;
  };
  function giveFocusBack(last) {
    if (!held || (document.activeElement && document.activeElement !== document.body)) return;
    if (held.element.isConnected && !held.element.disabled) { held.element.focus({ preventScroll: true }); return; }
    if (held.element.isConnected && !last) return; // busy: it comes back when the work is done
    const field = /^(INPUT|TEXTAREA)$/.test(held.tag) && window.matchMedia?.('(hover: none)').matches;
    const same = held.path === window.location.pathname && !field ? sameAsHeld() : null;
    if (same) same.focus({ preventScroll: true }); else if (last) { root.focus({ preventScroll: true }); held = null; }
  }
  if (typeof MutationObserver === 'function') {
    let quiet = null;
    root.addEventListener('focusin', ({ target }) => {
      if (target === root) return;
      const marks = focusMarks(target); const peers = [...root.querySelectorAll(target.tagName)];
      held = { element: target, tag: target.tagName, path: window.location.pathname, marks, rank: marks.map((mark, i) => (mark ? peers.filter((e) => focusMarks(e)[i] === mark).indexOf(target) : 0)) };
    });
    document.addEventListener('pointerdown', ({ target }) => { if (held && !held.element.contains(target)) held = null; }, true);
    document.addEventListener('focusin', ({ target }) => { if (!root.contains(target)) held = null; });
    new MutationObserver(() => {
      if (!held) return;
      giveFocusBack(false); clearTimeout(quiet);
      if (held && document.activeElement === document.body) quiet = setTimeout(() => { if (!root.querySelector('.c-skel, [aria-busy="true"]')) giveFocusBack(true); }, 400);
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  }
  // ===== src/web/client/95-navigation.js =====
  async function navigate(pathname, push = true) {
    navigationId += 1;
    const mine = navigationId;
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (push && window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    const owner = navLinks.map((a) => a.getAttribute('href')).filter((h) => (h === '/' ? clean === '/' : clean === h || clean.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0];
    navLinks.forEach((a) => {
      const href = a.getAttribute('href');
      const active = href === owner;
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    navGroups.forEach((group) => {
      const active = Boolean(group.querySelector('[aria-current="page"]'));
      group.classList.toggle('is-active', active);
      if (active && clean !== '/') setGroupOpen(group, true);
    });
    updateCrumb(clean);
    updateTitle(clean);
    setDrawer(false);
    disposeCharts();
    const match = ROUTES.map(([re, fn]) => [re.exec(clean), fn]).find(([m]) => m);
    root.innerHTML = skeleton();
    hideSplash();
    try {
      if (match) await match[1](match[0]);
      else renderNotFound();
    } catch (err) {
      const title = navLinks.find((link) => link.getAttribute('href') === owner)?.textContent || '';
      if (mine === navigationId) root.innerHTML = err?.status === 401 ? authGate(esc(title), t('cc.private')) : errorCard(err);
    }
    if (mine !== navigationId) return;
    updateTitle(clean);
    document.documentElement.setAttribute('data-ready', '1');
  }

  function hideSplash() {
    const splash = document.getElementById('app-splash');
    if (!splash) return;
    splash.setAttribute('aria-hidden', 'true');
    splash.classList.add('is-hidden');
    setTimeout(() => { splash.hidden = true; }, 240);
  }

  async function refreshAlertsBadge(scopes) {
    const link = document.getElementById('nav-alerts-link');
    if (!link) return;
    const base = t('nav.alerts');
    const canRead = Array.isArray(scopes) && (scopes.includes('read:data') || scopes.includes('admin:jobs'));
    let unread = 0;
    if (canRead) {
      try { unread = (await api('/api/v1/alerts/events?unread=1&limit=1', { background: true })).unread || 0; } catch { unread = 0; }
    }
    link.textContent = unread > 0 ? `${base} (${unread})` : base;
    if (unread > 0) link.setAttribute('aria-label', t('nav.alertsUnread', { n: unread }));
    else link.removeAttribute('aria-label');
  }

  async function refreshSessionBadge() {
    const badge = document.getElementById('session-badge');
    if (!badge) return;
    try {
      const me = await api('/api/v1/auth/me', { background: true });
      badge.textContent = me.authenticated ? t('common.sessionNamed', { name: me.principal.name }) : t('common.notConnected');
      badge.className = `c-session${me.authenticated ? ' is-on' : ''}`;
      refreshAlertsBadge(me.authenticated ? (me.principal.scopes || []) : null);
    } catch {
      badge.textContent = t('common.unknownSession');
    }
  }

  const navGroups = [...document.querySelectorAll('.c-nav__group')];

  const NAV_KEY = 'aegis_nav_open';
  const navToggle = (group) => group.querySelector('.c-nav__toggle');
  function setGroupOpen(group, open) {
    navGroups.forEach((g) => {
      const on = g === group ? open : open ? false : g.classList.contains('is-open');
      g.classList.toggle('is-open', on);
      const toggle = navToggle(g);
      if (toggle) toggle.setAttribute('aria-expanded', String(on));
    });
    try { window.localStorage.setItem(NAV_KEY, open ? group.id : ''); } catch { /* sans stockage */ }
  }
  navGroups.forEach((group) => {
    const toggle = navToggle(group);
    if (toggle) toggle.addEventListener('click', () => setGroupOpen(group, !group.classList.contains('is-open')));
  });
  const mainNav = document.getElementById('main-nav');
  if (mainNav) mainNav.addEventListener('keydown', (e) => {
    const visible = navGroups.flatMap((g) => [navToggle(g), ...(g.classList.contains('is-open') ? g.querySelectorAll('a') : [])]);
    const i = visible.indexOf(document.activeElement);
    if (i < 0) return;
    const group = visible[i].closest('.c-nav__group');
    const target = { ArrowDown: visible[i + 1], ArrowUp: visible[i - 1], Home: visible[0], End: visible.at(-1) }[e.key];
    if (target) target.focus();
    else if (e.key === 'ArrowRight' && !group.classList.contains('is-open')) setGroupOpen(group, true);
    else if (e.key === 'ArrowLeft' && group.classList.contains('is-open')) { setGroupOpen(group, false); navToggle(group).focus(); }
    else return;
    e.preventDefault();
  });

  const lastPart = (link, pathname) => {
    if (!link || pathname === link.getAttribute('href')) return '';
    const raw = pathname.split('/').at(-1);
    try { return decodeURIComponent(raw); } catch { return raw; }
  };

  function updateCrumb(pathname) {
    const crumb = document.getElementById('crumb');
    const link = navLinks.find((a) => a.getAttribute('aria-current') === 'page');
    const group = navGroups.find((g) => g.classList.contains('is-active'));
    if (!crumb) return;
    const tail = lastPart(link, pathname);
    crumb.innerHTML = [group && navToggle(group)?.textContent, link?.textContent, tail].filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join('');
  }

  function updateTitle(pathname) {
    const link = navLinks.find((a) => a.getAttribute('aria-current') === 'page');
    const name = link ? [lastPart(link, pathname), link.dataset.i18n ? t(link.dataset.i18n) : link.textContent].filter(Boolean).join(' · ') : root.querySelector('h1')?.textContent.trim();
    document.title = name && pathname !== '/' ? `${name} — ${config.brandName}` : t('app.title', { brand: config.brandName });
  }

  const burger = document.getElementById('nav-burger');
  const side = document.getElementById('app-side');
  function setDrawer(open) {
    if (!burger || !side) return;
    side.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
  }
  if (burger) burger.addEventListener('click', () => setDrawer(burger.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k') { e.preventDefault(); openFinder(); }
  });

  const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let known = null;
  async function knownCompanies() {
    if (known && Date.now() - known.at < 300_000) return known.list;
    const list = []; for (let more = true; more && list.length < 5_000;) { const { companies, pagination } = await api(`/api/v1/companies?order=followed&limit=500&offset=${list.length}`, { background: true }); list.push(...companies); more = pagination.has_more && companies.length > 0; }
    known = { at: Date.now(), list: list.map(({ ticker, name }) => ({ ticker, name, search: [plain(ticker), plain(name)] })) }; return known.list;
  }
  const rankOf = ({ search: [ticker, name] }, q) => (ticker === q || ticker.split('.')[0] === q ? 0 : name.startsWith(q) ? 1 : ticker.startsWith(q) ? 2 : name.includes(q) ? 3 : 4);
  function openFinder() {
    if (document.querySelector('.c-finder')) return;
    const pages = navGroups.flatMap((g) => [...g.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), label: a.textContent, group: navToggle(g).textContent })));
    const dialog = document.createElement('dialog');
    dialog.className = 'c-dialog c-finder';
    dialog.setAttribute('aria-label', t('nav.find'));
    dialog.innerHTML = `<input type="text" role="combobox" aria-expanded="true" aria-controls="finder-list" aria-label="${t('nav.find')}" placeholder="${t('nav.findHint')}" autocomplete="off" spellcheck="false"><ul id="finder-list" role="listbox"></ul>`;
    document.body.appendChild(dialog);
    const input = dialog.querySelector('input'); const list = dialog.querySelector('ul');
    let hits = []; let at = 0; let companies = known?.list ?? [];
    const ready = knownCompanies().then((list) => { companies = list; if (dialog.open) draw(); }).catch(() => { /* the pages are still found */ });
    const draw = () => {
      const q = plain(input.value).trim();
      const found = pages.filter((p) => !q || plain(`${p.group} ${p.label}`).includes(q)); const begins = (p) => plain(p.label).startsWith(q);
      const stocks = q.length < 2 ? [] : companies.map((c) => ({ ...c, rank: rankOf(c, q) })).filter((c) => c.rank < 4).sort((a, b) => a.rank - b.rank).slice(0, 8).map((c) => ({ href: `/analyses/${encodeURIComponent(c.ticker)}`, label: `${c.ticker} — ${c.name}`, group: t('nav.findTicker') }));
      hits = [...found.filter(begins), ...stocks, ...found.filter((p) => !begins(p))];
      at = 0; mark();
    };
    const mark = () => {
      list.innerHTML = hits.length ? hits.map((p, i) => `<li role="option" id="finder-${i}" aria-selected="${i === at}" data-href="${esc(p.href)}"><span>${esc(p.label)}</span><small>${esc(p.group)}</small></li>`).join('') : `<li class="is-empty">${t('nav.findNone')}</li>`;
      input.setAttribute('aria-activedescendant', hits.length ? `finder-${at}` : '');
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    };
    const go = (href) => { dialog.close(); if (href) navigate(href); };
    input.addEventListener('input', draw);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length); mark(); }
      if (e.key === 'Enter') { e.preventDefault(); ready.then(() => go(hits[at]?.href)); }
    });
    dialog.addEventListener('click', (e) => { const li = e.target.closest('[data-href]'); if (li) go(li.dataset.href); else if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => dialog.remove());
    draw();
    dialog.showModal();
  }
  const finderButton = document.getElementById('nav-find');
  if (finderButton) finderButton.addEventListener('click', openFinder);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
  window.addEventListener('popstate', () => navigate(window.location.pathname, false));

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }
  applyPreferences();
  applyStaticLabels();

  if (typeof document.addEventListener === 'function') {
    let tiltedCard = null;
    const resetTilt = (card) => {
      if (card) card.style.transform = '';
      if (tiltedCard && tiltedCard !== card) tiltedCard = null;
    };
    let tiltFrame = 0;
    let lastPointer = null;
    document.addEventListener('pointermove', (ev) => {
      lastPointer = ev;
      if (tiltFrame || typeof requestAnimationFrame !== 'function') return;
      tiltFrame = requestAnimationFrame(() => { tiltFrame = 0; tiltAt(lastPointer); });
    });
    const tiltAt = (e) => {
      if (prefs.cardTilt !== 'on' || reducedMotionWanted()) {
        resetTilt(tiltedCard);
        return;
      }
      const card = e.target && e.target.closest ? e.target.closest('.c-card') : null;
      const staticCard = card && (card.classList.contains('c-login__card') || card.closest('[data-motion="off"]'));
      if (!card || staticCard) {
        resetTilt(tiltedCard);
        return;
      }
      if (card !== tiltedCard) {
        resetTilt(tiltedCard);
        tiltedCard = card;
      }
      const r = card.getBoundingClientRect();
      if (r.width && r.height) {
        const dx = (e.clientX - r.left) / r.width - 0.5;
        const dy = (e.clientY - r.top) / r.height - 0.5;
        card.style.transform = `perspective(900px) rotateY(${(dx * 4).toFixed(2)}deg) rotateX(${(-dy * 4).toFixed(2)}deg) translateY(-3px)`;
      }
    };
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.c-card').forEach((card) => { card.style.transform = ''; });
      tiltedCard = null;
    }, true);
  }

  try {
    const remembered = navGroups.find((g) => g.id === window.localStorage.getItem(NAV_KEY));
    if (remembered && !navGroups.some((g) => g.classList.contains('is-open'))) setGroupOpen(remembered, true);
  } catch { /* sans stockage */ }
  refreshSessionBadge();
  refreshHealth();
  syncDesktopLocale();
  const startRoute = config.initialRoute || window.location.pathname;
  navigate(startRoute === '/' && prefs.home !== '/' ? prefs.home : startRoute, startRoute === '/' && prefs.home !== '/');
})();
