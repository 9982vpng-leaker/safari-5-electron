'use strict';

const { WebContentsView, shell } = require('electron');
const { MAIN_TO_CHROME } = require('../../shared/ipc');
const { OmniboxView } = require('../omnibox/omnibox-view');
const { suggest } = require('../omnibox/suggest');

const HOME_URL = 'https://duckduckgo.com/';
const PATCH_DEBOUNCE_MS = 60;

let tabSequence = 0;

function nextTabId() {
  tabSequence += 1;
  return `tab-${tabSequence}`;
}

function seedHistory() {
  const now = Date.now();
  return [
    { url: 'https://www.apple.com/', title: 'Apple', visitCount: 5, lastVisit: now - 1000 },
    { url: 'https://www.yahoo.com/', title: 'Yahoo!', visitCount: 4, lastVisit: now - 2000 },
    { url: 'https://news.ycombinator.com/', title: 'Hacker News', visitCount: 3, lastVisit: now - 3000 },
    { url: 'https://duckduckgo.com/', title: 'DuckDuckGo', visitCount: 3, lastVisit: now - 4000 },
    { url: 'https://www.google.com/', title: 'Google', visitCount: 2, lastVisit: now - 5000 }
  ];
}

function clampIndex(index, length) {
  if (!Number.isInteger(index) || length === 0) return -1;
  if (index < -1) return -1;
  if (index >= length) return length - 1;
  return index;
}

class TabManager {
  constructor(window) {
    this.window = window;
    this.tabs = new Map();
    this.order = [];
    this.activeTabId = null;
    this.insets = { top: 0, bottom: 0 };
    this.pendingPatches = new Map();
    this.patchTimer = null;
    this.omnibox = new OmniboxView(window);
    this.history = seedHistory();
    this.omniboxSession = null;
  }

  setInsets({ top, bottom }) {
    const nextTop = Number.isFinite(top) ? Math.max(0, Math.round(top)) : this.insets.top;
    const nextBottom = Number.isFinite(bottom) ? Math.max(0, Math.round(bottom)) : this.insets.bottom;
    if (nextTop === this.insets.top && nextBottom === this.insets.bottom) return;
    this.insets = { top: nextTop, bottom: nextBottom };
    this.layout();
  }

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

  create({ url = HOME_URL, activate = true } = {}) {
    const id = nextTabId();
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false
      }
    });

    view.setBackgroundColor('#ffffff');

    const tab = {
      id,
      view,
      webContentsId: view.webContents.id,
      title: 'Untitled',
      url,
      loading: false,
      canGoBack: false,
      canGoForward: false
    };

    this.tabs.set(id, tab);
    this.order.push(id);
    this.window.contentView.addChildView(view);
    view.setVisible(false);
    view.setBounds(this.contentBounds());

    this.wireTabEvents(tab);

    if (activate) this.activate(id);
    this.emitSnapshot();

    view.webContents.loadURL(url).catch(() => {
      this.queuePatch(id, { loading: false });
    });

    return id;
  }

  wireTabEvents(tab) {
    const contents = tab.view.webContents;

    const syncNavigationFlags = () => ({
      url: contents.getURL(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward()
    });

    contents.on('did-start-loading', () => this.queuePatch(tab.id, { loading: true }));
    contents.on('did-stop-loading', () => {
      this.queuePatch(tab.id, { loading: false, ...syncNavigationFlags() });
      this.recordVisit(contents.getURL(), tab.title);
    });
    contents.on('did-navigate', () => {
      this.queuePatch(tab.id, syncNavigationFlags());
      if (tab.id === this.activeTabId) this.dismissOmnibox();
    });
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) this.queuePatch(tab.id, syncNavigationFlags());
    });
    contents.on('page-title-updated', (_event, title) => {
      this.queuePatch(tab.id, { title });
    });
    contents.on('page-favicon-updated', (_event, favicons) => {
      this.queuePatch(tab.id, { favicon: favicons[0] });
    });
    contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      this.queuePatch(tab.id, { loading: false, failed: { errorCode, errorDescription, url: validatedURL } });
    });

    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'save-to-disk') return { action: 'allow' };
      if (/^https?:/i.test(url)) {
        this.create({ url, activate: disposition !== 'background-tab' });
      } else {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });
  }

  activate(id) {
    const tab = this.tabs.get(id);
    if (!tab || this.activeTabId === id) return;

    this.dismissOmnibox();

    const previous = this.tabs.get(this.activeTabId);
    if (previous) previous.view.setVisible(false);

    this.activeTabId = id;
    this.window.contentView.addChildView(tab.view);
    tab.view.setBounds(this.contentBounds());
    tab.view.setVisible(true);
    this.omnibox.raise();
    this.emitSnapshot();
  }

  close(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;

    const index = this.order.indexOf(id);
    this.order.splice(index, 1);
    this.tabs.delete(id);
    this.pendingPatches.delete(id);

    this.window.contentView.removeChildView(tab.view);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();

    if (this.activeTabId === id) {
      this.activeTabId = null;
      const fallback = this.order[index] ?? this.order[index - 1];
      if (fallback) this.activate(fallback);
    }

    this.emitSnapshot();
  }

  destroyAll() {
    this.clearPatchTimer();
    this.omniboxSession = null;
    this.omnibox.destroy();
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    this.tabs.clear();
    this.order = [];
    this.activeTabId = null;
  }

  withContents(id, action) {
    const tab = this.tabs.get(id ?? this.activeTabId);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    action(tab.view.webContents, tab);
  }

  navigate(id, url) {
    this.withContents(id, (contents, tab) => {
      this.queuePatch(tab.id, { url, loading: true });
      contents.loadURL(url).catch(() => this.queuePatch(tab.id, { loading: false }));
    });
  }

  goBack(id) {
    this.withContents(id, (contents) => {
      if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    });
  }

  goForward(id) {
    this.withContents(id, (contents) => {
      if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    });
  }

  reload(id) {
    this.withContents(id, (contents) => contents.reload());
  }

  stop(id) {
    this.withContents(id, (contents) => contents.stop());
  }

  recordVisit(url, title) {
    if (!/^https?:/i.test(url)) return;
    const existing = this.history.find((entry) => entry.url === url);
    if (existing) {
      existing.visitCount += 1;
      existing.lastVisit = Date.now();
      if (title) existing.title = title;
      return;
    }
    this.history.push({ url, title: title || url, visitCount: 1, lastVisit: Date.now() });
  }

  omniboxQuery(anchor, text) {
    const items = suggest(text, this.history);
    if (items.length === 0) {
      this.dismissOmnibox({ notify: false });
      return { count: 0 };
    }
    this.omniboxSession = { items, anchor };
    this.omnibox.show(anchor, items, -1);
    return { count: items.length };
  }

  omniboxMove(index) {
    if (!this.omniboxSession) return;
    const { items, anchor } = this.omniboxSession;
    this.omnibox.show(anchor, items, clampIndex(index, items.length));
  }

  omniboxAccept(index) {
    if (!this.omniboxSession) return;
    const { items } = this.omniboxSession;
    const selectedIndex = clampIndex(index, items.length);
    if (selectedIndex < 0) return;
    const { url } = items[selectedIndex];
    this.dismissOmnibox({ notify: false });
    if (this.activeTabId) this.navigate(this.activeTabId, url);
    else this.create({ url });
    this.send(MAIN_TO_CHROME.OMNIBOX_ACCEPTED, { url });
  }

  omniboxCancel() {
    this.dismissOmnibox({ notify: false });
  }

  dismissOmnibox({ notify = true } = {}) {
    const wasActive = this.omniboxSession !== null || this.omnibox.visible;
    this.omniboxSession = null;
    this.omnibox.clear();
    if (notify && wasActive) this.send(MAIN_TO_CHROME.OMNIBOX_DISMISSED, {});
  }

  serialize() {
    return {
      activeTabId: this.activeTabId,
      tabs: this.order.map((id) => {
        const { view, ...rest } = this.tabs.get(id);
        return rest;
      })
    };
  }

  send(channel, payload) {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) return;
    this.window.webContents.send(channel, payload);
  }

  emitSnapshot() {
    this.send(MAIN_TO_CHROME.TAB_SNAPSHOT, this.serialize());
  }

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

module.exports = { TabManager, HOME_URL };
