'use strict';

const path = require('node:path');
const { WebContentsView } = require('electron');
const { MAIN_TO_OVERLAY } = require('../../shared/ipc');

const OVERLAY_ENTRY = path.join(__dirname, '..', '..', 'renderer', 'omnibox.html');
const OVERLAY_PRELOAD = path.join(__dirname, '..', '..', 'preload', 'omnibox.js');

const ROW_HEIGHT = 28;
const PAD_Y = 4;
const BORDER = 1;
const SHADOW_PAD = 12;

function boxHeight(rowCount) {
  return rowCount * ROW_HEIGHT + PAD_Y * 2 + BORDER * 2;
}

class OmniboxView {
  constructor(window) {
    this.window = window;
    this.visible = false;
    this.view = new WebContentsView({
      webPreferences: {
        preload: OVERLAY_PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        transparent: true
      }
    });
    this.view.setBackgroundColor('#00000000');
    this.window.contentView.addChildView(this.view);
    this.view.setVisible(false);
    this.view.webContents.loadFile(OVERLAY_ENTRY);
  }

  get contentsId() {
    return this.view.webContents.id;
  }

  boundsFor(anchor, rowCount) {
    return {
      x: Math.round(anchor.x - SHADOW_PAD),
      y: Math.round(anchor.y),
      width: Math.round(anchor.width + SHADOW_PAD * 2),
      height: boxHeight(rowCount) + SHADOW_PAD
    };
  }

  raise() {
    if (this.window.isDestroyed()) return;
    this.window.contentView.addChildView(this.view);
  }

  show(anchor, items, selectedIndex) {
    if (this.window.isDestroyed() || this.view.webContents.isDestroyed()) return;
    this.raise();
    this.view.setBounds(this.boundsFor(anchor, items.length));
    this.view.setVisible(true);
    this.visible = true;
    this.send(MAIN_TO_OVERLAY.OMNIBOX_RENDER, { items, selectedIndex, pad: SHADOW_PAD });
  }

  clear() {
    if (!this.visible) return;
    this.visible = false;
    if (!this.view.webContents.isDestroyed()) this.send(MAIN_TO_OVERLAY.OMNIBOX_CLEAR, {});
    this.view.setVisible(false);
  }

  send(channel, payload) {
    if (this.view.webContents.isDestroyed()) return;
    this.view.webContents.send(channel, payload);
  }

  destroy() {
    if (this.window.isDestroyed()) return;
    this.window.contentView.removeChildView(this.view);
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }
}

module.exports = { OmniboxView, ROW_HEIGHT, PAD_Y, BORDER, SHADOW_PAD };
