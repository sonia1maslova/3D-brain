import { buildFunctionIndex, filterFunctionConcepts, heatColor } from './function-heatmap.js';

export function createFunctionExplorer({ document, getRegions, modelFor, getLanguage, getName, getSelected, isPending = () => false, onHeatmap, onChoose, onSelect }) {
  const byId = id => document.getElementById(id);
  let index = buildFunctionIndex([], modelFor), active = null;
  function make(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const en = () => getLanguage() === 'en';
  const title = concept => en() ? concept.name : concept.nameZh || concept.name;
  const counter = (count, zhUnit, enUnit) => `${count.toLocaleString(en() ? 'en-US' : 'zh-CN')} ${en() ? enUnit : zhUnit}`;

  function renderResults() {
    if (!active) return;
    const matches = index.matches.get(active.id) || [];
    const list = byId('functionResults'), fragment = document.createDocumentFragment();
    byId('functionTitle').textContent = title(active);
    byId('legendConcept').textContent = title(active);
    byId('functionResultStatus').textContent = matches.length
      ? (en() ? `${counter(matches.length, '个脑区', 'regions')} · sorted by signed z` : `${counter(matches.length, '个脑区', 'regions')} · 按 signed z 排序`)
      : (en() ? 'No regions passed positive FDR-corrected thresholds.' : '没有脑区达到正向双校正条件。');
    if (matches.length) {
      for (const { id, stats } of matches) {
        const row = make('button', 'function-result-row');
        const z = stats.z_association_raw;
        row.type = 'button';
        row.dataset.regionId = String(id);
        row.dataset.z = String(z);
        row.setAttribute('aria-pressed', String(getSelected() === id));
        const swatch = make('span', 'heat-swatch');
        swatch.style.backgroundColor = heatColor(z, index.zMax);
        swatch.setAttribute('aria-hidden', 'true');
        row.append(swatch, make('span', 'function-row-name', getName(id)),
          make('span', 'function-z', z.toFixed(2)));
        row.onclick = () => onSelect(id);
        fragment.append(row);
      }
    }
    list.replaceChildren(fragment);
  }

  function renderLegend() {
    const canvas = byId('legendScale');
    const context = canvas.getContext('2d');
    if (context) for (let x = 0; x < canvas.width; x++) {
      context.fillStyle = heatColor(x / (canvas.width - 1) * index.zMax, index.zMax);
      context.fillRect(x, 0, 1, canvas.height);
    }
    byId('legendMax').textContent = String(index.zMax);
  }

  function apply(reveal) {
    byId('functionLegend').hidden = !active;
    document.querySelector?.('.spatial-app')?.classList?.toggle('has-legend', Boolean(active) || Boolean(byId('networkLegend') && !byId('networkLegend').hidden));
    if (!active) {
      byId('functionResults').replaceChildren();
      onHeatmap(null, { reveal: false });
      return;
    }
    const matches = index.matches.get(active.id) || [];
    const colors = new Map(matches.map(({ id, stats }) => [id, heatColor(stats.z_association_raw, index.zMax)]));
    renderResults();
    renderLegend();
    onHeatmap(colors, { reveal });
  }

  function choose(concept) {
    active = concept;
    apply(true);
    onChoose();
  }

  function renderPicker() {
    const input = byId('functionSearch');
    const rows = filterFunctionConcepts(index.concepts, input.value);
    const fragment = document.createDocumentFragment();
    for (const concept of rows) {
      const button = make('button', 'function-option');
      button.type = 'button';
      button.dataset.conceptId = concept.id;
      button.setAttribute('aria-pressed', String(active?.id === concept.id));
      button.append(make('span', 'function-row-name', title(concept)), make('span', 'function-count', counter(concept.hits, '区', 'ROIs')));
      button.onclick = () => choose(concept);
      fragment.append(button);
    }
    if (!rows.length) fragment.append(make('p', 'candidate-empty',
      index.concepts.length
        ? (en() ? 'No matching cognitive concepts found.' : '没有找到匹配的认知概念。')
        : isPending()
          ? (en() ? 'Loading functional associations…' : '正在载入文献功能关联索引…')
          : (en() ? 'No precomputed functional associations for this atlas.' : '当前图谱暂无可用的功能统计。')));
    byId('regionList').replaceChildren(fragment);
    byId('listCount').textContent = counter(rows.length, '个概念', 'concepts');
  }

  return {
    renderPicker,
    renderResults,
    refresh() {
      index = buildFunctionIndex(getRegions(), modelFor);
      if (active) {
        active = index.concepts.find(concept => concept.id === active.id) || null;
        apply(false);
      }
    },
    clear() { active = null; apply(false); },
    selectConceptById(conceptId, { reveal = false } = {}) {
      if (!conceptId) return false;
      const found = index.concepts.find((concept) => concept.id === conceptId);
      if (!found) return false;
      active = found;
      apply(reveal);
      return true;
    },
    get active() { return active; },
    get state() {
      return { conceptId: active?.id || null, zMax: index.zMax,
        matches: active ? (index.matches.get(active.id) || []).map(row => row.id) : [] };
    }
  };
}
