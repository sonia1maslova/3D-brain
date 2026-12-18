import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Color } from 'three';
import { BrainScene } from '../src/scene.js';
import { parseNifti } from '../src/volume.js';
import {
  SliceViews,
  createSlicePalette,
  createUnderlayOverlayPalette,
  hexToRgb,
  paintSlice,
  paintUnderlaySlice,
  porcelainColor,
  sampleUnderlay,
  sliceViewport,
  toSrgb
} from '../src/slices.js';

test('hex and Three.js sRGB conversion keep zero channels and round-trip color bytes', () => {
  for (const [hex, expected] of [
    ['#000000', [0, 0, 0]],
    ['#00ff00', [0, 255, 0]],
    ['#0077ff', [0, 119, 255]]
  ]) {
    assert.deepEqual(hexToRgb(hex), expected);
    assert.deepEqual(toSrgb(hex), expected);
    assert.deepEqual(toSrgb(new Color(hex)), expected);
  }
  assert.deepEqual(hexToRgb('#zz00zz'), [59, 0, 246]);
});

test('ivory uses all four warm stone tones in both odd and even hemispheres', () => {
  for (const start of [1, 2]) {
    const counts = new Map();
    for (let id = start; id <= 246; id += 2) {
      const [red, green, blue] = porcelainColor(id, 'light', false);
      assert.ok(Math.abs(red - blue) <= 8 && green >= red);
      counts.set(red, (counts.get(red) || 0) + 1);
    }
    assert.equal(counts.size, 4);
    for (const count of counts.values()) assert.ok(count >= 26 && count <= 36);
  }
  assert.deepEqual(porcelainColor(1, 'dark', false), [92, 99, 107]);
  assert.deepEqual(porcelainColor(1, 'light', true), [220, 224, 220]);
  assert.deepEqual(porcelainColor(1, 'dark', true), [65, 73, 82]);
});

for (const [style, tone, normal, calmed] of [
  ['ivory', 'light', [214, 217, 211], [220, 224, 220]],
  ['ivory', 'dark', [92, 99, 107], [65, 73, 82]],
  ['soft', 'light', [104, 171, 245], [164, 203, 245]],
  ['soft', 'dark', [34, 102, 180], [34, 74, 121]],
  ['atlas', 'light', [26, 126, 240], [100, 166, 242]],
  ['atlas', 'dark', [24, 122, 233], [28, 93, 168]]
]) {
  test(`${style} in ${tone} calms only unselected parcels and keeps the accent solid`, () => {
    const options = { tone, appearance: { style }, colorFor: () => '#0077ff' };
    assert.deepEqual(createSlicePalette(options).colors(1).fill, normal);
    const selectedIds = new Set([2, 3]);
    const palette = createSlicePalette({ ...options, selectedIds, accent: '#00ff00' });
    assert.deepEqual(palette.colors(1).fill, calmed);
    const accent = tone === 'dark' ? [20, 255, 20] : [0, 255, 0];
    for (const id of selectedIds) {
      assert.deepEqual(palette.colors(id), { fill: accent, outer: accent, seam: accent });
    }
  });
}

test('scene snapshots weights and discards them on dim, flat, empty or cleared sets', () => {
  const scene = Object.create(BrainScene.prototype);
  Object.assign(scene, {
    regions: new Map(),
    colors: new Map(),
    networkRegions: new Set(),
    _updateAppearance() {},
    setCoordinateMarker() {},
    _removeSurface() {}
  });
  const weights = new Map([[1, 0.5]]);
  const meta = { color: '#0077ff', weights };
  scene.setNetworkRegions([1], meta);
  weights.set(1, 0);
  assert.equal(scene.networkMeta.weights.get(1), 0.5);
  assert.equal(scene.networkMeta.color, meta.color);
  for (const reset of [
    () => scene.setNetworkRegions([1], { dimOthers: true }),
    () => scene.setNetworkRegions([1]),
    () => scene.setNetworkRegions([], meta),
    () => scene.clearRegions()
  ]) {
    scene.setNetworkRegions([1], meta);
    reset();
    assert.equal(scene.networkMeta, null);
  }
});

test('network coverage uses clamped power weights and tone-specific sRGB endpoints', () => {
  const appearance = {
    style: 'atlas',
    networkRegions: new Set([1, 2, 3, 4]),
    networkColors: new Map([[2, '#ffffff']]),
    networkMeta: { color: '#0077ff', weights: new Map([[1, -1], [2, 0.5], [3, 2]]) }
  };
  for (const [tone, base, half] of [
    ['light', [223, 225, 220], [81, 157, 242]],
    ['dark', [92, 99, 107], [33, 112, 201]]
  ]) {
    const palette = createSlicePalette({ appearance, tone });
    assert.deepEqual(palette.colors(1).fill, base);
    assert.deepEqual(palette.colors(2).fill, half);
    assert.deepEqual(palette.colors(3).fill, [0, 119, 255]);
    assert.deepEqual(palette.colors(4).fill, [0, 119, 255]);
    assert.deepEqual(palette.colors(5).fill, porcelainColor(5, tone, true));
  }
});

test('flat networks, dimmed families and gradient fallbacks preserve selection precedence', () => {
  const appearance = { networkRegions: new Set([1]), style: 'soft' };
  const options = { appearance, colorFor: () => '#0077ff', selectedIds: new Set([2]) };
  const flat = createSlicePalette(options);
  assert.deepEqual(flat.colors(1).fill, [59, 108, 246]);
  assert.deepEqual(flat.colors(2).fill, [59, 108, 246]);
  const family = createSlicePalette({
    ...options, appearance: { ...appearance, networkDimOthers: true }
  });
  assert.deepEqual(family.colors(1).fill, [104, 171, 245]);
  assert.deepEqual(family.colors(3).fill, porcelainColor(3, 'light', true));
  const fallback = createSlicePalette({
    appearance: { networkColors: new Map([[1, new Color('#3b6cf6')]]) },
    selectedIds: new Set([1])
  });
  assert.deepEqual(fallback.colors(1).fill, [59, 108, 246]);
  assert.deepEqual(fallback.colors(1).stroke, [255, 255, 255]);
});

function raster(rows, palette) {
  const width = rows[0].length;
  const labels = Int32Array.from(rows.flat());
  const pixels = paintSlice({ width, labels }, palette, new Uint8ClampedArray(labels.length * 4));
  return (x, y) => {
    const offset = (x + y * width) * 4;
    assert.equal(pixels[offset + 3], 255);
    return [...pixels.subarray(offset, offset + 3)];
  };
}

test('function overrides network and selection, outlining only four-neighbor borders', () => {
  const appearance = {
    style: 'atlas',
    networkRegions: new Set([1, 2]),
    functionColors: new Map([[1, new Color('#800000')]])
  };
  for (const tone of ['light', 'dark']) {
    const palette = createSlicePalette({ appearance, tone, selectedIds: new Set([1]) });
    const pixel = raster([
      [0, 1, 1, 1, 0],
      [1, 1, 1, 1, 2],
      [1, 1, 1, 1, 2],
      [0, 1, 1, 1, 0]
    ], palette);
    const heat = tone === 'dark' ? [138, 20, 20] : [128, 0, 0];
    assert.deepEqual(pixel(1, 1), heat);
    assert.deepEqual(pixel(2, 2), heat);
    for (const [x, y] of [[1, 0], [0, 1], [3, 1], [2, 3]]) {
      assert.deepEqual(pixel(x, y), palette.colors(1).stroke);
      assert.notDeepEqual(pixel(x, y), heat);
    }
    assert.deepEqual(palette.colors(2).fill, porcelainColor(2, tone, true));
    assert.deepEqual(pixel(0, 0), tone === 'dark' ? [34, 40, 48] : [238, 241, 245]);
  }
  const empty = createSlicePalette({ appearance: { style: 'function' } });
  assert.deepEqual(empty.colors(1).fill, porcelainColor(1, 'light', true));
});

test('silhouette wins over seams and only the right and bottom edges get an interior seam', () => {
  const palette = createSlicePalette({
    appearance: { style: 'atlas' }, colorFor: () => '#0077ff'
  });
  const pixel = raster([
    [1, 1, 1, 2, 2, 2],
    [1, 1, 1, 2, 2, 2],
    [1, 1, 1, 2, 2, 2],
    [3, 3, 3, 3, 3, 3],
    [3, 3, 3, 3, 3, 3]
  ], palette);
  assert.deepEqual(pixel(2, 0), [56, 132, 220]);
  assert.deepEqual(pixel(2, 1), [41, 129, 230]);
  assert.deepEqual(pixel(1, 2), [41, 129, 230]);
  assert.deepEqual(pixel(3, 1), [26, 126, 240]);
  assert.deepEqual(pixel(1, 3), [26, 126, 240]);
});

test('padded RAS viewport round-trips fractional points and clamps only rim clicks', () => {
  const min = [-91, -127, -73];
  const max = [91, 91, 109];
  for (const [u, v] of [[0, 1], [0, 2], [1, 2]]) {
    const viewport = sliceViewport({ u, v }, min, max);
    assert.equal(Math.max(viewport.width, viewport.height), 220);
    const point = [-38.3, 18.6, 42.3];
    const [x, y] = viewport.worldToPixel(point);
    const restored = viewport.pixelToWorld(x, y, [...point]);
    point.forEach((value, axis) => assert.ok(Math.abs(value - restored[axis]) < 1e-10));
    assert.equal(viewport.worldToPixel(min)[0], viewport.width * 0.055);
    assert.equal(viewport.worldToPixel(max)[1], viewport.height * 0.055);
    const rim = viewport.pixelToWorld(0, 0, [...point], true);
    assert.equal(rim[u], min[u]);
    assert.equal(rim[v], max[v]);
    const outside = viewport.pixelToWorld(0, 0, [...point]);
    assert.ok(outside[u] < min[u] && outside[v] > max[v]);
  }
});

// Only the slice event and 2D drawing interfaces are needed. No browser or GPU is involved.
function fakeRoot() {
  function element() {
    return {
      style: {},
      setAttribute() {},
      addEventListener(type, listener) {
        this[type] = listener;
      }
    };
  }

  function createElement() {
    const ctx = {
      createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData() {},
      beginPath() {
        this.lines = [];
      },
      moveTo(x, y) {
        this.lines.push([x, y]);
      },
      lineTo(x, y) {
        this.lines.push([x, y]);
      },
      stroke() {}
    };
    const canvas = element();
    canvas.getContext = () => ctx;
    canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 110, height: 110 });
    const parts = { canvas, input: element(), output: element(), h3: element() };
    return { querySelector: selector => parts[selector] };
  }

  return { ownerDocument: { createElement }, append() {} };
}

function testVolume() {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return {
    dims: [3, 3, 3],
    spacing: [1, 1, 1],
    affine: identity,
    inverseAffine: identity,
    data: new Int32Array(27).fill(1),
    dataByRegion: new Map([[2, new Int32Array(27).fill(2)]])
  };
}

test('nearest-neighbor picking preserves layer preference and never interpolates labels', () => {
  const views = new SliceViews(fakeRoot(), {});
  const volume = testVolume();
  volume.data[1] = 100;
  views.setVolume(volume);
  assert.equal(views.sample([0.4999, 0, 0]), 1);
  assert.equal(views.sample([0.5, 0, 0]), 100);
  assert.equal(views.sample([0.5, 0, 0], 2), 2);
  assert.equal(views.sample([-0.51, 0, 0], 2), 0);
});

test('clicks scale to the canvas, clamp in padding and align with gapped crosshairs', () => {
  let selected;
  const views = new SliceViews(fakeRoot(), {
    onSelect: (id, point, options) => {
      selected = { id, point, options };
    }
  });
  views.setVolume(testVolume());
  const { canvas, ctx } = views.planes[0];
  assert.equal(ctx.lineWidth, 1);
  assert.deepEqual(ctx.lines, [
    [0, 110.5], [105.5, 110.5], [115.5, 110.5], [220, 110.5],
    [110.5, 0], [110.5, 105.5], [110.5, 115.5], [110.5, 220]
  ]);
  canvas.click({ clientX: 65, clientY: 75, shiftKey: true });
  assert.deepEqual(selected, { id: 1, point: [1, 1, 1], options: { additive: true } });
  canvas.click({ clientX: 10, clientY: 130 });
  assert.deepEqual(selected.point, [-0.5, -0.5, 1]);
  assert.deepEqual(ctx.lines[1], [7.5, 207.5]);
});

test('only a changed plane, preferred label or volume causes new label sampling', () => {
  let appearance = { style: 'ivory' };
  let tone = 'light';
  let accent = '#0077ff';
  const views = new SliceViews(fakeRoot(), {
    colorFor: () => '#00ff00',
    getAppearance: () => appearance,
    getTone: () => tone,
    getAccent: () => accent
  });
  const sample = views.sample.bind(views);
  let calls = 0;
  views.sample = (point, preferred) => {
    calls++;
    return sample(point, preferred);
  };
  views.setVolume(testVolume());
  const perPlane = 220 * 220;
  assert.equal(calls, 3 * perPlane);
  const grids = views.planes.map(plane => plane.grid.labels);
  const center = (110 * 220 + 110) * 4;
  const rgb = () => [...views.planes[0].image.data.slice(center, center + 3)];
  assert.deepEqual(rgb(), [214, 217, 211]);
  appearance = { style: 'atlas' };
  views.render();
  assert.deepEqual(rgb(), [26, 240, 26]);
  tone = 'dark';
  accent = '#000000';
  appearance = { networkRegions: new Set([1]) };
  views.render();
  assert.deepEqual(rgb(), [20, 20, 20]);
  appearance = { functionColors: new Map([[1, '#ff0000']]) };
  views.render();
  assert.deepEqual(rgb(), [255, 20, 20]);
  assert.equal(calls, 3 * perPlane);
  views.planes.forEach((plane, index) => assert.equal(plane.grid.labels, grids[index]));
  const slider = views.planes[1].slider;
  slider.value = '2';
  slider.input();
  assert.equal(calls, 4 * perPlane);
  assert.equal(views.planes[0].grid.labels, grids[0]);
  assert.notEqual(views.planes[1].grid.labels, grids[1]);
  assert.equal(views.planes[2].grid.labels, grids[2]);
  views.select(2);
  assert.equal(calls, 7 * perPlane);
  assert.equal(views.planes[0].grid.labels[center / 4], 2);
  views.select(2, null, [1, 2]);
  assert.equal(calls, 7 * perPlane);
  views.setVolume(testVolume());
  assert.equal(calls, 10 * perPlane);
  assert.equal(views.planes[0].grid.labels[center / 4], 1);
});

test('T1w MRI underlay samples trilinearly, composites translucent selected ROIs, and decodes shipped asset', async () => {
  const bytes = await readFile('public/underlay/mni152-t1w-1.5mm.nii.gz');
  assert.ok(bytes.byteLength > 200_000 && bytes.byteLength < 2_200_000);
  const underlay = await parseNifti(bytes, 'mni152-t1w-1.5mm.nii.gz');
  assert.deepEqual(underlay.dims, [121, 145, 121]);
  // Center of brain (MNI 0, -20, 10) has bright brain parenchyma; outer air corner is 0.
  const brainGray = sampleUnderlay(underlay, [0, -20, 10]);
  const airGray = sampleUnderlay(underlay, [-89, -124, -70]);
  assert.ok(brainGray > 40, `Expected brain parenchyma brightness > 40, got ${brainGray}`);
  assert.equal(airGray, 0);

  // Underlay compositing leaves unselected ivory voxels pure grayscale while blending selected ROIs.
  const labels = new Int32Array([0, 1, 2, 2]);
  const gray = new Uint8Array([0, 120, 120, 120]);
  const overlayFor = createUnderlayOverlayPalette({
    accent: '#ef4444',
    selectedIds: new Set([2]),
    appearance: { style: 'ivory' },
  });
  const pixels = paintUnderlaySlice({ width: 2, labels }, gray, overlayFor, new Uint8ClampedArray(16));
  // Unselected voxel (id=1) stays untouched grayscale [120, 120, 120].
  assert.deepEqual([...pixels.slice(4, 7)], [120, 120, 120]);
  // Selected voxel (id=2) blends vivid red strongly over grayscale underlay.
  assert.ok(pixels[8] > 200 && pixels[9] < 100 && pixels[10] < 100);

  // SliceViews toggles cleanly between T1w radiographic mode and Atlas mode.
  const root = fakeRoot();
  root.dataset = {};
  const views = new SliceViews(root, { getAccent: () => '#3b6cf6' });
  views.setVolume(testVolume());
  assert.equal(root.dataset.underlay, undefined);
  views.setUnderlay(underlay);
  assert.equal(root.dataset.underlay, 't1w');
  views.setUnderlayMode('atlas');
  assert.equal(root.dataset.underlay, undefined);
  views.setUnderlayMode('t1w');
  assert.equal(root.dataset.underlay, 't1w');
});
