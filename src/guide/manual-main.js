import {
  DISPLAY_CONTROLS,
  DISPLAY_DEFAULTS,
  DISPLAY_PRESETS,
  MANUAL_ADVANCED_TOOLS,
  MANUAL_COMPARISONS,
  MANUAL_LENSES,
} from './guide-data.js';
import { mountComparison } from './guide-compare.js';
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
let pointIndex = 0;
let networkIndex = 0;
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

function lensVisual(lens) {
  if (lens.schemes) {
    const scheme = lens.schemes[networkIndex];
    return `
      <div class="examples">
        <div class="networks">
          ${lens.schemes
            .map(
              (entry, index) => `
            <button id="network-${index}" aria-pressed="${index === networkIndex}">
              ${entry.name}
            </button>`,
            )
            .join('')}
        </div>
        <p aria-live="polite">${text(scheme.descZh, scheme.descEn)}</p>
      </div>`;
  }
  if (lens.examples) {
    const point = lens.examples[pointIndex];
    return `
      <div class="examples">
        <div class="kicker">MNI152　 X / Y / Z　 mm</div>
        <div class="points">
          ${lens.examples
            .map(
              (entry, index) => `
            <button id="point-${index}" aria-pressed="${index === pointIndex}">
              ${entry.mni.join(', ')}
            </button>`,
            )
            .join('')}
        </div>
        <div aria-live="polite">
          <h3>AAL3 · #${point.id}</h3>${point.aal3[lang]}
          <h3>Brainnetome · #${point.brainnetome}</h3>${point.label[lang]}
        </div>
      </div>`;
  }
  const detail =
    lens.id === 'region'
      ? `AAL3 #${lens.model.id}　${lens.model.volume_cm3} cm³`
      : `NeuroStore　signed z = ${lens.signedZ}`;
  return `
    <div class="specimen">
      <div class="model"></div>
      <div class="example-caption">${lens.example[lang]}　${detail}</div>
    </div>`;
}

function toolsDialog() {
  openDialog(
    text('进阶工具与快捷键', 'Tools & shortcuts'),
    MANUAL_ADVANCED_TOOLS.map(
      (tool) => `<h3>${tool.title[lang]}</h3><p>${tool.story[lang]}</p>`,
    ).join(''),
  );
}

function showLens(index) {
  lensIndex = index;
  const lens = MANUAL_LENSES[index];
  const target = lens.examples?.[pointIndex].link || lens.link;
  renderMain(
    'lenses',
    `
    <nav class="lens-tabs">${tabs(MANUAL_LENSES, index, 'lens')}</nav>
    <article aria-live="polite">
      <div class="kicker">${number(index)} / 04　 ${text('探索入口', 'Ways to explore')}</div>
      <h1>${lens.heading[lang]}</h1>
      <p>${lens.story[lang]}</p>
      <div class="row">
        <a class="primary" href="${link(target)}">${text('在主站试一试', 'Try in atlas')} →</a>
        <button class="accent" id="tools" aria-haspopup="dialog">
          ${text('进阶工具与快捷键', 'Tools & shortcuts')} ＋
        </button>
      </div>
    </article>
    ${lensVisual(lens)}
  `,
    lens.model,
  );
  bindButtons('.lens-tabs', showLens);
  bindButtons('.networks', (selection) => {
    networkIndex = selection;
    showLens(index);
  });
  bindButtons('.points', (selection) => {
    pointIndex = selection;
    showLens(index);
  });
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
    const accent = value || (theme === 'obsidian' ? '#8470ff' : '#2f54e8');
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

function bindControl({ id, options, unit = '%' }) {
  const element = document.getElementById(id);
  function change(value) {
    studio.settings[id] = value;
    presetIndex = -1;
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
      <p>${text(
        '拖动模型可旋转。这里用脑叶演示显示设置，调整只改变画面，原始体素与体积不变。',
        'Drag to rotate. This lobe model previews display settings. Source voxels and volumes stay unchanged.',
      )}</p>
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
