'use strict';

/**
 * 浏览器主壳层（Chrome UI）预加载脚本。
 * 在 contextIsolation + sandbox 模式下运行，向渲染进程安全暴露 window.safariShell API。
 *
 * 设计说明：沙箱化 preload 无法 require 本地相对路径模块，因此所有 IPC 通道名均直接内联，
 * 需与 src/shared/ipc.js 中的 CHROME_TO_MAIN / MAIN_TO_CHROME 保持严格一致。
 */

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 封装主进程事件订阅：剥离 Electron IpcRendererEvent（避免泄露 ipcRenderer 引用），
 * 并返回对应的取消订阅函数供组件卸载时清理。
 */
const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// 按功能域分组暴露壳层 IPC 能力：窗口控制、布局/状态、标签页、地址栏、书签、设置、下载与原生菜单
contextBridge.exposeInMainWorld('safariShell', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    newWindow: () => ipcRenderer.invoke('window:new'),
    newPrivateWindow: () => ipcRenderer.invoke('window:new-private'),
    onStateChange: (cb) => subscribe('window:state', cb)
  },
  chrome: {
    setInsets: (insets) => ipcRenderer.invoke('chrome:set-insets', insets),
    onStatusUrl: (cb) => subscribe('chrome:status-url', cb),
    onUiCommand: (cb) => subscribe('chrome:ui-command', cb),
    onFindResult: (cb) => subscribe('find:result', cb)
  },
  tabs: {
    create: (options) => ipcRenderer.invoke('tabs:create', options),
    close: (id) => ipcRenderer.invoke('tabs:close', id),
    activate: (id) => ipcRenderer.invoke('tabs:activate', id),
    reorder: (fromId, toId) => ipcRenderer.invoke('tabs:reorder', fromId, toId),
    duplicate: (id) => ipcRenderer.invoke('tabs:duplicate', id),
    reopenClosed: () => ipcRenderer.invoke('tabs:reopen-closed'),
    navigate: (id, input) => ipcRenderer.invoke('tabs:navigate', id, input),
    search: (id, query) => ipcRenderer.invoke('tabs:search', id, query),
    back: (id) => ipcRenderer.invoke('tabs:back', id),
    forward: (id) => ipcRenderer.invoke('tabs:forward', id),
    reload: (id, opts) => ipcRenderer.invoke('tabs:reload', id, opts),
    stop: (id) => ipcRenderer.invoke('tabs:stop', id),
    toggleMute: (id) => ipcRenderer.invoke('tabs:toggle-mute', id),
    zoom: (id, action) => ipcRenderer.invoke('tabs:zoom', id, action),
    find: (text, opts) => ipcRenderer.invoke('tabs:find', text, opts),
    stopFind: () => ipcRenderer.invoke('tabs:find-stop'),
    devTools: (id) => ipcRenderer.invoke('tabs:devtools', id),
    contextMenu: (id) => ipcRenderer.invoke('tabs:context-menu', id),
    onSnapshot: (cb) => subscribe('tabs:snapshot', cb),
    onPatch: (cb) => subscribe('tabs:patch', cb)
  },
  omnibox: {
    query: (anchor, text) => ipcRenderer.invoke('omnibox:query', anchor, text),
    move: (index) => ipcRenderer.invoke('omnibox:move', index),
    accept: (index) => ipcRenderer.invoke('omnibox:accept', index),
    cancel: () => ipcRenderer.invoke('omnibox:cancel'),
    onAccepted: (cb) => subscribe('omnibox:accepted', cb),
    onDismissed: (cb) => subscribe('omnibox:dismissed', cb)
  },
  bookmarks: {
    list: () => ipcRenderer.invoke('bookmarks:list'),
    add: (item) => ipcRenderer.invoke('bookmarks:add', item),
    update: (id, patch) => ipcRenderer.invoke('bookmarks:update', id, patch),
    delete: (id) => ipcRenderer.invoke('bookmarks:delete', id),
    folderMenu: (folderId, anchor) => ipcRenderer.invoke('bookmarks:folder-menu', folderId, anchor),
    contextMenu: (bookmarkId) => ipcRenderer.invoke('bookmarks:context-menu', bookmarkId),
    onUpdated: (cb) => subscribe('bookmarks:updated', cb)
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    onUpdated: (cb) => subscribe('settings:updated', cb)
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    onUpdated: (cb) => subscribe('downloads:updated', cb)
  },
  menus: {
    page: (anchor) => ipcRenderer.invoke('menu:page', anchor),
    settings: (anchor) => ipcRenderer.invoke('menu:settings', anchor),
    searchEngines: (anchor) => ipcRenderer.invoke('menu:search-engines', anchor),
    navHistory: (direction, anchor) => ipcRenderer.invoke('menu:nav-history', direction, anchor)
  }
});
