'use strict';

const { ipcMain, BrowserWindow } = require('electron');
const { CHROME_TO_MAIN, OVERLAY_TO_MAIN } = require('../shared/ipc');

function registerIpcHandlers(chromeWindow, tabManager) {
  const chromeContentsId = chromeWindow.webContents.id;

  const fromChromeShell = (event) => event.sender.id === chromeContentsId;

  const handle = (channel, handler) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!fromChromeShell(event)) return undefined;
      return handler(BrowserWindow.fromWebContents(event.sender), ...args);
    });
  };

  handle(CHROME_TO_MAIN.WINDOW_MINIMIZE, (window) => window?.minimize());
  handle(CHROME_TO_MAIN.WINDOW_CLOSE, (window) => window?.close());
  handle(CHROME_TO_MAIN.WINDOW_TOGGLE_MAXIMIZE, (window) => {
    if (!window) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });

  handle(CHROME_TO_MAIN.SET_INSETS, (_window, insets) => tabManager.setInsets(insets ?? {}));

  handle(CHROME_TO_MAIN.TAB_CREATE, (_window, options) => tabManager.create(options ?? {}));
  handle(CHROME_TO_MAIN.TAB_CLOSE, (_window, id) => tabManager.close(id));
  handle(CHROME_TO_MAIN.TAB_ACTIVATE, (_window, id) => tabManager.activate(id));

  handle(CHROME_TO_MAIN.TAB_NAVIGATE, (_window, id, url) => tabManager.navigate(id, url));
  handle(CHROME_TO_MAIN.TAB_BACK, (_window, id) => tabManager.goBack(id));
  handle(CHROME_TO_MAIN.TAB_FORWARD, (_window, id) => tabManager.goForward(id));
  handle(CHROME_TO_MAIN.TAB_RELOAD, (_window, id) => tabManager.reload(id));
  handle(CHROME_TO_MAIN.TAB_STOP, (_window, id) => tabManager.stop(id));

  handle(CHROME_TO_MAIN.OMNIBOX_QUERY, (_window, anchor, text) => tabManager.omniboxQuery(anchor, text));
  handle(CHROME_TO_MAIN.OMNIBOX_MOVE, (_window, index) => tabManager.omniboxMove(index));
  handle(CHROME_TO_MAIN.OMNIBOX_ACCEPT, (_window, index) => tabManager.omniboxAccept(index));
  handle(CHROME_TO_MAIN.OMNIBOX_CANCEL, () => tabManager.omniboxCancel());

  ipcMain.handle(OVERLAY_TO_MAIN.OMNIBOX_PICK, (event, index) => {
    if (event.sender.id !== tabManager.omnibox.contentsId) return undefined;
    return tabManager.omniboxAccept(index);
  });

  const ownedChannels = [...Object.values(CHROME_TO_MAIN), ...Object.values(OVERLAY_TO_MAIN)];
  chromeWindow.on('closed', () => {
    for (const channel of ownedChannels) ipcMain.removeHandler(channel);
  });
}

module.exports = { registerIpcHandlers };
