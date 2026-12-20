import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CoordSphereLayer } from '../src/coord-sphere-layer.js';
import { BrainScene } from '../src/scene.js';
import {
  CORTICAL_FOUR_VIEW_PRESETS,
  FOUR_VIEW_PRESETS,
  computeFourViewLayout,
  exportFourView,
  getFourViewPresets,
} from '../src/four-view-export.js';

const axes = {
  A: [0, 1, 0],
  P: [0, -1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
};

for (const [layout, presets] of [
  ['wholeBrain', FOUR_VIEW_PRESETS],
  ['cortical', CORTICAL_FOUR_VIEW_PRESETS],
]) {
  test(layout + ' labels agree with RAS camera axes', () => {
    assert.equal(getFourViewPresets(layout), presets);
    assert.equal(presets.length, 4);
    const sides = layout === 'cortical' ? ['left', 'right', 'left', 'right'] : Array(4).fill(null);
    assert.deepEqual(presets.map(view => view.hemisphereMode), sides);
    for (const view of presets) {
      const forward = new THREE.Vector3(...view.direction).normalize().negate();
      const up = new THREE.Vector3(...view.up);
      const right = forward.clone().cross(up);
      assert.ok(right.length() > 0.1);
      right.normalize();
      if (view.id === 'oblique') {
        assert.equal(view.axisRight + view.axisLeft, '');
        continue;
      }
      assert.ok(right.equals(new THREE.Vector3(...axes[view.axisRight])));
      assert.ok(right.negate().equals(new THREE.Vector3(...axes[view.axisLeft])));
      if (view.id === 'dorsal') {
        assert.deepEqual(view.direction, [0, 0, 1]);
        assert.deepEqual(view.up, [0, 1, 0]);
        assert.deepEqual([view.axisTop, view.axisBottom], ['A', 'P']);
      }
    }
  });

  test(layout + ' captures four panels and encodes a PNG', async () => {
    for (const transparent of [false, true]) {
      const captures = [];
      const draws = [];
      const fills = [];
      const strokes = [];
      const labels = [];
      const ctx = {
        drawImage: (...args) => draws.push(args),
        fillRect: (...args) => fills.push(args),
        fillText: label => labels.push(label),
        strokeText: label => strokes.push(label),
      };
      const canvas = {
        getContext: () => ctx,
        toBlob: (callback, type) => callback(new Blob(['mock'], { type })),
      };
      const scene = { captureView: options => captures.push(options) };
      const blob = await exportFourView(scene, {
        layout,
        transparent,
        canvasFactory: () => canvas,
        tileWidth: 500,
        tileHeight: 380,
        title: 'Atlas',
        subtitle: 'MNI152',
        legendItems: Array.from({ length: 7 }, (_, index) => ({
          color: '#ffffff',
          label: 'Region ' + index,
        })),
      });
      assert.ok(blob instanceof Blob);
      assert.equal(blob.type, 'image/png');
      assert.deepEqual(captures, presets.map(({ direction, up, hemisphereMode }) => ({
        direction,
        up,
        hemisphereMode,
        width: 500,
        height: 380,
        transparent,
        backgroundColor: '#f4f6f8',
      })));
      assert.equal(draws.length, 4);
      assert.equal(fills.length, transparent ? 6 : 9);
      assert.equal(strokes.length, transparent ? labels.length : 0);
      assert.ok(labels.includes('Atlas') && labels.includes('MNI152'));
      assert.ok(labels.includes('Region 5') && !labels.includes('Region 6'));
      for (const view of presets) assert.ok(labels.includes(view.labelZh));
    }
  });
}

test('tiles respect margins, gutters and optional header and footer', () => {
  for (const [headerHeight, footerHeight] of [[0, 0], [100, 70]]) {
    const figure = computeFourViewLayout({ headerHeight, footerHeight });
    assert.equal(figure.width, 2104);
    assert.equal(figure.height, 1624 + headerHeight + footerHeight);
    const [first, second, third, fourth] = figure.tiles;
    assert.equal(first.x, 40);
    assert.equal(first.y, figure.headerRect.y + headerHeight);
    assert.equal(second.x, first.x + first.width + 24);
    assert.equal(third.y, first.y + first.height + 24);
    assert.equal(fourth.x, second.x);
    assert.equal(fourth.y, third.y);
    assert.equal(fourth.y + fourth.height, figure.footerRect.y);
    assert.equal(figure.footerRect.y + footerHeight + 40, figure.height);
  }
});

test('peak geometry, palette, selection and anatomical clipping', () => {
  const layer = new CoordSphereLayer();
  const points = [4, -9, null, 0, 1000, NaN].map((stat, id) => ({
    id,
    xyz: [-10 + id * 20, 0, 0],
    stat,
    statType: 'Z',
    label: String(id),
  }));
  layer.setPoints(points);
  assert.notEqual(layer.getPoints(), points);
  assert.deepEqual(layer.getPoints(), points);
  const meshes = layer.group.children;
  assert.deepEqual(meshes.map(mesh => mesh.material.color.getHexString()), [
    'c84b31', '2b6cb0', '0f8b8d', '0f8b8d', 'c84b31', '0f8b8d',
  ]);
  const radii = [2.2 + 2 * 0.78, 2.2 + 3 * 0.78, 3.2, 2.2, 6, 3.2];
  assert.deepEqual(meshes.map(mesh => mesh.scale.x), radii);
  assert.ok(meshes.every(mesh => mesh.geometry === meshes[0].geometry));
  assert.ok(meshes.every(mesh => mesh.material.depthTest && mesh.material.depthWrite));
  layer.setSelectedId(0);
  assert.equal(meshes[0].scale.x, radii[0] * 1.18);
  assert.ok(meshes[0].material.emissiveIntensity > 0);
  assert.equal(meshes[0].children.length, 1);
  layer.setSelectedId();
  assert.equal(meshes[0].scale.x, radii[0]);
  layer.setHemisphereDisplay({ mode: 'right' });
  assert.equal(meshes[0].visible, false);
  layer.setHemisphereDisplay({ gap: 20 });
  assert.equal(meshes[0].position.x, -20);
  assert.equal(meshes[1].position.x, 20);
  const ray = new THREE.Raycaster(new THREE.Vector3(120, 0, 0), new THREE.Vector3(-1, 0, 0));
  assert.equal(layer.pick(ray).pointId, 5);
  layer.setClipPlane(new THREE.Plane(new THREE.Vector3(-1, 0, 0), -5), true);
  assert.deepEqual(layer.pick(ray), { pointId: 0, xyz: [-10, 0, 0], point: points[0] });
  layer.setVisible(false);
  assert.equal(layer.pick(ray), null);
  let disposals = 0;
  meshes[0].geometry.addEventListener('dispose', () => disposals++);
  layer.dispose();
  assert.equal(disposals, 1);
  assert.equal(layer.group.children.length, 0);
});

function sceneFixture() {
  const camera = new THREE.PerspectiveCamera(34);
  camera.position.set(50, 70, 40);
  return Object.assign(Object.create(BrainScene.prototype), {
    camera,
    controls: { target: new THREE.Vector3(), update() {} },
    scene: new THREE.Scene(),
    regions: new Map(),
    networkRegions: new Set(),
    coordSphereLayer: new CoordSphereLayer(),
    hemisphereDisplay: { mode: 'both', gap: 0 },
    renderer: { domElement: { height: 900 } },
    options: { clip: 1, tractRadius: 0.1 },
    bounds: new THREE.Box3(new THREE.Vector3(-80, -90, -70), new THREE.Vector3(80, 90, 70)),
    _explodeAnchors: { centers: new Map() },
    explode: 0,
    tractVisible: false,
  });
}

test('glass context hides background cortex and restores it after clearing peaks', () => {
  const scene = sceneFixture();
  scene.referenceShell = new THREE.Mesh();
  scene.referenceShellOptions = { allowContextShell: true };
  scene.colors = new Map([[1, new THREE.Color('#789abc')]]);
  scene.options.opacity = 1;
  const cortex = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  cortex.userData.regionId = 1;
  scene.regions.set(1, cortex);
  scene.setCoordinatePoints([{ id: 'peak', xyz: [0, 0, 0], stat: null }]);
  assert.equal(scene.referenceShell.visible, true);
  assert.equal(cortex.visible, false);
  scene.setCoordinatePoints();
  assert.equal(scene.referenceShell.visible, false);
  assert.equal(cortex.visible, true);
  scene.coordSphereLayer.dispose();
  scene._removeReferenceShell();
  cortex.geometry.dispose();
  cortex.material.dispose();
});

test('overlay geometry is reused without taking ownership of camera or atlas', () => {
  const scene = sceneFixture();
  const anchors = scene._explodeAnchors;
  const bounds = scene.bounds.clone();
  const state = scene.getViewState();
  const volume = {
    regions: [{ id: 1, center: [1, 0, 0] }],
    streamlines: { bundles: new Map([[1, [new Float32Array([0, 0, 0, 2, 0, 0])]]]) },
  };
  scene.setOverlayTracts(volume, new Map(), [1]);
  const layer = scene.overlayTractLayer;
  scene.clearOverlayTracts();
  assert.equal(layer.group.visible, false);
  scene.setOverlayTracts(volume, new Map(), [1]);
  assert.equal(scene.overlayTractLayer, layer);
  assert.equal(layer.options.isolate, true);
  assert.equal(scene.tractVisible, false);
  assert.equal(scene._explodeAnchors, anchors);
  assert.ok(scene.bounds.equals(bounds));
  assert.deepEqual(scene.getViewState(), state);
  scene.setCoordinatePoints([{ id: 1, xyz: [1, 0, 0], stat: 3 }]);
  scene._explodeMotion = { from: 0, to: 1, start: 0, duration: 100 };
  scene._advanceExplode(50);
  assert.equal(scene.coordSphereLayer.group.visible, false);
  assert.equal(layer.group.visible, false);
  assert.deepEqual(scene.getOverlayExplodeHidden(), {
    hidden: true, hasCoordPoints: true, hasOverlayTracts: true,
  });
  scene.clearOverlayTracts({ dispose: true });
  assert.equal(layer.group.parent, null);
  scene.coordSphereLayer.dispose();
});

test('capture failure restores renderer, hemisphere, marker and live camera', () => {
  const scene = sceneFixture();
  const original = scene.getViewState();
  assert.equal(scene.applyViewState({ ...original, target: [0, NaN, 0] }), false);
  assert.equal(scene.applyViewState({ ...original, zoom: 2 }), true);
  const background = new THREE.Color('#abcdef');
  scene.scene.background = background;
  const display = scene.hemisphereDisplay;
  const size = new THREE.Vector2(640, 480);
  const color = new THREE.Color(0xabcdef);
  let ratio = 2;
  let alpha = 1;
  let lastCamera;
  scene.coordinateMarker = new THREE.Group();
  scene.coordinate = { id: 1, point: [1, 2, 3] };
  scene.renderer = {
    getSize: target => target.copy(size),
    setSize: (width, height) => size.set(width, height),
    getClearColor: target => target.copy(color),
    getClearAlpha: () => alpha,
    getPixelRatio: () => ratio,
    setPixelRatio(value) {
      ratio = value;
    },
    setClearColor(value, opacity) {
      color.set(value);
      alpha = opacity;
    },
    clear() {},
    render(world, camera) {
      lastCamera = camera;
      if (camera === scene.camera) return;
      assert.equal(alpha, 0);
      assert.equal(world.background, null);
      assert.equal(scene.hemisphereDisplay.mode, 'left');
      assert.deepEqual(camera.up.toArray(), [0, 1, 0]);
      throw Error('simulated failure');
    },
  };
  assert.throws(() => scene.captureView({
    direction: [0, 0, 1],
    hemisphereMode: 'left',
  }), /simulated failure/);
  assert.equal(lastCamera, scene.camera);
  assert.equal(scene.hemisphereDisplay, display);
  assert.deepEqual(scene.getViewState(), { ...original, zoom: 2 });
  assert.equal(scene.scene.background, background);
  assert.deepEqual(size.toArray(), [640, 480]);
  assert.equal(ratio, 2);
  assert.equal(alpha, 1);
  assert.ok(color.equals(background));
  assert.deepEqual(scene.coordinateMarker.position.toArray(), [0, 0, 0]);
  scene.coordSphereLayer.dispose();
});
