import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegionInspector } from '../src/region-inspector.js';

function fakeEl(id) {
  const attrs = new Map();
  return {
    id,
    hidden: false,
    textContent: '',
    tabIndex: 0,
    scrollTop: 0,
    dataset: {},
    classList: { toggle() {} },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    focus() {},
    setPointerCapture() {},
  };
}

function inspectorFixture(onCloseCard) {
  const ids = [
    'regionInspector', 'floatingCard', 'floatingPreviewBadge', 'reopenCardChip',
    'closeFloatingCard', 'expandInspector', 'profilePanel', 'profileSelection',
    'profileEmpty', 'slicesTab', 'functionResultsTab', 'slicesPanel',
    'functionResultsPanel', 'openInspector', 'closeInspector',
  ];
  const els = new Map(ids.map(id => [id, fakeEl(id)]));
  const doc = { getElementById: id => els.get(id) || null };
  const inspector = createRegionInspector(doc, { onCloseCard });
  return { inspector, els };
}

test('hover preview opens floating card transiently without pinning and hides on mouse leave', () => {
  const { inspector, els } = inspectorFixture(() => {});
  assert.equal(els.get('floatingCard').hidden, true);
  assert.equal(inspector.state.previewing, false);

  inspector.setHoverPreview(12);
  assert.equal(els.get('floatingCard').hidden, false);
  assert.equal(els.get('floatingCard').dataset.preview, 'true');
  assert.equal(els.get('floatingPreviewBadge').hidden, false);
  assert.equal(els.get('closeFloatingCard').hidden, true);
  assert.equal(els.get('reopenCardChip').hidden, true);
  assert.equal(els.get('profileSelection').dataset.regionId, '12');
  assert.equal(inspector.state.previewing, true);
  assert.equal(inspector.state.cardOpen, false);

  inspector.setHoverPreview(null);
  assert.equal(els.get('floatingCard').hidden, true);
  assert.equal(els.get('floatingCard').dataset.preview, 'false');
  assert.equal(els.get('reopenCardChip').hidden, true);
  assert.equal(inspector.state.previewing, false);
});

test('clicking a region pins the card, and clicking close button also clears the selection', () => {
  let cleared = 0;
  let inspectorRef;
  const { inspector, els } = inspectorFixture(() => {
    cleared += 1;
    inspectorRef.select(null);
  });
  inspectorRef = inspector;

  // Hover then click to pin
  inspector.setHoverPreview(7);
  inspector.select(7, { reveal: true });
  assert.equal(els.get('floatingCard').hidden, false);
  assert.equal(els.get('floatingCard').dataset.preview, 'false');
  assert.equal(els.get('floatingPreviewBadge').hidden, true);
  assert.equal(els.get('closeFloatingCard').hidden, false);
  assert.equal(inspector.state.cardOpen, true);
  assert.equal(inspector.state.previewing, false);

  // Hovering another region while pinned must not turn card back into preview mode
  inspector.setHoverPreview(9);
  assert.equal(els.get('floatingCard').dataset.preview, 'false');
  assert.equal(els.get('profileSelection').dataset.regionId, '7');

  // Clicking close button clears selection and leaves no reopen chip
  els.get('closeFloatingCard').onclick();
  assert.equal(cleared, 1);
  assert.equal(inspector.state.selected, null);
  assert.equal(inspector.state.cardOpen, false);
  assert.equal(els.get('floatingCard').hidden, true);
  assert.equal(els.get('reopenCardChip').hidden, true);
});
