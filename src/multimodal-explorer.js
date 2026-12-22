import {
  geneExpression,
  heatmapScale,
  loadAtlasMaps,
  loadGeneIndex,
  loadGeneMatrix,
  loadMapCatalog,
  spatialPearson,
  topRegionGenes,
  topRegionMaps,
} from './multimodal-data.js';

const SHOW_IN_DOCK_BY_DEFAULT = false;
const NATIVE_ATLAS = 'desikan-killiany';
const GROUP_NAMES = {
  neurotransmitter: ['神经递质', 'Neurotransmitters'],
  celltype: ['细胞类型', 'Cell types'],
  clinical: ['临床', 'Clinical'],
  cognition: ['认知', 'Cognition'],
  enigma_gwas: ['ENIGMA GWAS', 'ENIGMA GWAS'],
};
const ICONS = {
  gene: 'M5 2c0 8 10 8 10 16M15 2c0 8-10 8-10 16M6 4h8M7 7h6M7 13h6M6 16h8',
  maps: 'M2 6l8-4 8 4-8 4zM2 10l8 4 8-4M2 14l8 4 8-4',
};

export function isMultimodalLens(lens) {
  return lens === 'gene' || lens === 'maps';
}

function mapValues(data, id) {
  const values = new Map();
  // The builder omits excluded parcels. Preserve that mask and keep true zeroes.
  for (const [key, value] of Object.entries(data.maps[id] || {})) {
    if (Number.isFinite(value)) values.set(Number(key), value);
  }
  return values;
}

function findGenes(index, query) {
  const prefix = [];
  const partial = [];
  const term = query.trim().toLowerCase();
  for (const item of index.geneSets) {
    const fields = [item.nameZh, item.nameEn, item.id, item.noteEn];
    const words = fields.map(word => word.toLowerCase());
    if (words.some(word => word.startsWith(term))) prefix.push(item.id);
    else if (words.some(word => word.includes(term))) partial.push(item.id);
  }
  for (const symbol of index.genes) {
    if (prefix.length >= 40) break;
    const lower = symbol.toLowerCase();
    if (lower.startsWith(term)) prefix.push(symbol);
    else if (partial.length < 40 && lower.includes(term)) partial.push(symbol);
  }
  return prefix.concat(partial).slice(0, 40);
}

function formatScore(value, scale, kind) {
  if (kind === 'gene' || kind === 'gene-set') return value.toFixed(3);
  const magnitude = Math.max(Math.abs(scale.min), Math.abs(scale.max));
  let decimals = 3;
  if (magnitude >= 100) decimals = 1;
  else if (magnitude >= 10) decimals = 2;
  const sign = kind === 'diverging' && value > 0 ? '+' : '';
  return sign + value.toFixed(decimals);
}

export function createMultimodalExplorer({
  document, inspector, getLanguage, getAtlasId, getRegions, getName, getSelected,
  onSelect, onHeatmap, onLens, onAtlas, onNotice,
}) {
  const byId = id => document.getElementById(id);
  const text = (zh, en) => getLanguage() === 'en' ? en : zh;
  const name = item => text(item.nameZh, item.nameEn);
  const panel = byId('multimodalPanel');
  const dock = byId('lensDock');
  let lens = null;
  let geneId = 'DRD2';
  let mapId = 'pet_d2';
  let category = '';
  let requestedCategory = null;
  let showRanks = false;
  let back = null;
  let previousAtlasId = null;
  let currentAtlas = null;
  let currentRegions = null;
  let switchingTo = null;
  let fallback = false;
  let revision = 0;
  let index = null;
  let catalog = null;
  let result = null;

  function element(tag, className = '', label = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = label;
    return node;
  }

  function button(label, action, className = 'mm-link') {
    const node = element('button', className, label);
    node.type = 'button';
    node.onclick = action;
    return node;
  }

  function dockButton(id, key) {
    const node = button('', () => onLens(key), 'dock-btn');
    node.id = id;
    node.dataset.lens = key;
    node.hidden = true;
    node.innerHTML = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" ' +
      'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true"><path d="' + ICONS[key] + '"/></svg>';
    node.append(element('span'), element('span', 'beta-dock-tag'));
    return node;
  }

  const divider = element('span', 'beta-dock-divider');
  divider.id = 'betaLensDivider';
  divider.setAttribute('aria-hidden', 'true');
  const geneButton = dockButton('lensGene', 'gene');
  const mapsButton = dockButton('lensMaps', 'maps');
  dock.append(divider, geneButton, mapsButton);
  const legend = element('section', 'heat-legend');
  legend.id = 'multimodalLegend';
  legend.hidden = true;
  byId('functionLegend').after(legend);
  const card = element('section', 'multimodal-region-block');
  const dialog = element('dialog', 'mm-catalog');
  dialog.id = 'multimodalCatalog';
  dialog.setAttribute('aria-labelledby', 'mmCatalogTitle');
  document.body.append(dialog);

  function unlock(visible) {
    dock.classList.toggle('has-beta-lenses', visible);
    for (const node of [divider, geneButton, mapsButton]) node.hidden = !visible;
  }

  function syncDock() {
    geneButton.querySelector('span').textContent = text('从基因开始', 'Start from Genes');
    mapsButton.querySelector('span').textContent = text('参考脑图', 'Reference Maps');
    for (const node of [geneButton, mapsButton]) {
      node.lastElementChild.textContent = text('测', 'β');
      const active = lens === node.dataset.lens;
      node.classList.toggle('active', active);
      node.setAttribute('aria-pressed', String(active));
      if (active) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function syncTab(reveal) {
    const genes = lens === 'gene';
    inspector.setMultimodalResults(Boolean(lens), {
      reveal,
      titleZh: genes ? '基因表达（测试）' : '参考脑图（测试）',
      titleEn: genes ? 'Gene Expression (Beta)' : 'Reference Maps (Beta)',
    });
  }

  function itemName(mode, id) {
    const item = mode === 'gene'
      ? index?.geneSets.find(entry => entry.id === id)
      : catalog?.maps.find(entry => entry.id === id);
    return item ? name(item) : id;
  }

  function selectItem(mode, id, remember = false) {
    requestedCategory = null;
    back = remember ? { mode: lens, id: lens === 'gene' ? geneId : mapId } : null;
    if (mode === 'gene') {
      geneId = id;
    } else {
      mapId = id;
      showRanks = remember;
      if (remember || mode !== lens) category = '';
    }
    if (mode !== lens) onLens(mode);
    else refresh(true);
  }

  function header() {
    const bar = element('div', 'mm-bar');
    if (back) {
      const { mode, id } = back;
      bar.append(button('← ' + text('返回 ', 'Back to ') + itemName(mode, id),
        () => selectItem(mode, id)));
    }
    const hide = button(text('隐藏测试入口', 'Hide Beta'), () => {
      onLens('region');
      unlock(false);
      byId('lensRegion').focus();
    });
    hide.id = 'hideBetaLenses';
    const exit = button(text('退出热图', 'Exit'), () => {
      onLens('region');
      byId('lensRegion').focus();
    });
    exit.id = 'exitMultimodalHeatmap';
    bar.append(hide, exit);
    return bar;
  }

  function notice(message, action) {
    const line = element('div', 'mm-note', message);
    line.setAttribute('role', 'status');
    if (action) line.append(' ', action);
    return line;
  }

  function coverage(item) {
    if (item.corticalOnly) return text('仅覆盖皮层区', 'Cortex only');
    if (item.subcorticalOnly) return text('仅覆盖皮层下区', 'Subcortex only');
    return text('按有效采样范围', 'Sampled regions');
  }

  function catalogRow(item) {
    const row = element('article');
    row.append(button(name(item), () => {
      dialog.close();
      if (lens === 'maps') category = item.category;
      selectItem(lens, item.id);
    }));
    if (lens === 'gene') {
      row.append(element('small', '', matchedCount(item)));
    } else {
      const doi = element('a', '', 'DOI ' + item.doi);
      doi.href = 'https://doi.org/' + item.doi;
      doi.target = '_blank';
      doi.rel = 'noopener noreferrer';
      const source = element('small', '', item.citation + ' · ');
      source.append(doi);
      row.append(source, element('small', '',
        [item.tracer, item.nativeSpace, coverage(item)].join(' · ')));
    }
    row.append(element('p', '', text(item.noteZh, item.noteEn)));
    return row;
  }

  function openCatalog() {
    const genes = lens === 'gene';
    const all = genes ? index.geneSets : catalog.maps;
    const title = genes ? text('基因集', 'Gene sets') : text('参考脑图', 'Reference maps');
    const heading = element('h2', '', title + ' · ' + all.length);
    heading.id = 'mmCatalogTitle';
    const bar = element('header', 'mm-bar');
    bar.append(heading, button(text('关闭', 'Close'), () => dialog.close()));
    dialog.replaceChildren(bar);
    if (genes) {
      const count = index.genes.length.toLocaleString('en-US');
      const note = text(
        `右侧抽屉搜索框可查全部 ${count} 个 AHBA 基因。下列 ${all.length} 个精选基因集涵盖神经科学与 GWAS 风险基因。`,
        `Search all ${count} AHBA genes in the right drawer. ` +
          `${all.length} curated neuroscience and GWAS risk gene sets are listed below.`,
      );
      dialog.append(element('p', '', index.source), element('p', '', note));
    }
    const groups = genes
      ? Object.entries(GROUP_NAMES).map(([id, labels]) => [id, text(...labels)])
      : catalog.categories.map(item => [item.id, name(item)]);
    for (const [id, label] of groups) {
      const entries = all.filter(item => (item.group || item.category) === id);
      if (!entries.length) continue;
      dialog.append(element('h3', '', label + ' · ' + entries.length), ...entries.map(catalogRow));
    }
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function matchedCount(item) {
    const count = item.genes.length + '/' + item.totalDeclared;
    return count + text(' 基因匹配', ' genes matched');
  }

  function scientificTitle() {
    const { item } = result;
    if (lens === 'maps') return name(item) + ' · ' + item.unit;
    if (!item) return geneId + text(' · AHBA 基因相对表达', ' · AHBA relative expression');
    return name(item) + text(' · 均值表达', ' · Mean expression') + ' (' + matchedCount(item) + ')';
  }

  function drawLegend() {
    const { item, scale } = result;
    const genes = lens === 'gene';
    const title = genes ? itemName(lens, geneId) : name(item);
    const bar = element('div', 'mm-gradient');
    bar.style.background = scale.gradient;
    const ticks = element('div', 'legend-ticks');
    const tick = value => result.kind === 'gene'
      ? value.toFixed(2)
      : formatScore(value, scale, result.kind);
    ticks.append(element('span', '', tick(scale.min)));
    if (result.kind === 'diverging') ticks.append(element('span', '', '0'));
    ticks.append(element('span', '', tick(scale.max)));
    let note = text('6 左脑 / 2 右脑供体（双向镜像）· 灰区无采样',
      '6 left / 2 right donors · Mirrored · Gray = unsampled');
    if (!genes) {
      note = coverage(item) + text(' · 灰区无数据', ' · Gray = no data');
      if (item.disorder) {
        const negative = item.subcorticalOnly
          ? text('负值表示体积较小', 'Negative = smaller')
          : text('负值表示皮层较薄', 'Negative = thinner');
        note = negative + ' · ' + note;
      }
    }
    const unit = genes ? text('AHBA 相对表达', 'AHBA relative expression') : item.unit;
    legend.setAttribute('aria-label', title);
    legend.replaceChildren(element('strong', '', title), element('span', '', unit),
      bar, ticks, element('p', '', note));
    legend.hidden = false;
  }

  function geneCoverage(id) {
    const { matrix } = result;
    const position = matrix.regionIds.indexOf(id);
    const samples = matrix.rawSampleCounts[position] ?? 0;
    const donors = matrix.rawDonorCounts[position] ?? 0;
    const mirrored = matrix.mirroredDonorCounts[position] ?? 0;
    const stats = text(
      'AHBA 原始采样 ' + samples + ' 样本 / ' + donors + ' 供体',
      'AHBA raw coverage · ' + samples + ' samples / ' + donors + ' donors',
    );
    card.append(element('p', '', stats));
    if (!samples && mirrored) {
      card.append(element('p', '', text('仅有镜像数据', 'Mirrored data only')));
    }
    const leaders = topRegionGenes(matrix, index, id);
    if (!leaders.length) return;
    const links = element('div', 'mm-genes', text('相对表达最高', 'Highest relative expression'));
    for (const { symbol, value } of leaders) {
      const link = button(symbol, () => selectItem('gene', symbol));
      link.title = formatScore(value, result.scale, 'gene');
      links.append(link);
    }
    card.append(links);
  }

  function mapCoverage(id) {
    const { item, data } = result;
    const details = data.details[item.id]?.[id];
    if (details) {
      const stats = [
        'SE ' + (details.se ?? '—'),
        'p ' + (details.p ?? '—'),
        'FDR q ' + (details.fdr ?? '—'),
      ];
      card.append(element('p', '', stats.join(' · ')));
      const counts = (details.nPatients ?? '—') + ' / ' + (details.nControls ?? '—');
      card.append(element('p', '', text('患者 / 对照 ', 'Patients / controls ') + counts));
    }
    card.append(element('p', '', item.citation));
    if (item.ecosystem === 'neuromark') overlappingComponents(id);
  }

  function overlappingComponents(id) {
    const leaders = topRegionMaps(result.data, catalog.maps, id, 'neuromark');
    if (!leaders.length) return;
    const label = text('平均 z 最高的成分（可重叠）', 'Highest mean z (components overlap)');
    const links = element('div', 'mm-genes', label);
    for (const { item, value } of leaders) {
      const link = button(name(item) + ' ' + value.toFixed(2), () => selectItem('maps', item.id));
      link.title = item.tracer;
      links.append(link);
    }
    card.append(links);
  }

  function syncSelection() {
    if (!result) return;
    const id = getSelected();
    card.remove();
    for (const row of panel.querySelectorAll('[data-roi]')) {
      row.setAttribute('aria-pressed', String(Number(row.dataset.roi) === id));
    }
    if (id === null || currentAtlas !== getAtlasId()) return;
    const { ranked, values } = result;
    const rank = ranked.findIndex(([key]) => key === id) + 1;
    const genes = lens === 'gene';
    card.replaceChildren(element('strong', '', itemName(lens, genes ? geneId : mapId)));
    if (rank) {
      const unit = genes ? '' : ' ' + result.item.unit;
      const value = formatScore(values.get(id), result.scale, result.kind);
      const score = value + unit + ' · #' + rank + ' / ' + ranked.length;
      card.append(element('p', 'mm-value', score));
    } else {
      const missing = genes
        ? text('AHBA 无有效采样，不代表零表达', 'No AHBA data. This does not imply zero expression.')
        : text('该脑区无数据', 'No data for this region');
      card.append(element('p', '', missing));
    }
    if (genes) geneCoverage(id);
    else mapCoverage(id);
    byId('regionSummary').after(card);
  }

  function ranking() {
    const list = element('div', 'mm-list');
    const { ranked, scale } = result;
    if (!ranked.length) return notice(text('当前图谱无有效数据', 'No data in this atlas'));
    for (const [id, value] of ranked) {
      const row = button('', () => onSelect(id), 'function-result-row');
      row.dataset.roi = id;
      const dot = element('span', 'mm-dot');
      dot.style.background = scale.colors.get(id);
      const label = getName(id);
      row.title = label;
      row.append(dot, element('span', 'function-row-name', label),
        element('span', 'mm-score', formatScore(value, scale, result.kind)));
      list.append(row);
    }
    return list;
  }

  function searchBox(placeholder, update) {
    const row = element('div', 'mm-bar');
    const input = element('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    input.oninput = () => update(input.value.trim());
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && input.value.trim()) {
        panel.querySelector('.mm-hits button')?.click();
      }
      if (event.key === 'Escape' && input.value) {
        event.stopPropagation();
        event.preventDefault();
        input.value = '';
        update('');
      }
    };
    const label = lens === 'gene'
      ? text('完整目录', 'Catalog')
      : text('完整目录', 'All ' + catalog.maps.length);
    row.append(input, button(label, openCatalog));
    return row;
  }

  function chip(label, active, action) {
    const node = button(label, action, 'mm-chip');
    node.setAttribute('aria-pressed', String(active));
    return node;
  }

  function genePicker() {
    const chips = element('div', 'mm-chips');
    const hits = element('div', 'mm-list mm-hits');
    const update = query => {
      hits.hidden = !query;
      hits.replaceChildren();
      if (!query) return;
      const matches = findGenes(index, query);
      for (const id of matches) {
        hits.append(button(itemName('gene', id), () => selectItem('gene', id), 'mm-option'));
      }
      if (!matches.length) hits.append(notice(text('无匹配项', 'No matches')));
    };
    update('');
    const hint = text('搜索基因或基因集', 'Find gene or gene set');
    const addGene = (id, label, title) => {
      const node = chip(label, geneId === id, () => selectItem('gene', id));
      node.title = title;
      chips.append(node);
    };
    for (const { symbol, tagZh, tagEn } of index.featuredGenes) {
      addGene(symbol, symbol, text(tagZh, tagEn));
    }
    const codes = { schizophrenia: 'SCZ', depression: 'MDD' };
    for (const item of index.geneSets) {
      const code = codes[item.disorder];
      if (code) addGene(item.id, code + text(' 风险集', ' risk'), name(item));
    }
    panel.append(searchBox(hint, update), chips, hits);
  }

  function mapPicker(ranks) {
    const chips = element('div', 'mm-chips');
    const list = element('div', 'mm-list mm-hits');
    const toggle = element('div', 'mm-switch');
    const categories = [{ id: '', nameZh: '全部', nameEn: 'All' }, ...catalog.categories];
    const pickerTab = chip(text('选图谱', 'Maps'), !showRanks, () => changeView(false));
    const rankTab = chip(text('脑区排名', 'Region ranks'), showRanks, () => changeView(true));
    toggle.append(pickerTab, rankTab);

    function changeView(next) {
      showRanks = next;
      pickerTab.setAttribute('aria-pressed', String(!next));
      rankTab.setAttribute('aria-pressed', String(next));
      list.hidden = next;
      ranks.hidden = !next;
    }

    function filterMaps(query) {
      changeView(false);
      const term = query.toLowerCase();
      list.replaceChildren();
      for (const item of catalog.maps) {
        if (category && category !== item.category) continue;
        const fields = [item.nameZh, item.nameEn, item.id, item.tracer, item.citation];
        if (!fields.join(' ').toLowerCase().includes(term)) continue;
        const row = button(name(item), () => selectItem('maps', item.id), 'mm-option');
        row.setAttribute('aria-pressed', String(mapId === item.id));
        row.title = item.tracer + ' · ' + item.unit;
        list.append(row);
      }
      if (!list.childElementCount) list.append(notice(text('无匹配项', 'No matches')));
    }

    const search = searchBox(text('搜索脑图、示踪剂或作者', 'Map, tracer or author'), filterMaps);
    for (const item of categories) {
      const count = catalog.maps.filter(map => !item.id || map.category === item.id).length;
      const node = chip(name(item) + ' ' + count, category === item.id, () => {
        category = item.id;
        for (const pill of chips.children) pill.setAttribute('aria-pressed', String(node === pill));
        search.firstElementChild.value = '';
        filterMaps('');
        list.scrollTop = 0;
      });
      chips.append(node);
    }
    const initialRanks = showRanks;
    filterMaps('');
    changeView(initialRanks);
    panel.append(search, chips, toggle, list, ranks);
  }

  function decoding() {
    const strip = element('details', 'mm-decoding');
    const correlations = [];
    if (result.data) {
      for (const item of catalog.maps) {
        if (lens === 'maps' && item.id === mapId) continue;
        // 105 components would crowd out every other map in this short list.
        if (item.ecosystem === 'neuromark') continue;
        if (item.nativeAtlasOnly && item.nativeAtlasOnly !== currentAtlas) continue;
        const { r, n } = spatialPearson(result.values, mapValues(result.data, item.id));
        if (Number.isFinite(r)) correlations.push({ item, r, n });
      }
    }
    correlations.sort((left, right) => Math.abs(right.r) - Math.abs(left.r));
    const coefficient = r => 'r = ' + (r > 0 ? '+' : '') + r.toFixed(2);
    const title = text('探索性空间相关', 'Exploratory correlations');
    const top = correlations[0];
    const summary = top ? title + ' · ' + name(top.item) + '  ' + coefficient(top.r) : title;
    strip.append(element('summary', '', summary));
    if (top) {
      for (const row of correlations.slice(0, 5)) {
        const select = () => selectItem('maps', row.item.id, true);
        const link = button('', select, 'mm-link mm-corr-row');
        link.append(
          element('span', 'mm-corr-name', name(row.item)),
          element('span', 'mm-corr-stat', coefficient(row.r) + ' · n=' + row.n),
        );
        strip.append(link);
      }
      strip.append(element('p', '', text(
        '按 |r| 排序。描述性 Pearson r，n 为共同有效脑区数，未做空间自相关 Spin 校正。',
        'Sorted by |r|. Descriptive Pearson r, n shared regions. No spatial spin correction.',
      )));
    } else {
      strip.append(notice(text('暂无可计算的相关结果', 'No correlations available')));
    }
    if (lens === 'maps' && result.item.disorder) {
      const geneSet = index?.geneSets.find(item => item.disorder === result.item.disorder);
      if (geneSet) {
        strip.append(button('→ ' + name(geneSet), () => selectItem('gene', geneSet.id, true)));
      }
    }
    return strip;
  }

  function drawPanel() {
    panel.replaceChildren(header());
    if (previousAtlasId && currentAtlas === NATIVE_ATLAS) {
      const message = text(
        '已切换至 ENIGMA 原生 Desikan–Killiany 空间（68 皮层 + 14 皮层下），避免跨图谱失真。',
        'Native ENIGMA Desikan–Killiany space (68 cortical + 14 subcortical). No resampling.',
      );
      panel.append(notice(message, button(text('恢复图谱', 'Restore atlas'), () => onLens('region'))));
    } else if (fallback) {
      panel.append(notice(text('原图谱不支持热图，已切换至 AAL3。',
        'Previous view unsupported. Switched to AAL3.')));
    }
    const title = element('h2', 'mm-title', scientificTitle());
    const ranks = ranking();
    if (lens === 'gene') {
      genePicker();
      panel.append(title, ranks);
    } else {
      panel.append(title);
      mapPicker(ranks);
    }
    panel.append(decoding());
    for (const scroller of panel.querySelectorAll('.mm-chips, .mm-hits')) {
      const active = scroller.querySelector('[aria-pressed="true"]');
      if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    panel.scrollTop = 0;
    syncSelection();
  }

  function clearOverlay() {
    if (!result) return;
    result = null;
    card.remove();
    legend.hidden = true;
    onHeatmap(null);
  }

  function display(item, matrix, data) {
    const genes = lens === 'gene';
    const values = genes
      ? geneExpression(matrix, index, item?.genes || [geneId])
      : mapValues(data, item.id);
    const visibleIds = new Set(getRegions().map(region => region.id));
    for (const id of values.keys()) {
      if (!visibleIds.has(id)) values.delete(id);
    }
    const byMagnitude = !genes && Boolean(item?.disorder);
    const ranked = [...values].filter(([, value]) => Number.isFinite(value))
      .sort((left, right) => (byMagnitude
        ? Math.abs(right[1]) - Math.abs(left[1]) || left[1] - right[1]
        : right[1] - left[1]));
    const geneKind = item ? 'gene-set' : 'gene';
    const kind = genes ? geneKind : item.scale;
    const scale = heatmapScale(values, kind);
    result = { item, ranked, matrix, values, scale, kind, data };
    if (ranked.length) {
      onHeatmap(scale.colors);
      drawLegend();
    }
    drawPanel();
  }

  async function loadSupplement(token) {
    // A missing secondary dataset must not block the primary visualization.
    try {
      if (lens === 'gene') {
        catalog = await loadMapCatalog();
        if (token !== revision) return;
        const data = await loadAtlasMaps(catalog, currentAtlas);
        if (token !== revision) return;
        result.data = data;
      } else if (result.item.disorder) {
        index = await loadGeneIndex();
      } else {
        return;
      }
      if (token !== revision) return;
      const previous = panel.querySelector('.mm-decoding');
      const updated = decoding();
      updated.open = previous.open;
      previous.replaceWith(updated);
    } catch (error) {
      if (token === revision) console.warn('Optional multimodal data unavailable', error);
    }
  }

  function switchAtlas(target, token) {
    switchingTo = target;
    return onAtlas(target, () => token === revision).then(() => {
      if (token !== revision) return;
      switchingTo = null;
      if (getAtlasId() !== target) throw new Error('Atlas unavailable: ' + target);
      refresh(false);
    });
  }

  async function refresh(allowSwitch) {
    const token = ++revision;
    switchingTo = null;
    currentAtlas = getAtlasId();
    currentRegions = getRegions();
    clearOverlay();
    panel.replaceChildren(header());
    if (location.protocol === 'file:') {
      panel.append(notice(text('请通过 HTTP(S) 打开网站，离线文件无法读取热图数据。',
        'Open the site over HTTP(S). Heatmaps are unavailable on file://.')));
      return;
    }
    panel.append(notice(text('正在载入数据…', 'Loading data…')));
    try {
      const genes = lens === 'gene';
      if (genes) index = await loadGeneIndex();
      else catalog = await loadMapCatalog();
      if (token !== revision) return;
      const manifest = genes ? index : catalog;
      if (genes && !index.genes.includes(geneId) &&
          !index.geneSets.some(set => set.id === geneId)) {
        geneId = index.featuredGenes[0]?.symbol || index.genes[0];
      }
      const item = genes
        ? index.geneSets.find(set => set.id === geneId)
        : catalog.maps.find(map => map.id === mapId &&
            (!requestedCategory || map.category === requestedCategory)) ||
          catalog.maps.find(map => map.category === requestedCategory) || catalog.maps[0];
      if (!genes) mapId = item.id;
      requestedCategory = null;
      const native = item?.nativeAtlasOnly;
      const supported = Object.hasOwn(manifest.atlases, currentAtlas);
      if (!supported || (native && native !== currentAtlas)) {
        const target = native || 'aal3';
        if (!allowSwitch || !manifest.atlases[target]) {
          const message = native
            ? text('此脑图仅支持 Desikan–Killiany。', 'This map requires Desikan–Killiany.')
            : text('此视图无预计算数据，热图已暂停。', 'Heatmap paused. No data for this view.');
          if (!inspector.state.visible || panel.hidden) onNotice?.(message);
          panel.replaceChildren(header(), notice(message,
            button(text('切换至 ', 'Switch to ') + target, () => refresh(true))));
          return;
        }
        if (native && supported) previousAtlasId = currentAtlas;
        fallback = !native;
        await switchAtlas(target, token);
        return;
      }
      const matrix = genes ? await loadGeneMatrix(index, currentAtlas) : null;
      const data = genes ? null : await loadAtlasMaps(catalog, currentAtlas);
      if (token !== revision || currentAtlas !== getAtlasId()) return;
      display(item, matrix, data);
      loadSupplement(token);
    } catch (error) {
      if (token !== revision) return;
      clearOverlay();
      console.warn('Multimodal layer unavailable', error);
      const message = text('热图暂时无法载入，请检查网络或数据文件。',
        'Heatmap unavailable. Check the network or data files.');
      panel.replaceChildren(header(), notice(message,
        button(text('重试', 'Retry'), () => refresh(allowSwitch))));
    }
  }

  unlock(SHOW_IN_DOCK_BY_DEFAULT);
  syncDock();
  return {
    activate(mode) {
      const changed = mode !== lens;
      lens = mode;
      unlock(true);
      syncDock();
      syncTab(true);
      if (changed) refresh(true);
    },
    openCategory(id) {
      category = id;
      requestedCategory = id;
      showRanks = false;
      back = null;
      if (lens === 'maps') refresh(true);
      else onLens('maps');
    },
    atlasChanged() {
      if (!lens || (getAtlasId() === currentAtlas && currentRegions === getRegions())) return;
      const automatic = switchingTo === getAtlasId();
      switchingTo = null;
      if (!automatic) {
        previousAtlasId = null;
        fallback = false;
      }
      refresh(false);
    },
    exit() {
      if (!lens) return;
      revision += 1;
      lens = null;
      back = null;
      showRanks = false;
      category = '';
      requestedCategory = null;
      fallback = false;
      switchingTo = null;
      clearOverlay();
      if (dialog.open) dialog.close();
      panel.replaceChildren();
      syncTab(false);
      syncDock();
      const restore = previousAtlasId;
      previousAtlasId = null;
      currentRegions = null;
      if (restore && currentAtlas === NATIVE_ATLAS) {
        mapId = 'pet_d2';
        onAtlas(restore);
      }
    },
    setLanguage() {
      syncDock();
      if (!lens) return;
      syncTab(false);
      if (result) drawPanel();
      else if (!switchingTo) refresh(false);
      if (!legend.hidden) drawLegend();
    },
    syncSelection,
    get hasOverlay() {
      return Boolean(result?.ranked.length);
    },
  };
}
