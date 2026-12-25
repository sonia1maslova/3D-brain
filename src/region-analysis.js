import { Color } from 'three';
import { networkCoverageColor } from './mesh-style.js';
import {
  NETWORK_SCHEMES,
  NCT_TOOLBOX_URL,
  getNetworkSchemeMeta,
} from './network-schemes.js';

/** Present frozen atlas results without treating names or application IDs as data identity. */
export function getRegionAnalysis(context, functionalData, networkData) {
  const supported = context?.mode === 'volume' || (context?.mode === 'surface' && ['fsLR32k', 'fsaverage5'].includes(context.templateId));
  const anatomical = context?.mode === 'volume' && context?.source === 'atlas';
  const builtin = supported && (context?.source === 'demo' || anatomical) && Boolean(context.canonicalName);
  const custom = context?.mode === 'volume' && context?.source === 'user' && context.customResult?.kind === '3d-brain-custom-analysis' ? context.customResult : null;
  const atlasKey = context?.mode === 'surface' ? context.templateId : 'volume';
  const key = custom || anatomical ? `label:${context.labelId}` : context?.canonicalName;
  const functions = custom?.functional || context?.atlasResults?.functional || (!anatomical ? functionalData : null);
  const networks = custom?.network || context?.atlasResults?.network || (!anatomical ? networkData : null);
  const functional = (custom || builtin) ? functions?.regions?.[key] || null : null;
  const networkAtlas = (custom || builtin) ? networks?.atlases?.[atlasKey] || null : null;
  const network = networkAtlas?.regions?.[key] || null;
  const candidate = network?.center || context?.fallbackCenter;
  const center = Array.isArray(candidate) && candidate.length === 3 && candidate.every(Number.isFinite) ? [...candidate] : null;
  const tissue = context?.tissue || 'gray-matter';
  const anatomyOnly = Boolean(context?.anatomyOnly || tissue === 'white-matter');
  const species = context?.species || 'human';
  const spaceLabelZh = context?.spaceLabelZh || null;
  const spaceLabelEn = context?.spaceLabelEn || null;
  const tractMeta = context?.tractMeta || null;
  const tractFamilies = Array.isArray(context?.tractFamilies) ? context.tractFamilies : null;
  return { builtin, custom: Boolean(custom), functional, network, networkAtlas, center,
    tissue, anatomyOnly, species, spaceLabelZh, spaceLabelEn, tractMeta, tractFamilies,
    atlasId: context?.atlasId || null,
    atlasName: context?.atlasName || '',
    analysis: functions?.analysis || {}, profile: custom?.profile,
    analysisStatus: context?.analysisStatus, analysisMessage: context?.analysisMessage, analysisSpace: context?.analysisSpace,
    centerLabel: spaceLabelZh || (context?.mode === 'surface' ? '模板中心 mm' : builtin || custom ? 'MNI中心 mm' : '图谱中心 mm'),
    surface: context?.mode === 'surface', canonicalName: context?.canonicalName || '' };
}

export function positiveAssociations(rankings, { alpha = 0.05, limit = 3 } = {}) {
  return (Array.isArray(rankings) ? rankings : []).filter(row =>
    Number.isFinite(row.z_association_raw) && row.z_association_raw > 0 &&
    Number.isFinite(row.q_association_bh) && row.q_association_bh >= 0 && row.q_association_bh < alpha &&
    Number.isFinite(row.q_fisher_bh) && row.q_fisher_bh >= 0 && row.q_fisher_bh < alpha)
    .sort((a, b) => b.z_association_raw - a.z_association_raw || String(a.concept_id).localeCompare(String(b.concept_id)))
    .slice(0, limit);
}

export function coveredNetworks(network, reference, scheme, selectedIds = null) {
  const definitions = new Map((reference?.networks || []).map(row => [String(row.id), row]));
  return (network?.networks?.[scheme]?.overlaps || [])
    .filter(row => Number.isFinite(row.fraction) && row.fraction > 0 && row.fraction <= 1 + 1e-8)
    .filter(row => selectedIds === null || selectedIds.has(String(row.id)))
    .map(row => ({ ...definitions.get(String(row.id)), ...row }))
    .sort((a, b) => b.fraction - a.fraction || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
}

export function formatCoverage(fraction) {
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 + 1e-8) return '—';
  if (fraction > 0 && fraction < 0.001) return '<0.1%';
  return (Math.min(1, fraction) * 100).toFixed(1).replace(/\.0$/, '') + '%';
}

export function safeEvidenceURL(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; }
  catch { return null; }
}

const termName = (term, language) => language === 'en' ? term.concept_name : term.name_zh || term.concept_name;
const networkName = (row, language) => language === 'en' ? row.name_en || `Network ${row.id}` : row.name_zh || row.name_en || `网络 ${row.id}`;
const networkShortName = (row, language) => language === 'en'
  ? (row.short_en || row.name_en || `Network ${row.id}`)
  : (row.short_zh || row.name_zh || row.name_en || `网络 ${row.id}`);
const color = value => /^#[\da-f]{6}$/i.test(value || '') ? value : '#566366';
const coordinateText = center => center ? center.map(n => (Object.is(n, -0) ? 0 : n).toFixed(1)).join(', ') : '—';
const formatAxisMm = n => `${(Object.is(n, -0) ? 0 : n).toFixed(1)} mm`;
const setCssVar = (el, name, value) => {
  if (typeof el?.style?.setProperty === 'function') el.style.setProperty(name, value);
  else if (el?.style) el.style[name] = value;
};
const probabilityText = value => Number.isFinite(value) ? value === 0 ? '<1e-300' : value < .001 ? value.toExponential(2) : value.toFixed(3) : '—';

/** The docked profile and the detail dialog read the same frozen results. */
export function createRegionAnalysisUI({
  document,
  functionalData,
  networkData,
  getContext,
  getRegions,
  getLanguage,
  getSelected,
  getActiveConcept = () => null,
  isProbeMode = () => false,
  onHighlight,
  onNetworkSelect = () => {},
  onSchemeChange = () => {},
  onSchemeMenuOpen = () => {},
  onOpenNeuromark = null,
}) {
  const byId = id => document.getElementById(id);
  const summary = byId('regionSummary'), schemeSelect = byId('networkScheme');
  const schemeBtn = byId('networkSchemeBtn'), schemeLabel = byId('networkSchemeLabel');
  const schemeMenu = byId('networkSchemeMenu');
  const filters = byId('networkFilters'), detail = byId('regionAnalysis'), highlight = byId('highlightNetwork');
  const pillsHost = byId('networkPills');
  const schemeWrap = schemeSelect?.closest?.('.network-reference') || null;
  const filterBtn = byId('networkFilterBtn');
  const selectedNetworks = Object.create(null);
  const highlightedNetworks = Object.create(null);
  let highlightedTractFamily = '';
  let activeSchemeAnchor = null;
  const getSelectedFilter = (id) => (Object.hasOwn(selectedNetworks, id) ? selectedNetworks[id] : null);
  const getHighlightedId = (id) => (Object.hasOwn(highlightedNetworks, id) ? highlightedNetworks[id] : '');
  const isWhiteMatterContext = (context) => context?.mode === 'volume' && context?.tissue === 'white-matter';
  const isPureAnatomyContext = (context) => context?.mode === 'volume' && Boolean(context?.anatomyOnly || context?.tissue === 'white-matter');
  const familyName = (family, lang) => lang === 'en'
    ? (family.name_en || family.id)
    : (family.name_zh || family.name_en || family.id);
  const familyDesc = (family, lang) => lang === 'en'
    ? (family.desc_en || '')
    : (family.desc_zh || family.desc_en || '');
  const scheme = () => schemeSelect.value || 'yeo7';
  const activeNetworkDataset = () => {
    const context = getContext(null);
    return context?.customResult?.network || context?.atlasResults?.network || (context?.source !== 'atlas' ? networkData : null);
  };
  const reference = (schemeId = scheme()) => {
    const dataset = activeNetworkDataset();
    const meta = getNetworkSchemeMeta(schemeId);
    return dataset?.references?.[schemeId] || { name: meta?.name || schemeId, networks: [] };
  };
  const modelFor = id => getRegionAnalysis(getContext(id), functionalData, networkData);
  const alphaFor = model => Number.isFinite(model.analysis?.alpha) ? model.analysis.alpha : .05;
  const make = (tag, className, text) => {
    const el = document.createElement(tag); if (className) el.className = className;
    if (text !== undefined) el.textContent = text; return el;
  };
  const section = (parent, title) => { const el = make('section', 'analysis-section'); el.append(make('h3', '', title)); parent.append(el); return el; };
  const en = () => getLanguage() === 'en';
  const locale = () => en() ? 'en-US' : 'zh-CN';
  const centerCaption = model => en()
    ? (model.spaceLabelEn || (model.surface ? 'Template Center (mm)' : model.builtin || model.custom ? 'MNI Center (mm)' : 'Atlas Center (mm)'))
    : (model.spaceLabelZh || model.centerLabel);
  function functionsMessage(model) {
    if (!model.functional && model.analysisStatus === 'loading-functional') return en() ? 'Loading functional associations…' : '正在载入文献功能关联…';
    if (!model.functional && ['preparing', 'queued', 'running'].includes(model.analysisStatus)) return en() ? 'Computing functional associations…' : '正在计算功能关联…';
    if (!model.functional && model.analysisStatus === 'space-required') return en() ? 'Declare MNI152 space to run analysis' : '声明MNI152空间后可自动分析';
    if (!model.functional && ['error', 'cancelled', 'unavailable'].includes(model.analysisStatus)) {
      if (en()) return model.analysisStatus === 'cancelled' ? 'Computation stopped' : model.analysisStatus === 'unavailable' ? 'Decoder assets unavailable; retry in Analysis' : 'Incomplete; retry in Analysis';
      return model.analysisStatus === 'cancelled' ? '计算已停止' : model.analysisStatus === 'unavailable' ? '分析索引暂不可用，可在“分析”中重试' : '计算未完成，可在“分析”中重试';
    }
    if (!model.functional && model.builtin && model.network) return en() ? 'No precomputed functional stats for this atlas (functional networks supported)' : '该图谱暂未附带文献功能统计（已支持 8 套脑网络覆盖）';
    if (!model.functional) return en() ? 'Not computed yet' : '尚未计算';
    if (model.functional.status && !['ok', 'complete', 'computed'].includes(model.functional.status)) return en() ? 'Insufficient evidence' : '证据不足，无法估计';
    return en() ? 'No FDR-significant positive associations' : '暂无通过校正的正向关联';
  }
  function renderFunctions(parent, model) {
    const items = positiveAssociations(model.functional?.rankings, { alpha: alphaFor(model) });
    if (!items.length) { parent.append(make('p', 'analysis-empty', functionsMessage(model))); return; }
    const list = make('ul', 'analysis-functions');
    for (const term of items) list.append(make('li', '', termName(term, getLanguage())));
    parent.append(list);
  }
  function renderNetworks(parent, model, useFilter) {
    const currentScheme = scheme();
    const rows = coveredNetworks(model.network, reference(), currentScheme, useFilter ? getSelectedFilter(currentScheme) : null);
    if (!rows.length) {
      const unfiltered = coveredNetworks(model.network, reference(), currentScheme);
      const hasSchemeData = Boolean(model.network?.networks?.[currentScheme]);
      const pending = ['preparing', 'queued', 'running'].includes(model.analysisStatus);
      let emptyMsg;
      if (!model.network) {
        emptyMsg = pending
          ? (en() ? 'Computing network overlap…' : '正在计算网络覆盖…')
          : (en() ? 'Not computed yet' : '尚未计算');
      } else if (!hasSchemeData) {
        emptyMsg = en()
          ? `${reference().name} is not included in this saved analysis snapshot.`
          : `当前已保存的分析快照不含 ${reference().name} 参照（重新计算后即可查看）。`;
      } else if (unfiltered.length) {
        emptyMsg = en() ? 'No matching networks in current filter' : '当前筛选没有覆盖网络';
      } else {
        emptyMsg = en() ? 'No overlap with this network atlas' : '与此网络图谱无重叠';
      }
      parent.append(make('p', 'analysis-empty', emptyMsg));
      return;
    }
    const list = make('ul', 'analysis-networks');
    for (const row of rows) {
      const item = make('li', 'analysis-network-row'); item.dataset.networkId = String(row.id); item.dataset.fraction = String(row.fraction);
      const top = make('div', 'analysis-network-head');
      const label = make('span', 'analysis-network-name'); const swatch = make('i', 'analysis-network-swatch'); const tint = color(row.color); swatch.style.backgroundColor = tint; swatch.setAttribute('aria-hidden', 'true');
      label.append(swatch, document.createTextNode(networkName(row, getLanguage())));
      top.append(label, make('span', 'analysis-network-value', formatCoverage(row.fraction)));
      const bar = make('span', 'analysis-network-bar'); bar.setAttribute('aria-hidden', 'true');
      const fill = make('i', 'analysis-network-fill'); fill.style.width = `${Math.max(1.5, Math.min(100, row.fraction * 100)).toFixed(1)}%`; fill.style.backgroundColor = tint;
      bar.append(fill);
      item.append(top, bar); list.append(item);
    }
    parent.append(list);
  }
  function renderEvidence(parent, terms, { grouped = true } = {}) {
    if (!terms.some(term => term.supporting_examples?.length)) return;
    const evidence = make('details', 'analysis-evidence');
    const studyCount = terms.reduce(
      (sum, term) => sum + Math.min(3, (term.supporting_examples || []).length),
      0,
    );
    const summaryEl = make('summary');
    summaryEl.append(
      make('span', '', en() ? 'Supporting Studies' : '支持文献示例'),
      make(
        'span',
        'disclosure-meta',
        en() ? `NeuroStore · ${studyCount}` : `NeuroStore · ${studyCount} 篇`,
      ),
    );
    evidence.append(summaryEl);
    for (const term of terms) {
      const examples = term.supporting_examples || [];
      if (!examples.length) continue;
      if (grouped) evidence.append(make('h4', '', termName(term, getLanguage())));
      const list = make('ol');
      for (const paper of examples.slice(0, 3)) {
        const li = make('li'), title = paper.title || paper.name || (en() ? `Study ${paper.study_id}` : `研究 ${paper.study_id}`);
        const href = safeEvidenceURL(paper.url);
        if (href) {
          const link = make('a', '', title);
          link.href = href; link.target = '_blank'; link.rel = 'noreferrer noopener'; li.append(link);
        } else li.append(document.createTextNode(title));
        const source = [Array.isArray(paper.authors) ? paper.authors.join(', ') : paper.authors, paper.publication].filter(Boolean).join(' · ');
        if (source) li.append(make('span', 'analysis-bibliography', source));
        if (href && /neurostore\.org\/api\/studies\//.test(href)) li.append(make('span', 'analysis-bibliography', en() ? 'NeuroStore study record' : '链接为NeuroStore研究记录'));
        list.append(li);
      }
      evidence.append(list);
    }
    evidence.append(make('p', 'control-note', en() ? 'Supporting studies report both an in-ROI coordinate and the concept tag; contrast-level correspondence is not manually curated.' : '支持文献同时有区内坐标和概念标签。两项信息的实验对比对应关系尚未逐篇核实。'));
    parent.append(evidence);
  }

  function renderFocusedTerm(parent, extra, model, concept) {
    const title = getLanguage() === 'en' ? concept.name : concept.nameZh || concept.name;
    const body = section(parent, title);
    body.classList.add('focused-association');
    body.dataset.conceptId = concept.id;
    const row = model.functional?.rankings?.find(term => term.concept_id === concept.id);
    if (!row) {
      body.append(make('p', 'analysis-empty', en() ? 'No statistics for this concept in this region.' : '当前脑区暂无此概念的统计结果。'));
      return;
    }
    const measures = make('dl', 'association-measures');
    const z = Number.isFinite(row.z_association_raw) ? row.z_association_raw.toFixed(2) : '—';
    for (const [label, value] of [['signed z', z], [en() ? 'Chi2 q' : '卡方 q', probabilityText(row.q_association_bh)], ['Fisher q', probabilityText(row.q_fisher_bh)]]) {
      const pair = make('div'); pair.append(make('dt', '', label), make('dd', '', value)); measures.append(pair);
    }
    body.append(measures);
    const passes = positiveAssociations([row]).length === 1;
    if (model.surface || !passes) body.append(make('p', 'control-note', passes
      ? (en() ? 'Association derived from the paired MNI volume ROI.' : '关联来自配套的 MNI 体积 ROI。')
      : (en() ? 'This region did not pass the positive dual-FDR heatmap threshold.' : '这个脑区未达到热图的正向双校正条件。')));

    const evidence = section(extra, en() ? 'Study Contingency Table' : '研究数四格表');
    const table = make('table', 'analysis-table association-table');
    const head = make('thead'), header = make('tr');
    for (const label of (en() ? ['Study Group', 'Tagged', 'Untagged'] : ['研究组', '有概念标注', '未记录标注'])) {
      const cell = make('th', '', label); cell.scope = 'col'; header.append(cell);
    }
    head.append(header); table.append(head);
    const tbody = make('tbody');
    for (const [label, marked, other] of [
      [en() ? 'In-ROI coord' : '有区内坐标', row.roi_term_studies, row.roi_nonterm_studies],
      [en() ? 'Background' : '其余研究', row.background_term_studies, row.background_nonterm_studies]
    ]) {
      const tr = make('tr'), group = make('th', '', label); group.scope = 'row'; tr.append(group);
      for (const value of [marked, other]) tr.append(make('td', 'num', Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString(locale()) : '—'));
      tbody.append(tr);
    }
    table.append(tbody); evidence.append(table);
    if (row.supporting_examples?.length) renderEvidence(evidence, [row], { grouped: false });
    else evidence.append(make('p', 'analysis-empty', en() ? 'No supporting citations attached.' : '这份结果未附支持文献题录。'));
  }

  function conciseTractAliases(tractMeta) {
    const raw = Array.isArray(tractMeta?.aliases) ? tractMeta.aliases : [];
    const seenNormalized = new Set();
    const acronyms = [];
    const sideAcronyms = [];
    const zhAliases = [];
    const otherAliases = [];
    const skip = new Set([
      String(tractMeta?.nameZh || '').trim().toLowerCase(),
      String(tractMeta?.nameEn || '').trim().toLowerCase(),
    ]);
    for (const item of raw) {
      const clean = String(item || '').trim();
      const lower = clean.toLowerCase();
      const normalizedKey = lower.replace(/[\s_-]+/g, '');
      if (!clean || skip.has(lower) || seenNormalized.has(normalizedKey)) continue;
      if (/^(?:left|right|左侧|右侧)\s*[A-Z]{2,6}/i.test(clean)) continue;
      seenNormalized.add(normalizedKey);
      if (/^[A-Z0-9]{2,6}(?:[-/][A-Za-z0-9]{1,3})?$/.test(clean)) acronyms.push(clean);
      else if (/^[LR][-\s_][A-Z0-9]{2,6}(?:[-/][A-Za-z0-9]{1,3})?$/.test(clean)) {
        sideAcronyms.push(clean.replace(/[\s_]+/g, '-'));
      } else if (/[\u4e00-\u9fff]/.test(clean) && clean.length <= 12) zhAliases.push(clean);
      else if (clean.length <= 28) otherAliases.push(clean);
    }
    return [...acronyms, ...sideAcronyms.slice(0, 1), ...zhAliases, ...otherAliases].slice(0, 5);
  }

  function renderWhiteMatterSummary(model, more) {
    const lang = getLanguage();
    const meta = model.tractMeta || {};
    const isWm = model.tissue === 'white-matter';
    const family = meta.family || (model.tractFamilies || []).find((row) => row.id === meta.group) || null;
    if (family) {
      const familyHeading = isWm
        ? (en() ? 'Tract Family' : '纤维分类')
        : (en() ? 'Anatomical Division' : '解剖大类');
      const familySec = section(summary, familyHeading);
      const badge = make('div', 'wm-family-badge');
      const familyColor = color(family.color);
      setCssVar(badge, '--family-color', familyColor);
      const dot = make('i', 'analysis-network-swatch');
      dot.style.backgroundColor = familyColor;
      dot.setAttribute('aria-hidden', 'true');
      badge.append(dot, make('strong', '', familyName(family, lang)));
      familySec.append(badge);
      const desc = familyDesc(family, lang);
      if (desc) familySec.append(make('p', 'control-note', desc));
    }
    const course = lang === 'en' ? (meta.pathwayEn || meta.pathwayZh) : (meta.pathwayZh || meta.pathwayEn);
    if (course) {
      const courseHeading = isWm
        ? (en() ? 'Anatomical Course' : '解剖走行与连通结构')
        : (en() ? 'Anatomical Overview' : '解剖定位与简述');
      const pathwaySec = section(summary, courseHeading);
      pathwaySec.append(make('p', 'wm-pathway-text', course));
    }
    const aliasChips = conciseTractAliases(meta);
    if (meta.isStreamlines) {
      const decRow = make('div', 'wm-dec-legend');
      for (const [hex, label] of (en()
        ? [['#e83d45', 'L–R'], ['#29b86b', 'A–P'], ['#3875eb', 'S–I']]
        : [['#e83d45', '红 · 左右'], ['#29b86b', '绿 · 前后'], ['#3875eb', '蓝 · 上下']])) {
        const chip = make('span', 'wm-dec-chip');
        const dot = make('i', 'analysis-network-swatch');
        dot.style.backgroundColor = hex;
        dot.setAttribute('aria-hidden', 'true');
        chip.append(dot, document.createTextNode(label));
        decRow.append(chip);
      }
      more.append(decRow);
    }

    const metaDisclosure = make('details', 'analysis-evidence wm-meta-disclosure');
    const summaryRow = make('summary');
    const titleText = aliasChips.length
      ? (en() ? 'Aliases & Atlas Scope' : '常用缩写与图谱说明')
      : (en() ? 'Atlas & Coordinate Scope' : '图谱与坐标说明');
    const badgeText = aliasChips.length
      ? (en() ? `${aliasChips.length} aliases` : `${aliasChips.length} 个缩写`)
      : (en() ? 'Anatomy only' : '纯解剖');
    summaryRow.append(make('span', '', titleText), make('span', 'disclosure-meta', badgeText));
    metaDisclosure.append(summaryRow);

    if (aliasChips.length) {
      const list = make('ul', 'wm-alias-list');
      for (const alias of aliasChips) {
        list.append(make('li', '', alias));
      }
      metaDisclosure.append(list);
    }
    metaDisclosure.append(
      make(
        'p',
        'control-note wm-scope-note',
        isWm
          ? (en()
              ? 'White-matter tract atlases present pure structural anatomy and do not apply cortical Yeo spatial overlap or gray-matter fMRI peak decoding.'
              : '白质纤维束图谱仅呈现纯结构解剖信息，不套用皮层 Yeo 空间重叠或灰质 fMRI 峰值解码。')
          : (en()
              ? 'Animal brain atlases show structural anatomy and species-standard stereotaxic coordinates without human Yeo networks or human fMRI decoding.'
              : '动物脑图谱仅呈现结构解剖与该物种标准立体定位坐标，不套用人脑 Yeo 脑网络或人类 fMRI 文献解码。'),
      ),
    );
    more.append(metaDisclosure);
  }

  function renderWhiteMatterDetails(model) {
    const lang = getLanguage();
    const meta = model.tractMeta || {};
    const isWm = model.tissue === 'white-matter';
    const family = meta.family || (model.tractFamilies || []).find((row) => row.id === meta.group) || null;

    if (family) {
      const familySec = section(detail, isWm ? (en() ? 'Tract Family' : '纤维分类') : (en() ? 'Anatomical Division' : '解剖大类'));
      const badge = make('div', 'wm-family-badge');
      const familyColor = color(family.color);
      setCssVar(badge, '--family-color', familyColor);
      const dot = make('i', 'analysis-network-swatch');
      dot.style.backgroundColor = familyColor;
      dot.setAttribute('aria-hidden', 'true');
      badge.append(dot, make('strong', '', familyName(family, lang)));
      familySec.append(badge);
      const desc = familyDesc(family, lang);
      if (desc) familySec.append(make('p', 'control-note', desc));
    }

    const course = lang === 'en' ? (meta.pathwayEn || meta.pathwayZh) : (meta.pathwayZh || meta.pathwayEn);
    if (course) {
      const pathwaySec = section(detail, isWm ? (en() ? 'Anatomical Course' : '解剖走行与连通结构') : (en() ? 'Anatomical Overview' : '解剖定位与简述'));
      pathwaySec.append(make('p', 'wm-pathway-text', course));
    }

    const atlasNoteSec = section(detail, en() ? 'Atlas & Space Notes' : '图谱与数据说明');
    if (meta.isStreamlines) {
      atlasNoteSec.append(
        make(
          'p',
          'control-note',
          en()
            ? `HCP-1065 bundle: ${meta.sourceName || model.canonicalName || '—'} · ${meta.streamlineCount || '—'} representative MNI152NLin6Asym streamlines (median bundle length ${meta.meanLengthMm || '—'} mm).`
            : `HCP-1065 纤维束标识：${meta.sourceName || model.canonicalName || '—'} · ${meta.streamlineCount || '—'} 条 MNI152NLin6Asym 代表性流线（中位束长 ${meta.meanLengthMm || '—'} mm）。`,
        ),
      );
      atlasNoteSec.append(
        make(
          'p',
          'control-note',
          en()
            ? 'Streamlines were transformed from ICBM152 2009a Nonlinear Asymmetric to MNI152NLin6Asym via the verified TemplateFlow nonlinear composite transform and shaded as 3D micro-tubes with DTI direction-encoded RGB (Red = L–R, Green = A–P, Blue = S–I).'
            : '真实群体平均纤维流线由 ICBM152 2009a 经官方 TemplateFlow 非线性变换映射至 MNI152NLin6Asym 标准空间，默认采用 DTI 方向着色（红 = 左右、绿 = 前后、蓝 = 上下）。',
        ),
      );
    } else if (model.species === 'mouse') {
      atlasNoteSec.append(
        make(
          'p',
          'control-note',
          en()
            ? `Allen CCFv3 region: ${meta.sourceName || model.canonicalName || '—'} (source ontology ID ${meta.sourceId ?? '—'}). Coordinates are in mm relative to mouse Bregma (ML, AP, DV; negative DV = ventral depth).`
            : `Allen CCFv3 分区标识：${meta.sourceName || model.canonicalName || '—'}（官方本体 ID ${meta.sourceId ?? '—'}）。坐标为相对小鼠 Bregma 的立体定位毫米（ML, AP, DV；DV 负值表示向腹侧深度）。`,
        ),
      );
    } else if (model.species === 'macaque') {
      atlasNoteSec.append(
        make(
          'p',
          'control-note',
          en()
            ? `NMT v2.1 (CHARM L4 / SARM L3) region: ${meta.sourceName || model.canonicalName || '—'} (source ID ${meta.sourceId ?? '—'}). Coordinates are in mm in Horsley–Clarke stereotaxic space referenced to Ear Bar Zero (EBZ).`
            : `NMT v2.1（CHARM L4 / SARM L3）分区标识：${meta.sourceName || model.canonicalName || '—'}（源编号 ${meta.sourceId ?? '—'}）。坐标为 Horsley–Clarke 立体定位空间毫米（以耳杆零点 EBZ 为原点）。`,
        ),
      );
    } else {
      atlasNoteSec.append(
        make(
          'p',
          'control-note',
          en()
            ? `White-matter anatomical label: ${meta.sourceName || model.canonicalName || '—'}.`
            : `白质解剖标签：${meta.sourceName || model.canonicalName || '—'}。`,
        ),
      );
    }

    const methods = make('details');
    const isMouse = model.species === 'mouse';
    const isMacaque = model.species === 'macaque';
    methods.append(make('summary', '', isMouse
      ? (en() ? 'Scope & Allen CCFv3 References' : '适用范围与 Allen CCFv3 参考文献')
      : isMacaque
        ? (en() ? 'Scope & NMT v2.1 / CHARM / SARM References' : '适用范围与 NMT v2.1 / CHARM / SARM 参考文献')
        : (en() ? 'Scope & HCP-1065 References' : '适用范围与 HCP-1065 参考文献')));
    methods.append(
      make(
        'p',
        'control-note',
        isWm
          ? (en()
              ? 'Cortical Yeo 7/17 spatial overlap and NeuroStore gray-matter fMRI peak decoding are intentionally omitted for white-matter tracts.'
              : '白质传导束不参与皮层 Yeo 7/17 空间覆盖或灰质 NeuroStore fMRI 峰值功能解码。')
          : (en()
              ? 'Human cortical Yeo 7/17 overlap and NeuroStore human fMRI decoding are intentionally omitted for non-human animal atlases.'
              : '动物脑图谱独立于人脑 MNI152 空间，不套用人脑 Yeo 7/17 网络覆盖或人类 NeuroStore fMRI 文献解码。'),
      ),
    );
    const refs = make('ul', 'wm-ref-list');
    const citations = isMouse
      ? [
          'Wang, Q. et al. (2020). The Allen Mouse Brain Common Coordinate Framework: A 3D Reference Atlas. Cell, 181(4), 936–953.e20.',
          'International Brain Laboratory (IBL) CCFv3 Bregma stereotaxic alignment convention.',
        ]
      : isMacaque
        ? [
            'Jung, B., Taylor, P. A., Seidlitz, J., Sponheim, C., Perkins, P., Ungerleider, L. G., Glen, D., & Messinger, A. (2021). A comprehensive macaque fMRI pipeline and hierarchical atlas. NeuroImage, 235, 117997.',
            'Hartig, R., Glen, D., Jung, B., Logothetis, N. K., Paxinos, G., Garza-Villarreal, E. A., Messinger, A., & Evrard, H. C. (2021). The Subcortical Atlas of the Rhesus Macaque (SARM) for neuroimaging. NeuroImage, 235, 117996.',
          ]
        : [
            'Yeh, F.-C. (2022). Population-based tract-to-region connectome of the human brain and its hierarchical topology. Nature Communications, 13, 4933.',
            'Yeh, F.-C. et al. (2018). Population-averaged atlas of the macroscale human structural connectome and its network topology. NeuroImage, 178, 57–68.',
            'Human Connectome Project, WU-Minn Consortium (PIs: David Van Essen and Kamil Ugurbil; 1U54MH091657).',
          ];
    for (const citation of citations) {
      refs.append(make('li', '', citation));
    }
    methods.append(refs);
    const sourceLink = make(
      'a',
      '',
      isMouse
        ? (en() ? 'Allen Brain Atlas CCFv3 Portal' : 'Allen Brain Atlas CCFv3 官方说明')
        : isMacaque
          ? (en() ? 'NIH NIMH Macaque Template (NMT v2)' : 'NIH NMT v2 / CHARM / SARM 官方说明')
          : (en() ? 'HCP-1065 Tractography Atlas (CC BY-SA 4.0)' : 'HCP-1065 白质流线图谱官方说明（CC BY-SA 4.0）'),
    );
    sourceLink.href = isMouse
      ? 'https://atlas.brain-map.org/'
      : isMacaque
        ? 'https://afni.nimh.nih.gov/pub/dist/doc/htmldoc/nonhuman/macaque_tempatl/template_nmtv2.html'
        : 'https://brain.labsolver.org/hcp_trk_atlas.html';
    sourceLink.target = '_blank';
    sourceLink.rel = 'noreferrer noopener';
    methods.append(sourceLink);
    detail.append(methods);
  }

  function renderSummary(overrideId) {
    const id = overrideId !== undefined ? overrideId : getSelected();
    const evidenceOpen = summary.querySelector('.analysis-evidence')?.open;
    const previousId = summary.dataset.regionId;
    summary.replaceChildren();
    if (id === null || id === undefined) { delete summary.dataset.regionId; return; }
    summary.dataset.regionId = String(id);
    const model = modelFor(id);
    const center = make('div', 'analysis-center');
    center.append(make('span', 'analysis-center-caption', centerCaption(model)));
    if (Array.isArray(model.center) && model.center.length === 3 && model.center.every(Number.isFinite)) {
      const axes = model.species === 'mouse'
        ? (en() ? ['ML', 'AP', 'DV'] : ['ML 左右', 'AP 前后', 'DV 深度'])
        : model.species === 'macaque'
          ? (en() ? ['ML (X)', 'AP (Y)', 'DV (Z)'] : ['ML 左右', 'AP 前后', 'DV 上下'])
          : (en() ? ['X (L–R)', 'Y (P–A)', 'Z (I–S)'] : ['X 左右', 'Y 前后', 'Z 上下']);
      const grid = make('div', 'analysis-center-axes');
      axes.forEach((axisLabel, idx) => {
        const cell = make('div', 'analysis-center-axis');
        cell.append(make('span', '', axisLabel), make('strong', '', formatAxisMm(model.center[idx])));
        grid.append(cell);
      });
      center.append(grid);
    } else {
      center.append(make('span', 'analysis-center-value', coordinateText(model.center)));
    }
    summary.append(center);
    const more = make('div', 'profile-extra');
    if (model.anatomyOnly) {
      renderWhiteMatterSummary(model, more);
      const evidence = more.querySelector('.analysis-evidence');
      if (evidence && previousId === String(id)) evidence.open = Boolean(evidenceOpen);
      summary.append(more);
      return;
    }
    const focus = getActiveConcept();
    if (focus) renderFocusedTerm(summary, more, model, focus);
    else {
      const heading = isProbeMode()
        ? (en() ? 'Containing Region Functions (not point decoding)' : '所属脑区功能参考（非单点局部解码）')
        : model.surface
          ? (en() ? 'Associated Functions · Paired Volume ROI' : '关联功能 · 配套体积ROI')
          : (en() ? 'Associated Functions' : '关联功能');
      const functions = section(summary, heading);
      renderFunctions(functions, model);
    }
    const networks = make('section', 'analysis-section');
    const netHead = make('div', 'analysis-section-head');
    netHead.append(make('h3', '', en() ? 'Network Overlap' : '网络覆盖'));
    const schemeChip = make('button', 'analysis-scheme-chip');
    schemeChip.type = 'button';
    schemeChip.dataset.action = 'open-network-scheme';
    schemeChip.setAttribute('aria-haspopup', 'listbox');
    schemeChip.setAttribute('aria-expanded', String(isSchemeMenuOpen() && activeSchemeAnchor?.dataset?.action === 'open-network-scheme'));
    schemeChip.setAttribute('aria-controls', 'networkSchemeMenu');
    schemeChip.title = en() ? 'Switch functional network taxonomy (8 schemes)' : '切换功能网络参照体系（8 套可选）';
    const chipLabel = make('span', '', reference().name);
    const chipCaret = make('span', 'analysis-scheme-chip-caret', '▾');
    chipCaret.setAttribute('aria-hidden', 'true');
    schemeChip.append(chipLabel, chipCaret);
    netHead.append(schemeChip);
    networks.append(netHead);
    more.append(networks);
    renderNetworks(networks, model, true);
    if (!focus) renderEvidence(more, positiveAssociations(model.functional?.rankings, { alpha: alphaFor(model) }));
    const evidence = more.querySelector('.analysis-evidence');
    if (evidence && previousId === String(id)) evidence.open = Boolean(evidenceOpen);
    summary.append(more);
  }

  function renderDetails(id = getSelected()) {
    detail.replaceChildren(); if (id === null || id === undefined) return;
    const model = modelFor(id), ref = reference(), analysis = model.analysis, alpha = alphaFor(model);
    const summary = section(detail, en() ? 'Center Coordinate' : '中心坐标'); summary.append(make('p', '', `${centerCaption(model)}: ${coordinateText(model.center)}`));
    if (model.anatomyOnly) {
      renderWhiteMatterDetails(model);
      return;
    }
    const focus = getActiveConcept();
    if (focus) renderFocusedTerm(detail, detail, model, focus);
    const functions = section(detail, model.surface ? (en() ? 'Associated Functions · Paired MNI Volume ROI' : '关联功能 · 配套MNI体积ROI') : (en() ? 'Associated Functions' : '关联功能')); renderFunctions(functions, model);
    if (model.functional) {
      functions.append(make('p', 'control-note', en()
        ? `Background ${analysis?.background_studies?.toLocaleString('en-US') || '—'} studies · ROI hits ${Number(model.functional.roi_studies || 0).toLocaleString('en-US')} studies.`
        : `背景 ${analysis?.background_studies?.toLocaleString('zh-CN') || '—'} 篇；ROI命中 ${Number(model.functional.roi_studies || 0).toLocaleString('zh-CN')} 篇。`));
      if (model.surface) functions.append(make('p', 'control-note', en() ? 'Functional results come from the paired MNI volume mask of the same Schaefer parcel.' : '功能结果来自同名Schaefer分区的配套MNI体积mask；不是对当前表面坐标直接解码。'));
      const full = make('details', 'analysis-ranking'); full.append(make('summary', '', en() ? 'Full Functional Ranking & Stats' : '完整功能排名与统计'));
      const wrap = make('div', 'analysis-table-wrap'), table = make('table', 'analysis-table'); table.id = 'functionRankingTable';
      const head = make('thead'), header = make('tr');
      for (const label of (en() ? ['Concept', 'Assoc z', 'Assoc q', 'Fisher q', 'In-ROI Studies'] : ['功能概念', '关联 z', '关联 q', '精确检验 q', '区内支持'])) header.append(make('th', '', label));
      head.append(header); table.append(head); const body = make('tbody');
      const rankings = model.functional.rankings || [];
      for (const term of rankings) {
        const row = make('tr'); row.dataset.conceptId = term.concept_id;
        const values = [termName(term, getLanguage()), Number.isFinite(term.z_association_raw) ? term.z_association_raw.toFixed(2) : '—', probabilityText(term.q_association_bh), probabilityText(term.q_fisher_bh), Number.isFinite(term.roi_term_studies) ? term.roi_term_studies.toLocaleString(locale()) : '—'];
        values.forEach((text, index) => row.append(make('td', index ? 'num' : '', text))); body.append(row);
      }
      table.append(body); wrap.append(table); full.append(wrap);
      full.append(make('p', 'control-note', en()
        ? `q-values are BH-corrected across ${rankings.length} concepts within this ROI. The profile shows top 3 positive hits with both q < ${alpha}.`
        : `表中 q 在本 ROI 的 ${rankings.length} 个概念内分别进行 BH 校正。档案显示正向且两种 q 均小于 ${alpha} 的前 3 项。z 表示研究级文献关联。`));
      if (Number.isFinite(analysis?.atlas_wide_tests)) {
        const atlas = make('details', 'analysis-atlas-comparison'); atlas.append(make('summary', '', en() ? 'Atlas-Wide FDR Comparison' : '整张图谱的校正对照'));
        const atlasWrap = make('div', 'analysis-table-wrap'), atlasTable = make('table', 'analysis-table'), atlasHead = make('thead'), atlasHeader = make('tr'); atlasTable.id = 'atlasRankingTable';
        for (const label of (en() ? ['Concept', 'Atlas Assoc q', 'Atlas Fisher q'] : ['功能概念', '全图关联 q', '全图精确检验 q'])) atlasHeader.append(make('th', '', label));
        atlasHead.append(atlasHeader); atlasTable.append(atlasHead); const atlasBody = make('tbody');
        for (const term of rankings) {
          const row = make('tr'); [termName(term, getLanguage()), probabilityText(term.q_association_atlas_bh), probabilityText(term.q_fisher_atlas_bh)].forEach((text, index) => row.append(make('td', index ? 'num' : '', text))); atlasBody.append(row);
        }
        atlasTable.append(atlasBody); atlasWrap.append(atlasTable); atlas.append(atlasWrap, make('p', 'control-note', en()
          ? `Corrects across all ${analysis.atlas_wide_tests.toLocaleString('en-US')} ROI × concept tests simultaneously.`
          : `此对照同时校正${analysis.atlas_wide_tests.toLocaleString('zh-CN')}个脑区×概念检验。档案使用上面的单脑区校正规则。`)); full.append(atlas);
      }
      functions.append(full);
      renderEvidence(functions, positiveAssociations(rankings, { alpha }));
    } else functions.append(make('p', 'control-note', model.analysisMessage || (en()
      ? 'No matching precomputed functional results for this dataset.'
      : '当前数据没有匹配的预计算功能结果；不会按标签编号套用内置图谱的结果。')));
    const networks = section(detail, en() ? `${ref.name} Network Overlap` : `${ref.name} 网络覆盖`); renderNetworks(networks, model, false);
    const distribution = model.network?.networks?.[scheme()];
    if (distribution) networks.append(make('p', 'control-note', en()
      ? `Uncovered: ${formatCoverage(distribution.uncovered_fraction)}. Denominator is the full ROI volume.`
      : `参照未覆盖：${formatCoverage(distribution.uncovered_fraction)}。比例以整个脑区为分母。完整数据列出全部有覆盖的网络。`));
    if (model.network) networks.append(make('p', 'control-note', en()
      ? 'Computed on original label geometry and unaffected by display smoothing; values indicate spatial overlap, not membership probability.'
      : `${model.surface ? '按中间层（midthickness）参考表面的面积计算，中心也使用该参照；与当前显示表面的面积可能不同' : '按原始标签体积计算'}，不随显示平滑变化。网络比例表示空间覆盖，不是归属概率。`));
    const methods = make('details'); methods.append(make('summary', '', en() ? 'Sources & Scope' : '分析来源与适用范围'));
    const activeSchemeId = scheme();
    const schemeMeta = getNetworkSchemeMeta(activeSchemeId);
    const resolutionNote = en()
      ? (ref.resolution_note_en || schemeMeta?.resolutionNoteEn || '')
      : (ref.resolution_note_zh || schemeMeta?.resolutionNoteZh || '');
    const citationText = ref.citation || schemeMeta?.citation || '';
    const scopeKind = ref.scope || schemeMeta?.scope || 'cortical';
    const scopeTextEn = scopeKind === 'whole-brain'
      ? 'Covers cortex, subcortex, and cerebellum.'
      : scopeKind === 'cortico-cerebellar'
        ? 'Covers cortex plus cerebellar and thalamic ROIs (Basal Ganglia omitted in NCT).'
        : 'Cortical reference only; deep subcortical/cerebellar ROIs naturally show higher uncovered fractions.';
    const scopeTextZh = scopeKind === 'whole-brain'
      ? '该参照保留全脑范围（含皮层、皮层下核团与小脑）。'
      : scopeKind === 'cortico-cerebellar'
        ? '该参照覆盖皮层并包含小脑与部分丘脑节点（NCT 整理版不含基底节网络）。'
        : '该参照仅覆盖大脑皮层，深部皮层下核团或小脑区域出现较高未覆盖比例属正常几何现象。';
    methods.append(make('p', 'control-note', en()
      ? 'Functional results reflect study-level literature associations on a fixed database (NeuroStore) and are for exploratory reference only.'
      : '功能结果为固定文献数据库上的研究级关联。标签未记录不等于功能不存在，ROI 未报告坐标也不等于没有活动。结果用于探索脑区相关文献。'));
    methods.append(make('p', 'control-note', en()
      ? `Current network reference: ${ref.name}${citationText ? ` — ${citationText}` : ''}. ${resolutionNote} ${scopeTextEn} Note: Yeo 7/17 use 1 mm LiberalMask whereas the 6 NCT templates use 2 mm FSLMNI2mm, so raw percentages are not strictly interchangeable across resolution grids.`
      : `当前网络参照：${ref.name}${citationText ? `（${citationText}）` : ''}。${resolutionNote}。${scopeTextZh}注：Yeo 7/17 基于 1 mm LiberalMask，6 套 NCT 扩展参照基于 2 mm FSLMNI2mm，跨参照百分比反映空间重叠而非归属概率。`));
    if(model.custom)methods.append(make('p','control-note',`Database ${model.profile?.database_version || analysis.database_version || '—'} · Signature ${model.profile?.signature?.slice(0,16) || '—'}`));
    const primaryUrl = safeEvidenceURL(ref.source_url || schemeMeta?.sourceUrl);
    if (primaryUrl) {
      const link = make('a', '', en() ? `${ref.name} Primary Source` : `${ref.name} 原始文献与数据来源`);
      link.href = primaryUrl; link.target = '_blank'; link.rel = 'noreferrer noopener';
      methods.append(link);
    }
    if (schemeMeta?.group === 'extended') {
      const nctLink = make('a', '', en() ? 'CBIG Network Correspondence Toolbox (NCT, MIT)' : 'CBIG Network Correspondence Toolbox (NCT 标准化图谱包)');
      nctLink.href = NCT_TOOLBOX_URL; nctLink.target = '_blank'; nctLink.rel = 'noreferrer noopener';
      methods.append(document.createTextNode(' · '), nctLink);
    }
    detail.append(methods);
  }

  function renderFilters() {
    const currentScheme = scheme();
    const ref = reference(), chosen = getSelectedFilter(currentScheme); filters.replaceChildren();
    const actions = make('div', 'analysis-filter-actions');
    for (const [label, value] of [[en() ? 'All' : '全选', null], [en() ? 'Clear' : '清空', new Set()]]) {
      const button = make('button', 'quiet', label); button.type = 'button';
      button.onclick = () => { selectedNetworks[currentScheme] = value; renderFilters(); refresh(); }; actions.append(button);
    }
    filters.append(actions); const group = make('div', 'analysis-network-filters');
    for (const row of ref.networks || []) {
      const label = make('label'), input = make('input'); input.type = 'checkbox'; input.value = String(row.id); input.checked = chosen === null || chosen.has(String(row.id));
      input.onchange = () => {
        const current = getSelectedFilter(currentScheme);
        const next = current === null ? new Set((ref.networks || []).map(item => String(item.id))) : new Set(current);
        input.checked ? next.add(input.value) : next.delete(input.value); selectedNetworks[currentScheme] = next; refresh();
      };
      label.append(input, document.createTextNode(networkName(row, getLanguage()))); group.append(label);
    }
    filters.append(group);
  }
  function refresh(overrideId) {
    renderSummary(overrideId);
    if (byId('regionDialog').open) renderDetails();
  }

  function renderNetworkLegend(meta) {
    const legend = byId('networkLegend');
    if (!legend) return;
    legend.hidden = !meta;
    document.querySelector?.('.spatial-app')?.classList?.toggle('has-legend', Boolean(meta) || Boolean(byId('functionLegend') && !byId('functionLegend').hidden));
    if (!meta) return;
    const nameEl = byId('networkLegendName'), schemeEl = byId('networkLegendScheme'), canvas = byId('networkLegendScale');
    if (nameEl) nameEl.textContent = meta.name;
    if (schemeEl) schemeEl.textContent = en() ? `${meta.schemeName} Spatial Overlap` : `${meta.schemeName} 空间重叠覆盖比例`;
    const context = canvas?.getContext?.('2d');
    if (context) {
      const tmp = new Color();
      for (let x = 0; x < canvas.width; x++) {
        networkCoverageColor(tmp, meta.color, x / Math.max(1, canvas.width - 1));
        context.fillStyle = '#' + tmp.getHexString();
        context.fillRect(x, 0, 1, canvas.height);
      }
    }
  }

  function applyHighlight() {
    const context = getContext(null);
    if (isPureAnatomyContext(context)) {
      const familyId = highlight.value;
      const families = Array.isArray(context.tractFamilies) ? context.tractFamilies : [];
      const matchingIds = [];
      if (familyId) {
        for (const region of getRegions()) {
          const regionCtx = getContext(region.id, region);
          if (regionCtx?.tractMeta?.group === familyId) {
            matchingIds.push(region.id);
          }
        }
      }
      const activeFamily = familyId ? families.find((row) => row.id === familyId) : null;
      renderNetworkLegend(null);
      onHighlight(
        matchingIds,
        activeFamily && matchingIds.length
          ? {
              id: familyId,
              name: familyName(activeFamily, getLanguage()),
              color: color(activeFamily.color),
              dimOthers: true,
              family: true,
            }
          : null,
      );
      return;
    }

    const id = highlight.value, ref = reference();
    const weights = new Map();
    if (id) {
      for (const region of getRegions()) {
        const model = getRegionAnalysis(getContext(region.id, region), functionalData, networkData);
        const match = coveredNetworks(model.network, ref, scheme()).find(row => String(row.id) === id);
        if (match && match.fraction > 0) weights.set(region.id, match.fraction);
      }
    }
    const activeRow = id ? (ref.networks || []).find(row => String(row.id) === id) : null;
    const meta = activeRow ? {
      id,
      name: networkName(activeRow, getLanguage()),
      schemeName: ref.name,
      color: color(activeRow.color),
      weights
    } : null;
    renderNetworkLegend(meta);
    onHighlight([...weights.keys()], meta);
  }

  function renderTractFamilyPills(families, isWhiteMatter = true) {
    if (!pillsHost) return;
    pillsHost.replaceChildren();
    if (!families.length || !getRegions().length) {
      pillsHost.append(make('span', 'network-pills-empty', isWhiteMatter
        ? (en() ? 'No tract family categories available' : '当前图谱暂无纤维分类')
        : (en() ? 'No anatomical divisions available' : '当前图谱暂无解剖大类')));
      return;
    }
    const activeId = highlight.value;
    const clearBtn = make('button', 'network-pill' + (!activeId ? ' active' : ''), isWhiteMatter
      ? (en() ? 'All Tracts' : '全部纤维束')
      : (en() ? 'All Regions' : '全部脑区'));
    clearBtn.type = 'button';
    clearBtn.setAttribute('aria-pressed', String(!activeId));
    clearBtn.onclick = () => {
      highlightedTractFamily = '';
      highlight.value = '';
      applyHighlight();
      renderTractFamilyPills(families, isWhiteMatter);
      onNetworkSelect(null, -1);
    };
    pillsHost.append(clearBtn);

    families.forEach((family, index) => {
      const idStr = String(family.id);
      const active = activeId === idStr;
      const btn = make('button', 'network-pill' + (active ? ' active' : ''));
      btn.type = 'button';
      btn.dataset.tractFamily = idStr;
      btn.setAttribute('aria-pressed', String(active));
      const familyColor = color(family.color);
      setCssVar(btn, '--pigment', familyColor);
      const dot = make('i', 'analysis-network-swatch');
      dot.style.backgroundColor = familyColor;
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot, document.createTextNode(familyName(family, getLanguage())));
      btn.onclick = () => {
        const next = active ? '' : idStr;
        highlightedTractFamily = next;
        highlight.value = next;
        applyHighlight();
        renderTractFamilyPills(families, isWhiteMatter);
        onNetworkSelect(next || null, index);
      };
      pillsHost.append(btn);
    });
  }

  function renderNetworkPills(available) {
    const context = getContext(null);
    if (isPureAnatomyContext(context)) {
      renderTractFamilyPills(
        Array.isArray(context.tractFamilies) ? context.tractFamilies : [],
        isWhiteMatterContext(context),
      );
      return;
    }
    if (!pillsHost) return;
    pillsHost.replaceChildren();
    if (!available || !getRegions().length) {
      pillsHost.append(make('span', 'network-pills-empty', en() ? `No ${reference().name} overlap data for this atlas` : `当前图谱暂无 ${reference().name} 网络覆盖数据`));
      return;
    }
    const activeId = highlight.value;
    const clearBtn = make('button', 'network-pill' + (!activeId ? ' active' : ''), en() ? 'All Ivory' : '全部素白');
    clearBtn.type = 'button';
    clearBtn.setAttribute('aria-pressed', String(!activeId));
    clearBtn.onclick = () => {
      highlightedNetworks[scheme()] = '';
      highlight.value = '';
      applyHighlight();
      renderNetworkPills(true);
      onNetworkSelect(null, -1);
    };
    pillsHost.append(clearBtn);

    const rows = reference().networks || [];
    rows.forEach((row, index) => {
      const idStr = String(row.id);
      const active = activeId === idStr;
      const btn = make('button', 'network-pill' + (active ? ' active' : ''));
      btn.type = 'button';
      btn.dataset.networkId = idStr;
      btn.setAttribute('aria-pressed', String(active));
      const fullLabel = networkName(row, getLanguage());
      btn.title = fullLabel;
      const rowColor = color(row.color);
      setCssVar(btn, '--pigment', rowColor);
      const dot = make('i', 'analysis-network-swatch');
      dot.style.backgroundColor = rowColor;
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot, document.createTextNode(networkShortName(row, getLanguage())));
      btn.onclick = () => {
        const next = active ? '' : idStr;
        highlightedNetworks[scheme()] = next;
        highlight.value = next;
        applyHighlight();
        renderNetworkPills(true);
        onNetworkSelect(next || null, index);
      };
      pillsHost.append(btn);
    });
  }

  function syncSchemeTrigger() {
    const ref = reference();
    if (schemeLabel) schemeLabel.textContent = ref.name;
    if (schemeBtn) {
      schemeBtn.title = en()
        ? `Network reference: ${ref.name} (click to switch among 8 taxonomies)`
        : `当前网络参照：${ref.name}（点击切换 8 套经典网络图谱）`;
    }
  }

  function isSchemeMenuOpen() {
    return Boolean(schemeMenu && !schemeMenu.hidden && schemeMenu.dataset.open === 'true');
  }

  function closeSchemeMenu({ restoreFocus = false } = {}) {
    if (!schemeMenu) return;
    const prevAnchor = activeSchemeAnchor;
    schemeMenu.hidden = true;
    delete schemeMenu.dataset.open;
    activeSchemeAnchor = null;
    if (schemeBtn) schemeBtn.setAttribute('aria-expanded', 'false');
    summary?.querySelectorAll?.('[data-action="open-network-scheme"]').forEach((el) => {
      el.setAttribute('aria-expanded', 'false');
    });
    if (restoreFocus && prevAnchor?.isConnected) {
      prevAnchor.focus();
    }
  }

  function positionSchemeMenu(anchorEl) {
    if (!schemeMenu) return;
    const targetAnchor = anchorEl?.isConnected ? anchorEl : schemeBtn;
    if (!targetAnchor) return;
    const rect = targetAnchor.getBoundingClientRect();
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const vvLeft = vv ? vv.offsetLeft : 0;
    const vvTop = vv ? vv.offsetTop : 0;
    const vvWidth = vv ? vv.width : (typeof window !== 'undefined' ? window.innerWidth : 1024);
    const vvHeight = vv ? vv.height : (typeof window !== 'undefined' ? window.innerHeight : 768);
    const margin = 8;
    const gap = 8;

    const spaceAbove = Math.max(0, rect.top - vvTop - margin - gap);
    const spaceBelow = Math.max(0, (vvTop + vvHeight) - rect.bottom - margin - gap);
    const preferAbove = targetAnchor === schemeBtn || spaceAbove > spaceBelow;
    const openAbove = preferAbove ? spaceAbove >= Math.min(220, spaceBelow) : spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableHeight = openAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(540, Math.floor(availableHeight)));
    schemeMenu.style.maxHeight = `${maxHeight}px`;

    const bounds = schemeMenu.getBoundingClientRect();
    const width = bounds.width || Math.min(304, vvWidth - margin * 2);
    const height = Math.min(bounds.height || maxHeight, maxHeight);

    const alignRight = targetAnchor !== schemeBtn;
    const preferredLeft = alignRight ? rect.right - width : rect.left;
    const clampedLeft = Math.max(
      vvLeft + margin,
      Math.min(preferredLeft, vvLeft + vvWidth - width - margin),
    );
    const rawTop = openAbove ? rect.top - height - gap : rect.bottom + gap;
    const clampedTop = Math.max(
      vvTop + margin,
      Math.min(rawTop, vvTop + vvHeight - height - margin),
    );
    schemeMenu.style.left = `${Math.round(clampedLeft)}px`;
    schemeMenu.style.top = `${Math.round(clampedTop)}px`;
  }

  function selectScheme(nextId) {
    if (!nextId || schemeSelect.value === nextId) {
      closeSchemeMenu({ restoreFocus: true });
      return;
    }
    schemeSelect.value = nextId;
    closeSchemeMenu({ restoreFocus: true });
    onSchemeChange(nextId);
    schemeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function renderSchemeMenu() {
    if (!schemeMenu) return;
    const currentId = scheme();
    const dataset = activeNetworkDataset();
    const availableRefs = dataset?.references || null;
    schemeMenu.replaceChildren();
    schemeMenu.setAttribute(
      'aria-label',
      en() ? 'Select functional network reference taxonomy' : '选择功能网络参照体系',
    );

    const groups = [
      { key: 'classic', label: en() ? 'Classic Reference' : '经典参照' },
      { key: 'extended', label: en() ? 'Extended NCT Taxonomies' : 'NCT 扩展网络参照' },
    ];

    for (const grp of groups) {
      const items = NETWORK_SCHEMES.filter((item) => item.group === grp.key);
      if (!items.length) continue;
      if (grp.key === 'extended') {
        const divider = make('div', 'network-scheme-divider');
        divider.setAttribute('role', 'separator');
        schemeMenu.append(divider);
      }
      schemeMenu.append(make('div', 'network-scheme-group-label', grp.label));

      for (const item of items) {
        const hasInDataset = !availableRefs || Boolean(availableRefs[item.id]);
        const isActive = currentId === item.id;
        const btn = make('button', 'network-scheme-option' + (isActive ? ' active' : ''));
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(isActive));
        btn.dataset.schemeId = item.id;
        btn.disabled = !hasInDataset;

        const topRow = make('span', 'network-scheme-option-top');
        const titleGroup = make('span', 'network-scheme-option-title');
        titleGroup.append(make('strong', '', item.name));
        titleGroup.append(make('span', 'network-scheme-count', String(item.count)));
        if (item.scope === 'whole-brain') {
          titleGroup.append(make('span', 'network-scheme-badge whole-brain', en() ? 'Whole-brain' : '全脑'));
        } else if (!hasInDataset) {
          titleGroup.append(make('span', 'network-scheme-badge', en() ? 'N/A' : '未包含'));
        }
        topRow.append(titleGroup);
        if (isActive) {
          const check = make('span', 'network-scheme-check', '✓');
          check.setAttribute('aria-hidden', 'true');
          topRow.append(check);
        }
        const desc = make('span', 'network-scheme-option-desc', en() ? item.descEn : item.descZh);
        btn.append(topRow, desc);
        btn.onclick = () => selectScheme(item.id);
        schemeMenu.append(btn);
      }
    }

    if (onOpenNeuromark) schemeMenu.append(...neuromarkEntry());

    const footer = make(
      'div',
      'network-scheme-footer',
      en() ? 'Standardized via CBIG Network Correspondence Toolbox (MIT)' : '扩展网络源自 CBIG Network Correspondence Toolbox (MIT)',
    );
    schemeMenu.append(footer);
  }

  // Its components overlap, so this opens the reference maps instead of selecting a scheme.
  function neuromarkEntry() {
    const divider = make('div', 'network-scheme-divider');
    divider.setAttribute('role', 'separator');
    const btn = make('button', 'network-scheme-option');
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', 'false');
    btn.dataset.action = 'open-neuromark';
    const topRow = make('span', 'network-scheme-option-top');
    const titleGroup = make('span', 'network-scheme-option-title');
    titleGroup.append(
      make('strong', '', 'NeuroMark 2.2'),
      make('span', 'network-scheme-count', '105'),
      make('span', 'network-scheme-badge whole-brain', en() ? 'Whole-brain' : '全脑'),
    );
    const arrow = make('span', 'network-scheme-check', '→');
    arrow.setAttribute('aria-hidden', 'true');
    topRow.append(titleGroup, arrow);
    btn.append(topRow, make('span', 'network-scheme-option-desc', en()
      ? 'Iraji 2023 · Overlapping ICA maps (Beta)'
      : 'Iraji 2023 · 可重叠的 ICA 成分（测试）'));
    btn.onclick = () => {
      closeSchemeMenu();
      onOpenNeuromark();
    };
    const label = make('div', 'network-scheme-group-label', en() ? 'Overlapping Networks' : '可重叠网络');
    return [divider, label, btn];
  }

  function openSchemeMenu(anchorEl) {
    if (!schemeMenu || isPureAnatomyContext(getContext(null))) return;
    onSchemeMenuOpen();
    renderSchemeMenu();
    activeSchemeAnchor = anchorEl || schemeBtn;
    schemeMenu.hidden = false;
    schemeMenu.dataset.open = 'true';
    if (activeSchemeAnchor) activeSchemeAnchor.setAttribute('aria-expanded', 'true');
    positionSchemeMenu(activeSchemeAnchor);
    const activeOption = schemeMenu.querySelector('.network-scheme-option.active:not(:disabled)')
      || schemeMenu.querySelector('.network-scheme-option:not(:disabled)');
    activeOption?.focus?.();
  }

  function toggleSchemeMenu(anchorEl) {
    if (isSchemeMenuOpen() && activeSchemeAnchor === anchorEl) {
      closeSchemeMenu({ restoreFocus: true });
      return;
    }
    openSchemeMenu(anchorEl);
  }

  if (schemeBtn) {
    schemeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleSchemeMenu(schemeBtn);
    });
  }
  summary?.addEventListener?.('click', (event) => {
    const trigger = event.target?.closest?.('[data-action="open-network-scheme"]');
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    toggleSchemeMenu(trigger);
  });
  schemeMenu?.addEventListener?.('keydown', (event) => {
    if (!isSchemeMenuOpen()) return;
    const options = [...schemeMenu.querySelectorAll('.network-scheme-option:not(:disabled)')];
    if (!options.length) return;
    const index = options.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSchemeMenu({ restoreFocus: true });
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      options[(index + 1 + options.length) % options.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      options[(index - 1 + options.length) % options.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      options[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      options[options.length - 1].focus();
    }
  });
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('pointerdown', (event) => {
      if (!isSchemeMenuOpen()) return;
      if (schemeMenu?.contains(event.target)) return;
      if (activeSchemeAnchor?.contains?.(event.target)) return;
      closeSchemeMenu();
    }, true);
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      if (isSchemeMenuOpen()) closeSchemeMenu();
    });
  }
  const floatingCardBody = document.querySelector?.('.floating-card-body');
  floatingCardBody?.addEventListener?.('scroll', () => {
    if (isSchemeMenuOpen()) closeSchemeMenu();
  }, { passive: true });

  function updateHighlightOptions() {
    const context = getContext(null);
    const pureAnatomy = isPureAnatomyContext(context);
    const whiteMatter = isWhiteMatterContext(context);
    if (schemeWrap) schemeWrap.hidden = pureAnatomy;
    if (filterBtn) filterBtn.hidden = pureAnatomy;
    if (pureAnatomy) closeSchemeMenu();

    if (pureAnatomy) {
      const families = Array.isArray(context.tractFamilies) ? context.tractFamilies : [];
      const unlit = make('option', '', en() ? 'All' : '全部');
      unlit.value = '';
      highlight.replaceChildren(unlit);
      highlight.disabled = !families.length || !getRegions().length;
      if (!highlight.disabled) {
        for (const family of families) {
          const option = make('option', '', familyName(family, getLanguage()));
          option.value = String(family.id);
          highlight.append(option);
        }
      }
      highlight.value = [...highlight.options].some((option) => option.value === highlightedTractFamily)
        ? highlightedTractFamily
        : '';
      highlightedTractFamily = highlight.value;
      renderTractFamilyPills(families, whiteMatter);
      applyHighlight();
      return;
    }

    const atlas = context?.mode === 'surface' ? context?.templateId : 'volume';
    const dataset = activeNetworkDataset();
    const available = (context?.source === 'demo' || context?.source === 'atlas')
      ? dataset?.atlases?.[atlas]
      : context?.customResult?.network?.atlases?.volume;
    const ref = reference();
    const hasScheme = Boolean(ref?.networks?.length);
    syncSchemeTrigger();
    const unlit = make('option', '', en() ? 'None' : '无');
    unlit.value = '';
    highlight.replaceChildren(unlit);
    highlight.disabled = !available || !hasScheme || !getRegions().length;
    if (!highlight.disabled) for (const row of ref.networks || []) {
      const option = make('option', '', networkName(row, getLanguage()));
      option.value = String(row.id);
      highlight.append(option);
    }
    const saved = getHighlightedId(scheme());
    highlight.value = [...highlight.options].some(option => option.value === saved) ? saved : '';
    renderNetworkPills(!highlight.disabled);
    applyHighlight();
  }

  highlight.onchange = () => {
    if (isPureAnatomyContext(getContext(null))) highlightedTractFamily = highlight.value;
    else highlightedNetworks[scheme()] = highlight.value;
    applyHighlight();
  };
  schemeSelect.onchange = () => { syncSchemeTrigger(); renderFilters(); updateHighlightOptions(); refresh(); };
  syncSchemeTrigger();
  renderFilters();
  updateHighlightOptions();
  return { refresh, renderDetails, updateHighlightOptions, closeSchemeMenu, isSchemeMenuOpen,
    clearHighlight() {
      if (isPureAnatomyContext(getContext(null))) highlightedTractFamily = '';
      else highlightedNetworks[scheme()] = '';
      highlight.value = '';
      applyHighlight();
      renderNetworkPills(!highlight.disabled);
    },
    languageChanged() { syncSchemeTrigger(); if (isSchemeMenuOpen()) renderSchemeMenu(); renderFilters(); updateHighlightOptions(); refresh(); },
    get state() {
      const current = scheme();
      const chosen = getSelectedFilter(current);
      return { scheme: current, highlight: highlight.value, selectedNetworks: chosen === null ? null : [...chosen] };
    } };
}
