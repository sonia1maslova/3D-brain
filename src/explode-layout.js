/** Display-only radial exploded-view layout. Never modifies source voxels, coordinates, or analysis identity. */
export const EXPLODE_PRESET = 0.45;

export function normalizeExplodeFactor(value = 0) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) throw Error('脑区拆解间距必须是有限数值。');
  return Math.max(0, Math.min(1, n));
}

export function computeExplodeAnchors(regions = [], toWorld = p => p) {
  const centers = new Map();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const region of regions || []) {
    if (!region || !Array.isArray(region.center) || region.center.length !== 3) continue;
    const id = Number(region.id);
    if (!Number.isSafeInteger(id) || id === 0) continue;
    const world = toWorld(region.center);
    if (!Array.isArray(world) || world.length !== 3 || world.some(v => !Number.isFinite(v))) continue;
    const pt = [Number(world[0]), Number(world[1]), Number(world[2])];
    centers.set(id, pt);
    for (let axis = 0; axis < 3; axis++) {
      if (pt[axis] < min[axis]) min[axis] = pt[axis];
      if (pt[axis] > max[axis]) max[axis] = pt[axis];
    }
  }
  const origin = centers.size
    ? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
    : [0, 0, 0];
  return { origin, centers };
}

/**
 * Uniform affine expansion of region centroids around the whole-brain origin:
 *   p'_i - p'_j = (1 + factor) * (p_i - p_j)
 * Preserves the recognizable 3D silhouette of the brain while opening clean gaps
 * between every pair of adjacent cortical and subcortical parcels without collisions.
 */
export function explodeOffset(id, factor, anchors) {
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0 || !anchors?.centers) return [0, 0, 0];
  const center = anchors.centers.get(Number(id));
  if (!center) return [0, 0, 0];
  const origin = anchors.origin || [0, 0, 0];
  return [
    (center[0] - origin[0]) * f,
    (center[1] - origin[1]) * f,
    (center[2] - origin[2]) * f,
  ];
}
