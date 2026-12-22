const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('aegisLaunch', {
  on: (handler) => { ipcRenderer.on('launch', (_event, message) => handler(message)); ipcRenderer.send('launch', { type: 'listening' }); },
  send: (type, detail = {}) => ipcRenderer.send('launch', { type, detail }),
});
