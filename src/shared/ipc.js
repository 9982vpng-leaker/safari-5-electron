'use strict';

/**
 * 进程间通信（IPC）通道名称字典。
 * 按通信方向与渲染面划分为三组双向契约：浏览器壳层（Chrome）、地址栏浮层（Overlay）与内置页面（Internal）。
 *
 * 注意：启用 sandbox: true 的 preload 脚本无法直接 require 本地相对路径模块，
 * 因此各 preload 文件必须内联与此处完全一致的字符串字面量；主进程各模块统一引用本文件常量。
 */

// 浏览器壳层渲染进程 -> 主进程（invoke/handle 请求通道）
const CHROME_TO_MAIN = Object.freeze({
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_CLOSE: 'window:close',
  WINDOW_NEW: 'window:new',
  WINDOW_NEW_PRIVATE: 'window:new-private',
  SET_INSETS: 'chrome:set-insets',

  TAB_CREATE: 'tabs:create',
  TAB_CLOSE: 'tabs:close',
  TAB_ACTIVATE: 'tabs:activate',
  TAB_REORDER: 'tabs:reorder',
  TAB_DUPLICATE: 'tabs:duplicate',
  TAB_REOPEN_CLOSED: 'tabs:reopen-closed',
  TAB_NAVIGATE: 'tabs:navigate',
  TAB_SEARCH: 'tabs:search',
  TAB_BACK: 'tabs:back',
  TAB_FORWARD: 'tabs:forward',
  TAB_RELOAD: 'tabs:reload',
  TAB_STOP: 'tabs:stop',
  TAB_TOGGLE_MUTE: 'tabs:toggle-mute',
  TAB_ZOOM: 'tabs:zoom',
  TAB_FIND: 'tabs:find',
  TAB_FIND_STOP: 'tabs:find-stop',
  TAB_DEVTOOLS: 'tabs:devtools',
  TAB_CONTEXT_MENU: 'tabs:context-menu',

  OMNIBOX_QUERY: 'omnibox:query',
  OMNIBOX_MOVE: 'omnibox:move',
  OMNIBOX_ACCEPT: 'omnibox:accept',
  OMNIBOX_CANCEL: 'omnibox:cancel',

  BOOKMARKS_LIST: 'bookmarks:list',
  BOOKMARKS_ADD: 'bookmarks:add',
  BOOKMARKS_UPDATE: 'bookmarks:update',
  BOOKMARKS_DELETE: 'bookmarks:delete',
  BOOKMARKS_FOLDER_MENU: 'bookmarks:folder-menu',
  BOOKMARKS_CONTEXT_MENU: 'bookmarks:context-menu',

  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  DOWNLOADS_LIST: 'downloads:list',

  MENU_PAGE: 'menu:page',
  MENU_SETTINGS: 'menu:settings',
  MENU_SEARCH_ENGINES: 'menu:search-engines',
  MENU_NAV_HISTORY: 'menu:nav-history'
});

// 主进程 -> 浏览器壳层渲染进程（单向事件推送通道）
const MAIN_TO_CHROME = Object.freeze({
  WINDOW_STATE: 'window:state',
  TAB_SNAPSHOT: 'tabs:snapshot',
  TAB_PATCH: 'tabs:patch',
  STATUS_URL: 'chrome:status-url',
  BOOKMARKS_UPDATED: 'bookmarks:updated',
  SETTINGS_UPDATED: 'settings:updated',
  DOWNLOADS_UPDATED: 'downloads:updated',
  FIND_RESULT: 'find:result',
  UI_COMMAND: 'chrome:ui-command',
  OMNIBOX_ACCEPTED: 'omnibox:accepted',
  OMNIBOX_DISMISSED: 'omnibox:dismissed'
});

// 地址栏候选浮层（Omnibox Overlay） -> 主进程
const OVERLAY_TO_MAIN = Object.freeze({
  OMNIBOX_PICK: 'omnibox:pick',
  OMNIBOX_HOVER: 'omnibox:hover'
});

// 主进程 -> 地址栏候选浮层（控制建议列表渲染与隐藏）
const MAIN_TO_OVERLAY = Object.freeze({
  OMNIBOX_RENDER: 'omnibox:render',
  OMNIBOX_CLEAR: 'omnibox:clear'
});

// safari:// 内置页面 -> 主进程（受协议与标签页来源双重校验保护）
const INTERNAL_TO_MAIN = Object.freeze({
  GET_STATE: 'internal:get-state',
  NAVIGATE: 'internal:navigate',
  TOPSITES_PIN: 'internal:topsites-pin',
  TOPSITES_UNPIN: 'internal:topsites-unpin',
  TOPSITES_REMOVE: 'internal:topsites-remove',
  TOPSITES_RESET: 'internal:topsites-reset',
  BOOKMARKS_ADD: 'internal:bookmarks-add',
  BOOKMARKS_ADD_FOLDER: 'internal:bookmarks-add-folder',
  BOOKMARKS_UPDATE: 'internal:bookmarks-update',
  BOOKMARKS_DELETE: 'internal:bookmarks-delete',
  HISTORY_DELETE: 'internal:history-delete',
  HISTORY_CLEAR: 'internal:history-clear',
  SETTINGS_UPDATE: 'internal:settings-update',
  DOWNLOAD_ACTION: 'internal:download-action',
  DOWNLOADS_CLEAR: 'internal:downloads-clear',
  OPEN_PRIVATE_WINDOW: 'internal:open-private-window'
});

// 主进程 -> safari:// 内置页面（数据变更广播，驱动页面刷新状态）
const MAIN_TO_INTERNAL = Object.freeze({
  DATA_UPDATED: 'internal:data-updated'
});

module.exports = {
  CHROME_TO_MAIN,
  MAIN_TO_CHROME,
  OVERLAY_TO_MAIN,
  MAIN_TO_OVERLAY,
  INTERNAL_TO_MAIN,
  MAIN_TO_INTERNAL
};
