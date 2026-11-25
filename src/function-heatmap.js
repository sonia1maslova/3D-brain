import { positiveAssociations } from './region-analysis.js';

export const FUNCTION_ALPHA = 0.05;
const HEAT_STOPS = [[255, 237, 217], [230, 143, 43], [154, 34, 28]];
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Index the active atlas's existing ROI results and preserve the evidence rows. */
export function buildFunctionIndex(regions, modelFor) {
  const definitions = new Map();
  const matches = new Map();
  let maximum = 0;

  for (const region of regions) {
    const rankings = modelFor(region)?.functional?.rankings;
    if (!Array.isArray(rankings)) continue;
    const terms = rankings.filter(row => typeof row?.concept_id === 'string' && row.concept_id.trim() &&
      typeof row.concept_name === 'string' && row.concept_name.trim());
    for (const term of terms) {
      const id = term.concept_id;
      if (definitions.has(id)) continue;
      definitions.set(id, { id, name: term.concept_name, nameZh: term.name_zh || '' });
      matches.set(id, []);
    }
    for (const stats of positiveAssociations(terms, { alpha: FUNCTION_ALPHA, limit: Infinity })) {
      matches.get(stats.concept_id).push({ id: region.id, stats });
      maximum = Math.max(maximum, stats.z_association_raw);
    }
  }

  for (const rows of matches.values()) {
    rows.sort((a, b) => b.stats.z_association_raw - a.stats.z_association_raw || a.id - b.id);
  }
  const concepts = [...definitions.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'))
    .map(concept => ({ ...concept, hits: matches.get(concept.id).length }));
  return { concepts, matches, zMax: Math.max(1, Math.ceil(maximum)) };
}

export function filterFunctionConcepts(concepts, query) {
  const normalized = normalize(query);
  if (!normalized) return concepts;
  const words = normalized.split(' ');
  return concepts.filter(concept => {
    const names = normalize(`${concept.name} ${concept.nameZh} ${concept.id}`);
    return words.every(word => names.includes(word));
  });
}

/** Sample the same continuous sRGB ramp for a parcel and its colorbar. */
export function heatColor(z, zMax) {
  const fraction = Number.isFinite(z) && Number.isFinite(zMax) && zMax > 0 ? Math.min(1, Math.max(0, z / zMax)) : 0;
  const position = fraction * (HEAT_STOPS.length - 1);
  const start = Math.min(Math.floor(position), HEAT_STOPS.length - 2);
  const between = position - start;
  const color = HEAT_STOPS[start].map((value, channel) =>
    Math.round(value + between * (HEAT_STOPS[start + 1][channel] - value)).toString(16).padStart(2, '0'));
  return '#' + color.join('');
}
