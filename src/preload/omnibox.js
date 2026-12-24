'use strict';

/**
 * 地址栏下拉建议浮层（Omnibox Overlay）预加载脚本。
 * 仅暴露最小化的候选交互与渲染订阅接口（window.omniboxBridge），遵循最小权限原则。
 *
 * 因处于沙箱环境中无法 require 本地文件，IPC 通道名内联并与 src/shared/ipc.js 的
 * OVERLAY_TO_MAIN / MAIN_TO_OVERLAY 保持一致。
 */

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 订阅主进程推送的浮层事件，剥离底层 event 对象并返回退订回调。
 */
const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('omniboxBridge', {
  pick: (index) => ipcRenderer.invoke('omnibox:pick', index),
  hover: (index) => ipcRenderer.invoke('omnibox:hover', index),
  onRender: (cb) => subscribe('omnibox:render', cb),
  onClear: (cb) => subscribe('omnibox:clear', cb)
});
