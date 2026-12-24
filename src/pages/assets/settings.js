/**
 * Safari 5 内置偏好设置页脚本（safari://settings）
 * 职责：管理 General / Appearance / Privacy / About 四个偏好面板的切换与标题同步，
 * 将各项配置控件与主进程 Store 双向同步（支持 URL hash 直达指定分页与降级本地更新），
 * 并处理新建无痕窗口、按范围清理历史及版本信息展示。
 */
'use strict';

(function initSettingsPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 各分页对应的模拟窗口标题栏文案
  const TAB_TITLES = {
    general: 'General',
    appearance: 'Appearance',
    privacy: 'Privacy',
    about: 'About Safari'
  };

  // 标题栏与分页导航/面板容器引用
  const windowTitleEl = document.getElementById('prefs-window-title');
  const tabButtons = Array.from(document.querySelectorAll('.prefs-tab[data-tab]'));
  const panes = {
    general: document.getElementById('pane-general'),
    appearance: document.getElementById('pane-appearance'),
    privacy: document.getElementById('pane-privacy'),
    about: document.getElementById('pane-about')
  };

  // General 面板表单控件引用
  const searchEngineSelect = document.getElementById('pref-search-engine');
  const newWindowSelect = document.getElementById('pref-new-window');
  const newTabSelect = document.getElementById('pref-new-tab');
  const homepageForm = document.getElementById('homepage-form');
  const homepageInput = document.getElementById('pref-homepage');
  const homepageDefaultBtn = document.getElementById('homepage-default-btn');
  const restoreSessionCheckbox = document.getElementById('pref-restore-session');
  const generalNoticeEl = document.getElementById('general-notice');

  // Appearance 面板控件引用
  const bookmarksBarCheckbox = document.getElementById('pref-bookmarks-bar');
  const statusBarCheckbox = document.getElementById('pref-status-bar');
  const topSitesGridSelect = document.getElementById('pref-topsites-grid');

  // Privacy 面板控件引用
  const openPrivateBtn = document.getElementById('open-private-btn');
  const privacyClearRangeSelect = document.getElementById('privacy-clear-range');
  const privacyClearBtn = document.getElementById('privacy-clear-btn');
  const privacyNoticeEl = document.getElementById('privacy-notice');

  // About 面板图标与运行时版本号节点引用
  const aboutIconImg = document.getElementById('about-icon-img');
  const verElectronEl = document.getElementById('ver-electron');
  const verChromeEl = document.getElementById('ver-chrome');
  const verNodeEl = document.getElementById('ver-node');

  // 当前状态快照及行内提示条自动隐藏定时器
  let currentState = null;
  let generalNoticeTimer = null;
  let privacyNoticeTimer = null;

  // 在指定面板内展示 3 秒后自动消失的操作反馈提示（重复触发时重置旧定时器）
  function showNotice(el, message, timerRefName) {
    el.textContent = message;
    el.classList.remove('hidden');
    if (timerRefName === 'general' && generalNoticeTimer) {
      clearTimeout(generalNoticeTimer);
    }
    if (timerRefName === 'privacy' && privacyNoticeTimer) {
      clearTimeout(privacyNoticeTimer);
    }
    const timer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3000);
    if (timerRefName === 'general') generalNoticeTimer = timer;
    if (timerRefName === 'privacy') privacyNoticeTimer = timer;
  }

  // 切换当前激活的偏好分页，并同步更新标题栏文案、选项卡高亮态及 aria-selected 属性
  function activateTab(tabKey) {
    const key = panes[tabKey] ? tabKey : 'general';
    windowTitleEl.textContent = TAB_TITLES[key] || 'Preferences';
    tabButtons.forEach((btn) => {
      const isActive = btn.dataset.tab === key;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    Object.entries(panes).forEach(([paneKey, paneEl]) => {
      if (paneEl) paneEl.classList.toggle('active', paneKey === key);
    });
  }

  // 提交局部偏好设置补丁到主进程持久化；无桥接环境时回退为本地状态合并重绘
  async function updateSettings(patch) {
    const api = SafariPage.getApi();
    if (api && api.settings && typeof api.settings.update === 'function') {
      await api.settings.update(patch);
      await refresh();
    } else if (currentState) {
      currentState.settings = { ...currentState.settings, ...patch };
      render();
    }
  }

  // 重建默认搜索引擎下拉选项并恢复选中项
  function populateSearchEngines(engines, selectedId) {
    const list = Array.isArray(engines) && engines.length > 0 ? engines : [];
    searchEngineSelect.textContent = '';
    for (const engine of list) {
      const opt = document.createElement('option');
      opt.value = engine.id;
      opt.textContent = engine.name || engine.id;
      searchEngineSelect.appendChild(opt);
    }
    if (selectedId) {
      searchEngineSelect.value = selectedId;
    }
  }

  // 将最新全局状态同步到各分页的表单控件与运行时版本表
  function render() {
    if (!currentState) return;
    SafariPage.renderPrivateBanner('private-banner', currentState.isPrivate);

    const settings = currentState.settings || {};
    populateSearchEngines(currentState.searchEngines, settings.searchEngine || 'google');

    newWindowSelect.value = settings.newWindowOpens || 'topsites';
    newTabSelect.value = settings.newTabOpens || 'topsites';
    // 用户正在编辑主页输入框时不覆盖其未保存内容，防止后台更新广播打断输入
    if (document.activeElement !== homepageInput) {
      homepageInput.value = settings.homepage || 'safari://topsites';
    }
    restoreSessionCheckbox.checked = Boolean(settings.restoreSession);

    bookmarksBarCheckbox.checked = Boolean(settings.showBookmarksBar);
    statusBarCheckbox.checked = Boolean(settings.showStatusBar);
    topSitesGridSelect.value = String([6, 12, 24].includes(Number(settings.topSitesGrid)) ? Number(settings.topSitesGrid) : 12);

    const versions = currentState.versions || {};
    verElectronEl.textContent = versions.electron || '—';
    verChromeEl.textContent = versions.chrome || '—';
    verNodeEl.textContent = versions.node || '—';
  }

  // 拉取最新配置状态并刷新全部面板控件
  async function refresh() {
    currentState = await SafariPage.loadState();
    render();
  }

  // --- 分页切换与各项偏好变更事件绑定 ---

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activateTab(btn.dataset.tab);
    });
  });

  searchEngineSelect.addEventListener('change', () => {
    updateSettings({ searchEngine: searchEngineSelect.value });
  });

  newWindowSelect.addEventListener('change', () => {
    updateSettings({ newWindowOpens: newWindowSelect.value });
  });

  newTabSelect.addEventListener('change', () => {
    updateSettings({ newTabOpens: newTabSelect.value });
  });

  homepageForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const normalized = SafariPage.normalizeInputUrl(homepageInput.value);
    if (!normalized) return;
    homepageInput.value = normalized;
    await updateSettings({ homepage: normalized });
    showNotice(generalNoticeEl, `Homepage updated to ${normalized}.`, 'general');
  });

  homepageDefaultBtn.addEventListener('click', async () => {
    homepageInput.value = 'safari://topsites';
    await updateSettings({ homepage: 'safari://topsites' });
    showNotice(generalNoticeEl, 'Homepage reset to Top Sites.', 'general');
  });

  restoreSessionCheckbox.addEventListener('change', () => {
    updateSettings({ restoreSession: restoreSessionCheckbox.checked });
  });

  bookmarksBarCheckbox.addEventListener('change', () => {
    updateSettings({ showBookmarksBar: bookmarksBarCheckbox.checked });
  });

  statusBarCheckbox.addEventListener('change', () => {
    updateSettings({ showStatusBar: statusBarCheckbox.checked });
  });

  topSitesGridSelect.addEventListener('change', () => {
    updateSettings({ topSitesGrid: Number(topSitesGridSelect.value) });
  });

  openPrivateBtn.addEventListener('click', async () => {
    const api = SafariPage.getApi();
    if (api && typeof api.openPrivateWindow === 'function') {
      await api.openPrivateWindow();
    }
  });

  privacyClearBtn.addEventListener('click', async () => {
    const api = SafariPage.getApi();
    if (!api || !api.history || typeof api.history.clear !== 'function') return;
    const range = privacyClearRangeSelect.value || 'all';
    const labels = {
      hour: 'the last hour',
      day: 'today',
      week: 'the past week',
      all: 'all time'
    };
    await api.history.clear(range);
    showNotice(privacyNoticeEl, `Cleared browsing history for ${labels[range] || 'selected range'}.`, 'privacy');
  });

  // 图标资源缺失时优雅隐藏，避免显示破损占位图
  if (aboutIconImg) {
    aboutIconImg.addEventListener('error', () => {
      aboutIconImg.style.display = 'none';
    });
  }

  // 支持通过 safari://settings#about 等 URL hash 锚点直接定位初始分页
  const initialHash = String(window.location.hash || '').replace(/^#/, '').toLowerCase();
  if (panes[initialHash]) {
    activateTab(initialHash);
  }

  // 订阅外部设置变更（如菜单栏切换书签栏/状态栏）以保持多窗口视图同步
  SafariPage.subscribeUpdates(() => {
    refresh();
  });

  refresh();
})();
