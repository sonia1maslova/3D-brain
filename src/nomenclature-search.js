export function createNomenclatureStore({ url = 'nomenclature/brain-nomenclature.json' } = {}) {
  let data = null, pending = null;
  return {
    get data() { return data; },
    load() {
      if (!/^https?:$/.test(globalThis.location?.protocol)) return Promise.resolve(null);
      if (data) return Promise.resolve(data);
      if (!pending) pending = Promise.resolve().then(async () => {
        const response = await fetch(url);
        if (!response.ok) return null;
        const json = await response.json();
        if (json?.schema_version === 1 && json.atlases && Array.isArray(json.uberon) && Array.isArray(json.neuroquery)) data = json;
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
export function searchBrainNomenclature(data, query, { currentAtlasId = '', hemisphere = 'all', limitOtherAtlases = 12, limitConcepts = 8 } = {}) {
  const fullQuery = normalize(query);
  const body = fullQuery.replace(sideWords, (word, en, zh) => {
    hemisphere = en === 'left' || en === 'lh' || zh === '左' ? 'left' : 'right';
    return ' ';
  }).trim().replace(/\s+/g, ' ');
  const result = { allAtlasMatches: [], currentAtlasMatches: [], otherAtlasMatches: [], conceptMatches: [], hemisphere };
  if (!body || !data) return result;
  const index = buildIndex(data), hits = new Map(), short = /^[a-z0-9]{1,4}$/.test(body);
  function add(parcel, match, matchKind) {
    if (!sideMatches(parcel, hemisphere)) return;
    const key = parcel.atlasId + ':' + parcel.id;
    const score = match.score + (parcel.atlasId.startsWith('schaefer') ? 0 : 2);
    if (!hits.has(key) || hits.get(key).score < score) hits.set(key, { ...parcel, ...match, score, matchKind });
  }
  const literalParcels = [];
  for (const { parcel, fields } of index.parcels.values()) {
    const literal = fullQuery !== body && fields.find(field => field.normalized === fullQuery);
    if (literal) literalParcels.push({ parcel, literal });
    const match = bestMatch(fields, body, short);
    if (match) add(parcel, match, match.score < 100 ? 'partial' : fields[0].text === match.matchedText ? 'exact' : 'alias');
  }
  for (const { fields, ...concept } of index.entries) {
    const match = bestMatch(fields, body, short);
    if (!match) continue;
    if (match.score === 100) for (const p of concept.atlasMatches) add(p, { ...match, score: 98 }, concept.uberonId ? 'uberon' : 'alias');
    result.conceptMatches.push({ ...concept, ...match, ...reference(concept, hemisphere) });
  }
  const rankedHits = () => [...hits.values()].sort((a,b) => b.score-a.score || a.id-b.id);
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
