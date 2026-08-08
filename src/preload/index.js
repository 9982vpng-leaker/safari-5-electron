'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('safariShell', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    onStateChange: (callback) => subscribe('window:state', callback)
  },
  chrome: {
    setInsets: (insets) => ipcRenderer.invoke('chrome:set-insets', insets)
  },
  tabs: {
    create: (options) => ipcRenderer.invoke('tabs:create', options),
    close: (id) => ipcRenderer.invoke('tabs:close', id),
    activate: (id) => ipcRenderer.invoke('tabs:activate', id),
    navigate: (id, url) => ipcRenderer.invoke('tabs:navigate', id, url),
    back: (id) => ipcRenderer.invoke('tabs:back', id),
    forward: (id) => ipcRenderer.invoke('tabs:forward', id),
    reload: (id) => ipcRenderer.invoke('tabs:reload', id),
    stop: (id) => ipcRenderer.invoke('tabs:stop', id),
    onSnapshot: (callback) => subscribe('tabs:snapshot', callback),
    onPatch: (callback) => subscribe('tabs:patch', callback)
  },
  omnibox: {
    query: (anchor, text) => ipcRenderer.invoke('omnibox:query', anchor, text),
    move: (index) => ipcRenderer.invoke('omnibox:move', index),
    accept: (index) => ipcRenderer.invoke('omnibox:accept', index),
    cancel: () => ipcRenderer.invoke('omnibox:cancel'),
    onAccepted: (callback) => subscribe('omnibox:accepted', callback),
    onDismissed: (callback) => subscribe('omnibox:dismissed', callback)
  }
});
