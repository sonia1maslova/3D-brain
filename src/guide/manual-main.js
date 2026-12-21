import {
  DISPLAY_CONTROL_NOTES,
  DISPLAY_CONTROLS,
  DISPLAY_DEFAULTS,
  DISPLAY_PRESETS,
  MANUAL_ADVANCED_TOOLS,
  MANUAL_COMPARISONS,
  MANUAL_LENSES,
} from './guide-data.js';
import { mountComparison } from './guide-compare.js';
import { bindDemo, demoMarkup } from './manual-demo.js';
import {
  lang,
  link,
  main,
  mountGuide,
  number,
  openDialog,
  renderMain,
  text,
  theme,
  updateModel,
} from './guide-page.js';

let lensIndex = 0;
const missionKey = '3d-brain-manual-missions-v1';
const completed = new Set();
try {
  const saved = JSON.parse(sessionStorage.getItem(missionKey));
  for (const lens of MANUAL_LENSES) {
    if (Array.isArray(saved) && saved.includes(lens.id)) completed.add(lens.id);
  }
} catch {
  // Keep progress in memory if this tab cannot read session storage.
}

let activeNote = 'default';
let pairIndex = 0;
let presetIndex = -1;
const defaultPose = [-310, 165, -290];
let studio = { pose: defaultPose, settings: { ...DISPLAY_DEFAULTS } };

function tabs(items, selected, prefix) {
  return items
    .map(
      (item, index) => `
    <button id="${prefix}-${index}" aria-pressed="${selected === index}">
      ${item.title[lang]}
    </button>`,
    )
    .join('');
}

function bindButtons(parent, callback) {
  main.querySelectorAll(parent + ' button').forEach((button, index) => {
    button.onclick = () => callback(index);
  });
}

function stepList(lens) {
  return lens.steps
    .map(
      (step, index) => `
        <button data-step="${index}">
          <span data-number>${number(index)}</span> ${step.label[lang]}
          <span data-next-hint hidden aria-hidden="true">→</span>
        </button>`,
    )
    .join('');
}

function toolsDialog() {
  openDialog(
    text('进阶工具与快捷键', 'Tools & shortcuts'),
    MANUAL_ADVANCED_TOOLS.map(
      (tool) => `<h3>${tool.title[lang]}</h3><p>${tool.story[lang]}</p>`,
    ).join(''),
  );
}

function updateMissions() {
  const total = MANUAL_LENSES.length;
  main.querySelector('.kicker').textContent = text(
    `第 ${lensIndex + 1} / ${total} 关 · 已完成 ${completed.size} / ${total}`,
    `Mission ${lensIndex + 1} / ${total} · ${completed.size} / ${total} done`,
  );
  MANUAL_LENSES.forEach((lens, index) => {
    const tab = main.querySelector('#lens-' + index);
    if (!completed.has(lens.id) || tab.querySelector('.mission-check')) return;
    const badge = document.createElement('span');
    badge.className = 'mission-check';
    badge.textContent = '✓';
    badge.setAttribute('aria-label', text('已完成', 'Completed'));
    tab.append(badge);
  });
}

function finishMission() {
  completed.add(MANUAL_LENSES[lensIndex].id);
  try {
    sessionStorage.setItem(missionKey, JSON.stringify([...completed]));
  } catch {
    // The current page can still display all completed missions.
  }
  updateMissions();
  return completed.size === MANUAL_LENSES.length;
}

function nextMission() {
  const cinema = main.querySelector('.demo-lightbox').open;
  for (let offset = 1; offset <= MANUAL_LENSES.length; offset++) {
    const index = (lensIndex + offset) % MANUAL_LENSES.length;
    if (!completed.has(MANUAL_LENSES[index].id)) {
      showLens(index, cinema);
      return;
    }
  }
}

function showLens(index, cinema = false) {
  lensIndex = index;
  const lens = MANUAL_LENSES[index];
  renderMain(
    'lenses',
    `
    <nav class="lens-tabs" aria-label="${text('探索入口', 'Ways to explore')}">
      ${tabs(MANUAL_LENSES, index, 'lens')}
    </nav>
    <article>
      <div class="kicker" aria-live="polite"></div>
      <h1>${lens.heading[lang]}</h1>
      <p>${lens.story[lang]}</p>
      <div class="step-list">${stepList(lens)}</div>
      <button class="accent mission-action" data-play></button>
      <div class="row">
        <a class="primary" href="${link(lens.link)}">${text('在主站试一试', 'Try in atlas')} →</a>
        <button class="accent" id="tools" aria-haspopup="dialog">
          ${text('进阶工具与快捷键', 'Tools & shortcuts')} ＋
        </button>
      </div>
    </article>
    ${demoMarkup(lens)}
  `,
  );
  updateMissions();
  bindDemo(lens, { finishMission, nextMission, cinema });
  bindButtons('.lens-tabs', showLens);
  main.querySelector('#tools').onclick = toolsDialog;
}

function controlMarkup(control) {
  const { id, options, type, unit = '%' } = control;
  const caption = control.title[lang];
  const value = studio.settings[id];
  if (options) {
    return `
      <div class="segment" id="${id}" role="group" aria-label="${caption}">
        <span>${caption}</span>
        ${Object.entries(options)
          .map(
            ([key, name]) => `
          <button id="${id}-${key}" data-value="${key}" aria-pressed="${value === key}">
            ${name[lang]}
          </button>`,
          )
          .join('')}
      </div>`;
  }
  if (type === 'color') {
    const accent = value || (theme === 'slate' ? '#5490ff' : '#2f54e8');
    return `<label>${caption}<input id="${id}" type="color" value="${accent}"></label>`;
  }
  if (type === 'checkbox') {
    return `<label>${caption}<input id="${id}" type="checkbox" ${value ? 'checked' : ''}></label>`;
  }
  return `
    <div class="slider">
      <label for="${id}">${caption}<output for="${id}">${value}${unit}</output></label>
      <input type="range" id="${id}" min="${control.min}" max="${control.max}" value="${value}">
    </div>`;
}

function updateStudioNote(id) {
  activeNote = id;
  const preset = DISPLAY_PRESETS[presetIndex];
  const control = DISPLAY_CONTROLS.find((item) => item.id === id);
  const heading = preset?.title || control?.title;
  const note = main.querySelector('.studio-callout');
  note.querySelector('strong').textContent = heading?.[lang] || text('观察脑叶', 'Explore lobes');
  note.querySelector('p').textContent = DISPLAY_CONTROL_NOTES[id][lang];
}

function bindControl({ id, options, unit = '%' }) {
  const element = document.getElementById(id);
  function change(value) {
    studio.settings[id] = value;
    if (activeNote !== id || presetIndex !== -1) {
      presetIndex = -1;
      updateStudioNote(id);
    }
    main.querySelectorAll('.presets button').forEach((button) => {
      button.setAttribute('aria-pressed', 'false');
    });
    updateModel(studio);
  }
  if (options) {
    const buttons = element.querySelectorAll('button');
    buttons.forEach((button) => {
      button.onclick = () => {
        buttons.forEach((item) => item.setAttribute('aria-pressed', item === button));
        change(button.dataset.value);
      };
    });
    return;
  }
  element.oninput = () => {
    if (element.type === 'range') {
      main.querySelector(`output[for="${id}"]`).value = element.value + unit;
      change(element.valueAsNumber);
    } else {
      change(element.type === 'checkbox' ? element.checked : element.value);
    }
  };
}

function applyPreset(index) {
  presetIndex = index;
  activeNote = DISPLAY_PRESETS[index]?.note || 'default';
  const poses = [defaultPose, [115, 210, -415], [-365, 44, -245], [375, 90, -175]];
  studio = {
    settings: { ...DISPLAY_DEFAULTS, ...DISPLAY_PRESETS[index]?.settings },
    pose: [...(poses[index] ?? defaultPose)],
  };
  showDisplay();
}

function showDisplay() {
  renderMain(
    'display',
    `
    <article>
      <div class="kicker">${text('实时预览', 'Live preview')}　 /　 MNI152</div>
      <h1>${text('显示设置实验台', 'Display studio')}</h1>
      <div class="presets">${tabs(DISPLAY_PRESETS, presetIndex, 'preset')}</div>
      <aside class="studio-callout" aria-live="polite" aria-atomic="true">
        <strong></strong>
        <p></p>
        <span>${text(
          '只改变显示。体积始终按原始体素计算。',
          'Only the view changes. Volumes still use the original voxels.',
        )}</span>
      </aside>
    </article>
    <div class="model"></div>
    <section class="dock" id="displaySettings" aria-label="${text('显示设置', 'Display settings')}">
      <div class="ranges">${DISPLAY_CONTROLS.filter((item) => item.min != null)
        .map(controlMarkup)
        .join('')}</div>
      <div class="toggles">
        ${DISPLAY_CONTROLS.filter((item) => item.min == null)
          .map(controlMarkup)
          .join('')}
        <button class="accent" id="reset">↺ ${text('重置默认', 'Reset')}</button>
      </div>
    </section>
  `,
    studio,
  );
  bindButtons('.presets', applyPreset);
  updateStudioNote(activeNote);
  DISPLAY_CONTROLS.forEach(bindControl);
  main.querySelector('#reset').onclick = () => applyPreset(-1);
}

function showComparison(index) {
  pairIndex = index;
  const pair = MANUAL_COMPARISONS[index];
  renderMain(
    'compare',
    `
    <nav class="comparison-tabs">${tabs(MANUAL_COMPARISONS, index, 'pair')}</nav>
    <div class="comparison"></div>
    <p aria-live="polite">${pair.caption[lang]}</p>
  `,
  );
  mountComparison(main.querySelector('.comparison'), pair, lang);
  bindButtons('.comparison-tabs', showComparison);
}

mountGuide({
  query: 'view',
  themes: ['porcelain', 'slate'],
  themeStorageKey: '3d-brain-manual-theme-v1',
  englishTitle: 'Interactive User Manual',
  rooms: [
    { id: 'lenses', zh: '4大入口', en: 'Explore' },
    { id: 'display', zh: '显示设置实验台', en: 'Display studio' },
    { id: 'compare', zh: '实拍画质对比', en: 'Compare' },
  ],
  render(view) {
    if (view === 'display') return showDisplay();
    if (view === 'compare') return showComparison(pairIndex);
    showLens(lensIndex);
  },
});
