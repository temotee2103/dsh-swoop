'use strict';

// Sandboxed preload: exposes only a narrow, fixed API to the bar renderer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('swoop', {
  env: () => ipcRenderer.invoke('swoop:env'),
  submit: (text) => ipcRenderer.invoke('swoop:submit', String(text)),
  stop: () => ipcRenderer.invoke('swoop:stop'),
  onShown: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('swoop:shown', () => callback());
  },
});
