'use strict';

const shell = window.safariShell;

const elements = {
  chrome: document.getElementById('chrome'),
  titlebar: document.getElementById('titlebar'),
  title: document.getElementById('title'),
  minimize: document.getElementById('btn-minimize'),
  maximize: document.getElementById('btn-maximize'),
  close: document.getElementById('btn-close'),
  back: document.getElementById('btn-back'),
  forward: document.getElementById('btn-forward'),
  reloadStop: document.getElementById('btn-reload-stop'),
  addBookmark: document.getElementById('btn-add-bookmark'),
  locationForm: document.getElementById('location-form'),
  locationBar: document.getElementById('location-bar'),
  locationCapsule: document.querySelector('#location-form .capsule-wrapper'),
  locationProgress: document.getElementById('location-progress'),
  searchForm: document.getElementById('search-form'),
  searchBar: document.getElementById('search-bar'),
  tabbar: document.getElementById('tabbar'),
  newTab: document.getElementById('btn-new-tab'),
  bookmarksBar: document.getElementById('bookmarks-bar')
};

const state = {
  tabs: [],
  activeTabId: null,
  locationBarDirty: false
};

const omnibox = {
  open: false,
  count: 0,
  selectedIndex: -1,
  blurTimer: null
};

const SEARCH_ENDPOINT = 'https://duckduckgo.com/?q=';
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const HOSTLIKE_PATTERN = /^[^\s/?#]+\.[^\s/?#]{2,}(?:[/?#]|$)/;

let progressFrame = null;
let progressValue = 0;

function toNavigableUrl(rawInput) {
  const input = rawInput.trim();
  if (!input) return null;
  if (SCHEME_PATTERN.test(input)) return input;
  if (input.startsWith('localhost') || HOSTLIKE_PATTERN.test(input)) return `https://${input}`;
  return SEARCH_ENDPOINT + encodeURIComponent(input);
}

function activeTab() {
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}

function getAnchor() {
  const rect = elements.locationCapsule.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom, width: rect.width };
}

function cancelBlurTimer() {
  if (omnibox.blurTimer !== null) {
    clearTimeout(omnibox.blurTimer);
    omnibox.blurTimer = null;
  }
}

function scheduleBlurClose() {
  cancelBlurTimer();
  omnibox.blurTimer = setTimeout(() => {
    omnibox.blurTimer = null;
    closeOmnibox();
  }, 140);
}

function closeOmnibox() {
  if (!omnibox.open) return;
  cancelBlurTimer();
  omnibox.open = false;
  omnibox.count = 0;
  omnibox.selectedIndex = -1;
  shell.omnibox.cancel();
}

async function queryOmnibox() {
  const text = elements.locationBar.value.trim();
  if (!text) {
    closeOmnibox();
    return;
  }
  const { count } = await shell.omnibox.query(getAnchor(), text);
  omnibox.open = count > 0;
  omnibox.count = count;
  omnibox.selectedIndex = -1;
}

function moveOmnibox(delta) {
  if (!omnibox.open) return;
  omnibox.selectedIndex = Math.max(-1, Math.min(omnibox.count - 1, omnibox.selectedIndex + delta));
  shell.omnibox.move(omnibox.selectedIndex);
}

function setProgress(value) {
  elements.locationProgress.style.setProperty('--progress', String(value));
}

function rampProgress() {
  progressValue += (0.9 - progressValue) * 0.05;
  setProgress(progressValue);
  progressFrame = requestAnimationFrame(rampProgress);
}

function syncProgress() {
  const loading = Boolean(activeTab()?.loading);
  if (loading && progressFrame === null) {
    progressValue = 0.08;
    setProgress(progressValue);
    progressFrame = requestAnimationFrame(rampProgress);
  } else if (!loading && progressFrame !== null) {
    cancelAnimationFrame(progressFrame);
    progressFrame = null;
    setProgress(1);
    setTimeout(() => setProgress(0), 180);
  }
}

function renderToolbar() {
  const tab = activeTab();

  elements.back.disabled = !tab?.canGoBack;
  elements.forward.disabled = !tab?.canGoForward;
  elements.reloadStop.textContent = tab?.loading ? '\u2715' : '\u21BB';
  elements.reloadStop.setAttribute('aria-label', tab?.loading ? 'Stop' : 'Reload');
  elements.title.textContent = tab?.title || 'Safari';

  const hasFocus = document.activeElement === elements.locationBar;
  if (!hasFocus && !state.locationBarDirty) {
    elements.locationBar.value = tab?.url ?? '';
  }

  syncProgress();
}

function createTabElement(tab) {
  const isActive = tab.id === state.activeTabId;

  const item = document.createElement('div');
  item.className = 'tab';
  item.dataset.tabId = tab.id;
  item.setAttribute('role', 'tab');
  item.setAttribute('aria-selected', String(isActive));

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'tab-close';
  closeButton.dataset.closeTabId = tab.id;
  closeButton.setAttribute('aria-label', 'Close tab');
  closeButton.textContent = '\u2715';

  const favicon = document.createElement('span');
  favicon.className = 'tab-favicon';

  const label = document.createElement('span');
  label.className = 'tab-title';
  label.textContent = tab.loading ? 'Loading\u2026' : tab.title || 'Untitled';

  item.append(closeButton, favicon, label);
  return item;
}

function renderTabs() {
  const nodes = state.tabs.map(createTabElement);
  elements.tabbar.replaceChildren(...nodes, elements.newTab);
}

function render() {
  renderTabs();
  renderToolbar();
}

function applySnapshot(snapshot) {
  state.tabs = snapshot.tabs;
  state.activeTabId = snapshot.activeTabId;
  state.locationBarDirty = false;
  render();
}

function applyPatches({ activeTabId, patches }) {
  state.activeTabId = activeTabId;
  for (const { id, patch } of patches) {
    const tab = state.tabs.find((candidate) => candidate.id === id);
    if (tab) Object.assign(tab, patch);
  }
  render();
}

function reportChromeInsets() {
  shell.chrome.setInsets({ top: elements.chrome.getBoundingClientRect().height, bottom: 0 });
}

elements.minimize.addEventListener('click', () => shell.window.minimize());
elements.maximize.addEventListener('click', () => shell.window.toggleMaximize());
elements.close.addEventListener('click', () => shell.window.close());

elements.back.addEventListener('click', () => shell.tabs.back(state.activeTabId));
elements.forward.addEventListener('click', () => shell.tabs.forward(state.activeTabId));
elements.newTab.addEventListener('click', () => shell.tabs.create({}));

elements.addBookmark.addEventListener('click', () => {
  const tab = activeTab();
  if (!tab || !tab.url) return;
  const title = tab.title || tab.url;
  const url = tab.url;
  const bookmark = document.createElement('a');
  bookmark.href = '#';
  bookmark.className = 'bookmark';
  bookmark.dataset.url = url;
  bookmark.textContent = title.length > 20 ? title.slice(0, 20) + '…' : title;
  elements.bookmarksBar.appendChild(bookmark);
});

elements.reloadStop.addEventListener('click', () => {
  if (activeTab()?.loading) shell.tabs.stop(state.activeTabId);
  else shell.tabs.reload(state.activeTabId);
});

elements.locationForm.addEventListener('submit', (event) => {
  event.preventDefault();
  closeOmnibox();
  const url = toNavigableUrl(elements.locationBar.value);
  if (!url) return;
  state.locationBarDirty = false;
  elements.locationBar.blur();
  if (state.activeTabId) shell.tabs.navigate(state.activeTabId, url);
  else shell.tabs.create({ url });
});

elements.searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = elements.searchBar.value.trim();
  if (!query) return;
  const url = SEARCH_ENDPOINT + encodeURIComponent(query);
  elements.searchBar.blur();
  if (state.activeTabId) shell.tabs.navigate(state.activeTabId, url);
  else shell.tabs.create({ url });
});

elements.locationBar.addEventListener('keydown', (event) => {
  if (!omnibox.open) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveOmnibox(1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveOmnibox(-1);
  } else if (event.key === 'Enter' && omnibox.selectedIndex >= 0) {
    event.preventDefault();
    cancelBlurTimer();
    omnibox.open = false;
    omnibox.count = 0;
    omnibox.selectedIndex = -1;
    elements.locationBar.blur();
    shell.omnibox.accept(omnibox.selectedIndex);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeOmnibox();
    elements.locationBar.value = activeTab()?.url ?? '';
    elements.locationBar.blur();
  }
});

elements.locationBar.addEventListener('input', () => {
  state.locationBarDirty = true;
  queryOmnibox();
});

elements.locationBar.addEventListener('focus', () => elements.locationBar.select());

elements.locationBar.addEventListener('blur', () => {
  state.locationBarDirty = false;
  if (omnibox.open) scheduleBlurClose();
  renderToolbar();
});

elements.tabbar.addEventListener('click', (event) => {
  const closeTarget = event.target.closest('[data-close-tab-id]');
  if (closeTarget) {
    shell.tabs.close(closeTarget.dataset.closeTabId);
    return;
  }
  const tabTarget = event.target.closest('[data-tab-id]');
  if (tabTarget) shell.tabs.activate(tabTarget.dataset.tabId);
});

elements.bookmarksBar.addEventListener('click', (event) => {
  event.preventDefault();
  const bookmark = event.target.closest('.bookmark[data-url]');
  if (!bookmark) return;
  const url = bookmark.dataset.url;
  if (!url) return;
  if (state.activeTabId) shell.tabs.navigate(state.activeTabId, url);
  else shell.tabs.create({ url });
});

elements.titlebar.addEventListener('dblclick', () => shell.window.toggleMaximize());

shell.window.onStateChange(({ maximized }) => {
  elements.maximize.textContent = maximized ? '\u2750' : '\u25A1';
  elements.maximize.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
});

shell.tabs.onSnapshot(applySnapshot);
shell.tabs.onPatch(applyPatches);

shell.omnibox.onAccepted(({ url }) => {
  cancelBlurTimer();
  omnibox.open = false;
  omnibox.count = 0;
  omnibox.selectedIndex = -1;
  state.locationBarDirty = false;
  elements.locationBar.value = url;
  elements.locationBar.blur();
});

shell.omnibox.onDismissed(() => {
  cancelBlurTimer();
  omnibox.open = false;
  omnibox.count = 0;
  omnibox.selectedIndex = -1;
});

new ResizeObserver(reportChromeInsets).observe(elements.chrome);

reportChromeInsets();
render();
shell.tabs.create({});
