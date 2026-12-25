// Fragment du client SPA — The keyboard keeps its place.
// Assemblé dans src/web/appClient.js (corps d'une IIFE, déclarations partagées entre fragments) par `npm run build:client`.
  /*
   * A page that is drawn again after a click (filter, choice, refresh) replaces the button that was pressed: the browser then forgets where the keyboard was, and a screen reader
   * says nothing more. The same button is found again in the new content; if it is gone, the reading goes on from the page and not from the top of the window.
   */
  /** What designates a control in a content written again, the surest first. */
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
  /** @param {boolean} last nothing more will come: the page itself, if the control is gone */
  function giveFocusBack(last) {
    if (!held || (document.activeElement && document.activeElement !== document.body)) return;
    if (held.element.isConnected && !held.element.disabled) { held.element.focus({ preventScroll: true }); return; }
    if (held.element.isConnected && !last) return; // busy: it comes back when the work is done
    // A field on a phone would open the keyboard again over the results.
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
    // A click elsewhere, or a control reached outside the content, is a choice of the person.
    document.addEventListener('pointerdown', ({ target }) => { if (held && !held.element.contains(target)) held = null; }, true);
    document.addEventListener('focusin', ({ target }) => { if (!root.contains(target)) held = null; });
    new MutationObserver(() => {
      if (!held) return;
      giveFocusBack(false); clearTimeout(quiet);
      if (held && document.activeElement === document.body) quiet = setTimeout(() => { if (!root.querySelector('.c-skel, [aria-busy="true"]')) giveFocusBack(true); }, 400);
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  }
