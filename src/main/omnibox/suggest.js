/**
 * 地址栏 Omnibox 建议生成与排序模块。
 * 聚合直达 URL、内置 safari:// 页面、书签、浏览历史及默认搜索兜底项，
 * 按匹配度与访问频次加权排序，并执行按 URL 去重与数量截断。
 */
'use strict';

const { INTERNAL_URLS } = require('../../shared/constants');
const {
  getSearchEngine,
  getSearchUrl,
  looksLikeUrl,
  toNavigableUrl
} = require('../../shared/url-utils');

// 各类来源配额与最终下拉列表上限，防止单一来源挤占所有展示位
const MAX_BOOKMARKS = 4;
const MAX_HISTORY = 5;
const MAX_TOTAL = 9;

// 支持通过协议、标题或别名关键词检索的内置页面索引
const INTERNAL_PAGES = [
  { title: 'Top Sites', url: INTERNAL_URLS.TOP_SITES, keywords: ['top', 'sites', 'home', 'start', 'safari://topsites'] },
  { title: 'History', url: INTERNAL_URLS.HISTORY, keywords: ['history', 'recent', 'safari://history'] },
  { title: 'Bookmarks', url: INTERNAL_URLS.BOOKMARKS, keywords: ['bookmarks', 'favorites', 'safari://bookmarks'] },
  { title: 'Downloads', url: INTERNAL_URLS.DOWNLOADS, keywords: ['downloads', 'files', 'safari://downloads'] },
  { title: 'Preferences', url: INTERNAL_URLS.SETTINGS, keywords: ['settings', 'preferences', 'options', 'safari://settings'] }
];

/** 分级文本相关性打分：完全匹配 100 > 前缀匹配 60 > 子串包含 25 > 未命中 0 */
function matchScore(text, needle) {
  if (!text) return 0;
  const lower = text.toLowerCase();
  if (lower === needle) return 100;
  if (lower.startsWith(needle)) return 60;
  if (lower.includes(needle)) return 25;
  return 0;
}

/** 对书签按标题与 URL 最高匹配分降序排名，最多返回 MAX_BOOKMARKS 条 */
function rankBookmarks(needle, bookmarks) {
  const scored = [];
  for (const bm of bookmarks) {
    if (!bm || !bm.url) continue;
    const score = Math.max(matchScore(bm.title, needle), matchScore(bm.url, needle));
    if (score > 0) {
      scored.push({
        score,
        item: {
          type: 'bookmark',
          title: bm.title || bm.url,
          subtitle: bm.url,
          url: bm.url
        }
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, MAX_BOOKMARKS).map((entry) => entry.item);
}

/**
 * 对浏览历史评分排序：
 * 总分 = 文本匹配分 + 访问频次加权（每访问一次 +4，封顶 40 分，避免高频旧页面盖过精确匹配），
 * 同分时按最近访问时间倒序，最多返回 MAX_HISTORY 条。
 */
function rankHistory(needle, history) {
  const scored = [];
  for (const entry of history) {
    if (!entry || !entry.url) continue;
    const textScore = Math.max(matchScore(entry.title, needle), matchScore(entry.url, needle));
    if (textScore > 0) {
      const visitBoost = Math.min(40, (entry.visitCount || 1) * 4);
      scored.push({
        score: textScore + visitBoost,
        lastVisit: entry.lastVisit || 0,
        item: {
          type: 'history',
          title: entry.title || entry.url,
          subtitle: entry.url,
          url: entry.url
        }
      });
    }
  }
  scored.sort((a, b) => (b.score - a.score) || (b.lastVisit - a.lastVisit));
  return scored.slice(0, MAX_HISTORY).map((entry) => entry.item);
}

/** 匹配内置功能页的 URL、标题或预设别名关键词 */
function rankInternalPages(needle) {
  const results = [];
  for (const page of INTERNAL_PAGES) {
    const hit = page.url.includes(needle) ||
      page.title.toLowerCase().includes(needle) ||
      page.keywords.some((kw) => kw.includes(needle));
    if (hit) {
      results.push({
        type: 'internal',
        title: page.title,
        subtitle: page.url,
        url: page.url
      });
    }
  }
  return results;
}

/**
 * 生成 Omnibox 候选列表。
 * 按固定优先级依次收集：直达 URL -> 内置页 -> 书签 -> 历史 -> 搜索引擎兜底，
 * 最后按完整 URL 去重（保留最先出现的高优先级来源）并截断至 MAX_TOTAL 条。
 */
function suggest(rawQuery, options = {}) {
  const query = String(rawQuery || '').trim();
  if (!query) return [];

  // 兼容旧签名：允许直接传入 history 数组作为第二参数
  const history = Array.isArray(options) ? options : (options.history || []);
  const bookmarks = Array.isArray(options) ? [] : (options.bookmarks || []);
  const engineId = Array.isArray(options) ? 'google' : (options.searchEngine || 'google');
  const engine = getSearchEngine(engineId);
  const needle = query.toLowerCase();

  const items = [];

  // 输入形态接近网址时置顶直达建议
  if (looksLikeUrl(query)) {
    const url = toNavigableUrl(query, engineId);
    if (url) {
      items.push({
        type: 'url',
        title: query,
        subtitle: url,
        url
      });
    }
  }

  // 仅在显式输入 safari: 或长度满 3 个字符时匹配内置页，减少短输入噪音
  if (needle.startsWith('safari:') || needle.length >= 3) {
    items.push(...rankInternalPages(needle));
  }

  items.push(...rankBookmarks(needle, bookmarks));
  items.push(...rankHistory(needle, history));

  // 始终追加当前默认搜索引擎的搜索建议作为兜底
  items.push({
    type: 'search',
    title: query,
    subtitle: `Search with ${engine.name}`,
    url: getSearchUrl(query, engineId)
  });

  // 按 URL 去重并保留先入顺序（例如同时在书签和历史中存在的 URL 仅保留书签项）
  const seen = new Set();
  const deduped = [];
  for (const item of items) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    deduped.push(item);
    if (deduped.length >= MAX_TOTAL) break;
  }

  return deduped;
}

module.exports = { suggest, toNavigableUrl, getSearchUrl, looksLikeUrl };
