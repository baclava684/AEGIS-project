/* Served as /start.js, the only program that the page names. The language is kept by the browser, so the server cannot know it: this chooses the texts to download, then the program. */
(() => {
  'use strict';
  const files = document.currentScript.dataset;
  let locale = document.documentElement.lang;
  try { locale = localStorage.getItem('aegis_locale') || locale; } catch { /* storage not allowed: the language of the server */ }
  for (const src of [/^fr(?:[-_]|$)/i.test(locale) ? files.fr : files.en, files.app]) {
    const script = document.createElement('script');
    script.src = src; script.async = false; // in this order, whichever arrives first
    document.head.append(script);
  }
})();
