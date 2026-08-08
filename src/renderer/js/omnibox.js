'use strict';

const bridge = window.omniboxBridge;
const list = document.getElementById('suggestions');

const ICONS = {
  search: '\u2315',
  history: '\u21BA',
  url: '\u2192'
};

function createRow(item, index, selectedIndex) {
  const row = document.createElement('li');
  row.className = index === selectedIndex ? 'suggestion is-selected' : 'suggestion';
  row.dataset.index = String(index);
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(index === selectedIndex));

  const icon = document.createElement('span');
  icon.className = 's-icon';
  icon.textContent = ICONS[item.type] || ICONS.url;

  const title = document.createElement('span');
  title.className = 's-title';
  title.textContent = item.title;

  const subtitle = document.createElement('span');
  subtitle.className = 's-sub';
  subtitle.textContent = item.subtitle || '';

  row.append(icon, title, subtitle);
  return row;
}

function render({ items, selectedIndex, pad }) {
  if (typeof pad === 'number') {
    document.documentElement.style.setProperty('--pad', `${pad}px`);
  }
  list.replaceChildren(...items.map((item, index) => createRow(item, index, selectedIndex)));
}

function clear() {
  list.replaceChildren();
}

list.addEventListener('mousedown', (event) => event.preventDefault());

list.addEventListener('click', (event) => {
  const row = event.target.closest('[data-index]');
  if (row) bridge.pick(Number(row.dataset.index));
});

bridge.onRender(render);
bridge.onClear(clear);
