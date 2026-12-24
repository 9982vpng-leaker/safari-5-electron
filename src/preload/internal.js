'use strict';

/**
 * safari:// 内置页面（Top Sites、历史、书签、下载、设置等）预加载脚本。
 * 作为标签页 WebContentsView 的 preload 加载，仅在当前文档协议确认为 safari: 时才向页面暴露
 * window.safariInternal，与主进程 ipc-handlers.js 中的来源校验共同构成纵深防御，
 * 确保第三方网页无法接触浏览器内部数据管理接口。
 *
 * 沙箱环境下内联通道名，需与 src/shared/ipc.js 的 INTERNAL_TO_MAIN / MAIN_TO_INTERNAL 保持一致。
 */

const { contextBridge, ipcRenderer } = require('electron');

// 严格限定仅在 safari:// 协议下挂载特权桥接对象，外部网页加载时保持完全透明
if (window.location && window.location.protocol === 'safari:') {
  /**
   * 订阅主进程数据变更通知，隔离底层 IpcRendererEvent 并返回取消监听函数。
   */
  const subscribe = (channel, callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };

  contextBridge.exposeInMainWorld('safariInternal', {
    getState: () => ipcRenderer.invoke('internal:get-state'),
    navigate: (url, opts) => ipcRenderer.invoke('internal:navigate', url, opts),
    topSites: {
      pin: (site) => ipcRenderer.invoke('internal:topsites-pin', site),
      unpin: (url) => ipcRenderer.invoke('internal:topsites-unpin', url),
      remove: (url) => ipcRenderer.invoke('internal:topsites-remove', url),
      reset: () => ipcRenderer.invoke('internal:topsites-reset')
    },
    bookmarks: {
      add: (item) => ipcRenderer.invoke('internal:bookmarks-add', item),
      addFolder: (item) => ipcRenderer.invoke('internal:bookmarks-add-folder', item),
      update: (id, patch) => ipcRenderer.invoke('internal:bookmarks-update', id, patch),
      delete: (id) => ipcRenderer.invoke('internal:bookmarks-delete', id)
    },
    history: {
      delete: (url) => ipcRenderer.invoke('internal:history-delete', url),
      clear: (range) => ipcRenderer.invoke('internal:history-clear', range)
    },
    settings: {
      update: (patch) => ipcRenderer.invoke('internal:settings-update', patch)
    },
    downloads: {
      action: (id, action) => ipcRenderer.invoke('internal:download-action', id, action),
      clear: () => ipcRenderer.invoke('internal:downloads-clear')
    },
    openPrivateWindow: () => ipcRenderer.invoke('internal:open-private-window'),
    onDataUpdated: (cb) => subscribe('internal:data-updated', cb)
  });
}
