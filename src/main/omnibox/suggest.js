'use strict';

const SEARCH_ENDPOINT = 'https://duckduckgo.com/?q=';
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const HOSTLIKE_PATTERN = /^[^\s/?#]+\.[^\s/?#]{2,}(?:[/?#]|$)/;
const MAX_HISTORY_ROWS = 6;

function toNavigableUrl(rawInput) {
  const input = rawInput.trim();
  if (!input) return null;
  if (SCHEME_PATTERN.test(input)) return input;
  if (input.startsWith('localhost') || HOSTLIKE_PATTERN.test(input)) return `https://${input}`;
  return SEARCH_ENDPOINT + encodeURIComponent(input);
}

function looksLikeUrl(input) {
  return SCHEME_PATTERN.test(input) || input.startsWith('localhost') || HOSTLIKE_PATTERN.test(input);
}

function searchUrl(query) {
  return SEARCH_ENDPOINT + encodeURIComponent(query);
}

function rankHistory(query, history) {
  const needle = query.toLowerCase();
  return history
    .filter((entry) => entry.url.toLowerCase().includes(needle) || (entry.title ?? '').toLowerCase().includes(needle))
    .sort((a, b) => (b.visitCount - a.visitCount) || (b.lastVisit - a.lastVisit))
    .slice(0, MAX_HISTORY_ROWS)
    .map((entry) => ({
      type: 'history',
      title: entry.title || entry.url,
      subtitle: entry.url,
      url: entry.url
    }));
}

function suggest(rawQuery, history = []) {
  const query = rawQuery.trim();
  if (!query) return [];

  const items = [];

  if (looksLikeUrl(query)) {
    const url = toNavigableUrl(query);
    if (url) items.push({ type: 'url', title: query, subtitle: url, url });
  }

  items.push(...rankHistory(query, history));

  items.push({
    type: 'search',
    title: query,
    subtitle: 'Search with DuckDuckGo',
    url: searchUrl(query)
  });

  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

module.exports = { suggest, toNavigableUrl, searchUrl, looksLikeUrl, SEARCH_ENDPOINT };
