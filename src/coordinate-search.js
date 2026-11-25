import { locationCandidates } from './location-candidates.js';
import { volumeLayerLabels, worldToVoxel } from './volume.js';

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const numericField = /^(?:[+\-\d.]+(?:e[+\-\d]*)?|[+-]?(?:NaN|Infinity))$/i;
const mniPrefix = /^MNI152(?=$|[\s:(])\s*:?\s*/i;

/** Name search stays available for ordinary names and bare numeric label IDs. */
export function parseCoordinateQuery(value) {
  if (typeof value !== 'string') return { kind: 'name' };
  const query = value.normalize('NFKC').replaceAll('−', '-').trim();
  if (!query) return { kind: 'name' };

  const explicitMni = mniPrefix.test(query);
  const payload = query.replace(mniPrefix, '').trim();
  const body = payload.startsWith('(') && payload.endsWith(')') ? payload.slice(1, -1).trim() : payload;
  const fields = body.includes(',') ? body.split(',').map(field => field.trim()) : body.split(/\s+/);
  if (fields.length === 3 && fields.every(field => decimal.test(field))) {
    const point = fields.map(Number);
    return point.every(Number.isFinite) ? { kind: 'coordinate', point } : { kind: 'invalid' };
  }

  const numericParts = payload.split(/[\s,;()]+/).filter(Boolean);
  const hasCoordinateSeparators = numericParts.length > 1 || /[(),;]/.test(payload);
  const resemblesCoordinate = hasCoordinateSeparators && numericParts.every(field => numericField.test(field));
  const malformedCommaTriple = fields.length >= 3 && body.includes(',') && numericField.test(fields[0]);
  return { kind: explicitMni || resemblesCoordinate || malformedCommaTriple ? 'invalid' : 'name' };
}

/** Sample the original voxel volume once the caller has verified its reference space. */
export function sampleCoordinateLabels(volume, point) {
  if (!volume?.inverseAffine || !Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return null;
  const position = worldToVoxel(volume, point);
  if (!position.every((axis, index) => axis >= -0.5 && axis < volume.dims[index] - 0.5)) return null;

  const voxel = position.map(axis => Math.round(axis) + 0);
  const [x, y, z] = voxel;
  const [nx, ny] = volume.dims;
  const index = x + nx * (y + ny * z);
  return { point: [...point], voxel, id: volume.data[index] || null, ids: volumeLayerLabels(volume, index) };
}

export function lookupCoordinate(volume, point) {
  const located = sampleCoordinateLabels(volume, point);
  return located && { ...located, candidates: locationCandidates(volume, point) };
}
