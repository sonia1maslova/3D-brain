import * as THREE from 'three';
import {
  hemisphereOffset,
  hemisphereVisible,
  normalizeHemisphereDisplay,
} from './hemisphere-layout.js';

function radiusFor(stat) {
  if (!Number.isFinite(stat)) return 3.2;
  const magnitude = Math.min(Math.abs(stat), 25);
  return THREE.MathUtils.clamp(2.2 + Math.sqrt(magnitude) * 0.78, 2.2, 6);
}

function colorFor(stat) {
  if (!Number.isFinite(stat) || stat === 0) return '#0f8b8d';
  return stat > 0 ? '#c84b31' : '#2b6cb0';
}

function sideFor(x) {
  if (x < 0) return 'left';
  if (x > 0) return 'right';
  return null;
}

/** Peak coordinates stay in MNI millimetres even when the hemispheres move apart. */
export class CoordSphereLayer {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'coord-sphere-layer';
    this.geometry = new THREE.SphereGeometry(1, 24, 18);
    this.halo = new THREE.Mesh(
      new THREE.RingGeometry(1.16, 1.38, 64),
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.halo.renderOrder = 7;
    this.halo.onBeforeRender = (renderer, scene, camera) => {
      this.halo.quaternion.copy(camera.quaternion);
      this.halo.updateMatrixWorld();
    };
    this.display = normalizeHemisphereDisplay();
    this.selectedId = null;
    this.spheres = [];
    this.clipPlane = null;
  }

  get count() {
    return this.spheres.length;
  }

  getPoints() {
    return this.spheres.map(mesh => mesh.userData.point);
  }

  setPoints(points = []) {
    this.halo.removeFromParent();
    for (const mesh of this.spheres) mesh.material.dispose();
    this.group.clear();
    this.spheres = points.map(point => {
      const color = colorFor(point.stat);
      const material = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        roughness: 0.48,
        depthTest: true,
        depthWrite: true,
      });
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.renderOrder = 6;
      mesh.userData = { point, radius: radiusFor(point.stat), side: sideFor(point.xyz[0]) };
      this.group.add(mesh);
      return mesh;
    });
    this.setHemisphereDisplay(this.display);
    this.setSelectedId(this.selectedId);
  }

  setSelectedId(id = null) {
    this.selectedId = id;
    this.halo.removeFromParent();
    for (const mesh of this.spheres) {
      const selected = id !== null && mesh.userData.point.id === id;
      mesh.scale.setScalar(mesh.userData.radius * (selected ? 1.18 : 1));
      mesh.material.emissiveIntensity = selected ? 0.42 : 0;
      if (selected) {
        mesh.add(this.halo);
        this.halo.material.clippingPlanes = mesh.material.clippingPlanes;
      }
    }
  }

  setVisible(visible) {
    this.group.visible = Boolean(visible);
  }

  setClipPlane(clipPlane, enabled) {
    this.clipPlane = enabled ? clipPlane : null;
    for (const mesh of this.spheres) {
      // Translate the cut with each hemisphere, as for ROI meshes.
      const planes = [];
      if (this.clipPlane) {
        const offset = hemisphereOffset(mesh.userData.side, this.display);
        const plane = this.clipPlane.clone();
        plane.constant -= plane.normal.x * offset;
        planes.push(plane);
      }
      mesh.material.clippingPlanes = planes;
      if (this.halo.parent === mesh) this.halo.material.clippingPlanes = planes;
    }
  }

  setHemisphereDisplay(display) {
    this.display = normalizeHemisphereDisplay(display);
    for (const mesh of this.spheres) {
      const { side, point } = mesh.userData;
      mesh.visible = !side || hemisphereVisible(side, this.display);
      mesh.position.fromArray(point.xyz);
      mesh.position.x += hemisphereOffset(side, this.display);
    }
    this.setClipPlane(this.clipPlane, Boolean(this.clipPlane));
  }

  pick(raycaster) {
    if (!this.group.visible || !this.count) return null;
    this.group.updateMatrixWorld(true);
    const hits = raycaster.intersectObjects(this.spheres.filter(mesh => mesh.visible), false);
    for (const hit of hits) {
      const plane = hit.object.material.clippingPlanes[0];
      if (plane && plane.distanceToPoint(hit.point) < 0) continue;
      const point = hit.object.userData.point;
      return { pointId: point.id, xyz: [...point.xyz], point };
    }
    return null;
  }

  dispose() {
    this.setPoints();
    this.geometry.dispose();
    this.halo.geometry.dispose();
    this.halo.material.dispose();
    this.group.removeFromParent();
  }
}
