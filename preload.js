const { contextBridge, ipcRenderer: r } = require('electron');
contextBridge.exposeInMainWorld('orbit', {
  get: () => r.invoke('db:get'),
  patch: p => r.invoke('db:patch', p),
  cover: (id, data) => r.invoke('cover', id, data),
  pickExe: () => r.invoke('pick:exe'),
  pickFolder: () => r.invoke('pick:folder'),
  scan: () => r.invoke('scan'),
  play: p => r.invoke('play', p),
  title: () => r.invoke('title'),
  onLive: f => r.on('live', (_, v) => f(v)),
  onScan: f => r.on('scan:progress', (_, v) => f(v)),
});
