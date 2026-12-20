import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { normalizeSmoothingLevel, smoothPositions } from './smoothing.js';
import { createAtlasSmoothingData } from './atlas-smoothing.js';
import { normalizeMeshRetention, simplifyAtlasMeshes } from './mesh-simplify.js';
import { NativeSurfaceLayer } from './native-surface.js';
import { CoordSphereLayer } from './coord-sphere-layer.js';
import {
  DEFAULT_TRACT_RADIUS_MM,
  normalizeTractRadius,
  TractStreamlineLayer,
} from './tract-layer.js';
import { normalizeHemisphereDisplay, hemisphereOffset, hemisphereVisible } from './hemisphere-layout.js';
import { normalizeExplodeFactor, computeExplodeAnchors, explodeOffset } from './explode-layout.js';
import { meshConcavity } from './mesh-concavity.js';
import {
  DEFAULT_COLOR_STYLE, DEPTH_OPACITY, attachConcavityShading, getSelectionColor, networkCoverageColor,
  normalizeColorStyle, paintFaceColors, regionDisplayColor, setConcavityStyle, setSelectionColor,
} from './mesh-style.js';
import { VIEW_AXES } from './orientation-gizmo.js';

const BACKGROUND = new THREE.Color('#f0f2f2');

function finiteTriple(values) {
  return Array.isArray(values) && values.length === 3 &&
    [values[0], values[1], values[2]].every(Number.isFinite);
}

function captureCameraFor(bounds, fov, aspect, direction, up, padding, sharedRadius) {
  if (!finiteTriple(direction) || !finiteTriple(up)) throw Error('无效的相机方向。');
  const axis = new THREE.Vector3().fromArray(direction).normalize();
  if (!axis.lengthSq()) throw Error('相机方向不能为零。');
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sharedRadius ?? sphere.radius, 0.001);
  // Fit the same sphere to the narrower field of view for every camera axis.
  const halfAngle = Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.min(1, aspect));
  const distance = radius * padding / Math.sin(halfAngle);
  const camera = new THREE.PerspectiveCamera(fov, aspect, radius / 1000, distance + 2 * radius);
  camera.position.copy(sphere.center).addScaledVector(axis, distance);
  camera.up.fromArray(up).projectOnPlane(axis);
  if (camera.up.lengthSq() < 1e-10) {
    if (Math.abs(axis.z) > 0.9) camera.up.set(0, 1, 0);
    else camera.up.set(0, 0, 1);
    camera.up.projectOnPlane(axis);
  }
  camera.up.normalize();
  camera.lookAt(sphere.center);
  camera.updateMatrixWorld();
  return camera;
}
const PALETTE = ['#5b8def', '#e67e6e', '#4cb89c', '#9b7ee8', '#e5a84b', '#54b2d4', '#d977a8', '#7fb36e'];

/** A world-millimetre RAS scene. Mesh coordinates must already match the atlas. */
export class BrainScene {
  constructor(
    container,
    {
      onSelect = () => {},
      onSelectCoordinatePoint = () => {},
      onClearSelection = () => {},
      isOverlayOpen = () => false,
      onHover = () => {},
      onViewChange = () => {},
    } = {},
  ) {
    this.container = container;
    this.onSelect = onSelect;
    this.onSelectCoordinatePoint = onSelectCoordinatePoint;
    this.onClearSelection = onClearSelection;
    this.isOverlayOpen = isOverlayOpen;
    this.onHover = onHover;
    this.onViewChange = onViewChange;
    this.regions = new Map();
    this.colors = new Map();
    this.selected = null;
    this.selectedIds = new Set();
    this.hovered = null;
    this.networkRegions = new Set();
    this.networkColors = null;
    this.networkMeta = null;
    this.networkDimOthers = false;
    this.functionColors = null;
    this.coordinate = null;
    this.coordinateMarker = null;
    this.referenceShell = null;
    this._referenceShellDepth = null;
    this._referenceShellFrostedMaterial = null;
    this._referenceShellXrayMaterial = null;
    this.referenceShellOptions = {
      visible: false,
      opacity: 0.18,
      allowContextShell: false,
      style: 'frosted',
    };
    this._referenceShellBounds = null;
    this._lastGlassContextActive = false;
    this._hemiClipLeft = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this._hemiClipRight = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
    this.hemisphereDisplay = normalizeHemisphereDisplay();
    this.regionHemispheres = new Map();
    this.explode = 0;
    this._explodeTarget = 0;
    this._explodeMotion = null;
    this._explodeAnchors = null;
    this.options = { opacity: 1, depthOpacity: DEPTH_OPACITY, tractRadius: DEFAULT_TRACT_RADIUS_MM, isolate: false, wireframe: false, clip: 1, smoothing: 2, smoothVox: 3, meshRetention: 1, flipFaces:false,
      colorStyle: DEFAULT_COLOR_STYLE, depthReveal: false, searchFocusReveal: false };
    this._meshStats = { originalTriangles: 0, simplifiedTriangles: 0 };
    this._smoothingRequest = 0;
    this._atlasSmoothing = null;
    this.bounds = new THREE.Box3(new THREE.Vector3(-80, -100, -60), new THREE.Vector3(80, 100, 100));
    this.clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 10000);
    this.surface = null;
    this.surfaceVisible = false;
    this.nativeLayer = null;
    this.nativeVisible = false;
    this.tractLayer = null;
    this.tractVisible = false;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.scene = new THREE.Scene();
    this.coordSphereLayer = new CoordSphereLayer();
    this.scene.add(this.coordSphereLayer.group);
    this.overlayTractLayer = null;
    this._overlayTractVolume = null;
    this._overlayTractBundleIds = new Set();
    this.background = BACKGROUND.clone();
    this.scene.background = this.background.clone();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.01, 10000);
    this.camera.up.set(0, 0, 1);
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch (error) {
      throw new Error('无法启动三维视图。请使用支持 WebGL 2 的浏览器，并开启硬件加速。', { cause: error });
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;';
    this.renderer.domElement.setAttribute('aria-label', '三维脑区模型：拖动旋转，滚轮缩放，单击选中脑区');
    this.renderer.domElement.tabIndex = 0;
    this.container.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.screenSpacePanning = true;
    this.controls.rotateSpeed = 0.75;
    this.needsRender=true;
    this.controls.addEventListener('change',()=>{this.needsRender=true;});
    this.controls.addEventListener('start', () => { this._viewMotion = null; });
    this.scene.add(new THREE.HemisphereLight(0xfdfcf9, 0x7c8a91, 1.15));
    const key = new THREE.DirectionalLight(0xfffdf7, 1.92);
    key.position.set(-140, 210, 275);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xd9e8f2, 0.84);
    fill.position.set(210, -110, 115);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.66);
    rim.position.set(35, -240, 165);
    this.scene.add(rim);
    this.roiGroup = new THREE.Group();
    this.scene.add(this.roiGroup);
    this._activePointers = new Set();
    this._hadMultiTouch = false;
    this._overlayDismissPointerId = null;
    this._onWindowPointerDownCapture = (event) => {
      if (this.isOverlayOpen()) {
        this._overlayDismissPointerId = event.pointerId;
      }
    };
    this._onWindowPointerEnd = (event) => {
      this._activePointers.delete(event.pointerId);
      if (this._activePointers.size === 0) {
        this._hadMultiTouch = false;
      }
      if (this._overlayDismissPointerId === event.pointerId) {
        this._overlayDismissPointerId = null;
      }
    };
    this._onWindowBlur = () => {
      this._activePointers.clear();
      this._hadMultiTouch = false;
      this._pointerDown = null;
      this._overlayDismissPointerId = null;
    };
    this._onPointerDown = (event) => {
      this._activePointers.add(event.pointerId);
      const priorHoveredId = this.hovered;
      this.setHovered(null);
      this._viewMotion = null;
      if (this._activePointers.size > 1) {
        this._hadMultiTouch = true;
        this._pointerDown = null;
        return;
      }
      if (!event.isPrimary || event.button !== 0) {
        this._pointerDown = null;
        return;
      }
      const suppressedByOverlay = (
        this._overlayDismissPointerId === event.pointerId ||
        this.isOverlayOpen()
      );
      this._pointerDown = {
        x: event.clientX,
        y: event.clientY,
        id: event.pointerId,
        downHitId: priorHoveredId,
        suppressedByOverlay,
        moved: false,
      };
    };
    this._onPointerUp = (event) => {
      this._activePointers.delete(event.pointerId);
      const wasMultiTouch = this._hadMultiTouch;
      if (this._activePointers.size === 0) {
        this._hadMultiTouch = false;
      }
      const down = this._pointerDown;
      if (down && down.id === event.pointerId) {
        this._pointerDown = null;
      }
      if (this._overlayDismissPointerId === event.pointerId) {
        this._overlayDismissPointerId = null;
      }
      if (wasMultiTouch || !down || down.id !== event.pointerId || down.moved) return;
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
      const hit = this._pick(event);
      if (hit?.kind === 'coord-point') {
        this.onSelectCoordinatePoint(hit.pointId, hit.xyz);
        return;
      }
      if (hit && hit.id !== 0) {
        const additive = Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
        this.onSelect(hit.id, hit.point.toArray(), { additive });
        return;
      }
      if (down.suppressedByOverlay) return;
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
      if (down.downHitId !== null && down.downHitId !== undefined && down.downHitId !== 0) {
        return;
      }
      const downHit = this._pick({ clientX: down.x, clientY: down.y });
      if (downHit && downHit.id !== 0) return;
      this.onClearSelection();
    };
    this._onPointerMove = (event) => {
      if (this._pointerDown && event.pointerId === this._pointerDown.id) {
        const movedDistance = Math.hypot(
          event.clientX - this._pointerDown.x,
          event.clientY - this._pointerDown.y,
        );
        if (movedDistance > 5) {
          this._pointerDown.moved = true;
        }
      }
      if (event.pointerType === 'touch' || event.buttons || performance.now() - (this._lastHoverTime || 0) < 45) return;
      this._lastHoverTime = performance.now();
      const hit = this._pick(event);
      if (hit?.kind === 'coord-point') {
        this.setHovered(null);
        this.renderer.domElement.style.cursor = 'pointer';
        return;
      }
      const id = hit && hit.id !== 0 ? hit.id : null;
      this.renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
      this.setHovered(id);
    };
    this._onPointerLeave = () => this.setHovered(null);
    this._onPointerCancel = (event) => {
      this._activePointers.delete(event.pointerId);
      if (this._activePointers.size === 0) {
        this._hadMultiTouch = false;
      }
      if (this._pointerDown && this._pointerDown.id === event.pointerId) {
        this._pointerDown = null;
      }
      if (this._overlayDismissPointerId === event.pointerId) {
        this._overlayDismissPointerId = null;
      }
    };
    const canvas = this.renderer.domElement;
    window.addEventListener('pointerdown', this._onWindowPointerDownCapture, true);
    window.addEventListener('pointerup', this._onWindowPointerEnd);
    window.addEventListener('pointercancel', this._onWindowPointerEnd);
    window.addEventListener('blur', this._onWindowBlur);
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerleave', this._onPointerLeave);
    canvas.addEventListener('pointercancel', this._onPointerCancel);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resetView();
    this.resize();
    this._animate = (time = performance.now()) => {
      if (this.disposed) return;
      this.animationFrame = requestAnimationFrame(this._animate);
      this._advanceExplode(time);
      this._advanceView(time);
      const changed=this.controls.update();
      if(!this._smoothingInProgress&&(changed||this.needsRender)){
        this._updateCoordinateMarker();
        this.renderer.render(this.scene,this.camera);this.onViewChange(this.camera.quaternion);this.needsRender=false;
      }
    };
    this._animate();
  }

  setVolume(volume) {
    this._removeTractLayer();
    this.volume = volume;
    this.regionHemispheres = new Map();
    this.affine = new THREE.Matrix4().set(...volume.affine);
    this.inverseAffine = this.affine.clone().invert();
    const mins=[Infinity,Infinity,Infinity],maxs=[-Infinity,-Infinity,-Infinity];
    for(const r of volume.regions)for(let axis=0;axis<3;axis++){mins[axis]=Math.min(mins[axis],r.bounds[axis]-.5);maxs[axis]=Math.max(maxs[axis],r.bounds[axis+3]+.5);}
    this.bounds.makeEmpty();
    for (const x of [mins[0],maxs[0]]) for (const y of [mins[1],maxs[1]]) for (const z of [mins[2],maxs[2]]) {
      this.bounds.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(this.affine));
    }
    this.volumeBounds=this.bounds.clone();
    const tmpVec = new THREE.Vector3();
    this._explodeAnchors = computeExplodeAnchors(volume.regions, ijk => tmpVec.set(ijk[0], ijk[1], ijk[2]).applyMatrix4(this.affine).toArray());
    this._explodeMotion = null;
    this.explode = this._explodeTarget;
    this._removeSurface();
    this._updateClipping();
    this.resetView();
  }

  /** Load a real 3D white-matter streamline tractography atlas (e.g., HCP-1065). */
  setTractDataset(volume, labels) {
    this.clearOverlayTracts({ dispose: false });
    this.clearRegions();
    this._removeTractLayer();
    this.volume = volume;
    this.affine = null;
    this.inverseAffine = null;
    this.regionHemispheres = new Map();
    const layer = this._createTractLayer(volume, labels);
    this.tractLayer = layer;
    this.tractVisible = true;
    this.bounds.copy(layer.bounds);
    this.volumeBounds = this.bounds.clone();
    this._explodeAnchors = layer._explodeAnchors;
    this._explodeMotion = null;
    this.explode = this._explodeTarget;
    layer.setHemisphereDisplay(this.hemisphereDisplay || normalizeHemisphereDisplay());
    layer.setExplode(this._effectiveExplode());
    this._updateClipping();
    this._updateAppearance();
    this.resetView();
  }

  _createTractLayer(volume, labels) {
    const layer = new TractStreamlineLayer({
      bundles: volume.streamlines.bundles,
      bundleAo: volume.streamlines.bundleAo || null,
      labels,
      regions: volume.regions,
      clipPlane: this.clipPlane,
      hemiClipLeft: this._hemiClipLeft,
      hemiClipRight: this._hemiClipRight,
    });
    layer.setViewport(this.renderer.domElement.height, this.camera.fov);
    this.scene.add(layer.group);
    return layer;
  }

  setCoordinatePoints(points = []) {
    this.coordSphereLayer.setPoints(points);
    this._updateAppearance();
  }

  setSelectedCoordinatePoint(id = null) {
    this.coordSphereLayer.setSelectedId(id);
    this.needsRender = true;
  }

  setOverlayTracts(tractVolume, labels, bundleIds = [], options = {}) {
    if (!tractVolume || !bundleIds?.length) {
      this.clearOverlayTracts();
      return;
    }
    if (this._overlayTractVolume !== tractVolume || !this.overlayTractLayer) {
      this.overlayTractLayer?.dispose();
      this.overlayTractLayer = this._createTractLayer(tractVolume, labels);
      this._overlayTractVolume = tractVolume;
    }
    const layer = this.overlayTractLayer;
    layer.select(bundleIds);
    this._overlayTractBundleIds = new Set(layer.selectedIds);
    layer.setOptions({
      isolate: true,
      colorStyle: options.colorStyle || 'atlas',
      tractRadius: options.tractRadius ?? Math.max(0.14, this.options.tractRadius),
      opacity: options.opacity ?? 0.92,
      clip: this.options.clip,
    });
    this._updateAppearance();
  }

  clearOverlayTracts({ dispose = false } = {}) {
    this._overlayTractBundleIds?.clear();
    this.overlayTractLayer?.setVisible(false);
    if (dispose) {
      this.overlayTractLayer?.dispose();
      this.overlayTractLayer = null;
      this._overlayTractVolume = null;
    }
    this._updateAppearance();
  }

  getOverlayExplodeHidden() {
    const hasCoordPoints = Boolean(this.coordSphereLayer?.count);
    const hasOverlayTracts = Boolean(this._overlayTractBundleIds?.size);
    const hidden = (hasCoordPoints || hasOverlayTracts) && this._effectiveExplode() > 0.01;
    return { hidden, hasCoordPoints, hasOverlayTracts };
  }

  _updateOverlayVisibility() {
    const { hidden, hasCoordPoints, hasOverlayTracts } = this.getOverlayExplodeHidden();
    const available = !hidden && !this.nativeVisible && !this.tractVisible;
    this.coordSphereLayer?.setVisible(available && hasCoordPoints);
    this.overlayTractLayer?.setVisible(available && !this.surfaceVisible && hasOverlayTracts);
  }

  _updateOverlays() {
    this._updateOverlayVisibility();
    const display = this._effectiveHemisphereDisplay();
    this.coordSphereLayer?.setHemisphereDisplay(display);
    this.coordSphereLayer?.setClipPlane(this.clipPlane, this.options.clip < 1);
    const layer = this.overlayTractLayer;
    if (!layer?.group.visible) return;
    layer.setViewport(this.renderer.domElement.height, this.camera.fov);
    layer.setBackgroundTone((this.background || BACKGROUND).getHSL({}).l < 0.42);
    layer.setHemisphereDisplay(display);
    layer.setOptions({ clip: this.options.clip });
  }

  _removeTractLayer() {
    if (this.tractLayer) {
      this.tractLayer.dispose();
    }
    this.tractLayer = null;
    this.tractVisible = false;
  }

  addRegion({ id, positions, originalPositions: passedOriginal, indices, concavity: passedConcavity, smoothVox = 0, smoothingLevel = 0, welded = false }, color) {
    if (!positions?.length) return;
    id = Number(id);
    if (this.regions.has(id)) this._removeRegion(id);
    let geometry = new THREE.BufferGeometry();
    const posArr = positions instanceof Float32Array ? positions : new Float32Array(positions);
    geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    if (indices?.length) {
      const idxArr = indices instanceof Uint32Array ? indices : new Uint32Array(indices);
      geometry.setIndex(new THREE.BufferAttribute(idxArr, 1));
    }
    let originalPositions;
    let originalIndices;
    if (welded && geometry.index) {
      originalPositions = passedOriginal instanceof Float32Array ? passedOriginal : posArr.slice();
      originalIndices = geometry.index.array.slice();
    } else {
      const merged = mergeVertices(geometry, 0.0001);
      geometry.dispose();
      geometry = merged;
      originalPositions = geometry.getAttribute('position').array.slice();
      originalIndices = geometry.index.array.slice();
    }
    this._atlasSmoothing = null;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const vertCount = originalPositions.length / 3;
    const hasConcavity = passedConcavity instanceof Uint8Array && passedConcavity.length === vertCount;
    const concavArr = hasConcavity ? passedConcavity : new Uint8Array(vertCount);
    geometry.setAttribute('concavity', new THREE.BufferAttribute(concavArr, 1, true));
    const baseColor = new THREE.Color(color || this.colors.get(id) || PALETTE[Math.abs(id) % PALETTE.length]);
    this.colors.set(id, baseColor);
    const material = new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: 0.74,
      metalness: 0.02,
      side: THREE.FrontSide,
      transparent: true,
      opacity: this.options.opacity,
      clippingPlanes: this.options.clip < 1 ? [this.clipPlane] : [],
      clipShadows: false
    });
    attachConcavityShading(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.regionId = id;
    mesh.userData.originalPositions = originalPositions;
    mesh.userData.originalIndices = originalIndices;
    mesh.userData.smoothingLevel = hasConcavity ? smoothingLevel : 0;
    mesh.userData.preShaded = hasConcavity;
    mesh.userData.voxelSmoothed = smoothVox > 0;
    mesh.userData.flippedFaces = false;
    this._setRegionFaceOrientation(mesh, this.options.flipFaces);
    this.regions.set(id, mesh);
    this.roiGroup.add(mesh);
    this._updateRegionAppearance(mesh);
    if (this._activeSelectedIds().has(id)) {
      this._updateReferenceShell();
    }
    this.needsRender = true;
  }

  resetRegionMeshes() {
    this._smoothingRequest++;
    this._smoothingInProgress = false;
    this._atlasSmoothing = null;
    for (const id of [...this.regions.keys()]) this._removeRegion(id);
    this._meshStats = { originalTriangles: 0, simplifiedTriangles: 0 };
    this.needsRender = true;
  }

  clearRegions() {
    this._smoothingRequest++;
    this._smoothingInProgress=false;
    this._atlasSmoothing=null;
    for (const id of [...this.regions.keys()]) this._removeRegion(id);
    this.colors.clear();
    this.regionHemispheres?.clear();
    this._explodeMotion = null;
    this._explodeAnchors = null;
    this.selected = null;
    this.selectedIds = new Set();
    if (this.hovered !== null) {
      this.hovered = null;
      this.onHover?.(null);
    }
    this.networkRegions?.clear();
    this.networkColors = null;
    this.networkMeta = null;
    this.networkDimOthers = false;
    this.functionColors = null;
    this.setCoordinateMarker(null);
    this._removeSurface();
  }

  _removeRegion(id) {
    const mesh = this.regions.get(id);
    if (!mesh) return;
    this.roiGroup.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    this.regions.delete(id);
    this._atlasSmoothing=null;
    this.needsRender=true;
  }

  setRegionColor(id, color) {
    id = Number(id);
    if(this.nativeVisible){this.nativeLayer?.setRegionColor(id,color);this.needsRender=true;return;}
    this.colors.set(id, new THREE.Color(color));
    if (this.regions.has(id)) this._updateRegionAppearance(this.regions.get(id));
    this._updateSurfaceAppearance();
    this.needsRender=true;
  }

  select(id, extraIds = null) {
    const nextIds = new Set();
    let nextPrimary = null;
    if (id instanceof Set || Array.isArray(id)) {
      for (const item of id) {
        const num = Number(item);
        if (Number.isFinite(num)) {
          nextIds.add(num);
          nextPrimary = num;
        }
      }
    } else if (id !== null && id !== undefined && Number.isFinite(Number(id))) {
      nextPrimary = Number(id);
      nextIds.add(nextPrimary);
    }
    if (extraIds) {
      for (const item of extraIds) {
        const num = Number(item);
        if (Number.isFinite(num)) {
          nextIds.add(num);
          if (nextPrimary === null) nextPrimary = num;
        }
      }
    }
    const prevSize = this.selectedIds ? this.selectedIds.size : (this.selected !== null && this.selected !== undefined ? 1 : 0);
    if (nextPrimary !== this.selected || nextIds.size !== prevSize) {
      this.suppressDeepReveal = false;
    }
    this.selected = nextPrimary;
    this.selectedIds = nextIds;
    this.nativeLayer?.select(
      this.nativeVisible ? this.selected : null,
      this.nativeVisible ? this.selectedIds : null,
    );
    this.tractLayer?.select(
      this.tractVisible && !this.nativeVisible ? this.selected : null,
      this.tractVisible && !this.nativeVisible ? this.selectedIds : null,
    );
    this._updateAppearance();
  }

  setNetworkRegions(ids, meta = null) {
    const next = new Set(ids);
    this.networkMeta = null;
    if (meta?.dimOthers && next.size) {
      this.networkRegions = next;
      this.networkColors = null;
      this.networkDimOthers = true;
      this._updateAppearance();
      return;
    }
    if (meta?.weights && meta?.color && next.size) {
      const map = new Map();
      for (const id of next) {
        const fraction = meta.weights.get(id) ?? 1;
        map.set(id, networkCoverageColor(new THREE.Color(), meta.color, fraction));
      }
      this.networkRegions = next;
      this.networkColors = map;
      this.networkMeta = { color: meta.color, weights: new Map(meta.weights) };
      this.networkDimOthers = false;
      this._updateAppearance();
      return;
    }
    const hadDim = this.networkDimOthers;
    if (!hadDim && !this.networkColors && next.size === this.networkRegions?.size && [...next].every(id => this.networkRegions.has(id))) return;
    this.networkRegions = next;
    this.networkColors = null;
    this.networkDimOthers = false;
    this._updateAppearance();
  }

  setFunctionHeatmap(colors, baseStyle = DEFAULT_COLOR_STYLE) {
    this.functionColors = colors ? new Map([...colors].map(([id, color]) => [id, new THREE.Color(color)])) : null;
    this.setOptions({ colorStyle: colors ? 'function' : baseStyle });
  }

  setAccentColor(hex) {
    const color = setSelectionColor(hex);
    if (this.coordinateMarker) {
      const darkRing = new THREE.Color(color).multiplyScalar(0.76);
      this.coordinateMarker.children[1]?.material?.color?.copy(darkRing);
      this.coordinateMarker.children[2]?.material?.color?.set(color);
    }
    if (this.nativeLayer) this.nativeLayer._colorRevision++;
    this._updateAppearance();
    this.needsRender = true;
  }

  setCoordinateMarker(point, id = null) {
    this.coordinate = point ? { point: [...point], id } : null;
    if (point && !this.coordinateMarker) {
      const marker = new THREE.Group();
      marker.name = 'mni-coordinate-marker';
      const accent = getSelectionColor();
      const darkRing = new THREE.Color(accent).multiplyScalar(0.76);
      const pieces = [
        [new THREE.RingGeometry(0.68, 1, 40), '#ffffff'],
        [new THREE.RingGeometry(0.60, 0.82, 40), darkRing],
        [new THREE.CircleGeometry(0.27, 24), accent]
      ];
      pieces.forEach(([geometry, color], index) => {
        const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false,
          depthWrite: false, toneMapped: false });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.renderOrder = 10 + index;
        marker.add(mesh);
      });
      this.coordinateMarker = marker;
      this.scene.add(marker);
    }
    this._updateCoordinateMarker();
    this.needsRender = true;
  }

  _updateCoordinateMarker(camera = this.camera, height = this.container?.clientHeight) {
    const marker = this.coordinateMarker;
    if (!marker) return;
    marker.visible = Boolean(this.coordinate);
    if (!marker.visible) return;
    marker.position.fromArray(this.getDisplayPoint(this.coordinate.id, this.coordinate.point));
    marker.quaternion.copy(camera.quaternion);
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const depth = Math.abs(marker.position.clone().sub(camera.position).dot(forward));
    const halfFov = THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2);
    const perPixel = 2 * depth * Math.tan(halfFov) / Math.max(1, height);
    marker.scale.setScalar(10 * perPixel);
  }

  revealCoordinate() {
    if (!this.coordinate) return;
    const point = new THREE.Vector3().fromArray(this.getDisplayPoint(this.coordinate.id, this.coordinate.point));
    this._viewMotion = null;
    this.camera.position.add(point.clone().sub(this.controls.target));
    this.controls.target.copy(point);
    this.controls.update();
    this.needsRender = true;
  }

  setHovered(id) {
    const next = id === null || id === undefined ? null : Number(id);
    if (next === this.hovered) return;
    const previous = this.hovered;
    this.hovered = next;
    if (this.nativeVisible) this.nativeLayer?.setHovered(next);
    else if (this.tractVisible) this.tractLayer?.setHovered(next);
    else if (this.surfaceVisible && this.surface) this._paintExternalColors(new Set([previous, next]));
    else {
      for (const regionId of [previous, next]) {
        const mesh = this.regions.get(regionId);
        if (mesh) this._updateRegionAppearance(mesh);
      }
    }
    this.needsRender = true;
    this.onHover?.(next);
  }

  setNativeDataset(dataset){
    const next=new NativeSurfaceLayer({parts:dataset.parts,labels:dataset.labels,metadata:{space:dataset.template.family||dataset.template.name,template:dataset.template.name},background:this.background||BACKGROUND,colorStyle:normalizeColorStyle(this.options.colorStyle)});
    next.setHemisphereDisplay?.(this.hemisphereDisplay || normalizeHemisphereDisplay());
    this.nativeLayer?.dispose();this.nativeLayer=next;this.scene.add(next.group);
    this.setNativeVisible(true);return next.regions;
  }

  setNativeVisible(visible){
    this.setHovered(null);
    this.nativeVisible=Boolean(visible&&this.nativeLayer);this.nativeLayer?.setVisible(this.nativeVisible);
    this.tractLayer?.setVisible(this.tractVisible && !this.nativeVisible);
    if(this.nativeVisible)this.bounds.copy(this.nativeLayer.bounds);
    else if(this.volumeBounds)this.bounds.copy(this.volumeBounds);
    this.nativeLayer?.setHemisphereDisplay?.(this.hemisphereDisplay || normalizeHemisphereDisplay());
    this._updateClipping();this._updateAppearance();this.resetView();
  }

  setRegionHemispheres(values) {
    const entries = values instanceof Map ? values : Object.entries(values || {});
    this.regionHemispheres = new Map([...entries].filter(([id, side]) => Number.isSafeInteger(Number(id)) && ['left', 'right'].includes(side)).map(([id, side]) => [Number(id), side]));
    this._updateAppearance();
    this._refitHemisphereView();
  }

  setHemisphereDisplay(value) {
    const display = normalizeHemisphereDisplay({ ...this.hemisphereDisplay, ...value });
    this._applyHemisphereDisplay(display);
    this._refitHemisphereView();
    return this.hemisphereState;
  }

  _applyHemisphereDisplay(display) {
    this.hemisphereDisplay = display;
    this.nativeLayer?.setHemisphereDisplay?.(display);
    this.tractLayer?.setHemisphereDisplay?.(display);
    this._updateAppearance();
  }

  get hemisphereState() {
    const settings = this.hemisphereDisplay || normalizeHemisphereDisplay();
    const ids = this.volume?.regions?.map(r => r.id) || [...this.regions.keys()];
    const counts = { left: 0, right: 0, unknown: 0 };
    if (this.nativeVisible && this.nativeLayer) {
      // A template can include a grey, unlabelled opposite hemisphere. It must
      // not keep a previous single-side preference hiding the imported labels.
      const sides = new Set(this.nativeLayer.parts.filter(part => part.vertexLabels.some(id => id !== 0)).map(part => part.hemisphere));
      for (const side of ['left', 'right']) counts[side] = sides.has(side) ? 1 : 0;
    } else if (this.tractVisible && this.tractLayer) {
      for (const id of this.tractLayer.meshes.keys()) {
        counts[this.tractLayer.hemispheres.get(id) || 'unknown']++;
      }
    } else for (const id of ids) counts[this.regionHemispheres?.get(Number(id)) || 'unknown']++;
    const external = this.surfaceVisible && !this.nativeVisible;
    const supported = !external && counts.left + counts.right > 0;
    const effective=this._effectiveHemisphereDisplay();
    return { ...settings, supported, counts, reason: external ? 'external-surface' : supported ? null : 'no-hemisphere-labels',
      effectiveMode: effective.mode, effectiveGap: effective.gap };
  }

  _effectiveHemisphereDisplay() {
    if(this.nativeVisible)return this.hemisphereDisplay||normalizeHemisphereDisplay();
    if(this.tractVisible)return this.hemisphereDisplay||normalizeHemisphereDisplay();
    if(this.surfaceVisible)return normalizeHemisphereDisplay();
    const ids=this.volume?.regions?.map(r=>r.id)||[...(this.regions?.keys()||[])];
    const known=ids.some(id=>this.regionHemispheres?.has(Number(id)));
    return known?this.hemisphereDisplay||normalizeHemisphereDisplay():normalizeHemisphereDisplay();
  }

  _effectiveExplode() {
    if (this.nativeVisible || this.surfaceVisible || !this._explodeAnchors) return 0;
    return this.explode;
  }

  _regionDisplayOffset(id) {
    const hemispheres = this._effectiveHemisphereDisplay();
    const side = this.regionHemispheres?.get(Number(id));
    const hx = hemisphereOffset(side, hemispheres);
    const factor = this._effectiveExplode();
    if (!factor) return [hx, 0, 0];
    const [ex, ey, ez] = explodeOffset(id, factor, this._explodeAnchors);
    return [hx + ex, ey, ez];
  }

  setExplode(factor, { animate = false } = {}) {
    const target = normalizeExplodeFactor(factor);
    this._explodeTarget = target;
    const supported = !this.nativeVisible && !this.surfaceVisible && Boolean(this._explodeAnchors);
    const reduced = Boolean(this.container?.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    if (animate && supported && !reduced && Math.abs(target - this.explode) > 1e-4) {
      const from = this.explode;
      this.explode = target;
      this._updateRegionPositions();
      const targetFrame = this._viewFrame(undefined, true);
      this.explode = from;
      this._updateRegionPositions();
      this._flyTo(targetFrame);
      this._explodeMotion = { start: performance.now(), from, to: target, duration: 340 };
      this.needsRender = true;
      return this.explodeState;
    }
    this._explodeMotion = null;
    this.explode = target;
    this._updateRegionPositions();
    if (supported) this._refitHemisphereView();
    return this.explodeState;
  }

  get explodeState() {
    const supported = !this.nativeVisible && !this.surfaceVisible && Boolean(this._explodeAnchors?.centers?.size > 1);
    return {
      factor: this._explodeTarget,
      current: this.explode,
      supported,
      reason: this.nativeVisible ? 'native-surface' : this.surfaceVisible ? 'external-surface' : supported ? null : 'no-regions',
    };
  }

  _advanceExplode(time) {
    const motion = this._explodeMotion;
    if (!motion) return;
    const t = THREE.MathUtils.clamp((time - motion.start) / motion.duration, 0, 1);
    const eased = t * t * (3 - 2 * t);
    this.explode = THREE.MathUtils.lerp(motion.from, motion.to, eased);
    this._updateRegionPositions();
    if (t === 1) {
      this.explode = motion.to;
      this._explodeMotion = null;
    }
    this.needsRender = true;
  }

  _updateRegionPositions() {
    this._updateOverlayVisibility();
    for (const mesh of this.regions.values()) {
      const id = mesh.userData.regionId;
      const [ox, oy, oz] = this._regionDisplayOffset(id);
      mesh.position.set(ox, oy, oz);
      if (this.options.clip < 1 && (ox || oy || oz)) {
        const plane = mesh.userData.hemisphereClipPlane || (mesh.userData.hemisphereClipPlane = this.clipPlane.clone());
        plane.copy(this.clipPlane);
        plane.constant -= plane.normal.x * ox + plane.normal.y * oy + plane.normal.z * oz;
        mesh.material.clippingPlanes = [plane];
      } else {
        mesh.material.clippingPlanes = this.options.clip < 1 ? [this.clipPlane] : [];
      }
    }
    if (this.tractVisible && this.tractLayer) {
      this.tractLayer.setExplode(this._effectiveExplode());
    }
    const nextGlassContext = this.isGlassContextRevealActive();
    if (nextGlassContext !== this._lastGlassContextActive) {
      this._updateAppearance();
    } else {
      this._updateReferenceShell();
    }
    this._updateCoordinateMarker();
    this.needsRender = true;
  }

  getDisplayPoint(id, worldPoint) {
    if (this.nativeVisible && this.nativeLayer?.getDisplayPoint) return this.nativeLayer.getDisplayPoint(id, worldPoint);
    if (this.tractVisible && this.tractLayer?.getDisplayPoint) return this.tractLayer.getDisplayPoint(id, worldPoint);
    const [ox, oy, oz] = this._regionDisplayOffset(id);
    return [worldPoint[0] + ox, worldPoint[1] + oy, worldPoint[2] + oz];
  }

  get displayBounds() {
    const nativeBounds=this.nativeVisible?this.nativeLayer?.displayBounds:null;
    if (nativeBounds) return nativeBounds.clone();
    if (this.tractVisible && this.tractLayer) {
      const bounds = this.tractLayer.displayBounds.clone();
      if (this.referenceShell?.visible && this._referenceShellBounds) {
        const shellBounds = this._referenceShellBounds.clone();
        const hemispheres = this._effectiveHemisphereDisplay();
        if (hemispheres.mode === 'left') shellBounds.max.x = Math.min(shellBounds.max.x, 0);
        else if (hemispheres.mode === 'right') shellBounds.min.x = Math.max(shellBounds.min.x, 0);
        bounds.union(shellBounds);
      }
      return bounds;
    }
    if (this.surfaceVisible) return this.bounds.clone();
    const bounds = new THREE.Box3();
    for (const mesh of this.regions?.values() || []) {
      if (!mesh.visible) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      bounds.union(mesh.geometry.boundingBox.clone().translate(mesh.position));
    }
    // Fit the complete requested atlas even while its worker is still adding
    // meshes. This also preserves a separated view when a new atlas is loaded.
    if(this.affine){
      const settings=this._effectiveHemisphereDisplay(),point=new THREE.Vector3();
      for(const region of this.volume?.regions||[]){
        if(this.regions?.has(region.id)||region.bounds?.length!==6)continue;
        const side=this.regionHemispheres?.get(region.id);
        const activeIds=this._activeSelectedIds();
        if(!hemisphereVisible(side,settings)||this.options.isolate&&this.options.colorStyle!=='function'&&activeIds.size>0&&!activeIds.has(region.id))continue;
        const [ox, oy, oz] = this._regionDisplayOffset(region.id), b = region.bounds;
        for(const x of [b[0]-.5,b[3]+.5])for(const y of [b[1]-.5,b[4]+.5])for(const z of [b[2]-.5,b[5]+.5]){
          point.set(x,y,z).applyMatrix4(this.affine);point.x+=ox;point.y+=oy;point.z+=oz;bounds.expandByPoint(point);
        }
      }
    }
    const includeShellBounds = Boolean(
      (this.referenceShellOptions?.visible || this.isGlassContextRevealActive()) &&
      this.referenceShell?.visible &&
      this._referenceShellBounds,
    );
    if (includeShellBounds) {
      const shellBounds = this._referenceShellBounds.clone();
      const hemispheres = this._effectiveHemisphereDisplay();
      if (hemispheres.mode === 'left') shellBounds.max.x = Math.min(shellBounds.max.x, 0);
      else if (hemispheres.mode === 'right') shellBounds.min.x = Math.max(shellBounds.min.x, 0);
      bounds.union(shellBounds);
    }
    return bounds;
  }

  _refitHemisphereView() {
    if (this.camera && this.controls) this.resetView(undefined, { preserveDirection: true });
  }

  _setRegionFaceOrientation(mesh,flipped){
    if(mesh.userData.flippedFaces===flipped)return;
    const index=mesh.geometry.index;
    // Swap vertices of each triangle; do not transform positions or RAS axes.
    for(let i=0;i<index.count;i+=3){const second=index.getX(i+1);index.setX(i+1,index.getX(i+2));index.setX(i+2,second);}
    index.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.userData.flippedFaces=flipped;
  }

  setFaceOrientation(flipped){
    this.options.flipFaces=Boolean(flipped);
    for(const mesh of this.regions.values())this._setRegionFaceOrientation(mesh,this.options.flipFaces);
    this._updateAppearance();this.needsRender=true;
  }

  get meshStats() { return { ...this._meshStats }; }

  async setMeshRetention(retention) {
    this.options.meshRetention = normalizeMeshRetention(retention);
    return this.setSmoothing(this.options.smoothing);
  }

  /** Smooth and optionally simplify only ROI display geometry. Source voxels, IDs and templates stay intact. */
  async setSmoothing(level) {
    const target = normalizeSmoothingLevel(level), retention = normalizeMeshRetention(this.options.meshRetention), request = ++this._smoothingRequest;
    this.options.smoothing = target;
    this.options.meshRetention = retention;
    this._smoothingInProgress=true;
    let batchStart=performance.now();
    try{
      // Let the status label paint before work starts. Render the full atlas once
      // after the batch rather than on every ROI (expensive on software WebGL).
      await new Promise(resolve=>setTimeout(resolve,0));
      if(this.disposed||request!==this._smoothingRequest)return false;
      // Fast path: when all regions were already pre-smoothed & shaded inside
      // parallel workers (or restored from IndexedDB cache) at this exact target level.
      if (retention === 1 && this.regions.size > 0) {
        let allPreSmoothed = true;
        let originalTriangles = 0;
        for (const mesh of this.regions.values()) {
          originalTriangles += mesh.userData.originalIndices.length / 3;
          if (!mesh.userData.preShaded || mesh.userData.simplified || mesh.userData.smoothingLevel !== target) {
            allPreSmoothed = false;
            break;
          }
        }
        if (allPreSmoothed) {
          this._meshStats = { originalTriangles, simplifiedTriangles: originalTriangles };
          return request === this._smoothingRequest;
        }
      }

      if((target||retention<1)&&!this._atlasSmoothing){
        const meshes=[...this.regions.values()].map(mesh=>({id:mesh.userData.regionId,positions:mesh.userData.originalPositions,indices:mesh.userData.originalIndices}));
        this._atlasSmoothing={...createAtlasSmoothingData(meshes,Math.min(...(this.volume?.spacing||[1]))),cache:new Map()};
      }
      const atlas=this._atlasSmoothing;
      let positions=target?atlas.cache.get(target):null;
      if(target&&!positions){positions=smoothPositions(atlas.data,target);if(target===2)atlas.cache.set(target,positions);}

      if (retention < 1 && atlas) {
        const globalPos = positions || atlas.data.original;
        const regionTriangles = new Map();
        for (const mesh of this.regions.values()) {
          const id = mesh.userData.regionId, mapping = atlas.regionMaps.get(id), orig = mesh.userData.originalIndices;
          const mapped = new Uint32Array(orig.length);
          for (let i = 0; i < orig.length; i++) mapped[i] = mapping[orig[i]];
          regionTriangles.set(id, mapped);
        }
        const simplified = simplifyAtlasMeshes(globalPos, regionTriangles, retention);
        if (this.disposed || request !== this._smoothingRequest) return false;
        this._meshStats = { originalTriangles: simplified.originalTriangles, simplifiedTriangles: simplified.simplifiedTriangles };
        for (const mesh of this.regions.values()) {
          if (this.disposed || request !== this._smoothingRequest) return false;
          const data = simplified.regions.get(mesh.userData.regionId);
          const nextIdx = data.indices.slice();
          if (this.options.flipFaces) {
            for (let i = 0; i < nextIdx.length; i += 3) { const tmp = nextIdx[i + 1]; nextIdx[i + 1] = nextIdx[i + 2]; nextIdx[i + 2] = tmp; }
          }
          mesh.geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
          mesh.geometry.setIndex(new THREE.BufferAttribute(nextIdx, 1));
          mesh.geometry.setAttribute('concavity', new THREE.BufferAttribute(new Uint8Array(data.positions.length / 3), 1, true));
          mesh.userData.simplified = true;
          mesh.userData.flippedFaces = this.options.flipFaces;
          mesh.geometry.computeVertexNormals(); mesh.geometry.computeBoundingSphere(); mesh.geometry.boundingBox = null;
          this._shadeRegion(mesh);
          mesh.userData.smoothingLevel = target;
          if (performance.now() - batchStart > 12) { await new Promise(resolve => setTimeout(resolve, 0)); batchStart = performance.now(); }
        }
        return request === this._smoothingRequest;
      }

      let originalTriangles = 0;
      for(const mesh of this.regions.values()){
        if(this.disposed||request!==this._smoothingRequest)return false;
        originalTriangles += mesh.userData.originalIndices.length / 3;
        if (mesh.userData.simplified) {
          const restoredPos = mesh.userData.originalPositions.slice();
          const restoredIdx = mesh.userData.originalIndices.slice();
          mesh.geometry.setAttribute('position', new THREE.BufferAttribute(restoredPos, 3));
          mesh.geometry.setIndex(new THREE.BufferAttribute(restoredIdx, 1));
          mesh.geometry.setAttribute('concavity', new THREE.BufferAttribute(new Uint8Array(restoredPos.length / 3), 1, true));
          mesh.userData.simplified = false;
          mesh.userData.flippedFaces = false;
          this._setRegionFaceOrientation(mesh, this.options.flipFaces);
        }
        const attribute=mesh.geometry.getAttribute('position');
        if(!target)attribute.array.set(mesh.userData.originalPositions);
        else{
          const mapping=atlas.regionMaps.get(mesh.userData.regionId);
          for(let vertex=0;vertex<mapping.length;vertex++){
            const local=vertex*3,global=mapping[vertex]*3;
            attribute.array[local]=positions[global];attribute.array[local+1]=positions[global+1];attribute.array[local+2]=positions[global+2];
          }
        }
        attribute.needsUpdate=true;
        mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingSphere();mesh.geometry.boundingBox=null;
        this._shadeRegion(mesh);
        mesh.userData.smoothingLevel=target;
        if(performance.now()-batchStart>12){await new Promise(resolve=>setTimeout(resolve,0));batchStart=performance.now();}
      }
      this._meshStats = { originalTriangles, simplifiedTriangles: originalTriangles };
      return request===this._smoothingRequest;
    }finally{if(request===this._smoothingRequest){this._smoothingInProgress=false;this.needsRender=true;}}
  }

  _shadeRegion(mesh) {
    if (!this.inverseAffine || !this.volume?.data) return;
    const geometry = mesh.geometry, concavity = geometry.getAttribute('concavity');
    const posArr = geometry.getAttribute('position').array;
    if (mesh.userData.simplified || mesh.userData.voxelSmoothed) {
      const idxArr = geometry.index.array;
      concavity.array.set(meshConcavity(posArr, idxArr));
      concavity.needsUpdate = true;
      return;
    }
    const { originalPositions, originalIndices, regionId } = mesh.userData;
    const source = (vertex, target) => target.fromArray(originalPositions, vertex * 3);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const center = new THREE.Vector3(), normal = new THREE.Vector3(), edge = new THREE.Vector3(), probe = new THREE.Vector3();
    const sampleOffset = Math.min(...this.volume.spacing) * 0.55;
    const includeTriangle = (i, j, k) => {
      source(i, a); source(j, b); source(k, c);
      center.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      normal.copy(b).sub(a).cross(edge.copy(c).sub(a)).normalize().multiplyScalar(sampleOffset);
      // Use source space and the foreground union to exclude internal parcel walls.
      return this._sampleWorld(probe.copy(center).sub(normal), true) === regionId &&
        this._sampleWorld(probe.copy(center).add(normal), true) === 0;
    };
    concavity.array.set(meshConcavity(posArr, originalIndices, { includeTriangle }));
    concavity.needsUpdate = true;
  }

  setBackground(value) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw Error('背景颜色需要有效的六位十六进制颜色。');
    this.background = new THREE.Color(value);
    this.scene.background = this.background.clone();
    this.container?.ownerDocument?.documentElement?.style?.setProperty('--canvas', value.toLowerCase());
    this.overlayTractLayer?.setBackgroundTone(this.background.getHSL({}).l < 0.42);
    this._updateSurfaceAppearance();
    this._updateReferenceShell();
    if (this.tractLayer) {
      const hsl = {};
      (this.background || BACKGROUND).getHSL(hsl);
      this.tractLayer.setBackgroundTone(hsl.l < 0.42);
    }
    this.nativeLayer?.setBackground(this.background);
    this.needsRender = true;
  }

  setOptions(options) {
    if (Object.prototype.hasOwnProperty.call(options, 'smoothing')) {
      const { smoothing, ...rest } = options;
      this.setSmoothing(smoothing);
      options = rest;
    }
    Object.assign(this.options, options);
    this.options.opacity = THREE.MathUtils.clamp(Number(this.options.opacity), 0, 1);
    if (this.options.depthOpacity !== undefined) {
      const nextDepth = Number(this.options.depthOpacity);
      this.options.depthOpacity = Number.isFinite(nextDepth) ? THREE.MathUtils.clamp(nextDepth, 0.05, 0.5) : DEPTH_OPACITY;
    }
    if (this.options.tractRadius !== undefined) {
      this.options.tractRadius = normalizeTractRadius(this.options.tractRadius);
    }
    this.options.clip = THREE.MathUtils.clamp(Number(this.options.clip), 0, 1);
    this._updateClipping();
    this._updateAppearance();
  }

  _updateClipping() {
    // Positive signed distance is retained: x <= clip boundary.
    // At 100% the plane is unused by both materials and picking. Display
    // smoothing or an imported surface may extend beyond the source ROI box.
    const includeShellBounds = Boolean(
      (this.referenceShellOptions?.visible || this.isGlassContextRevealActive()) &&
      this.referenceShell?.visible &&
      this._referenceShellBounds,
    );
    const rangeBounds = includeShellBounds
      ? this.bounds.clone().union(this._referenceShellBounds)
      : this.bounds;
    this.clipPlane.constant = rangeBounds.min.x + (rangeBounds.max.x - rangeBounds.min.x) * this.options.clip + 0.001;
  }

  _updateAppearance() {
    this._updateOverlays();
    this._lastGlassContextActive = this.isGlassContextRevealActive();
    for (const mesh of this.regions.values()) this._updateRegionAppearance(mesh);
    this._updateSurfaceAppearance();
    if (this.tractVisible && this.tractLayer && !this.nativeVisible) {
      const hsl = {};
      (this.background || BACKGROUND).getHSL(hsl);
      this.tractLayer.setVisible(true);
      this.tractLayer.setBackgroundTone(hsl.l < 0.42);
      this.tractLayer.setViewport(this.renderer.domElement.height, this.camera.fov);
      this.tractLayer.setNetworkRegions(this.networkRegions, this.networkDimOthers);
      this.tractLayer.setOptions({
        ...this.options,
        suppressAutoFade: Boolean(this.suppressDeepReveal),
      });
    } else if (this.tractLayer) {
      this.tractLayer.setVisible(false);
    }
    this._updateReferenceShell();
    if (this.nativeVisible) this.nativeLayer?.setOptions({...this.options,networkRegions:this.networkRegions,networkColors:this.networkColors,functionColors:this.functionColors,
      clipPlane:this.clipPlane,clippingEnabled:this.options.clip<1,boundaries:this.options.boundaries!==false});
    this.needsRender=true;
  }

  /** Attach or clear the non-pickable MNI152 gyral Fresnel glass-brain reference shell. */
  setReferenceShell(meshData) {
    this._removeReferenceShell();
    if (!meshData?.positions?.length || !meshData?.indices?.length) {
      if (this._lastGlassContextActive) this._updateAppearance();
      this.needsRender = true;
      return;
    }
    const geometry = new THREE.BufferGeometry();
    const positions = meshData.positions instanceof Float32Array
      ? meshData.positions
      : new Float32Array(meshData.positions);
    const indices = meshData.indices instanceof Uint32Array
      ? meshData.indices
      : new Uint32Array(meshData.indices);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    const concavity = meshConcavity(positions, indices);
    geometry.setAttribute('concavity', new THREE.BufferAttribute(concavity, 1, true));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    this._referenceShellBounds = geometry.boundingBox.clone();

    const opacityUniform = { value: this.referenceShellOptions.opacity };
    const isDarkUniform = { value: 0 };
    const focusCountUniform = { value: 0 };
    const focusSpheresUniform = {
      value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)),
    };
    const depthMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      transparent: true,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const depthMesh = new THREE.Mesh(geometry, depthMaterial);
    depthMesh.name = 'mni152-glass-brain-depth';
    depthMesh.renderOrder = 4;

    const material = new THREE.MeshStandardMaterial({
      color: '#738291',
      roughness: 0.42,
      metalness: 0.02,
      transparent: true,
      opacity: this.referenceShellOptions.opacity,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      side: THREE.FrontSide,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uShellOpacity = opacityUniform;
      shader.uniforms.uShellIsDark = isDarkUniform;
      shader.uniforms.uShellFocusCount = focusCountUniform;
      shader.uniforms.uShellFocusSpheres = focusSpheresUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'attribute float concavity;',
            'varying float vShellConcavity;',
            'varying vec3 vShellWorldPos;',
          ].join('\n'),
        )
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            'vShellConcavity = concavity;',
            'vShellWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          ].join('\n'),
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform float uShellOpacity;',
            'uniform float uShellIsDark;',
            'uniform int uShellFocusCount;',
            'uniform vec4 uShellFocusSpheres[4];',
            'varying float vShellConcavity;',
            'varying vec3 vShellWorldPos;',
            'float glassShellFocusWeight(vec3 worldPos) {',
            '  if (uShellFocusCount <= 0) {',
            '    return 0.48;',
            '  }',
            '  float minDist = 1e6;',
            '  for (int i = 0; i < 4; i++) {',
            '    if (i < uShellFocusCount) {',
            '      vec4 sphere = uShellFocusSpheres[i];',
            '      float surfaceDist = max(0.0, distance(worldPos, sphere.xyz) - sphere.w);',
            '      minDist = min(minDist, surfaceDist);',
            '    }',
            '  }',
            '  return 1.0 - smoothstep(4.0, 56.0, minDist);',
            '}',
          ].join('\n'),
        )
        .replace(
          '#include <color_fragment>',
          [
            '#include <color_fragment>',
            'float shellFocus = glassShellFocusWeight(vShellWorldPos);',
            'float shellSulcus = smoothstep(0.10, 0.56, vShellConcavity);',
            'float localSulcus = shellSulcus * mix(0.46, 0.95, shellFocus);',
            'diffuseColor.rgb *= mix(1.0, uShellIsDark > 0.5 ? 1.22 : 0.62, localSulcus * 0.82);',
          ].join('\n'),
        )
        .replace(
          '#include <dithering_fragment>',
          [
            'float fresnelDot = abs(dot(normalize(normal), normalize(vViewPosition)));',
            'float fresnelRim = pow(clamp(1.0 - fresnelDot, 0.0, 1.0), 1.9);',
            'float softRim = pow(clamp(1.0 - fresnelDot, 0.0, 1.0), 1.2);',
            'float sulcalLine = smoothstep(0.10, 0.56, vShellConcavity);',
            'float focusW = glassShellFocusWeight(vShellWorldPos);',
            'float bodyAlpha = mix(0.085, 0.165, focusW) + mix(0.09, 0.16, focusW) * softRim;',
            'float rimAlpha = mix(1.05, 1.95, focusW) * fresnelRim;',
            'float sulcusAlpha = mix(0.32, 0.68, focusW) * sulcalLine;',
            'float maxAlpha = mix(0.42, 0.62, focusW);',
            'gl_FragColor.a = clamp(uShellOpacity * (bodyAlpha + rimAlpha + sulcusAlpha), 0.0, maxAlpha);',
            '#include <dithering_fragment>',
          ].join('\n'),
        );
    };
    const xrayMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uShellOpacity: opacityUniform,
        uShellIsDark: isDarkUniform,
      },
      vertexShader: [
        '#include <common>',
        '#include <clipping_planes_pars_vertex>',
        'attribute float concavity;',
        'varying vec3 vShellNormal;',
        'varying vec3 vShellViewPos;',
        'varying float vShellConcavity;',
        'void main() {',
        '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
        '  vShellNormal = normalize(normalMatrix * normal);',
        '  vShellViewPos = -mvPosition.xyz;',
        '  vShellConcavity = concavity;',
        '  #include <clipping_planes_vertex>',
        '  gl_Position = projectionMatrix * mvPosition;',
        '}',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <clipping_planes_pars_fragment>',
        'uniform float uShellOpacity;',
        'uniform float uShellIsDark;',
        'varying vec3 vShellNormal;',
        'varying vec3 vShellViewPos;',
        'varying float vShellConcavity;',
        'void main() {',
        '  #include <clipping_planes_fragment>',
        '  vec3 n = normalize(vShellNormal);',
        '  vec3 v = normalize(vShellViewPos);',
        '  float ndotv = abs(dot(n, v));',
        '  float sulcusRaw = smoothstep(0.12, 0.56, vShellConcavity);',
        '  float rimSoft = pow(clamp(1.0 - ndotv, 0.0, 1.0), 1.40);',
        '  float rimSharp = pow(clamp(1.0 - ndotv, 0.0, 1.0), 2.65) * mix(1.0, 0.50, sulcusRaw);',
        '  float aaWidth = max(fwidth(ndotv) * 1.35, 0.02);',
        '  float aaEdge = smoothstep(0.0, aaWidth, 1.0 - ndotv);',
        '  float sulcusLine = sulcusRaw * mix(0.58, 1.0, rimSoft);',
        '  vec3 darkRim = vec3(0.80, 0.91, 0.99);',
        '  vec3 darkCore = vec3(0.34, 0.53, 0.72);',
        '  vec3 lightRim = vec3(0.15, 0.23, 0.34);',
        '  vec3 lightCore = vec3(0.34, 0.44, 0.55);',
        '  vec3 rimCol = uShellIsDark > 0.5 ? darkRim : lightRim;',
        '  vec3 coreCol = uShellIsDark > 0.5 ? darkCore : lightCore;',
        '  float gain = clamp(uShellOpacity / 0.18, 0.32, 2.25);',
        '  float bodyAlpha = 0.012 + 0.040 * rimSoft;',
        '  float rimWeight = uShellIsDark > 0.5 ? 0.68 : 0.60;',
        '  float sulcusWeight = uShellIsDark > 0.5 ? 0.19 : 0.22;',
        '  float edgeAlpha = rimWeight * rimSharp * aaEdge + sulcusWeight * sulcusLine;',
        '  float maxAlpha = uShellIsDark > 0.5 ? 0.82 : 0.70;',
        '  float alpha = clamp((bodyAlpha + edgeAlpha) * gain, 0.0, maxAlpha);',
        '  vec3 rgb = mix(coreCol, rimCol, clamp(rimSharp * 1.15 + sulcusLine * 0.68, 0.0, 1.0));',
        '  gl_FragColor = vec4(rgb, alpha);',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.NormalBlending,
      side: THREE.FrontSide,
      clipping: true,
    });
    xrayMaterial.opacity = this.referenceShellOptions.opacity;

    const initialMaterial = this.referenceShellOptions.style === 'xray' ? xrayMaterial : material;
    const mesh = new THREE.Mesh(geometry, initialMaterial);
    mesh.name = 'mni152-glass-brain';
    mesh.renderOrder = 5;
    mesh.userData.opacityUniform = opacityUniform;
    mesh.userData.isDarkUniform = isDarkUniform;
    mesh.userData.focusCountUniform = focusCountUniform;
    mesh.userData.focusSpheresUniform = focusSpheresUniform;
    this._referenceShellFrostedMaterial = material;
    this._referenceShellXrayMaterial = xrayMaterial;
    this._referenceShellDepth = depthMesh;
    this.referenceShell = mesh;
    this.scene.add(depthMesh);
    this.scene.add(mesh);
    this._updateAppearance();
    this._updateClipping();
    this.needsRender = true;
  }

  setReferenceShellOptions(options = {}) {
    let contextChanged = false;
    if (Object.prototype.hasOwnProperty.call(options, 'visible')) {
      this.referenceShellOptions.visible = Boolean(options.visible);
    }
    if (Object.prototype.hasOwnProperty.call(options, 'opacity')) {
      const value = Number(options.opacity);
      if (Number.isFinite(value)) {
        this.referenceShellOptions.opacity = THREE.MathUtils.clamp(value, 0, 0.45);
      }
    }
    if (Object.prototype.hasOwnProperty.call(options, 'allowContextShell')) {
      const nextAllow = Boolean(options.allowContextShell);
      contextChanged = nextAllow !== this.referenceShellOptions.allowContextShell;
      this.referenceShellOptions.allowContextShell = nextAllow;
    }
    if (Object.prototype.hasOwnProperty.call(options, 'style')) {
      this.referenceShellOptions.style = options.style === 'xray' ? 'xray' : 'frosted';
    }
    if (contextChanged) {
      this._updateAppearance();
    } else {
      this._updateReferenceShell();
    }
    this._updateClipping();
    this.needsRender = true;
  }

  isGlassContextRevealActive() {
    if (!this.referenceShell || !this.referenceShellOptions?.allowContextShell) return false;
    if (this.nativeVisible || this.surfaceVisible || this.tractVisible) return false;
    if (this.options.colorStyle === 'function' || this.options.isolate) return false;
    const hemispheres = this._effectiveHemisphereDisplay();
    if (hemispheres.gap > 0 || this._effectiveExplode() > 0) return false;
    if (this.coordSphereLayer?.count || this._overlayTractBundleIds?.size) return true;
    const activeIds = this._activeSelectedIds();
    const hasDepthReveal = activeIds.size > 0 && this.isDepthRevealed();
    const hasNetworkReveal = Boolean(this.networkDimOthers && this.networkRegions.size > 0);
    return hasDepthReveal || hasNetworkReveal;
  }

  _updateReferenceShellFocus(shell, contextActive) {
    const countUniform = shell.userData.focusCountUniform;
    const spheresUniform = shell.userData.focusSpheresUniform;
    if (!countUniform || !spheresUniform) return;
    if (!contextActive) {
      countUniform.value = 0;
      return;
    }
    const activeIds = this._activeSelectedIds();
    if (activeIds.size < 1 || activeIds.size > 4) {
      countUniform.value = 0;
      return;
    }
    let count = 0;
    const center = new THREE.Vector3();
    for (const id of activeIds) {
      const mesh = this.regions.get(id);
      if (!mesh?.geometry) continue;
      if (!mesh.geometry.boundingSphere) {
        mesh.geometry.computeBoundingSphere();
      }
      const sphere = mesh.geometry.boundingSphere;
      if (!sphere) continue;
      center.copy(sphere.center).add(mesh.position);
      const radius = Math.max(sphere.radius, 4);
      spheresUniform.value[count].set(center.x, center.y, center.z, radius);
      count += 1;
      if (count >= 4) break;
    }
    countUniform.value = count;
  }

  _updateReferenceShell() {
    const shell = this.referenceShell;
    const depthShell = this._referenceShellDepth;
    if (!shell) return;
    const hemispheres = this._effectiveHemisphereDisplay();
    const separated = hemispheres.gap > 0 || this._effectiveExplode() > 0;
    const explicitActive = Boolean(
      this.referenceShellOptions?.visible &&
      !this.nativeVisible &&
      !this.surfaceVisible &&
      !separated,
    );
    const contextActive = !explicitActive && this.isGlassContextRevealActive();
    const active = explicitActive || contextActive;
    shell.visible = active;
    if (depthShell) {
      depthShell.visible = active;
    }
    if (!active) return;

    const hsl = {};
    (this.background || BACKGROUND).getHSL(hsl);
    const isDark = hsl.l < 0.42;
    const isXray = this.referenceShellOptions?.style === 'xray';
    const nextMaterial = isXray && this._referenceShellXrayMaterial
      ? this._referenceShellXrayMaterial
      : (this._referenceShellFrostedMaterial || shell.material);
    if (shell.material !== nextMaterial) {
      shell.material = nextMaterial;
    }
    if (this._referenceShellFrostedMaterial) {
      this._referenceShellFrostedMaterial.color.set(isDark ? '#c4d6e8' : '#617284');
    } else if (shell.material?.color) {
      shell.material.color.set(isDark ? '#c4d6e8' : '#617284');
    }
    const depthTarget = Number.isFinite(this.options.depthOpacity)
      ? this.options.depthOpacity
      : DEPTH_OPACITY;
    const opacity = explicitActive
      ? this.referenceShellOptions.opacity
      : THREE.MathUtils.clamp(depthTarget, 0.05, 0.45);
    if (depthShell) {
      depthShell.renderOrder = 4;
    }
    shell.renderOrder = 5;
    shell.material.opacity = opacity;
    if (shell.userData.opacityUniform) {
      shell.userData.opacityUniform.value = opacity;
    }
    if (shell.userData.isDarkUniform) {
      shell.userData.isDarkUniform.value = isDark ? 1 : 0;
    }
    this._updateReferenceShellFocus(shell, contextActive && !isXray);
    const planes = [];
    if (this.options.clip < 1) planes.push(this.clipPlane);
    if (hemispheres.mode === 'left') planes.push(this._hemiClipLeft);
    else if (hemispheres.mode === 'right') planes.push(this._hemiClipRight);
    const nextSide = planes.length > 0 ? THREE.DoubleSide : THREE.FrontSide;
    const syncClipAndSide = (mat) => {
      if (!mat) return;
      const prevCount = mat.clippingPlanes?.length || 0;
      const prevSide = mat.side;
      mat.clippingPlanes = planes;
      mat.side = nextSide;
      if (prevCount !== planes.length || prevSide !== nextSide) {
        mat.needsUpdate = true;
      }
    };
    syncClipAndSide(shell.material);
    syncClipAndSide(depthShell?.material);
  }

  _removeReferenceShell() {
    if (this._referenceShellDepth) {
      this.scene.remove(this._referenceShellDepth);
      this._referenceShellDepth.material.dispose();
    }
    if (this.referenceShell) {
      this.scene.remove(this.referenceShell);
      this.referenceShell.geometry.dispose();
    }
    if (this._referenceShellFrostedMaterial) {
      this._referenceShellFrostedMaterial.dispose();
    } else if (this.referenceShell?.material) {
      this.referenceShell.material.dispose();
    }
    if (this._referenceShellXrayMaterial) {
      this._referenceShellXrayMaterial.dispose();
    }
    this._referenceShellDepth = null;
    this._referenceShellFrostedMaterial = null;
    this._referenceShellXrayMaterial = null;
    this.referenceShell = null;
    this._referenceShellBounds = null;
  }

  _activeSelectedIds() {
    if (this.selectedIds && this.selectedIds.size > 0) return this.selectedIds;
    if (this.selected !== null && this.selected !== undefined) return new Set([this.selected]);
    return new Set();
  }

  isDepthRevealed() {
    const activeIds = this._activeSelectedIds();
    if (this.tractVisible && !this.nativeVisible && activeIds.size > 0 && !this.suppressDeepReveal) {
      return true;
    }
    const anyDeepSelected = !this.suppressDeepReveal &&
      [...activeIds].some(sid => this.volume?.deepRegionIds?.has(sid));
    return Boolean(this.options.depthReveal || this.options.searchFocusReveal || anyDeepSelected);
  }

  _updateRegionAppearance(mesh) {
    const id = mesh.userData.regionId;
    const activeIds = this._activeSelectedIds();
    const selected = activeIds.has(id);
    const hasSelection = activeIds.size > 0;
    const heatmap = this.options.colorStyle === 'function';
    const hemispheres = this._effectiveHemisphereDisplay();
    const side = this.regionHemispheres?.get(id);
    const [ox, oy, oz] = this._regionDisplayOffset(id);
    mesh.position.set(ox, oy, oz);
    const baseVisible = !this.nativeVisible &&
      !this.surfaceVisible &&
      hemisphereVisible(side, hemispheres) &&
      (heatmap || !this.options.isolate || !hasSelection || selected);
    const material = mesh.material;
    this._setRegionColorStyle(mesh);
    const revealDepth = this.isDepthRevealed();
    const depthFaded = (!heatmap || this.options.searchFocusReveal) && revealDepth && hasSelection && !selected;
    const familyFaded = !heatmap && this.networkDimOthers && !this.networkRegions.has(id) && !selected;
    const glassContext = this.isGlassContextRevealActive();
    // A shell alone cannot expose deep peaks behind opaque, unselected cortex.
    const overlayContext = glassContext &&
      Boolean(this.coordSphereLayer?.count || this._overlayTractBundleIds?.size);
    const overlayFaded = overlayContext && !selected && !this.networkRegions?.has(id);
    const faded = depthFaded || familyFaded || overlayFaded;
    const hoverGhost = glassContext && faded && this.hovered === id;
    mesh.visible = glassContext && faded ? (baseVisible && hoverGhost) : baseVisible;
    const depthTarget = Number.isFinite(this.options.depthOpacity) ? this.options.depthOpacity : DEPTH_OPACITY;
    const fadeOpacity = hoverGhost
      ? 0.42
      : (familyFaded ? Math.min(depthTarget, 0.11) : depthTarget);
    material.opacity = faded ? Math.min(this.options.opacity, fadeOpacity) : this.options.opacity;
    material.roughness = faded ? 0.46 : 0.74;
    const style = normalizeColorStyle(this.options.colorStyle);
    const flatLit = !heatmap && (selected || (!this.networkColors && !this.networkDimOthers && this.networkRegions?.has(id))) && (style === 'ivory' || style === 'soft');
    if (material.emissive) {
      material.emissive.set(flatLit || hoverGhost ? getSelectionColor() : 0x000000);
      material.emissiveIntensity = hoverGhost
        ? 0.22
        : (flatLit ? (revealDepth && selected ? 0.16 : 0.07) : 0);
    }
    material.transparent = material.opacity < 1;
    material.depthWrite = !material.transparent;
    material.wireframe = Boolean(this.options.wireframe);
    if (this.options.clip < 1 && (ox || oy || oz)) {
      const plane = mesh.userData.hemisphereClipPlane || (mesh.userData.hemisphereClipPlane = this.clipPlane.clone());
      plane.copy(this.clipPlane);
      plane.constant -= plane.normal.x * ox + plane.normal.y * oy + plane.normal.z * oz;
      material.clippingPlanes = [plane];
    } else {
      material.clippingPlanes = this.options.clip < 1 ? [this.clipPlane] : [];
    }
    mesh.renderOrder = selected
      ? 2
      : (hoverGhost ? 0 : (this.networkDimOthers && this.networkRegions.has(id) ? 2 : 0));
    material.needsUpdate = true;
  }

  _setRegionColorStyle(mesh) {
    const id = mesh.userData.regionId, { material } = mesh;
    const style = normalizeColorStyle(this.options.colorStyle);
    const isSelected = this._activeSelectedIds().has(id);
    regionDisplayColor(material.color, this.colors.get(id), style, {
      selected: isSelected || (!this.networkColors && !this.networkDimOthers && this.networkRegions?.has(id)),
      networkColor: isSelected ? null : this.networkColors?.get(id) || null,
      hovered: this.hovered === id,
      heat: this.functionColors?.get(id)
    });
    setConcavityStyle(material, style);
  }

  _viewFrame(view, preserveDirection, fromRegion) {
    const display=this.displayBounds, bounds=display&&!display.isEmpty()?display:this.bounds;
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getBoundingSphere(new THREE.Sphere()).radius, 1);
    const aspect = Math.max(this.camera.aspect, 0.3);
    const verticalFov = THREE.MathUtils.degToRad(this.camera.fov);
    const savedDirection=preserveDirection?this.camera.position.clone().sub(this.controls.target):null;
    // A tiny anterior offset keeps the two polar views stable with Z as camera-up.
    const pole = view === 'top' || view === 'bottom';
    const direction = fromRegion || (savedDirection&&savedDirection.lengthSq()>1e-12 ? savedDirection.toArray() :
      pole ? [0, 0.0001, VIEW_AXES[view][2]] : VIEW_AXES[view] || [-1.15, 1.6, 1.05]);
    const dir=new THREE.Vector3(...direction).normalize();
    if (Math.hypot(dir.x,dir.y)<1e-5) { dir.y=0.0001; dir.normalize(); }
    const right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,0,1),dir).normalize(),up=new THREE.Vector3().crossVectors(dir,right).normalize();
    let distance=radius;
    for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
      const corner=new THREE.Vector3(x,y,z).sub(center),depth=corner.dot(dir);
      distance=Math.max(distance,depth+Math.abs(corner.dot(up))/Math.tan(verticalFov/2),depth+Math.abs(corner.dot(right))/(Math.tan(verticalFov/2)*aspect));
    }
    const hemisphereSettings=this._effectiveHemisphereDisplay();
    distance *= this.nativeVisible || hemisphereSettings.mode!=='both' || hemisphereSettings.gap>0 || this._effectiveExplode()>0 ? 1.045 : 1.025;
    return { center, direction: dir, distance, radius };
  }

  resetView(view, { preserveDirection = false } = {}) {
    this._applyViewFrame(this._viewFrame(view, preserveDirection));
  }

  _applyViewFrame(frame) {
    this._viewMotion = null;
    this._setViewLimits(frame);
    this.controls.target.copy(frame.center);
    this.camera.position.copy(frame.center).addScaledVector(frame.direction, frame.distance);
    this.controls.update();
    this.needsRender = true;
  }

  _setViewLimits({ distance, radius }) {
    this.camera.up.set(0, 0, 1);
    this.camera.near = Math.max(radius / 10000, 0.001);
    this.camera.far = Math.max(distance + radius * 20, 1000);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = radius * 0.08;
    this.controls.maxDistance = radius * 20;
  }

  alignView(view) {
    if (!Object.hasOwn(VIEW_AXES, view)) return;
    this._flyTo(this._viewFrame(view, false));
  }

  focusRegion(id, point) {
    const display = this.displayBounds;
    const bounds = display && !display.isEmpty() ? display : this.bounds;
    const direction = new THREE.Vector3().fromArray(this.getDisplayPoint(id, point)).sub(bounds.getCenter(new THREE.Vector3()));
    if (direction.lengthSq() < 1e-6) return;
    this._flyTo(this._viewFrame(undefined, false, direction.toArray()));
  }

  _flyTo(end) {
    if (this.container.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this._applyViewFrame(end);
      return;
    }
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = damping;
    const target = this.controls.target.clone();
    const direction = this.camera.position.clone().sub(target);
    const distance = direction.length();
    direction.normalize();
    this._setViewLimits(end);
    this._viewMotion = { start: performance.now(), target, direction, distance, end,
      rotation: new THREE.Quaternion().setFromUnitVectors(direction, end.direction), step: new THREE.Quaternion() };
  }

  _advanceView(time) {
    const motion = this._viewMotion;
    if (!motion) return;
    const t = THREE.MathUtils.clamp((time - motion.start) / 340, 0, 1);
    const eased = t * t * (3 - 2 * t);
    const { end } = motion;
    this.controls.target.copy(motion.target).lerp(end.center, eased);
    motion.step.identity().slerp(motion.rotation, eased);
    this.camera.position.copy(motion.direction).applyQuaternion(motion.step)
      .multiplyScalar(THREE.MathUtils.lerp(motion.distance, end.distance, eased)).add(this.controls.target);
    if (t === 1) this._viewMotion = null;
    this.needsRender = true;
  }

  resize() {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const oldAspect=this.camera.aspect;
    this.camera.aspect = width / height;
    if(oldAspect>0){
      // Compensate when the narrower field of view limits a fitted model.
      const factor=Math.min(1,oldAspect)/Math.min(1,this.camera.aspect);
      this.camera.position.sub(this.controls.target).multiplyScalar(factor).add(this.controls.target);
      if (oldAspect !== this.camera.aspect) this._viewMotion = null;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.tractLayer?.setViewport(this.renderer.domElement.height, this.camera.fov);
    this.overlayTractLayer?.setViewport(this.renderer.domElement.height, this.camera.fov);
    this.needsRender=true;
  }

  _pick(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.coordSphereLayer?.group.visible && !this.nativeVisible && !this.tractVisible) {
      const peak = this.coordSphereLayer.pick(this.raycaster);
      if (peak) return { kind: 'coord-point', ...peak };
    }
    if(this.nativeVisible&&this.nativeLayer)return this.nativeLayer.pick(this.raycaster);
    if(this.tractVisible&&this.tractLayer)return this.tractLayer.pick(this.raycaster);
    this.roiGroup?.updateMatrixWorld(true);this.surface?.updateMatrixWorld(true);
    const hemispheres = this._effectiveHemisphereDisplay();
    const glassContext = this.isGlassContextRevealActive();
    const meshes = this.surfaceVisible && this.surface
      ? [this.surface]
      : [...this.regions.values()].filter(mesh => {
          if (mesh.visible) return true;
          if (!glassContext) return false;
          const side = this.regionHemispheres?.get(mesh.userData.regionId);
          return hemisphereVisible(side, hemispheres);
        });
    const hits = this.raycaster.intersectObjects(meshes, false);
    const activeIds = this._activeSelectedIds();
    const preferDeepSelection = !this.surfaceVisible && this.options.colorStyle !== 'function' &&
      [...activeIds].some(sid => this.volume?.deepRegionIds?.has(sid));
    let outerHit = null;
    for (const hit of hits) {
      const point=hit.object===this.surface?hit.point.clone():hit.object.worldToLocal(hit.point.clone());
      if (this.options.clip < 1 && this.clipPlane.distanceToPoint(point) < 0) continue;
      const id = hit.object === this.surface ? this.surface.userData.faceLabels[Math.floor(hit.face.a / 3)] : hit.object.userData.regionId;
      if (!id) continue;
      const result = { id, point, displayPoint:hit.point.clone() };
      if (!preferDeepSelection || activeIds.has(id)) return result;
      outerHit ??= result;
    }
    return outerHit;
  }

  _sampleWorld(point, allowMutatingPoint = false) {
    if (!this.volume || !this.inverseAffine) return 0;
    const v = (allowMutatingPoint ? point : point.clone()).applyMatrix4(this.inverseAffine);
    const x = Math.round(v.x), y = Math.round(v.y), z = Math.round(v.z);
    const [nx, ny, nz] = this.volume.dims;
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return 0;
    return this.volume.data[x + nx * (y + ny * z)] || 0;
  }

  /** No registration is performed. Local PLY/OBJ/STL vertices are world mm. */
  async setSurface(file, volume = this.volume) {
    if (!volume) throw new Error('请先载入图谱，再载入表面模板。');
    const buffer = await file.arrayBuffer();
    const ext = file.name.toLowerCase().split('.').pop();
    const sourceGeometries = [];
    if (ext === 'ply') sourceGeometries.push(new PLYLoader().parse(buffer));
    else if (ext === 'stl') sourceGeometries.push(new STLLoader().parse(buffer));
    else if (ext === 'obj') {
      const object = new OBJLoader().parse(new TextDecoder().decode(buffer));
      object.updateMatrixWorld(true);
      object.traverse(child => {
        if (child.isMesh) sourceGeometries.push(child.geometry.clone().applyMatrix4(child.matrixWorld));
      });
    } else throw new Error('表面模板支持 .ply、.obj 和 .stl 文件。');
    if (!sourceGeometries.length) throw new Error('该文件中没有找到三角形表面。');
    let triangleCount = 0;
    for (const geometry of sourceGeometries) triangleCount += (geometry.index?.count || geometry.getAttribute('position')?.count || 0) / 3;
    if (triangleCount > 1500000) {
      sourceGeometries.forEach(geometry => geometry.dispose());
      throw new Error('表面超过 150 万个三角形。请先减少三角形数量，再导入。');
    }
    const positions = new Float32Array(Math.floor(triangleCount) * 9);
    let offset = 0;
    for (const geometry of sourceGeometries) {
      const attribute = geometry.getAttribute('position');
      const count = geometry.index?.count || attribute.count;
      for (let i = 0; i < count; i++) {
        const index = geometry.index ? geometry.index.getX(i) : i;
        positions[offset++] = attribute.getX(index);
        positions[offset++] = attribute.getY(index);
        positions[offset++] = attribute.getZ(index);
      }
      geometry.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
    const faceLabels = new Int32Array(positions.length / 9);
    const point = new THREE.Vector3();
    let nonzero = 0;
    for (let face = 0; face < faceLabels.length; face++) {
      const start = face * 9;
      const labels = [];
      for (let vertex = 0; vertex < 3; vertex++) labels.push(this._sampleWorld(point.fromArray(positions, start + vertex * 3)));
      let label = labels[0] === labels[1] || labels[0] === labels[2] ? labels[0] : labels[1] === labels[2] ? labels[1] : 0;
      if (labels[0] !== labels[1] && labels[0] !== labels[2] && labels[1] !== labels[2]) {
        point.set((positions[start] + positions[start + 3] + positions[start + 6]) / 3,
          (positions[start + 1] + positions[start + 4] + positions[start + 7]) / 3,
          (positions[start + 2] + positions[start + 5] + positions[start + 8]) / 3);
        label = this._sampleWorld(point);
      }
      faceLabels[face] = label;
      if (label !== 0) nonzero++;
    }
    if (!nonzero) {
      geometry.dispose();
      throw new Error('表面未采样到任何图谱脑区。请确认表面和图谱使用相同的世界毫米坐标；本工具不会自动配准。');
    }
    const source = new THREE.BufferGeometry();
    source.setAttribute('position', geometry.getAttribute('position'));
    const welded = mergeVertices(source, 0.0001);
    source.dispose();
    welded.computeVertexNormals();
    const concavity = meshConcavity(welded.getAttribute('position').array, welded.index.array);
    welded.setAttribute('concavity', new THREE.BufferAttribute(concavity, 1, true));
    const smooth = welded.toNonIndexed();
    geometry.setAttribute('normal', smooth.getAttribute('normal'));
    geometry.setAttribute('concavity', smooth.getAttribute('concavity'));
    welded.dispose();
    smooth.dispose();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.FrontSide, clippingPlanes: this.options.clip < 1 ? [this.clipPlane] : [], transparent: true });
    attachConcavityShading(material);
    this._removeSurface();
    this.surface = new THREE.Mesh(geometry, material);
    this.surface.userData.faceLabels = faceLabels;
    this.surface.userData.originalNormals=geometry.getAttribute('normal').array.slice();
    this.scene.add(this.surface);
    this.setSurfaceVisible(true);
    return { triangles: faceLabels.length, labeledTriangles: nonzero, coverage: nonzero / faceLabels.length };
  }

  setSurfaceVisible(visible) {
    const changed=this.surfaceVisible!==Boolean(visible&&this.surface);
    if (changed) this.setHovered(null);
    this.surfaceVisible = Boolean(visible && this.surface);
    if (this.surface) this.surface.visible = this.surfaceVisible;
    this._updateAppearance();
    if(changed)this._refitHemisphereView();
  }

  _updateSurfaceAppearance() {
    if (!this.surface) return;
    this.surface.visible=this.surfaceVisible&&!this.nativeVisible;
    if (!this.surface.visible) return;
    const geometry = this.surface.geometry;
    const labels = this.surface.userData.faceLabels;
    this._paintExternalColors();
    const activeIds = this._activeSelectedIds();
    const isolate = this.options.isolate && activeIds.size > 0 && this.options.colorStyle !== 'function';
    const selectedKey = isolate ? [...activeIds].sort((a, b) => a - b).join(',') : 'all';
    const indexState = `${selectedKey}|${this.options.flipFaces}`;
    if (this.surface.userData.indexState !== indexState) {
      if (isolate || this.options.flipFaces) {
        const activeIndices = [];
        for (let face = 0; face < labels.length; face++) {
          if (isolate && !activeIds.has(labels[face])) continue;
          activeIndices.push(face * 3, face * 3 + (this.options.flipFaces ? 2 : 1), face * 3 + (this.options.flipFaces ? 1 : 2));
        }
        geometry.setIndex(activeIndices);
      } else geometry.setIndex(null);
      this.surface.userData.indexState = indexState;
    }
    if(this.surface.userData.flippedFaces!==this.options.flipFaces){
      const normals=geometry.getAttribute('normal'),original=this.surface.userData.originalNormals,sign=this.options.flipFaces?-1:1;
      for(let i=0;i<original.length;i++)normals.array[i]=original[i]*sign;
      normals.needsUpdate=true;this.surface.userData.flippedFaces=this.options.flipFaces;
    }
    this.surface.material.opacity = this.options.opacity;
    this.surface.material.transparent = this.options.opacity < 1;
    this.surface.material.wireframe = Boolean(this.options.wireframe);
    this.surface.material.clippingPlanes = this.options.clip < 1 ? [this.clipPlane] : [];
    this.surface.material.needsUpdate = true;
  }

  _paintExternalColors(changedIds) {
    const style = normalizeColorStyle(this.options.colorStyle);
    paintFaceColors(this.surface.geometry.getAttribute('color'), this.surface.userData.faceLabels, this.colors, {
      style, selected: this.selected, selectedIds: this._activeSelectedIds(), network: this.networkRegions, networkColors: this.networkColors,
      hovered: this.hovered, background: this.background, functionColors: this.functionColors
    }, changedIds);
    setConcavityStyle(this.surface.material, style);
  }

  _removeSurface() {
    if (this.surface) {
      this.scene.remove(this.surface);
      this.surface.geometry.dispose();
      this.surface.material.dispose();
    }
    this.surface = null;
    this.surfaceVisible = false;
  }

  exportSelected() {
    if (this.nativeVisible) return this.nativeLayer?.exportSelected() || '';
    if (this.tractVisible) return this.tractLayer?.exportSelected() || '';
    const ids = [...this._activeSelectedIds()];
    const meshes = ids.map(id => [id, this.regions.get(id)]).filter(([, mesh]) => Boolean(mesh));
    if (!meshes.length) return '';
    const first = meshes[0][1];
    const headerId = ids.join(',');
    const lines = [
      `# 3D_brain region ${headerId}; world RAS coordinates in mm`,
      `# Display smoothing level: ${first.userData.smoothingLevel ?? 0}; original voxel labels are unchanged`,
      `# Reversed triangle winding: ${first.userData.flippedFaces}; coordinates are not mirrored`,
    ];
    let vertexOffset = 1;
    for (const [id, mesh] of meshes) {
      const position = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.index;
      lines.push(`o region_${id}`);
      for (let i = 0; i < position.count; i++) {
        lines.push(`v ${position.getX(i)} ${position.getY(i)} ${position.getZ(i)}`);
      }
      if (index) {
        for (let i = 0; i < index.count; i += 3) {
          lines.push(`f ${index.getX(i) + vertexOffset} ${index.getX(i + 1) + vertexOffset} ${index.getX(i + 2) + vertexOffset}`);
        }
      } else {
        for (let i = 0; i < position.count; i += 3) {
          lines.push(`f ${i + vertexOffset} ${i + 1 + vertexOffset} ${i + 2 + vertexOffset}`);
        }
      }
      vertexOffset += position.count;
    }
    return lines.join('\n') + '\n';
  }

  getViewState() {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      zoom: this.camera.zoom,
    };
  }

  applyViewState(state) {
    if (!finiteTriple(state?.position) || !finiteTriple(state?.target)) return false;
    this._viewMotion = null;
    this.camera.position.fromArray(state.position);
    this.controls.target.fromArray(state.target);
    if (Number.isFinite(state.zoom) && state.zoom > 0) this.camera.zoom = state.zoom;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.needsRender = true;
    return true;
  }

  captureView({
    direction,
    up = [0, 0, 1],
    width = 1000,
    height = 760,
    transparent = true,
    backgroundColor = null,
    padding = 1.06,
    hemisphereMode = null,
    sharedRadius = null,
  } = {}) {
    const { renderer, scene, coordinateMarker: marker, hemisphereDisplay } = this;
    const display = this.displayBounds;
    // Use full atlas bounds for side overrides, even if the live view is split or unilateral.
    const bounds = hemisphereMode || !display || display.isEmpty() ? this.bounds : display;
    const camera = captureCameraFor(
      bounds, this.camera.fov, width / height, direction, up, padding, sharedRadius,
    );
    const size = renderer.getSize(new THREE.Vector2());
    const ratio = renderer.getPixelRatio();
    const background = scene.background;
    const clearColor = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    const needsRender = this.needsRender;
    const viewports = [this.tractLayer, this.overlayTractLayer].filter(Boolean).map(layer => ({
      layer,
      height: layer._viewportHeight,
      fov: THREE.MathUtils.radToDeg(2 * Math.atan(layer._tanHalfFov)),
    }));
    const markerState = marker && {
      visible: marker.visible,
      position: marker.position.clone(),
      quaternion: marker.quaternion.clone(),
      scale: marker.scale.clone(),
    };
    try {
      if (hemisphereMode) {
        this._applyHemisphereDisplay(normalizeHemisphereDisplay({ mode: hemisphereMode, gap: 0 }));
      }
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      for (const { layer } of viewports) layer.setViewport(height, camera.fov);
      if (marker?.visible) this._updateCoordinateMarker(camera, height);
      scene.background = transparent ? null : new THREE.Color(backgroundColor || this.background);
      renderer.setClearColor(scene.background ?? 0x000000, transparent ? 0 : 1);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
      const canvas = renderer.domElement.ownerDocument.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
      return canvas;
    } finally {
      renderer.setPixelRatio(ratio);
      renderer.setSize(size.x, size.y, false);
      scene.background = background;
      renderer.setClearColor(clearColor, clearAlpha);
      if (hemisphereMode) this._applyHemisphereDisplay(hemisphereDisplay);
      for (const viewport of viewports) {
        viewport.layer.setViewport(viewport.height, viewport.fov);
      }
      if (marker) {
        marker.visible = markerState.visible;
        marker.position.copy(markerState.position);
        marker.quaternion.copy(markerState.quaternion);
        marker.scale.copy(markerState.scale);
      }
      this.needsRender = needsRender;
      renderer.render(scene, this.camera);
    }
  }

  screenshot() {
    this._updateCoordinateMarker();
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener('pointerdown', this._onWindowPointerDownCapture, true);
    window.removeEventListener('pointerup', this._onWindowPointerEnd);
    window.removeEventListener('pointercancel', this._onWindowPointerEnd);
    window.removeEventListener('blur', this._onWindowBlur);
    cancelAnimationFrame(this.animationFrame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.clearOverlayTracts({ dispose: true });
    this.coordSphereLayer.dispose();
    this.clearRegions();
    this._removeTractLayer();
    this._removeReferenceShell();
    if (this.coordinateMarker) {
      for (const mesh of this.coordinateMarker.children) { mesh.geometry.dispose(); mesh.material.dispose(); }
      this.coordinateMarker.removeFromParent();
      this.coordinateMarker = null;
    }
    this.nativeLayer?.dispose();this.nativeLayer=null;
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
