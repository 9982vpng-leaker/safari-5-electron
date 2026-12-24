'use strict';

/**
 * 自定义 safari:// 内置协议注册与本地静态资源分发模块。
 * 负责将 safari://<host>/<path> 请求安全映射到 src/pages 与项目 assets 目录，
 * 为默认 Session 和无痕分区 Session 提供统一的内置页面服务。
 */

const fs = require('node:fs');
const path = require('node:path');
const { protocol } = require('electron');
const { INTERNAL_SCHEME } = require('../shared/constants');

// 允许协议对外提供文件的两个根目录白名单
const PAGES_ROOT = path.resolve(__dirname, '..', 'pages');
const ASSETS_ROOT = path.resolve(__dirname, '..', '..', 'assets');

// 内置页面及静态资源的扩展名到 Content-Type 映射表
const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8'
});

// 顶级内置页面主机名到入口 HTML 文件的路由表
const PAGE_ROUTES = Object.freeze({
  topsites: 'topsites.html',
  history: 'history.html',
  bookmarks: 'bookmarks.html',
  downloads: 'downloads.html',
  settings: 'settings.html',
  error: 'error.html',
  blank: 'blank.html'
});

/**
 * 在 app ready 前向 Electron 声明 safari:// 协议特权：
 * standard/secure 使其具备标准 URL 解析与安全上下文，supportFetchAPI/corsEnabled 允许内置页面正常加载静态资源。
 */
function registerSafariScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: INTERNAL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true
      }
    }
  ]);
}

/**
 * 将相对路径安全解析至指定根目录内，防御路径穿越攻击（如 ../ 或编码后的目录跳转）。
 * 校验前缀时拼接 path.sep，防止类似 /pages-evil 命中 /pages 前缀的兄弟目录绕过。
 */
function resolveSafePath(rootDir, relativePath) {
  const cleaned = String(relativePath || '').replace(/^\/+/, '');
  const resolved = path.resolve(rootDir, cleaned);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * 将 safari:// 请求 URL 解析为磁盘上的合法文件路径，匹配顺序为：
 * 1. safari://assets/... 优先查找 src/pages/assets，未命中再回退到项目根 assets 目录；
 * 2. 命中 PAGE_ROUTES 且请求根路径时返回对应 HTML 入口；
 * 3. 其余尝试作为 src/pages/<host>/<pathname> 下的子资源文件加载。
 */
function resolveSafariRequest(requestUrl) {
  let parsed;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = decodeURIComponent(parsed.pathname || '/');

  if (host === 'assets') {
    const pageAsset = resolveSafePath(path.join(PAGES_ROOT, 'assets'), pathname);
    if (pageAsset && fs.existsSync(pageAsset) && fs.statSync(pageAsset).isFile()) {
      return pageAsset;
    }
    const appAsset = resolveSafePath(ASSETS_ROOT, pathname);
    if (appAsset && fs.existsSync(appAsset) && fs.statSync(appAsset).isFile()) {
      return appAsset;
    }
    return null;
  }

  const mapped = PAGE_ROUTES[host];
  if (mapped && (pathname === '/' || pathname === '')) {
    return resolveSafePath(PAGES_ROOT, mapped);
  }

  const nested = resolveSafePath(PAGES_ROOT, path.join(host, pathname));
  if (nested && fs.existsSync(nested) && fs.statSync(nested).isFile()) {
    return nested;
  }

  return null;
}

/**
 * 在目标 Electron Session 上幂等注册 safari:// 协议处理器。
 * 响应统一禁用缓存（no-store），保证本地页面资源更新后无需清缓存即可生效。
 */
function registerSafariProtocol(targetSession) {
  if (!targetSession || !targetSession.protocol) return;
  if (targetSession.protocol.isProtocolHandled(INTERNAL_SCHEME)) return;

  targetSession.protocol.handle(INTERNAL_SCHEME, (request) => {
    const filePath = resolveSafariRequest(request.url);
    if (!filePath || !fs.existsSync(filePath)) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = fs.readFileSync(filePath);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store'
      }
    });
  });
}

module.exports = { registerSafariScheme, registerSafariProtocol, resolveSafariRequest };
