/**
 * Safari 5 内置书签管理页脚本（safari://bookmarks）
 * 职责：实现经典双栏书签管理器，包括左侧集合/文件夹视图切换、实时跨层级搜索、
 * 折叠式新增书签/文件夹抽屉、表格行内编辑（Inline Edit）与删除同步。
 */
'use strict';

(function initBookmarksPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 页面 DOM 引用：侧栏容器、表格挂载点、搜索栏及新增抽屉表单
  const collectionsEl = document.getElementById('sidebar-collections');
  const foldersSidebarEl = document.getElementById('sidebar-folders');
  const listWrapEl = document.getElementById('bookmarks-list-wrap');
  const searchInput = document.getElementById('bm-search');
  const searchClearBtn = document.getElementById('bm-search-clear');
  const toggleAddBmBtn = document.getElementById('toggle-add-bookmark');
  const toggleAddFolderBtn = document.getElementById('toggle-add-folder');
  const addBmDrawer = document.getElementById('add-bookmark-drawer');
  const addFolderDrawer = document.getElementById('add-folder-drawer');
  const cancelAddBmBtn = document.getElementById('cancel-add-bookmark');
  const cancelAddFolderBtn = document.getElementById('cancel-add-folder');
  const folderSelectEl = document.getElementById('add-bm-folder');

  // 页面交互状态：当前激活视图（'all' | 'bar' | folderId）、搜索词与正在行内编辑的节点 ID
  let currentState = null;
  let activeView = 'all';
  let searchQuery = '';
  let editingId = null;

  // 安全提取顶层书签节点数组（包含顶层书签与文件夹）
  function getNodes() {
    return currentState && Array.isArray(currentState.bookmarks) ? currentState.bookmarks : [];
  }

  // 筛选顶层文件夹节点列表，供侧栏导航与“目标文件夹”下拉框复用
  function getFolders(nodes) {
    return nodes.filter((node) => node && node.type === 'folder');
  }

  // 将顶层书签及文件夹内的二级书签扁平化，用于统计“All Bookmarks”总数
  function flattenBookmarks(nodes) {
    const flat = [];
    for (const node of nodes) {
      if (!node) continue;
      if (node.type === 'folder') {
        const children = Array.isArray(node.children) ? node.children : [];
        for (const child of children) {
          if (child && child.type === 'bookmark') {
            flat.push({ ...child, parentFolderId: node.id, parentFolderTitle: node.title });
          }
        }
      } else if (node.type === 'bookmark') {
        flat.push({ ...node, parentFolderId: null, parentFolderTitle: '' });
      }
    }
    return flat;
  }

  // 统计勾选了“显示在书签栏（bar: true）”的顶层条目数量
  function countBarItems(nodes) {
    return nodes.filter((node) => node && node.bar).length;
  }

  // 同步“新增书签”抽屉中的目标文件夹下拉选项，并优先默认选中当前浏览的文件夹
  function syncFolderSelect(folders) {
    const prevValue = folderSelectEl.value;
    folderSelectEl.textContent = '';

    const rootOpt = document.createElement('option');
    rootOpt.value = '';
    rootOpt.textContent = 'Bookmarks Bar / Root';
    folderSelectEl.appendChild(rootOpt);

    for (const folder of folders) {
      const opt = document.createElement('option');
      opt.value = folder.id;
      opt.textContent = folder.title || 'Untitled Folder';
      folderSelectEl.appendChild(opt);
    }

    if (activeView !== 'all' && activeView !== 'bar' && folders.some((f) => f.id === activeView)) {
      folderSelectEl.value = activeView;
    } else if (prevValue && folders.some((f) => f.id === prevValue)) {
      folderSelectEl.value = prevValue;
    } else {
      folderSelectEl.value = '';
    }
  }

  // 构建左侧边栏集合/文件夹切换按钮，点击时重置编辑态与搜索词并切换 activeView
  function createSidebarButton(label, count, viewKey, iconText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sidebar-item${activeView === viewKey && !searchQuery.trim() ? ' active' : ''}`;

    const labelSpan = document.createElement('span');
    labelSpan.className = 'sidebar-item-label';

    const iconSpan = document.createElement('span');
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = iconText;

    const textSpan = document.createElement('span');
    textSpan.textContent = label;

    labelSpan.appendChild(iconSpan);
    labelSpan.appendChild(textSpan);

    const countSpan = document.createElement('span');
    countSpan.className = 'sidebar-count';
    countSpan.textContent = String(count);

    btn.appendChild(labelSpan);
    btn.appendChild(countSpan);

    btn.addEventListener('click', () => {
      activeView = viewKey;
      editingId = null;
      if (searchQuery) {
        searchQuery = '';
        searchInput.value = '';
        searchClearBtn.classList.remove('visible');
      }
      render();
    });

    return btn;
  }

  /**
   * 计算右侧表格当前应展示的行数据：
   * - 存在搜索词时：跨文件夹扁平匹配标题与 URL，并为子书签附加所属文件夹名
   * - 否则按侧栏视图（all / bar / 具体 folderId）过滤；若当前文件夹已被删除则自动回退至 all
   */
  function getVisibleRows(nodes) {
    const needle = searchQuery.trim().toLowerCase();
    if (needle) {
      const matches = [];
      for (const node of nodes) {
        if (!node) continue;
        if (node.type === 'folder') {
          if (String(node.title || '').toLowerCase().includes(needle)) {
            matches.push({ node, parentFolderTitle: '' });
          }
          const children = Array.isArray(node.children) ? node.children : [];
          for (const child of children) {
            if (!child) continue;
            const t = String(child.title || '').toLowerCase();
            const u = String(child.url || '').toLowerCase();
            if (t.includes(needle) || u.includes(needle)) {
              matches.push({ node: child, parentFolderTitle: node.title || '' });
            }
          }
        } else if (node.type === 'bookmark') {
          const t = String(node.title || '').toLowerCase();
          const u = String(node.url || '').toLowerCase();
          if (t.includes(needle) || u.includes(needle)) {
            matches.push({ node, parentFolderTitle: '' });
          }
        }
      }
      return matches;
    }

    if (activeView === 'all') {
      return nodes.map((node) => ({ node, parentFolderTitle: '' }));
    }

    if (activeView === 'bar') {
      return nodes.filter((node) => node && node.bar).map((node) => ({ node, parentFolderTitle: '' }));
    }

    const folder = nodes.find((node) => node && node.type === 'folder' && node.id === activeView);
    if (!folder) {
      activeView = 'all';
      return nodes.map((node) => ({ node, parentFolderTitle: '' }));
    }
    const children = Array.isArray(folder.children) ? folder.children : [];
    return children.map((child) => ({ node: child, parentFolderTitle: folder.title || '' }));
  }

  /**
   * 构建表格行内编辑表单（跨 3 列合并单元格）：
   * 文件夹仅编辑名称与书签栏开关，书签额外支持 URL 修改与协议归一化，提交后调用主进程更新。
   */
  function buildEditRow(node) {
    const tr = document.createElement('tr');
    tr.className = 'bm-edit-row';

    const td = document.createElement('td');
    td.colSpan = 3;

    const form = document.createElement('form');
    form.className = 'bm-edit-form';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'safari-input';
    titleInput.value = node.title || '';
    titleInput.placeholder = node.type === 'folder' ? 'Folder Name' : 'Bookmark Title';
    titleInput.style.flex = '1';
    titleInput.style.minWidth = '150px';
    titleInput.required = true;
    form.appendChild(titleInput);

    let urlInput = null;
    if (node.type === 'bookmark') {
      urlInput = document.createElement('input');
      urlInput.type = 'text';
      urlInput.className = 'safari-input';
      urlInput.value = node.url || '';
      urlInput.placeholder = 'https://example.com';
      urlInput.style.flex = '1.6';
      urlInput.style.minWidth = '200px';
      urlInput.required = true;
      form.appendChild(urlInput);
    }

    const barLabel = document.createElement('label');
    barLabel.style.display = 'inline-flex';
    barLabel.style.alignItems = 'center';
    barLabel.style.gap = '4px';
    const barCheckbox = document.createElement('input');
    barCheckbox.type = 'checkbox';
    barCheckbox.checked = Boolean(node.bar);
    barLabel.appendChild(barCheckbox);
    barLabel.appendChild(document.createTextNode('Bookmarks Bar'));
    form.appendChild(barLabel);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'aqua-btn aqua-btn-primary aqua-btn-sm';
    saveBtn.textContent = 'Save';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'aqua-btn aqua-btn-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      editingId = null;
      render();
    });

    form.appendChild(saveBtn);
    form.appendChild(cancelBtn);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const api = SafariPage.getApi();
      if (!api || !api.bookmarks || typeof api.bookmarks.update !== 'function') return;
      const patch = {
        title: titleInput.value.trim(),
        bar: barCheckbox.checked
      };
      if (urlInput) {
        const normalized = SafariPage.normalizeInputUrl(urlInput.value);
        if (!normalized) return;
        patch.url = normalized;
      }
      await api.bookmarks.update(node.id, patch);
      editingId = null;
      await refresh();
    });

    td.appendChild(form);
    tr.appendChild(td);
    return tr;
  }

  /**
   * 构建单条书签或文件夹表格行：
   * 若命中 editingId 则切换为行内编辑表单；文件夹点击名称直接进入该文件夹视图，
   * 书签点击名称或 Open 按钮按统一导航规则打开，同时提供 Edit / Delete 行内操作。
   */
  function buildItemRow(entry) {
    const { node, parentFolderTitle } = entry;
    if (editingId && node.id === editingId) {
      return buildEditRow(node);
    }

    const tr = document.createElement('tr');

    const nameTd = document.createElement('td');
    const nameCell = document.createElement('div');
    nameCell.className = 'bm-name-cell';

    if (node.type === 'folder') {
      const icon = document.createElement('span');
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '📁';
      nameCell.appendChild(icon);

      const titleSpan = document.createElement('span');
      titleSpan.textContent = node.title || 'Untitled Folder';
      nameCell.appendChild(titleSpan);

      const countTag = document.createElement('span');
      countTag.className = 'bm-tag';
      const len = Array.isArray(node.children) ? node.children.length : 0;
      countTag.textContent = `${len} ${len === 1 ? 'item' : 'items'}`;
      nameCell.appendChild(countTag);

      nameCell.addEventListener('click', () => {
        activeView = node.id;
        editingId = null;
        searchQuery = '';
        searchInput.value = '';
        searchClearBtn.classList.remove('visible');
        render();
      });
    } else {
      nameCell.appendChild(SafariPage.createFaviconElement('', node.title, node.url));

      const titleSpan = document.createElement('span');
      titleSpan.textContent = node.title || SafariPage.getHostname(node.url) || node.url;
      nameCell.appendChild(titleSpan);

      if (parentFolderTitle && searchQuery.trim()) {
        const folderTag = document.createElement('span');
        folderTag.className = 'bm-tag';
        folderTag.textContent = parentFolderTitle;
        nameCell.appendChild(folderTag);
      }

      if (node.bar && !parentFolderTitle) {
        const barTag = document.createElement('span');
        barTag.className = 'bm-tag';
        barTag.textContent = 'Bar';
        nameCell.appendChild(barTag);
      }

      SafariPage.bindNavigableLink(nameCell, node.url);
    }

    nameTd.appendChild(nameCell);
    tr.appendChild(nameTd);

    const urlTd = document.createElement('td');
    urlTd.className = 'bm-url-cell';
    if (node.type === 'folder') {
      urlTd.textContent = node.bar ? 'Folder · Shown on Bookmarks Bar' : 'Folder';
    } else {
      urlTd.textContent = node.url || '';
      urlTd.title = node.url || '';
    }
    tr.appendChild(urlTd);

    const actionsTd = document.createElement('td');
    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'bm-actions';

    if (node.type === 'bookmark') {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'aqua-btn aqua-btn-sm';
      openBtn.textContent = 'Open';
      SafariPage.bindNavigableLink(openBtn, node.url);
      actionsDiv.appendChild(openBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'aqua-btn aqua-btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      editingId = node.id;
      render();
    });
    actionsDiv.appendChild(editBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'aqua-btn aqua-btn-sm';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      const api = SafariPage.getApi();
      if (!api || !api.bookmarks || typeof api.bookmarks.delete !== 'function') return;
      await api.bookmarks.delete(node.id);
      if (activeView === node.id) {
        activeView = 'all';
      }
      if (editingId === node.id) {
        editingId = null;
      }
      await refresh();
    });
    actionsDiv.appendChild(delBtn);

    actionsTd.appendChild(actionsDiv);
    tr.appendChild(actionsTd);

    return tr;
  }

  // 全量重绘左侧边栏集合/文件夹计数与右侧书签表格（或空状态提示）
  function render() {
    if (!currentState) return;
    SafariPage.renderPrivateBanner('private-banner', currentState.isPrivate);

    const nodes = getNodes();
    const folders = getFolders(nodes);
    const allFlat = flattenBookmarks(nodes);

    syncFolderSelect(folders);

    collectionsEl.textContent = '';
    collectionsEl.appendChild(createSidebarButton('All Bookmarks', allFlat.length, 'all', '★'));
    collectionsEl.appendChild(createSidebarButton('Bookmarks Bar', countBarItems(nodes), 'bar', '▤'));

    foldersSidebarEl.textContent = '';
    if (folders.length === 0) {
      const note = document.createElement('div');
      note.style.padding = '6px 14px';
      note.style.fontSize = '11.5px';
      note.style.color = '#6e7b8a';
      note.textContent = 'No folders yet';
      foldersSidebarEl.appendChild(note);
    } else {
      for (const folder of folders) {
        const count = Array.isArray(folder.children) ? folder.children.length : 0;
        foldersSidebarEl.appendChild(createSidebarButton(folder.title || 'Untitled Folder', count, folder.id, '📁'));
      }
    }

    const rows = getVisibleRows(nodes);
    listWrapEl.textContent = '';

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const h3 = document.createElement('h3');
      h3.textContent = searchQuery.trim() ? 'No Matching Bookmarks' : 'No Bookmarks in This Collection';
      const p = document.createElement('p');
      p.textContent = searchQuery.trim()
        ? `No bookmarks or folders matched "${searchQuery.trim()}".`
        : 'Use "+ Bookmark" or "+ Folder" above to organize your favorite pages.';
      empty.appendChild(h3);
      empty.appendChild(p);
      listWrapEl.appendChild(empty);
      return;
    }

    const table = document.createElement('table');
    table.className = 'bookmarks-table';

    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    const thName = document.createElement('th');
    thName.textContent = 'Name';
    const thUrl = document.createElement('th');
    thUrl.textContent = 'Address';
    const thActions = document.createElement('th');
    thActions.style.textAlign = 'right';
    thActions.textContent = 'Actions';
    headTr.appendChild(thName);
    headTr.appendChild(thUrl);
    headTr.appendChild(thActions);
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const entry of rows) {
      tbody.appendChild(buildItemRow(entry));
    }
    table.appendChild(tbody);
    listWrapEl.appendChild(table);
  }

  // 从主进程重新拉取书签树并重绘界面
  async function refresh() {
    currentState = await SafariPage.loadState();
    render();
  }

  // --- 抽屉表单展开/提交、搜索与外部变更订阅 ---

  // 互斥切换“新增书签”抽屉的显隐，展开时自动聚焦标题框
  toggleAddBmBtn.addEventListener('click', () => {
    const show = addBmDrawer.classList.contains('hidden');
    addFolderDrawer.classList.add('hidden');
    addBmDrawer.classList.toggle('hidden', !show);
    if (show) {
      addBmDrawer.elements.title.focus();
    }
  });

  cancelAddBmBtn.addEventListener('click', () => {
    addBmDrawer.classList.add('hidden');
  });

  toggleAddFolderBtn.addEventListener('click', () => {
    const show = addFolderDrawer.classList.contains('hidden');
    addBmDrawer.classList.add('hidden');
    addFolderDrawer.classList.toggle('hidden', !show);
    if (show) {
      addFolderDrawer.elements.title.focus();
    }
  });

  cancelAddFolderBtn.addEventListener('click', () => {
    addFolderDrawer.classList.add('hidden');
  });

  // 提交新增书签：归一化 URL 并回退域名作为缺省标题，保存后重置并收起抽屉
  addBmDrawer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const api = SafariPage.getApi();
    if (!api || !api.bookmarks || typeof api.bookmarks.add !== 'function') return;

    const normalizedUrl = SafariPage.normalizeInputUrl(addBmDrawer.elements.url.value);
    if (!normalizedUrl) return;
    const title = String(addBmDrawer.elements.title.value || '').trim() || SafariPage.getHostname(normalizedUrl);
    const folderId = addBmDrawer.elements.folderId.value || null;
    const bar = Boolean(addBmDrawer.elements.bar.checked);

    await api.bookmarks.add({ title, url: normalizedUrl, folderId, bar });
    addBmDrawer.reset();
    addBmDrawer.elements.bar.checked = true;
    addBmDrawer.classList.add('hidden');
    await refresh();
  });

  // 提交新建文件夹：校验非空名称后持久化并刷新视图
  addFolderDrawer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const api = SafariPage.getApi();
    if (!api || !api.bookmarks || typeof api.bookmarks.addFolder !== 'function') return;

    const title = String(addFolderDrawer.elements.title.value || '').trim();
    if (!title) return;
    const bar = Boolean(addFolderDrawer.elements.bar.checked);

    await api.bookmarks.addFolder({ title, bar });
    addFolderDrawer.reset();
    addFolderDrawer.elements.bar.checked = true;
    addFolderDrawer.classList.add('hidden');
    await refresh();
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    searchClearBtn.classList.toggle('visible', searchQuery.length > 0);
    editingId = null;
    render();
  });

  searchClearBtn.addEventListener('click', () => {
    searchQuery = '';
    searchInput.value = '';
    searchClearBtn.classList.remove('visible');
    searchInput.focus();
    render();
  });

  // 订阅外部数据更新；若当前正处于行内编辑状态则暂缓重绘，避免冲掉用户输入
  SafariPage.subscribeUpdates(() => {
    if (!editingId) {
      refresh();
    }
  });

  refresh();
})();
