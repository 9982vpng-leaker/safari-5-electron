'use strict';

/**
 * 浏览器下载管理模块。
 * 负责监听各 Session 的 will-download 事件、跟踪活跃 Electron DownloadItem 生命周期、
 * 节流同步下载进度到 Store，并响应来自下载页的暂停/恢复/取消/打开文件等操作。
 */

const crypto = require('node:crypto');
const path = require('node:path');
const { app, shell } = require('electron');

/**
 * 统一管理所有常规与无痕 Session 的下载任务。
 */
class DownloadManager {
  constructor(store) {
    this.store = store;
    // 仅保存进行中的 DownloadItem 实例（id -> DownloadItem），完成后立即移除以释放引用
    this.activeItems = new Map();
    // 使用 WeakSet 记录已绑定的 Session，既避免重复监听又不阻止无痕 Session 被垃圾回收
    this.attachedSessions = new WeakSet();
  }

  /**
   * 为目标 Session 绑定下载监听。
   * 无痕模式（isPrivate: true）下仍正常保存文件与维护内存态控制句柄，但不写入持久化下载历史。
   */
  attachSession(targetSession, { isPrivate = false } = {}) {
    if (!targetSession || this.attachedSessions.has(targetSession)) return;
    this.attachedSessions.add(targetSession);

    targetSession.on('will-download', (_event, item) => {
      const id = `dl-${crypto.randomBytes(6).toString('hex')}`;
      const filename = item.getFilename() || 'download';
      const downloadsDir = app.getPath('downloads');
      const defaultPath = path.join(downloadsDir, filename);

      // 未指定保存路径时静默落盘到系统默认下载目录，不弹出原生“另存为”阻塞对话框
      if (!item.getSavePath()) {
        item.setSavePath(defaultPath);
      }

      const record = {
        id,
        filename,
        url: item.getURL(),
        savePath: item.getSavePath() || defaultPath,
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state: 'progressing',
        paused: false,
        startedAt: Date.now(),
        completedAt: null
      };

      this.activeItems.set(id, item);
      if (!isPrivate) {
        this.store.upsertDownload(record);
      }

      let lastUpdate = 0;
      item.on('updated', (_ev, state) => {
        const now = Date.now();
        // 进行中的进度更新按 200ms 节流以降低 IPC 广播与存储写入频率；中断等状态变化立即上报
        if (now - lastUpdate < 200 && state === 'progressing') return;
        lastUpdate = now;
        if (!isPrivate) {
          this.store.upsertDownload({
            id,
            savePath: item.getSavePath() || record.savePath,
            totalBytes: item.getTotalBytes(),
            receivedBytes: item.getReceivedBytes(),
            state: state === 'interrupted' ? 'interrupted' : 'progressing',
            paused: item.isPaused()
          });
        }
      });

      item.once('done', (_ev, state) => {
        this.activeItems.delete(id);
        if (!isPrivate) {
          this.store.upsertDownload({
            id,
            savePath: item.getSavePath() || record.savePath,
            totalBytes: item.getTotalBytes(),
            receivedBytes: item.getReceivedBytes(),
            state,
            paused: false,
            completedAt: Date.now()
          });
        }
      });
    });
  }

  /**
   * 执行下载项操作：cancel/pause/resume 作用于内存中的活跃任务，open/show 调用系统壳打开或定位文件。
   */
  performAction(id, action) {
    const active = this.activeItems.get(id);
    const record = this.store.getDownloads().find((d) => d.id === id);

    switch (action) {
      case 'cancel':
        if (active) active.cancel();
        return true;
      case 'pause':
        if (active && !active.isPaused()) active.pause();
        return true;
      case 'resume':
        if (active && active.canResume()) active.resume();
        return true;
      case 'open':
        if (record && record.savePath) {
          shell.openPath(record.savePath).catch(() => {});
          return true;
        }
        return false;
      case 'show':
        if (record && record.savePath) {
          shell.showItemInFolder(record.savePath);
          return true;
        }
        return false;
      default:
        return false;
    }
  }
}

module.exports = { DownloadManager };
