import { worldToVoxel, voxelToWorld, volumeLayerLabels } from './volume.js';

/** Local label candidates around the original click, never functional associations.
 * Distances are to sampled voxel centres, not to the anatomical surface.
 */
export function locationCandidates(volume, world, { hitId = null, voxelRadius = 3, limit = 6 } = {}) {
  if (!volume || !Array.isArray(world) || world.length !== 3 || !world.every(Number.isFinite)) return [];
  const ids = new Set(volume.regions.map(region => region.id));
  const centre = worldToVoxel(volume, world).map(Math.round), dims = volume.dims;
  const radius = Math.max(0, Math.min(5, Math.trunc(voxelRadius))), found = new Map();
  const inside = centre.every((value, axis) => value >= 0 && value < dims[axis]);
  const atPoint = new Set(inside ? volumeLayerLabels(volume, centre[0] + dims[0] * (centre[1] + dims[1] * centre[2])) : []);
  for (let z = Math.max(0, centre[2] - radius); z <= Math.min(dims[2] - 1, centre[2] + radius); z++) {
    for (let y = Math.max(0, centre[1] - radius); y <= Math.min(dims[1] - 1, centre[1] + radius); y++) {
      for (let x = Math.max(0, centre[0] - radius); x <= Math.min(dims[0] - 1, centre[0] + radius); x++) {
        const present = volumeLayerLabels(volume, x + dims[0] * (y + dims[1] * z));
        if (!present.length) continue;
        const point = voxelToWorld(volume, [x, y, z]);
        const distanceMM = Math.hypot(...point.map((value, axis) => value - world[axis]));
        for (const id of present) if (!found.has(id) || distanceMM < found.get(id).distanceMM) found.set(id, { id, distanceMM, point });
      }
    }
  }
  // A smoothed surface hit can lie beyond the local label search window.
  // Preserve its true mesh label, without fabricating a zero distance.
  if (ids.has(hitId) && !found.has(hitId)) found.set(hitId, { id: hitId, distanceMM: null, point: [...world] });
  return [...found.values()].map(candidate => ({ ...candidate,
    relation: candidate.id === hitId ? 'hit' : atPoint.has(candidate.id) ? 'contains' : 'nearby',
  })).sort((a, b) => {
    const rank = value => value.relation === 'hit' ? 0 : value.relation === 'contains' ? 1 : 2;
    return rank(a) - rank(b) || (a.distanceMM ?? Infinity) - (b.distanceMM ?? Infinity) || a.id - b.id;
  }).slice(0, Math.max(0, Math.trunc(limit)));
}
