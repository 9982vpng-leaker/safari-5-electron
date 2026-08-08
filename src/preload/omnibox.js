'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('omniboxBridge', {
  pick: (index) => ipcRenderer.invoke('omnibox:pick', index),
  onRender: (callback) => subscribe('omnibox:render', callback),
  onClear: (callback) => subscribe('omnibox:clear', callback)
});
