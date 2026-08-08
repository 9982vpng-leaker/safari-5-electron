'use strict';

const { app, session } = require('electron');
const { createChromeWindow } = require('./window');

const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

function hardenDefaultSession() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let chromeWindow = null;

  app.on('second-instance', () => {
    if (!chromeWindow) return;
    if (chromeWindow.isMinimized()) chromeWindow.restore();
    chromeWindow.focus();
  });

  app.whenReady().then(() => {
    hardenDefaultSession();
    chromeWindow = createChromeWindow();

    app.on('activate', () => {
      if (chromeWindow && !chromeWindow.isDestroyed()) return;
      chromeWindow = createChromeWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
