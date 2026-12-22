/**
 * Séquence de lancement AEGIS — Canvas 2D, ligne de temps déterministe, aucune bibliothèque.
 *
 * Récit : un marché de chandeliers se déploie en perspective ; il se retire ; il n'en reste qu'un, que deux flancs
 * viennent protéger. C'est le symbole. À la fin, il rejoint sa place exacte dans l'en-tête de l'interface.
 *
 * La scène ne dépend de rien : elle tourne dans son propre processus de rendu pendant que le serveur démarre.
 * Les étapes affichées viennent uniquement des messages du processus principal, jamais d'une minuterie.
 */
(() => {
  const { colors, wordmark } = window.AEGIS_BRAND;
  const bridge = window.aegisLaunch || { on() {}, send() {} };
  const canvas = document.getElementById('scene'); const g = canvas.getContext('2d', { alpha: true });
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const say = (fr, en) => (query.get('lang') === 'fr' ? fr : en);
  document.documentElement.lang = say('fr', 'en'); $('boot').setAttribute('aria-label', say('Démarrage d’AEGIS', 'Starting AEGIS'));
  const mode = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : (query.get('intro') || 'full');

  // --- Mathématiques ------------------------------------------------------------------------------------------
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const mix = (a, b, k) => a + (b - a) * k;
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const outQuint = (k) => 1 - (1 - k) ** 5; const outCubic = (k) => 1 - (1 - k) ** 3;
  const inOut = (k) => (k < 0.5 ? 8 * k ** 4 : 1 - ((-2 * k + 2) ** 4) / 2);
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const BODY = rgb(colors.body); const GREEN = rgb(colors.keel); const RED = [193, 78, 72]; const NIGHT = [5, 7, 6];
  const shade = (c, k) => `rgb(${c.map((v, i) => Math.round(mix(NIGHT[i], v, Math.max(0, k)))).join(',')})`;

  // --- Ligne de temps (secondes) --------------------------------------------------------------------------------
  const FULL = { grid: 0.12, market: 0.35, collapse: 2.05, focus: 2.15, flanks: 2.5, sweep: 3.1, word: 3.0, steps: 3.35, hold: 4.1 };
  const SHORT = { grid: -9, market: -9, collapse: -9, focus: -9, flanks: 0.05, sweep: 0.6, word: 0.45, steps: 0.7, hold: 1.15 };
  const T = mode === 'full' ? FULL : SHORT;

  // --- Marché abstrait : marche aléatoire fixe, purement graphique ------------------------------------------------
  const HALF = 34;
  function series(seed, drift) {
    let a = seed; const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
    const out = []; let p = 0;
    for (let i = -HALF; i <= HALF; i += 1) {
      const open = p; const move = (rnd() - 0.5 + drift) * 27; p += move; const hi = Math.max(open, p) + rnd() ** 2 * 15; const lo = Math.min(open, p) - rnd() ** 2 * 15;
      out.push({ i, open, close: p, hi, lo });
    }
    const mid = out[HALF]; const base = (mid.open + mid.close) / 2;
    return out.map((c) => ({ ...c, open: c.open - base, close: c.close - base, hi: c.hi - base, lo: c.lo - base }));
  }
  const front = series(7349, 0.045);
  // Le chandelier central est celui du symbole : haussier par construction.
  Object.assign(front[HALF], { open: -9, close: 12, hi: 21, lo: -21 });
  const layers = [{ data: series(911, 0.02), z: 300, y: -58, a: 0.34 }, { data: series(5077, 0.03), z: 150, y: 44, a: 0.5 }, { data: front, z: 0, y: 0, a: 1 }];

  // --- Caméra ----------------------------------------------------------------------------------------------------
  let W = 0; let H = 0; let S = 1; let cx = 0; let cy = 0; let yaw = 0; let zoom = 1;
  const DIST = 430;
  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = innerWidth; H = innerHeight; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = Math.min(W * 0.5, H, 1300) * 0.0036; cx = W / 2;
  }
  const project = (x, y, z) => { const c = Math.cos(yaw); const s = Math.sin(yaw); const X = x * c + z * s; const Z = z * c - x * s; const f = DIST / Math.max(40, DIST + Z); return [cx + X * f * S * zoom, cy - y * f * S * zoom, f]; };
  function face(points, fill, alpha = 1) {
    if (alpha <= 0.004) return;
    g.globalAlpha = alpha; g.fillStyle = fill; g.beginPath(); points.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill();
  }
  function line(a, b, alpha, width = 1, color = '#C4D4CB') { if (alpha <= 0.004) return; g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }

  /** Volume d'un prisme vertical : face avant et tranche visible, éclairées par une source fixe en haut à gauche. */
  function prism(poly, z, depth, color, light, alpha) {
    const near = poly.map(([x, y]) => project(x, y, z)); const far = poly.map(([x, y]) => project(x, y, z + depth));
    for (let i = 0; i < poly.length; i += 1) {
      const j = (i + 1) % poly.length; const quad = [near[i], near[j], far[j], far[i]];
      const area = (quad[1][0] - quad[0][0]) * (quad[2][1] - quad[0][1]) - (quad[1][1] - quad[0][1]) * (quad[2][0] - quad[0][0]);
      if (area > 0) continue;
      const dy = Math.abs(poly[j][0] - poly[i][0]) > Math.abs(poly[j][1] - poly[i][1]) ? 0.5 : 0.3;
      face(quad, shade(color, light * dy), alpha);
    }
    face(near, shade(color, light), alpha);
    return near;
  }
  const rect = (x0, x1, y0, y1) => [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];

  // --- Scènes ----------------------------------------------------------------------------------------------------
  function drawGrid(t) {
    const out = 1 - outCubic(seg(t, T.collapse, T.collapse + 0.75));
    if (t < T.grid || out <= 0) return;
    for (let k = -3; k <= 3; k += 1) {
      const grow = outQuint(seg(t, T.grid + Math.abs(k) * 0.05, T.grid + 1.1 + Math.abs(k) * 0.05)) * out;
      const y = k * 34; const x = 420 * grow;
      line(project(-x, y, 0), project(x, y, 0), k ? 0.16 : 0.3);
      if (k % 3 === 0) line(project(-x, y, 330), project(x, y, 330), 0.09);
    }
    for (let k = -6; k <= 6; k += 1) {
      const grow = outQuint(seg(t, T.grid + 0.25 + Math.abs(k) * 0.035, T.grid + 1.2 + Math.abs(k) * 0.035)) * out;
      line(project(k * 60, -102 * grow, 0), project(k * 60, 102 * grow, 0), 0.09);
      line(project(k * 60, -102, 0), project(k * 60, -102, 330 * grow), 0.085 * out);
    }
  }

  function drawMarket(t) {
    if (t < T.market) return;
    for (const { data, z, y, a } of layers) {
      for (const c of data) {
        const isCore = z === 0 && c.i === 0; if (isCore) continue;
        const born = T.market + (c.i + HALF) / (2 * HALF) * 1.05 + z * 0.0006;
        const rise = outCubic(seg(t, born, born + 0.4));
        const leave = outCubic(seg(t, T.collapse + (1 - Math.abs(c.i) / HALF) * 0.38, T.collapse + 0.45 + (1 - Math.abs(c.i) / HALF) * 0.38));
        const alpha = a * rise * (1 - leave); if (alpha <= 0.01) continue;
        const k = rise * (1 - leave * 0.9); const mid = (c.open + c.close) / 2 + y; const x = c.i * 11.5 * (1 - leave * 0.12);
        const up = c.close >= c.open; const color = up ? GREEN : RED; const half = Math.max(0.9, Math.abs(c.close - c.open) / 2) * k;
        const fade = alpha * (0.55 + 0.4 * (1 - Math.abs(c.i) / HALF));
        line(project(x, mid + (c.hi + y - mid) * k, z), project(x, mid + (c.lo + y - mid) * k, z), fade * 0.9, Math.max(0.7, S * zoom * 0.7), up ? '#2FAE78' : '#C14E48');
        prism(rect(x - 3.7, x + 3.7, mid - half, mid + half), z - 3, 7, color, 0.86, fade);
      }
    }
  }

  /** Chandelier central : du chandelier de marché (petit) au chandelier du symbole (tracé exact de la marque). */
  function drawCore(t) {
    const born = mode === 'full' ? T.market + 0.53 : T.flanks - 0.2;
    const rise = outCubic(seg(t, born, born + 0.45)); if (rise <= 0) return;
    const k = mode === 'full' ? inOut(seg(t, T.focus, T.focus + 0.85)) : 1; const m = (a, b) => mix(a, b, k);
    const wick = m(0.6, 2); const body = m(3.7, 6.5);
    const top = m(21, 29) * rise; const bottom = m(-21, -29) * rise; const y1 = m(12, 19) * rise; const y0 = m(-9, -13) * rise;
    const light = 0.94 + 0.06 * k;
    prism(rect(-wick, wick, bottom, top), m(-0.5, 1), m(1.4, 4), GREEN, light, 1);
    prism(rect(-body, body, y0, y1), m(-3, 0), m(7, 6), GREEN, light, 1);
  }

  function drawFlanks(t) {
    const k = outQuint(seg(t, T.flanks, T.flanks + 0.85)); if (k <= 0) return;
    const alpha = seg(t, T.flanks, T.flanks + 0.22);
    for (const side of [-1, 1]) {
      const turn = (1 - k) * 1.25; const c = Math.cos(turn); const s = Math.sin(turn); const slide = (1 - k) * 40;
      // Pivot sur l'arête intérieure : le flanc se referme comme un volet.
      const place = ([x, y]) => { const d = Math.abs(x) - 9.5; return [side * (9.5 + slide + d * c), y, -d * s * 1.1]; };
      const poly = [[9.5, 24], [25, 17], [25, -5.5], [9.5, -21]].map(([x, y]) => [x * side, y]);
      const pts = poly.map(place); const near = pts.map(([x, y, z]) => project(x, y, z)); const far = pts.map(([x, y, z]) => project(x, y, z + 6));
      const inner = [near[0], near[3], far[3], far[0]]; if (k < 0.995) face(inner, shade(BODY, 0.28), alpha);
      const outer = [near[1], near[2], far[2], far[1]]; if (k < 0.995) face(outer, shade(BODY, 0.2), alpha);
      const light = mix(side < 0 ? 0.3 : 0.16, 1, k ** 1.6);
      face(near, shade(BODY, light), alpha);
      const p = seg(t, T.sweep, T.sweep + 0.75);
      if (p > 0 && p < 1) {
        // Un reflet unique descend le long des faces quand la pièce se verrouille.
        g.save(); g.beginPath(); near.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); g.clip();
        const y = mix(cy - 40 * S * zoom, cy + 40 * S * zoom, inOut(p)); const band = 10 * S * zoom; const grad = g.createLinearGradient(0, y - band, 0, y + band);
        grad.addColorStop(0, 'rgba(5,7,6,0)'); grad.addColorStop(0.5, 'rgba(5,7,6,.34)'); grad.addColorStop(1, 'rgba(5,7,6,0)');
        g.globalAlpha = 1; g.fillStyle = grad; g.fillRect(0, y - band, W, band * 2); g.restore();
      }
    }
  }

  const glyphs = wordmark.glyphs.map((x) => ({ x: x.x, path: new Path2D(x.d) }));
  const wordScale = () => S * 0.72; const wordTop = () => baseY() + 54 * S;
  const baseY = () => H * 0.5 - 52 * S;
  function drawWord(t, alpha = 1) {
    const s = wordScale(); const left = W / 2 - wordmark.width * s / 2; const y = wordTop() + 27 * s;
    glyphs.forEach((q, i) => {
      const k = outQuint(seg(t, T.word + i * 0.06, T.word + 0.7 + i * 0.06)); if (k <= 0) return;
      g.save(); g.beginPath(); g.rect(0, y - 31 * s, W, 33 * s); g.clip();
      g.translate(left, y + (1 - k) * 30 * s); g.scale(s, s); g.globalAlpha = k * alpha; g.fillStyle = colors.body; g.fill(q.path); g.restore();
    });
  }

  // --- Sortie : le symbole rejoint l'en-tête, le noir se retire --------------------------------------------------------
  let target = null; let exitAt = null; let seekTime = null;
  function frame(t, exit) {
    g.globalAlpha = 1; g.clearRect(0, 0, W, H);
    const veil = 1 - inOut(seg(exit, 0.16, 0.72));
    g.fillStyle = `rgba(${NIGHT.join(',')},${veil})`; g.fillRect(0, 0, W, H);
    const full = mode === 'full'; const swing = full ? 1 - inOut(seg(t, 0.2, 2.75)) : 0;
    yaw = -0.72 * swing + (full ? 0.02 * Math.sin(t * 0.8) * (1 - seg(t, 2.2, 2.9)) : 0);
    zoom = full ? mix(1.5, 1.08, outCubic(seg(t, 0, 1.6))) * mix(1, 1.315, inOut(seg(t, T.focus, T.focus + 0.95))) : 1.42;
    cx = W / 2; cy = mix(H * 0.5, baseY(), full ? inOut(seg(t, T.word - 0.35, T.word + 0.45)) : 1);
    if (exit > 0 && target) {
      const k = inOut(seg(exit, 0, 0.62)); const end = target.size / 64;
      zoom = Math.exp(mix(Math.log(zoom * S), Math.log(end), k)) / S;
      cx = mix(cx, target.x + target.size / 2, k); cy = mix(cy, target.y + target.size / 2, k);
    }
    if (full && t < T.collapse + 1) { drawGrid(t); drawMarket(t); }
    const last = target ? 1 : 1 - seg(exit, 0.1, 0.5);
    g.save(); if (last < 1) { g.globalAlpha = last; }
    if (last > 0) { drawCore(t); drawFlanks(t); }
    g.restore();
    const text = 1 - seg(exit, 0, 0.2); if (text > 0) drawWord(t, text);
    const d = $('descriptor'); d.style.top = `${wordTop() + 27 * wordScale() + 9 * S}px`; d.style.opacity = String(outCubic(seg(t, T.word + 0.45, T.word + 1)) * text);
    $('boot').style.opacity = String(seg(t, T.steps, T.steps + 0.3) * text);
  }

  // --- Étapes réelles ------------------------------------------------------------------------------------------------
  const STEPS = [
    ['window', 'Fenêtre', 'Window'],
    ['database', 'Infrastructure de données', 'Data infrastructure'],
    ['memory', 'Mémoire Obsidian', 'Obsidian memory'],
    ['sources', 'Sources de marché', 'Market sources'],
    ['analysis', 'Intelligence financière', 'Financial intelligence'],
    ['risk', 'Risque et portefeuille simulé', 'Risk and simulated portfolio'],
    ['server', 'Service local', 'Local service'],
    ['interface', 'Interface', 'Interface'],
  ];
  const DETAIL = {
    database: (d) => (d.migrations_applied ? `${d.migrations_applied} ${say('migration(s) appliquée(s)', 'migration(s) applied')}` : say('schéma à jour', 'schema up to date')),
    memory: (d) => (d.mode === 'rest' ? say('API Obsidian', 'Obsidian API') : say('dossier local', 'local folder')),
    sources: (d) => (d.live ? `${d.configured} ${say('configurées', 'configured')}` : say('collecte désactivée', 'collection disabled')),
    analysis: (d) => `${d.modules} modules`,
    risk: (d) => (d.protection === 'shutdown' ? say('arrêt d’urgence actif', 'emergency stop active') : d.protection === 'suspended' ? say('simulation suspendue', 'simulation suspended') : d.portfolio ? `${say('politique', 'policy')} v${d.policy_version}` : say('aucun portefeuille', 'no portfolio')),
    server: (d) => (d.existing ? say('instance déjà active', 'already running') : `port ${d.port}`),
  };
  const done = new Map(); let shown = 0;
  $('steps').innerHTML = STEPS.map(([id, fr, en]) => `<li data-step="${id}"><i></i><span>${say(fr, en)}</span><span></span></li>`).join('');
  function drawSteps(t) {
    // Une étape n'est cochée que si son message est arrivé ; l'affichage suit l'ordre et peut seulement être en retard.
    while (shown < STEPS.length && done.has(STEPS[shown][0]) && t > T.steps + 0.1 + shown * 0.055) {
      const [id] = STEPS[shown]; const li = $('steps').children[shown]; const d = done.get(id);
      li.className = 'is-done'; li.lastElementChild.textContent = d.existing && id !== 'server' ? '' : DETAIL[id] ? DETAIL[id](d) : ''; shown += 1;
    }
    const next = $('steps').children[shown]; if (next && next.className !== 'is-active') next.className = 'is-active';
  }

  // --- Boucle --------------------------------------------------------------------------------------------------------
  let start = null; let frames = 0; let worst = 0; let previous = null; let stopped = false; let ready = false; let skip = false; let reported = false; let paused = false;
  function tick(now) {
    if (stopped) return;
    if (start === null) start = now;
    // Poste très chargé : une image retardée ne fait pas sauter la séquence (principe du `lagSmoothing` de GSAP).
    if (previous !== null) { const gap = now - previous; worst = Math.max(worst, gap); if (gap > 150) { start += gap - 33; if (exitAt !== null) exitAt += gap - 33; } }
    previous = now; frames += 1;
    // Une question ou une panne interrompt la séquence : l'écran devient calme, rien ne bouge derrière le message.
    if (paused) { g.globalAlpha = 1; g.clearRect(0, 0, W, H); g.fillStyle = `rgb(${NIGHT.join(',')})`; g.fillRect(0, 0, W, H); document.body.classList.add('is-paused'); start = null; previous = null; requestAnimationFrame(tick); return; }
    let t = (now - start) / 1000;
    if (mode === 'none') t = 99;
    if (ready && exitAt === null && (t >= T.hold || skip)) exitAt = now;
    const exit = exitAt === null ? 0 : (now - exitAt) / 1000;
    frame(exitAt !== null && skip ? Math.max(t, T.hold) : t, mode === 'none' && exitAt !== null ? 1 : exit); drawSteps(t);
    if (!reported) { reported = true; bridge.send('first-frame'); }
    if (exitAt !== null && (exit > 0.8 || mode === 'none')) { stopped = true; bridge.send('done', { frames, seconds: (now - start) / 1000, worst_ms: worst }); return; }
    requestAnimationFrame(tick);
  }
  addEventListener('resize', () => { resize(); if (seekTime !== null) frame(seekTime, 0); });
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, (e) => { if ($('notice').hidden && !(e.target instanceof HTMLButtonElement)) skip = true; });

  function notice({ title, body, detail = '', actions = [] }) {
    $('notice-title').textContent = title; $('notice-body').textContent = body;
    $('notice-detail').textContent = detail; $('notice-detail').hidden = !detail;
    $('notice-actions').replaceChildren(...actions.map((a, i) => { const b = document.createElement('button'); b.textContent = a.label; if (!i) b.className = 'is-main'; b.addEventListener('click', () => { if (a.keep !== true) { $('notice').hidden = true; paused = false; document.body.classList.remove('is-paused'); } bridge.send('action', { id: a.id }); }); return b; }));
    $('notice').hidden = false; paused = true; $('notice-actions').firstElementChild?.focus();
  }
  bridge.on((m) => {
    if (m.type === 'step') done.set(m.id, m.detail || {});
    if (m.type === 'reset') { done.clear(); done.set('window', {}); shown = 0; [...$('steps').children].forEach((li) => { li.className = ''; li.lastElementChild.textContent = ''; }); $('note').textContent = ''; }
    if (m.type === 'note') $('note').textContent = m.text;
    if (m.type === 'notice') notice(m);
    if (m.type === 'ready') { target = m.logo || null; ready = true; }
  });

  resize();
  if (query.has('seek')) {
    // Image fixe à un instant donné : contrôle visuel reproductible.
    seekTime = Number(query.get('seek')); STEPS.forEach(([id]) => done.set(id, { modules: 12, policy_version: 1, portfolio: true, port: 3000, live: true, configured: 41 }));
    target = { x: 14, y: 12, size: 24 }; frame(seekTime, Number(query.get('exit') || 0)); for (let i = 0; i < 9; i += 1) drawSteps(seekTime);
  } else {
    done.set('window', {}); requestAnimationFrame(tick);
  }
})();
