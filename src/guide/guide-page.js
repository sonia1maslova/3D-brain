import { mountGuideStage } from './guide-stage.js';

const search = new URLSearchParams(location.search);
const header = document.querySelector('header');
const dialog = document.querySelector('dialog');
const canvasHost = document.createElement('div');
canvasHost.className = 'canvas-host';
const showStage = mountGuideStage(canvasHost);
const languageKey = '3d-brain-ui-lang-v1';
const themeKey = '3d-brain-guide-theme-v1';
const originalTitle = document.title;

export const main = document.querySelector('main');
export const number = (index) => String(index + 1).padStart(2, '0');
export const param = (name) => search.get(name);

function preference(key, paramName, values) {
  let value = param(paramName);
  try {
    if (!values.includes(value)) value = localStorage.getItem(key);
  } catch {
    // Private browsing may disable storage. URL state still works.
  }
  return values.includes(value) ? value : values[0];
}

export let lang = preference(languageKey, 'lang', ['zh', 'en']);
export let theme = preference(themeKey, 'theme', ['obsidian', 'porcelain']);
export const text = (zh, en) => (lang === 'zh' ? zh : en);

export function link(path) {
  const url = new URL(path, location.href);
  url.searchParams.set('lang', lang);
  return url.href;
}

export function setQuery(values) {
  for (const [key, value] of Object.entries(values)) {
    if (value == null) search.delete(key);
    else search.set(key, value);
  }
  history.replaceState(null, '', '?' + search.toString());
}

export function openDialog(title, content) {
  dialog.innerHTML = `
    <div class="dialog-title">
      <h2 id="dialog-title">${title}</h2>
      <button autofocus aria-label="${text('关闭', 'Close')}">×</button>
    </div>${content}`;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.showModal();
}

export function updateModel(model) {
  showStage(main.querySelector('.model'), model, theme, lang);
}

export function renderMain(layout, markup, model) {
  const focused = document.activeElement.id;
  main.className = layout;
  main.innerHTML = markup;
  const slot = main.querySelector('.model');
  if (slot) {
    slot.append(canvasHost);
    slot.setAttribute('role', 'img');
    slot.setAttribute('aria-label', text('三维脑模型，可拖动旋转', '3D brain, drag to rotate'));
  }
  showStage(slot, model, theme, lang);
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

export function mountGuide({ rooms, query, englishTitle, render }) {
  const manual = query === 'view';
  let active = rooms.find((room) => room.id === param(query)) || rooms[0];

  function refresh() {
    const focused = document.activeElement.id;
    document.documentElement.lang = text('zh-CN', 'en');
    document.documentElement.dataset.theme = theme;
    document.title = text(originalTitle, englishTitle + ' — 3D_brain');
    try {
      localStorage.setItem(languageKey, lang);
      localStorage.setItem(themeKey, theme);
    } catch {
      // Navigation below carries both preferences even if storage is unavailable.
    }
    const sibling = manual ? 'brain-primer' : 'manual';
    const alternate = theme === 'porcelain' ? text('暗房', 'Dark') : text('瓷白', 'Light');
    header.innerHTML = `
      <div class="brand">3D_brain <span>${text('测试预览', 'Beta')}</span></div>
      <nav class="rooms" aria-label="${text('展厅', 'Sections')}">
        ${rooms
          .map(
            (room, index) => `
          <button id="room-${room.id}" aria-pressed="${room === active}">
            <span>${number(index)}</span> ${room[lang]}
          </button>`,
          )
          .join('')}
      </nav>
      <div class="actions">
        <button id="language" lang="${text('en', 'zh')}">${text('EN', '中文')}</button>
        <button id="theme">${alternate}</button>
        <a href="./${sibling}.html?lang=${lang}&theme=${theme}">
          ${manual ? text('认识大脑', 'Primer') : text('使用手册', 'Manual')}
        </a>
        <a class="primary" href="${link('./')}">${text('打开主站', 'Open atlas')} →</a>
      </div>`;
    header.querySelector('#language').onclick = () => {
      lang = text('en', 'zh');
      refresh();
    };
    header.querySelector('#theme').onclick = () => {
      theme = theme === 'obsidian' ? 'porcelain' : 'obsidian';
      refresh();
    };
    for (const room of rooms) {
      document.getElementById('room-' + room.id).onclick = () => {
        active = room;
        refresh();
        window.scrollTo(0, 0);
      };
    }
    setQuery({ [query]: active.id, theme, lang });
    render(active.id);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  }
  refresh();
}
