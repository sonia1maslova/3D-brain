export function createNomenclatureStore({ url = 'nomenclature/brain-nomenclature.json' } = {}) {
  let data = null, pending = null;
  return {
    get data() { return data; },
    load() {
      if (!/^https?:$/.test(globalThis.location?.protocol)) return Promise.resolve(null);
      if (data) return Promise.resolve(data);
      if (!pending) pending = Promise.resolve().then(async () => {
        for (const delay of [0, 250, 600]) {
          if (delay) await new Promise(resolve => setTimeout(resolve, delay));
          try {
            const response = await fetch(url);
            if (!response.ok) continue;
            const json = await response.json();
            if (json?.schema_version === 1 && json.atlases && Array.isArray(json.uberon) && Array.isArray(json.neuroquery)) {
              data = json;
              break;
            }
          } catch { /* Retry temporary network or decoding failures. */ }
        }
        return data;
      }).catch(() => null).finally(() => { pending = null; });
      return pending;
    },
  };
}

const normalize = value => String(value || '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(?:brodmann area|ba)\s*(\d+)/g, 'ba$1').trim();
const sideWords = /\b(left|lh|right|rh)(?: hemisphere)?\b|([左右])(?:半球|侧)?/gu;
const validMni = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const unique = items => [...new Set(items.filter(Boolean))];
const indexCache = new WeakMap();
function fields(values) {
  return unique(values).map(text => ({ text, normalized: normalize(text) }));
}

function buildIndex(data) {
  if (indexCache.has(data)) return indexCache.get(data);
  const parcels = new Map(), concepts = new Map(), byUberon = new Map(), synonyms = new Map();
  for (const [atlasId, rows] of Object.entries(data.atlases || {})) {
    for (const r of rows) {
      const parcel = { atlasId, id: r.id, sourceName: r.source_name, nameZh: r.name_zh, nameEn: r.name_en, hemisphere: r.hemisphere, mni: r.mni };
      parcels.set(atlasId + ':' + r.id, { parcel, fields: fields([r.source_name, r.name_en, r.name_zh, ...(r.aliases || [])]) });
    }
  }
  for (const u of data.uberon || []) {
    const key = normalize(u.en);
    concepts.set(key, { key, u });
    byUberon.set(u.uberon_id, u);
    for (const term of u.exact || []) {
      const name = normalize(term);
      synonyms.set(name, synonyms.has(name) && synonyms.get(name) !== key ? null : key);
    }
  }
  for (const n of data.neuroquery || []) {
    const name = normalize(n.en);
    const key = concepts.has(name) ? name : synonyms.get(name) || name;
    const group = concepts.get(key) || { key };
    (group.models ||= []).push(n);
    concepts.set(key, group);
  }
  const collect = mapping => Object.entries(mapping || {}).flatMap(([atlas, ids]) =>
    ids.map(id => parcels.get(atlas + ':' + id)?.parcel).filter(Boolean));
  const entries = [...concepts.values()].map(({ key, u, models = [] }) => {
    const en = u?.en || models[0].en, zh = models.find(n => n.zh)?.zh || '';
    const aliases = unique([...(u?.exact || []), ...(u?.related || []), ...(u?.xrefs || []),
      ...models.flatMap(n => [n.en, n.zh, ...(n.aliases || [])])]).filter(s => s !== en && s !== zh);
    const parents = byUberon.get(u?.parent_fallback);
    return { key, en, zh, aliases, fields: fields([en, zh, u?.uberon_id, ...aliases]), uberonId: u?.uberon_id || null,
      partOf: u?.part_of || [], atlasMatches: unique([u, ...models].flatMap(x => collect(x?.matches))),
      peaks: models.flatMap(n => n.peaks || []).filter(p => validMni(p.mni)), parentFallback: parents ? collect(parents.matches) : [] };
  });
  const index = { parcels, entries };
  indexCache.set(data, index);
  return index;
}

function bestMatch(fields, query, short) {
  let partial;
  for (const field of fields) {
    if (field.normalized === query) return { matchedText: field.text, score: 100 };
    if (!partial && (short ? field.normalized.split(' ').includes(query) : field.normalized.includes(query))) partial = field;
  }
  return partial && { matchedText: partial.text, score: 50 };
}
function sideMatches(row, side) { return side === 'all' || row.hemisphere === side; }
function reference(concept, side) {
  const parcel = concept.atlasMatches.find(p => sideMatches(p, side) && validMni(p.mni));
  if (parcel) return { bestMni: parcel.mni, mniSource: 'atlas-match', peakZ: null };
  const peak = !concept.atlasMatches.length && concept.peaks.find(p => sideMatches(p, side));
  return { bestMni: peak?.mni || null, mniSource: peak ? 'neuroquery' : null, peakZ: peak?.z ?? null };
}
const singularForms = { hippocampi: 'hippocampus', amygdalae: 'amygdala', gyri: 'gyrus',
  sulci: 'sulcus', nuclei: 'nucleus', cortices: 'cortex' };

export function parseNomenclatureQuery(query) {
  let side = null;
  const raw = String(query || '').normalize('NFKC').trim()
    .replace(/^([lr])(?:[_.-]\s*|(?=[A-Z]{2}))/u, (_, prefix) => {
      side = prefix === 'l' ? 'left' : 'right';
      return '';
    }).replace(/^([LR])(?:[_.-]\s*|\s+(?=\S))/u, (_, prefix) => {
      side = prefix === 'L' ? 'left' : 'right';
      return '';
    }).replace(/\s*\(\s*([LR])\s*\)\s*$/u, (_, suffix) => {
      side = suffix === 'L' ? 'left' : 'right';
      return '';
    }).replace(/\bbilateral\b|双侧/giu, ' ').replace(/\bb\.a\.\s*(\d+)/gi, 'BA$1');
  const parts = [raw.replace(/\(([^()]*)\)/g, ' '), ...Array.from(raw.matchAll(/\(([^()]*)\)/g), m => m[1])];
  const terms = [];
  for (const part of parts) {
    const term = normalize(part).replace(sideWords, (_, en, zh) => {
      side = en === 'left' || en === 'lh' || zh === '左' ? 'left' : 'right';
      return ' ';
    }).trim().replace(/\s+/g, ' ');
    if (!term) continue;
    terms.push(term);
    const singular = term.replace(/\b[a-z]+\b/g, word => singularForms[word] || word);
    terms.push(singular);
    if (/[a-z]{4}s$/.test(term) && !/(?:us|ss|is)$/.test(term)) terms.push(term.slice(0, -1));
  }
  return { terms: unique(terms), side };
}

export function searchBrainNomenclature(data, query, { currentAtlasId = '', hemisphere = 'all', overrideSide = false, limitOtherAtlases = 12, limitConcepts = 8 } = {}) {
  const { terms, side } = parseNomenclatureQuery(query);
  if (side && !overrideSide) hemisphere = side;
  const fullQuery = normalize(query);
  const result = { allAtlasMatches: [], currentAtlasMatches: [], otherAtlasMatches: [], conceptMatches: [], hemisphere };
  if (!terms.length || !data) return result;
  const index = buildIndex(data), hits = new Map();
  function best(fields) {
    let highest;
    for (const term of terms) {
      const match = bestMatch(fields, term, /^[a-z0-9]{1,4}$/.test(term));
      if (match && (!highest || match.score > highest.score)) highest = match;
    }
    return highest;
  }
  function add(parcel, match, matchKind) {
    if (!sideMatches(parcel, hemisphere)) return;
    const key = parcel.atlasId + ':' + parcel.id;
    const score = match.score + (parcel.atlasId.startsWith('schaefer') ? 0 : 2);
    if (!hits.has(key) || hits.get(key).score < score) hits.set(key, { ...parcel, ...match, score, matchKind });
  }
  const literalParcels = [];
  for (const { parcel, fields } of index.parcels.values()) {
    const literal = !terms.includes(fullQuery) && fields.find(field => field.normalized === fullQuery);
    if (literal) literalParcels.push({ parcel, literal });
    const match = best(fields);
    if (match) add(parcel, match, match.score < 100 ? 'partial' : fields[0].text === match.matchedText ? 'exact' : 'alias');
  }
  for (const { fields, ...concept } of index.entries) {
    const match = best(fields);
    if (!match) continue;
    if (match.score === 100) for (const p of concept.atlasMatches) add(p, { ...match, score: 98 }, concept.uberonId ? 'uberon' : 'alias');
    result.conceptMatches.push({ ...concept, ...match, ...reference(concept, hemisphere) });
  }
  const atlasOrder = new Map(Object.keys(data.atlases || {}).map((id, i) => [id, i]));
  const atlasRank = row => atlasOrder.has(row.atlasId) ? atlasOrder.get(row.atlasId) : Number.MAX_SAFE_INTEGER;
  const rankedHits = () => [...hits.values()].sort((a,b) => b.score-a.score || atlasRank(a)-atlasRank(b) || a.id-b.id);
  const sorted = rankedHits();
  result.currentAtlasMatches = sorted.filter(p => p.atlasId === currentAtlasId && p.matchKind !== 'partial');
  result.otherAtlasMatches = sorted.filter(p => p.atlasId !== currentAtlasId).slice(0, limitOtherAtlases);
  // A literal atlas label can contain a hemisphere token, e.g. 7Networks_LH_Vis_1.
  for (const { parcel, literal } of literalParcels) {
    add(parcel, { matchedText: literal.text, score: 100 }, literal.text === parcel.sourceName ? 'exact' : 'alias');
  }
  result.allAtlasMatches = (literalParcels.length ? rankedHits() : sorted)
    .map(row => ({ ...row, isCurrentAtlas: row.atlasId === currentAtlasId }));
  result.conceptMatches.sort((a,b) => b.score-a.score || Number(Boolean(b.bestMni))-Number(Boolean(a.bestMni)));
  result.conceptMatches = result.conceptMatches.slice(0, limitConcepts);
  return result;
}

function withoutHemisphere(text) {
  return String(text || '').replace(/(^|[\s_.-])(?:left|right|lh|rh|cl|cr|sl|sr|l|r)(?=$|[\s_.-])/gi, '$1')
    .replace(/^[左右](?:侧|半球)?\s*/u, '').replace(/^[\s_.·-]+|[\s_.·-]+$/g, '').replace(/_{2,}/g, '_').trim();
}

export function groupNomenclatureMatches(result, { atlasOrder = [], currentAtlasId = '' } = {}) {
  const groups = new Map();
  for (const parcel of result.allAtlasMatches) {
    const { atlasId, matchKind, matchedText, score } = parcel;
    if (!groups.has(atlasId)) groups.set(atlasId, { atlasId, rows: [], count: 0 });
    const group = groups.get(atlasId);
    const labelEn = withoutHemisphere(parcel.nameEn), labelZh = withoutHemisphere(parcel.nameZh);
    const sourceBase = withoutHemisphere(parcel.sourceName);
    const key = normalize(sourceBase || labelEn || labelZh);
    const slot = ['left', 'right'].includes(parcel.hemisphere) ? parcel.hemisphere : 'midline';
    let row = slot !== 'midline' && group.rows.find(r => r.key === key && !r[slot] && !r.midline);
    if (!row) {
      row = { key, labelZh, labelEn, sourceBase, matchKind, matchedText, score, left: null, right: null, midline: null };
      group.rows.push(row);
    }
    row[slot] = parcel;
    group.count++;
  }
  const order = [currentAtlasId, ...atlasOrder];
  const rank = id => order.includes(id) ? order.indexOf(id) : Infinity;
  return [...groups.values()].sort((a, b) => rank(a.atlasId) - rank(b.atlasId));
}

export function resolveBestAutoLocate(result, { currentAtlasId = '', hemisphere = 'all' } = {}) {
  if (!result) return null;
  const side = hemisphere === 'all' ? result.hemisphere || 'all' : hemisphere;
  const strong = p => p.matchKind !== 'partial' && sideMatches(p, side);
  const current = result.currentAtlasMatches.find(strong);
  if (current) return { kind: 'current-region', regionId: current.id, matchedText: current.matchedText, conceptLabel: current.nameEn };
  const p = result.otherAtlasMatches.find(p => strong(p) && validMni(p.mni));
  if (p) return { kind: 'cross-atlas-pin', mni: p.mni, targetAtlasId: p.atlasId, targetRegionId: p.id, targetRegionNameZh: p.nameZh,
    targetRegionNameEn: p.nameEn, targetSourceName: p.sourceName, matchedText: p.matchedText, conceptLabel: p.nameEn };
  for (const concept of result.conceptMatches) {
    const ref = reference(concept, side);
    if (ref.bestMni) return { kind: 'nomenclature-pin', mni: ref.bestMni, peaks: concept.peaks, mniSource: ref.mniSource, peakZ: ref.peakZ, concept };
  }
  for (const concept of result.conceptMatches) {
    const parent = concept.parentFallback.find(p => p.atlasId === currentAtlasId && sideMatches(p, side));
    if (parent) return { kind: 'parent-region', regionId: parent.id, concept };
  }
  return null;
}

// Choose a display action without changing how the search ranks or describes a hit.
export function resolveSmartAutoLocateTarget(
  data,
  query,
  {
    currentAtlasId = '',
    availableAtlasIds = [],
    fallbackGrayAtlasId = 'anatomical-mni152',
    isWhiteMatterAtlas = (id) => id === 'hcp1065-tracts',
    allowCrossAtlasPinFallback = true,
  } = {},
) {
  const result = searchBrainNomenclature(data, query, { currentAtlasId });
  const hit = resolveBestAutoLocate(result, { currentAtlasId });
  const base = {
    result,
    hit,
    action: 'none',
    targetAtlasId: currentAtlasId,
    regionId: null,
    mni: null,
    autoAtlas: false,
  };
  if (!hit) return base;
  if (hit.kind === 'current-region' || hit.kind === 'parent-region') {
    return { ...base, action: 'current-region', regionId: hit.regionId };
  }
  if (hit.kind === 'cross-atlas-pin') {
    if (
      hit.targetAtlasId &&
      availableAtlasIds.includes(hit.targetAtlasId) &&
      Number.isInteger(hit.targetRegionId)
    ) {
      return {
        ...base,
        action: 'switch-region',
        targetAtlasId: hit.targetAtlasId,
        regionId: hit.targetRegionId,
        mni: hit.mni || null,
        autoAtlas: hit.targetAtlasId !== currentAtlasId,
      };
    }
    // Coordinates from different animal species do not share a reference space.
    if (allowCrossAtlasPinFallback && Array.isArray(hit.mni) && hit.mni.length === 3) {
      return { ...base, action: 'pin', mni: hit.mni };
    }
    return base;
  }
  if (hit.kind === 'nomenclature-pin') {
    if (isWhiteMatterAtlas(currentAtlasId) && availableAtlasIds.includes(fallbackGrayAtlasId)) {
      return {
        ...base,
        action: 'switch-pin',
        targetAtlasId: fallbackGrayAtlasId,
        mni: hit.mni,
        autoAtlas: fallbackGrayAtlasId !== currentAtlasId,
      };
    }
    return { ...base, action: 'pin', mni: hit.mni };
  }
  return base;
}
