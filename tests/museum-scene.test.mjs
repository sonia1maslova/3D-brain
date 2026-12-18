import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';
import { NativeSurfaceLayer } from '../src/native-surface.js';
import { DEPTH_OPACITY, SELECTION_COLOR } from '../src/mesh-style.js';
import { VIEW_AXES } from '../src/orientation-gizmo.js';

function sceneFixture() {
  const scene = Object.create(BrainScene.prototype);
  const camera = new THREE.PerspectiveCamera(34, 1);
  const target = new THREE.Vector3();
  Object.assign(scene, {
    options: { opacity: 1, colorStyle: 'ivory', clip: 1, isolate: false, flipFaces: false },
    regions: new Map(), colors: new Map(), roiGroup: new THREE.Group(),
    hovered: null, selected: null, networkRegions: new Set(), camera,
    bounds: new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(2, 2, 2)),
    clipPlane: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 20),
    container: { ownerDocument: { defaultView: { matchMedia: () => ({ matches: false }) } } },
    controls: { target, enableDamping: true, update() { camera.lookAt(target); camera.updateMatrixWorld(); } }
  });
  const positions = Float32Array.of(-1, -1, 0, 1, -1, 0, 0, 1, 0);
  scene.addRegion({ id: 1, positions }, '#72869c');
  scene.addRegion({ id: 2, positions }, '#bc5a53');
  return scene;
}

test('ivory, atlas, hover and network colors never replace source colors or coordinates', () => {
  const scene = sceneFixture();
  try {
    const [first, second] = scene.regions.values();
    const positions = first.geometry.attributes.position.array.slice();
    assert.equal(first.material.color.getHexString(), 'eceee9');
    scene.setHovered(1);
    assert.notEqual(first.material.color.getHexString(), 'eceee9');
    assert.equal(second.material.color.getHexString(), 'eceee9');
    scene.setHovered(null);
    scene.setNetworkRegions([2]);
    assert.equal(second.material.color.getHexString(), SELECTION_COLOR.slice(1));
    scene.setNetworkRegions([]);
    scene.setOptions({ colorStyle: 'atlas' });
    assert.equal(first.material.color.getHexString(), '72869c');
    scene.setOptions({ colorStyle: 'soft' });
    assert.notEqual(first.material.color.getHexString(), '72869c');
    assert.equal(scene.colors.get(1).getHexString(), '72869c');
    assert.deepEqual(first.geometry.attributes.position.array, positions);
  } finally { scene.clearRegions(); }
});

test('depth reveal caps context opacity and composes with isolation and OBJ export', () => {
  const scene = sceneFixture();
  try {
    scene.select(1);
    const original = scene.exportSelected();
    const [target, context] = scene.regions.values();
    assert.equal(context.material.opacity, 1);
    scene.setOptions({ depthReveal: true });
    assert.equal(target.material.opacity, 1);
    assert.equal(context.material.opacity, DEPTH_OPACITY);
    assert.equal(context.material.depthWrite, false);
    scene.setOptions({ opacity: 0.15, isolate: true });
    assert.equal(context.visible, false);
    assert.equal(target.material.opacity, 0.15);
    assert.equal(context.material.opacity, 0.15);
    assert.equal(scene.exportSelected(), original);
  } finally { scene.clearRegions(); }
});

test('orientation animation reaches all six RAS directions without touching geometry', () => {
  const scene = sceneFixture();
  try {
    scene.resetView();
    for (const [view, direction] of Object.entries(VIEW_AXES)) {
      scene.alignView(view);
      assert.ok(scene._viewMotion);
      scene._advanceView(scene._viewMotion.start + 170);
      assert.ok(scene._viewMotion, 'halfway through the transition');
      scene._advanceView(scene._viewMotion.start + 350);
      assert.equal(scene._viewMotion, null);
      const actual = scene.camera.position.clone().sub(scene.controls.target).normalize();
      assert.ok(actual.distanceTo(new THREE.Vector3(...direction)) < 0.00011, view);
    }
  } finally { scene.clearRegions(); }
});

test('native display style and hover preserve label identity, areas and shared split attributes', () => {
  const parts = [{ hemisphere: 'left', positions: Float32Array.of(-3, 0, 0, -1, 0, 0, -2, 2, 0),
    indices: Uint32Array.of(0, 1, 2), vertexLabels: Int32Array.of(1, 2, 1) }];
  const layer = new NativeSurfaceLayer({ parts, labels: new Map([[1, { color: '#72869c' }], [2, { color: '#bc5a53' }]]) });
  try {
    const areas = layer.regions.map(region => region.areaMM2);
    const positions = layer.data.positions.slice();
    const attribute = layer.mesh.geometry.getAttribute('concavity');
    layer.setOptions({ colorStyle: 'ivory' });
    layer.setHovered(2);
    layer.setOptions({ networkRegions: new Set([1]) });
    layer.setHemisphereDisplay({ mode: 'left' });
    assert.equal(layer._hemispherePieces[0].mesh.geometry.getAttribute('concavity'), attribute);
    assert.deepEqual(layer.regions.map(region => region.areaMM2), areas);
    assert.deepEqual(layer.data.positions, positions);
    assert.deepEqual([...parts[0].vertexLabels], [1, 2, 1]);
  } finally { layer.dispose(); }
});

test('the function map retains its palette over selection, hover, network colors and isolation', () => {
  const scene = sceneFixture();
  try {
    scene.select(2);
    scene.setNetworkRegions([2]);
    scene.setHovered(2);
    scene.setOptions({ isolate: true, depthReveal: true });
    const [first, second] = scene.regions.values();
    const source = [first, second].map(mesh => mesh.geometry.attributes.position.array.slice());
    scene.setFunctionHeatmap(new Map([[1, '#e68f2b']]));
    assert.equal(first.material.color.getHexString(), 'e68f2b');
    assert.equal(second.material.color.getHexString(), 'eceee9');
    assert.equal(first.visible, true);
    assert.equal(first.material.opacity, 1);
    scene.setFunctionHeatmap(null, 'atlas');
    assert.equal(scene.options.colorStyle, 'atlas');
    assert.equal(first.visible, false);
    assert.equal(scene.colors.get(1).getHexString(), '72869c');
    assert.deepEqual([first, second].map(mesh => mesh.geometry.attributes.position.array), source);
  } finally { scene.clearRegions(); }
});

test('a coordinate marker keeps its source XYZ under hemisphere presentation offsets', () => {
  const scene = sceneFixture();
  scene.scene = new THREE.Scene();
  scene.container.clientHeight = 500;
  scene.resetView();
  const point = [-2.45, 1.25, -0.5];
  scene.setCoordinateMarker(point, 1);
  try {
    assert.deepEqual(scene.coordinateMarker.position.toArray(), point);
    assert.ok(scene.coordinateMarker.children.every(mesh => !mesh.material.depthTest && !mesh.material.depthWrite));
    scene.setRegionHemispheres(new Map([[1, 'left'], [2, 'right']]));
    scene.setHemisphereDisplay({ gap: 24 });
    scene._updateCoordinateMarker();
    assert.deepEqual(scene.coordinateMarker.position.toArray(), [-14.45, 1.25, -0.5]);
    assert.deepEqual(scene.coordinate.point, point);
    scene.setCoordinateMarker(null);
    assert.equal(scene.coordinateMarker.visible, false);
  } finally {
    for (const mesh of scene.coordinateMarker.children) { mesh.geometry.dispose(); mesh.material.dispose(); }
    scene.clearRegions();
  }
});

test('search focus fades only context and restores its depth buffer writes', () => {
  const scene=sceneFixture();
  try {
    scene.setOptions({searchFocusReveal:true});
    scene.select(1);
    const [target,context]=scene.regions.values();
    assert.equal(target.material.opacity,1);
    assert.equal(target.renderOrder,2);
    assert.equal(context.material.opacity,DEPTH_OPACITY);
    assert.equal(context.material.transparent,true);
    assert.equal(context.material.depthWrite,false);
    scene.select(null);
    assert.equal(context.material.opacity,1);
    scene.setOptions({searchFocusReveal:false});
    scene.select(1);
    assert.equal(context.material.transparent,false);
    assert.equal(context.material.depthWrite,true);
  } finally { scene.clearRegions(); }
});

test('glass context shell uses single-skin depth prepass, focal weighting, hover ghost and picking', () => {
  const scene = sceneFixture();
  scene.scene = new THREE.Scene();
  scene.referenceShell = null;
  scene._referenceShellDepth = null;
  scene.referenceShellOptions = { visible: false, opacity: 0.18, allowContextShell: false };
  scene._referenceShellBounds = null;
  scene._hemiClipLeft = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  scene._hemiClipRight = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  scene.raycaster = new THREE.Raycaster();
  scene.pointer = new THREE.Vector2();
  scene.renderer = {
    domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
  };
  scene.volume = { deepRegionIds: new Set([1]) };
  scene.setReferenceShell({
    positions: Float32Array.of(-2, -2, 0, 2, -2, 0, 0, 2, 0),
    indices: Uint32Array.of(0, 1, 2),
  });
  scene.setReferenceShellOptions({ allowContextShell: true });
  try {
    const [deepTarget, corticalNeighbor] = scene.regions.values();
    assert.ok(scene._referenceShellDepth);
    assert.equal(scene._referenceShellDepth.material.colorWrite, false);
    assert.equal(scene._referenceShellDepth.material.depthWrite, true);
    assert.equal(scene.referenceShell.material.depthWrite, false);
    assert.equal(scene.referenceShell.material.depthFunc, THREE.LessEqualDepth);
    assert.equal(scene.referenceShell.visible, false);
    assert.equal(scene._referenceShellDepth.visible, false);
    assert.equal(corticalNeighbor.visible, true);

    // Selecting a deep nucleus auto-reveals the single-skin glass shell and focuses around the ROI.
    scene.select(1);
    assert.equal(scene.isGlassContextRevealActive(), true);
    assert.equal(scene.referenceShell.visible, true);
    assert.equal(scene._referenceShellDepth.visible, true);
    assert.equal(scene._referenceShellDepth.renderOrder, 4);
    assert.equal(scene.referenceShell.renderOrder, 5);
    assert.equal(scene.referenceShell.userData.focusCountUniform.value, 1);
    assert.ok(scene.referenceShell.userData.focusSpheresUniform.value[0].w >= 4);
    assert.equal(deepTarget.visible, true);
    assert.equal(corticalNeighbor.visible, false);

    // Hovering a hidden neighbor renders its ghost outline before the glass depth prepass.
    scene.setHovered(2);
    assert.equal(corticalNeighbor.visible, true);
    assert.equal(corticalNeighbor.material.opacity, 0.42);
    assert.equal(corticalNeighbor.renderOrder, 0);
    scene.setHovered(null);
    assert.equal(corticalNeighbor.visible, false);

    // Clipping planes and depth opacity stay synced across both glass shell passes,
    // switching to DoubleSide when clipped so medial cut walls remain visible.
    scene.setOptions({ depthOpacity: 0.12, clip: 0.5 });
    assert.equal(scene.referenceShell.material.opacity, 0.12);
    assert.equal(scene.referenceShell.material.clippingPlanes.length, 1);
    assert.equal(scene._referenceShellDepth.material.clippingPlanes.length, 1);
    assert.equal(scene.referenceShell.material.side, THREE.DoubleSide);
    assert.equal(scene._referenceShellDepth.material.side, THREE.DoubleSide);
    scene.setOptions({ clip: 1 });
    assert.equal(scene.referenceShell.material.side, THREE.FrontSide);
    assert.equal(scene._referenceShellDepth.material.side, THREE.FrontSide);

    // Switching shell style to X-Ray swaps to the unlit radiographic ShaderMaterial
    // while preserving single-skin depth prepass, NormalBlending, and light/dark polarity.
    scene.setReferenceShellOptions({ style: 'xray' });
    assert.equal(scene.referenceShell.material, scene._referenceShellXrayMaterial);
    assert.equal(scene.referenceShell.material.isShaderMaterial, true);
    assert.equal(scene.referenceShell.material.depthFunc, THREE.LessEqualDepth);
    assert.equal(scene.referenceShell.material.depthWrite, false);
    assert.equal(scene.referenceShell.material.blending, THREE.NormalBlending);
    assert.equal(scene.referenceShell.userData.focusCountUniform.value, 0);
    scene.background = new THREE.Color('#151a1f');
    scene._updateReferenceShell();
    assert.equal(scene.referenceShell.userData.isDarkUniform.value, 1);
    scene.background = new THREE.Color('#f0f2f2');
    scene.setReferenceShellOptions({ style: 'frosted' });
    assert.equal(scene.referenceShell.material, scene._referenceShellFrostedMaterial);
    assert.equal(scene.referenceShell.userData.isDarkUniform.value, 0);
    assert.equal(scene.referenceShell.userData.focusCountUniform.value, 1);

    // Picking still resolves hidden surrounding parcels while glass context is active.
    scene.resetView('top');
    corticalNeighbor.position.set(0, 0, 0);
    deepTarget.position.set(10, 0, 0);
    scene.camera.position.set(0, 0, 10);
    scene.camera.lookAt(0, 0, 0);
    scene.camera.updateMatrixWorld(true);
    const hit = scene._pick({ clientX: 100, clientY: 100 });
    assert.equal(hit?.id, 2);

    // Isolation hides both glass shell passes so only the selected ROI remains.
    scene.setOptions({ isolate: true });
    assert.equal(scene.isGlassContextRevealActive(), false);
    assert.equal(scene.referenceShell.visible, false);
    assert.equal(scene._referenceShellDepth.visible, false);
    scene.setOptions({ isolate: false });
    assert.equal(scene.referenceShell.visible, true);
    assert.equal(scene._referenceShellDepth.visible, true);

    // Switching back to a non-deep cortical region automatically restores full opaque parcels.
    scene.select(2);
    assert.equal(scene.isGlassContextRevealActive(), false);
    assert.equal(scene.referenceShell.visible, false);
    assert.equal(scene._referenceShellDepth.visible, false);
    assert.equal(deepTarget.visible, true);
    assert.equal(corticalNeighbor.visible, true);
  } finally {
    scene._removeReferenceShell();
    assert.equal(scene._referenceShellDepth, null);
    scene.clearRegions();
  }
});
