'use strict';

// Preload inlines these literals rather than requiring this file:
// sandboxed preload scripts cannot require() arbitrary local modules.

const CHROME_TO_MAIN = {
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_CLOSE: 'window:close',
  SET_INSETS: 'chrome:set-insets',
  TAB_CREATE: 'tabs:create',
  TAB_CLOSE: 'tabs:close',
  TAB_ACTIVATE: 'tabs:activate',
  TAB_NAVIGATE: 'tabs:navigate',
  TAB_BACK: 'tabs:back',
  TAB_FORWARD: 'tabs:forward',
  TAB_RELOAD: 'tabs:reload',
  TAB_STOP: 'tabs:stop',
  OMNIBOX_QUERY: 'omnibox:query',
  OMNIBOX_MOVE: 'omnibox:move',
  OMNIBOX_ACCEPT: 'omnibox:accept',
  OMNIBOX_CANCEL: 'omnibox:cancel'
};

const MAIN_TO_CHROME = {
  WINDOW_STATE: 'window:state',
  TAB_SNAPSHOT: 'tabs:snapshot',
  TAB_PATCH: 'tabs:patch',
  OMNIBOX_ACCEPTED: 'omnibox:accepted',
  OMNIBOX_DISMISSED: 'omnibox:dismissed'
};

const OVERLAY_TO_MAIN = {
  OMNIBOX_PICK: 'omnibox:pick'
};

const MAIN_TO_OVERLAY = {
  OMNIBOX_RENDER: 'omnibox:render',
  OMNIBOX_CLEAR: 'omnibox:clear'
};

module.exports = { CHROME_TO_MAIN, MAIN_TO_CHROME, OVERLAY_TO_MAIN, MAIN_TO_OVERLAY };
