/**
 * Omnibox 地址栏下拉浮层渲染脚本
 *
 * 运行在独立的透明浮层页面（omnibox.html）中，通过 preload 暴露的 window.omniboxBridge
 * 接收主进程下发的候选建议并渲染列表，同时将鼠标悬停和点击选择事件回传给主进程。
 * 核心优化：通过 computeSignature 比对建议内容签名，当仅高亮索引变化时原地更新，避免整表 DOM 重绘。
 */
'use strict';

/** 主进程预加载脚本暴露的 IPC 通信桥 */
const bridge = window.omniboxBridge;
/** 建议列表根容器（<ul id="suggestions">） */
const list = document.getElementById('suggestions');
const SVG_NS = 'http://www.w3.org/2000/svg';

/** 当前高亮选中项索引（-1 表示无选中项），用于过滤重复的 hover 上报 */
let currentSelectedIndex = -1;
/** 上一次完整渲染时的建议列表内容指纹，用于判断能否跳过 DOM 重建 */
let renderedSignature = '';

/* --- 安全内联 SVG 构造 --- */

/**
 * 使用 DOM API（createElementNS）创建 SVG 图标节点。
 * 相比 innerHTML，完全符合严格 CSP 且杜绝潜在的 XSS 注入风险。
 */
function buildSvg(viewBox, children) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attrs] of children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

/** 根据建议类型（bookmark / history / internal / search / url）返回对应语义图标 */
function makeTypeIcon(type) {
  switch (type) {
    case 'bookmark':
      return buildSvg('0 0 14 14', [
        ['path', {
          fill: 'currentColor',
          d: 'M7 1.4l1.7 3.5 3.9.5-2.8 2.7.7 3.9L7 10.1 3.5 12l.7-3.9-2.8-2.7 3.9-.5L7 1.4z'
        }]
      ]);
    case 'history':
      return buildSvg('0 0 14 14', [
        ['circle', {
          cx: '7',
          cy: '7',
          r: '5.2',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.25'
        }],
        ['path', {
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.25',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M7 4v3.2l2.3 1.4'
        }]
      ]);
    case 'internal':
      return buildSvg('0 0 14 14', [
        ['circle', {
          cx: '7',
          cy: '7',
          r: '5.3',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.25'
        }],
        ['polygon', {
          points: '9.8,4.2 7.8,7.8 4.2,9.8 6.2,6.2',
          fill: 'currentColor'
        }]
      ]);
    case 'search':
      return buildSvg('0 0 14 14', [
        ['circle', {
          cx: '6.1',
          cy: '6.1',
          r: '3.9',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.4'
        }],
        ['path', {
          stroke: 'currentColor',
          'stroke-width': '1.5',
          'stroke-linecap': 'round',
          d: 'M9 9l3.1 3.1'
        }]
      ]);
    case 'url':
    default:
      return buildSvg('0 0 14 14', [
        ['circle', {
          cx: '7',
          cy: '7',
          r: '5.2',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1.15'
        }],
        ['ellipse', {
          cx: '7',
          cy: '7',
          rx: '2.4',
          ry: '5.2',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '1'
        }],
        ['path', {
          d: 'M2 7h10M2.8 4.6h8.4M2.8 9.4h8.4',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '0.9'
        }]
      ]);
  }
}

/* --- 列表渲染与增量高亮更新 --- */

/** 构建单条建议的 <li> 节点（使用 textContent 安全写入文本） */
function createRow(item, index, selectedIndex) {
  const type = item.type || 'url';
  const isSelected = index === selectedIndex;

  const row = document.createElement('li');
  row.className = `suggestion type-${type}${isSelected ? ' is-selected' : ''}`;
  row.dataset.index = String(index);
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(isSelected));

  const icon = document.createElement('span');
  icon.className = 's-icon';
  icon.appendChild(makeTypeIcon(type));

  const title = document.createElement('span');
  title.className = 's-title';
  title.textContent = item.title || item.url || '';

  const subtitle = document.createElement('span');
  subtitle.className = 's-sub';
  subtitle.textContent = item.subtitle || '';

  row.append(icon, title, subtitle);
  return row;
}

/**
 * 计算建议列表的轻量级内容指纹。
 * 使用 ASCII 单元分隔符（\x1f）与记录分隔符（\x1e）拼接各字段，避免常规文本造成碰撞；
 * 当键盘上下键或鼠标悬停仅改变高亮项而候选列表未变时，签名一致即可跳过整表 DOM 重绘。
 */
function computeSignature(items) {
  return items.map((item) => `${item.type || 'url'}\x1f${item.title || ''}\x1f${item.subtitle || ''}\x1f${item.url || ''}`).join('\x1e');
}

/** 原地切换列表项的高亮类与 aria-selected，避免重建 DOM 导致闪烁或鼠标事件断链 */
function updateSelectionInPlace(selectedIndex) {
  const rows = list.children;
  for (let i = 0; i < rows.length; i += 1) {
    const isSelected = i === selectedIndex;
    rows[i].classList.toggle('is-selected', isSelected);
    rows[i].setAttribute('aria-selected', String(isSelected));
  }
}

/** 渲染主入口：同步浮层投影边距，列表签名未变时仅原地刷新高亮，否则全量替换节点 */
function render({ items, selectedIndex, pad }) {
  if (typeof pad === 'number') {
    document.documentElement.style.setProperty('--pad', `${pad}px`);
  }
  currentSelectedIndex = Number.isInteger(selectedIndex) ? selectedIndex : -1;
  const safeItems = Array.isArray(items) ? items : [];
  const nextSignature = computeSignature(safeItems);

  // 列表内容与项数均未变化：直接原地更新高亮态，避免无谓的 DOM 销毁与重排
  if (nextSignature === renderedSignature && list.children.length === safeItems.length) {
    updateSelectionInPlace(currentSelectedIndex);
    return;
  }

  renderedSignature = nextSignature;
  list.replaceChildren(...safeItems.map((item, index) => createRow(item, index, currentSelectedIndex)));
}

/** 清空建议列表并重置签名与选中状态，防止下次展开浮层时残留旧状态 */
function clear() {
  currentSelectedIndex = -1;
  renderedSignature = '';
  list.replaceChildren();
}

/* --- 交互事件委托与主进程订阅 --- */

// 阻止 mousedown 默认聚焦，防止点击建议项时抢夺主窗口地址栏焦点导致浮层提前失焦关闭
list.addEventListener('mousedown', (event) => event.preventDefault());

// 悬停高亮同步：事件委托捕获指针所在行，仅在索引变化时回传主进程以减少 IPC 频次
list.addEventListener('mouseover', (event) => {
  const row = event.target.closest('[data-index]');
  if (!row) return;
  const idx = Number(row.dataset.index);
  if (!Number.isInteger(idx) || idx === currentSelectedIndex) return;
  currentSelectedIndex = idx;
  bridge.hover(idx);
});

// 单击采纳建议项，通知主进程执行导航并关闭浮层
list.addEventListener('click', (event) => {
  const row = event.target.closest('[data-index]');
  if (!row) return;
  const idx = Number(row.dataset.index);
  if (Number.isInteger(idx)) {
    bridge.pick(idx);
  }
});

// 订阅主进程下发的渲染与清空指令
bridge.onRender(render);
bridge.onClear(clear);
