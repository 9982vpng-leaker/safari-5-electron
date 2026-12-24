'use strict';

/**
 * 多窗口生命周期与会话协调模块。
 * 负责创建常规与无痕浏览器窗口、管理无痕分区 Session 隔离、维护会话恢复与保存，
 * 以及将 Store 数据变更广播至所有窗口壳层和打开中的 safari:// 内置页面。
 */

const path = require('node:path');
const crypto = require('node:crypto');
const { BrowserWindow, session } = require('electron');
const { INTERNAL_URLS } = require('../shared/constants');
const { MAIN_TO_CHROME, MAIN_TO_INTERNAL } = require('../shared/ipc');
const { isInternalUrl } = require('../shared/url-utils');
const { TabManager } = require('./tabs/tab-manager');
const { attachShortcuts } = require('./shortcuts');
const { registerSafariProtocol } = require('./protocol');

const CHROME_ENTRY = path.join(__dirname, '..', 'renderer', 'index.html');
const PRELOAD_ENTRY = path.join(__dirname, '..', 'preload', 'index.js');
const ICON_PATH = path.join(__dirname, '..', '..', 'build', 'icon.png');

const MIN_WIDTH = 680;
const MIN_HEIGHT = 440;

/**
 * 管理所有 BrowserWindow 实例及其绑定的 TabManager。
 */
class WindowManager {
  constructor({ store, downloadManager, hardenSession }) {
    this.store = store;
    this.downloadManager = downloadManager;
    this.hardenSession = hardenSession;
    // 窗口索引表（BrowserWindow.id -> entry）
    this.windows = new Map();

    // 监听全局 Store 变更，跨窗口同步设置、书签、下载与内置页面状态
    this.store.on('change', (kind, payload) => {
      this.broadcastStoreChange(kind, payload);
    });
  }

  /**
   * 根据用户设置计算新窗口默认打开的首个标签页地址。
   */
  defaultWindowUrl() {
    const settings = this.store.getSettings();
    if (settings.newWindowOpens === 'homepage') {
      return settings.homepage || INTERNAL_URLS.TOP_SITES;
    }
    if (settings.newWindowOpens === 'blank') {
      return INTERNAL_URLS.BLANK;
    }
    return INTERNAL_URLS.TOP_SITES;
  }

  /**
   * 创建并初始化一个浏览器窗口。
   * 无痕窗口使用不带 persist: 前缀的随机内存分区 Session（并关闭磁盘缓存），
   * 从而与其他窗口完全隔离 Cookie/存储；同时单独挂载权限加固、safari:// 协议与无痕下载监听。
   */
  createWindow({ isPrivate = false, initialUrl = null, initialUrls = null } = {}) {
    const partitionSession = isPrivate
      ? session.fromPartition(`safari-private-${crypto.randomBytes(6).toString('hex')}`, { cache: false })
      : session.defaultSession;

    if (isPrivate) {
      this.hardenSession(partitionSession);
      registerSafariProtocol(partitionSession);
      this.downloadManager.attachSession(partitionSession, { isPrivate: true });
    }

    // 多开窗口按 6 级循环错位阶梯偏移，避免新窗口完全重叠遮挡旧窗口
    const offset = (this.windows.size % 6) * 26;
    const window = new BrowserWindow({
      width: 1220,
      height: 800,
      x: offset ? 80 + offset : undefined,
      y: offset ? 60 + offset : undefined,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      frame: false,
      backgroundColor: '#c4c4c4',
      show: false,
      title: isPrivate ? 'Safari — Private Browsing' : 'Safari',
      icon: ICON_PATH,
      webPreferences: {
        preload: PRELOAD_ENTRY,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        spellcheck: false
      }
    });

    const tabManager = new TabManager(window, {
      store: this.store,
      windowManager: this,
      isPrivate,
      targetSession: partitionSession
    });

    const entry = {
      id: window.id,
      window,
      tabManager,
      isPrivate,
      chromeContentsId: window.webContents.id
    };
    this.windows.set(window.id, entry);

    attachShortcuts(window.webContents, {
      window,
      tabManager,
      windowManager: this,
      store: this.store
    });

    // 同步窗口最大化/全屏/焦点状态给自绘标题栏，并在状态切换时收起地址栏候选浮层
    const broadcastWindowState = () => {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return;
      tabManager.dismissOmnibox();
      window.webContents.send(MAIN_TO_CHROME.WINDOW_STATE, {
        maximized: window.isMaximized(),
        fullscreen: window.isFullScreen(),
        focused: window.isFocused(),
        isPrivate
      });
    };

    for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore', 'focus', 'blur']) {
      window.on(ev, broadcastWindowState);
    }

    window.on('resize', () => {
      tabManager.dismissOmnibox();
      tabManager.layout();
    });

    // 窗口关闭前提前快照会话，确保关闭最后一个窗口时也能保留当前打开的标签页
    window.on('close', () => {
      this.saveCurrentSession();
    });

    window.on('closed', () => {
      tabManager.destroyAll();
      this.windows.delete(window.id);
    });

    // 壳层 HTML 加载完成后推送初始状态，并创建初始标签页（或刷新重载后重新下发快照）
    window.webContents.on('did-finish-load', () => {
      broadcastWindowState();
      window.webContents.send(MAIN_TO_CHROME.SETTINGS_UPDATED, this.store.getSettings());
      window.webContents.send(MAIN_TO_CHROME.BOOKMARKS_UPDATED, this.store.getBookmarks());
      window.webContents.send(MAIN_TO_CHROME.DOWNLOADS_UPDATED, this.store.getDownloads());

      if (tabManager.order.length === 0) {
        const urls = Array.isArray(initialUrls) && initialUrls.length > 0
          ? initialUrls
          : [initialUrl || this.defaultWindowUrl()];
        urls.forEach((url, index) => {
          tabManager.create({ url, activate: index === 0 });
        });
      } else {
        tabManager.emitSnapshot();
      }
    });

    // 等待首帧绘制完成后再显示窗口，避免启动白屏闪烁
    window.once('ready-to-show', () => window.show());
    window.webContents.loadFile(CHROME_ENTRY);

    return entry;
  }

  /**
   * 应用启动时打开初始窗口：开启会话恢复且存在有效历史快照时按窗口还原，否则打开单个默认窗口。
   */
  openInitialWindows() {
    const settings = this.store.getSettings();
    if (settings.restoreSession) {
      const saved = this.store.getSession();
      if (saved && Array.isArray(saved.windows) && saved.windows.length > 0) {
        let opened = 0;
        for (const win of saved.windows) {
          if (Array.isArray(win.urls) && win.urls.length > 0) {
            this.createWindow({ isPrivate: false, initialUrls: win.urls });
            opened += 1;
          }
        }
        if (opened > 0) return;
      }
    }
    this.createWindow({ isPrivate: false });
  }

  /**
   * 持久化当前所有非无痕窗口的标签页 URL 列表；无痕窗口始终被排除在会话快照之外。
   */
  saveCurrentSession() {
    const windows = [];
    for (const entry of this.windows.values()) {
      if (entry.isPrivate || entry.window.isDestroyed()) continue;
      const urls = entry.tabManager.getSessionUrls();
      if (urls.length > 0) {
        windows.push({ urls });
      }
    }
    if (windows.length > 0) {
      this.store.saveSession(windows);
    }
  }

  /**
   * 聚焦首个可用窗口（用于单实例二次启动唤起）；若当前无窗口则新建一个默认窗口。
   */
  focusPrimary() {
    const first = this.windows.values().next().value;
    if (!first || first.window.isDestroyed()) {
      this.createWindow({ isPrivate: false });
      return;
    }
    if (first.window.isMinimized()) first.window.restore();
    first.window.focus();
  }

  /** 按壳层 webContents.id 反查窗口条目，供 IPC 壳层通道鉴权与路由使用。 */
  findByChromeContentsId(contentsId) {
    for (const entry of this.windows.values()) {
      if (entry.chromeContentsId === contentsId) return entry;
    }
    return null;
  }

  /** 按地址栏浮层 webContents.id 反查窗口条目，供浮层交互 IPC 使用。 */
  findByOverlayContentsId(contentsId) {
    for (const entry of this.windows.values()) {
      if (entry.tabManager.omnibox.contentsId === contentsId) return entry;
    }
    return null;
  }

  /** 按标签页 webContents.id 反查所属窗口与标签页，供 safari:// 内置页面 IPC 使用。 */
  findByTabContentsId(contentsId) {
    for (const entry of this.windows.values()) {
      const tab = entry.tabManager.findTabByContentsId(contentsId);
      if (tab) return { entry, tab };
    }
    return null;
  }

  /**
   * 将 Store 变更扇出广播至全部活跃窗口：
   * - 壳层接收 settings/bookmarks/downloads 的增量更新；
   * - 所有当前停留在 safari:// 协议上的标签页接收 DATA_UPDATED 通知以刷新视图。
   */
  broadcastStoreChange(kind, payload) {
    for (const entry of this.windows.values()) {
      if (entry.window.isDestroyed() || entry.window.webContents.isDestroyed()) continue;
      if (kind === 'settings') {
        entry.window.webContents.send(MAIN_TO_CHROME.SETTINGS_UPDATED, payload || this.store.getSettings());
      } else if (kind === 'bookmarks') {
        entry.window.webContents.send(MAIN_TO_CHROME.BOOKMARKS_UPDATED, payload || this.store.getBookmarks());
      } else if (kind === 'downloads') {
        entry.window.webContents.send(MAIN_TO_CHROME.DOWNLOADS_UPDATED, payload || this.store.getDownloads());
      }

      for (const tab of entry.tabManager.tabs.values()) {
        const wc = tab.view.webContents;
        if (!wc.isDestroyed() && isInternalUrl(wc.getURL())) {
          wc.send(MAIN_TO_INTERNAL.DATA_UPDATED, { kind });
        }
      }
    }
  }
}

module.exports = { WindowManager };
