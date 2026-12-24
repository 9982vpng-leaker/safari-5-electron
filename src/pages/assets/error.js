/**
 * Safari 5 内置页面加载失败错误页脚本（safari://error）
 * 职责：解析 URL 查询参数中的失败地址与 Chromium 错误码，映射为可读的 Safari 风格提示文案，
 * 并绑定“重试加载”与“返回 Top Sites”操作。
 */
'use strict';

(function initErrorPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 页面核心 DOM 引用
  const messageEl = document.getElementById('error-message');
  const detailsEl = document.getElementById('error-details');
  const retryBtn = document.getElementById('retry-btn');
  const topSitesBtn = document.getElementById('topsites-btn');

  // 从主进程重定向附带的查询参数提取失败目标 URL、错误码与错误描述
  const params = new URLSearchParams(window.location.search || '');
  const failedUrl = (params.get('url') || '').trim();
  const errorCode = (params.get('code') || '').trim();
  const errorDesc = (params.get('desc') || '').trim();

  /**
   * 将 Chromium / Electron 的底层错误描述或错误码映射为友好的 Safari 提示语句。
   * 按常见网络错误类型（DNS、断网、拒绝连接、超时、SSL 证书）依次匹配，未命中时回退到原始错误码。
   */
  function describeError(desc, code) {
    const upper = String(desc || '').toUpperCase();
    if (upper.includes('NAME_NOT_RESOLVED')) {
      return 'the server cannot be found.';
    }
    if (upper.includes('INTERNET_DISCONNECTED')) {
      return 'your computer is not connected to the Internet.';
    }
    if (upper.includes('CONNECTION_REFUSED')) {
      return 'the server unexpectedly refused the connection.';
    }
    if (upper.includes('TIMED_OUT')) {
      return 'the server where this page is located isn’t responding.';
    }
    if (upper.includes('CERT_') || upper.includes('SSL_')) {
      return 'Safari cannot establish a secure connection to the server.';
    }
    if (desc) {
      return `an error occurred (${desc}).`;
    }
    if (code) {
      return `an error occurred (code ${code}).`;
    }
    return 'the server could not be reached.';
  }

  // 渲染主错误文案：存在目标 URL 时将其展示在提示语中
  if (failedUrl) {
    messageEl.textContent = `Safari can’t open the page “${failedUrl}” because ${describeError(errorDesc, errorCode)}`;
  } else {
    messageEl.textContent = `Safari can’t open the requested page because ${describeError(errorDesc, errorCode)}`;
  }

  // 若存在技术错误描述或数字错误码，则拼装并显示底部等宽详情徽章
  const detailParts = [];
  if (errorDesc) detailParts.push(errorDesc);
  if (errorCode) detailParts.push(`Error ${errorCode}`);
  if (detailParts.length > 0) {
    detailsEl.textContent = detailParts.join(' · ');
    detailsEl.classList.remove('hidden');
  }

  // “Try Again”按钮：优先重新导航到原始失败地址，否则刷新当前页
  retryBtn.addEventListener('click', () => {
    if (failedUrl) {
      SafariPage.navigate(failedUrl, { newTab: false });
    } else {
      window.location.reload();
    }
  });

  // “Back to Top Sites”按钮支持常规左键及中键/组合键新标签页打开
  SafariPage.bindNavigableLink(topSitesBtn, 'safari://topsites');

  // 保持与其他内置页一致的更新订阅占位（错误页为静态快照，无需响应外部数据广播）
  SafariPage.subscribeUpdates(() => {});
})();
