import { Color } from 'three';
import { networkCoverageColor } from './mesh-style.js';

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
  return { builtin, custom: Boolean(custom), functional, network, networkAtlas, center,
    analysis: functions?.analysis || {}, profile: custom?.profile,
    analysisStatus: context?.analysisStatus, analysisMessage: context?.analysisMessage, analysisSpace: context?.analysisSpace,
    centerLabel: context?.mode === 'surface' ? '模板中心 mm' : builtin || custom ? 'MNI中心 mm' : '图谱中心 mm',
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
const color = value => /^#[\da-f]{6}$/i.test(value || '') ? value : '#566366';
const coordinateText = center => center ? center.map(n => (Object.is(n, -0) ? 0 : n).toFixed(1)).join(', ') : '—';
const probabilityText = value => Number.isFinite(value) ? value === 0 ? '<1e-300' : value < .001 ? value.toExponential(2) : value.toFixed(3) : '—';

/** The docked profile and the detail dialog read the same frozen results. */
export function createRegionAnalysisUI({ document, functionalData, networkData, getContext, getRegions, getLanguage, getSelected, getActiveConcept = () => null, isProbeMode = () => false, onHighlight, onNetworkSelect = () => {} }) {
  const byId = id => document.getElementById(id);
  const summary = byId('regionSummary'), schemeSelect = byId('networkScheme');
  const filters = byId('networkFilters'), detail = byId('regionAnalysis'), highlight = byId('highlightNetwork');
  const pillsHost = byId('networkPills');
  const selectedNetworks = { yeo7: null, yeo17: null };
  const highlightedNetworks = { yeo7: '', yeo17: '' };
  const scheme = () => schemeSelect.value;
  const reference = () => {
    const context = getContext(null);
    const network = context?.customResult?.network || context?.atlasResults?.network || (context?.source !== 'atlas' ? networkData : null);
    return network?.references?.[scheme()] || { name: scheme() === 'yeo17' ? 'Yeo 17' : 'Yeo 7', networks: [] };
  };
  const modelFor = id => getRegionAnalysis(getContext(id), functionalData, networkData);
  const alphaFor = model => Number.isFinite(model.analysis?.alpha) ? model.analysis.alpha : .05;
  const make = (tag, className, text) => {
    const el = document.createElement(tag); if (className) el.className = className;
    if (text !== undefined) el.textContent = text; return el;
  };
  const section = (parent, title) => { const el = make('section', 'analysis-section'); el.append(make('h3', '', title)); parent.append(el); return el; };
  function functionsMessage(model) {
    if (!model.functional && ['preparing', 'queued', 'running'].includes(model.analysisStatus)) return '正在计算功能关联…';
    if (!model.functional && model.analysisStatus === 'space-required') return '声明MNI152空间后可自动分析';
    if (!model.functional && ['error', 'cancelled', 'unavailable'].includes(model.analysisStatus)) return model.analysisStatus === 'cancelled' ? '计算已停止' : model.analysisStatus === 'unavailable' ? '需本地分析版计算' : '计算未完成，可在“分析”中重试';
    if (!model.functional && model.builtin && model.network) return '该图谱暂未附带文献功能统计（已支持 Yeo 网络覆盖）';
    if (!model.functional) return '尚未计算';
    if (model.functional.status && !['ok', 'complete', 'computed'].includes(model.functional.status)) return '证据不足，无法估计';
    return '暂无通过校正的正向关联';
  }
  function renderFunctions(parent, model) {
    const items = positiveAssociations(model.functional?.rankings, { alpha: alphaFor(model) });
    if (!items.length) { parent.append(make('p', 'analysis-empty', functionsMessage(model))); return; }
    const list = make('ul', 'analysis-functions');
    for (const term of items) list.append(make('li', '', termName(term, getLanguage())));
    parent.append(list);
  }
  function renderNetworks(parent, model, useFilter) {
    const rows = coveredNetworks(model.network, reference(), scheme(), useFilter ? selectedNetworks[scheme()] : null);
    if (!rows.length) {
      const unfiltered = coveredNetworks(model.network, reference(), scheme());
      const pending = ['preparing', 'queued', 'running'].includes(model.analysisStatus);
      parent.append(make('p', 'analysis-empty', !model.network ? pending ? '正在计算网络覆盖…' : '尚未计算' : unfiltered.length ? '当前筛选没有覆盖网络' : '与此网络图谱无重叠'));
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
    evidence.append(make('summary', '', '支持文献示例'));
    for (const term of terms) {
      const examples = term.supporting_examples || [];
      if (!examples.length) continue;
      if (grouped) evidence.append(make('h4', '', termName(term, getLanguage())));
      const list = make('ol');
      for (const paper of examples.slice(0, 3)) {
        const li = make('li'), title = paper.title || paper.name || `研究 ${paper.study_id}`;
        const href = safeEvidenceURL(paper.url);
        if (href) {
          const link = make('a', '', title);
          link.href = href; link.target = '_blank'; link.rel = 'noreferrer noopener'; li.append(link);
        } else li.append(document.createTextNode(title));
        const source = [Array.isArray(paper.authors) ? paper.authors.join(', ') : paper.authors, paper.publication].filter(Boolean).join(' · ');
        if (source) li.append(make('span', 'analysis-bibliography', source));
        if (href && /neurostore\.org\/api\/studies\//.test(href)) li.append(make('span', 'analysis-bibliography', '链接为NeuroStore研究记录'));
        list.append(li);
      }
      evidence.append(list);
    }
    evidence.append(make('p', 'control-note', '支持文献同时有区内坐标和概念标签。两项信息的实验对比对应关系尚未逐篇核实。'));
    parent.append(evidence);
  }

  function renderFocusedTerm(parent, extra, model, concept) {
    const title = getLanguage() === 'en' ? concept.name : concept.nameZh || concept.name;
    const body = section(parent, title);
    body.classList.add('focused-association');
    body.dataset.conceptId = concept.id;
    const row = model.functional?.rankings?.find(term => term.concept_id === concept.id);
    if (!row) {
      body.append(make('p', 'analysis-empty', '当前脑区暂无此概念的统计结果。'));
      return;
    }
    const measures = make('dl', 'association-measures');
    const z = Number.isFinite(row.z_association_raw) ? row.z_association_raw.toFixed(2) : '—';
    for (const [label, value] of [['signed z', z], ['卡方 q', probabilityText(row.q_association_bh)], ['Fisher q', probabilityText(row.q_fisher_bh)]]) {
      const pair = make('div'); pair.append(make('dt', '', label), make('dd', '', value)); measures.append(pair);
    }
    body.append(measures);
    const passes = positiveAssociations([row]).length === 1;
    if (model.surface || !passes) body.append(make('p', 'control-note', passes
      ? '关联来自配套的 MNI 体积 ROI。' : '这个脑区未达到热图的正向双校正条件。'));

    const evidence = section(extra, '研究数四格表');
    const table = make('table', 'analysis-table association-table');
    const head = make('thead'), header = make('tr');
    for (const label of ['研究组', '有概念标注', '未记录标注']) {
      const cell = make('th', '', label); cell.scope = 'col'; header.append(cell);
    }
    head.append(header); table.append(head);
    const tbody = make('tbody');
    for (const [label, marked, other] of [
      ['有区内坐标', row.roi_term_studies, row.roi_nonterm_studies],
      ['其余研究', row.background_term_studies, row.background_nonterm_studies]
    ]) {
      const tr = make('tr'), group = make('th', '', label); group.scope = 'row'; tr.append(group);
      for (const value of [marked, other]) tr.append(make('td', 'num', Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('zh-CN') : '—'));
      tbody.append(tr);
    }
    table.append(tbody); evidence.append(table);
    if (row.supporting_examples?.length) renderEvidence(evidence, [row], { grouped: false });
    else evidence.append(make('p', 'analysis-empty', '这份结果未附支持文献题录。'));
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
    center.append(make('span', '', model.centerLabel), make('span', '', coordinateText(model.center)));
    summary.append(center);
    const more = make('div', 'profile-extra');
    const focus = getActiveConcept();
    if (focus) renderFocusedTerm(summary, more, model, focus);
    else {
      const heading = isProbeMode()
        ? '所属脑区功能参考（非单点局部解码）'
        : model.surface ? '关联功能 · 配套体积ROI' : '关联功能';
      const functions = section(summary, heading);
      renderFunctions(functions, model);
    }
    const networks = section(more, reference().name + ' 覆盖');
    renderNetworks(networks, model, true);
    if (!focus) renderEvidence(more, positiveAssociations(model.functional?.rankings, { alpha: alphaFor(model) }));
    const evidence = more.querySelector('.analysis-evidence');
    if (evidence && previousId === String(id)) evidence.open = Boolean(evidenceOpen);
    summary.append(more);
  }

  function renderDetails(id = getSelected()) {
    detail.replaceChildren(); if (id === null || id === undefined) return;
    const model = modelFor(id), ref = reference(), analysis = model.analysis, alpha = alphaFor(model);
    const summary = section(detail, '中心坐标'); summary.append(make('p', '', `${model.centerLabel}：${coordinateText(model.center)}`));
    const focus = getActiveConcept();
    if (focus) renderFocusedTerm(detail, detail, model, focus);
    const functions = section(detail, model.surface ? '关联功能 · 配套MNI体积ROI' : '关联功能'); renderFunctions(functions, model);
    if (model.functional) {
      functions.append(make('p', 'control-note', `背景 ${analysis?.background_studies?.toLocaleString('zh-CN') || '—'} 篇；ROI命中 ${Number(model.functional.roi_studies || 0).toLocaleString('zh-CN')} 篇。`));
      if (model.surface) functions.append(make('p', 'control-note', '功能结果来自同名Schaefer分区的配套MNI体积mask；不是对当前表面坐标直接解码。'));
      const full = make('details', 'analysis-ranking'); full.append(make('summary', '', '完整功能排名与统计'));
      const wrap = make('div', 'analysis-table-wrap'), table = make('table', 'analysis-table'); table.id = 'functionRankingTable';
      const head = make('thead'), header = make('tr');
      for (const label of ['功能概念', '关联 z', '关联 q', '精确检验 q', '区内支持']) header.append(make('th', '', label));
      head.append(header); table.append(head); const body = make('tbody');
      const rankings = model.functional.rankings || [];
      for (const term of rankings) {
        const row = make('tr'); row.dataset.conceptId = term.concept_id;
        const values = [termName(term, getLanguage()), Number.isFinite(term.z_association_raw) ? term.z_association_raw.toFixed(2) : '—', probabilityText(term.q_association_bh), probabilityText(term.q_fisher_bh), Number.isFinite(term.roi_term_studies) ? term.roi_term_studies.toLocaleString('zh-CN') : '—'];
        values.forEach((text, index) => row.append(make('td', index ? 'num' : '', text))); body.append(row);
      }
      table.append(body); wrap.append(table); full.append(wrap);
      full.append(make('p', 'control-note', `表中 q 在本 ROI 的 ${rankings.length} 个概念内分别进行 BH 校正。档案显示正向且两种 q 均小于 ${alpha} 的前 3 项。z 表示研究级文献关联。`));
      if (Number.isFinite(analysis?.atlas_wide_tests)) {
        const atlas = make('details', 'analysis-atlas-comparison'); atlas.append(make('summary', '', '整张图谱的校正对照'));
        const atlasWrap = make('div', 'analysis-table-wrap'), atlasTable = make('table', 'analysis-table'), atlasHead = make('thead'), atlasHeader = make('tr'); atlasTable.id = 'atlasRankingTable';
        for (const label of ['功能概念', '全图关联 q', '全图精确检验 q']) atlasHeader.append(make('th', '', label));
        atlasHead.append(atlasHeader); atlasTable.append(atlasHead); const atlasBody = make('tbody');
        for (const term of rankings) {
          const row = make('tr'); [termName(term, getLanguage()), probabilityText(term.q_association_atlas_bh), probabilityText(term.q_fisher_atlas_bh)].forEach((text, index) => row.append(make('td', index ? 'num' : '', text))); atlasBody.append(row);
        }
        atlasTable.append(atlasBody); atlasWrap.append(atlasTable); atlas.append(atlasWrap, make('p', 'control-note', `此对照同时校正${analysis.atlas_wide_tests.toLocaleString('zh-CN')}个脑区×概念检验。档案使用上面的单脑区校正规则。`)); full.append(atlas);
      }
      functions.append(full);
      renderEvidence(functions, positiveAssociations(rankings, { alpha }));
    } else functions.append(make('p', 'control-note', model.analysisMessage || (model.builtin && model.network
      ? '当前图谱暂未附带预计算文献功能统计（已支持 Yeo 7 / Yeo 17 网络覆盖与跨图谱同点对照）；如需查看文献功能关联热图，可切换至 Harvard–Oxford 或 Schaefer 100。'
      : '当前数据没有匹配的预计算功能结果；不会按标签编号套用内置图谱的结果。')));
    const networks = section(detail, ref.name + ' 网络覆盖'); renderNetworks(networks, model, false);
    const distribution = model.network?.networks?.[scheme()];
    if (distribution) networks.append(make('p', 'control-note', `参照未覆盖：${formatCoverage(distribution.uncovered_fraction)}。比例以整个脑区为分母。完整数据列出全部有覆盖的网络。`));
    if (model.network) networks.append(make('p', 'control-note', `${model.surface ? '按中间层（midthickness）参考表面的面积计算，中心也使用该参照；与当前显示表面的面积可能不同' : '按原始标签体积计算'}，不随显示平滑变化。网络比例表示空间覆盖，不是归属概率。`));
    const methods = make('details'); methods.append(make('summary', '', '分析来源与适用范围'));
    methods.append(make('p', 'control-note', '功能结果为固定文献数据库上的研究级关联。标签未记录不等于功能不存在，ROI未报告坐标也不等于没有活动。结果用于探索脑区相关文献。Yeo 7与Yeo 17使用各自参照分别计算。'));
    if(model.custom)methods.append(make('p','control-note',`自定义图谱；数据库版本 ${model.profile?.database_version || analysis.database_version || '未记录'}；分析参数指纹 ${model.profile?.signature?.slice(0,16) || '—'}。`));
    const link = make('a', '', 'Yeo 2011 原作者网络资料'); link.href = 'https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Yeo2011_fcMRI_clustering'; link.target = '_blank'; link.rel = 'noreferrer noopener'; methods.append(link); detail.append(methods);
  }

  function renderFilters() {
    const ref = reference(), chosen = selectedNetworks[scheme()]; filters.replaceChildren();
    const actions = make('div', 'analysis-filter-actions');
    for (const [label, value] of [['全选', null], ['清空', new Set()]]) {
      const button = make('button', 'quiet', label); button.type = 'button';
      button.onclick = () => { selectedNetworks[scheme()] = value; renderFilters(); refresh(); }; actions.append(button);
    }
    filters.append(actions); const group = make('div', 'analysis-network-filters');
    for (const row of ref.networks || []) {
      const label = make('label'), input = make('input'); input.type = 'checkbox'; input.value = String(row.id); input.checked = chosen === null || chosen.has(String(row.id));
      input.onchange = () => {
        const next = selectedNetworks[scheme()] === null ? new Set((ref.networks || []).map(row => String(row.id))) : new Set(selectedNetworks[scheme()]);
        input.checked ? next.add(input.value) : next.delete(input.value); selectedNetworks[scheme()] = next; refresh();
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
    if (!meta) return;
    const nameEl = byId('networkLegendName'), schemeEl = byId('networkLegendScheme'), canvas = byId('networkLegendScale');
    if (nameEl) nameEl.textContent = meta.name;
    if (schemeEl) schemeEl.textContent = `${meta.schemeName} 空间重叠覆盖比例`;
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

  function renderNetworkPills(available) {
    if (!pillsHost) return;
    pillsHost.replaceChildren();
    if (!available || !getRegions().length) {
      pillsHost.append(make('span', 'network-pills-empty', '当前图谱暂无 Yeo 网络覆盖数据'));
      return;
    }
    const activeId = highlight.value;
    const clearBtn = make('button', 'network-pill' + (!activeId ? ' active' : ''), '全部素白');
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
      const dot = make('i', 'analysis-network-swatch');
      dot.style.backgroundColor = color(row.color);
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot, document.createTextNode(networkName(row, getLanguage())));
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

  function updateHighlightOptions() {
    const context = getContext(null);
    const atlas = context?.mode === 'surface' ? context?.templateId : 'volume';
    const available = (context?.source === 'demo' || context?.source === 'atlas')
      ? (context.atlasResults?.network || (context.source === 'demo' ? networkData : null))?.atlases?.[atlas]
      : context?.customResult?.network?.atlases?.volume;
    const unlit = make('option', '', '无');
    unlit.value = '';
    highlight.replaceChildren(unlit);
    highlight.disabled = !available || !getRegions().length;
    if (!highlight.disabled) for (const row of reference().networks || []) {
      const option = make('option', '', networkName(row, getLanguage()));
      option.value = String(row.id);
      highlight.append(option);
    }
    const saved = highlightedNetworks[scheme()];
    highlight.value = [...highlight.options].some(option => option.value === saved) ? saved : '';
    renderNetworkPills(!highlight.disabled);
    applyHighlight();
  }

  highlight.onchange = () => { highlightedNetworks[scheme()] = highlight.value; applyHighlight(); };
  schemeSelect.onchange = () => { renderFilters(); updateHighlightOptions(); refresh(); };
  renderFilters();
  updateHighlightOptions();
  return { refresh, renderDetails, updateHighlightOptions,
    clearHighlight() {
      highlightedNetworks[scheme()] = '';
      highlight.value = '';
      applyHighlight();
      renderNetworkPills(!highlight.disabled);
    },
    languageChanged() { renderFilters(); updateHighlightOptions(); refresh(); },
    get state() { return { scheme: scheme(), highlight: highlight.value, selectedNetworks: selectedNetworks[scheme()] === null ? null : [...selectedNetworks[scheme()]] }; } };
}
