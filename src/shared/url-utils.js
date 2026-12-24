'use strict';

/**
 * URL 解析、归一化与展示格式化工具模块。
 * 负责地址栏输入判别（网址 vs 搜索词）、内置协议识别、安全状态分类以及地址栏展示文本格式化。
 */

const { INTERNAL_SCHEME, INTERNAL_URLS, SEARCH_ENGINES } = require('./constants');

// 匹配显式协议头（如 https://、safari:// 或无双斜杠的 about:/mailto:/javascript: 等）
const EXPLICIT_SCHEME_PATTERN = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:about|data|file|mailto|tel|view-source|javascript|safari):)/i;
// 匹配裸 IPv4 地址（可选端口与路径），用于直接补全为 http://
const IPV4_PATTERN = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?([/?#]|$)/;
// 匹配 localhost 或带端口的本地开发地址（如 localhost:3000），避免被误判为自定义协议
const LOCALHOST_PATTERN = /^localhost(:\d+)?([/?#]|$)/i;
// 匹配不含空白字符且具备至少两位顶级域后缀的裸域名（如 example.com/path）
const HOSTLIKE_PATTERN = /^[^\s/?#@:]+\.[^\s/?#@:]{2,}(:\d+)?([/?#]|$)/;

/**
 * 按 ID 获取搜索引擎配置；未知 ID 时回退到默认引擎 Google。
 */
function getSearchEngine(engineId) {
  return SEARCH_ENGINES[engineId] || SEARCH_ENGINES.google;
}

/**
 * 根据查询词和搜索引擎 ID 拼接编码后的搜索请求 URL。
 */
function getSearchUrl(query, engineId = 'google') {
  const engine = getSearchEngine(engineId);
  return engine.url + encodeURIComponent(query);
}

/**
 * 判断给定 URL 是否属于本应用受信任的 safari:// 内置协议。
 * 同时被主进程 IPC 校验、窗口广播与标签页标题逻辑复用。
 */
function isInternalUrl(url) {
  if (typeof url !== 'string') return false;
  return url.toLowerCase().startsWith(`${INTERNAL_SCHEME}://`);
}

/**
 * 快速判断原始输入是否符合网址特征（含空白字符一律视为搜索词）。
 */
function looksLikeUrl(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input || /\s/.test(input)) return false;
  if (EXPLICIT_SCHEME_PATTERN.test(input)) return true;
  if (LOCALHOST_PATTERN.test(input)) return true;
  if (IPV4_PATTERN.test(input)) return true;
  if (HOSTLIKE_PATTERN.test(input)) return true;
  return false;
}

/**
 * 将地址栏原始输入归一化为可导航目标及意图类型（'internal' | 'url' | 'search'）。
 * 注意判断顺序：先处理 localhost / IPv4 再判断显式协议，防止 localhost:3000 被误当作协议前缀，
 * 且本地/IP 地址默认补全 http://，普通裸域名默认补全 https://。
 */
function resolveInput(rawInput, engineId = 'google') {
  const input = String(rawInput || '').trim();
  if (!input) return null;

  if (LOCALHOST_PATTERN.test(input) || IPV4_PATTERN.test(input)) {
    return { url: `http://${input}`, type: 'url' };
  }

  if (EXPLICIT_SCHEME_PATTERN.test(input)) {
    return {
      url: input,
      type: isInternalUrl(input) ? 'internal' : 'url'
    };
  }

  if (!/\s/.test(input) && HOSTLIKE_PATTERN.test(input)) {
    return { url: `https://${input}`, type: 'url' };
  }

  return {
    url: getSearchUrl(input, engineId),
    type: 'search'
  };
}

/**
 * resolveInput 的便捷封装，仅返回归一化后的目标 URL 字符串。
 */
function toNavigableUrl(rawInput, engineId = 'google') {
  const resolved = resolveInput(rawInput, engineId);
  return resolved ? resolved.url : null;
}

/**
 * 计算地址栏安全锁图标对应的状态标识（'none' | 'insecure' | 'internal' | 'secure' | 'http' | 'local'）。
 * 证书错误标志优先级最高，覆盖协议本身的安全级别。
 */
function getSecurityState(url, hasCertError = false) {
  if (!url) return 'none';
  if (hasCertError) return 'insecure';
  const lower = url.toLowerCase();
  if (lower.startsWith(`${INTERNAL_SCHEME}://`)) return 'internal';
  if (lower.startsWith('https://')) return 'secure';
  if (lower.startsWith('http://')) return 'http';
  if (lower.startsWith('file://')) return 'local';
  return 'none';
}

/**
 * 将实际导航 URL 转换为适合显示在地址栏中的文本：
 * - Top Sites 与空白页隐藏内部地址（返回空串，展示占位提示）；
 * - 错误页同时兼容 safari://error? 与标准协议规范化后的 safari://error/?，还原并展示失败的原始目标地址。
 */
function formatDisplayUrl(url) {
  if (!url) return '';
  const lower = url.toLowerCase();
  if (lower === INTERNAL_URLS.TOP_SITES || lower === `${INTERNAL_URLS.TOP_SITES}/`) return '';
  if (lower === INTERNAL_URLS.BLANK || lower === `${INTERNAL_URLS.BLANK}/`) return '';
  if (lower.startsWith(`${INTERNAL_URLS.ERROR}?`) || lower.startsWith(`${INTERNAL_URLS.ERROR}/?`)) {
    try {
      const parsed = new URL(url);
      return parsed.searchParams.get('url') || '';
    } catch {
      return '';
    }
  }
  return url;
}

/**
 * 根据 safari:// 主机名映射内置页面的默认标签标题；非内置页面返回 null。
 */
function getInternalPageTitle(url) {
  if (!isInternalUrl(url)) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    switch (host) {
      case 'topsites': return 'Top Sites';
      case 'history': return 'History';
      case 'bookmarks': return 'Bookmarks';
      case 'downloads': return 'Downloads';
      case 'settings': return 'Preferences';
      case 'error': return 'Failed to open page';
      case 'blank': return 'Untitled';
      default: return 'Safari';
    }
  } catch {
    return 'Safari';
  }
}

/**
 * 提取用于界面简略展示的主机名（自动去除前导 www.），解析失败时回退为原始字符串。
 */
function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url || '';
  }
}

module.exports = {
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
};
