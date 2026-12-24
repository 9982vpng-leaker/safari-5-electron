/**
 * Safari 5 内置 Top Sites 页面脚本（safari://topsites）
 * 职责：渲染经典 3D 弧形暗色反光网站墙，计算每张卡片的透视偏转角度与景深，
 * 并支持编辑模式下的站点固定/取消固定、移除、手动添加、重置默认以及 6/12/24 网格密度切换。
 */
'use strict';

(function initTopSitesPage() {
  const { SafariPage } = window;
  if (!SafariPage) return;

  // 页面 DOM 引用
  const gridEl = document.getElementById('topsites-grid');
  const editBannerEl = document.getElementById('edit-banner');
  const editToggleBtn = document.getElementById('edit-toggle-btn');
  const addSiteForm = document.getElementById('add-site-form');
  const resetBtn = document.getElementById('reset-btn');
  const statusEl = document.getElementById('topsites-status');
  const gridButtons = Array.from(document.querySelectorAll('[data-grid]'));
  const navButtons = Array.from(document.querySelectorAll('[data-nav]'));

  // 当前同步状态与编辑模式标记
  let currentState = null;
  let editMode = false;

  // 根据网格容量（6/12/24）返回对应列数（3/4/6 列）
  function getColumnCount(gridSize) {
    if (gridSize === 6) return 3;
    if (gridSize === 24) return 6;
    return 4;
  }

  /**
   * 计算单张卡片在 3D 弧形墙上的透视变换参数并写入 CSS 自定义属性：
   * 1. 将网格行列索引 (col, row) 归一化到中心对称区间 [-1, 1] 得到 nx、ny。
   * 2. Y 轴偏航角 --ry = -nx * maxYaw：左侧卡片向右内倾、右侧卡片向左内倾，模拟环形弧面。
   * 3. X 轴俯仰角 --rx = ny * 3.5deg：上下边缘轻微向中心俯仰，增强立体感。
   * 4. Z 轴景深 --z = nx² * 28 - 18：中间列向内凹陷（-18px）、左右边缘向前探出（+10px），
   *    与 CSS perspective 共同构成经典的 Safari 5 凹面弧墙效果。
   */
  function applyCurvedWallTransform(slot, index, cols, totalRows) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const halfCols = (cols - 1) / 2 || 1;
    const halfRows = (totalRows - 1) / 2 || 1;

    const nx = (col - halfCols) / halfCols;
    const ny = totalRows > 1 ? (row - halfRows) / halfRows : 0;

    const maxYaw = cols === 6 ? 13 : cols === 4 ? 15 : 14;
    const ry = -nx * maxYaw;
    const rx = ny * 3.5;
    const z = Math.round((nx * nx) * 28 - 18);

    slot.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
    slot.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
    slot.style.setProperty('--z', `${z}px`);
  }

  /**
   * 构建单个站点卡片槽位 DOM：包含模拟浏览器迷你顶栏、图标/首字徽章、域名胶囊、
   * 底部标题与星标固定徽章；在编辑模式下屏蔽卡片点击导航并叠加固定/删除浮层按钮。
   */
  function createSiteCard(site, index, cols, totalRows) {
    const slot = document.createElement('div');
    slot.className = 'topsite-slot';
    slot.setAttribute('role', 'listitem');
    applyCurvedWallTransform(slot, index, cols, totalRows);

    const card = document.createElement('a');
    card.className = 'topsite-card';
    card.href = site.url;
    card.title = `${site.title || site.domain || site.url}\n${site.url}`;

    const preview = document.createElement('div');
    preview.className = 'topsite-preview';
    const accent = site.color || SafariPage.colorForString(site.domain || site.url);
    preview.style.setProperty('--site-color', accent);

    const miniBar = document.createElement('div');
    miniBar.className = 'topsite-mini-bar';
    for (let i = 0; i < 3; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'topsite-mini-dot';
      miniBar.appendChild(dot);
    }
    preview.appendChild(miniBar);

    const miniBody = document.createElement('div');
    miniBody.className = 'topsite-mini-body';

    const monogram = document.createElement('div');
    monogram.className = 'topsite-monogram';
    const fallbackLetter = SafariPage.getInitial(site.title, site.url);
    if (site.favicon && /^https?:|^data:image\//i.test(site.favicon)) {
      const img = document.createElement('img');
      img.src = site.favicon;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        monogram.textContent = fallbackLetter;
      });
      monogram.appendChild(img);
    } else {
      monogram.textContent = fallbackLetter;
    }

    const domainPill = document.createElement('div');
    domainPill.className = 'topsite-domain-pill';
    domainPill.textContent = site.domain || SafariPage.getHostname(site.url);

    miniBody.appendChild(monogram);
    miniBody.appendChild(domainPill);
    preview.appendChild(miniBody);

    const caption = document.createElement('div');
    caption.className = 'topsite-caption';

    const titleEl = document.createElement('span');
    titleEl.className = 'topsite-title';
    titleEl.textContent = site.title || site.domain || site.url;
    caption.appendChild(titleEl);

    if (site.pinned) {
      const pinBadge = document.createElement('span');
      pinBadge.className = 'topsite-pin-dot';
      pinBadge.title = 'Pinned to Top Sites';
      pinBadge.textContent = '★';
      caption.appendChild(pinBadge);
    }

    card.appendChild(preview);
    card.appendChild(caption);
    slot.appendChild(card);

    // 绑定常规/新标签页导航，处于编辑模式时忽略点击以免误跳转
    SafariPage.bindNavigableLink(card, site.url, {
      shouldIgnore: () => editMode
    });

    // 编辑模式下在卡片左上/右上角渲染固定（Pin）与移除（Remove）控制按钮
    if (editMode) {
      const controls = document.createElement('div');
      controls.className = 'topsite-edit-controls';

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = `topsite-ctrl-btn pin-btn${site.pinned ? ' is-pinned' : ''}`;
      pinBtn.title = site.pinned ? 'Unpin this site' : 'Pin this site';
      pinBtn.setAttribute('aria-label', pinBtn.title);
      pinBtn.textContent = site.pinned ? '★' : '☆';
      pinBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const api = SafariPage.getApi();
        if (!api || !api.topSites) return;
        if (site.pinned) {
          await api.topSites.unpin(site.url);
        } else {
          await api.topSites.pin({
            url: site.url,
            title: site.title,
            color: site.color
          });
        }
        await refresh();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'topsite-ctrl-btn remove-btn';
      removeBtn.title = 'Remove from Top Sites';
      removeBtn.setAttribute('aria-label', 'Remove from Top Sites');
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const api = SafariPage.getApi();
        if (!api || !api.topSites) return;
        await api.topSites.remove(site.url);
        await refresh();
      });

      controls.appendChild(pinBtn);
      controls.appendChild(removeBtn);
      slot.appendChild(controls);
    }

    return slot;
  }

  // 按当前状态与编辑模式全量重绘 Top Sites 网格墙与底部工具条状态
  function render() {
    if (!currentState) return;
    SafariPage.renderPrivateBanner('private-banner', currentState.isPrivate);

    const gridSize = [6, 12, 24].includes(Number(currentState.settings.topSitesGrid))
      ? Number(currentState.settings.topSitesGrid)
      : 12;

    gridEl.className = `topsites-grid grid-${gridSize}`;
    editBannerEl.classList.toggle('hidden', !editMode);
    editToggleBtn.textContent = editMode ? 'Done' : 'Edit';
    editToggleBtn.classList.toggle('is-active', editMode);

    statusEl.textContent = editMode
      ? 'Edit Mode: Pin, remove, or add websites to customize your wall'
      : 'Click a site to open · Ctrl+Click or Middle-Click for new tab';

    gridButtons.forEach((btn) => {
      const size = Number(btn.dataset.grid);
      btn.classList.toggle('is-active', size === gridSize);
    });

    const sites = Array.isArray(currentState.topSites) ? currentState.topSites.slice(0, gridSize) : [];
    gridEl.textContent = '';

    if (sites.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.gridColumn = '1 / -1';
      empty.style.color = '#d3dae5';
      const h3 = document.createElement('h3');
      h3.style.color = '#eef2f7';
      h3.textContent = 'No Top Sites Yet';
      const p = document.createElement('p');
      p.style.color = '#aeb8c6';
      p.textContent = 'Click Edit below to pin favorite websites or reset the default wall.';
      empty.appendChild(h3);
      empty.appendChild(p);
      gridEl.appendChild(empty);
      return;
    }

    const cols = getColumnCount(gridSize);
    const totalRows = Math.ceil(sites.length / cols);
    const frag = document.createDocumentFragment();
    sites.forEach((site, idx) => {
      frag.appendChild(createSiteCard(site, idx, cols, totalRows));
    });
    gridEl.appendChild(frag);
  }

  // 从主进程拉取最新状态并重新渲染
  async function refresh() {
    currentState = await SafariPage.loadState();
    render();
  }

  // --- 交互事件绑定 ---

  // 切换编辑模式（显示/隐藏顶部添加表单及卡片角标控件）
  editToggleBtn.addEventListener('click', () => {
    editMode = !editMode;
    render();
  });

  // 底部 6 / 12 / 24 网格密度分段按钮：持久化至 settings，降级环境下直接修改本地状态
  gridButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const size = Number(btn.dataset.grid);
      if (![6, 12, 24].includes(size)) return;
      const api = SafariPage.getApi();
      if (api && api.settings && typeof api.settings.update === 'function') {
        await api.settings.update({ topSitesGrid: size });
        await refresh();
      } else if (currentState) {
        currentState.settings.topSitesGrid = size;
        render();
      }
    });
  });

  // 底部内置页面快捷跳转按钮（Bookmarks / History / Downloads / Preferences）
  navButtons.forEach((btn) => {
    const target = btn.dataset.nav;
    SafariPage.bindNavigableLink(btn, target);
  });

  // 编辑栏“Add & Pin Site”表单提交：归一化 URL 后固定至 Top Sites
  addSiteForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const urlInput = addSiteForm.elements.url;
    const titleInput = addSiteForm.elements.title;
    const normalized = SafariPage.normalizeInputUrl(urlInput.value);
    if (!normalized) return;

    const title = String(titleInput.value || '').trim() || SafariPage.getHostname(normalized);
    const api = SafariPage.getApi();
    if (api && api.topSites && typeof api.topSites.pin === 'function') {
      await api.topSites.pin({
        url: normalized,
        title,
        color: SafariPage.colorForString(SafariPage.getHostname(normalized))
      });
      urlInput.value = '';
      titleInput.value = '';
      await refresh();
    }
  });

  // 恢复默认 Top Sites（清空所有手动固定与屏蔽记录）
  resetBtn.addEventListener('click', async () => {
    const api = SafariPage.getApi();
    if (api && api.topSites && typeof api.topSites.reset === 'function') {
      await api.topSites.reset();
      await refresh();
    }
  });

  // 订阅跨窗口/主进程数据变更通知，并执行首屏拉取渲染
  SafariPage.subscribeUpdates(() => {
    refresh();
  });

  refresh();
})();
