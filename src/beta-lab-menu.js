/**
 * Topbar "测试 / Beta" experimental-features hub.
 *
 * Dynamically mounts a restrained "测试 / Beta" trigger at the far right of
 * `.hud-right` plus a Popover API menu listing all experimental features with
 * honest validation disclaimers and direct launch shortcuts, while adding zero
 * bytes to `docs/index.html`.
 */

const FLASK_ICON_SVG =
  '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" ' +
  'stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M8 3.2h4M8.8 3.2v4.3l-3.7 6.4a1.6 1.6 0 0 0 1.4 2.4h7a1.6 1.6 0 0 0 1.4-2.4l-3.7-6.4V3.2"/>' +
  '<path d="M6.8 11.8h6.4"/>' +
  '</svg>';

export function mountBetaLabMenu({
  document,
  getLanguage = () => 'zh',
  isAnimalEdition = false,
  isEmbedded = () => false,
  onTryGeneLens = () => {},
  onTryReferenceMaps = () => {},
  onOpenCoordTable = () => {},
  onTryGmWmLinkage = () => {},
  onOpenFourViewExport = () => {},
  onTryCuratedAliases = () => {},
  onOpenBrainPrimer = () => {},
  onOpenInteractiveManual = () => {},
  onOpenFeedback = () => {},
  onAnchorPopover = () => {},
} = {}) {
  const topActions = document.querySelector('.hud-right.top-actions');
  if (!topActions || isAnimalEdition) {
    return {
      button: null,
      popover: null,
      setLanguage() {},
      open() {},
      close() {},
    };
  }

  const button = document.createElement('button');
  button.id = 'betaLabButton';
  button.type = 'button';
  button.className = 'hud-quiet hud-beta';
  button.setAttribute('popovertarget', 'betaLabMenu');

  const iconWrap = document.createElement('span');
  iconWrap.className = 'beta-btn-icon';
  iconWrap.innerHTML = FLASK_ICON_SVG;
  const labelSpan = document.createElement('span');
  labelSpan.className = 'beta-btn-label';
  button.append(iconWrap, labelSpan);

  // Place at the far right of the topbar menu cluster as requested.
  topActions.append(button);

  const popover = document.createElement('div');
  popover.id = 'betaLabMenu';
  popover.setAttribute('popover', 'auto');
  popover.className = 'popover beta-lab-popover';

  const head = document.createElement('div');
  head.className = 'popover-head beta-lab-head';
  const titleEl = document.createElement('h2');
  titleEl.id = 'betaLabTitle';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'quiet';
  closeBtn.setAttribute('popovertarget', 'betaLabMenu');
  closeBtn.setAttribute('popovertargetaction', 'hide');
  head.append(titleEl, closeBtn);
  popover.setAttribute('aria-labelledby', 'betaLabTitle');

  const disclaimer = document.createElement('p');
  disclaimer.className = 'beta-lab-disclaimer';

  const list = document.createElement('div');
  list.className = 'beta-lab-list';

  const footer = document.createElement('div');
  footer.className = 'beta-lab-footer';
  const feedbackBtn = document.createElement('button');
  feedbackBtn.id = 'betaLabFeedbackBtn';
  feedbackBtn.type = 'button';
  feedbackBtn.className = 'card-foot-link';
  footer.append(feedbackBtn);

  popover.append(head, disclaimer, list, footer);
  document.body.append(popover);

  function close() {
    if (popover.matches(':popover-open')) {
      popover.hidePopover();
    }
  }

  function open() {
    if (isEmbedded()) return;
    if (!popover.matches(':popover-open')) {
      popover.showPopover();
    }
  }

  function buildItem({ id, title, desc, onClick }) {
    const item = document.createElement('button');
    item.id = id;
    item.type = 'button';
    item.className = 'beta-lab-item';

    const row = document.createElement('span');
    row.className = 'beta-lab-item-head';
    const titleNode = document.createElement('strong');
    titleNode.textContent = title;
    const arrowNode = document.createElement('span');
    arrowNode.className = 'beta-lab-arrow';
    arrowNode.setAttribute('aria-hidden', 'true');
    arrowNode.textContent = '→';
    row.append(titleNode, arrowNode);

    const descNode = document.createElement('span');
    descNode.className = 'beta-lab-item-desc';
    descNode.textContent = desc;

    item.append(row, descNode);
    item.onclick = () => {
      close();
      onClick();
    };
    return item;
  }

  function render() {
    const en = getLanguage() === 'en';
    const hidden = isEmbedded();
    button.hidden = hidden;
    labelSpan.textContent = en ? 'Beta' : '测试';
    button.title = en
      ? 'Experimental features under active testing (does not affect stable core tools)'
      : '测试中的实验性新功能（不影响主站核心稳定功能）';
    button.setAttribute('aria-label', en ? 'Beta experimental features' : '测试功能入口');

    titleEl.textContent = en ? 'Experimental Features (Beta)' : '实验性功能（测试）';
    closeBtn.textContent = en ? 'Close' : '关闭';
    disclaimer.textContent = en
      ? 'These new features are marked (Beta) while under active validation and refinement. Core atlas viewing and stable workflows remain unaffected.'
      : '以下新功能尚在持续测试与打磨中，主站各处也会标注「（测试）」提示；不影响主站核心图谱与稳定功能。';

    const multimodalItems = hidden ? [] : [
      {
        id: 'betaTryGeneLens',
        title: en
          ? 'Start from Genes · AHBA Transcriptomics (Beta)'
          : '从基因开始 · AHBA 转录组（测试）',
        desc: en
          ? 'Explore regional expression of individual genes and curated gene sets.'
          : '查看单个基因或精选基因集在各脑区的相对表达。',
        onClick: onTryGeneLens,
      },
      {
        id: 'betaTryReferenceMaps',
        title: en
          ? 'Reference Maps · Neuromaps, ENIGMA & NeuroMark (Beta)'
          : '参考脑图 · Neuromaps、ENIGMA 与 NeuroMark（测试）',
        desc: en
          ? 'Browse receptor, MEG, metabolic, microstructure, gradient and case-control maps, plus 105 NeuroMark 2.2 ICA networks.'
          : '浏览受体、电生理、代谢、微结构、功能梯度、病例对照差异脑图，以及 NeuroMark 2.2 的 105 个 ICA 网络。',
        onClick: onTryReferenceMaps,
      },
    ];
    const items = [
      {
        id: 'betaTryBrainPrimer',
        title: en
          ? 'Interactive Brain Primer & Landmarks (Beta)'
          : '认识大脑与明星脑区（测试）',
        desc: en
          ? 'Explore the human brain in eight chapters and six landmark portraits.'
          : '跟随八个章节认识大脑，近看六处经典脑区。',
        onClick: onOpenBrainPrimer,
      },
      {
        id: 'betaTryManual',
        title: en
          ? '3D_brain Interactive User Manual (Beta)'
          : '3D_brain 交互使用手册（测试）',
        desc: en
          ? 'Try four ways to explore, adjust a live model and compare rendering settings.'
          : '体验四大探索入口，动手调整显示设置，对比实拍画质。',
        onClick: onOpenInteractiveManual,
      },
      ...multimodalItems,
      {
        id: 'betaTryCoordTable',
        title: en ? 'Paper Coordinate Table 3D Projection (Beta)' : '论文坐标表 3D 批量投影（测试）',
        desc: en
          ? 'Paste MNI152 tables (CSV / Excel / PDF), render signed 3D spheres, tally networks & export CSV.'
          : '粘贴论文 MNI152 坐标表，批量呈现正负 3D 激活球、统计功能网络并导出 CSV。',
        onClick: onOpenCoordTable,
      },
      {
        id: 'betaTryGmWm',
        title: en ? 'GM ↔ WM Tract Linkage & Circuit (Beta)' : '灰白质纤维束联动与环路（测试）',
        desc: en
          ? 'Overlay HCP-1065 white-matter streamlines linked to selected gray-matter ROIs inside glass brain.'
          : '选中灰质脑区后叠加 HCP-1065 关联白质流线，多选脑区自动区分双端直连与同束共联。',
        onClick: onTryGmWmLinkage,
      },
      {
        id: 'betaTryFourView',
        title: en ? '4-View Transparent PNG & Full View URL (Beta)' : '论文四视图透明导出与完整链接（测试）',
        desc: en
          ? 'Export 2×2 high-DPI transparent PNG figures and copy reproducible view-state links.'
          : '一键导出全脑 / 皮层内外侧高清透明背景 PNG，并支持复制包含视角与叠加层的完整链接。',
        onClick: onOpenFourViewExport,
      },
      {
        id: 'betaTryAliases',
        title: en ? 'Curated Functional Landmark Dictionary (Beta)' : '精选神经科学功能地标词典（测试）',
        desc: en
          ? 'Search 60 curated bilingual abbreviations & deep nuclei (PAG, aINS, STN, rTPJ, rACC, FFA).'
          : '新增 60 项高频文献缩写与深部核团定位（PAG、aINS、STN、rTPJ、rACC、FFA 等）。',
        onClick: onTryCuratedAliases,
      },
    ];

    list.replaceChildren(...items.map(buildItem));
    feedbackBtn.textContent = en
      ? 'Spotted an issue in Beta? Send feedback →'
      : '测试中发现问题或建议？欢迎反馈 →';
  }

  feedbackBtn.onclick = () => {
    close();
    onOpenFeedback();
  };

  onAnchorPopover('betaLabMenu', 'betaLabButton', false);
  render();

  return {
    button,
    popover,
    setLanguage: render,
    open,
    close,
  };
}
