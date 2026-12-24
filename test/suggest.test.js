/**
 * 地址栏联想建议引擎（omnibox suggest）单元测试
 * 测试范围：验证 src/main/omnibox/suggest.js 的输入分类、排序打分与去重策略，
 * 覆盖空查询、直达 URL/本地地址、safari:// 内置页触发规则、书签优先于历史排序、
 * 历史访问频次与时间加权、跨来源 URL 去重、分类/总数上限及兼容数组入参。
 */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { suggest } = require('../src/main/omnibox/suggest');
const { INTERNAL_URLS, SEARCH_ENGINES } = require('../src/shared/constants');

// 地址栏联想建议核心测试套件
describe('omnibox suggest', () => {
  // 共享测试夹具：模拟书签与浏览历史数据集
  const sampleBookmarks = [
    { title: 'GitHub', url: 'https://github.com/' },
    { title: 'GitHub Docs', url: 'https://docs.github.com/' },
    { title: 'Awesome GitHub Repos', url: 'https://awesome.example.com/github' },
    { title: 'Apple', url: 'https://www.apple.com/' },
    { title: 'Safari History Notes', url: 'https://notes.example.com/history' }
  ];

  const sampleHistory = [
    { title: 'GitHub', url: 'https://github.com/', visitCount: 20, lastVisit: 5000 },
    { title: 'GitHub Issues', url: 'https://github.com/issues', visitCount: 10, lastVisit: 4000 },
    { title: 'GitHub Pull Requests', url: 'https://github.com/pulls', visitCount: 2, lastVisit: 6000 },
    { title: 'My GitHub Blog', url: 'https://blog.example.com/github', visitCount: 1, lastVisit: 3000 },
    { title: 'MDN Web Docs', url: 'https://developer.mozilla.org/', visitCount: 5, lastVisit: 2000 }
  ];

  // 用例：空字符串、纯空白或 null 输入应返回空建议列表
  it('returns an empty list for empty or whitespace queries', () => {
    assert.deepEqual(suggest(''), []);
    assert.deepEqual(suggest('   '), []);
    assert.deepEqual(suggest(null), []);
  });

  // 用例：类域名输入优先生成直达 URL 项，并附带指定搜索引擎回退项
  it('ranks direct URL inputs first followed by search engine fallback', () => {
    const results = suggest('example.com/test', { searchEngine: 'bing' });
    assert.equal(results.length, 2);
    assert.deepEqual(results[0], {
      type: 'url',
      title: 'example.com/test',
      subtitle: 'https://example.com/test',
      url: 'https://example.com/test'
    });
    assert.deepEqual(results[1], {
      type: 'search',
      title: 'example.com/test',
      subtitle: `Search with ${SEARCH_ENGINES.bing.name}`,
      url: `${SEARCH_ENGINES.bing.url}${encodeURIComponent('example.com/test')}`
    });
  });

  // 用例：localhost 与 IPv4（含端口/路径）应自动补全 http:// 作为直达建议
  it('handles localhost and IPv4 URLs in omnibox suggestions', () => {
    const localRes = suggest('localhost:3000/app');
    assert.equal(localRes[0].type, 'url');
    assert.equal(localRes[0].url, 'http://localhost:3000/app');

    const ipRes = suggest('192.168.1.1:8080');
    assert.equal(ipRes[0].type, 'url');
    assert.equal(ipRes[0].url, 'http://192.168.1.1:8080');
  });

  // 用例：safari: 前缀与 >=3 字符关键词触发内置页建议，短词不误触发
  it('suggests internal safari:// pages on safari: prefix and 3+ char keywords', () => {
    const safariPrefix = suggest('safari:');
    const internalUrls = safariPrefix.filter((item) => item.type === 'internal').map((item) => item.url);
    assert.ok(internalUrls.includes(INTERNAL_URLS.TOP_SITES));
    assert.ok(internalUrls.includes(INTERNAL_URLS.HISTORY));
    assert.ok(internalUrls.includes(INTERNAL_URLS.BOOKMARKS));
    assert.ok(internalUrls.includes(INTERNAL_URLS.DOWNLOADS));
    assert.ok(internalUrls.includes(INTERNAL_URLS.SETTINGS));

    const prefRes = suggest('preferences');
    assert.equal(prefRes[0].type, 'internal');
    assert.equal(prefRes[0].url, INTERNAL_URLS.SETTINGS);
    assert.equal(prefRes[0].title, 'Preferences');

    // Short non-safari: query (< 3 chars) should not trigger internal pages
    const shortRes = suggest('hi');
    assert.equal(shortRes.some((item) => item.type === 'internal'), false);
  });

  // 用例：书签按精确 > 前缀 > 子串匹配排序，且整体排在历史记录之前
  it('ranks bookmarks by exact > prefix > substring match and places them before history', () => {
    const results = suggest('github', {
      bookmarks: sampleBookmarks,
      history: sampleHistory,
      searchEngine: 'google'
    });

    const bookmarks = results.filter((r) => r.type === 'bookmark');
    assert.deepEqual(
      bookmarks.map((b) => b.url),
      [
        'https://github.com/',
        'https://docs.github.com/',
        'https://awesome.example.com/github'
      ]
    );

    const firstHistoryIdx = results.findIndex((r) => r.type === 'history');
    const lastBookmarkIdx = results.findLastIndex((r) => r.type === 'bookmark');
    assert.ok(lastBookmarkIdx < firstHistoryIdx);
  });

  // 用例：同文本匹配度下，历史记录按访问次数加权排序，次数相同时按最近访问时间决胜
  it('ranks history entries by text score plus visitCount boost and lastVisit tiebreaker', () => {
    const history = [
      { title: 'Electron Guide', url: 'https://a.example.com', visitCount: 1, lastVisit: 1000 },
      { title: 'Electron Guide', url: 'https://b.example.com', visitCount: 1, lastVisit: 5000 },
      { title: 'Electron Guide', url: 'https://c.example.com', visitCount: 8, lastVisit: 100 }
    ];

    const results = suggest('electron', { history });
    const historyItems = results.filter((r) => r.type === 'history');
    assert.deepEqual(
      historyItems.map((h) => h.url),
      [
        'https://c.example.com',
        'https://b.example.com',
        'https://a.example.com'
      ]
    );
  });

  // 用例：跨直达 URL、内置页、书签与历史来源按优先级去重同一 URL
  it('deduplicates identical URLs across URL, internal, bookmark, and history sources', () => {
    const results = suggest('github', {
      bookmarks: sampleBookmarks,
      history: sampleHistory
    });

    const githubMatches = results.filter((r) => r.url === 'https://github.com/');
    assert.equal(githubMatches.length, 1);
    assert.equal(githubMatches[0].type, 'bookmark');

    // Direct URL match beats bookmark and history for the exact same URL
    const directUrlResults = suggest('https://github.com/', {
      bookmarks: sampleBookmarks,
      history: sampleHistory
    });
    const directMatches = directUrlResults.filter((r) => r.url === 'https://github.com/');
    assert.equal(directMatches.length, 1);
    assert.equal(directMatches[0].type, 'url');

    // Exact safari:// internal URL deduplicates url + internal entry
    const exactInternal = suggest('safari://history');
    const historyInternalMatches = exactInternal.filter((r) => r.url === INTERNAL_URLS.HISTORY);
    assert.equal(historyInternalMatches.length, 1);
    assert.equal(historyInternalMatches[0].type, 'url');
  });

  // 用例：校验单分类（书签 4 / 历史 5）与总条目上限（9）以及搜索引擎回退文案
  it('enforces per-category and total suggestion limits and supports search engine fallback', () => {
    const manyBookmarks = Array.from({ length: 6 }, (_, i) => ({
      title: `Match Bookmark ${i}`,
      url: `https://bm${i}.example.com/`
    }));
    const manyHistory = Array.from({ length: 8 }, (_, i) => ({
      title: `Match History ${i}`,
      url: `https://hist${i}.example.com/`,
      visitCount: i + 1,
      lastVisit: 1000 + i
    }));

    const results = suggest('match', {
      bookmarks: manyBookmarks,
      history: manyHistory,
      searchEngine: 'duckduckgo'
    });

    assert.equal(results.length, 9);
    assert.equal(results.filter((r) => r.type === 'bookmark').length, 4);
    assert.equal(results.filter((r) => r.type === 'history').length, 5);

    // When under MAX_TOTAL, search fallback uses the requested search engine
    const fewer = suggest('safari query', { searchEngine: 'yahoo' });
    const searchItem = fewer.find((r) => r.type === 'search');
    assert.deepEqual(searchItem, {
      type: 'search',
      title: 'safari query',
      subtitle: 'Search with Yahoo!',
      url: `${SEARCH_ENGINES.yahoo.url}${encodeURIComponent('safari query')}`
    });
  });

  // 用例：兼容直接将历史数组作为第二参数的简写调用方式
  it('supports passing a plain history array as the second argument', () => {
    const results = suggest('mozilla', sampleHistory);
    assert.equal(results[0].type, 'history');
    assert.equal(results[0].url, 'https://developer.mozilla.org/');
    assert.equal(results[1].type, 'search');
    assert.equal(results[1].subtitle, 'Search with Google');
  });
});
