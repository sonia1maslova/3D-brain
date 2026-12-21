import { PRIMER_CHAPTERS, STAR_REGIONS, STAR_SELECTION_CRITERIA } from './guide-data.js';
import {
  lang,
  link,
  main,
  mountGuide,
  number,
  openDialog,
  param,
  renderMain,
  setQuery,
  text,
} from './guide-page.js';

let chapter = Math.max(
  0,
  PRIMER_CHAPTERS.findIndex((_, index) => index + 1 === +param('chapter')),
);
let star = Math.max(
  0,
  STAR_REGIONS.findIndex((region) => region.id === +param('region')),
);
let lastStep = -Infinity;

function showChapter(index) {
  const item = PRIMER_CHAPTERS[index];
  if (!item) return;
  chapter = index;
  setQuery({ chapter: index + 1, region: null });
  renderMain(
    'primer',
    `
    <article class="editorial" aria-live="polite">
      <div class="kicker">${number(index)} / 08　 ${text('人体神经解剖', 'Human neuroanatomy')}</div>
      <h1>${item.title[lang]}</h1>
      <div class="subtitle">${item.title[text('en', 'zh')]}</div>
      <p>${item.story[lang]}</p>
      <p class="cue">${item.cue[lang]}</p>
      <div class="row">
        <button id="prev" class="round" aria-label="${text('上一章', 'Previous chapter')}"
          ${index === 0 ? 'disabled' : ''}>←</button>
        <button id="next" class="round" aria-label="${text('下一章', 'Next chapter')}"
          ${index === 7 ? 'disabled' : ''}>→</button>
        <a class="accent" href="${link(item.link)}">${text('在主站定位', 'Locate in atlas')} ↗</a>
      </div>
    </article>
    <div class="model"></div>
    <nav class="rail" aria-label="${text('章节', 'Chapters')}">
      ${PRIMER_CHAPTERS.map(
        (entry, position) => `
        <button id="beat-${position}" aria-pressed="${index === position}"
          aria-label="${number(position)} ${entry.title[lang]}" title="${entry.title[lang]}">
          ${number(position)}
        </button>`,
      ).join('')}
    </nav>
    <div class="hint">${text('拖动旋转　·　滚轮或 ↑ ↓ 换章', 'Drag to rotate　·　Scroll or ↑ ↓ to explore')}</div>
  `,
    item,
  );
  main.querySelector('#prev').onclick = () => showChapter(index - 1);
  main.querySelector('#next').onclick = () => showChapter(index + 1);
  main.querySelectorAll('.rail button').forEach((button, position) => {
    button.onclick = () => showChapter(position);
  });
}

function showCriteria() {
  const list = STAR_SELECTION_CRITERIA.map((item) => `<li>${item[lang]}</li>`).join('');
  openDialog(
    text('四维入选标准', 'Four selection criteria'),
    `
    <ol>${list}</ol>
    <p>${text(
      '六个地标按教学用途选取，顺序不代表重要性。高亮和统计对应整个 AAL3 分区，功能区边界因人而异。浅色对侧结构仅供定位。',
      'These are teaching examples in no particular rank. Highlights and statistics cover whole AAL3 parcels. Functional boundaries vary. Faint counterparts provide context only.',
    )}</p>
    <p>${text(
      '研究数指报告至少一个坐标落在该分区内的研究数。前三个概念来自 NeuroStore 2026-11 文献关联分析，关联不能证明因果。',
      'Studies report at least one coordinate in the parcel. The top three concepts come from NeuroStore 2026-11 associations, which cannot establish causality.',
    )}</p>`,
  );
}

function showStar(index) {
  star = index;
  const item = STAR_REGIONS[index];
  setQuery({ region: item.id, chapter: null });
  renderMain(
    'stars',
    `
    <div class="model"></div>
    <article class="monograph" aria-live="polite">
      <div class="row split">
        <div class="kicker">${number(index)} / 06　 AAL3 #${item.id}</div>
        <button class="accent" id="criteria" aria-haspopup="dialog">
          ${text('四维入选标准', 'Selection criteria')} ⓘ
        </button>
      </div>
      <h1>${item.title[lang]}</h1>
      <div class="subtitle">${item.title[text('en', 'zh')]} ${item.short || ''}</div>
      <p>${item.story[lang]}</p>
      <a class="milestone" target="_blank" rel="noopener" href="${item.reference}">
        ${item.milestone[lang]} ↗
      </a>
      <div class="evidence">
        <div>${text('解剖参考', 'Anatomical reference')} · ${item.parcel[lang]}</div>
        <strong>${item.concepts[lang]}</strong>
        <dl>
          <div><dt>MNI152 · mm</dt><dd>${item.mni.join(', ')}</dd></div>
          <div><dt>${text('研究数', 'Studies')}</dt><dd>${item.roi_studies.toLocaleString('en')}</dd></div>
          <div><dt>${text('体积', 'Volume')}</dt><dd>${item.volume_cm3} cm³</dd></div>
        </dl>
        <small>NeuroStore 2026-11 · ${text('概念关联与统计对应整个分区', 'Associations and counts for the whole parcel')}</small>
      </div>
      <a class="primary" href="${link(item.link)}">
        ${text('在 3D_brain 主站打开此脑区', 'Open this region in 3D_brain')} →
      </a>
    </article>
    <nav class="gallery" aria-label="${text('明星脑区', 'Landmarks')}">
      ${STAR_REGIONS.map(
        (region, position) => `
        <button id="star-${region.id}" aria-pressed="${position === index}">
          <span>${number(position)}</span>${region.short || region.title[lang]}
        </button>`,
      ).join('')}
    </nav>
  `,
    item,
  );
  main.querySelector('#criteria').onclick = showCriteria;
  main.querySelectorAll('.gallery button').forEach((button, position) => {
    button.onclick = () => showStar(position);
  });
}

window.addEventListener(
  'wheel',
  (event) => {
    if (!main.matches('.primer') || matchMedia('(max-width: 960px)').matches) return;
    if (event.ctrlKey || Math.abs(event.deltaY) < 3 || performance.now() - lastStep < 650) return;
    if (
      event.target.closest('article') &&
      main.querySelector('article').scrollHeight > main.querySelector('article').clientHeight
    )
      return;
    lastStep = performance.now();
    showChapter(chapter + Math.sign(event.deltaY));
  },
  { passive: true },
);

window.addEventListener('keydown', (event) => {
  if (!main.matches('.primer') || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  showChapter(chapter + (event.key === 'ArrowDown' ? 1 : -1));
});

mountGuide({
  query: 'room',
  englishTitle: 'Interactive Brain Primer & Landmarks',
  rooms: [
    { id: 'primer', zh: '认识大脑', en: 'Brain primer' },
    { id: 'stars', zh: '明星脑区', en: 'Landmarks' },
  ],
  render: (room) => (room === 'stars' ? showStar(star) : showChapter(chapter)),
});
