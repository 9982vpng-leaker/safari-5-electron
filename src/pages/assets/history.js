/**
 * Safari 5 内置浏览历史页脚本（safari://history）
 * 职责：将浏览历史按本地日期划分为 Today / Yesterday / Earlier 三组展示，
 * 支持按标题与 URL 实时关键词过滤、单条记录删除以及按时间范围批量清除。
 */
'use strict';

(function initHistoryPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 页面 DOM 引用
  const containerEl = document.getElementById('history-container');
  const searchInput = document.getElementById('history-search');
  const searchClearBtn = document.getElementById('history-search-clear');
  const clearRangeSelect = document.getElementById('clear-range');
  const clearBtn = document.getElementById('clear-history-btn');

  // 内存状态：最新全量状态与当前搜索关键字
  let currentState = null;
  let searchQuery = '';

  // 计算指定日期本地时区 00:00:00 的毫秒时间戳，用作日界线
  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }

  /**
   * 按访问时间（lastVisit）将历史条目分组为 Today、Yesterday 与 Earlier，
   * 并剔除不包含任何条目的空分组。
   */
  function groupEntries(entries) {
    const todayStart = startOfDay(new Date());
    const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;

    const groups = [
      { key: 'today', label: 'Today', items: [] },
      { key: 'yesterday', label: 'Yesterday', items: [] },
      { key: 'earlier', label: 'Earlier', items: [] }
    ];

    for (const item of entries) {
      const ts = Number(item.lastVisit) || 0;
      if (ts >= todayStart) {
        groups[0].items.push(item);
      } else if (ts >= yesterdayStart) {
        groups[1].items.push(item);
      } else {
        groups[2].items.push(item);
      }
    }
    return groups.filter((group) => group.items.length > 0);
  }

  // 根据当前历史数据与搜索词渲染空态或按日期分组的历史卡片列表
  function render() {
    if (!currentState) return;
    SafariPage.renderPrivateBanner('private-banner', currentState.isPrivate);

    const allHistory = Array.isArray(currentState.history) ? currentState.history : [];
    const needle = searchQuery.trim().toLowerCase();
    const filtered = needle
      ? allHistory.filter((item) => {
          const title = String(item.title || '').toLowerCase();
          const url = String(item.url || '').toLowerCase();
          return title.includes(needle) || url.includes(needle);
        })
      : allHistory;

    clearBtn.disabled = allHistory.length === 0;
    containerEl.textContent = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const h3 = document.createElement('h3');
      h3.textContent = needle ? 'No Matching History Items' : 'Your Browsing History Is Empty';
      const p = document.createElement('p');
      p.textContent = needle
        ? `No visited pages matched "${searchQuery.trim()}".`
        : 'Websites you visit will appear here, grouped by Today, Yesterday, and Earlier.';
      empty.appendChild(h3);
      empty.appendChild(p);
      containerEl.appendChild(empty);
      return;
    }

    const groups = groupEntries(filtered);
    const frag = document.createDocumentFragment();

    for (const group of groups) {
      const section = document.createElement('section');
      section.className = 'history-group';

      const header = document.createElement('div');
      header.className = 'history-group-header';

      const label = document.createElement('span');
      label.textContent = group.label;
      const count = document.createElement('span');
      count.className = 'history-group-count';
      count.textContent = `${group.items.length} ${group.items.length === 1 ? 'item' : 'items'}`;

      header.appendChild(label);
      header.appendChild(count);
      section.appendChild(header);

      for (const entry of group.items) {
        const row = document.createElement('div');
        row.className = 'history-row';

        const link = document.createElement('a');
        link.className = 'history-link';
        link.href = entry.url;
        link.title = entry.url;
        SafariPage.bindNavigableLink(link, entry.url);

        link.appendChild(SafariPage.createFaviconElement(entry.favicon, entry.title, entry.url));

        const meta = document.createElement('div');
        meta.className = 'history-meta';

        const title = document.createElement('div');
        title.className = 'history-title';
        title.textContent = entry.title || SafariPage.getHostname(entry.url) || entry.url;

        const urlEl = document.createElement('div');
        urlEl.className = 'history-url';
        urlEl.textContent = entry.url;

        meta.appendChild(title);
        meta.appendChild(urlEl);
        link.appendChild(meta);
        row.appendChild(link);

        if (Number(entry.visitCount) > 1) {
          const visits = document.createElement('span');
          visits.className = 'history-visits';
          visits.textContent = `${entry.visitCount} visits`;
          row.appendChild(visits);
        }

        const time = document.createElement('span');
        time.className = 'history-time';
        time.textContent = group.key === 'earlier'
          ? SafariPage.formatDateTime(entry.lastVisit)
          : SafariPage.formatTime(entry.lastVisit);
        row.appendChild(time);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'aqua-btn aqua-btn-sm';
        delBtn.title = 'Remove from History';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          const api = SafariPage.getApi();
          if (!api || !api.history || typeof api.history.delete !== 'function') return;
          await api.history.delete(entry.url);
          await refresh();
        });
        row.appendChild(delBtn);

        section.appendChild(row);
      }

      frag.appendChild(section);
    }

    containerEl.appendChild(frag);
  }

  // 重新从主进程拉取历史数据并刷新界面
  async function refresh() {
    currentState = await SafariPage.loadState();
    render();
  }

  // --- 交互事件绑定 ---

  // 实时关键词搜索（标题/URL 忽略大小写匹配）并同步清除按钮显隐
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    searchClearBtn.classList.toggle('visible', searchQuery.length > 0);
    render();
  });

  searchClearBtn.addEventListener('click', () => {
    searchQuery = '';
    searchInput.value = '';
    searchClearBtn.classList.remove('visible');
    searchInput.focus();
    render();
  });

  // 按下拉框所选时间范围（hour / day / week / all）批量清除浏览历史
  clearBtn.addEventListener('click', async () => {
    const api = SafariPage.getApi();
    if (!api || !api.history || typeof api.history.clear !== 'function') return;
    const range = clearRangeSelect.value || 'all';
    await api.history.clear(range);
    await refresh();
  });

  // 订阅数据变更广播并执行首次加载
  SafariPage.subscribeUpdates(() => {
    refresh();
  });

  refresh();
})();
