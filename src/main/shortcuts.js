'use strict';

/**
 * 浏览器全局快捷键拦截与分发模块。
 * 通过监听 WebContents 的 before-input-event，同时挂载到主窗口壳层与各标签页视图，
 * 解决无边框窗口下焦点位于网页内容区时壳层快捷键无法响应的问题。
 */

const { INTERNAL_URLS } = require('../shared/constants');
const { MAIN_TO_CHROME } = require('../shared/ipc');

/**
 * 为指定 webContents 绑定浏览器级键盘快捷键（兼容 Windows/Linux Ctrl 与 macOS Cmd）。
 * 命中后调用 event.preventDefault() 阻止按键继续透传给网页。
 */
function attachShortcuts(webContents, { window, tabManager, windowManager, store }) {
  if (!webContents || webContents.isDestroyed()) return;

  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    // 统一合并 Ctrl 与 macOS Command 修饰键
    const ctrl = input.control || input.meta;
    const shift = input.shift;
    const alt = input.alt;
    const key = (input.key || '').toLowerCase();

    // 向当前窗口壳层发送 UI 指令（如聚焦地址栏、打开查找栏或触发收藏弹窗）
    const sendUiCommand = (command, payload = {}) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(MAIN_TO_CHROME.UI_COMMAND, { command, ...payload });
      }
    };

    // 功能键（F5 刷新/强刷、F11 全屏、F12 开发者工具、F6 聚焦地址栏）
    if (key === 'f5' && !alt) {
      event.preventDefault();
      tabManager.reload(null, { ignoreCache: ctrl || shift });
      return;
    }
    if (key === 'f11') {
      event.preventDefault();
      window.setFullScreen(!window.isFullScreen());
      return;
    }
    if (key === 'f12') {
      event.preventDefault();
      tabManager.toggleDevTools();
      return;
    }
    if (key === 'f6' && !ctrl && !shift && !alt) {
      event.preventDefault();
      window.webContents.focus();
      sendUiCommand('focus-address-bar');
      return;
    }

    // Alt 导航组合键（后退、前进、跳转主页）
    if (alt && !ctrl && !shift) {
      if (key === 'arrowleft') {
        event.preventDefault();
        tabManager.goBack();
        return;
      }
      if (key === 'arrowright') {
        event.preventDefault();
        tabManager.goForward();
        return;
      }
      if (key === 'home') {
        event.preventDefault();
        const homepage = store.getSettings().homepage || INTERNAL_URLS.TOP_SITES;
        tabManager.navigate(null, homepage);
        return;
      }
    }

    if (!ctrl || alt) return;

    // Ctrl/Cmd + Shift 组合键（恢复关闭标签、新建无痕窗口、切换书签栏、强刷、逆向切标签、关窗）
    if (shift) {
      if (key === 't') {
        event.preventDefault();
        tabManager.reopenClosed();
        return;
      }
      if (key === 'n') {
        event.preventDefault();
        windowManager.createWindow({ isPrivate: true });
        return;
      }
      if (key === 'b') {
        event.preventDefault();
        const current = store.getSettings().showBookmarksBar;
        store.updateSettings({ showBookmarksBar: !current });
        return;
      }
      if (key === 'i') {
        event.preventDefault();
        tabManager.toggleDevTools();
        return;
      }
      if (key === 'r') {
        event.preventDefault();
        tabManager.reload(null, { ignoreCache: true });
        return;
      }
      if (key === 'tab') {
        event.preventDefault();
        tabManager.cycleTab(-1);
        return;
      }
      if (key === 'w') {
        event.preventDefault();
        window.close();
        return;
      }
      return;
    }

    // Ctrl/Cmd 组合键；涉及壳层输入框聚焦的操作需先切回 window.webContents 焦点
    switch (key) {
      case 't':
        event.preventDefault();
        tabManager.create({ activate: true });
        window.webContents.focus();
        sendUiCommand('focus-address-bar');
        break;
      case 'w':
        event.preventDefault();
        if (tabManager.activeTabId) tabManager.close(tabManager.activeTabId);
        break;
      case 'n':
        event.preventDefault();
        windowManager.createWindow({ isPrivate: false });
        break;
      case 'l':
        event.preventDefault();
        window.webContents.focus();
        sendUiCommand('focus-address-bar');
        break;
      case 'k':
        event.preventDefault();
        window.webContents.focus();
        sendUiCommand('focus-search-bar');
        break;
      case 'f':
        event.preventDefault();
        window.webContents.focus();
        sendUiCommand('open-find-bar');
        break;
      case 'r':
        event.preventDefault();
        tabManager.reload();
        break;
      case 'd':
        event.preventDefault();
        sendUiCommand('add-bookmark');
        break;
      case 'h':
        event.preventDefault();
        tabManager.openOrFocusInternal(INTERNAL_URLS.HISTORY);
        break;
      case 'j':
        event.preventDefault();
        tabManager.openOrFocusInternal(INTERNAL_URLS.DOWNLOADS);
        break;
      case ',':
        event.preventDefault();
        tabManager.openOrFocusInternal(INTERNAL_URLS.SETTINGS);
        break;
      case 'p':
        event.preventDefault();
        tabManager.printActive();
        break;
      case 'tab':
        event.preventDefault();
        tabManager.cycleTab(1);
        break;
      case '=':
      case '+':
        event.preventDefault();
        tabManager.zoom(null, 'in');
        break;
      case '-':
      case '_':
        event.preventDefault();
        tabManager.zoom(null, 'out');
        break;
      case '0':
        event.preventDefault();
        tabManager.zoom(null, 'reset');
        break;
      default:
        // 遵循主流浏览器惯例：Ctrl+1~8 跳转到对应序号标签页，Ctrl+9 直接跳转到最后一个标签页（-1）
        if (/^[1-9]$/.test(key)) {
          event.preventDefault();
          const num = Number(key);
          tabManager.activateByPosition(num === 9 ? -1 : num - 1);
        }
        break;
    }
  });
}

module.exports = { attachShortcuts };
