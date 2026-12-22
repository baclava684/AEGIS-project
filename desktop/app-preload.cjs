/** Pont minimal : la page apprend qu'elle est dans l'application, et peut lire ou changer les seuls réglages du poste. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('aegisDesktop', {
  platform: process.platform,
  settings: () => ipcRenderer.invoke('desktop:settings'),
  update: (changes) => ipcRenderer.invoke('desktop:update', changes),
  act: (id) => ipcRenderer.invoke('desktop:act', id),
});
const begin = () => {
  const html = document.documentElement; html.setAttribute('data-desktop', process.platform); html.setAttribute('data-launching', '');
  ipcRenderer.on('launched', () => html.removeAttribute('data-launching'));
  const report = () => {
    const logo = document.querySelector('.c-brand__logo')?.getBoundingClientRect();
    ipcRenderer.send('app-ready', logo && logo.width ? { x: logo.x, y: logo.y, size: logo.width } : null);
  };
  if (html.hasAttribute('data-ready')) report();
  else new MutationObserver((_, o) => { if (html.hasAttribute('data-ready')) { o.disconnect(); requestAnimationFrame(() => requestAnimationFrame(report)); } }).observe(html, { attributes: true, attributeFilter: ['data-ready'] });
};
if (document.documentElement) begin(); else addEventListener('DOMContentLoaded', begin, { once: true });
