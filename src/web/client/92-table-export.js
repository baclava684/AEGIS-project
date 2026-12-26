// Fragment du client SPA — Export CSV / Excel de tous les tableaux.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  // ---- Export CSV / Excel de n'importe quel tableau du terminal ----
  // Le noyau CSV (anti-injection de formule, profils csv/excel) est partagé avec le serveur et chargé
  // à la demande depuis /csv-core.js. Un tableau peut fournir une valeur brute par cellule
  // (`data-value`) ou refuser l'export (`data-export="off"`, ex. grilles de calendrier).
  let csvCorePromise = null;
  const loadCsvCore = () => {
    if (!csvCorePromise) csvCorePromise = import('/csv-core.js').catch((err) => { csvCorePromise = null; throw err; });
    return csvCorePromise;
  };

  function readCell(cell, cellText) {
    // A number, not its text: Excel in French needs a comma, which is only put on numbers.
    const raw = cell.dataset?.value; if (raw !== undefined) return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    const copy = cell.cloneNode(true);
    copy.querySelectorAll('button, input, select, textarea, svg, .c-table-tools, [data-export-skip]').forEach((el) => el.remove());
    copy.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    copy.querySelectorAll('p, div, li, .c-dash-price').forEach((el) => el.append('\n'));
    return cellText(copy.textContent);
  }

  /** Tableau HTML → { header, rows } (texte affiché, lignes d'état vide ignorées, colonnes vides retirées). */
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
      // Rien à exporter (corps vide ou ligne « aucun résultat ») : pas de boutons.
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
      // Panneau à tableau unique : les exports rejoignent son en-tête au lieu d'occuper une ligne.
      const head = table.closest('details') ? null : table.closest('.c-panel')?.querySelector('.c-panel__head');
      const title2 = anchor.previousElementSibling;
      if (head && !head.querySelector('.c-table-tools')) head.lastElementChild.before(tools);
      else if (title2?.tagName === 'H2') {
        // Tableau précédé de son titre : les exports se placent sur la même ligne.
        const row = document.createElement('div');
        row.className = 'c-head-row';
        title2.before(row);
        row.append(title2, tools);
      } else anchor.before(tools);
    });
  }

  // ---- Small screens: a table that does not fit is read row by row, one card per row ----
  // Only where a sideways scroll would be needed: a table that fits stays a table, and so does a grid (month, correlations), which is read in both directions.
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
      // A browser forgets that this is a table as soon as its display changes: the roles say it again to screen readers.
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

  /** Wider screens: a table that is cut by a few pixels gets closer columns before it needs a sideways scroll. The others keep their air. */
  function tightenTables(scope) {
    if (smallScreen?.matches) return;
    const cut = [...scope.querySelectorAll('.c-table-wrap > table.c-table:not(.c-table--snug)')].filter(({ parentElement: wrap }) => wrap.clientWidth > 0 && wrap.scrollWidth > wrap.clientWidth + 1);
    cut.forEach((table) => table.classList.add('c-table--snug'));
  }

  // ---- A list longer than a few screens shows its first rows, and the rest on request: what comes after it can be reached ----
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
      // The rows stay in the page: the exports and the paper have them all.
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

  // Environnements sans MutationObserver (DOM minimal de test) : pas d'export, rendu inchangé.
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

