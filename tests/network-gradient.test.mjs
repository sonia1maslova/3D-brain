import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';
import { networkBaseColor, networkCoverageColor } from '../src/mesh-style.js';

test('network coverage color scales monotonically from ivory to Yeo network hue', () => {
  const ivory = new THREE.Color('#eceee9');
  const peak = networkBaseColor('#4682b4');
  const c0 = networkCoverageColor(new THREE.Color(), '#4682b4', 0);
  const cTiny = networkCoverageColor(new THREE.Color(), '#4682b4', 0.0004);
  const cMid = networkCoverageColor(new THREE.Color(), '#4682b4', 0.52);
  const cFull = networkCoverageColor(new THREE.Color(), '#4682b4', 1);

  assert.equal(c0.getHexString(), ivory.getHexString());
  assert.equal(cFull.getHexString(), peak.getHexString());

  const dist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
  assert.ok(dist(cTiny, ivory) < 0.02, '0.04% grazing edge should stay visually near ivory');
  assert.ok(dist(cMid, ivory) > dist(cTiny, ivory) * 10, '52% core should clearly tint');
  assert.ok(dist(cFull, ivory) > dist(cMid, ivory), '100% coverage should be deeper than 52%');

  // Pale Yeo Limbic (#dcf8a4) keeps lime hue while staying legible against ivory
  const limbic = networkBaseColor('#dcf8a4');
  const hsl = {};
  limbic.getHSL(hsl);
  assert.ok(hsl.l <= 0.55, 'Pale Yeo network color should darken slightly for ivory legibility');
});

test('BrainScene applies coverage-weighted Yeo colors and clears cleanly', () => {
  const scene = Object.create(BrainScene.prototype);
  const camera = new THREE.PerspectiveCamera(34, 1);
  const target = new THREE.Vector3();
  Object.assign(scene, {
    options: { opacity: 1, colorStyle: 'ivory', clip: 1, isolate: false, flipFaces: false },
    regions: new Map(), colors: new Map(), roiGroup: new THREE.Group(),
    hovered: null, selected: null, networkRegions: new Set(), networkColors: null, camera,
    bounds: new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(2, 2, 2)),
    clipPlane: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 20),
    container: { ownerDocument: { defaultView: { matchMedia: () => ({ matches: false }) } } },
    controls: { target, enableDamping: true, update() { camera.lookAt(target); camera.updateMatrixWorld(); } }
  });
  const positions = Float32Array.of(-1, -1, 0, 1, -1, 0, 0, 1, 0);
  scene.addRegion({ id: 1, positions }, '#72869c');
  scene.addRegion({ id: 2, positions }, '#bc5a53');
  try {
    scene.setNetworkRegions([1, 2], { color: '#4682b4', weights: new Map([[1, 0.52], [2, 0.005]]) });
    const [core, edge] = scene.regions.values();
    assert.notEqual(core.material.color.getHexString(), edge.material.color.getHexString());
    assert.ok(
      (core.material.color.b - core.material.color.r) > (edge.material.color.b - edge.material.color.r) + 0.15,
      'Core SomMot region should carry much stronger Yeo blue chroma than grazing edge'
    );
    scene.setNetworkRegions([]);
    assert.equal(core.material.color.getHexString(), 'eceee9');
  } finally {
    scene.clearRegions();
  }
});
