/**
 * 主进程原生菜单管理模块。
 * 统一构建并弹出网页内容区右键菜单、标签页菜单、书签栏/文件夹菜单、
 * Safari 5 风格工具栏下拉菜单（页面/设置/搜索引擎）以及前进后退历史列表菜单。
 */
'use strict';

const { Menu, clipboard, dialog } = require('electron');
const { INTERNAL_URLS, SEARCH_ENGINES } = require('../shared/constants');
const { MAIN_TO_CHROME } = require('../shared/ipc');
const { getSearchEngine, getSearchUrl } = require('../shared/url-utils');

/** 在指定锚点坐标弹出原生菜单；未提供合法坐标时回退到当前鼠标位置 */
function popupAt(menu, window, anchor) {
  if (!window || window.isDestroyed()) return;
  const opts = { window };
  if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
    opts.x = Math.round(anchor.x);
    opts.y = Math.round(anchor.y);
  }
  menu.popup(opts);
}

/**
 * 为网页 WebContents 挂载动态右键菜单。
 * 根据点击命中的元素上下文（链接、图片、选区、可编辑输入框、空白页面）按段拼装菜单项。
 */
function attachWebContextMenu(webContents, { window, tabManager, windowManager, store }) {
  if (!webContents || webContents.isDestroyed()) return;

  webContents.on('context-menu', (_event, params) => {
    const template = [];
    const settings = store.getSettings();
    const engine = getSearchEngine(settings.searchEngine);

    // 命中超链接：提供新标签/后台标签/新窗口打开、复制地址及直接下载
    if (params.linkURL) {
      template.push(
        {
          label: 'Open Link in New Tab',
          click: () => tabManager.create({ url: params.linkURL, activate: true })
        },
        {
          label: 'Open Link in Background Tab',
          click: () => tabManager.create({ url: params.linkURL, activate: false })
        },
        {
          label: 'Open Link in New Window',
          click: () => windowManager.createWindow({ initialUrl: params.linkURL })
        },
        { type: 'separator' },
        {
          label: 'Copy Link Address',
          click: () => clipboard.writeText(params.linkURL)
        },
        {
          label: 'Download Linked File',
          click: () => webContents.downloadURL(params.linkURL)
        },
        { type: 'separator' }
      );
    }

    // 命中图片元素：提供打开、另存为、按坐标复制像素图像及复制图片地址
    if (params.mediaType === 'image' && params.srcURL) {
      template.push(
        {
          label: 'Open Image in New Tab',
          click: () => tabManager.create({ url: params.srcURL, activate: true })
        },
        {
          label: 'Save Image As...',
          click: () => webContents.downloadURL(params.srcURL)
        },
        {
          label: 'Copy Image',
          click: () => webContents.copyImageAt(params.x, params.y)
        },
        {
          label: 'Copy Image Address',
          click: () => clipboard.writeText(params.srcURL)
        },
        { type: 'separator' }
      );
    }

    // 存在文本选区：截断过长文本作为预览，并使用当前默认搜索引擎发起搜索
    const selection = (params.selectionText || '').trim();
    if (selection) {
      const labelText = selection.length > 26 ? `${selection.slice(0, 26)}…` : selection;
      template.push(
        { label: 'Copy', role: 'copy' },
        {
          label: `Search with ${engine.name} for "${labelText}"`,
          click: () => tabManager.create({ url: getSearchUrl(selection, engine.id), activate: true })
        },
        { type: 'separator' }
      );
    }

    // 命中可编辑区域：补充标准剪贴板与撤销/重做操作
    if (params.isEditable) {
      template.push(
        { label: 'Undo', role: 'undo' },
        { label: 'Redo', role: 'redo' },
        { type: 'separator' },
        { label: 'Cut', role: 'cut' },
        { label: 'Copy', role: 'copy' },
        { label: 'Paste', role: 'paste' },
        { label: 'Select All', role: 'selectAll' },
        { type: 'separator' }
      );
    }

    // 命中普通空白页面区域：展示导航、收藏、打印及源码查看等页面级操作
    if (!params.linkURL && !params.isEditable && params.mediaType === 'none') {
      const nav = webContents.navigationHistory;
      template.push(
        {
          label: 'Back',
          enabled: nav.canGoBack(),
          click: () => tabManager.goBack()
        },
        {
          label: 'Forward',
          enabled: nav.canGoForward(),
          click: () => tabManager.goForward()
        },
        {
          label: webContents.isLoading() ? 'Stop' : 'Reload Page',
          click: () => (webContents.isLoading() ? tabManager.stop() : tabManager.reload())
        },
        { type: 'separator' },
        {
          label: 'Add Bookmark...',
          click: () => {
            const url = webContents.getURL();
            const title = webContents.getTitle() || url;
            // 仅允许收藏外部 HTTP(S) 页面，避免把内部页写入书签栏
            if (url && /^https?:/i.test(url)) store.addBookmark({ title, url, bar: true });
          }
        },
        {
          label: 'Print...',
          click: () => tabManager.printActive()
        },
        {
          label: 'View Page Source',
          click: () => {
            const currentUrl = webContents.getURL();
            // 防止在源码页内重复嵌套 view-source: 前缀
            if (currentUrl && !currentUrl.startsWith('view-source:')) {
              tabManager.create({ url: `view-source:${currentUrl}`, activate: true });
            }
          }
        },
        { type: 'separator' }
      );
    }

    // 固定保留元素审查入口，直接定位到当前右键坐标
    template.push({
      label: 'Inspect Element',
      click: () => webContents.inspectElement(params.x, params.y)
    });

    Menu.buildFromTemplate(template).popup({ window });
  });
}

/** 弹出标签栏单个标签的右键操作菜单（刷新、复制、静音、批量关闭及恢复关闭标签） */
function showTabContextMenu(window, tabManager, tabId) {
  const tab = tabManager.tabs.get(tabId);
  if (!tab) return;
  const isMuted = !tab.view.webContents.isDestroyed() && tab.view.webContents.isAudioMuted();

  const menu = Menu.buildFromTemplate([
    { label: 'New Tab', click: () => tabManager.create({ activate: true }) },
    { type: 'separator' },
    { label: 'Reload Tab', click: () => tabManager.reload(tabId) },
    { label: 'Duplicate Tab', click: () => tabManager.duplicate(tabId) },
    {
      label: isMuted ? 'Unmute Tab' : 'Mute Tab',
      click: () => tabManager.toggleMute(tabId)
    },
    { type: 'separator' },
    { label: 'Close Tab', click: () => tabManager.close(tabId) },
    {
      label: 'Close Other Tabs',
      enabled: tabManager.order.length > 1,
      click: () => tabManager.closeOthers(tabId)
    },
    {
      label: 'Reopen Last Closed Tab',
      enabled: tabManager.closedStack.length > 0,
      click: () => tabManager.reopenClosed()
    }
  ]);
  menu.popup({ window });
}

/** 弹出书签栏文件夹下拉菜单；支持一键在新标签中打开全部子项（仅激活首项） */
function showBookmarkFolderMenu(window, tabManager, folder, anchor) {
  if (!folder || !Array.isArray(folder.children)) return;
  const template = folder.children.map((child) => ({
    label: child.title || child.url,
    click: () => tabManager.navigate(null, child.url)
  }));
  if (folder.children.length > 0) {
    template.push(
      { type: 'separator' },
      {
        label: 'Open All in Tabs',
        click: () => {
          folder.children.forEach((child, idx) => {
            tabManager.create({ url: child.url, activate: idx === 0 });
          });
        }
      }
    );
  } else {
    template.push({ label: '(Empty Folder)', enabled: false });
  }
  popupAt(Menu.buildFromTemplate(template), window, anchor);
}

/** 弹出书签栏顶层节点（书签或文件夹）的右键菜单 */
function showBookmarkContextMenu(window, tabManager, windowManager, store, bookmarkId) {
  const all = store.getBookmarks();
  const item = all.find((n) => n.id === bookmarkId);
  if (!item) return;

  const template = [];
  if (item.type === 'bookmark' && item.url) {
    template.push(
      {
        label: 'Open in New Tab',
        click: () => tabManager.create({ url: item.url, activate: true })
      },
      {
        label: 'Open in New Window',
        click: () => windowManager.createWindow({ initialUrl: item.url })
      },
      {
        label: 'Copy Address',
        click: () => clipboard.writeText(item.url)
      },
      { type: 'separator' }
    );
  }
  template.push(
    {
      label: 'Manage Bookmarks…',
      click: () => tabManager.openOrFocusInternal(INTERNAL_URLS.BOOKMARKS)
    },
    {
      label: item.type === 'folder' ? 'Delete Folder' : 'Delete Bookmark',
      click: () => store.deleteBookmark(bookmarkId)
    }
  );
  Menu.buildFromTemplate(template).popup({ window });
}

/**
 * 弹出 Safari 5 顶部工具栏“页面”下拉菜单。
 * 收藏弹层与页内查找栏由 Chrome 渲染层托管，因此通过 MAIN_TO_CHROME.UI_COMMAND 下发指令。
 */
function showPageMenu(window, tabManager, windowManager, store, anchor) {
  const sendUi = (command) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(MAIN_TO_CHROME.UI_COMMAND, { command });
    }
  };
  const active = tabManager.getActiveTab();
  const canSource = active && active.url && /^https?:/i.test(active.url);

  const menu = Menu.buildFromTemplate([
    { label: 'New Tab', accelerator: 'Ctrl+T', click: () => tabManager.create({ activate: true }) },
    { label: 'New Window', accelerator: 'Ctrl+N', click: () => windowManager.createWindow({ isPrivate: false }) },
    { label: 'New Private Window', accelerator: 'Ctrl+Shift+N', click: () => windowManager.createWindow({ isPrivate: true }) },
    { type: 'separator' },
    { label: 'Add Bookmark…', accelerator: 'Ctrl+D', click: () => sendUi('add-bookmark') },
    { label: 'Find in Page…', accelerator: 'Ctrl+F', click: () => sendUi('open-find-bar') },
    { type: 'separator' },
    { label: 'Zoom In', accelerator: 'Ctrl+=', click: () => tabManager.zoom(null, 'in') },
    { label: 'Zoom Out', accelerator: 'Ctrl+-', click: () => tabManager.zoom(null, 'out') },
    { label: 'Actual Size', accelerator: 'Ctrl+0', click: () => tabManager.zoom(null, 'reset') },
    { type: 'separator' },
    { label: 'Print…', accelerator: 'Ctrl+P', click: () => tabManager.printActive() },
    {
      label: 'View Source',
      enabled: Boolean(canSource),
      click: () => tabManager.create({ url: `view-source:${active.url}`, activate: true })
    },
    { label: 'Inspect / Developer Tools', accelerator: 'F12', click: () => tabManager.toggleDevTools() }
  ]);
  popupAt(menu, window, anchor);
}

/** 弹出工具栏“齿轮/设置”下拉菜单，复选框状态与持久化 settings 实时联动 */
function showSettingsMenu(window, tabManager, windowManager, store, anchor) {
  const settings = store.getSettings();
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show Top Sites',
      click: () => tabManager.navigate(null, INTERNAL_URLS.TOP_SITES)
    },
    {
      label: 'Show All Bookmarks',
      click: () => tabManager.openOrFocusInternal(INTERNAL_URLS.BOOKMARKS)
    },
    {
      label: 'History',
      accelerator: 'Ctrl+H',
      click: () => tabManager.openOrFocusInternal(INTERNAL_URLS.HISTORY)
    },
    {
      label: 'Downloads',
      accelerator: 'Ctrl+J',
      click: () => tabManager.openOrFocusInternal(INTERNAL_URLS.DOWNLOADS)
    },
    { type: 'separator' },
    {
      label: 'Show Bookmarks Bar',
      type: 'checkbox',
      checked: Boolean(settings.showBookmarksBar),
      click: () => store.updateSettings({ showBookmarksBar: !settings.showBookmarksBar })
    },
    {
      label: 'Show Status Bar',
      type: 'checkbox',
      checked: Boolean(settings.showStatusBar),
      click: () => store.updateSettings({ showStatusBar: !settings.showStatusBar })
    },
    { type: 'separator' },
    {
      label: 'Private Browsing Window',
      accelerator: 'Ctrl+Shift+N',
      click: () => windowManager.createWindow({ isPrivate: true })
    },
    {
      label: 'Preferences…',
      accelerator: 'Ctrl+,',
      click: () => tabManager.openOrFocusInternal(INTERNAL_URLS.SETTINGS)
    },
    { type: 'separator' },
    {
      label: 'About Safari 5 Electron',
      click: () => {
        dialog.showMessageBox(window, {
          type: 'info',
          title: 'About Safari',
          message: 'Safari 5.1.7 (Electron Recreation)',
          detail: `Chromium ${process.versions.chrome} · Electron ${process.versions.electron}\nClassic Windows Safari 5.1.7 Brushed Metal & Aqua interface.`
        }).catch(() => {});
      }
    }
  ]);
  popupAt(menu, window, anchor);
}

/** 弹出搜索栏放大镜下拉菜单，用于单选切换默认搜索引擎 */
function showSearchEngineMenu(window, store, anchor) {
  const current = store.getSettings().searchEngine;
  const template = Object.values(SEARCH_ENGINES).map((engine) => ({
    label: engine.name,
    type: 'radio',
    checked: engine.id === current,
    click: () => store.updateSettings({ searchEngine: engine.id })
  }));
  popupAt(Menu.buildFromTemplate(template), window, anchor);
}

/** 弹出前进/后退按钮的长按或右键历史跳转列表 */
function showNavHistoryMenu(window, tabManager, direction, anchor) {
  const entries = tabManager.getNavigationEntries(direction);
  if (!entries.length) return;
  const template = entries.map((item) => ({
    label: item.title || item.url,
    click: () => tabManager.goToHistoryIndex(item.index)
  }));
  popupAt(Menu.buildFromTemplate(template), window, anchor);
}

module.exports = {
  attachWebContextMenu,
  showTabContextMenu,
  showBookmarkFolderMenu,
  showBookmarkContextMenu,
  showPageMenu,
  showSettingsMenu,
  showSearchEngineMenu,
  showNavHistoryMenu
};
