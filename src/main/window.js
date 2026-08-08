'use strict';

const path = require('node:path');
const { BrowserWindow } = require('electron');
const { TabManager } = require('./tabs/tab-manager');
const { registerIpcHandlers } = require('./ipc-handlers');
const { MAIN_TO_CHROME } = require('../shared/ipc');

const CHROME_ENTRY = path.join(__dirname, '..', 'renderer', 'index.html');
const PRELOAD_ENTRY = path.join(__dirname, '..', 'preload', 'index.js');

const MIN_WIDTH = 620;
const MIN_HEIGHT = 420;

function createChromeWindow() {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    backgroundColor: '#d4d4d4',
    show: false,
    title: 'Safari',
    webPreferences: {
      preload: PRELOAD_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false
    }
  });

  const tabManager = new TabManager(window);
  registerIpcHandlers(window, tabManager);

  const broadcastWindowState = () => {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    tabManager.dismissOmnibox();
    window.webContents.send(MAIN_TO_CHROME.WINDOW_STATE, {
      maximized: window.isMaximized(),
      fullscreen: window.isFullScreen()
    });
  };

  for (const event of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) {
    window.on(event, broadcastWindowState);
  }

  window.on('resize', () => {
    tabManager.dismissOmnibox();
    tabManager.layout();
  });
  window.on('closed', () => tabManager.destroyAll());

  window.webContents.on('did-finish-load', broadcastWindowState);
  window.once('ready-to-show', () => window.show());

  window.webContents.loadFile(CHROME_ENTRY);

  return window;
}

module.exports = { createChromeWindow };
