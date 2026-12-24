/**
 * 单窗口标签页核心管理器。
 * 负责标签对应的 WebContentsView 创建、布局裁剪、网页事件监听、导航/缩放/页内查找、
 * Omnibox 下拉建议联动，以及通过全量快照与增量防抖补丁向 Chrome UI 同步标签状态。
 */
'use strict';

const path = require('node:path');
const { WebContentsView, shell } = require('electron');
const { INTERNAL_URLS } = require('../../shared/constants');
const { MAIN_TO_CHROME } = require('../../shared/ipc');
const {
  formatDisplayUrl,
  getInternalPageTitle,
  getSearchUrl,
  getSecurityState,
  isInternalUrl,
  toNavigableUrl
} = require('../../shared/url-utils');
const { OmniboxView } = require('../omnibox/omnibox-view');
const { suggest } = require('../omnibox/suggest');
const { attachWebContextMenu } = require('../context-menu');
const { attachShortcuts } = require('../shortcuts');

// 供内置 safari:// 页面使用的预加载脚本（外部网页在预加载内部按协议隔离）
const INTERNAL_PRELOAD = path.join(__dirname, '..', '..', 'preload', 'internal.js');
// 标签高频属性变更的 IPC 合并防抖窗口（毫秒）
const PATCH_DEBOUNCE_MS = 45;
// 单窗口可恢复的已关闭标签历史上限
const MAX_CLOSED_STACK = 25;
// 允许交由操作系统外部应用打开的协议白名单，防止任意自定义协议被滥用
const EXTERNAL_SAFE_PROTOCOLS = new Set(['mailto:', 'tel:']);

let tabSequence = 0;

function nextTabId() {
  tabSequence += 1;
  return `tab-${tabSequence}`;
}

/** 将 Omnibox 选中索引约束在 [-1, length - 1] 区间，其中 -1 表示未选中任何项 */
function clampIndex(index, length) {
  if (!Number.isInteger(index) || length === 0) return -1;
  if (index < -1) return -1;
  if (index >= length) return length - 1;
  return index;
}

/**
 * 管理单个 BrowserWindow 内的所有标签页与 Omnibox 浮层。
 * - tabs: tabId -> 标签运行时状态与 WebContentsView 引用
 * - order: 标签栏从左到右的显示顺序
 * - closedStack: 已关闭标签栈（隐私窗口不写入）
 * - insets: Chrome 渲染层上下工具栏/状态栏占用高度
 * - pendingPatches: 等待合并下发的增量属性补丁表
 */
class TabManager {
  constructor(window, { store, windowManager, isPrivate = false, targetSession = null }) {
    this.window = window;
    this.store = store;
    this.windowManager = windowManager;
    this.isPrivate = Boolean(isPrivate);
    this.targetSession = targetSession;

    this.tabs = new Map();
    this.order = [];
    this.activeTabId = null;
    this.closedStack = [];
    this.insets = { top: 0, bottom: 0 };
    this.pendingPatches = new Map();
    this.patchTimer = null;
    this.omnibox = new OmniboxView(window);
    this.omniboxSession = null;
  }

  defaultNewTabUrl() {
    const settings = this.store.getSettings();
    if (settings.newTabOpens === 'homepage') {
      return settings.homepage || INTERNAL_URLS.TOP_SITES;
    }
    if (settings.newTabOpens === 'blank') {
      return INTERNAL_URLS.BLANK;
    }
    return INTERNAL_URLS.TOP_SITES;
  }

  /** 更新 Chrome 工具栏/状态栏占用的上下边距，并立即重新布局当前网页视图 */
  setInsets({ top, bottom }) {
    const nextTop = Number.isFinite(top) ? Math.max(0, Math.round(top)) : this.insets.top;
    const nextBottom = Number.isFinite(bottom) ? Math.max(0, Math.round(bottom)) : this.insets.bottom;
    if (nextTop === this.insets.top && nextBottom === this.insets.bottom) return;
    this.insets = { top: nextTop, bottom: nextBottom };
    this.layout();
  }

  /** 计算扣除顶部 Chrome 栏与底部状态栏后，网页内容区可用矩形 */
  contentBounds() {
    const [width, height] = this.window.getContentSize();
    const availableHeight = Math.max(0, height - this.insets.top - this.insets.bottom);
    return { x: 0, y: this.insets.top, width, height: availableHeight };
  }

  layout() {
    if (this.window.isDestroyed()) return;
    const bounds = this.contentBounds();
    const active = this.tabs.get(this.activeTabId);
    if (active) active.view.setBounds(bounds);
  }

  getActiveTab() {
    return this.tabs.get(this.activeTabId) || null;
  }

  findTabByContentsId(contentsId) {
    for (const tab of this.tabs.values()) {
      if (tab.webContentsId === contentsId) return tab;
    }
    return null;
  }

  /**
   * 创建新标签及其沙箱隔离的 WebContentsView。
   * 支持通过 insertAfterId 插在来源标签右侧（如中键/新标签打开链接），
   * 先以隐藏态挂载并绑定事件，再按需激活，最后异步触发页面加载。
   */
  create({ url, activate = true, insertAfterId = null } = {}) {
    const targetUrl = url || this.defaultNewTabUrl();
    const id = nextTabId();

    const webPreferences = {
      preload: INTERNAL_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true
    };
    if (this.targetSession) {
      webPreferences.session = this.targetSession;
    }

    const view = new WebContentsView({ webPreferences });
    view.setBackgroundColor('#ffffff');

    const initialTitle = getInternalPageTitle(targetUrl) || 'Untitled';
    const tab = {
      id,
      view,
      webContentsId: view.webContents.id,
      title: initialTitle,
      url: targetUrl,
      displayUrl: formatDisplayUrl(targetUrl),
      favicon: '',
      loading: !isInternalUrl(targetUrl),
      canGoBack: false,
      canGoForward: false,
      security: getSecurityState(targetUrl),
      muted: false,
      audible: false,
      zoomFactor: 100,
      failed: null
    };

    this.tabs.set(id, tab);
    if (insertAfterId && this.order.includes(insertAfterId)) {
      const idx = this.order.indexOf(insertAfterId);
      this.order.splice(idx + 1, 0, id);
    } else {
      this.order.push(id);
    }

    this.window.contentView.addChildView(view);
    view.setVisible(false);
    view.setBounds(this.contentBounds());

    this.wireTabEvents(tab);

    if (activate || !this.activeTabId) {
      this.activate(id);
    }
    this.emitSnapshot();

    view.webContents.loadURL(targetUrl).catch(() => {
      this.queuePatch(id, { loading: false });
    });

    return id;
  }

  /** 为标签底层 WebContents 绑定导航生命周期、媒体、查找、加载错误及新窗口拦截事件 */
  wireTabEvents(tab) {
    const contents = tab.view.webContents;

    /** 提取当前 URL、安全状态与前后导航可用性；内置页面同步重置标题并清空站点图标 */
    const syncNavigation = (explicitUrl) => {
      if (contents.isDestroyed()) return {};
      const currentUrl = explicitUrl || contents.getURL() || tab.url;
      const internalTitle = getInternalPageTitle(currentUrl);
      const patch = {
        url: currentUrl,
        displayUrl: formatDisplayUrl(currentUrl),
        security: getSecurityState(currentUrl),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward()
      };
      if (internalTitle) {
        patch.title = internalTitle;
        patch.favicon = '';
      }
      return patch;
    };

    attachWebContextMenu(contents, {
      window: this.window,
      tabManager: this,
      windowManager: this.windowManager,
      store: this.store
    });

    attachShortcuts(contents, {
      window: this.window,
      tabManager: this,
      windowManager: this.windowManager,
      store: this.store
    });

    contents.on('did-start-loading', () => {
      this.queuePatch(tab.id, { loading: true, failed: null });
    });

    contents.on('did-stop-loading', () => {
      const nav = syncNavigation();
      this.queuePatch(tab.id, { loading: false, ...nav });
      // 仅在非隐私窗口中将 HTTP(S) 页面写入本地历史
      if (!this.isPrivate && nav.url && /^https?:/i.test(nav.url)) {
        this.store.recordVisit(nav.url, tab.title, tab.favicon);
      }
    });

    contents.on('did-navigate', (_event, url) => {
      this.queuePatch(tab.id, { ...syncNavigation(url), failed: null });
      if (tab.id === this.activeTabId) {
        this.dismissOmnibox();
        this.send(MAIN_TO_CHROME.STATUS_URL, { url: '' });
      }
    });

    // SPA 路由/hash 变更仅响应主框架，忽略 iframe 内部跳转
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.queuePatch(tab.id, syncNavigation(url));
    });

    contents.on('page-title-updated', (_event, title) => {
      if (!title) return;
      this.queuePatch(tab.id, { title });
    });

    contents.on('page-favicon-updated', (_event, favicons) => {
      const icon = Array.isArray(favicons) && favicons.length > 0 ? favicons[0] : '';
      this.queuePatch(tab.id, { favicon: icon });
      if (!this.isPrivate && icon && /^https?:/i.test(tab.url)) {
        this.store.recordVisit(tab.url, tab.title, icon);
      }
    });

    contents.on('update-target-url', (_event, url) => {
      if (tab.id === this.activeTabId) {
        this.send(MAIN_TO_CHROME.STATUS_URL, { url: url || '' });
      }
    });

    contents.on('found-in-page', (_event, result) => {
      if (tab.id === this.activeTabId) {
        this.send(MAIN_TO_CHROME.FIND_RESULT, {
          activeMatchOrdinal: result.activeMatchOrdinal || 0,
          matches: result.matches || 0,
          finalUpdate: Boolean(result.finalUpdate)
        });
      }
    });

    contents.on('media-started-playing', () => {
      this.queuePatch(tab.id, { audible: true });
    });

    contents.on('media-paused', () => {
      this.queuePatch(tab.id, { audible: false });
    });

    /**
     * 主框架加载失败处理：跳转至内置 safari://error 页面展示错误详情。
     * - 忽略子框架失败与 ERR_ABORTED(-3，常见于用户主动停止或快速重定向)
     * - 若失败地址本身已是错误页，直接中止以防无限错误重定向循环
     */
    contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (validatedURL && validatedURL.startsWith(INTERNAL_URLS.ERROR)) return;
      const failedInfo = {
        errorCode,
        errorDescription: errorDescription || 'ERR_FAILED',
        url: validatedURL || tab.url
      };
      this.queuePatch(tab.id, { loading: false, failed: failedInfo });
      const errorPageUrl = `${INTERNAL_URLS.ERROR}?url=${encodeURIComponent(failedInfo.url)}&code=${encodeURIComponent(String(errorCode))}&desc=${encodeURIComponent(failedInfo.errorDescription)}`;
      contents.loadURL(errorPageUrl).catch(() => {});
    });

    /**
     * 拦截 window.open / target="_blank"：统一由标签或受管窗口承接，禁用原生未受控弹窗。
     * 非 HTTP(S)/内置协议仅放行 EXTERNAL_SAFE_PROTOCOLS 白名单交由系统外部程序打开。
     */
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'save-to-disk') return { action: 'allow' };
      if (/^https?:/i.test(url) || isInternalUrl(url)) {
        if (disposition === 'new-window') {
          this.windowManager.createWindow({ isPrivate: this.isPrivate, initialUrl: url });
        } else {
          this.create({
            url,
            activate: disposition !== 'background-tab',
            insertAfterId: tab.id
          });
        }
      } else {
        try {
          const parsed = new URL(url);
          if (EXTERNAL_SAFE_PROTOCOLS.has(parsed.protocol)) {
            shell.openExternal(url).catch(() => {});
          }
        } catch {
          // Ignore malformed external URL
        }
      }
      return { action: 'deny' };
    });
  }

  /**
   * 切换活动标签：隐藏旧视图、将目标视图置前并应用当前内容区尺寸，
   * 随后调用 omnibox.raise() 确保 Omnibox 浮层始终保持在最顶层 Z-order。
   */
  activate(id) {
    const tab = this.tabs.get(id);
    if (!tab || this.activeTabId === id) return;

    this.dismissOmnibox();

    const previous = this.tabs.get(this.activeTabId);
    if (previous) {
      previous.view.setVisible(false);
    }

    this.activeTabId = id;
    this.window.contentView.addChildView(tab.view);
    tab.view.setBounds(this.contentBounds());
    tab.view.setVisible(true);
    this.omnibox.raise();
    this.send(MAIN_TO_CHROME.STATUS_URL, { url: '' });
    this.emitSnapshot();
  }

  /** 响应标签栏拖拽排序，将 fromId 移动到 toId 所在索引位置 */
  reorder(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const fromIdx = this.order.indexOf(fromId);
    const toIdx = this.order.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    this.order.splice(fromIdx, 1);
    this.order.splice(toIdx, 0, fromId);
    this.emitSnapshot();
  }

  duplicate(id) {
    const tab = this.tabs.get(id ?? this.activeTabId);
    if (!tab) return null;
    return this.create({ url: tab.url, activate: true, insertAfterId: tab.id });
  }

  /**
   * 关闭指定标签（默认当前活动标签）：
   * - 非隐私模式下将非空白页压入 closedStack 供 Ctrl+Shift+T 恢复
   * - 关闭窗口内最后一个标签时直接关闭宿主 BrowserWindow
   * - 关闭活动标签时优先激活原位置右侧标签，不存在则回退到左侧相邻标签
   */
  close(id) {
    const targetId = id ?? this.activeTabId;
    const tab = this.tabs.get(targetId);
    if (!tab) return;

    if (!this.isPrivate && tab.url && !tab.url.startsWith(INTERNAL_URLS.BLANK)) {
      this.closedStack.push({ url: tab.url, title: tab.title });
      if (this.closedStack.length > MAX_CLOSED_STACK) {
        this.closedStack.shift();
      }
    }

    const index = this.order.indexOf(targetId);
    this.order.splice(index, 1);
    this.tabs.delete(targetId);
    this.pendingPatches.delete(targetId);

    try {
      this.window.contentView.removeChildView(tab.view);
    } catch {
      // Ignore
    }
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close();
    }

    if (this.order.length === 0) {
      this.activeTabId = null;
      if (!this.window.isDestroyed()) {
        this.window.close();
      }
      return;
    }

    if (this.activeTabId === targetId) {
      this.activeTabId = null;
      const fallback = this.order[index] ?? this.order[index - 1];
      if (fallback) this.activate(fallback);
    }

    this.emitSnapshot();
  }

  closeOthers(keepId) {
    const toClose = this.order.filter((id) => id !== keepId);
    for (const id of toClose) {
      this.close(id);
    }
  }

  reopenClosed() {
    const last = this.closedStack.pop();
    if (!last || !last.url) return null;
    return this.create({ url: last.url, activate: true });
  }

  /** 按步长循环切换标签（支持正负偏移量实现前后翻页） */
  cycleTab(delta) {
    if (this.order.length <= 1) return;
    const current = this.order.indexOf(this.activeTabId);
    const next = (current + delta + this.order.length) % this.order.length;
    this.activate(this.order[next]);
  }

  /** 按 0 基位置激活标签（负数索引约定跳转到最后一个标签，用于 Ctrl+9） */
  activateByPosition(index) {
    if (this.order.length === 0) return;
    const targetIdx = index < 0 ? this.order.length - 1 : Math.min(index, this.order.length - 1);
    this.activate(this.order[targetIdx]);
  }

  /** 打开内置功能页；若当前窗口已存在同前缀标签则直接聚焦复用，避免重复打开 */
  openOrFocusInternal(internalUrl) {
    for (const id of this.order) {
      const tab = this.tabs.get(id);
      if (tab && tab.url && tab.url.toLowerCase().startsWith(internalUrl.toLowerCase())) {
        this.activate(id);
        return id;
      }
    }
    return this.create({ url: internalUrl, activate: true });
  }

  /** 窗口关闭时释放防抖定时器、Omnibox 浮层及所有标签的底层 WebContents */
  destroyAll() {
    this.clearPatchTimer();
    this.omniboxSession = null;
    this.omnibox.destroy();
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    }
    this.tabs.clear();
    this.order = [];
    this.activeTabId = null;
  }

  /** 安全获取目标（或当前活动）标签未销毁的 WebContents 后再执行回调 */
  withContents(id, action) {
    const tab = this.tabs.get(id ?? this.activeTabId);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    action(tab.view.webContents, tab);
  }

  /** 解析用户输入（网址或搜索词）并导航；先下发乐观补丁以即时刷新地址栏显示 */
  navigate(id, rawInput) {
    const engineId = this.store.getSettings().searchEngine;
    const url = toNavigableUrl(rawInput, engineId);
    if (!url) return;

    if (!this.activeTabId && !id) {
      this.create({ url, activate: true });
      return;
    }

    this.withContents(id, (contents, tab) => {
      this.queuePatch(tab.id, {
        url,
        displayUrl: formatDisplayUrl(url),
        security: getSecurityState(url),
        loading: !isInternalUrl(url),
        failed: null
      });
      contents.loadURL(url).catch(() => this.queuePatch(tab.id, { loading: false }));
    });
  }

  search(id, query) {
    const text = String(query || '').trim();
    if (!text) return;
    const engineId = this.store.getSettings().searchEngine;
    const url = getSearchUrl(text, engineId);
    this.navigate(id, url);
  }

  goBack(id) {
    this.withContents(id, (contents) => {
      if (contents.navigationHistory.canGoBack()) {
        contents.navigationHistory.goBack();
      }
    });
  }

  goForward(id) {
    this.withContents(id, (contents) => {
      if (contents.navigationHistory.canGoForward()) {
        contents.navigationHistory.goForward();
      }
    });
  }

  /** 提取当前标签最多 12 条后退或前进历史项，供工具栏导航按钮菜单展示 */
  getNavigationEntries(direction) {
    const tab = this.getActiveTab();
    if (!tab || tab.view.webContents.isDestroyed()) return [];
    const nav = tab.view.webContents.navigationHistory;
    if (typeof nav.getAllEntries !== 'function' || typeof nav.getActiveIndex !== 'function') {
      return [];
    }
    const entries = nav.getAllEntries();
    const activeIndex = nav.getActiveIndex();
    const list = [];
    if (direction === 'back') {
      for (let i = activeIndex - 1; i >= 0 && list.length < 12; i -= 1) {
        list.push({ index: i, title: entries[i].title || entries[i].url, url: entries[i].url });
      }
    } else if (direction === 'forward') {
      for (let i = activeIndex + 1; i < entries.length && list.length < 12; i += 1) {
        list.push({ index: i, title: entries[i].title || entries[i].url, url: entries[i].url });
      }
    }
    return list;
  }

  goToHistoryIndex(index) {
    this.withContents(null, (contents) => {
      const nav = contents.navigationHistory;
      if (typeof nav.goToIndex === 'function') {
        nav.goToIndex(index);
      }
    });
  }

  reload(id, { ignoreCache = false } = {}) {
    this.withContents(id, (contents) => {
      if (ignoreCache) contents.reloadIgnoringCache();
      else contents.reload();
    });
  }

  stop(id) {
    this.withContents(id, (contents) => contents.stop());
  }

  toggleMute(id) {
    this.withContents(id, (contents, tab) => {
      const next = !contents.isAudioMuted();
      contents.setAudioMuted(next);
      this.queuePatch(tab.id, { muted: next });
    });
  }

  /** 步进调整缩放级别（范围 [-3, 4]），并换算为百分比通知 Chrome UI */
  zoom(id, action) {
    this.withContents(id, (contents, tab) => {
      let level = contents.getZoomLevel();
      if (action === 'in') level = Math.min(4, level + 0.5);
      else if (action === 'out') level = Math.max(-3, level - 0.5);
      else level = 0;
      contents.setZoomLevel(level);
      const zoomFactor = Math.round(contents.getZoomFactor() * 100);
      this.queuePatch(tab.id, { zoomFactor });
    });
  }

  find(text, options = {}) {
    const query = String(text || '');
    this.withContents(null, (contents) => {
      if (!query) {
        contents.stopFindInPage('clearSelection');
        this.send(MAIN_TO_CHROME.FIND_RESULT, { activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
        return;
      }
      contents.findInPage(query, {
        forward: options.forward !== false,
        findNext: Boolean(options.findNext),
        matchCase: Boolean(options.matchCase)
      });
    });
  }

  stopFind() {
    this.withContents(null, (contents) => {
      contents.stopFindInPage('clearSelection');
    });
  }

  toggleDevTools(id) {
    this.withContents(id, (contents) => {
      if (contents.isDevToolsOpened()) contents.closeDevTools();
      else contents.openDevTools({ mode: 'bottom' });
    });
  }

  printActive() {
    this.withContents(null, (contents) => {
      contents.print({});
    });
  }

  // --- Omnibox ---

  /** 根据地址栏输入实时计算建议并驱动 Omnibox 浮层显示；无匹配时自动收起 */
  omniboxQuery(anchor, text) {
    const settings = this.store.getSettings();
    const items = suggest(text, {
      history: this.store.getHistory(),
      bookmarks: this.store.getAllFlatBookmarks(),
      searchEngine: settings.searchEngine
    });
    if (items.length === 0) {
      this.dismissOmnibox({ notify: false });
      return { count: 0 };
    }
    this.omniboxSession = { items, anchor, selectedIndex: -1 };
    this.omnibox.show(anchor, items, -1);
    return { count: items.length };
  }

  omniboxMove(index) {
    if (!this.omniboxSession) return;
    const { items, anchor } = this.omniboxSession;
    const clamped = clampIndex(index, items.length);
    this.omniboxSession.selectedIndex = clamped;
    this.omnibox.show(anchor, items, clamped);
  }

  omniboxHover(index) {
    this.omniboxMove(index);
  }

  /** 确认选中建议项：收起浮层、在当前标签导航并回传格式化地址更新输入框 */
  omniboxAccept(index) {
    if (!this.omniboxSession) return;
    const { items } = this.omniboxSession;
    const resolvedIdx = Number.isInteger(index) ? index : this.omniboxSession.selectedIndex;
    const selectedIndex = clampIndex(resolvedIdx, items.length);
    if (selectedIndex < 0) return;
    const { url } = items[selectedIndex];
    this.dismissOmnibox({ notify: false });
    if (this.activeTabId) this.navigate(this.activeTabId, url);
    else this.create({ url, activate: true });
    this.send(MAIN_TO_CHROME.OMNIBOX_ACCEPTED, { url, displayUrl: formatDisplayUrl(url) });
  }

  omniboxCancel() {
    this.dismissOmnibox({ notify: false });
  }

  /** 关闭 Omnibox 浮层；由主进程被动触发（如切换标签/导航）时可通知 Chrome 同步失焦状态 */
  dismissOmnibox({ notify = true } = {}) {
    const wasActive = this.omniboxSession !== null || this.omnibox.visible;
    this.omniboxSession = null;
    this.omnibox.clear();
    if (notify && wasActive) {
      this.send(MAIN_TO_CHROME.OMNIBOX_DISMISSED, {});
    }
  }

  // --- Serialization & messaging ---

  /** 剥离不可序列化的 WebContentsView 引用，生成可跨 IPC 传输的窗口标签快照 */
  serialize() {
    return {
      activeTabId: this.activeTabId,
      isPrivate: this.isPrivate,
      tabs: this.order.map((id) => {
        const { view, ...rest } = this.tabs.get(id);
        return rest;
      })
    };
  }

  /** 导出用于会话恢复的 URL 列表，过滤掉临时错误页地址 */
  getSessionUrls() {
    return this.order
      .map((id) => this.tabs.get(id)?.url)
      .filter((url) => Boolean(url) && !url.startsWith(INTERNAL_URLS.ERROR));
  }

  send(channel, payload) {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) return;
    this.window.webContents.send(channel, payload);
  }

  /** 结构性变更（增删/切换/重排标签）时立即下发全量快照 */
  emitSnapshot() {
    this.send(MAIN_TO_CHROME.TAB_SNAPSHOT, this.serialize());
  }

  /**
   * 标签属性增量补丁入队：先同步更新内存状态，再在 PATCH_DEBOUNCE_MS 窗口内合并同一标签的多次变更，
   * 避免加载阶段 loading/title/favicon/url 密集事件引发高频 IPC 渲染抖动。
   */
  queuePatch(id, patch) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    Object.assign(tab, patch);

    const pending = this.pendingPatches.get(id);
    if (pending) Object.assign(pending, patch);
    else this.pendingPatches.set(id, { ...patch });

    if (this.patchTimer) return;
    this.patchTimer = setTimeout(() => this.flushPatches(), PATCH_DEBOUNCE_MS);
  }

  /** 将防抖窗口内累积的各标签补丁一次性打包发送至 Chrome 渲染层 */
  flushPatches() {
    this.clearPatchTimer();
    if (this.pendingPatches.size === 0) return;
    const patches = [...this.pendingPatches].map(([id, patch]) => ({ id, patch }));
    this.pendingPatches.clear();
    this.send(MAIN_TO_CHROME.TAB_PATCH, { activeTabId: this.activeTabId, patches });
  }

  clearPatchTimer() {
    if (!this.patchTimer) return;
    clearTimeout(this.patchTimer);
    this.patchTimer = null;
  }
}

module.exports = { TabManager };
