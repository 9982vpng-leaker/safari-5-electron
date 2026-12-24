/**
 * 主进程本地持久化数据存储模块。
 * 负责用户设置、书签树、浏览历史、Top Sites 状态、下载记录及窗口会话的读写管理，
 * 并通过 EventEmitter 向主进程其他模块广播数据变更事件。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const {
  DEFAULT_SETTINGS,
  DEFAULT_BOOKMARKS,
  DEFAULT_TOP_SITES,
  SEARCH_ENGINES
} = require('../shared/constants');
const { getHostname } = require('../shared/url-utils');

// 历史与下载持久化上限，以及历史记录防抖落盘间隔
const MAX_HISTORY_ITEMS = 2000;
const MAX_DOWNLOAD_ITEMS = 200;
const HISTORY_SAVE_DEBOUNCE_MS = 600;

// Top Sites 站点卡片默认主题色板
const ACCENT_PALETTE = [
  '#2f5d8a', '#3d6b59', '#6e4b8a', '#8c4a3e',
  '#455a64', '#2e7d6b', '#5c5470', '#8d6e3f'
];

/** 返回深拷贝快照，避免外部调用方直接修改内存中的持久化数据结构 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeId(prefix) {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

/** 根据主机名计算稳定的确定性哈希色，保证同一域名在不同会话中配色一致 */
function colorForUrl(url) {
  const host = getHostname(url);
  let hash = 0;
  for (let i = 0; i < host.length; i += 1) {
    hash = ((hash << 5) - hash + host.charCodeAt(i)) | 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

/**
 * 生成规范化 URL 去重键：忽略协议、大小写、www. 前缀及路径尾部斜杠。
 * 用于书签 URL 查重与 Top Sites 置顶/屏蔽匹配。
 */
function normalizeUrlKey(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${host}${pathname}`;
  } catch {
    return String(url || '').toLowerCase().replace(/\/+$/, '');
  }
}

/** 浏览器本地数据中心，所有对外查询均返回副本，写入后统一触发 'change' 事件 */
class Store extends EventEmitter {
  constructor(dataDir) {
    super();
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.settings = { ...DEFAULT_SETTINGS, ...this.readJson('settings.json', {}) };
    // 防止旧配置或手动编辑引入无效搜索引擎 ID
    if (!SEARCH_ENGINES[this.settings.searchEngine]) {
      this.settings.searchEngine = DEFAULT_SETTINGS.searchEngine;
    }

    this.bookmarks = this.readJson('bookmarks.json', clone(DEFAULT_BOOKMARKS));
    this.history = this.readJson('history.json', []);
    this.topSitesState = this.readJson('topsites.json', { pinned: [], blocked: [] });
    this.downloads = this.readJson('downloads.json', []);
    this.sessionData = this.readJson('session.json', { windows: [] });

    this.historySaveTimer = null;
  }

  filePath(name) {
    return path.join(this.dataDir, name);
  }

  /** 容错读取 JSON 文件；文件不存在、为空或解析异常时回退默认值 */
  readJson(name, fallback) {
    const target = this.filePath(name);
    try {
      if (!fs.existsSync(target)) return fallback;
      const raw = fs.readFileSync(target, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * 原子写入 JSON 文件：
   * 先写入同目录 .tmp 临时文件再重命名覆盖目标文件，避免进程崩溃导致配置半写损坏；
   * 若重命名失败（如文件锁或受限环境）则降级为直接写入并静默兜底。
   */
  writeJson(name, data) {
    const target = this.filePath(name);
    const tmp = `${target}.tmp`;
    const payload = JSON.stringify(data, null, 2);
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, target);
    } catch {
      try {
        fs.writeFileSync(target, payload, 'utf8');
      } catch {
        // Ignore disk write failure in restricted environments
      }
    }
  }

  // --- Settings ---

  getSettings() {
    return { ...this.settings };
  }

  /** 按字段白名单校验并合并设置补丁，持久化后向所有监听窗口广播变更 */
  updateSettings(patch = {}) {
    const next = { ...this.settings };
    if (typeof patch.homepage === 'string' && patch.homepage.trim()) {
      next.homepage = patch.homepage.trim();
    }
    if (['topsites', 'homepage', 'blank'].includes(patch.newTabOpens)) {
      next.newTabOpens = patch.newTabOpens;
    }
    if (['topsites', 'homepage', 'blank'].includes(patch.newWindowOpens)) {
      next.newWindowOpens = patch.newWindowOpens;
    }
    if (typeof patch.searchEngine === 'string' && SEARCH_ENGINES[patch.searchEngine]) {
      next.searchEngine = patch.searchEngine;
    }
    if (typeof patch.showBookmarksBar === 'boolean') {
      next.showBookmarksBar = patch.showBookmarksBar;
    }
    if (typeof patch.showStatusBar === 'boolean') {
      next.showStatusBar = patch.showStatusBar;
    }
    if (typeof patch.restoreSession === 'boolean') {
      next.restoreSession = patch.restoreSession;
    }
    if ([6, 12, 24].includes(Number(patch.topSitesGrid))) {
      next.topSitesGrid = Number(patch.topSitesGrid);
    }

    this.settings = next;
    this.writeJson('settings.json', this.settings);
    this.emit('change', 'settings', this.getSettings());
    return this.getSettings();
  }

  // --- Bookmarks ---

  getBookmarks() {
    return clone(this.bookmarks);
  }

  /** 深度优先展平书签树并附带所属文件夹名，供 Omnibox 检索与 URL 查重使用 */
  getAllFlatBookmarks() {
    const flat = [];
    const walk = (nodes, folderTitle = '') => {
      for (const node of nodes) {
        if (node.type === 'folder') {
          walk(node.children || [], node.title);
        } else if (node.url) {
          flat.push({ ...node, folderTitle });
        }
      }
    };
    walk(this.bookmarks);
    return flat;
  }

  /** 使用规范化 URL 键判断当前网址是否已被收藏 */
  findBookmarkByUrl(url) {
    if (!url) return null;
    const key = normalizeUrlKey(url);
    return this.getAllFlatBookmarks().find((bm) => normalizeUrlKey(bm.url) === key) || null;
  }

  /** 新增书签；指定 folderId 不存在时自动回退到顶层书签列表 */
  addBookmark({ title, url, folderId = null, bar = true }) {
    if (!url || typeof url !== 'string') return null;
    const item = {
      id: makeId('bm'),
      type: 'bookmark',
      title: (title || getHostname(url) || url).trim(),
      url: url.trim(),
      bar: Boolean(bar),
      createdAt: Date.now()
    };

    if (folderId) {
      const folder = this.bookmarks.find((node) => node.type === 'folder' && node.id === folderId);
      if (folder) {
        folder.children = folder.children || [];
        folder.children.push(item);
      } else {
        this.bookmarks.push(item);
      }
    } else {
      this.bookmarks.push(item);
    }

    this.writeJson('bookmarks.json', this.bookmarks);
    this.emit('change', 'bookmarks', this.getBookmarks());
    return item;
  }

  addFolder({ title, bar = true }) {
    const folder = {
      id: makeId('fld'),
      type: 'folder',
      title: (title || 'Untitled Folder').trim(),
      bar: Boolean(bar),
      children: [],
      createdAt: Date.now()
    };
    this.bookmarks.push(folder);
    this.writeJson('bookmarks.json', this.bookmarks);
    this.emit('change', 'bookmarks', this.getBookmarks());
    return folder;
  }

  /** 递归定位并更新指定书签或文件夹属性（文件夹不允许修改 url） */
  updateBookmark(id, patch = {}) {
    let updated = null;
    const visit = (nodes) => {
      for (const node of nodes) {
        if (node.id === id) {
          if (typeof patch.title === 'string' && patch.title.trim()) node.title = patch.title.trim();
          if (node.type === 'bookmark' && typeof patch.url === 'string' && patch.url.trim()) {
            node.url = patch.url.trim();
          }
          if (typeof patch.bar === 'boolean') node.bar = patch.bar;
          updated = clone(node);
          return true;
        }
        if (node.type === 'folder' && Array.isArray(node.children) && visit(node.children)) {
          return true;
        }
      }
      return false;
    };
    visit(this.bookmarks);
    if (updated) {
      this.writeJson('bookmarks.json', this.bookmarks);
      this.emit('change', 'bookmarks', this.getBookmarks());
    }
    return updated;
  }

  /** 递归过滤删除指定 ID 的书签或整个文件夹子树 */
  deleteBookmark(id) {
    let removed = false;
    const filterNodes = (nodes) => {
      const next = [];
      for (const node of nodes) {
        if (node.id === id) {
          removed = true;
          continue;
        }
        if (node.type === 'folder' && Array.isArray(node.children)) {
          node.children = filterNodes(node.children);
        }
        next.push(node);
      }
      return next;
    };
    this.bookmarks = filterNodes(this.bookmarks);
    if (removed) {
      this.writeJson('bookmarks.json', this.bookmarks);
      this.emit('change', 'bookmarks', this.getBookmarks());
    }
    return removed;
  }

  // --- History ---

  /**
   * 记录外部 HTTP(S) 页面访问：同 URL 累加访问次数并刷新时间戳，按最近访问倒序截断，
   * 落盘采用定时防抖以减少连续跳转或 favicon 更新造成的磁盘频繁写入。
   */
  recordVisit(url, title, favicon = '') {
    if (typeof url !== 'string' || !/^https?:/i.test(url)) return;
    const now = Date.now();
    const existing = this.history.find((entry) => entry.url === url);
    if (existing) {
      existing.visitCount = (existing.visitCount || 1) + 1;
      existing.lastVisit = now;
      if (title) existing.title = title;
      if (favicon) existing.favicon = favicon;
    } else {
      this.history.unshift({
        url,
        title: title || getHostname(url) || url,
        favicon: favicon || '',
        visitCount: 1,
        lastVisit: now
      });
    }

    this.history.sort((a, b) => b.lastVisit - a.lastVisit);
    if (this.history.length > MAX_HISTORY_ITEMS) {
      this.history.length = MAX_HISTORY_ITEMS;
    }

    this.scheduleHistorySave();
    this.emit('change', 'history');
  }

  /** 合并 HISTORY_SAVE_DEBOUNCE_MS 窗口内的历史变更，避免高频同步写盘阻塞主进程 */
  scheduleHistorySave() {
    if (this.historySaveTimer) return;
    this.historySaveTimer = setTimeout(() => {
      this.historySaveTimer = null;
      this.writeJson('history.json', this.history);
    }, HISTORY_SAVE_DEBOUNCE_MS);
  }

  getHistory(query = '') {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return clone(this.history);
    return clone(
      this.history.filter(
        (entry) =>
          entry.url.toLowerCase().includes(needle) ||
          (entry.title || '').toLowerCase().includes(needle)
      )
    );
  }

  deleteHistoryItem(url) {
    const before = this.history.length;
    this.history = this.history.filter((entry) => entry.url !== url);
    if (this.history.length !== before) {
      this.writeJson('history.json', this.history);
      this.emit('change', 'history');
      return true;
    }
    return false;
  }

  /** 按时间范围（all / hour / day / week）清理历史记录并立即落盘 */
  clearHistory(range = 'all') {
    if (range === 'all') {
      this.history = [];
    } else {
      const now = Date.now();
      const spans = {
        hour: 60 * 60 * 1000,
        day: 24 * 60 * 60 * 1000,
        week: 7 * 24 * 60 * 60 * 1000
      };
      const cutoff = now - (spans[range] || 0);
      this.history = this.history.filter((entry) => entry.lastVisit < cutoff);
    }
    this.writeJson('history.json', this.history);
    this.emit('change', 'history');
  }

  // --- Top Sites ---

  /**
   * 生成 Top Sites 网格列表，按三层优先级合并并以规范化 URL 去重：
   * 1. 用户置顶站点（pinned，不受屏蔽表拦截）
   * 2. 历史记录按访问频次降序（同频次按最近访问时间降序）
   * 3. 预设默认站点 DEFAULT_TOP_SITES 补足空位，直至达到 limit 上限
   */
  getTopSites(limit = this.settings.topSitesGrid) {
    const maxCount = Math.max(1, Number(limit) || 12);
    const blocked = new Set((this.topSitesState.blocked || []).map(normalizeUrlKey));
    const result = [];
    const seen = new Set();

    const pushSite = (site, pinned) => {
      if (result.length >= maxCount) return;
      const key = normalizeUrlKey(site.url);
      if (seen.has(key) || (!pinned && blocked.has(key))) return;
      seen.add(key);
      result.push({
        url: site.url,
        title: site.title || getHostname(site.url),
        domain: getHostname(site.url),
        favicon: site.favicon || '',
        color: site.color || colorForUrl(site.url),
        pinned: Boolean(pinned)
      });
    };

    for (const pinned of this.topSitesState.pinned || []) {
      pushSite(pinned, true);
    }

    const byFrequency = [...this.history].sort(
      (a, b) => (b.visitCount - a.visitCount) || (b.lastVisit - a.lastVisit)
    );
    for (const entry of byFrequency) {
      pushSite(entry, false);
    }

    for (const fallback of DEFAULT_TOP_SITES) {
      pushSite(fallback, false);
    }

    return result;
  }

  /** 置顶站点并自动将其从屏蔽列表移除，保持置顶与屏蔽状态互斥 */
  pinTopSite({ url, title, color }) {
    if (!url) return;
    const key = normalizeUrlKey(url);
    this.topSitesState.blocked = (this.topSitesState.blocked || []).filter(
      (u) => normalizeUrlKey(u) !== key
    );
    const pinned = this.topSitesState.pinned || [];
    if (!pinned.some((item) => normalizeUrlKey(item.url) === key)) {
      pinned.push({ url, title: title || getHostname(url), color: color || colorForUrl(url) });
    }
    this.topSitesState.pinned = pinned;
    this.writeJson('topsites.json', this.topSitesState);
    this.emit('change', 'topsites');
  }

  unpinTopSite(url) {
    const key = normalizeUrlKey(url);
    this.topSitesState.pinned = (this.topSitesState.pinned || []).filter(
      (item) => normalizeUrlKey(item.url) !== key
    );
    this.writeJson('topsites.json', this.topSitesState);
    this.emit('change', 'topsites');
  }

  /** 屏蔽站点并同步取消其置顶，防止同一站点再次出现在 Top Sites 中 */
  blockTopSite(url) {
    const key = normalizeUrlKey(url);
    this.topSitesState.pinned = (this.topSitesState.pinned || []).filter(
      (item) => normalizeUrlKey(item.url) !== key
    );
    const blocked = this.topSitesState.blocked || [];
    if (!blocked.some((u) => normalizeUrlKey(u) === key)) {
      blocked.push(url);
    }
    this.topSitesState.blocked = blocked;
    this.writeJson('topsites.json', this.topSitesState);
    this.emit('change', 'topsites');
  }

  resetTopSites() {
    this.topSitesState = { pinned: [], blocked: [] };
    this.writeJson('topsites.json', this.topSitesState);
    this.emit('change', 'topsites');
  }

  // --- Downloads ---

  getDownloads() {
    return clone(this.downloads);
  }

  /** 按下载 ID 增量更新或头插新记录，超出 MAX_DOWNLOAD_ITEMS 时裁剪最旧条目 */
  upsertDownload(record) {
    const index = this.downloads.findIndex((item) => item.id === record.id);
    if (index >= 0) {
      this.downloads[index] = { ...this.downloads[index], ...record };
    } else {
      this.downloads.unshift(record);
    }
    if (this.downloads.length > MAX_DOWNLOAD_ITEMS) {
      this.downloads.length = MAX_DOWNLOAD_ITEMS;
    }
    this.writeJson('downloads.json', this.downloads);
    this.emit('change', 'downloads', this.getDownloads());
  }

  /** 清理已结束的下载历史，仅保留正在进行中的任务 */
  clearDownloads() {
    this.downloads = this.downloads.filter((item) => item.state === 'progressing');
    this.writeJson('downloads.json', this.downloads);
    this.emit('change', 'downloads', this.getDownloads());
  }

  // --- Session ---

  getSession() {
    return clone(this.sessionData);
  }

  saveSession(windows) {
    this.sessionData = { windows: clone(windows || []), savedAt: Date.now() };
    this.writeJson('session.json', this.sessionData);
  }

  /** 应用退出前强制冲刷尚未触发的历史防抖落盘定时器，防止最近访问记录丢失 */
  flush() {
    if (this.historySaveTimer) {
      clearTimeout(this.historySaveTimer);
      this.historySaveTimer = null;
      this.writeJson('history.json', this.history);
    }
  }
}

module.exports = { Store, normalizeUrlKey };
