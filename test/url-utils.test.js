/**
 * URL 解析与展示工具（shared/url-utils）单元测试
 * 测试范围：验证搜索引擎 URL 拼接、URL 形态识别（looksLikeUrl）、地址栏输入路由
 * （resolveInput / toNavigableUrl）、安全状态分类（getSecurityState）、
 * 地址栏展示格式化（formatDisplayUrl）以及内置页标题与主域名提取。
 */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { INTERNAL_URLS, SEARCH_ENGINES } = require('../src/shared/constants');
const {
  getSearchEngine,
  getSearchUrl,
  isInternalUrl,
  looksLikeUrl,
  resolveInput,
  toNavigableUrl,
  getSecurityState,
  formatDisplayUrl,
  getInternalPageTitle,
  getHostname
} = require('../src/shared/url-utils');

// 顶层套件：覆盖地址栏解析、安全态判定与 URL 格式化全部导出函数
describe('url-utils', () => {
  // 搜索引擎套件：验证所有内置搜索引擎的编码拼接及未知引擎回退到 Google
  describe('getSearchEngine & getSearchUrl', () => {
    it('builds encoded search URLs for every configured search engine', () => {
      const query = 'safari 5.1.7 & electron';
      const encoded = encodeURIComponent(query);

      assert.equal(getSearchUrl(query, 'google'), `${SEARCH_ENGINES.google.url}${encoded}`);
      assert.equal(getSearchUrl(query, 'bing'), `${SEARCH_ENGINES.bing.url}${encoded}`);
      assert.equal(getSearchUrl(query, 'duckduckgo'), `${SEARCH_ENGINES.duckduckgo.url}${encoded}`);
      assert.equal(getSearchUrl(query, 'baidu'), `${SEARCH_ENGINES.baidu.url}${encoded}`);
      assert.equal(getSearchUrl(query, 'yahoo'), `${SEARCH_ENGINES.yahoo.url}${encoded}`);
    });

    it('falls back to Google for omitted or unknown engine ids', () => {
      assert.deepEqual(getSearchEngine('unknown-engine'), SEARCH_ENGINES.google);
      assert.equal(getSearchUrl('hello world'), 'https://www.google.com/search?q=hello%20world');
      assert.equal(getSearchUrl('hello world', 'nonexistent'), 'https://www.google.com/search?q=hello%20world');
    });
  });

  // URL 识别套件：区分显式协议、localhost/IPv4、裸域名与普通搜索词
  describe('looksLikeUrl', () => {
    it('recognizes explicit schemes including safari:// and file://', () => {
      assert.equal(looksLikeUrl('https://www.apple.com'), true);
      assert.equal(looksLikeUrl('http://example.com/test'), true);
      assert.equal(looksLikeUrl('safari://topsites'), true);
      assert.equal(looksLikeUrl('safari://error?url=https%3A%2F%2Fexample.com'), true);
      assert.equal(looksLikeUrl('file:///C:/index.html'), true);
      assert.equal(looksLikeUrl('mailto:user@example.com'), true);
    });

    it('recognizes localhost and IPv4 addresses with optional ports and paths', () => {
      assert.equal(looksLikeUrl('localhost'), true);
      assert.equal(looksLikeUrl('LOCALHOST:3000'), true);
      assert.equal(looksLikeUrl('localhost:8080/api?v=1'), true);
      assert.equal(looksLikeUrl('127.0.0.1'), true);
      assert.equal(looksLikeUrl('192.168.1.1:8443/login'), true);
      assert.equal(looksLikeUrl('10.0.0.1#section'), true);
    });

    it('recognizes bare hostnames and rejects plain search queries or empty strings', () => {
      assert.equal(looksLikeUrl('example.com'), true);
      assert.equal(looksLikeUrl('sub.domain.co.uk/docs?a=1'), true);
      assert.equal(looksLikeUrl('example.com:8080'), true);

      assert.equal(looksLikeUrl(''), false);
      assert.equal(looksLikeUrl('   '), false);
      assert.equal(looksLikeUrl(null), false);
      assert.equal(looksLikeUrl('singleword'), false);
      assert.equal(looksLikeUrl('apple.com safari'), false);
      assert.equal(looksLikeUrl('what is electron'), false);
    });
  });

  // 输入路由套件：验证空输入、内置协议、外链协议、本地/IP 补 http://、裸域名补 https:// 及搜索路由
  describe('resolveInput & toNavigableUrl', () => {
    it('returns null for empty or whitespace input', () => {
      assert.equal(resolveInput(''), null);
      assert.equal(resolveInput('   '), null);
      assert.equal(toNavigableUrl(''), null);
    });

    it('classifies safari:// URLs as internal and keeps them verbatim', () => {
      assert.deepEqual(resolveInput('safari://topsites'), {
        url: 'safari://topsites',
        type: 'internal'
      });
      assert.deepEqual(resolveInput('  safari://error?url=https%3A%2F%2Fexample.com  '), {
        url: 'safari://error?url=https%3A%2F%2Fexample.com',
        type: 'internal'
      });
      assert.equal(toNavigableUrl('safari://settings'), 'safari://settings');
    });

    it('preserves explicit external schemes as url', () => {
      assert.deepEqual(resolveInput('http://example.com/path'), {
        url: 'http://example.com/path',
        type: 'url'
      });
      assert.deepEqual(resolveInput('https://github.com/electron/electron'), {
        url: 'https://github.com/electron/electron',
        type: 'url'
      });
    });

    it('prepends http:// for localhost and IPv4 addresses (including ports)', () => {
      assert.deepEqual(resolveInput('localhost'), {
        url: 'http://localhost',
        type: 'url'
      });
      assert.deepEqual(resolveInput('localhost:3000'), {
        url: 'http://localhost:3000',
        type: 'url'
      });
      assert.deepEqual(resolveInput('localhost:8080/dashboard'), {
        url: 'http://localhost:8080/dashboard',
        type: 'url'
      });
      assert.deepEqual(resolveInput('127.0.0.1:8080/health'), {
        url: 'http://127.0.0.1:8080/health',
        type: 'url'
      });
      assert.equal(toNavigableUrl('192.168.0.10'), 'http://192.168.0.10');
    });

    it('prepends https:// for bare domains (including ports)', () => {
      assert.deepEqual(resolveInput('apple.com'), {
        url: 'https://apple.com',
        type: 'url'
      });
      assert.deepEqual(resolveInput('example.com:8080/api'), {
        url: 'https://example.com:8080/api',
        type: 'url'
      });
      assert.equal(toNavigableUrl('developer.mozilla.org/en-US/'), 'https://developer.mozilla.org/en-US/');
    });

    it('routes non-URL queries to the selected search engine', () => {
      for (const engineId of Object.keys(SEARCH_ENGINES)) {
        const resolved = resolveInput('apple safari 5', engineId);
        assert.deepEqual(resolved, {
          url: `${SEARCH_ENGINES[engineId].url}apple%20safari%205`,
          type: 'search'
        });
        assert.equal(toNavigableUrl('apple safari 5', engineId), resolved.url);
      }
    });
  });

  // 安全态分类套件：覆盖 https / http / safari:// / file://、证书错误优先判定及其他协议
  describe('getSecurityState', () => {
    it('classifies https, http, safari://, file://, cert errors, and empty/other schemes', () => {
      assert.equal(getSecurityState(''), 'none');
      assert.equal(getSecurityState(null), 'none');
      assert.equal(getSecurityState('https://www.apple.com/'), 'secure');
      assert.equal(getSecurityState('HTTPS://EXAMPLE.COM/'), 'secure');
      assert.equal(getSecurityState('http://localhost:3000/'), 'http');
      assert.equal(getSecurityState('http://127.0.0.1/'), 'http');
      assert.equal(getSecurityState('safari://topsites'), 'internal');
      assert.equal(getSecurityState('safari://error?url=https%3A%2F%2Fbad.test'), 'internal');
      assert.equal(getSecurityState('file:///C:/Users/demo/index.html'), 'local');
      assert.equal(getSecurityState('about:blank'), 'none');
      assert.equal(getSecurityState('https://expired.badssl.com/', true), 'insecure');
      assert.equal(getSecurityState('safari://topsites', true), 'insecure');
    });
  });

  // 地址栏格式化套件：验证隐藏 topsites/blank、从 safari://error 反解原失败网址及保留常规地址
  describe('formatDisplayUrl', () => {
    it('hides topsites and blank URLs', () => {
      assert.equal(formatDisplayUrl(''), '');
      assert.equal(formatDisplayUrl(null), '');
      assert.equal(formatDisplayUrl(INTERNAL_URLS.TOP_SITES), '');
      assert.equal(formatDisplayUrl(`${INTERNAL_URLS.TOP_SITES}/`), '');
      assert.equal(formatDisplayUrl('SAFARI://TOPSITES'), '');
      assert.equal(formatDisplayUrl(INTERNAL_URLS.BLANK), '');
      assert.equal(formatDisplayUrl(`${INTERNAL_URLS.BLANK}/`), '');
    });

    it('extracts the failed target URL from safari://error URLs', () => {
      const errorUrl = 'safari://error?url=https%3A%2F%2Fbroken.example.com%2Fpage%3Fa%3D1&code=-105';
      assert.equal(formatDisplayUrl(errorUrl), 'https://broken.example.com/page?a=1');
      const normalizedErrorUrl = 'safari://error/?url=https%3A%2F%2Fbroken.example.com%2Fpage%3Fa%3D1&code=-105';
      assert.equal(formatDisplayUrl(normalizedErrorUrl), 'https://broken.example.com/page?a=1');
      assert.equal(formatDisplayUrl('safari://error?code=-105'), '');
    });

    it('returns regular and other internal URLs unchanged', () => {
      assert.equal(formatDisplayUrl(INTERNAL_URLS.HISTORY), INTERNAL_URLS.HISTORY);
      assert.equal(formatDisplayUrl(INTERNAL_URLS.SETTINGS), INTERNAL_URLS.SETTINGS);
      assert.equal(formatDisplayUrl('https://www.apple.com/safari/'), 'https://www.apple.com/safari/');
    });
  });

  // 内置页辅助套件：验证全部 safari:// 页面标题映射、内置协议判定与去除 www. 的主域名提取
  describe('getInternalPageTitle & isInternalUrl & getHostname', () => {
    it('maps all internal safari:// pages to their titles', () => {
      assert.equal(getInternalPageTitle(INTERNAL_URLS.TOP_SITES), 'Top Sites');
      assert.equal(getInternalPageTitle(INTERNAL_URLS.HISTORY), 'History');
      assert.equal(getInternalPageTitle(INTERNAL_URLS.BOOKMARKS), 'Bookmarks');
      assert.equal(getInternalPageTitle(INTERNAL_URLS.DOWNLOADS), 'Downloads');
      assert.equal(getInternalPageTitle(INTERNAL_URLS.SETTINGS), 'Preferences');
      assert.equal(getInternalPageTitle(`${INTERNAL_URLS.ERROR}?url=https%3A%2F%2Fexample.com`), 'Failed to open page');
      assert.equal(getInternalPageTitle(INTERNAL_URLS.BLANK), 'Untitled');
      assert.equal(getInternalPageTitle('safari://custom-page'), 'Safari');
      assert.equal(getInternalPageTitle('https://www.apple.com/'), null);
    });

    it('identifies internal URLs and strips leading www. from hostnames', () => {
      assert.equal(isInternalUrl('safari://bookmarks'), true);
      assert.equal(isInternalUrl('SAFARI://HISTORY'), true);
      assert.equal(isInternalUrl('https://safari.com'), false);
      assert.equal(isInternalUrl(null), false);

      assert.equal(getHostname('https://www.apple.com/mac/'), 'apple.com');
      assert.equal(getHostname('http://localhost:3000/test'), 'localhost');
      assert.equal(getHostname('not-a-url'), 'not-a-url');
    });
  });
});
