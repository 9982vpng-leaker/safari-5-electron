/**
 * 地址栏 Omnibox 自动补全浮层视图。
 * 使用独立透明的顶层 WebContentsView 承载下拉建议，避免主窗口 Chrome DOM 弹窗
 * 被原生网页内容区 WebContentsView 遮挡，并负责投影外扩与窗口边界裁剪。
 */
'use strict';

const path = require('node:path');
const { WebContentsView } = require('electron');
const { MAIN_TO_OVERLAY } = require('../../shared/ipc');

const OVERLAY_ENTRY = path.join(__dirname, '..', '..', 'renderer', 'omnibox.html');
const OVERLAY_PRELOAD = path.join(__dirname, '..', '..', 'preload', 'omnibox.js');

// 下拉面板几何常量（需与 renderer/omnibox.html 样式保持一致）
const ROW_HEIGHT = 28;
const PAD_Y = 4;
const BORDER = 1;
// 为左右与底部阴影预留的透明外扩边距，防止 box-shadow 被子视图边界裁切
const SHADOW_PAD = 12;

/** 计算不含外扩阴影的建议列表盒模型高度 */
function boxHeight(rowCount) {
  return rowCount * ROW_HEIGHT + PAD_Y * 2 + BORDER * 2;
}

/** 管理单窗口内 Omnibox 浮层的加载、层级置顶、定位显示与销毁 */
class OmniboxView {
  constructor(window) {
    this.window = window;
    this.visible = false;
    this.loaded = false;
    // 缓存页面尚未 load 完成时的待渲染数据，避免首次输入丢帧
    this.pendingPayload = null;

    this.view = new WebContentsView({
      webPreferences: {
        preload: OVERLAY_PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        spellcheck: false
      }
    });

    // 透明背景配合 SHADOW_PAD，使浮层圆角和阴影自然透出下方网页
    this.view.setBackgroundColor('#00000000');
    this.window.contentView.addChildView(this.view);
    this.view.setVisible(false);

    this.view.webContents.once('did-finish-load', () => {
      this.loaded = true;
      if (this.visible && this.pendingPayload) {
        this.send(MAIN_TO_OVERLAY.OMNIBOX_RENDER, this.pendingPayload);
      }
    });

    this.view.webContents.loadFile(OVERLAY_ENTRY);
  }

  get contentsId() {
    if (this.view.webContents.isDestroyed()) return -1;
    return this.view.webContents.id;
  }

  /**
   * 根据地址栏锚点与建议行数计算浮层矩形。
   * 向左右与底部外扩 SHADOW_PAD 容纳阴影，并按窗口内容区尺寸执行边界裁剪
   *（保证不越出窗口外且至少保留 180x40 的可见区域）。
   */
  boundsFor(anchor, rowCount) {
    const [winWidth, winHeight] = this.window.getContentSize();
    const rawX = Math.round((anchor?.x ?? 0) - SHADOW_PAD);
    const rawY = Math.round(anchor?.y ?? 0);
    const rawW = Math.round((anchor?.width ?? 360) + SHADOW_PAD * 2);
    const rawH = boxHeight(rowCount) + SHADOW_PAD;

    const x = Math.max(0, Math.min(rawX, Math.max(0, winWidth - 180)));
    const width = Math.max(180, Math.min(rawW, winWidth - x));
    const height = Math.max(40, Math.min(rawH, Math.max(40, winHeight - rawY)));

    return { x, y: rawY, width, height };
  }

  /** 重新挂载到 contentView 末尾以提升 Z-order，防止切换标签后被活动网页视图遮挡 */
  raise() {
    if (this.window.isDestroyed()) return;
    this.window.contentView.addChildView(this.view);
  }

  /** 置顶并展示建议浮层；若 HTML 仍在首次加载中则仅缓存载荷，加载完毕自动补发 */
  show(anchor, items, selectedIndex) {
    if (this.window.isDestroyed() || this.view.webContents.isDestroyed()) return;
    this.raise();
    this.view.setBounds(this.boundsFor(anchor, items.length));
    this.view.setVisible(true);
    this.visible = true;
    this.pendingPayload = { items, selectedIndex, pad: SHADOW_PAD };
    if (this.loaded) {
      this.send(MAIN_TO_OVERLAY.OMNIBOX_RENDER, this.pendingPayload);
    }
  }

  /** 清空浮层内容并隐藏视图 */
  clear() {
    this.pendingPayload = null;
    if (!this.visible) return;
    this.visible = false;
    if (!this.view.webContents.isDestroyed()) {
      this.send(MAIN_TO_OVERLAY.OMNIBOX_CLEAR, {});
    }
    this.view.setVisible(false);
  }

  send(channel, payload) {
    if (this.view.webContents.isDestroyed()) return;
    this.view.webContents.send(channel, payload);
  }

  /** 窗口销毁时从视图树摘除并关闭底层 WebContents */
  destroy() {
    this.pendingPayload = null;
    this.visible = false;
    if (!this.window.isDestroyed()) {
      try {
        this.window.contentView.removeChildView(this.view);
      } catch {
        // Ignore if already removed
      }
    }
    if (!this.view.webContents.isDestroyed()) {
      this.view.webContents.close();
    }
  }
}

module.exports = { OmniboxView, ROW_HEIGHT, PAD_Y, BORDER, SHADOW_PAD };
