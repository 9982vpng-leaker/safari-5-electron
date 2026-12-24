'use strict';

/**
 * Electron 主进程入口模块。
 * 负责在应用启动前注册自定义协议特权、执行单实例锁控制、加固 Session 权限策略，
 * 以及编排数据存储、下载管理、窗口管理、IPC 路由与应用生命周期事件。
 */

const path = require('node:path');
const { app, session, dialog, BrowserWindow } = require('electron');
const { Store } = require('./store');
const { DownloadManager } = require('./downloads');
const { WindowManager } = require('./window-manager');
const { registerIpcHandlers } = require('./ipc-handlers');
const { registerSafariScheme, registerSafariProtocol } = require('./protocol');

// 低风险交互权限白名单：直接放行，避免打断正常网页体验
const AUTO_ALLOW_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock'
]);

// 敏感权限清单：首次请求时弹窗询问用户，未列入此清单的权限一律默认拒绝
const PROMPT_PERMISSIONS = new Set([
  'media',
  'geolocation',
  'notifications',
  'clipboard-read'
]);

// 权限确认弹窗中的可读动作文案映射
const PERMISSION_LABELS = {
  media: 'use your camera or microphone',
  geolocation: 'know your location',
  notifications: 'show notifications',
  'clipboard-read': 'read your clipboard'
};

// 必须在 app.whenReady() 之前声明 safari:// 为特权协议，否则协议处理器与 Fetch/CORS 能力无法生效
registerSafariScheme();

/**
 * 为指定 Electron Session 安装权限管控处理器（默认 Session 与无痕分区 Session 均会调用）。
 * 采用“白名单自动放行 + 敏感权限弹窗并按「来源|权限」会话级缓存 + 其余默认拒绝”的安全策略。
 */
function hardenSession(targetSession) {
  // 仅驻留内存的会话级授权缓存，键为 `${origin}|${permission}`，随 Session 生命周期销毁
  const grantedCache = new Map();

  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (AUTO_ALLOW_PERMISSIONS.has(permission)) {
      callback(true);
      return;
    }
    if (!PROMPT_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }

    let origin = 'This website';
    try {
      origin = new URL(details.requestingUrl || webContents.getURL()).origin;
    } catch {
      // 非标准 URL（如空页面或特殊协议）保留通用回退文案
    }

    const cacheKey = `${origin}|${permission}`;
    if (grantedCache.has(cacheKey)) {
      callback(grantedCache.get(cacheKey));
      return;
    }

    const parent = BrowserWindow.fromWebContents(webContents) || BrowserWindow.getFocusedWindow();
    const actionLabel = PERMISSION_LABELS[permission] || `access ${permission}`;

    // 默认聚焦“Deny”（defaultId/cancelId 均为 1），降低用户误按回车授权的风险
    dialog.showMessageBox(parent, {
      type: 'question',
      buttons: ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
      title: 'Safari Permission Request',
      message: `${origin} wants to ${actionLabel}.`,
      detail: 'You can change your mind by reloading the page.'
    }).then(({ response }) => {
      const allowed = response === 0;
      grantedCache.set(cacheKey, allowed);
      callback(allowed);
    }).catch(() => callback(false));
  });

  // 同步权限检查仅放行自动允许项，避免绕过交互式确认
  targetSession.setPermissionCheckHandler((_webContents, permission) => {
    return AUTO_ALLOW_PERMISSIONS.has(permission);
  });
}

// 单实例锁：若已有实例在运行则直接退出当前副本，并由主实例触发 second-instance 唤起窗口
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let store = null;
  let windowManager = null;

  app.on('second-instance', () => {
    if (windowManager) windowManager.focusPrimary();
  });

  // 应用就绪后按依赖顺序初始化存储、默认 Session 设施、窗口管理器与 IPC 通道
  app.whenReady().then(() => {
    const dataDir = path.join(app.getPath('userData'), 'safari5-data');
    store = new Store(dataDir);
    const downloadManager = new DownloadManager(store);

    hardenSession(session.defaultSession);
    registerSafariProtocol(session.defaultSession);
    downloadManager.attachSession(session.defaultSession, { isPrivate: false });

    windowManager = new WindowManager({ store, downloadManager, hardenSession });
    registerIpcHandlers({ windowManager, store, downloadManager });
    windowManager.openInitialWindows();

    // macOS 点击 Dock 图标且当前无窗口时重新打开默认浏览窗口
    app.on('activate', () => {
      if (windowManager.windows.size === 0) {
        windowManager.createWindow({ isPrivate: false });
      }
    });
  });

  // 退出前保存非无痕窗口的会话标签页，并强制刷盘未落盘的防抖写入
  app.on('before-quit', () => {
    if (windowManager) windowManager.saveCurrentSession();
    if (store) store.flush();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
