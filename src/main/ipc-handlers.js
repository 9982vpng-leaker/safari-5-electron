'use strict';

/**
 * 主进程 IPC 路由总注册模块。
 * 集中绑定浏览器壳层（Chrome）、地址栏浮层（Overlay）和内置页面（safari://）三大渲染面的请求处理器，
 * 并在入口层按发送方身份与协议来源执行严格鉴权，防止非受信任页面越权调用内部能力。
 */

const { ipcMain } = require('electron');
const { SEARCH_ENGINES } = require('../shared/constants');
const { CHROME_TO_MAIN, OVERLAY_TO_MAIN, INTERNAL_TO_MAIN } = require('../shared/ipc');
const { isInternalUrl } = require('../shared/url-utils');
const {
  showTabContextMenu,
  showBookmarkFolderMenu,
  showBookmarkContextMenu,
  showPageMenu,
  showSettingsMenu,
  showSearchEngineMenu,
  showNavHistoryMenu
} = require('./context-menu');

/**
 * 注册应用全部 ipcMain.handle 处理器，仅应在主进程初始化阶段调用一次。
 */
function registerIpcHandlers({ windowManager, store, downloadManager }) {
  /**
   * 壳层专用包装器：校验 event.sender.id 必须属于已注册的窗口壳层 webContents，
   * 并自动将请求路由到对应窗口的 entry（含 window 与 tabManager）。
   */
  const handleChrome = (channel, handler) => {
    ipcMain.handle(channel, (event, ...args) => {
      const entry = windowManager.findByChromeContentsId(event.sender.id);
      if (!entry || entry.window.isDestroyed()) return undefined;
      return handler(entry, ...args);
    });
  };

  /**
   * 内置页面专用包装器：双重校验发送帧 URL 必须为 safari:// 协议且属于受管标签页，
   * 防止页面跳转至第三方站点后或 iframe 嵌套场景下误触内部数据接口。
   */
  const handleInternal = (channel, handler) => {
    ipcMain.handle(channel, (event, ...args) => {
      const senderUrl = event.senderFrame?.url || event.sender.getURL();
      if (!isInternalUrl(senderUrl)) return undefined;
      const match = windowManager.findByTabContentsId(event.sender.id);
      if (!match) return undefined;
      return handler(match, ...args);
    });
  };

  // --- 窗口控制与内容区边距 ---
  handleChrome(CHROME_TO_MAIN.WINDOW_MINIMIZE, ({ window }) => window.minimize());
  handleChrome(CHROME_TO_MAIN.WINDOW_CLOSE, ({ window }) => window.close());
  handleChrome(CHROME_TO_MAIN.WINDOW_TOGGLE_MAXIMIZE, ({ window }) => {
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  handleChrome(CHROME_TO_MAIN.WINDOW_NEW, () => {
    windowManager.createWindow({ isPrivate: false });
  });
  handleChrome(CHROME_TO_MAIN.WINDOW_NEW_PRIVATE, () => {
    windowManager.createWindow({ isPrivate: true });
  });
  handleChrome(CHROME_TO_MAIN.SET_INSETS, ({ tabManager }, insets) => {
    tabManager.setInsets(insets || {});
  });

  // --- 标签页管理、导航与页内查找 ---
  handleChrome(CHROME_TO_MAIN.TAB_CREATE, ({ tabManager }, options) => tabManager.create(options || {}));
  handleChrome(CHROME_TO_MAIN.TAB_CLOSE, ({ tabManager }, id) => tabManager.close(id));
  handleChrome(CHROME_TO_MAIN.TAB_ACTIVATE, ({ tabManager }, id) => tabManager.activate(id));
  handleChrome(CHROME_TO_MAIN.TAB_REORDER, ({ tabManager }, fromId, toId) => tabManager.reorder(fromId, toId));
  handleChrome(CHROME_TO_MAIN.TAB_DUPLICATE, ({ tabManager }, id) => tabManager.duplicate(id));
  handleChrome(CHROME_TO_MAIN.TAB_REOPEN_CLOSED, ({ tabManager }) => tabManager.reopenClosed());
  handleChrome(CHROME_TO_MAIN.TAB_NAVIGATE, ({ tabManager }, id, input) => tabManager.navigate(id, input));
  handleChrome(CHROME_TO_MAIN.TAB_SEARCH, ({ tabManager }, id, query) => tabManager.search(id, query));
  handleChrome(CHROME_TO_MAIN.TAB_BACK, ({ tabManager }, id) => tabManager.goBack(id));
  handleChrome(CHROME_TO_MAIN.TAB_FORWARD, ({ tabManager }, id) => tabManager.goForward(id));
  handleChrome(CHROME_TO_MAIN.TAB_RELOAD, ({ tabManager }, id, opts) => tabManager.reload(id, opts));
  handleChrome(CHROME_TO_MAIN.TAB_STOP, ({ tabManager }, id) => tabManager.stop(id));
  handleChrome(CHROME_TO_MAIN.TAB_TOGGLE_MUTE, ({ tabManager }, id) => tabManager.toggleMute(id));
  handleChrome(CHROME_TO_MAIN.TAB_ZOOM, ({ tabManager }, id, action) => tabManager.zoom(id, action));
  handleChrome(CHROME_TO_MAIN.TAB_FIND, ({ tabManager }, text, options) => tabManager.find(text, options));
  handleChrome(CHROME_TO_MAIN.TAB_FIND_STOP, ({ tabManager }) => tabManager.stopFind());
  handleChrome(CHROME_TO_MAIN.TAB_DEVTOOLS, ({ tabManager }, id) => tabManager.toggleDevTools(id));
  handleChrome(CHROME_TO_MAIN.TAB_CONTEXT_MENU, ({ window, tabManager }, tabId) => {
    showTabContextMenu(window, tabManager, tabId);
  });

  // --- 地址栏建议（壳层发起查询/键盘选择，浮层回传鼠标点选/悬停） ---
  handleChrome(CHROME_TO_MAIN.OMNIBOX_QUERY, ({ tabManager }, anchor, text) => tabManager.omniboxQuery(anchor, text));
  handleChrome(CHROME_TO_MAIN.OMNIBOX_MOVE, ({ tabManager }, index) => tabManager.omniboxMove(index));
  handleChrome(CHROME_TO_MAIN.OMNIBOX_ACCEPT, ({ tabManager }, index) => tabManager.omniboxAccept(index));
  handleChrome(CHROME_TO_MAIN.OMNIBOX_CANCEL, ({ tabManager }) => tabManager.omniboxCancel());

  // 浮层通道独立校验发送方是否属于对应窗口的 omnibox overlay WebContents
  ipcMain.handle(OVERLAY_TO_MAIN.OMNIBOX_PICK, (event, index) => {
    const entry = windowManager.findByOverlayContentsId(event.sender.id);
    if (!entry) return undefined;
    return entry.tabManager.omniboxAccept(index);
  });

  ipcMain.handle(OVERLAY_TO_MAIN.OMNIBOX_HOVER, (event, index) => {
    const entry = windowManager.findByOverlayContentsId(event.sender.id);
    if (!entry) return undefined;
    return entry.tabManager.omniboxHover(index);
  });

  // --- 书签、设置与下载列表（壳层视角） ---
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_LIST, () => store.getBookmarks());
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_ADD, (_entry, item) => store.addBookmark(item || {}));
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_UPDATE, (_entry, id, patch) => store.updateBookmark(id, patch));
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_DELETE, (_entry, id) => store.deleteBookmark(id));
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_FOLDER_MENU, ({ window, tabManager }, folderId, anchor) => {
    const folder = store.getBookmarks().find((n) => n.id === folderId && n.type === 'folder');
    if (folder) showBookmarkFolderMenu(window, tabManager, folder, anchor);
  });
  handleChrome(CHROME_TO_MAIN.BOOKMARKS_CONTEXT_MENU, ({ window, tabManager }, bookmarkId) => {
    showBookmarkContextMenu(window, tabManager, windowManager, store, bookmarkId);
  });

  handleChrome(CHROME_TO_MAIN.SETTINGS_GET, () => store.getSettings());
  handleChrome(CHROME_TO_MAIN.SETTINGS_UPDATE, (_entry, patch) => store.updateSettings(patch || {}));
  handleChrome(CHROME_TO_MAIN.DOWNLOADS_LIST, () => store.getDownloads());

  // --- 原生弹出菜单 ---
  handleChrome(CHROME_TO_MAIN.MENU_PAGE, ({ window, tabManager }, anchor) => {
    showPageMenu(window, tabManager, windowManager, store, anchor);
  });
  handleChrome(CHROME_TO_MAIN.MENU_SETTINGS, ({ window, tabManager }, anchor) => {
    showSettingsMenu(window, tabManager, windowManager, store, anchor);
  });
  handleChrome(CHROME_TO_MAIN.MENU_SEARCH_ENGINES, ({ window }, anchor) => {
    showSearchEngineMenu(window, store, anchor);
  });
  handleChrome(CHROME_TO_MAIN.MENU_NAV_HISTORY, ({ window, tabManager }, direction, anchor) => {
    showNavHistoryMenu(window, tabManager, direction, anchor);
  });

  // --- safari:// 内置页面数据读写与交互 ---
  handleInternal(INTERNAL_TO_MAIN.GET_STATE, ({ entry }) => ({
    settings: store.getSettings(),
    bookmarks: store.getBookmarks(),
    history: store.getHistory(),
    topSites: store.getTopSites(),
    downloads: store.getDownloads(),
    searchEngines: Object.values(SEARCH_ENGINES),
    isPrivate: entry.isPrivate,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    }
  }));

  handleInternal(INTERNAL_TO_MAIN.NAVIGATE, ({ entry, tab }, url, { newTab = false } = {}) => {
    if (!url) return;
    if (newTab) entry.tabManager.create({ url, activate: true, insertAfterId: tab.id });
    else entry.tabManager.navigate(tab.id, url);
  });

  handleInternal(INTERNAL_TO_MAIN.TOPSITES_PIN, (_m, site) => store.pinTopSite(site || {}));
  handleInternal(INTERNAL_TO_MAIN.TOPSITES_UNPIN, (_m, url) => store.unpinTopSite(url));
  handleInternal(INTERNAL_TO_MAIN.TOPSITES_REMOVE, (_m, url) => store.blockTopSite(url));
  handleInternal(INTERNAL_TO_MAIN.TOPSITES_RESET, () => store.resetTopSites());

  handleInternal(INTERNAL_TO_MAIN.BOOKMARKS_ADD, (_m, item) => store.addBookmark(item || {}));
  handleInternal(INTERNAL_TO_MAIN.BOOKMARKS_ADD_FOLDER, (_m, item) => store.addFolder(item || {}));
  handleInternal(INTERNAL_TO_MAIN.BOOKMARKS_UPDATE, (_m, id, patch) => store.updateBookmark(id, patch));
  handleInternal(INTERNAL_TO_MAIN.BOOKMARKS_DELETE, (_m, id) => store.deleteBookmark(id));

  handleInternal(INTERNAL_TO_MAIN.HISTORY_DELETE, (_m, url) => store.deleteHistoryItem(url));
  handleInternal(INTERNAL_TO_MAIN.HISTORY_CLEAR, (_m, range) => store.clearHistory(range));

  handleInternal(INTERNAL_TO_MAIN.SETTINGS_UPDATE, (_m, patch) => store.updateSettings(patch || {}));

  handleInternal(INTERNAL_TO_MAIN.DOWNLOAD_ACTION, (_m, id, action) => {
    return downloadManager.performAction(id, action);
  });
  handleInternal(INTERNAL_TO_MAIN.DOWNLOADS_CLEAR, () => store.clearDownloads());

  handleInternal(INTERNAL_TO_MAIN.OPEN_PRIVATE_WINDOW, () => {
    windowManager.createWindow({ isPrivate: true });
  });
}

module.exports = { registerIpcHandlers };
