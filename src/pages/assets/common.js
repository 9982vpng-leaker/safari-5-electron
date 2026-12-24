/**
 * Safari 5 内置页面（safari://）公共运行时与工具库
 * 职责：封装与 preload 注入对象 window.safariInternal 的安全通信，在缺少桥接环境时
 * 自动降级为内置默认状态与原生浏览器导航；同时提供中键/组合键新标签页导航、URL 归一化、
 * 确定性配色与站点图标生成、字节/时间格式化以及无痕横幅控制等公共能力，统一挂载到 window.SafariPage。
 */
'use strict';

(function initSafariPageCommon(global) {
  // 降级兜底搜索引擎列表：无 safariInternal 桥接或主进程返回空列表时使用
  const FALLBACK_SEARCH_ENGINES = [
    { id: 'google', name: 'Google', placeholder: 'Google', url: 'https://www.google.com/search?q=' },
    { id: 'bing', name: 'Bing', placeholder: 'Bing', url: 'https://www.bing.com/search?q=' },
    { id: 'duckduckgo', name: 'DuckDuckGo', placeholder: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
    { id: 'baidu', name: 'Baidu', placeholder: 'Baidu', url: 'https://www.baidu.com/s?wd=' },
    { id: 'yahoo', name: 'Yahoo!', placeholder: 'Yahoo!', url: 'https://search.yahoo.com/search?p=' }
  ];

  // 降级兜底全局状态：独立预览或 IPC 拉取失败时返回其深拷贝，避免页面脚本空指针异常
  const FALLBACK_STATE = {
    settings: {
      homepage: 'safari://topsites',
      newTabOpens: 'topsites',
      newWindowOpens: 'topsites',
      searchEngine: 'google',
      showBookmarksBar: true,
      showStatusBar: true,
      restoreSession: false,
      topSitesGrid: 12
    },
    bookmarks: [],
    history: [],
    topSites: [],
    downloads: [],
    searchEngines: FALLBACK_SEARCH_ENGINES,
    isPrivate: false,
    versions: { electron: '—', chrome: '—', node: '—' }
  };

  // 站点首字母徽章与卡片的柔和色板，通过域名哈希实现稳定配色
  const ACCENT_PALETTE = [
    '#2f5d8a', '#3d6b59', '#6e4b8a', '#8c4a3e',
    '#455a64', '#2e7d6b', '#5c5470', '#8d6e3f'
  ];

  // 获取 preload 暴露的内部 IPC 桥接对象；脱离 Electron 运行时返回 null 以触发降级分支
  function getApi() {
    return global.safariInternal || null;
  }

  /**
   * 异步读取内置页面所需的聚合状态（偏好设置、书签、历史、Top Sites、下载及运行时版本）。
   * 无 safariInternal、返回值非法或 IPC 异常时回退为 FALLBACK_STATE 深拷贝，
   * 并对 settings / searchEngines / versions 做缺省合并以保证字段完整。
   */
  async function loadState() {
    const api = getApi();
    if (!api || typeof api.getState !== 'function') {
      return JSON.parse(JSON.stringify(FALLBACK_STATE));
    }
    try {
      const state = await api.getState();
      if (!state || typeof state !== 'object') {
        return JSON.parse(JSON.stringify(FALLBACK_STATE));
      }
      return {
        ...FALLBACK_STATE,
        ...state,
        settings: { ...FALLBACK_STATE.settings, ...(state.settings || {}) },
        searchEngines: Array.isArray(state.searchEngines) && state.searchEngines.length > 0
          ? state.searchEngines
          : FALLBACK_SEARCH_ENGINES,
        versions: { ...FALLBACK_STATE.versions, ...(state.versions || {}) }
      };
    } catch {
      return JSON.parse(JSON.stringify(FALLBACK_STATE));
    }
  }

  // 订阅主进程广播的数据变更事件；无桥接能力或订阅异常时返回空取消函数
  function subscribeUpdates(handler) {
    const api = getApi();
    if (!api || typeof api.onDataUpdated !== 'function') {
      return () => {};
    }
    try {
      return api.onDataUpdated((payload) => {
        handler(payload || {});
      });
    } catch {
      return () => {};
    }
  }

  /**
   * 统一页面跳转入口：优先委托主进程 api.navigate 执行当前页或新标签页导航；
   * 在无 safariInternal 的降级环境下回退为 window.open / window.location.href。
   */
  function navigate(url, opts = {}) {
    if (!url) return;
    const api = getApi();
    const newTab = Boolean(opts && opts.newTab);
    if (api && typeof api.navigate === 'function') {
      api.navigate(url, { newTab }).catch(() => {});
      return;
    }
    if (newTab) {
      global.open(url, '_blank', 'noopener');
    } else {
      global.location.href = url;
    }
  }

  /**
   * 为可导航元素绑定完整的 Safari 鼠标交互：
   * - 左键点击当前页跳转；按住 Ctrl / Meta(Cmd) / Shift 组合键点击则在新标签页打开
   * - 鼠标中键（auxclick, button === 1）在新标签页打开，并通过 mousedown 拦截默认滚轮自动滚动
   * - 支持 options.shouldIgnore 钩子（如 Top Sites 编辑模式下屏蔽卡片跳转）
   */
  function bindNavigableLink(el, url, options = {}) {
    const shouldIgnore = typeof options.shouldIgnore === 'function' ? options.shouldIgnore : null;

    el.addEventListener('click', (event) => {
      if (shouldIgnore && shouldIgnore(event)) return;
      if (event.button !== 0) return;
      event.preventDefault();
      const newTab = Boolean(event.ctrlKey || event.metaKey || event.shiftKey);
      navigate(url, { newTab });
    });

    el.addEventListener('auxclick', (event) => {
      if (shouldIgnore && shouldIgnore(event)) return;
      if (event.button !== 1) return;
      event.preventDefault();
      navigate(url, { newTab: true });
    });

    el.addEventListener('mousedown', (event) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    });
  }

  /**
   * 归一化表单中用户输入的网址：
   * - localhost 与 IPv4 自动补全 http://
   * - 已带合法协议头（含 safari: / file: / about: 等）原样保留
   * - 其余裸域名默认补全 https://
   */
  function normalizeInputUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?([/?#]|$)/i.test(trimmed)) {
      return `http://${trimmed}`;
    }
    if (/^(?:[a-z][a-z0-9+.-]*:\/\/|(?:about|data|file|mailto|tel|view-source|safari):)/i.test(trimmed)) {
      return trimmed;
    }
    return `https://${trimmed}`;
  }

  // 提取 URL 的主域名并去除前缀 www.；解析失败时回退原字符串
  function getHostname(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
      return String(url || '');
    }
  }

  // 使用 32 位哈希（乘 31 累加）将域名或标题稳定映射到内置柔和色板
  function colorForString(text) {
    const str = String(text || '');
    let hash = 0;
    for (let i = 0; i < str.length; i += 1) {
      hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    }
    return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
  }

  // 提取站点标题或域名的首个有效英文/数字/汉字字符作为图标降级首字
  function getInitial(title, url) {
    const source = String(title || getHostname(url) || '?').trim();
    const match = source.match(/[a-zA-Z0-9\u4e00-\u9fff]/);
    return (match ? match[0] : source.charAt(0) || '?').toUpperCase();
  }

  /**
   * 创建 16×16 站点图标元素：
   * 仅允许 http(s) 或 data:image URL 加载图片，图片加载失败或缺失时自动回退为彩色首字徽章。
   */
  function createFaviconElement(favicon, title, url) {
    const box = document.createElement('span');
    box.className = 'favicon-box';
    box.style.backgroundColor = colorForString(getHostname(url) || title);
    const fallbackLetter = getInitial(title, url);

    if (favicon && /^https?:|^data:image\//i.test(favicon)) {
      const img = document.createElement('img');
      img.src = favicon;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        box.textContent = fallbackLetter;
      });
      box.appendChild(img);
    } else {
      box.textContent = fallbackLetter;
    }
    return box;
  }

  // 将字节数格式化为人类可读的 B / KB / MB / GB / TB 字符串
  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '0 B';
    if (n < 1024) return `${Math.round(n)} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = n / 1024;
    let idx = 0;
    while (value >= 1024 && idx < units.length - 1) {
      value /= 1024;
      idx += 1;
    }
    return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
  }

  // 将时间戳格式化为本地时分（用于“今天/昨天”的历史条目）
  function formatTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // 将时间戳格式化为本地“月日 + 时分”（用于更早历史与下载记录）
  function formatDateTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  // 根据当前窗口是否处于无痕浏览模式切换顶部 Private 提示横幅的显隐
  function renderPrivateBanner(containerId, isPrivate) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.classList.toggle('hidden', !isPrivate);
  }

  // 导出全局 SafariPage 命名空间供各 safari:// 内置页脚本复用
  global.SafariPage = {
    getApi,
    loadState,
    subscribeUpdates,
    navigate,
    bindNavigableLink,
    normalizeInputUrl,
    getHostname,
    colorForString,
    getInitial,
    createFaviconElement,
    formatBytes,
    formatTime,
    formatDateTime,
    renderPrivateBanner
  };
})(window);
