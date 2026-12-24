/**
 * Store 持久化层单元测试
 * 测试范围：验证 src/main/store.js 在独立临时目录中的读写与重载一致性，
 * 覆盖偏好设置（settings）、书签树（bookmarks）、浏览历史（history）、
 * 常用站点（topSites）、下载队列（downloads）与窗口会话（session）六大模块。
 */
'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/main/store');
const { DEFAULT_SETTINGS, DEFAULT_BOOKMARKS } = require('../src/shared/constants');

// 顶层套件：每个用例使用独立临时目录初始化 Store，结束后自动刷盘并清理目录
describe('Store persistence', () => {
  let tmpDir;
  let stores;

  // 工厂方法：创建并追踪指向当前临时目录的 Store 实例，便于模拟应用重启重载
  function createStore() {
    const store = new Store(tmpDir);
    stores.push(store);
    return store;
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'safari-store-test-'));
    stores = [];
  });

  afterEach(() => {
    for (const store of stores) {
      store.flush();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 偏好设置套件：验证默认值加载、合法性校验、change 事件派发、异常配置回退与持久化
  describe('settings', () => {
    it('loads defaults, validates updates, emits change, and persists across reloads', () => {
      const store = createStore();
      assert.deepEqual(store.getSettings(), DEFAULT_SETTINGS);

      const events = [];
      store.on('change', (kind, payload) => events.push({ kind, payload }));

      const updated = store.updateSettings({
        homepage: '  https://www.apple.com/  ',
        newTabOpens: 'homepage',
        newWindowOpens: 'blank',
        searchEngine: 'duckduckgo',
        showBookmarksBar: false,
        showStatusBar: false,
        restoreSession: true,
        topSitesGrid: 24
      });

      assert.equal(updated.homepage, 'https://www.apple.com/');
      assert.equal(updated.newTabOpens, 'homepage');
      assert.equal(updated.newWindowOpens, 'blank');
      assert.equal(updated.searchEngine, 'duckduckgo');
      assert.equal(updated.showBookmarksBar, false);
      assert.equal(updated.showStatusBar, false);
      assert.equal(updated.restoreSession, true);
      assert.equal(updated.topSitesGrid, 24);
      assert.equal(events.length, 1);
      assert.equal(events[0].kind, 'settings');

      // Invalid values are ignored
      const afterInvalid = store.updateSettings({
        homepage: '   ',
        newTabOpens: 'invalid',
        newWindowOpens: 'invalid',
        searchEngine: 'invalid-engine',
        topSitesGrid: 99
      });
      assert.deepEqual(afterInvalid, updated);

      // Reload from disk
      const reloaded = createStore();
      assert.deepEqual(reloaded.getSettings(), updated);
    });

    it('falls back to default searchEngine if persisted settings.json has an invalid one', () => {
      fs.writeFileSync(
        path.join(tmpDir, 'settings.json'),
        JSON.stringify({ searchEngine: 'nonexistent', topSitesGrid: 6 }),
        'utf8'
      );
      const store = createStore();
      assert.equal(store.getSettings().searchEngine, DEFAULT_SETTINGS.searchEngine);
      assert.equal(store.getSettings().topSitesGrid, 6);
    });
  });

  // 书签管理套件：验证顶层/嵌套书签与文件夹的增删改查、URL 归一化匹配及持久化
  describe('bookmarks', () => {
    it('supports add, folder creation, update, delete, lookup, and persists across reloads', () => {
      const store = createStore();
      assert.equal(store.getBookmarks().length, DEFAULT_BOOKMARKS.length);

      // Reject empty URL
      assert.equal(store.addBookmark({ title: 'No URL', url: '' }), null);

      // Add top-level bookmark
      const added = store.addBookmark({
        title: 'Example Docs',
        url: 'https://www.example.com/docs/',
        bar: true
      });
      assert.ok(added.id.startsWith('bm-'));
      assert.equal(added.title, 'Example Docs');

      // Lookup normalizes www. and trailing slashes
      const found = store.findBookmarkByUrl('https://example.com/docs');
      assert.equal(found.id, added.id);

      // Add folder and add bookmark inside it
      const folder = store.addFolder({ title: 'Work', bar: false });
      assert.ok(folder.id.startsWith('fld-'));
      assert.equal(folder.type, 'folder');
      assert.deepEqual(folder.children, []);

      const nested = store.addBookmark({
        title: 'Internal Portal',
        url: 'https://portal.example.org/',
        folderId: folder.id,
        bar: false
      });
      assert.ok(nested.id.startsWith('bm-'));

      // Update top-level and nested bookmarks + folder
      const updatedTop = store.updateBookmark(added.id, {
        title: 'Example Guide',
        url: 'https://example.com/guide',
        bar: false
      });
      assert.equal(updatedTop.title, 'Example Guide');
      assert.equal(updatedTop.url, 'https://example.com/guide');
      assert.equal(updatedTop.bar, false);

      const updatedNested = store.updateBookmark(nested.id, { title: 'Team Portal' });
      assert.equal(updatedNested.title, 'Team Portal');

      const updatedFolder = store.updateBookmark(folder.id, { title: 'Engineering', bar: true });
      assert.equal(updatedFolder.title, 'Engineering');
      assert.equal(updatedFolder.bar, true);

      assert.equal(store.updateBookmark('bm-does-not-exist', { title: 'Nope' }), null);

      // Verify reload preserves additions and updates
      const reloaded1 = createStore();
      const flat1 = reloaded1.getAllFlatBookmarks();
      const reloadedNested = flat1.find((b) => b.id === nested.id);
      assert.ok(reloadedNested);
      assert.equal(reloadedNested.title, 'Team Portal');
      assert.equal(reloadedNested.folderTitle, 'Engineering');
      assert.equal(reloaded1.findBookmarkByUrl('https://example.com/guide').title, 'Example Guide');

      // Delete nested bookmark, top-level bookmark, and folder
      assert.equal(reloaded1.deleteBookmark(nested.id), true);
      assert.equal(reloaded1.deleteBookmark(added.id), true);
      assert.equal(reloaded1.deleteBookmark(folder.id), true);
      assert.equal(reloaded1.deleteBookmark('bm-missing'), false);

      // Verify deletions persist across reload
      const reloaded2 = createStore();
      assert.equal(reloaded2.findBookmarkByUrl('https://example.com/guide'), null);
      assert.equal(reloaded2.findBookmarkByUrl('https://portal.example.org/'), null);
      assert.equal(reloaded2.getBookmarks().some((n) => n.id === folder.id), false);
    });
  });

  // 浏览历史套件：验证协议过滤、重复访问计数累计、关键词搜索、单条删除与按时间范围清理
  describe('history', () => {
    it('records visits, searches, deletes items, clears by range/all, and persists across reloads', () => {
      const store = createStore();

      // Ignores non-http(s) URLs
      store.recordVisit('safari://topsites', 'Top Sites');
      store.recordVisit('file:///C:/test.html', 'Local');
      assert.equal(store.getHistory().length, 0);

      // Record visits and increment visitCount on revisit
      store.recordVisit('https://example.com/alpha', 'Alpha Page', 'https://example.com/a.ico');
      store.recordVisit('https://example.com/beta', 'Beta Docs');
      store.recordVisit('https://example.com/alpha', 'Alpha Updated');

      const list = store.getHistory();
      assert.equal(list.length, 2);
      const alpha = list.find((entry) => entry.url === 'https://example.com/alpha');
      assert.ok(alpha);
      assert.equal(alpha.visitCount, 2);
      assert.equal(alpha.title, 'Alpha Updated');
      assert.equal(alpha.favicon, 'https://example.com/a.ico');

      // Search by title and URL (case-insensitive)
      assert.equal(store.getHistory('BETA').length, 1);
      assert.equal(store.getHistory('beta')[0].url, 'https://example.com/beta');
      assert.equal(store.getHistory('updated').length, 1);
      assert.equal(store.getHistory('nomatch').length, 0);

      // Flush debounced save and verify reload
      store.flush();
      const reloaded1 = createStore();
      assert.equal(reloaded1.getHistory().length, 2);
      assert.equal(reloaded1.getHistory('alpha')[0].visitCount, 2);

      // Delete one history item and verify persistence
      assert.equal(reloaded1.deleteHistoryItem('https://example.com/beta'), true);
      assert.equal(reloaded1.deleteHistoryItem('https://example.com/missing'), false);

      const reloaded2 = createStore();
      assert.equal(reloaded2.getHistory().length, 1);
      assert.equal(reloaded2.getHistory()[0].url, 'https://example.com/alpha');

      // Test time-range clear: seed one old entry (3 days ago) alongside the recent one
      const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
      reloaded2.history.push({
        url: 'https://old.example.com/',
        title: 'Old Site',
        favicon: '',
        visitCount: 1,
        lastVisit: threeDaysAgo
      });
      reloaded2.clearHistory('day');

      const reloaded3 = createStore();
      assert.equal(reloaded3.getHistory().length, 1);
      assert.equal(reloaded3.getHistory()[0].url, 'https://old.example.com/');

      // Clear all history and verify persistence
      reloaded3.clearHistory('all');
      const reloaded4 = createStore();
      assert.deepEqual(reloaded4.getHistory(), []);
    });
  });

  // Top Sites 套件：验证固定/去重、屏蔽/重新固定解封、取消固定与一键重置默认站点
  describe('topSites', () => {
    it('supports pin, unpin, block, reset, and persists across reloads', () => {
      const store = createStore();
      const initial = store.getTopSites(6);
      assert.equal(initial.length, 6);
      assert.equal(initial.every((s) => s.pinned === false), true);

      // Pin a custom site
      store.pinTopSite({
        url: 'https://docs.example.com/',
        title: 'Example Docs',
        color: '#112233'
      });
      // Duplicate pin with www. should not duplicate
      store.pinTopSite({
        url: 'https://www.docs.example.com',
        title: 'Duplicate Docs'
      });

      // Block a default top site
      store.blockTopSite('https://www.apple.com/');

      const reloaded1 = createStore();
      const sites1 = reloaded1.getTopSites(12);
      assert.equal(sites1[0].url, 'https://docs.example.com/');
      assert.equal(sites1[0].pinned, true);
      assert.equal(sites1[0].color, '#112233');
      assert.equal(sites1.filter((s) => s.domain === 'docs.example.com').length, 1);
      assert.equal(sites1.some((s) => s.domain === 'apple.com'), false);

      // Pinning a previously blocked site unblocks it
      reloaded1.pinTopSite({ url: 'https://www.apple.com/', title: 'Apple' });
      const reloaded2 = createStore();
      assert.equal(reloaded2.getTopSites(12).some((s) => s.domain === 'apple.com' && s.pinned), true);

      // Unpin site and verify persistence
      reloaded2.unpinTopSite('https://docs.example.com/');
      const reloaded3 = createStore();
      assert.equal(reloaded3.getTopSites(12).some((s) => s.domain === 'docs.example.com'), false);

      // Blocking a pinned site removes it from pinned and blocks it
      reloaded3.blockTopSite('https://www.apple.com/');
      const reloaded4 = createStore();
      assert.equal(reloaded4.getTopSites(12).some((s) => s.domain === 'apple.com'), false);

      // Reset top sites restores defaults and clears pins/blocks
      reloaded4.resetTopSites();
      const reloaded5 = createStore();
      const resetSites = reloaded5.getTopSites(12);
      assert.equal(resetSites.every((s) => !s.pinned), true);
      assert.equal(resetSites.some((s) => s.domain === 'apple.com'), true);
    });
  });

  // 下载队列套件：验证下载记录的新增/增量更新（upsert）及仅清理已完成项的持久化行为
  describe('downloads', () => {
    it('upserts downloads, clears finished items while keeping progressing ones, and persists', () => {
      const store = createStore();

      store.upsertDownload({
        id: 'dl-1',
        filename: 'safari.dmg',
        url: 'https://example.com/safari.dmg',
        state: 'progressing',
        receivedBytes: 100,
        totalBytes: 1000
      });
      store.upsertDownload({
        id: 'dl-2',
        filename: 'notes.txt',
        url: 'https://example.com/notes.txt',
        state: 'completed',
        receivedBytes: 50,
        totalBytes: 50
      });
      // Update existing download record
      store.upsertDownload({
        id: 'dl-1',
        receivedBytes: 600
      });

      const reloaded1 = createStore();
      const items1 = reloaded1.getDownloads();
      assert.equal(items1.length, 2);
      const dl1 = items1.find((d) => d.id === 'dl-1');
      assert.equal(dl1.filename, 'safari.dmg');
      assert.equal(dl1.receivedBytes, 600);
      assert.equal(dl1.state, 'progressing');

      // Clear finished downloads
      reloaded1.clearDownloads();
      const reloaded2 = createStore();
      const items2 = reloaded2.getDownloads();
      assert.equal(items2.length, 1);
      assert.equal(items2[0].id, 'dl-1');
    });
  });

  // 会话恢复套件：验证多窗口位置尺寸、活动标签索引与标签列表的存取与时间戳生成
  describe('session', () => {
    it('saves and loads window/tab session data across reloads', () => {
      const store = createStore();
      assert.deepEqual(store.getSession(), { windows: [] });

      const windows = [
        {
          bounds: { x: 100, y: 80, width: 1200, height: 800 },
          activeTabIndex: 1,
          tabs: [
            { url: 'https://www.apple.com/' },
            { url: 'https://github.com/' }
          ]
        }
      ];
      store.saveSession(windows);

      const reloaded = createStore();
      const session = reloaded.getSession();
      assert.deepEqual(session.windows, windows);
      assert.equal(typeof session.savedAt, 'number');
      assert.ok(session.savedAt > 0);
    });
  });
});
