/** Direct manipulation in paper millimetres. Only committed edits reach the recipe. */
import { createDefaultEditState, FONT_FAMILIES } from './recipe.js';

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
    connectomeLegend: '连接组图例',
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
  return {
    x, y, width, height, cx: x + width / 2, cy: y + height / 2, baseline,
    kind: group.dataset.editKind,
  };
}

const fontKinds = new Set(['header', 'orient', 'annotation']);
const scaleKinds = new Set(['view', 'colorbar', 'dualLegend', 'connectomeLegend']);

function fontSize(group, style) {
  const size = Number(group.querySelector('text')?.getAttribute('font-size'));
  return style?.fontPt ?? (size / 0.3528 || 7);
}

function nearestGuide(delta, pairs, disabled) {
  let guide = null;
  let correction = 0;
  let distance = disabled ? 0 : 1.6;
  for (const [origin, candidates] of pairs) {
    for (const position of candidates) {
      const difference = position - origin - delta;
      if (Math.abs(difference) < distance) {
        guide = position;
        correction = difference;
        distance = Math.abs(difference);
      }
    }
  }
  return { guide, delta: delta + correction };
}

// Project the pointer displacement onto the diagonal. Clamping precedes compensation,
// so the opposite corner stays fixed even when the pointer crosses the anchor.
export function resizeFromCorner(box, corner, start, kind, deltaX, deltaY, modifiers) {
  const font = fontKinds.has(kind);
  const centered = modifiers.altKey;
  const x = box.width * (corner.endsWith('e') ? 1 : -1);
  const y = box.height * (corner.startsWith('s') ? 1 : -1);
  const projection = (x * deltaX + y * deltaY) / (x * x + y * y || 1);
  let value = start * (1 + projection * (centered ? 2 : 1));
  const step = font ? 0.5 : 0.05;
  if (modifiers.shiftKey) value = Math.round(value / step) * step;
  let limits = [0.65, 1.5];
  if (font) limits = [4.5, 24];
  if (kind === 'view') limits = [0.55, 1.6];
  value = round(Math.min(limits[1], Math.max(limits[0], value)));
  const ratio = value / start;
  return {
    dx: centered ? 0 : x * (ratio - 1) / 2,
    dy: centered ? 0 : y * (ratio - 1) / 2,
    ratio,
    value,
    font,
    badge: font ? value.toFixed(1) + ' pt' : Math.round(value * 100) + '%',
  };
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
  const frame = { x, y, width, height, 'pointer-events': 'none' };
  overlay.append(svgNode('rect', { ...frame, stroke: '#ffffff', 'stroke-width': 2.6 * unit }));
  overlay.append(svgNode('rect', frame));
  if (fontKinds.has(box.kind) || scaleKinds.has(box.kind)) {
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const left = corner.endsWith('e') ? x + width : x;
      const top = corner.startsWith('s') ? y + height : y;
      const cursor = ['nw', 'se'].includes(corner) ? 'nwse-resize' : 'nesw-resize';
      overlay.append(svgNode('rect', {
        x: left - 3 * unit,
        y: top - 3 * unit,
        width: 6 * unit,
        height: 6 * unit,
        fill: '#ffffff',
        'pointer-events': 'none',
      }));
      overlay.append(svgNode('rect', {
        x: left - 7 * unit,
        y: top - 7 * unit,
        width: 14 * unit,
        height: 14 * unit,
        fill: 'transparent',
        stroke: 'none',
        'data-resize-handle': corner,
        'pointer-events': 'all',
        style: 'cursor:' + cursor,
      }));
    }
  }
  svg.append(overlay);
  if (!move) return;

  const dash = { 'stroke-dasharray': 4 * unit, 'stroke-width': unit };
  const { guideX, guideY, dx, dy } = move;
  if (guideX != null) {
    overlay.append(svgNode('line', { ...dash, x1: guideX, x2: guideX, y1: 0, y2: '100%' }));
  }
  if (guideY != null) {
    overlay.append(svgNode('line', { ...dash, y1: guideY, y2: guideY, x1: 0, x2: '100%' }));
  }
  const badgeWidth = (move.badge ? 60 : 158) * unit;
  const badgeX = Math.max(0, Math.min(x, svg.viewBox.baseVal.width - badgeWidth));
  const badgeY = y > 25 * unit ? y - 25 * unit : y + 6 * unit;
  overlay.append(svgNode('rect', {
    x: badgeX, y: badgeY, width: badgeWidth, height: 18 * unit, rx: 4 * unit, fill: '#285af5',
  }));
  const label = svgNode('text', {
    x: badgeX + 6 * unit,
    y: badgeY + 13 * unit,
    'font-size': 11 * unit,
    fill: '#ffffff',
    stroke: 'none',
  });
  label.textContent = move.badge ?? `ΔX ${dx.toFixed(1)}  ΔY ${dy.toFixed(1)} mm`;
  overlay.append(label);
}

// The SVG composer scales legends around their nominal box and text at its baseline.
// Convert from the visual centre to the actual local pivot before storing the offset.
function resizePivot(group, box, sheet, unit) {
  const kind = group.dataset.editKind;
  const center = { x: box.cx, y: box.cy };
  if (!group.getScreenCTM) return center;
  const point = (node, x, y) => {
    const screen = new DOMPoint(x, y).matrixTransform(node.getScreenCTM());
    return { x: (screen.x - sheet.left) * unit, y: (screen.y - sheet.top) * unit };
  };
  if (fontKinds.has(kind)) {
    const text = group.querySelector('text');
    return point(text, Number(text.getAttribute('x')), Number(text.getAttribute('y')));
  }
  if (kind === 'view' || kind === 'colorbar') {
    const shape = group.querySelector(kind === 'view' ? 'image' : 'rect');
    const rect = shape.getBBox();
    return point(shape, rect.x + rect.width / 2, rect.y + rect.height / 2);
  }
  const inner = group.querySelector('g');
  const left = point(inner, 0, kind === 'dualLegend' ? -0.8 : 0);
  const page = group.ownerSVGElement;
  const centerX = point(group, page.viewBox.baseVal.width / 2, 0).x;
  return { x: centerX, y: left.y };
}

// Guides and selection boxes use paper mm. Footer children store pre-compression offsets.
function parentFrame(group, svg) {
  const parent = group.parentElement?.getCTM?.();
  const root = svg.getCTM?.();
  const identity = { scale: 1, x: 0, y: 0 };
  if (!parent || !root) return identity;
  const rootScale = Math.hypot(root.a, root.b ?? 0);
  const scale = Math.hypot(parent.a, parent.b ?? 0) / rootScale;
  if (!Number.isFinite(scale) || scale <= 0) return identity;
  return {
    scale,
    x: ((parent.e ?? 0) - (root.e ?? 0)) / rootScale,
    y: ((parent.f ?? 0) - (root.f ?? 0)) / rootScale,
  };
}

function annotationPolylines(group) {
  const lines = [...group.querySelectorAll('polyline')];
  if (lines.length) return lines;
  const line = group.querySelector('polyline');
  return line ? [line] : [];
}

function captureAnnotation(group) {
  const dot = group.querySelector('circle');
  const text = group.querySelector('text');
  const lines = annotationPolylines(group).map(node => ({
    node,
    points: node.getAttribute('points'),
  }));
  return {
    dot, text, lines,
    px: Number(dot.getAttribute('cx')),
    py: Number(dot.getAttribute('cy')),
    tx: Number(text.getAttribute('x')),
    ty: Number(text.getAttribute('y')),
    transform: text.getAttribute('transform'),
  };
}

function previewAnnotation(label, center, dx, dy, ratio) {
  const px = center.x + dx + (label.px - center.x) * ratio;
  const py = center.y + dy + (label.py - center.y) * ratio;
  const tx = label.tx + dx;
  const ty = label.ty + dy;
  const elbow = ty < py ? ty + 1.1 : ty - 2.1;
  label.dot.setAttribute('cx', px);
  label.dot.setAttribute('cy', py);
  label.text.setAttribute('transform', `translate(${dx} ${dy})`);
  const points = `${px},${py} ${tx},${elbow}`;
  for (const line of label.lines) line.node.setAttribute('points', points);
}

function restoreAnnotation(label) {
  label.dot.setAttribute('cx', label.px);
  label.dot.setAttribute('cy', label.py);
  for (const line of label.lines) line.node.setAttribute('points', line.points);
  if (label.transform) label.text.setAttribute('transform', label.transform);
  else label.text.removeAttribute('transform');
}

function previewTransform(drag, move) {
  const { dx, dy, ratio = 1 } = move;
  const { box, target, original, group, frame, pivot } = drag;
  const x = (dx + (1 - ratio) * (box.cx - frame.x)) / frame.scale;
  const y = (dy + (1 - ratio) * (box.cy - frame.y)) / frame.scale;
  target.setAttribute('transform', `translate(${x} ${y}) scale(${ratio}) ${original}`);
  // View labels stay at nominal font size. Only their cortical pins follow the zoom.
  const center = pivot ?? { x: box.cx, y: box.cy };
  move.localDx = (dx + (center.x - box.cx) * (ratio - 1)) / frame.scale;
  move.localDy = (dy + (center.y - box.cy) * (ratio - 1)) / frame.scale;
  for (const label of drag.labels) {
    previewAnnotation(label, center, move.localDx, move.localDy, ratio);
  }
  if (box.kind !== 'annotation') return;
  const dot = group.querySelector('circle');
  const px = dot.getAttribute('cx');
  const py = Number(dot.getAttribute('cy'));
  const tx = Number(target.getAttribute('x')) * ratio + x;
  const ty = Number(target.getAttribute('y')) * ratio + y;
  const elbow = ty < py ? ty + 1.1 : ty - 2.1;
  const points = `${px},${py} ${tx},${elbow}`;
  for (const line of annotationPolylines(group)) {
    line.setAttribute('points', points);
  }
}

export function createVectorEditor({ state, compose, record, undo, redo, sound, notify }) {
  const host = byId('svgHost');
  const edits = () => state.recipe.editState;
  const groups = () => [...host.querySelectorAll('[data-edit-id]')];
  let selected = null;
  let mode = 'annotate';
  let drag = null;
  let inlineInput = null;
  let cancelInline = null;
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
    syncTextTools(group);
    if (!group) closeMenus();
    byId('editStatus').textContent = selected ? describe(selected) : '全局字体';
    byId('editUndo').disabled = !state.history.length;
    byId('editRedo').disabled = !state.redoStack?.length;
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
    closeMenus();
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
    const computed = window.getComputedStyle?.(text);
    if (computed) {
      input.style.fontFamily = computed.fontFamily;
      input.style.fontWeight = computed.fontWeight;
      input.style.fontStyle = computed.fontStyle;
    }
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
      cancelInline = null;
      input.remove();
      if (save) setText(input.value);
    };
    cancelInline = () => finish(false);
    input.addEventListener('keydown', key => {
      if (key.isComposing) return;
      if (key.key === 'Escape') {
        key.stopPropagation();
        key.preventDefault();
        finish(false);
      } else if (key.key === 'Enter') {
        key.stopPropagation();
        key.preventDefault();
        finish(true);
      }
    });
    input.addEventListener('blur', () => finish(true));
    document.body.append(input);
    input.select();
  }

  function startDrag(event) {
    if (mode !== 'edit' || busy() || event.button !== 0 || !event.isPrimary || drag) return;
    const corner = event.target.closest('[data-resize-handle]')?.dataset.resizeHandle;
    const clicked = corner ? selectedGroup() : event.target.closest('[data-edit-id]');
    // Blur may recompose the sheet. Resolve the clicked group again on the new SVG.
    const id = clicked?.dataset.editId;
    inlineInput?.blur();
    selected = id ?? null;
    const group = selectedGroup() ?? clicked;
    updateSelection();
    if (!group) return;
    const svg = group.ownerSVGElement;
    const sheet = svg.getBoundingClientRect();
    if (!sheet.width) return;
    const { width, height } = svg.viewBox.baseVal;
    const unit = width / sheet.width;
    const box = bounds(group, sheet, unit);
    const siblings = groups().filter(other => other !== group &&
      'view:' + other.dataset.parentView !== selected);
    const targets = siblings.map(other => bounds(other, sheet, unit));
    const target = box.kind === 'annotation' ? group.querySelector('text') : group;
    const labels = groups()
      .filter(item => item.dataset.editKind === 'annotation' &&
        'view:' + item.dataset.parentView === selected)
      .map(captureAnnotation);
    const offset = currentOffset();
    const start = fontKinds.has(box.kind)
      ? fontSize(group, edits().elementStyles[selected])
      : offset.scale ?? 1;
    const horizontal = [
      [box.cx, [width / 2, ...targets.map(item => item.cx)]],
      [box.x, [4.5, ...targets.map(item => item.x)]],
      [box.x + box.width, [width - 4.5, ...targets.map(item => item.x + item.width)]],
    ];
    const vertical = [
      [box.cy, [height / 2, ...targets.map(item => item.cy)]],
      [box.y, [4.5, ...targets.map(item => item.y)]],
      [box.y + box.height, [height - 4.5, ...targets.map(item => item.y + item.height)]],
    ];
    if (box.baseline != null) {
      const baselines = targets.map(item => item.baseline).filter(value => value != null);
      vertical.push([box.baseline, baselines]);
    }
    drag = {
      group, svg, unit, box, offset, corner, start, target, labels, horizontal, vertical,
      frame: parentFrame(group, svg),
      startX: event.clientX,
      startY: event.clientY,
      pointer: event.pointerId,
      original: target.getAttribute?.('transform') ?? '',
      points: annotationPolylines(group).map(node => ({
        node,
        value: node.getAttribute('points'),
      })),
      pivot: corner ? resizePivot(group, box, sheet, unit) : null,
    };
    host.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { startX, startY, box, offset, svg, unit, corner, start } = drag;
    const diffX = event.clientX - startX;
    const diffY = event.clientY - startY;
    if (!drag.move && Math.hypot(diffX, diffY) < 3) return;
    if (corner) {
      drag.move = resizeFromCorner(box, corner, start, box.kind, diffX * unit, diffY * unit, event);
    } else {
      const horizontal = nearestGuide(diffX * unit, drag.horizontal, event.altKey);
      const vertical = nearestGuide(diffY * unit, drag.vertical, event.altKey);
      const limit = annotation() ? 120 : 180;
      const { scale } = drag.frame;
      drag.move = {
        dx: (clamp(offset.dx + horizontal.delta / scale, limit) - offset.dx) * scale,
        dy: (clamp(offset.dy + vertical.delta / scale, limit) - offset.dy) * scale,
        guideX: horizontal.guide,
        guideY: vertical.guide,
      };
    }
    previewTransform(drag, drag.move);
    const { dx, dy, ratio = 1 } = drag.move;
    const width = box.width * ratio;
    const height = box.height * ratio;
    drawSelection(svg, {
      kind: box.kind,
      x: box.cx + dx - width / 2,
      y: box.cy + dy - height / 2,
      width,
      height,
    }, unit, drag.move);
  }

  function cancelDrag() {
    if (!drag) return;
    const { pointer, move, group, target, original, labels, points } = drag;
    drag = null;
    if (host.hasPointerCapture(pointer)) host.releasePointerCapture(pointer);
    if (!move || !group.isConnected) return;
    if (original) target.setAttribute('transform', original);
    else target.removeAttribute('transform');
    for (const line of points) {
      if (line.value != null) line.node.setAttribute('points', line.value);
    }
    for (const label of labels) restoreAnnotation(label);
    updateSelection();
  }

  function endDrag(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { move, offset, group } = drag;
    cancelDrag();
    if (!move || !group.isConnected || event.type !== 'pointerup' || busy()) return;
    commit(() => {
      const dx = offset.dx + move.localDx;
      const dy = offset.dy + move.localDy;
      if (move.font) {
        const styles = edits().elementStyles;
        styles[selected] = { ...styles[selected], fontPt: move.value };
      }
      setOffset(dx, dy, move.font ? undefined : move.value);
    });
  }

  function hide() {
    if (!selected || busy()) return;
    closeMenus();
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

  function populateRestore() {
    const menu = byId('restoreMenu');
    menu.replaceChildren();
    for (const id of [null, ...edits().hiddenElements]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = id ? '恢复 ' + describe(id) : '全部恢复';
      button.addEventListener('click', () => {
        closeMenus();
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
    closeMenus();
    commit(() => {
      delete edits().elementStyles[selected];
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
    if (event.isComposing ||
        event.target.matches('input, textarea, select') || event.target.isContentEditable ||
        busy() || drag) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (mode === 'edit' && selected && !selected.startsWith('view:') &&
          (key === 'b' || key === 'i')) {
        event.preventDefault();
        toggleStyle(key === 'b' ? 'bold' : 'italic');
      }
      return;
    }
    if (event.altKey && !Object.hasOwn(directions, event.key)) return;
    if (key === 'a' || key === 'v') {
      event.preventDefault();
      setMode(key === 'a' ? 'annotate' : 'edit');
      return;
    }
    if (mode !== 'edit') return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (document.querySelector('.st-edit-menu:not([hidden])')) closeMenus();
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
    let step = event.shiftKey ? 2 : 0.5;
    if (event.altKey) step = 0.1;
    commit(() => setOffset(dx + x * step, dy + y * step));
  }

  function format(patch) {
    const group = selectedGroup();
    if (!group || group.dataset.editKind === 'view') return;
    commit(() => {
      const styles = edits().elementStyles;
      styles[selected] = { ...styles[selected], ...patch };
    });
  }

  function changeSize(value) {
    if (!Number.isFinite(value)) return updateSelection();
    format({ fontPt: Math.min(24, Math.max(4.5, Math.round(value * 2) / 2)) });
  }

  function toggleStyle(key) {
    const button = byId(key === 'bold' ? 'editBoldBtn' : 'editItalicBtn');
    format({ [key]: button.getAttribute('aria-pressed') !== 'true' });
  }

  function syncTextTools(group) {
    const kind = group?.dataset?.editKind;
    const view = kind === 'view';
    const style = edits().elementStyles[selected] ?? {};
    const family = byId('editFontFamily');
    family.value = style.fontFamily ?? edits().globalFont;
    family.disabled = view;
    family.title = selected && !view ? '所选元素字体' : '全局字体';
    byId('globalFontSelect').value = edits().globalFont;
    byId('fontMeta').textContent = FONT_FAMILIES[edits().globalFont].name;
    byId('selectionTools').hidden = !group;
    byId('scaleField').hidden = !view;
    byId('orientationField').hidden = kind !== 'colorbar';
    byId('textTools').hidden = !group || view;
    for (const button of document.querySelectorAll('[data-align]')) {
      button.hidden = !view && ['row', 'distribute'].includes(button.dataset.align);
    }
    if (!group || view) return;
    const text = group.querySelector('text');
    const bold = style.bold ?? (Number(text?.getAttribute('font-weight')) >= 700);
    const color = style.color ?? text?.getAttribute('fill') ?? '#0f172a';
    byId('editFontSize').value = round(fontSize(group, style));
    byId('editBoldBtn').setAttribute('aria-pressed', String(bold));
    byId('editItalicBtn').setAttribute('aria-pressed', String(style.italic ?? false));
    byId('editTextColor').value = color;
    byId('editColorBtn').style.borderBottomColor = color;
  }

  function align(action) {
    const group = selectedGroup();
    if (!group) return;
    const svg = group.ownerSVGElement;
    const sheet = svg.getBoundingClientRect();
    const { width, height } = svg.viewBox.baseVal;
    const unit = width / sheet.width;
    const box = bounds(group, sheet, unit);
    const { dx, dy } = currentOffset();
    if (action === 'horizontal') return commit(() => setOffset(dx + width / 2 - box.cx, dy));
    if (action === 'vertical') return commit(() => setOffset(dx, dy + height / 2 - box.cy));
    // Recover the original lane from each image, independent of prior nudges.
    const views = groups().filter(item => item.dataset.editKind === 'view').map(item => {
      const id = item.dataset.editId;
      const offset = edits().elementOffsets[id] ?? { dx: 0, dy: 0 };
      const rect = bounds(item, sheet, unit);
      const image = item.querySelector('image');
      const lane = Number(image.getAttribute('y')) + Number(image.getAttribute('height')) / 2;
      return { id, offset, rect, lane };
    });
    const lane = views.find(view => view.id === selected)?.lane;
    const row = views.filter(view => Math.abs(view.lane - lane) < 0.01);
    if (row.length < 2) return;
    row.sort((first, second) => first.rect.cx - second.rect.cx);
    const last = row.at(-1).rect;
    let x = row[0].rect.x;
    const occupied = row.reduce((sum, item) => sum + item.rect.width, 0);
    const gap = (last.x + last.width - x - occupied) / (row.length - 1);
    commit(() => {
      for (const { id, offset, rect } of row) {
        const next = { ...offset };
        if (action === 'row') next.dy = round(clamp(offset.dy + box.cy - rect.cy, 180));
        else next.dx = round(clamp(offset.dx + x - rect.x, 180));
        edits().elementOffsets[id] = next;
        x += rect.width + gap;
      }
    });
  }

  function closeMenus() {
    for (const button of document.querySelectorAll('[data-menu]')) {
      byId(button.dataset.menu).hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
  }

  function toggleMenu(button) {
    const menu = byId(button.dataset.menu);
    const open = menu.hidden;
    closeMenus();
    if (!open) return;
    if (menu.id === 'restoreMenu') populateRestore();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const rect = button.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8));
    const top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - menu.offsetHeight - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  for (const id of ['globalFontSelect', 'editFontFamily']) {
    const select = byId(id);
    for (const font of Object.values(FONT_FAMILIES)) {
      const option = document.createElement('option');
      option.value = font.id;
      option.textContent = id === 'editFontFamily' ? font.name.split(' · ')[0] : font.name;
      select.append(option);
    }
    select.addEventListener('change', () => {
      const fontFamily = select.value;
      if (!Object.hasOwn(FONT_FAMILIES, fontFamily)) return;
      if (id === 'editFontFamily' && selected) return format({ fontFamily });
      commit(() => {
        edits().globalFont = fontFamily;
      });
    });
  }

  for (const button of document.querySelectorAll('[data-menu]')) {
    button.setAttribute('aria-controls', button.dataset.menu);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => toggleMenu(button));
  }
  for (const button of document.querySelectorAll('[data-align]')) {
    button.addEventListener('click', () => {
      closeMenus();
      align(button.dataset.align);
    });
  }
  for (const button of document.querySelectorAll('[data-ink]')) {
    button.addEventListener('click', () => {
      closeMenus();
      format({ color: button.dataset.ink });
    });
  }
  byId('editTextColor').addEventListener('change', event => format({ color: event.target.value }));
  byId('editBoldBtn').addEventListener('click', () => toggleStyle('bold'));
  byId('editItalicBtn').addEventListener('click', () => toggleStyle('italic'));
  const sizeInput = byId('editFontSize');
  sizeInput.addEventListener('change', () => changeSize(sizeInput.valueAsNumber));
  byId('editFontDec').addEventListener('click', () => changeSize(sizeInput.valueAsNumber - 0.5));
  byId('editFontInc').addEventListener('click', () => changeSize(sizeInput.valueAsNumber + 0.5));
  byId('syncAllViewsScale').addEventListener('click', () => {
    const scale = currentOffset().scale ?? 1;
    commit(() => {
      const offsets = edits().elementOffsets;
      for (const { dataset } of groups()) {
        if (dataset.editKind !== 'view') continue;
        const id = dataset.editId;
        offsets[id] = { dx: 0, dy: 0, ...offsets[id], scale };
      }
    });
  });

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
  byId('editRedo').addEventListener('click', () => redo?.());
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
      cancelInline();
    } else {
      shortcut(event);
    }
    if (event.defaultPrevented) event.stopPropagation();
  }, true);
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.st-edit-menu, [data-menu]')) closeMenus();
  });
  function handleResize() {
    cancelDrag();
    closeMenus();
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
