/** Direct manipulation in paper millimetres. Only committed edits reach the recipe. */
import { createDefaultEditState } from './recipe.js';

const byId = id => document.getElementById(id);
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
const round = value => Math.round(value * 1000) / 1000;
const directions = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

function describe(id) {
  const names = {
    colorbar: 'Colorbar 色条',
    dualLegend: '双编码图例',
    'header:panelTag': '面板标号',
    'header:title': '图题',
  };
  if (Object.hasOwn(names, id)) return names[id];
  return id.replace(/^view:/, '视图 ').replace(/^orient:/, '方位标 ').replace(/^ann:/, '标注 ');
}

function svgNode(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function bounds(group, sheet, unit) {
  const target = group.dataset.editKind === 'annotation' ? group.querySelector('text') : group;
  const rect = target.getBoundingClientRect();
  const x = (rect.left - sheet.left) * unit;
  const y = (rect.top - sheet.top) * unit;
  const width = rect.width * unit;
  const height = rect.height * unit;
  const text = group.querySelector('text[data-semantic]');
  let baseline = null;
  if (text && !text.getAttribute('transform')) {
    const point = new DOMPoint(0, Number(text.getAttribute('y')));
    baseline = (point.matrixTransform(text.getScreenCTM()).y - sheet.top) * unit;
  }
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2, baseline };
}

function nearestGuide(delta, origin, candidates) {
  let guide = null;
  let distance = 1.6;
  for (const position of candidates) {
    const difference = Math.abs(position - origin - delta);
    if (difference < distance) {
      guide = position;
      distance = difference;
    }
  }
  return { guide, delta: guide === null ? delta : guide - origin };
}

function drawSelection(svg, box, unit, move) {
  byId('stEditOverlay')?.remove();
  const overlay = svgNode('g', {
    id: 'stEditOverlay',
    'pointer-events': 'none',
    stroke: '#285af5',
    'stroke-width': 1.5 * unit,
    fill: 'none',
  });
  const x = box.x - unit * 3;
  const y = box.y - unit * 3;
  const width = box.width + unit * 6;
  const height = box.height + unit * 6;
  overlay.append(svgNode('rect', { x, y, width, height }));
  for (const left of [x, x + width]) {
    for (const top of [y, y + height]) {
      overlay.append(svgNode('rect', {
        x: left - 2.5 * unit,
        y: top - 2.5 * unit,
        width: 5 * unit,
        height: 5 * unit,
        fill: 'white',
      }));
    }
  }
  svg.append(overlay);
  if (!move) return;

  const dash = { 'stroke-dasharray': 4 * unit, 'stroke-width': unit };
  const { guideX, guideY, dx, dy } = move;
  if (guideX !== null) {
    overlay.append(svgNode('line', { ...dash, x1: guideX, x2: guideX, y1: 0, y2: '100%' }));
  }
  if (guideY !== null) {
    overlay.append(svgNode('line', { ...dash, y1: guideY, y2: guideY, x1: 0, x2: '100%' }));
  }
  const label = svgNode('text', {
    x: Math.max(unit, Math.min(x, svg.viewBox.baseVal.width - 155 * unit)),
    y: Math.max(12 * unit, y - 6 * unit),
    'font-size': 11 * unit,
    fill: '#285af5',
    stroke: 'white',
    'stroke-width': 2 * unit,
    'paint-order': 'stroke',
  });
  label.textContent = `ΔX ${dx.toFixed(1)}  ΔY ${dy.toFixed(1)} mm`;
  overlay.append(label);
}

function previewMove(group, svg, dx, dy, offset) {
  const { editKind, editId } = group.dataset;
  if (editKind === 'annotation') {
    const text = group.querySelector('text');
    text.setAttribute('transform', `translate(${dx} ${dy})`);
    const dot = group.querySelector('circle');
    const px = dot.getAttribute('cx');
    const py = Number(dot.getAttribute('cy'));
    const x = Number(text.getAttribute('x')) + dx;
    const y = Number(text.getAttribute('y')) + dy;
    const elbow = y < py ? y + 1.1 : y - 2.1;
    group.querySelector('polyline').setAttribute('points', `${px},${py} ${x},${elbow}`);
    return;
  }
  group.setAttribute('transform', `translate(${offset.dx + dx} ${offset.dy + dy})`);
  if (editKind !== 'view') return;
  for (const label of svg.querySelectorAll('[data-parent-view]')) {
    if ('view:' + label.dataset.parentView === editId) {
      label.setAttribute('transform', `translate(${dx} ${dy})`);
    }
  }
}

export function createVectorEditor({ state, compose, record, undo, sound, notify }) {
  const host = byId('svgHost');
  const edits = () => state.recipe.editState;
  const groups = () => [...host.querySelectorAll('[data-edit-id]')];
  let selected = null;
  let mode = 'annotate';
  let drag = null;
  let inlineInput = null;
  let scaleStart = null;

  const selectedGroup = () => groups().find(group => group.dataset.editId === selected);
  const annotation = () => state.recipe.annotations.find(item => 'ann:' + item.id === selected);
  const busy = () => state.comparing || state.isSwitchingTemplate;

  function currentOffset() {
    const item = annotation();
    if (item) return { dx: item.labelDx ?? 0, dy: item.labelDy ?? 0 };
    return edits().elementOffsets[selected] ?? { dx: 0, dy: 0 };
  }

  function setOffset(dx, dy, scale = currentOffset().scale) {
    const item = annotation();
    if (item) {
      item.labelDx = round(clamp(dx, 120));
      item.labelDy = round(clamp(dy, 120));
      return;
    }
    const offset = { dx: round(clamp(dx, 180)), dy: round(clamp(dy, 180)) };
    if (scale !== undefined) offset.scale = scale;
    edits().elementOffsets[selected] = offset;
  }

  function snapshot() {
    return structuredClone({
      editState: edits(),
      annotations: state.recipe.annotations,
    });
  }

  function commit(change, before = snapshot()) {
    if (busy()) return;
    change();
    if (JSON.stringify(before) !== JSON.stringify(snapshot())) record(before);
    compose();
  }

  function updateSelection() {
    const group = mode === 'edit' && selectedGroup();
    if (!group) selected = null;
    byId('editSelectionCard').hidden = !group;
    byId('editStatus').textContent = selected
      ? '矢量编辑 · 已选 ' + describe(selected)
      : '点击画布元素拖动排布或双击改字';
    byId('editUndo').disabled = !state.history.length;
    const count = edits().hiddenElements.length;
    byId('restoreHidden').disabled = !count;
    byId('restoreHidden').textContent = `恢复隐藏 (${count})`;
    byId('stEditOverlay')?.remove();
    if (!group) return;
    const { dx, dy, scale = 1 } = currentOffset();
    const limit = annotation() ? 120 : 180;
    for (const [id, value] of [['editDx', dx], ['editDy', dy]]) {
      const input = byId(id);
      input.min = -limit;
      input.max = limit;
      input.value = value;
    }
    byId('selectionName').textContent = describe(selected);
    byId('scaleField').hidden = group.dataset.editKind !== 'view';
    byId('viewScale').value = Math.round(scale * 100);
    byId('scaleValue').textContent = byId('viewScale').value + '%';
    byId('orientationField').hidden = selected !== 'colorbar';
    for (const button of document.querySelectorAll('[data-orientation]')) {
      const active = button.dataset.orientation === edits().colorbarOrientation;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const text = group.querySelector('[data-semantic]');
    byId('textField').hidden = !text;
    byId('editText').maxLength = annotation() ? 42 : 120;
    byId('editText').value = text?.textContent ?? '';
    byId('hideElement').textContent = annotation() ? '删除标注' : '隐藏此元素';
    const svg = group.ownerSVGElement;
    const sheet = svg.getBoundingClientRect();
    if (!sheet.width) return;
    const unit = svg.viewBox.baseVal.width / sheet.width;
    drawSelection(svg, bounds(group, sheet, unit), unit);
  }

  function setMode(next) {
    if (next === mode || busy()) return;
    cancelDrag();
    mode = next;
    selected = null;
    document.body.dataset.mode = mode;
    byId('editContextBar').hidden = mode !== 'edit';
    byId('restoreMenu').hidden = true;
    byId('paperSheet').title = mode === 'edit' ? '' : '点击脑区添加矢量引线标注';
    for (const button of document.querySelectorAll('[data-editor-mode]')) {
      const active = button.dataset.editorMode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    updateSelection();
    sound.playLensSwitch();
  }

  function setText(value) {
    const semantic = selectedGroup()?.querySelector('[data-semantic]');
    if (!semantic || !value.trim() || value === semantic.textContent) {
      updateSelection();
      return;
    }
    commit(() => {
      const item = annotation();
      if (item) item.label = value.slice(0, 42);
      else edits().textOverrides[semantic.dataset.semantic] = value.slice(0, 120);
    });
  }

  function openInline(event) {
    // Captured pointer events can retarget a double click to the persistent host.
    const target = event.target === host
      ? document.elementFromPoint(event.clientX, event.clientY)
      : event.target;
    const text = target?.closest('text[data-semantic]');
    if (mode !== 'edit' || !text || busy() || inlineInput) return;
    selected = text.closest('[data-edit-id]').dataset.editId;
    updateSelection();
    const rect = text.getBoundingClientRect();
    const input = document.createElement('input');
    inlineInput = input;
    input.className = 'st-inline-editor';
    input.setAttribute('aria-label', '编辑显示文字');
    input.maxLength = annotation() ? 42 : 120;
    input.value = text.textContent;
    const width = Math.min(innerWidth - 16, Math.max(145, rect.width + 30));
    input.style.width = width + 'px';
    input.style.left = Math.max(8, Math.min(rect.left, innerWidth - width - 8)) + 'px';
    input.style.top = Math.max(0, rect.top + rect.height / 2 - 16) + 'px';
    const finish = save => {
      if (!inlineInput) return;
      inlineInput = null;
      input.remove();
      if (save) setText(input.value);
    };
    input.addEventListener('keydown', key => {
      if (key.isComposing) return;
      if (key.key === 'Enter') {
        key.stopPropagation();
        key.preventDefault();
        finish(true);
      }
    });
    input.addEventListener('blur', () => finish(false));
    document.body.append(input);
    input.select();
  }

  function startDrag(event) {
    if (mode !== 'edit' || busy() || event.button !== 0 || !event.isPrimary || drag) return;
    const group = event.target.closest('[data-edit-id]');
    selected = group?.dataset.editId ?? null;
    updateSelection();
    if (!group) return;
    const svg = group.ownerSVGElement;
    const sheet = svg.getBoundingClientRect();
    const unit = svg.viewBox.baseVal.width / sheet.width;
    const box = bounds(group, sheet, unit);
    const siblings = groups().filter(other => other !== group &&
      'view:' + other.dataset.parentView !== selected);
    const targets = siblings.map(other => bounds(other, sheet, unit));
    host.setPointerCapture(event.pointerId);
    drag = {
      group, svg, unit, box,
      startX: event.clientX,
      startY: event.clientY,
      pointer: event.pointerId,
      offset: currentOffset(),
      xs: [svg.viewBox.baseVal.width / 2, ...targets.map(target => target.cx)],
      ys: targets.map(target => target.cy),
      baselines: targets.map(target => target.baseline).filter(value => value !== null),
    };
  }

  function moveDrag(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { startX, startY, box, offset, group, svg, unit } = drag;
    const diffX = event.clientX - startX;
    const diffY = event.clientY - startY;
    if (!drag.move && Math.hypot(diffX, diffY) < 3) return;
    const horizontal = nearestGuide(diffX * unit, box.cx, drag.xs);
    let vertical = nearestGuide(diffY * unit, box.cy, drag.ys);
    if (box.baseline !== null) {
      const baseline = nearestGuide(diffY * unit, box.baseline, drag.baselines);
      if (baseline.guide !== null && (vertical.guide === null ||
          Math.abs(baseline.delta - diffY * unit) < Math.abs(vertical.delta - diffY * unit))) {
        vertical = baseline;
      }
    }
    const limit = annotation() ? 120 : 180;
    const dx = clamp(offset.dx + horizontal.delta, limit) - offset.dx;
    const dy = clamp(offset.dy + vertical.delta, limit) - offset.dy;
    drag.move = { dx, dy, guideX: horizontal.guide, guideY: vertical.guide };
    previewMove(group, svg, dx, dy, offset);
    drawSelection(svg, { ...box, x: box.x + dx, y: box.y + dy }, unit, drag.move);
  }

  function cancelDrag() {
    if (!drag) return;
    const { pointer, move, group, svg, offset } = drag;
    drag = null;
    if (host.hasPointerCapture(pointer)) host.releasePointerCapture(pointer);
    if (move && group.isConnected) {
      previewMove(group, svg, 0, 0, offset);
      updateSelection();
    }
  }

  function endDrag(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { move, offset, group } = drag;
    cancelDrag();
    if (!move || !group.isConnected || event.type !== 'pointerup' || busy()) return;
    commit(() => setOffset(offset.dx + move.dx, offset.dy + move.dy));
  }

  function hide() {
    if (!selected || busy()) return;
    const item = annotation();
    if (!item && edits().hiddenElements.length >= 32) {
      notify('最多隐藏 32 个元素，请先恢复部分元素');
      return;
    }
    commit(() => {
      if (item) {
        state.recipe.annotations = state.recipe.annotations.filter(other => other !== item);
      } else {
        edits().hiddenElements.push(selected);
      }
      selected = null;
    });
    sound.playDrawerToggle(false);
  }

  function toggleRestore() {
    const menu = byId('restoreMenu');
    menu.hidden = !menu.hidden;
    if (menu.hidden) return;
    menu.replaceChildren();
    for (const id of [null, ...edits().hiddenElements]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = id ? '恢复 ' + describe(id) : '全部恢复';
      button.addEventListener('click', () => {
        menu.hidden = true;
        commit(() => {
          edits().hiddenElements = id ? edits().hiddenElements.filter(item => item !== id) : [];
          selected = id;
        });
        sound.playDrawerToggle(true);
      });
      menu.append(button);
    }
  }

  function resetSelected() {
    commit(() => {
      const item = annotation();
      if (item) {
        item.labelDx = 0;
        item.labelDy = 0;
        return;
      }
      delete edits().elementOffsets[selected];
      if (selected === 'colorbar') edits().colorbarOrientation = 'horizontal';
      delete edits().textOverrides[selected === 'colorbar' ? 'colorbar:label' : selected];
    });
  }

  function resetLayout() {
    commit(() => {
      state.recipe.editState = createDefaultEditState();
      for (const item of state.recipe.annotations) {
        item.labelDx = 0;
        item.labelDy = 0;
      }
      selected = null;
    });
  }

  function shortcut(event) {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        event.target.matches('input, textarea, select') || event.target.isContentEditable ||
        busy() || drag) return;
    const key = event.key.toLowerCase();
    if (key === 'a' || key === 'v') {
      event.preventDefault();
      setMode(key === 'a' ? 'annotate' : 'edit');
      return;
    }
    if (mode !== 'edit') return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!byId('restoreMenu').hidden) byId('restoreMenu').hidden = true;
      else if (!selected) setMode('annotate');
      else {
        selected = null;
        updateSelection();
      }
      return;
    }
    if (!selected) return;
    if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      hide();
      return;
    }
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    const [x, y] = directions[event.key];
    const { dx, dy } = currentOffset();
    const step = event.shiftKey ? 2 : 0.5;
    commit(() => setOffset(dx + x * step, dy + y * step));
  }

  for (const button of document.querySelectorAll('[data-editor-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.editorMode));
  }
  for (const button of document.querySelectorAll('[data-orientation]')) {
    button.addEventListener('click', () => {
      if (edits().colorbarOrientation === button.dataset.orientation) return;
      commit(() => {
        edits().colorbarOrientation = button.dataset.orientation;
      });
      sound.playLensSwitch();
    });
  }
  for (const id of ['editDx', 'editDy']) {
    byId(id).addEventListener('change', () => {
      const dx = byId('editDx').valueAsNumber;
      const dy = byId('editDy').valueAsNumber;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return updateSelection();
      commit(() => setOffset(dx, dy));
    });
  }
  byId('viewScale').addEventListener('input', event => {
    if (!selected || busy()) return;
    scaleStart ??= snapshot();
    const { dx, dy } = currentOffset();
    setOffset(dx, dy, event.target.valueAsNumber / 100);
    compose();
  });
  byId('viewScale').addEventListener('change', () => {
    if (scaleStart) commit(() => {}, scaleStart);
    scaleStart = null;
  });
  byId('editText').addEventListener('change', event => setText(event.target.value));
  byId('hideElement').addEventListener('click', hide);
  byId('resetElement').addEventListener('click', resetSelected);
  byId('restoreHidden').addEventListener('click', toggleRestore);
  byId('resetLayout').addEventListener('click', resetLayout);
  byId('editUndo').addEventListener('click', undo);
  byId('editDone').addEventListener('click', () => setMode('annotate'));
  host.addEventListener('pointerdown', startDrag);
  host.addEventListener('pointermove', moveDrag);
  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', endDrag);
  host.addEventListener('lostpointercapture', endDrag);
  host.addEventListener('dblclick', openInline);
  document.addEventListener('keydown', shortcut);
  // Handle the active edit before the document-level Escape handler for export notices.
  window.addEventListener('keydown', event => {
    if (mode !== 'edit' || event.key !== 'Escape' || event.isComposing) return;
    if (inlineInput) {
      event.preventDefault();
      inlineInput.blur();
    } else {
      shortcut(event);
    }
    if (event.defaultPrevented) event.stopPropagation();
  }, true);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('#restoreWrap')) byId('restoreMenu').hidden = true;
  });
  function handleResize() {
    inlineInput?.blur();
    if (selected && !drag) updateSelection();
  }

  window.addEventListener('blur', cancelDrag);
  window.addEventListener('resize', handleResize);
  new ResizeObserver(handleResize).observe(host);

  return {
    cancelDrag,
    updateSelection,
    get editing() {
      return mode === 'edit';
    },
  };
}
