/**
 * Safari 5 内置下载管理页脚本（safari://downloads）
 * 职责：展示各下载任务的文件扩展名徽章、实时进度条（确定态/不确定态）、状态标签、
 * 已下载/总大小与来源地址，并根据任务状态提供暂停、继续、取消、打开文件与目录定位操作。
 */
'use strict';

(function initDownloadsPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 页面 DOM 引用
  const containerEl = document.getElementById('downloads-container');
  const summaryEl = document.getElementById('downloads-summary');
  const clearBtn = document.getElementById('clear-downloads-btn');

  let currentState = null;

  // 从文件名提取最多 4 位大写扩展名作为图标徽章，无扩展名时回退为 FILE
  function getExtensionBadge(filename) {
    const name = String(filename || '');
    const idx = name.lastIndexOf('.');
    if (idx > 0 && idx < name.length - 1) {
      return name.slice(idx + 1, idx + 5).toUpperCase();
    }
    return 'FILE';
  }

  // 将主进程下载状态（及 paused 标记）映射为样式类名与展示文案
  function getStatusInfo(item) {
    if (item.state === 'progressing' && item.paused) {
      return { cls: 'paused', label: 'Paused' };
    }
    switch (item.state) {
      case 'progressing':
        return { cls: 'progressing', label: 'Downloading' };
      case 'completed':
        return { cls: 'completed', label: 'Completed' };
      case 'interrupted':
        return { cls: 'interrupted', label: 'Interrupted' };
      case 'cancelled':
        return { cls: 'cancelled', label: 'Cancelled' };
      default:
        return { cls: 'completed', label: String(item.state || 'Unknown') };
    }
  }

  /**
   * 格式化下载体积与进度文本：
   * 进行中/中断且已知总大小时显示“已下载 / 总大小 (百分比%)”，总大小未知时仅展示已下载量。
   */
  function formatSizeLine(item) {
    const received = Number(item.receivedBytes) || 0;
    const total = Number(item.totalBytes) || 0;
    if (item.state === 'progressing' || item.state === 'interrupted') {
      if (total > 0) {
        const pct = Math.min(100, Math.round((received / total) * 100));
        return `${SafariPage.formatBytes(received)} of ${SafariPage.formatBytes(total)} (${pct}%)`;
      }
      return `${SafariPage.formatBytes(received)} downloaded`;
    }
    if (total > 0) return SafariPage.formatBytes(total);
    if (received > 0) return SafariPage.formatBytes(received);
    return 'Unknown size';
  }

  // 调用主进程下载控制接口（pause / resume / cancel / open / show）并刷新列表
  async function triggerAction(id, action) {
    const api = SafariPage.getApi();
    if (!api || !api.downloads || typeof api.downloads.action !== 'function') return;
    await api.downloads.action(id, action);
    await refresh();
  }

  // 创建绑定指定下载操作的 Aqua 风格小按钮
  function createActionButton(label, action, id, extraClass = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `aqua-btn aqua-btn-sm${extraClass ? ` ${extraClass}` : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      triggerAction(id, action);
    });
    return btn;
  }

  // 渲染下载摘要统计、空态提示或下载任务卡片列表
  function render() {
    if (!currentState) return;
    SafariPage.renderPrivateBanner('private-banner', currentState.isPrivate);

    const downloads = Array.isArray(currentState.downloads) ? currentState.downloads : [];
    const activeCount = downloads.filter((d) => d.state === 'progressing').length;
    const finishedCount = downloads.length - activeCount;

    clearBtn.disabled = finishedCount === 0;
    summaryEl.textContent = downloads.length === 0
      ? ''
      : `${downloads.length} ${downloads.length === 1 ? 'file' : 'files'}${activeCount > 0 ? ` · ${activeCount} active` : ''}`;

    containerEl.textContent = '';

    if (downloads.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const h3 = document.createElement('h3');
      h3.textContent = 'No Downloads Yet';
      const p = document.createElement('p');
      p.textContent = 'Files you download from the web will appear here with progress and quick actions.';
      empty.appendChild(h3);
      empty.appendChild(p);
      containerEl.appendChild(empty);
      return;
    }

    const card = document.createElement('div');
    card.className = 'downloads-card';

    for (const item of downloads) {
      const row = document.createElement('div');
      row.className = 'download-row';

      const icon = document.createElement('div');
      icon.className = 'download-icon';
      icon.textContent = getExtensionBadge(item.filename);
      row.appendChild(icon);

      const info = document.createElement('div');
      info.className = 'download-info';

      const header = document.createElement('div');
      header.className = 'download-header';

      const filename = document.createElement('div');
      filename.className = 'download-filename';
      filename.textContent = item.filename || 'download';
      filename.title = item.savePath || item.filename || '';

      const status = getStatusInfo(item);
      const badge = document.createElement('span');
      badge.className = `status-badge ${status.cls}`;
      badge.textContent = status.label;

      header.appendChild(filename);
      header.appendChild(badge);
      info.appendChild(header);

      // 进行中或中断任务展示进度条：已知总字节数按百分比填充，未知则启用平滑循环不确定动画
      if (item.state === 'progressing' || item.state === 'interrupted') {
        const track = document.createElement('div');
        track.className = 'download-progress-track';
        const fill = document.createElement('div');
        const total = Number(item.totalBytes) || 0;
        const received = Number(item.receivedBytes) || 0;
        if (total > 0) {
          const pct = Math.max(0, Math.min(100, (received / total) * 100));
          fill.className = 'download-progress-fill';
          fill.style.width = `${pct.toFixed(1)}%`;
        } else {
          fill.className = 'download-progress-fill indeterminate';
        }
        track.appendChild(fill);
        info.appendChild(track);
      }

      const sub = document.createElement('div');
      sub.className = 'download-sub';

      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatSizeLine(item);
      sub.appendChild(sizeSpan);

      const ts = item.completedAt || item.startedAt;
      if (ts) {
        const timeSpan = document.createElement('span');
        timeSpan.textContent = SafariPage.formatDateTime(ts);
        sub.appendChild(timeSpan);
      }

      if (item.url) {
        const urlSpan = document.createElement('span');
        urlSpan.className = 'download-url';
        urlSpan.textContent = item.url;
        urlSpan.title = item.url;
        sub.appendChild(urlSpan);
      }

      info.appendChild(sub);
      row.appendChild(info);

      // 按任务生命周期状态渲染对应的操作按钮组
      const actions = document.createElement('div');
      actions.className = 'download-actions';

      if (item.state === 'progressing') {
        if (item.paused) {
          actions.appendChild(createActionButton('Resume', 'resume', item.id, 'aqua-btn-primary'));
        } else {
          actions.appendChild(createActionButton('Pause', 'pause', item.id));
        }
        actions.appendChild(createActionButton('Cancel', 'cancel', item.id, 'aqua-btn-danger'));
      } else if (item.state === 'interrupted') {
        actions.appendChild(createActionButton('Resume', 'resume', item.id, 'aqua-btn-primary'));
        actions.appendChild(createActionButton('Cancel', 'cancel', item.id));
      } else if (item.state === 'completed') {
        actions.appendChild(createActionButton('Open', 'open', item.id, 'aqua-btn-primary'));
        actions.appendChild(createActionButton('Show in Folder', 'show', item.id));
      }

      row.appendChild(actions);
      card.appendChild(row);
    }

    containerEl.appendChild(card);
  }

  // 从主进程同步最新下载队列状态并重绘
  async function refresh() {
    currentState = await SafariPage.loadState();
    render();
  }

  // 清理所有已完成/已取消/已中断记录（保留正在进行的下载任务）
  clearBtn.addEventListener('click', async () => {
    const api = SafariPage.getApi();
    if (!api || !api.downloads || typeof api.downloads.clear !== 'function') return;
    await api.downloads.clear();
    await refresh();
  });

  // 订阅主进程下载进度与状态广播，并执行首屏加载
  SafariPage.subscribeUpdates(() => {
    refresh();
  });

  refresh();
})();
