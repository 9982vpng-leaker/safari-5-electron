'use strict';

/**
 * 全局共享常量定义模块。
 * 供主进程与工具层共用，集中维护内置协议、内部页面地址、搜索引擎列表以及默认配置/书签/常用站点，
 * 所有导出对象均通过 Object.freeze 浅冻结以防止运行时被意外篡改。
 */

// 自定义内置协议名（对应 safari:// 内部页面体系）
const INTERNAL_SCHEME = 'safari';

// 内置页面路由地址表，与 src/main/protocol.js 中的 PAGE_ROUTES 保持对应
const INTERNAL_URLS = Object.freeze({
  TOP_SITES: 'safari://topsites',
  HISTORY: 'safari://history',
  BOOKMARKS: 'safari://bookmarks',
  DOWNLOADS: 'safari://downloads',
  SETTINGS: 'safari://settings',
  ERROR: 'safari://error',
  BLANK: 'safari://blank'
});

// 支持的搜索引擎目录；url 字段为查询前缀，拼接 encodeURIComponent(query) 即可发起搜索
const SEARCH_ENGINES = Object.freeze({
  google: {
    id: 'google',
    name: 'Google',
    placeholder: 'Google',
    url: 'https://www.google.com/search?q='
  },
  bing: {
    id: 'bing',
    name: 'Bing',
    placeholder: 'Bing',
    url: 'https://www.bing.com/search?q='
  },
  duckduckgo: {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    placeholder: 'DuckDuckGo',
    url: 'https://duckduckgo.com/?q='
  },
  baidu: {
    id: 'baidu',
    name: 'Baidu',
    placeholder: 'Baidu',
    url: 'https://www.baidu.com/s?wd='
  },
  yahoo: {
    id: 'yahoo',
    name: 'Yahoo!',
    placeholder: 'Yahoo!',
    url: 'https://search.yahoo.com/search?p='
  }
});

// 首次启动或重置配置时的默认浏览器偏好设置
const DEFAULT_SETTINGS = Object.freeze({
  homepage: INTERNAL_URLS.TOP_SITES,
  newTabOpens: 'topsites',
  newWindowOpens: 'topsites',
  searchEngine: 'google',
  showBookmarksBar: true,
  showStatusBar: true,
  restoreSession: false,
  topSitesGrid: 12
});

// 首次初始化存储时写入的默认书签树（bar: true 表示展示在书签栏）
const DEFAULT_BOOKMARKS = Object.freeze([
  { id: 'bm-apple', type: 'bookmark', title: 'Apple', url: 'https://www.apple.com/', bar: true },
  { id: 'bm-yahoo', type: 'bookmark', title: 'Yahoo!', url: 'https://www.yahoo.com/', bar: true },
  { id: 'bm-google', type: 'bookmark', title: 'Google', url: 'https://www.google.com/', bar: true },
  { id: 'bm-wikipedia', type: 'bookmark', title: 'Wikipedia', url: 'https://www.wikipedia.org/', bar: true },
  { id: 'bm-github', type: 'bookmark', title: 'GitHub', url: 'https://github.com/', bar: true },
  {
    id: 'bm-news-folder',
    type: 'folder',
    title: 'News',
    bar: true,
    children: [
      { id: 'bm-hn', type: 'bookmark', title: 'Hacker News', url: 'https://news.ycombinator.com/' },
      { id: 'bm-bbc', type: 'bookmark', title: 'BBC News', url: 'https://www.bbc.com/news' },
      { id: 'bm-reuters', type: 'bookmark', title: 'Reuters', url: 'https://www.reuters.com/' }
    ]
  },
  {
    id: 'bm-popular-folder',
    type: 'folder',
    title: 'Popular',
    bar: true,
    children: [
      { id: 'bm-youtube', type: 'bookmark', title: 'YouTube', url: 'https://www.youtube.com/' },
      { id: 'bm-reddit', type: 'bookmark', title: 'Reddit', url: 'https://www.reddit.com/' },
      { id: 'bm-mdn', type: 'bookmark', title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' }
    ]
  }
]);

// Top Sites 页面的默认占位站点及卡片主题色
const DEFAULT_TOP_SITES = Object.freeze([
  { url: 'https://www.apple.com/', title: 'Apple', color: '#4c566a' },
  { url: 'https://www.google.com/', title: 'Google', color: '#3b82f6' },
  { url: 'https://github.com/', title: 'GitHub', color: '#24292f' },
  { url: 'https://www.wikipedia.org/', title: 'Wikipedia', color: '#5c6b73' },
  { url: 'https://www.youtube.com/', title: 'YouTube', color: '#c62828' },
  { url: 'https://news.ycombinator.com/', title: 'Hacker News', color: '#d96b27' },
  { url: 'https://developer.mozilla.org/', title: 'MDN Web Docs', color: '#1b6ac9' },
  { url: 'https://www.bing.com/', title: 'Bing', color: '#008373' },
  { url: 'https://duckduckgo.com/', title: 'DuckDuckGo', color: '#de5833' },
  { url: 'https://www.yahoo.com/', title: 'Yahoo!', color: '#5f01d1' },
  { url: 'https://www.reddit.com/', title: 'Reddit', color: '#d93a00' },
  { url: 'https://www.bbc.com/news', title: 'BBC News', color: '#991b1b' }
]);

module.exports = {
  INTERNAL_SCHEME,
  INTERNAL_URLS,
  SEARCH_ENGINES,
  DEFAULT_SETTINGS,
  DEFAULT_BOOKMARKS,
  DEFAULT_TOP_SITES
};
