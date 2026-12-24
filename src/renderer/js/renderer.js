/**
 * Safari 5 浏览器主外壳渲染脚本（Chrome Renderer）
 *
 * 通过 preload 暴露的 window.safariShell 与 Electron 主进程双向通信，负责：
 * 1. 维护并渲染标题栏、工具栏、书签栏、标签栏、页内查找条与底部状态栏；
 * 2. 协调地址栏 Omnibox 浮层查询（querySeq 防异步竞态）与键盘导航；
 * 3. 驱动地址栏内嵌进度条（progressState.tabId 避免切换标签时闪满）；
 * 4. 监听外壳尺寸变化（ResizeObserver）并将上下 insets 同步至主进程以定位网页 WebContentsView。
 */
'use strict';

/** 预加载脚本注入的安全 IPC API 桥接对象 */
const shell = window.safariShell;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 浏览器内置协议页面地址常量 */
const INTERNAL_URLS = Object.freeze({
  TOP_SITES: 'safari://topsites',
  HISTORY: 'safari://history',
  BOOKMARKS: 'safari://bookmarks',
  DOWNLOADS: 'safari://downloads',
  SETTINGS: 'safari://settings',
  ERROR: 'safari://error',
  BLANK: 'safari://blank'
});

/** 搜索引擎键名到界面展示名称的映射（用于搜索框 placeholder 与按钮 tooltip） */
const SEARCH_ENGINE_NAMES = Object.freeze({
  google: 'Google',
  bing: 'Bing',
  duckduckgo: 'DuckDuckGo',
  baidu: 'Baidu',
  yahoo: 'Yahoo!'
});

/** 一次性缓存外壳所有静态 DOM 节点引用，避免高频渲染重复查询 */
const elements = {
  chrome: document.getElementById('chrome'),
  titlebar: document.getElementById('titlebar'),
  title: document.getElementById('title'),
  privateBadge: document.getElementById('private-badge'),
  minimize: document.getElementById('btn-minimize'),
  maximize: document.getElementById('btn-maximize'),
  close: document.getElementById('btn-close'),
  back: document.getElementById('btn-back'),
  forward: document.getElementById('btn-forward'),
  addBookmark: document.getElementById('btn-add-bookmark'),
  locationForm: document.getElementById('location-form'),
  locationCapsule: document.getElementById('location-capsule'),
  locationProgress: document.getElementById('location-progress'),
  locationIcon: document.getElementById('location-icon'),
  locationBar: document.getElementById('location-bar'),
  reloadStop: document.getElementById('btn-reload-stop'),
  searchForm: document.getElementById('search-form'),
  searchEngineBtn: document.getElementById('btn-search-engine'),
  searchBar: document.getElementById('search-bar'),
  searchClear: document.getElementById('btn-search-clear'),
  pageMenu: document.getElementById('btn-page-menu'),
  settingsMenu: document.getElementById('btn-settings-menu'),
  bookmarksBar: document.getElementById('bookmarks-bar'),
  bookmarksItems: document.getElementById('bookmarks-items'),
  topSitesBtn: document.getElementById('btn-top-sites'),
  allBookmarksBtn: document.getElementById('btn-all-bookmarks'),
  tabbar: document.getElementById('tabbar'),
  tabsStrip: document.getElementById('tabs-strip'),
  newTab: document.getElementById('btn-new-tab'),
  findBar: document.getElementById('find-bar'),
  findInput: document.getElementById('find-input'),
  findCount: document.getElementById('find-count'),
  findPrev: document.getElementById('btn-find-prev'),
  findNext: document.getElementById('btn-find-next'),
  findClose: document.getElementById('btn-find-close'),
  statusBar: document.getElementById('status-bar'),
  statusText: document.getElementById('status-text'),
  statusZoom: document.getElementById('status-zoom')
};

/**
 * 渲染层全局镜像状态
 * tabs / activeTabId / settings / bookmarks 均以主进程推送为单一事实来源；
 * locationBarDirty 标记用户正在编辑地址栏，阻止后台标签补丁覆盖未提交的输入内容。
 */
const state = {
  tabs: [],
  activeTabId: null,
  isPrivate: false,
  locationBarDirty: false,
  settings: {
    searchEngine: 'google',
    showBookmarksBar: true,
    showStatusBar: true
  },
  bookmarks: [],
  hoveredUrl: '',
  findOpen: false
};

/**
 * Omnibox 下拉浮层协调状态
 * - querySeq：每次发起查询或关闭浮层时自增，用于丢弃晚到的异步 IPC 响应，防止竞态覆盖或误弹窗；
 * - blurTimer：地址栏失焦后的延迟关闭定时器（200ms），为点击浮层建议项留出时间窗口。
 */
const omnibox = {
  open: false,
  count: 0,
  selectedIndex: -1,
  blurTimer: null,
  querySeq: 0
};

/**
 * 地址栏加载进度条动画状态机
 * - tabId：记录进度条当前归属的标签 ID；切换标签时若 tabId 变化则直接重置或重新起跑，
 *          避免上一个加载中标签切到已加载完毕的标签时误触发“闪满 100%”收尾动画；
 * - frame：requestAnimationFrame 句柄，同时充当“是否正在加载动画中”的标志；
 * - fadeTimer：加载完成冲到 100% 后的淡出收尾定时器。
 */
const progressState = {
  tabId: null,
  frame: null,
  fadeTimer: null,
  value: 0
};

/** 当前正在拖拽排序的标签 ID；非空时冻结 renderTabs()，防止重绘销毁拖拽源节点导致拖放中断 */
let draggingTabId = null;
/** 添加书签成功后的蓝色脉冲高亮清除定时器 */
let bookmarkPulseTimer = null;
/** 上一次上报给主进程的上下视口边距缓存，用于去重减少无效 IPC 布局重算 */
let lastInsets = { top: -1, bottom: -1 };

/* --- 安全内联 SVG 辅助工厂（使用 createElementNS 满足严格 CSP） --- */

/** 通用 SVG 构造器：使用命名空间 DOM API 组装矢量图标，避免 innerHTML 触发安全风险 */
function createSvg(viewBox, width, height, children, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (className) svg.setAttribute('class', className);
  for (const [tag, attrs] of children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

/** HTTPS 安全连接挂锁图标 */
function makeLockSvg() {
  return createSvg('0 0 14 14', 12, 12, [
    ['path', {
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.4',
      d: 'M4.3 6.2V4.7a2.7 2.7 0 0 1 5.4 0v1.5'
    }],
    ['rect', {
      x: '3.1',
      y: '6.1',
      width: '7.8',
      height: '5.8',
      rx: '1.2',
      fill: 'currentColor'
    }]
  ]);
}

/** Safari 内置页面（safari://）指南针图标 */
function makeCompassSvg(size = 13) {
  return createSvg('0 0 14 14', size, size, [
    ['circle', {
      cx: '7',
      cy: '7',
      r: '5.5',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.25'
    }],
    ['polygon', {
      points: '9.8,4.2 7.8,7.8 4.2,9.8 6.2,6.2',
      fill: 'currentColor'
    }]
  ]);
}

/** 缺省网页 / favicon 加载失败兜底地球图标 */
function makeGlobeSvg(size = 13) {
  return createSvg('0 0 14 14', size, size, [
    ['circle', {
      cx: '7',
      cy: '7',
      r: '5.3',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.15'
    }],
    ['ellipse', {
      cx: '7',
      cy: '7',
      rx: '2.5',
      ry: '5.3',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.0'
    }],
    ['path', {
      d: 'M2 7h10M2.8 4.5h8.4M2.8 9.5h8.4',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '0.95'
    }]
  ]);
}

/** 不安全页面警告三角图标 */
function makeWarningSvg() {
  return createSvg('0 0 14 14', 12, 12, [
    ['path', {
      fill: 'currentColor',
      d: 'M7 1.5L1.2 12h11.6L7 1.5zm-.7 3.8h1.4v3.4H6.3V5.3zm0 4.4h1.4v1.3H6.3V9.7z'
    }]
  ]);
}

/** 标签页关闭叉号图标 */
function makeCloseSvg() {
  return createSvg('0 0 10 10', 9, 9, [
    ['path', {
      stroke: 'currentColor',
      'stroke-width': '1.4',
      'stroke-linecap': 'round',
      d: 'M2.3 2.3l5.4 5.4M7.7 2.3L2.3 7.7'
    }]
  ]);
}

/** 标签页发声 / 静音喇叭图标 */
function makeAudioSvg(muted) {
  if (muted) {
    return createSvg('0 0 14 14', 12, 12, [
      ['path', {
        fill: 'currentColor',
        d: 'M2 5.2h2.4l3-2.6v8.8l-3-2.6H2V5.2z'
      }],
      ['path', {
        stroke: 'currentColor',
        'stroke-width': '1.4',
        'stroke-linecap': 'round',
        d: 'M9.3 5l3 4M12.3 5l-3 4'
      }]
    ]);
  }
  return createSvg('0 0 14 14', 12, 12, [
    ['path', {
      fill: 'currentColor',
      d: 'M2 5.2h2.4l3-2.6v8.8l-3-2.6H2V5.2z'
    }],
    ['path', {
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.3',
      'stroke-linecap': 'round',
      d: 'M9.3 5.1a2.6 2.6 0 0 1 0 3.8M11 3.6a4.7 4.7 0 0 1 0 6.8'
    }]
  ]);
}

/** 书签栏文件夹下拉小三角图标 */
function makeFolderChevronSvg() {
  return createSvg('0 0 8 8', 8, 8, [
    ['path', {
      fill: 'currentColor',
      d: 'M1.4 2.4h5.2L4 5.8z'
    }]
  ], 'icon bookmark-folder-chevron');
}

/* --- 通用辅助函数 --- */

/** 获取当前激活标签页的数据对象 */
function activeTab() {
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}

/** 计算指定 DOM 元素在窗口内的底部左对齐锚点，供主进程定位原生菜单与 Omnibox 浮层 */
function getAnchorForElement(el) {
  const rect = el.getBoundingClientRect();
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.bottom),
    width: Math.round(rect.width)
  };
}

/** 归一化 URL（忽略协议、www 前缀与尾部斜杠），用于判断当前页是否已收藏 */
function normalizeBookmarkUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${host}${pathname}`;
  } catch {
    return String(url || '').toLowerCase().replace(/\/+$/, '');
  }
}

/** 递归遍历书签树（含嵌套文件夹），判断目标 HTTP(S) 地址是否已存在于书签中 */
function isUrlBookmarked(url) {
  if (!url || !/^https?:/i.test(url)) return false;
  const needle = normalizeBookmarkUrl(url);
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.type === 'folder' && Array.isArray(node.children)) {
        if (walk(node.children)) return true;
      } else if (node.url && normalizeBookmarkUrl(node.url) === needle) {
        return true;
      }
    }
    return false;
  };
  return walk(state.bookmarks);
}

/** 切换无痕浏览深灰蓝主题类名与标题栏徽标显隐 */
function applyPrivateMode(isPrivate) {
  state.isPrivate = Boolean(isPrivate);
  document.body.classList.toggle('is-private', state.isPrivate);
  elements.privateBadge.classList.toggle('is-hidden', !state.isPrivate);
}

/**
 * 测量顶部外壳（#chrome）与底部状态栏（#status-bar）的像素高度并上报给主进程。
 * 主进程据此设置网页 WebContentsView 的上下留白（insets）；通过 lastInsets 去重避免无效布局 IPC。
 */
function reportChromeInsets() {
  const top = Math.ceil(elements.chrome.getBoundingClientRect().height);
  const bottom = elements.statusBar.classList.contains('is-hidden')
    ? 0
    : Math.ceil(elements.statusBar.getBoundingClientRect().height);
  if (top === lastInsets.top && bottom === lastInsets.bottom) return;
  lastInsets = { top, bottom };
  shell.chrome.setInsets({ top, bottom });
}

/* --- Omnibox 自动补全浮层协调（防异步竞态与失焦延迟） --- */

/** 取消待执行的失焦关闭定时器 */
function cancelBlurTimer() {
  if (omnibox.blurTimer !== null) {
    clearTimeout(omnibox.blurTimer);
    omnibox.blurTimer = null;
  }
}

/**
 * 地址栏失焦后延迟 200ms 再关闭浮层：
 * 若用户点击浮层中的某条建议，主进程会在窗口期内完成 pick 并下发 onAccepted，避免浮层先一步被关闭。
 */
function scheduleBlurClose() {
  cancelBlurTimer();
  omnibox.blurTimer = setTimeout(() => {
    omnibox.blurTimer = null;
    closeOmnibox();
  }, 200);
}

/**
 * 关闭 Omnibox 本地状态并使在途查询失效（自增 querySeq）。
 * @param {object} [options]
 * @param {boolean} [options.notifyMain=true] 是否通知主进程隐藏浮层（由主进程回调触发时传 false 避免循环调用）
 */
function closeOmnibox({ notifyMain = true } = {}) {
  omnibox.querySeq += 1;
  cancelBlurTimer();
  const wasOpen = omnibox.open;
  omnibox.open = false;
  omnibox.count = 0;
  omnibox.selectedIndex = -1;
  if (notifyMain && wasOpen) {
    shell.omnibox.cancel();
  }
}

/**
 * 向主进程发起地址栏自动补全查询。
 * 并发安全设计：每次查询递增 omnibox.querySeq 并记录本地 seq；
 * await 返回后若 seq 已过期（说明有更新的输入、回车提交或关闭操作）或地址栏已失焦，
 * 则丢弃该过期响应，并在主进程已弹出浮层时立即补发 cancel() 将其收回，杜绝异步竞态误弹窗。
 */
async function queryOmnibox() {
  const seq = ++omnibox.querySeq;
  const text = elements.locationBar.value.trim();
  if (!text) {
    closeOmnibox();
    return;
  }
  const res = await shell.omnibox.query(getAnchorForElement(elements.locationCapsule), text);
  const count = res?.count ?? 0;
  if (seq !== omnibox.querySeq || document.activeElement !== elements.locationBar) {
    if (count > 0) {
      shell.omnibox.cancel();
    }
    return;
  }
  omnibox.open = count > 0;
  omnibox.count = count;
  omnibox.selectedIndex = -1;
}

/** 响应键盘上下方向键，在 [-1, count - 1] 范围内移动浮层高亮索引并同步主进程 */
function moveOmnibox(delta) {
  if (!omnibox.open) return;
  omnibox.selectedIndex = Math.max(-1, Math.min(omnibox.count - 1, omnibox.selectedIndex + delta));
  shell.omnibox.move(omnibox.selectedIndex);
}

/* --- 地址栏内嵌加载进度条（切换标签无闪满设计） --- */

/** 写入 CSS 自定义属性 --progress，驱动进度条宽度 */
function setProgressVar(value) {
  elements.locationProgress.style.setProperty('--progress', String(value));
}

/** 清理所有进行中的 rAF 渐进帧与淡出定时器 */
function clearProgressTimers() {
  if (progressState.frame !== null) {
    cancelAnimationFrame(progressState.frame);
    progressState.frame = null;
  }
  if (progressState.fadeTimer !== null) {
    clearTimeout(progressState.fadeTimer);
    progressState.fadeTimer = null;
  }
}

/** 立即归零并隐藏进度条（无过渡动画），用于切换至空闲标签或淡出结束后重置 */
function resetProgressImmediately() {
  clearProgressTimers();
  progressState.value = 0;
  elements.locationProgress.classList.remove('is-active', 'is-finishing');
  setProgressVar(0);
}

/** 指数渐近缓动：每帧向 92% 逼近剩余距离的 4.5%，避免真实完成前提前触顶 */
function rampProgress() {
  progressState.value += (0.92 - progressState.value) * 0.045;
  setProgressVar(progressState.value);
  progressState.frame = requestAnimationFrame(rampProgress);
}

/** 从指定初始比例启动进度条渐进动画 */
function startProgressRamp(initialValue) {
  clearProgressTimers();
  progressState.value = initialValue;
  elements.locationProgress.classList.remove('is-finishing');
  elements.locationProgress.classList.add('is-active');
  setProgressVar(progressState.value);
  progressState.frame = requestAnimationFrame(rampProgress);
}

/**
 * 根据当前激活标签的 loading 状态同步地址栏进度条。
 * 防闪满核心逻辑：通过比对 progressState.tabId 区分“切换标签”与“同一标签加载完成”——
 * 只有同一个标签从 loading 变为 !loading 时才执行冲刺 100% + 180ms 淡出；
 * 若发生标签切换，则立即重置或从 14% 直接接续，彻底消除切标签时错误闪满的视觉瑕疵。
 */
function syncProgress() {
  const tab = activeTab();
  const tabId = tab?.id ?? null;
  const loading = Boolean(tab?.loading);

  // 发生了标签页切换：直接按新标签状态硬切，绝不播放旧标签的 100% 完成闪满动画
  if (tabId !== progressState.tabId) {
    progressState.tabId = tabId;
    if (loading) {
      startProgressRamp(0.14);
    } else {
      resetProgressImmediately();
    }
    return;
  }

  if (!tabId) {
    resetProgressImmediately();
    return;
  }

  if (loading && progressState.frame === null) {
    // 同一标签刚进入加载态：从 8% 起步缓动推进
    startProgressRamp(0.08);
  } else if (!loading && progressState.frame !== null) {
    // 同一标签加载完毕：快速拉满至 100%，借助 CSS .is-finishing 完成 180ms 淡出后归零
    clearProgressTimers();
    progressState.value = 1;
    setProgressVar(1);
    elements.locationProgress.classList.add('is-active', 'is-finishing');
    progressState.fadeTimer = setTimeout(() => {
      progressState.fadeTimer = null;
      resetProgressImmediately();
    }, 180);
  }
}

/* --- 界面渲染（地址栏图标、状态栏、工具栏、标签栏、书签栏） --- */

/** 根据安全等级（secure / internal / insecure）或站点 favicon 渲染地址栏左侧图标 */
function renderLocationIcon(tab) {
  const security = tab?.security || 'none';
  elements.locationIcon.className = `location-icon security-${security}`;
  elements.locationIcon.replaceChildren();

  if (security === 'secure') {
    elements.locationIcon.title = 'Secure Connection (HTTPS)';
    elements.locationIcon.appendChild(makeLockSvg());
  } else if (security === 'internal') {
    elements.locationIcon.title = 'Safari Page';
    elements.locationIcon.appendChild(makeCompassSvg(13));
  } else if (security === 'insecure') {
    elements.locationIcon.title = 'Not Secure';
    elements.locationIcon.appendChild(makeWarningSvg());
  } else if (tab?.favicon) {
    elements.locationIcon.title = tab.title || 'Website';
    const img = document.createElement('img');
    img.src = tab.favicon;
    img.alt = '';
    // favicon 加载失败时降级为默认地球图标
    img.addEventListener('error', () => {
      elements.locationIcon.replaceChildren(makeGlobeSvg(13));
    }, { once: true });
    elements.locationIcon.appendChild(img);
  } else {
    elements.locationIcon.title = 'Address';
    elements.locationIcon.appendChild(makeGlobeSvg(13));
  }
}

/** 渲染底部状态栏：优先展示悬停链接 URL，其次展示加载中提示，并在非 100% 缩放时显示快捷重置按钮 */
function renderStatusBar() {
  const tab = activeTab();
  const showStatus = state.settings.showStatusBar !== false;
  elements.statusBar.classList.toggle('is-hidden', !showStatus);

  if (state.hoveredUrl) {
    elements.statusText.textContent = state.hoveredUrl;
  } else if (tab?.loading && tab?.url) {
    elements.statusText.textContent = `Loading ${tab.url}…`;
  } else {
    elements.statusText.textContent = '';
  }

  const zoom = tab?.zoomFactor ?? 100;
  if (zoom !== 100) {
    elements.statusZoom.textContent = `${zoom}%`;
    elements.statusZoom.classList.remove('is-hidden');
  } else {
    elements.statusZoom.classList.add('is-hidden');
  }

  reportChromeInsets();
}

/** 同步工具栏所有控件（前进/后退、刷新/停止、标题、收藏态、地址文本、搜索引擎提示与进度条） */
function renderToolbar() {
  const tab = activeTab();
  const loading = Boolean(tab?.loading);

  elements.back.disabled = !tab?.canGoBack;
  elements.forward.disabled = !tab?.canGoForward;

  elements.reloadStop.classList.toggle('is-loading', loading);
  elements.reloadStop.setAttribute('aria-label', loading ? 'Stop' : 'Reload');
  elements.reloadStop.title = loading ? 'Stop Loading (Esc)' : 'Reload Page (Ctrl+R)';

  const pageTitle = tab?.title || 'Safari';
  elements.title.textContent = state.isPrivate ? `${pageTitle} — Private Browsing` : pageTitle;
  document.title = elements.title.textContent;

  elements.addBookmark.classList.toggle('is-bookmarked', isUrlBookmarked(tab?.url));
  elements.addBookmark.disabled = !tab?.url || !/^https?:/i.test(tab.url);

  renderLocationIcon(tab);

  // 仅当地址栏未聚焦且用户未手动改动内容时，才用标签页 URL 覆写输入框
  const hasFocus = document.activeElement === elements.locationBar;
  if (!hasFocus && !state.locationBarDirty) {
    const shown = typeof tab?.displayUrl === 'string' ? tab.displayUrl : (tab?.url ?? '');
    elements.locationBar.value = shown;
  }

  const engineName = SEARCH_ENGINE_NAMES[state.settings.searchEngine] || 'Google';
  elements.searchBar.placeholder = engineName;
  elements.searchEngineBtn.title = `Search with ${engineName} (Click to switch)`;

  syncProgress();
  renderStatusBar();
}

/** 构建标签页左侧图标容器：加载旋转器 > 内置页指南针 > 站点 favicon > 默认地球 */
function createTabFavicon(tab) {
  const container = document.createElement('span');
  container.className = 'tab-favicon';

  if (tab.loading) {
    const spinner = document.createElement('span');
    spinner.className = 'tab-spinner';
    container.appendChild(spinner);
    return container;
  }

  if (tab.security === 'internal') {
    container.appendChild(makeCompassSvg(13));
    return container;
  }

  if (tab.favicon) {
    const img = document.createElement('img');
    img.src = tab.favicon;
    img.alt = '';
    img.draggable = false;
    img.addEventListener('error', () => {
      container.replaceChildren(makeGlobeSvg(12));
    }, { once: true });
    container.appendChild(img);
    return container;
  }

  container.appendChild(makeGlobeSvg(12));
  return container;
}

/** 构建单个可拖拽的标签页 DOM 节点（含关闭按钮、图标、标题与按需显示的音频静音键） */
function createTabElement(tab) {
  const isActive = tab.id === state.activeTabId;

  const item = document.createElement('div');
  item.className = 'tab';
  item.dataset.tabId = tab.id;
  item.draggable = true;
  item.setAttribute('role', 'tab');
  item.setAttribute('aria-selected', String(isActive));
  item.title = tab.title ? `${tab.title}${tab.url ? `\n${tab.url}` : ''}` : (tab.url || 'Untitled');

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'tab-close';
  closeButton.dataset.closeTabId = tab.id;
  closeButton.setAttribute('aria-label', 'Close tab');
  closeButton.title = 'Close Tab';
  closeButton.appendChild(makeCloseSvg());

  const favicon = createTabFavicon(tab);

  const label = document.createElement('span');
  label.className = 'tab-title';
  label.textContent = tab.title || (tab.loading ? 'Loading…' : 'Untitled');

  item.append(closeButton, favicon, label);

  if (tab.audible || tab.muted) {
    const audioBtn = document.createElement('button');
    audioBtn.type = 'button';
    audioBtn.className = tab.muted ? 'tab-audio is-muted' : 'tab-audio';
    audioBtn.dataset.muteTabId = tab.id;
    audioBtn.setAttribute('aria-label', tab.muted ? 'Unmute tab' : 'Mute tab');
    audioBtn.title = tab.muted ? 'Unmute Tab' : 'Mute Tab';
    audioBtn.appendChild(makeAudioSvg(Boolean(tab.muted)));
    item.appendChild(audioBtn);
  }

  return item;
}

/** 全量刷新标签栏列表 */
function renderTabs() {
  const nodes = state.tabs.map(createTabElement);
  elements.tabsStrip.replaceChildren(...nodes);
}

/** 根据配置与书签数据渲染书签栏（仅展示 bar !== false 的顶层链接和文件夹），并同步 insets */
function renderBookmarksBar() {
  const visible = state.settings.showBookmarksBar !== false;
  elements.bookmarksBar.classList.toggle('is-hidden', !visible);

  const nodes = [];
  for (const item of state.bookmarks) {
    if (!item || item.bar === false) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.bookmarkId = item.id;

    const label = document.createElement('span');
    label.className = 'bookmark-item-label';
    label.textContent = item.title || item.url || 'Untitled';

    if (item.type === 'folder') {
      btn.className = 'bookmark-item bookmark-folder';
      btn.dataset.folderId = item.id;
      btn.title = item.title || 'Folder';
      btn.append(label, makeFolderChevronSvg());
    } else if (item.url) {
      btn.className = 'bookmark-item';
      btn.dataset.url = item.url;
      btn.title = `${item.title || item.url}\n${item.url}`;
      btn.appendChild(label);
    } else {
      continue;
    }
    nodes.push(btn);
  }

  elements.bookmarksItems.replaceChildren(...nodes);
  reportChromeInsets();
}

/** 主渲染入口：拖拽排序进行期间暂缓重建标签栏 DOM，避免拖放源被移除导致手势中断 */
function render() {
  if (!draggingTabId) {
    renderTabs();
  }
  renderToolbar();
}

/** 应用主进程推送的全量标签页快照（窗口初始化、增删/重排标签时触发） */
function applySnapshot(snapshot) {
  if (!snapshot) return;
  const prevActiveId = state.activeTabId;
  state.tabs = Array.isArray(snapshot.tabs) ? snapshot.tabs : [];
  state.activeTabId = snapshot.activeTabId ?? null;
  if (typeof snapshot.isPrivate === 'boolean') {
    applyPrivateMode(snapshot.isPrivate);
  }
  // 切换标签后清空旧页面的查找计数，防止显示错位
  if (prevActiveId !== state.activeTabId && state.findOpen) {
    elements.findCount.textContent = '';
    elements.findCount.classList.remove('no-match');
  }
  state.locationBarDirty = false;
  render();
}

/** 应用主进程推送的增量标签补丁（如标题、加载态、favicon、缩放比例等局部变更） */
function applyPatches({ activeTabId, patches }) {
  const prevActiveId = state.activeTabId;
  if (activeTabId !== undefined) {
    state.activeTabId = activeTabId;
  }
  if (Array.isArray(patches)) {
    for (const { id, patch } of patches) {
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (tab && patch) Object.assign(tab, patch);
    }
  }
  if (prevActiveId !== state.activeTabId && state.findOpen) {
    elements.findCount.textContent = '';
    elements.findCount.classList.remove('no-match');
  }
  render();
}

/* --- 快捷业务动作 --- */

/** 将当前激活的 HTTP(S) 页面一键加入书签栏，并触发 450ms Aqua 蓝色脉冲反馈 */
async function addCurrentTabBookmark() {
  const tab = activeTab();
  if (!tab || !tab.url || !/^https?:/i.test(tab.url)) return;
  await shell.bookmarks.add({
    title: tab.title || tab.url,
    url: tab.url,
    bar: true
  });
  elements.addBookmark.classList.add('is-added-pulse');
  if (bookmarkPulseTimer) clearTimeout(bookmarkPulseTimer);
  bookmarkPulseTimer = setTimeout(() => {
    bookmarkPulseTimer = null;
    elements.addBookmark.classList.remove('is-added-pulse');
  }, 450);
}

/** 在当前标签导航，或按需（中键 / Ctrl+点击 / 无活动标签）在新标签中打开指定 URL */
function navigateOrCreate(url, { newTab = false } = {}) {
  if (!url) return;
  if (newTab || !state.activeTabId) {
    shell.tabs.create({ url, activate: true });
  } else {
    shell.tabs.navigate(state.activeTabId, url);
  }
}

/* --- 页内查找条控制 --- */

/** 展开页内查找条、同步外壳高度 insets，并聚焦全选已有关键词以便立即继续检索 */
function openFindBar() {
  state.findOpen = true;
  elements.findBar.classList.remove('is-hidden');
  reportChromeInsets();
  elements.findInput.focus();
  elements.findInput.select();
  const existing = elements.findInput.value;
  if (existing) {
    shell.tabs.find(existing, { forward: true, findNext: false });
  }
}

/** 收起页内查找条、清除网页高亮与计数，并重新上报缩减后的 top inset */
function closeFindBar() {
  if (!state.findOpen) return;
  state.findOpen = false;
  elements.findBar.classList.add('is-hidden');
  elements.findCount.textContent = '';
  elements.findCount.classList.remove('no-match');
  shell.tabs.stopFind();
  reportChromeInsets();
}

/** 触发一次页内查找（空词则停止高亮）；findNext=false 表示新输入，true 表示跳至上/下一处 */
function triggerFind(forward, findNext) {
  const query = elements.findInput.value;
  if (!query) {
    elements.findCount.textContent = '';
    elements.findCount.classList.remove('no-match');
    shell.tabs.stopFind();
    return;
  }
  shell.tabs.find(query, { forward, findNext });
}

/* --- 前进/后退按钮长按与右键历史菜单 --- */

/**
 * 为前进/后退按钮绑定复合手势：
 * - 左键短按：执行常规单步后退/前进；
 * - 左键长按 >= 400ms：在按钮下方弹出原生历史记录菜单，并通过 longPressOpened 屏蔽松手后的 click；
 * - 右键点击：直接弹出对应方向的历史记录菜单。
 */
function wireNavButton(button, direction, onClickAction) {
  let pressTimer = null;
  let longPressOpened = false;

  const clearPress = () => {
    if (pressTimer !== null) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  button.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || button.disabled) return;
    longPressOpened = false;
    clearPress();
    pressTimer = setTimeout(() => {
      pressTimer = null;
      longPressOpened = true;
      shell.menus.navHistory(direction, getAnchorForElement(button));
    }, 400);
  });

  button.addEventListener('mouseup', clearPress);
  button.addEventListener('mouseleave', clearPress);

  button.addEventListener('click', () => {
    clearPress();
    // 若本次按下已触发长按历史菜单，则吞掉随后的 click，防止同时执行单步跳转
    if (longPressOpened) {
      longPressOpened = false;
      return;
    }
    onClickAction();
  });

  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    clearPress();
    if (!button.disabled) {
      shell.menus.navHistory(direction, getAnchorForElement(button));
    }
  });
}

/* --- 窗口标题栏与主工具栏事件绑定 --- */

elements.minimize.addEventListener('click', () => shell.window.minimize());
elements.maximize.addEventListener('click', () => shell.window.toggleMaximize());
elements.close.addEventListener('click', () => shell.window.close());

// 双击标题栏空白处切换窗口最大化/还原（忽略右侧控制按钮与无痕徽标区域）
elements.titlebar.addEventListener('dblclick', (event) => {
  if (event.target.closest('#window-controls, #private-badge')) return;
  shell.window.toggleMaximize();
});

wireNavButton(elements.back, 'back', () => shell.tabs.back(state.activeTabId));
wireNavButton(elements.forward, 'forward', () => shell.tabs.forward(state.activeTabId));

elements.addBookmark.addEventListener('click', () => {
  addCurrentTabBookmark();
});

// 刷新/停止二合一按钮：加载中点击停止，空闲时按住 Shift/Ctrl 点击触发忽略缓存的强制刷新
elements.reloadStop.addEventListener('click', (event) => {
  if (activeTab()?.loading) {
    shell.tabs.stop(state.activeTabId);
  } else {
    shell.tabs.reload(state.activeTabId, { ignoreCache: event.shiftKey || event.ctrlKey });
  }
});

elements.pageMenu.addEventListener('click', () => {
  shell.menus.page(getAnchorForElement(elements.pageMenu));
});

elements.settingsMenu.addEventListener('click', () => {
  shell.menus.settings(getAnchorForElement(elements.settingsMenu));
});

elements.searchEngineBtn.addEventListener('click', () => {
  shell.menus.searchEngines(getAnchorForElement(elements.searchEngineBtn));
});

elements.searchBar.addEventListener('input', () => {
  elements.searchClear.classList.toggle('is-hidden', elements.searchBar.value.length === 0);
});

elements.searchClear.addEventListener('click', () => {
  elements.searchBar.value = '';
  elements.searchClear.classList.add('is-hidden');
  elements.searchBar.focus();
});

elements.searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = elements.searchBar.value.trim();
  if (!query) return;
  elements.searchBar.blur();
  shell.tabs.search(state.activeTabId, query);
});

// 地址栏回车直接提交（未高亮 Omnibox 候选时走原生表单提交）
elements.locationForm.addEventListener('submit', (event) => {
  event.preventDefault();
  closeOmnibox();
  const raw = elements.locationBar.value.trim();
  if (!raw) return;
  state.locationBarDirty = false;
  elements.locationBar.blur();
  shell.tabs.navigate(state.activeTabId, raw);
});

// 地址栏键盘交互：Esc 还原当前页地址并失焦；上下键与回车协同操控 Omnibox 下拉浮层
elements.locationBar.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeOmnibox();
    state.locationBarDirty = false;
    const tab = activeTab();
    elements.locationBar.value = typeof tab?.displayUrl === 'string' ? tab.displayUrl : (tab?.url ?? '');
    elements.locationBar.blur();
    return;
  }
  if (!omnibox.open) {
    if (event.key === 'ArrowDown' && elements.locationBar.value.trim()) {
      event.preventDefault();
      queryOmnibox();
    }
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveOmnibox(1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveOmnibox(-1);
  } else if (event.key === 'Enter' && omnibox.selectedIndex >= 0) {
    // 已选中某条下拉建议：阻断表单 submit，重置本地状态并交由主进程采纳该建议
    event.preventDefault();
    const idx = omnibox.selectedIndex;
    cancelBlurTimer();
    omnibox.querySeq += 1;
    omnibox.open = false;
    omnibox.count = 0;
    omnibox.selectedIndex = -1;
    state.locationBarDirty = false;
    elements.locationBar.blur();
    shell.omnibox.accept(idx);
  }
});

elements.locationBar.addEventListener('input', () => {
  state.locationBarDirty = true;
  queryOmnibox();
});

elements.locationBar.addEventListener('focus', () => {
  const tab = activeTab();
  if (!state.locationBarDirty && tab) {
    elements.locationBar.value = typeof tab.displayUrl === 'string' ? tab.displayUrl : (tab.url || '');
  }
  elements.locationBar.select();
});

// 失焦时若浮层正展开则延迟关闭（等待点击浮层回调）；否则递增 querySeq 作废在途查询
elements.locationBar.addEventListener('blur', () => {
  state.locationBarDirty = false;
  if (omnibox.open) {
    scheduleBlurClose();
  } else {
    omnibox.querySeq += 1;
  }
  renderToolbar();
});

/* --- 书签栏事件绑定（左键导航、中键/Ctrl 新标签打开、文件夹菜单与右键菜单） --- */

elements.topSitesBtn.addEventListener('click', () => {
  navigateOrCreate(INTERNAL_URLS.TOP_SITES);
});
elements.topSitesBtn.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});
elements.topSitesBtn.addEventListener('auxclick', (event) => {
  if (event.button === 1) {
    event.preventDefault();
    navigateOrCreate(INTERNAL_URLS.TOP_SITES, { newTab: true });
  }
});

elements.allBookmarksBtn.addEventListener('click', () => {
  navigateOrCreate(INTERNAL_URLS.BOOKMARKS);
});
elements.allBookmarksBtn.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});
elements.allBookmarksBtn.addEventListener('auxclick', (event) => {
  if (event.button === 1) {
    event.preventDefault();
    navigateOrCreate(INTERNAL_URLS.BOOKMARKS, { newTab: true });
  }
});

// 书签列表事件委托：文件夹弹出原生子菜单，书签链接支持 Ctrl/Cmd 新标签页打开
elements.bookmarksItems.addEventListener('click', (event) => {
  const folderBtn = event.target.closest('[data-folder-id]');
  if (folderBtn) {
    shell.bookmarks.folderMenu(folderBtn.dataset.folderId, getAnchorForElement(folderBtn));
    return;
  }
  const linkBtn = event.target.closest('[data-url]');
  if (linkBtn) {
    navigateOrCreate(linkBtn.dataset.url, { newTab: event.ctrlKey || event.metaKey });
  }
});

// 屏蔽中键按下触发 Windows 自动滚动图标
elements.bookmarksItems.addEventListener('mousedown', (event) => {
  if (event.button === 1 && event.target.closest('[data-url]')) {
    event.preventDefault();
  }
});

elements.bookmarksItems.addEventListener('auxclick', (event) => {
  if (event.button !== 1) return;
  const linkBtn = event.target.closest('[data-url]');
  if (!linkBtn) return;
  event.preventDefault();
  navigateOrCreate(linkBtn.dataset.url, { newTab: true });
});

elements.bookmarksItems.addEventListener('contextmenu', (event) => {
  const item = event.target.closest('[data-bookmark-id]');
  if (!item) return;
  event.preventDefault();
  shell.bookmarks.contextMenu(item.dataset.bookmarkId);
});

/* --- 标签栏事件绑定（切换、关闭、静音、中键关闭、右键菜单与 HTML5 拖拽排序） --- */

elements.newTab.addEventListener('click', () => shell.tabs.create({ activate: true }));

elements.tabsStrip.addEventListener('click', (event) => {
  const closeTarget = event.target.closest('[data-close-tab-id]');
  if (closeTarget) {
    shell.tabs.close(closeTarget.dataset.closeTabId);
    return;
  }
  const muteTarget = event.target.closest('[data-mute-tab-id]');
  if (muteTarget) {
    shell.tabs.toggleMute(muteTarget.dataset.muteTabId);
    return;
  }
  const tabTarget = event.target.closest('[data-tab-id]');
  if (tabTarget) {
    shell.tabs.activate(tabTarget.dataset.tabId);
  }
});

elements.tabsStrip.addEventListener('mousedown', (event) => {
  if (event.button === 1 && event.target.closest('[data-tab-id]')) {
    event.preventDefault();
  }
});

elements.tabsStrip.addEventListener('auxclick', (event) => {
  if (event.button !== 1) return;
  const tabTarget = event.target.closest('[data-tab-id]');
  if (!tabTarget) return;
  event.preventDefault();
  shell.tabs.close(tabTarget.dataset.tabId);
});

elements.tabsStrip.addEventListener('contextmenu', (event) => {
  const tabTarget = event.target.closest('[data-tab-id]');
  if (!tabTarget) return;
  event.preventDefault();
  shell.tabs.contextMenu(tabTarget.dataset.tabId);
});

/** 清理所有标签页上的拖拽插入线与拖拽源半透明状态 */
function clearTabDropIndicators() {
  for (const el of elements.tabsStrip.querySelectorAll('.tab.drag-over-left, .tab.drag-over-right, .tab.is-dragging')) {
    el.classList.remove('drag-over-left', 'drag-over-right', 'is-dragging');
  }
}

// 开始拖拽：从关闭/静音按钮起手时不触发拖拽；记录 draggingTabId 以在拖拽期间冻结标签栏重绘
elements.tabsStrip.addEventListener('dragstart', (event) => {
  if (event.target.closest('.tab-close, .tab-audio')) {
    event.preventDefault();
    return;
  }
  const tabEl = event.target.closest('[data-tab-id]');
  if (!tabEl) return;
  draggingTabId = tabEl.dataset.tabId;
  tabEl.classList.add('is-dragging');
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggingTabId);
  }
});

// 拖拽悬停：根据源/目标索引相对顺序（向右拖插右侧，向左拖插左侧）实时绘制蓝色插入指示线
elements.tabsStrip.addEventListener('dragover', (event) => {
  if (!draggingTabId) return;
  const targetEl = event.target.closest('[data-tab-id]');
  if (!targetEl || targetEl.dataset.tabId === draggingTabId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

  for (const el of elements.tabsStrip.querySelectorAll('.tab.drag-over-left, .tab.drag-over-right')) {
    if (el !== targetEl) el.classList.remove('drag-over-left', 'drag-over-right');
  }

  const fromIdx = state.tabs.findIndex((t) => t.id === draggingTabId);
  const toIdx = state.tabs.findIndex((t) => t.id === targetEl.dataset.tabId);
  const after = fromIdx >= 0 && toIdx >= 0 ? fromIdx < toIdx : event.clientX > targetEl.getBoundingClientRect().left + targetEl.getBoundingClientRect().width / 2;
  targetEl.classList.toggle('drag-over-right', after);
  targetEl.classList.toggle('drag-over-left', !after);
});

elements.tabsStrip.addEventListener('dragleave', (event) => {
  const targetEl = event.target.closest('[data-tab-id]');
  if (targetEl && !targetEl.contains(event.relatedTarget)) {
    targetEl.classList.remove('drag-over-left', 'drag-over-right');
  }
});

// 放下完成排序：清除拖拽锁并通知主进程调整标签顺序（随后由快照推送刷新视图）
elements.tabsStrip.addEventListener('drop', (event) => {
  if (!draggingTabId) return;
  event.preventDefault();
  const targetEl = event.target.closest('[data-tab-id]');
  const fromId = draggingTabId;
  draggingTabId = null;
  clearTabDropIndicators();
  if (!targetEl) {
    renderTabs();
    return;
  }
  const toId = targetEl.dataset.tabId;
  if (fromId && toId && fromId !== toId) {
    shell.tabs.reorder(fromId, toId);
  } else {
    renderTabs();
  }
});

// 拖拽取消或结束兜底：确保解除拖拽冻结并同步标签栏 DOM
elements.tabsStrip.addEventListener('dragend', () => {
  draggingTabId = null;
  clearTabDropIndicators();
  renderTabs();
});

/* --- 页内查找条与状态栏事件绑定 --- */

elements.findInput.addEventListener('input', () => {
  triggerFind(true, false);
});

elements.findBar.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeFindBar();
  }
});

elements.findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    triggerFind(!event.shiftKey, true);
  }
});

elements.findPrev.addEventListener('click', () => triggerFind(false, true));
elements.findNext.addEventListener('click', () => triggerFind(true, true));
elements.findClose.addEventListener('click', () => closeFindBar());

elements.statusZoom.addEventListener('click', () => {
  shell.tabs.zoom(state.activeTabId, 'reset');
});

/* --- 主进程 IPC 事件订阅 --- */

// 监听窗口最大化、失焦与无痕状态变更，同步按钮图标和全局皮肤类名
shell.window.onStateChange((winState) => {
  if (!winState) return;
  const maximized = Boolean(winState.maximized);
  elements.maximize.classList.toggle('is-maximized', maximized);
  elements.maximize.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
  elements.maximize.title = maximized ? 'Restore' : 'Maximize';

  if (typeof winState.focused === 'boolean') {
    document.body.classList.toggle('is-unfocused', !winState.focused);
  }
  if (typeof winState.isPrivate === 'boolean') {
    applyPrivateMode(winState.isPrivate);
    renderToolbar();
  }
});

shell.tabs.onSnapshot(applySnapshot);
shell.tabs.onPatch(applyPatches);

// 监听网页内鼠标悬停链接变化，更新底部状态栏预览文本
shell.chrome.onStatusUrl((payload) => {
  state.hoveredUrl = payload?.url || '';
  renderStatusBar();
});

// 监听网页页内查找命中结果，更新“当前序号 / 总命中数”或标红无匹配状态
shell.chrome.onFindResult((result) => {
  if (!state.findOpen) return;
  const query = elements.findInput.value;
  if (!query) {
    elements.findCount.textContent = '';
    elements.findCount.classList.remove('no-match');
    return;
  }
  const matches = Number(result?.matches) || 0;
  const ordinal = Number(result?.activeMatchOrdinal) || 0;
  if (matches === 0) {
    elements.findCount.textContent = '0 / 0';
    elements.findCount.classList.add('no-match');
  } else {
    elements.findCount.textContent = `${ordinal} / ${matches}`;
    elements.findCount.classList.remove('no-match');
  }
});

// 接收主进程菜单或全局快捷键（Ctrl+L / Ctrl+K / Ctrl+F / Ctrl+D）转发的 UI 指令
shell.chrome.onUiCommand((payload) => {
  const command = payload?.command;
  switch (command) {
    case 'focus-address-bar':
      elements.locationBar.focus();
      elements.locationBar.select();
      break;
    case 'focus-search-bar':
      elements.searchBar.focus();
      elements.searchBar.select();
      break;
    case 'open-find-bar':
      openFindBar();
      break;
    case 'add-bookmark':
      addCurrentTabBookmark();
      break;
    default:
      break;
  }
});

// Omnibox 建议被用户点击采纳：以 notifyMain=false 同步收口本地状态并回填地址栏
shell.omnibox.onAccepted((payload) => {
  closeOmnibox({ notifyMain: false });
  state.locationBarDirty = false;
  const shown = typeof payload?.displayUrl === 'string' ? payload.displayUrl : (payload?.url ?? '');
  elements.locationBar.value = shown;
  elements.locationBar.blur();
});

// 主进程主动关闭 Omnibox 浮层（如窗口失焦或点击网页区）时同步复位本地状态
shell.omnibox.onDismissed(() => {
  closeOmnibox({ notifyMain: false });
});

shell.settings.onUpdated((nextSettings) => {
  if (!nextSettings) return;
  state.settings = { ...state.settings, ...nextSettings };
  renderBookmarksBar();
  renderToolbar();
});

shell.bookmarks.onUpdated((nextBookmarks) => {
  if (!Array.isArray(nextBookmarks)) return;
  state.bookmarks = nextBookmarks;
  renderBookmarksBar();
  renderToolbar();
});

/* --- 外壳尺寸监听（ResizeObserver 同步上下 insets）与首屏引导 --- */

// 持续监听顶部外壳（含书签栏/查找条显隐引起的高度变化）与底部状态栏，
// 一旦高度变动立即通过 reportChromeInsets() 通知主进程重算 WebContentsView 视口边界。
const insetObserver = new ResizeObserver(reportChromeInsets);
insetObserver.observe(elements.chrome);
insetObserver.observe(elements.statusBar);
window.addEventListener('resize', reportChromeInsets);

// 并行拉取持久化配置与书签列表完成首屏初始化
Promise.all([
  shell.settings.get().catch(() => null),
  shell.bookmarks.list().catch(() => null)
]).then(([loadedSettings, loadedBookmarks]) => {
  if (loadedSettings) {
    state.settings = { ...state.settings, ...loadedSettings };
  }
  if (Array.isArray(loadedBookmarks)) {
    state.bookmarks = loadedBookmarks;
  }
  renderBookmarksBar();
  renderToolbar();
  reportChromeInsets();
});

reportChromeInsets();
render();
