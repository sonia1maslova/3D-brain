import {
  CURATED_NEUROSCIENCE_ALIASES,
  PROTECTED_ANATOMICAL_PREFIX_TERMS,
} from './curated-aliases.js';

export function createNomenclatureStore({ url = 'nomenclature/brain-nomenclature.json' } = {}) {
  let data = null;
  let pending = null;

  return {
    get data() {
      return data;
    },
    load() {
      if (!/^https?:$/.test(globalThis.location?.protocol)) return Promise.resolve(null);
      if (data) return Promise.resolve(data);
      if (!pending) {
        pending = Promise.resolve()
          .then(async () => {
            for (const delay of [0, 250, 600]) {
              if (delay) {
                await new Promise((resolve) => setTimeout(resolve, delay));
              }
              try {
                const response = await fetch(url);
                if (!response.ok) continue;
                const json = await response.json();
                const isValid =
                  json?.schema_version === 1 &&
                  json.atlases &&
                  Array.isArray(json.uberon) &&
                  Array.isArray(json.neuroquery);
                if (isValid) {
                  data = json;
                  break;
                }
              } catch {
                /* Retry temporary network or decoding failures. */
              }
            }
            return data;
          })
          .catch(() => null)
          .finally(() => {
            pending = null;
          });
      }
      return pending;
    },
  };
}

const normalize = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:brodmann area|ba)\s*(\d+)/g, 'ba$1')
    .trim();

const sideWords = /\b(left|lh|right|rh)(?: hemisphere)?\b|([左右])(?:半球|侧)?/gu;
const validMni = (value) =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const unique = (items) => [...new Set(items.filter(Boolean))];
const indexCache = new WeakMap();

const protectedPrefixSet = new Set(
  PROTECTED_ANATOMICAL_PREFIX_TERMS.map((term) => term.toLowerCase()),
);

const CURATED_EXACT_SCORE = 120;
const CURATED_PARTIAL_SCORE = 65;

function fields(values) {
  return unique(values).map((text) => ({ text, normalized: normalize(text) }));
}

function isHumanMniDataset(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.edition === 'animal') return false;
  if (data.space === 'MNI152NLin6Asym') return true;
  const atlases = data.atlases;
  if (!atlases || typeof atlases !== 'object') return false;
  return (
    Object.hasOwn(atlases, 'anatomical-mni152') ||
    Object.hasOwn(atlases, 'aal3') ||
    Object.hasOwn(atlases, 'glasser360')
  );
}

function isLongDescriptor(normalizedTerm) {
  if (!normalizedTerm) return false;
  return normalizedTerm.length >= 6 || /[\u4e00-\u9fff]/u.test(normalizedTerm);
}

function buildCuratedPeaks(curated) {
  const peaks = [];
  if (validMni(curated.leftMni)) {
    peaks.push({ hemisphere: 'left', mni: [...curated.leftMni], z: null, source: 'curated' });
  }
  if (validMni(curated.rightMni)) {
    peaks.push({ hemisphere: 'right', mni: [...curated.rightMni], z: null, source: 'curated' });
  }
  if (validMni(curated.midlineMni)) {
    peaks.push({
      hemisphere: 'midline',
      mni: [...curated.midlineMni],
      z: null,
      source: 'curated',
    });
  }
  return peaks;
}

function mergeCuratedEntries(rawEntries) {
  const absorbed = new Set();
  const curatedEntries = [];

  for (const curated of CURATED_NEUROSCIENCE_ALIASES) {
    const normalizedEn = normalize(curated.en);
    const normalizedZh = normalize(curated.zh);
    const allNormalized = new Set(
      unique([curated.en, curated.zh, ...curated.aliases]).map(normalize).filter(Boolean),
    );
    const longDescriptors = new Set(
      [...allNormalized].filter((term) => isLongDescriptor(term)),
    );

    const matchedExisting = [];
    for (const entry of rawEntries) {
      if (absorbed.has(entry)) continue;
      const keyMatchesLong = longDescriptors.has(entry.key);
      const zhMatches = Boolean(normalizedZh && entry.zh && normalize(entry.zh) === normalizedZh);
      const isBareNeuroQueryDup =
        !entry.uberonId && entry.atlasMatches.length === 0 && allNormalized.has(entry.key);

      if (keyMatchesLong || zhMatches || isBareNeuroQueryDup) {
        matchedExisting.push(entry);
      }
    }

    for (const entry of matchedExisting) {
      absorbed.add(entry);
    }

    const primaryUberon = matchedExisting.find((entry) => entry.uberonId) || null;
    const mergedAtlasMatches = unique(matchedExisting.flatMap((entry) => entry.atlasMatches));
    const mergedPartOf = unique(matchedExisting.flatMap((entry) => entry.partOf));
    const mergedParentFallback = unique(
      matchedExisting.flatMap((entry) => entry.parentFallback),
    );
    const existingAliases = matchedExisting.flatMap((entry) => [
      entry.en,
      entry.zh,
      ...(entry.aliases || []),
    ]);

    const mergedAliases = unique([...curated.aliases, ...existingAliases]).filter(
      (term) => term !== curated.en && term !== curated.zh,
    );

    const fieldCandidates = [
      curated.en,
      curated.zh,
      ...curated.aliases,
      primaryUberon?.uberonId || null,
      ...mergedAliases,
    ];

    curatedEntries.push({
      key: normalizedEn,
      en: curated.en,
      zh: curated.zh,
      aliases: mergedAliases,
      fields: fields(fieldCandidates),
      uberonId: primaryUberon?.uberonId || null,
      partOf: mergedPartOf,
      atlasMatches: mergedAtlasMatches,
      peaks: buildCuratedPeaks(curated),
      parentFallback: mergedParentFallback,
      curatedId: curated.id,
      noteZh: curated.noteZh,
      noteEn: curated.noteEn,
      category: curated.category,
      laterality: curated.laterality,
      curated,
    });
  }

  const remaining = rawEntries.filter((entry) => !absorbed.has(entry));
  return [...curatedEntries, ...remaining];
}

function buildIndex(data) {
  if (indexCache.has(data)) return indexCache.get(data);
  const parcels = new Map();
  const concepts = new Map();
  const byUberon = new Map();
  const synonyms = new Map();

  for (const [atlasId, rows] of Object.entries(data.atlases || {})) {
    for (const row of rows) {
      const parcel = {
        atlasId,
        id: row.id,
        sourceName: row.source_name,
        nameZh: row.name_zh,
        nameEn: row.name_en,
        hemisphere: row.hemisphere,
        mni: row.mni,
      };
      const parcelFields = fields([
        row.source_name,
        row.name_en,
        row.name_zh,
        ...(row.aliases || []),
      ]);
      parcels.set(`${atlasId}:${row.id}`, { parcel, fields: parcelFields });
    }
  }

  for (const uberonRow of data.uberon || []) {
    const key = normalize(uberonRow.en);
    concepts.set(key, { key, uberon: uberonRow });
    byUberon.set(uberonRow.uberon_id, uberonRow);
    for (const term of uberonRow.exact || []) {
      const name = normalize(term);
      const conflict = synonyms.has(name) && synonyms.get(name) !== key;
      synonyms.set(name, conflict ? null : key);
    }
  }

  for (const modelRow of data.neuroquery || []) {
    const name = normalize(modelRow.en);
    const key = concepts.has(name) ? name : synonyms.get(name) || name;
    const group = concepts.get(key) || { key };
    if (!group.models) group.models = [];
    group.models.push(modelRow);
    concepts.set(key, group);
  }

  const collect = (mapping) =>
    Object.entries(mapping || {}).flatMap(([atlasId, ids]) =>
      ids.map((id) => parcels.get(`${atlasId}:${id}`)?.parcel).filter(Boolean),
    );

  const rawEntries = [...concepts.values()].map(({ key, uberon, models = [] }) => {
    const en = uberon?.en || models[0].en;
    const zh = models.find((model) => model.zh)?.zh || '';
    const aliases = unique([
      ...(uberon?.exact || []),
      ...(uberon?.related || []),
      ...(uberon?.xrefs || []),
      ...models.flatMap((model) => [model.en, model.zh, ...(model.aliases || [])]),
    ]).filter((text) => text !== en && text !== zh);
    const parentUberon = byUberon.get(uberon?.parent_fallback);
    const atlasMatches = unique([uberon, ...models].flatMap((item) => collect(item?.matches)));
    const peaks = models
      .flatMap((model) => model.peaks || [])
      .filter((peak) => validMni(peak.mni));

    return {
      key,
      en,
      zh,
      aliases,
      fields: fields([en, zh, uberon?.uberon_id, ...aliases]),
      uberonId: uberon?.uberon_id || null,
      partOf: uberon?.part_of || [],
      atlasMatches,
      peaks,
      parentFallback: parentUberon ? collect(parentUberon.matches) : [],
    };
  });

  const entries = isHumanMniDataset(data) ? mergeCuratedEntries(rawEntries) : rawEntries;
  const index = { parcels, entries };
  indexCache.set(data, index);
  return index;
}

function bestMatch(fieldList, query, short) {
  let partial = null;
  for (const field of fieldList) {
    if (field.normalized === query) {
      return { matchedText: field.text, score: 100 };
    }
    if (!partial) {
      const matched = short
        ? field.normalized.split(' ').includes(query)
        : field.normalized.includes(query);
      if (matched) partial = field;
    }
  }
  return partial ? { matchedText: partial.text, score: 50 } : null;
}

function sideMatches(row, side) {
  return side === 'all' || row.hemisphere === side;
}

function curatedCoordinate(curated, side) {
  if (!curated) return null;
  if (curated.laterality === 'midline') {
    return validMni(curated.midlineMni) ? curated.midlineMni : null;
  }
  if (side === 'left') {
    return validMni(curated.leftMni) ? curated.leftMni : curated.midlineMni || null;
  }
  if (side === 'right') {
    return validMni(curated.rightMni) ? curated.rightMni : curated.midlineMni || null;
  }
  if (curated.laterality === 'right') {
    return curated.rightMni || curated.leftMni || curated.midlineMni || null;
  }
  return curated.leftMni || curated.rightMni || curated.midlineMni || null;
}

function reference(concept, side) {
  const parcel = concept.atlasMatches.find(
    (item) => sideMatches(item, side) && validMni(item.mni),
  );
  if (parcel) {
    return { bestMni: parcel.mni, mniSource: 'atlas-match', peakZ: null };
  }
  if (concept.curated) {
    const curatedMni = curatedCoordinate(concept.curated, side);
    if (validMni(curatedMni)) {
      return { bestMni: [...curatedMni], mniSource: 'curated', peakZ: null };
    }
  }
  const peak = !concept.atlasMatches.length
    ? concept.peaks.find((item) => sideMatches(item, side))
    : null;
  return {
    bestMni: peak?.mni || null,
    mniSource: peak ? 'neuroquery' : null,
    peakZ: peak?.z ?? null,
  };
}

const singularForms = {
  hippocampi: 'hippocampus',
  amygdalae: 'amygdala',
  gyri: 'gyrus',
  sulci: 'sulcus',
  nuclei: 'nucleus',
  cortices: 'cortex',
};

function stripLeadingHemispherePrefix(text) {
  // 1. Explicit uppercase separated prefix: "L IFG", "L rACC", "R-lOFC", "R. amygdala"
  const upperSep = /^([LR])(?:[_.-]\s*|\s+(?=\S))/u.exec(text);
  if (upperSep) {
    return {
      text: text.slice(upperSep[0].length),
      side: upperSep[1] === 'L' ? 'left' : 'right',
    };
  }

  // 2. Explicit lowercase separated prefix: "l-dlPFC", "r_TPJ", "l. hippocampus"
  const lowerSep = /^([lr])[_.-]\s*/u.exec(text);
  if (lowerSep) {
    return {
      text: text.slice(lowerSep[0].length),
      side: lowerSep[1] === 'l' ? 'left' : 'right',
    };
  }

  // 3. Protect anatomical modifier prefixes (rACC, lOFC, lPFC, rPFC) before camelCase l/r strip.
  const firstToken = text.split(/[\s(),;/]+/u)[0] || '';
  if (protectedPrefixSet.has(firstToken.toLowerCase())) {
    return { text, side: null };
  }

  // 4. Compact hemisphere shorthand before acronyms or camelCase landmarks:
  //    rTPJ, lTPJ, raINS, laINS, rFFA, lFFA, rIFG, lIFG, rDLPFC, ldlPFC, rSTN, rpre-SMA
  const compactPrefix = /^([lr])(?=[A-Z]{2}|[a-z]{1,3}-?[A-Z]{2})/u.exec(text);
  if (compactPrefix) {
    return {
      text: text.slice(1),
      side: compactPrefix[1] === 'l' ? 'left' : 'right',
    };
  }

  return { text, side: null };
}

export function parseNomenclatureQuery(query) {
  const trimmed = String(query || '').normalize('NFKC').trim();
  const stripped = stripLeadingHemispherePrefix(trimmed);
  let side = stripped.side;

  const raw = stripped.text
    .replace(/\s*\(\s*([LR])\s*\)\s*$/u, (_, suffix) => {
      side = suffix === 'L' ? 'left' : 'right';
      return '';
    })
    .replace(/\bbilateral\b|双侧/giu, ' ')
    .replace(/\bb\.a\.\s*(\d+)/gi, 'BA$1');

  const parentheticals = Array.from(raw.matchAll(/\(([^()]*)\)/g), (match) => match[1]);
  const parts = [raw.replace(/\(([^()]*)\)/g, ' '), ...parentheticals];
  const terms = [];

  for (const part of parts) {
    const term = normalize(part)
      .replace(sideWords, (_, en, zh) => {
        side = en === 'left' || en === 'lh' || zh === '左' ? 'left' : 'right';
        return ' ';
      })
      .trim()
      .replace(/\s+/g, ' ');
    if (!term) continue;
    terms.push(term);
    const singular = term.replace(/\b[a-z]+\b/g, (word) => singularForms[word] || word);
    terms.push(singular);
    if (/[a-z]{4}s$/.test(term) && !/(?:us|ss|is)$/.test(term)) {
      terms.push(term.slice(0, -1));
    }
  }

  return { terms: unique(terms), side };
}

function classifyParcelMatchKind(score, matchedText, sourceName) {
  if (score < 100) return 'partial';
  return sourceName === matchedText ? 'exact' : 'alias';
}

function computeConceptScore(concept, rawScore) {
  if (!concept.curated) return rawScore;
  return rawScore === 100 ? CURATED_EXACT_SCORE : CURATED_PARTIAL_SCORE;
}

export function searchBrainNomenclature(
  data,
  query,
  {
    currentAtlasId = '',
    hemisphere = 'all',
    overrideSide = false,
    limitOtherAtlases = 12,
    limitConcepts = 8,
  } = {},
) {
  const { terms, side } = parseNomenclatureQuery(query);
  if (side && !overrideSide) hemisphere = side;
  const fullQuery = normalize(query);
  const result = {
    allAtlasMatches: [],
    currentAtlasMatches: [],
    otherAtlasMatches: [],
    conceptMatches: [],
    hemisphere,
  };
  if (!terms.length || !data) return result;

  const index = buildIndex(data);
  const hits = new Map();

  function best(fieldList) {
    let highest = null;
    for (const term of terms) {
      const match = bestMatch(fieldList, term, /^[a-z0-9]{1,4}$/.test(term));
      if (match && (!highest || match.score > highest.score)) {
        highest = match;
      }
    }
    return highest;
  }

  function add(parcel, match, matchKind) {
    if (!sideMatches(parcel, hemisphere)) return;
    const key = `${parcel.atlasId}:${parcel.id}`;
    const score = match.score + (parcel.atlasId.startsWith('schaefer') ? 0 : 2);
    if (!hits.has(key) || hits.get(key).score < score) {
      hits.set(key, { ...parcel, ...match, score, matchKind });
    }
  }

  const literalParcels = [];
  for (const { parcel, fields: parcelFields } of index.parcels.values()) {
    const literal =
      !terms.includes(fullQuery) &&
      parcelFields.find((field) => field.normalized === fullQuery);
    if (literal) literalParcels.push({ parcel, literal });
    const match = best(parcelFields);
    if (match) {
      const kind = classifyParcelMatchKind(match.score, match.matchedText, parcelFields[0].text);
      add(parcel, match, kind);
    }
  }

  for (const { fields: conceptFields, ...concept } of index.entries) {
    const match = best(conceptFields);
    if (!match) continue;
    if (match.score === 100) {
      for (const parcel of concept.atlasMatches) {
        add(parcel, { ...match, score: 98 }, concept.uberonId ? 'uberon' : 'alias');
      }
    }
    const conceptScore = computeConceptScore(concept, match.score);
    const ref = reference(concept, hemisphere);
    result.conceptMatches.push({
      ...concept,
      matchedText: match.matchedText,
      score: conceptScore,
      ...ref,
    });
  }

  const atlasOrder = new Map(Object.keys(data.atlases || {}).map((id, idx) => [id, idx]));
  const atlasRank = (row) =>
    atlasOrder.has(row.atlasId) ? atlasOrder.get(row.atlasId) : Number.MAX_SAFE_INTEGER;
  const rankedHits = () =>
    [...hits.values()].sort(
      (a, b) => b.score - a.score || atlasRank(a) - atlasRank(b) || a.id - b.id,
    );

  const sorted = rankedHits();
  result.currentAtlasMatches = sorted.filter(
    (parcel) => parcel.atlasId === currentAtlasId && parcel.matchKind !== 'partial',
  );
  result.otherAtlasMatches = sorted
    .filter((parcel) => parcel.atlasId !== currentAtlasId)
    .slice(0, limitOtherAtlases);

  // A literal atlas label can contain a hemisphere token, e.g. 7Networks_LH_Vis_1.
  for (const { parcel, literal } of literalParcels) {
    const kind = literal.text === parcel.sourceName ? 'exact' : 'alias';
    add(parcel, { matchedText: literal.text, score: 100 }, kind);
  }
  result.allAtlasMatches = (literalParcels.length ? rankedHits() : sorted).map((row) => ({
    ...row,
    isCurrentAtlas: row.atlasId === currentAtlasId,
  }));

  result.conceptMatches.sort(
    (a, b) => b.score - a.score || Number(Boolean(b.bestMni)) - Number(Boolean(a.bestMni)),
  );
  result.conceptMatches = result.conceptMatches.slice(0, limitConcepts);
  return result;
}

function withoutHemisphere(text) {
  return String(text || '')
    .replace(/(^|[\s_.-])(?:left|right|lh|rh|cl|cr|sl|sr|l|r)(?=$|[\s_.-])/gi, '$1')
    .replace(/^[左右](?:侧|半球)?\s*/u, '')
    .replace(/^[\s_.·-]+|[\s_.·-]+$/g, '')
    .replace(/_{2,}/g, '_')
    .trim();
}

export function groupNomenclatureMatches(result, { atlasOrder = [], currentAtlasId = '' } = {}) {
  const groups = new Map();
  for (const parcel of result.allAtlasMatches) {
    const { atlasId, matchKind, matchedText, score } = parcel;
    if (!groups.has(atlasId)) {
      groups.set(atlasId, { atlasId, rows: [], count: 0 });
    }
    const group = groups.get(atlasId);
    const labelEn = withoutHemisphere(parcel.nameEn);
    const labelZh = withoutHemisphere(parcel.nameZh);
    const sourceBase = withoutHemisphere(parcel.sourceName);
    const key = normalize(sourceBase || labelEn || labelZh);
    const slot = ['left', 'right'].includes(parcel.hemisphere) ? parcel.hemisphere : 'midline';
    let row =
      slot !== 'midline'
        ? group.rows.find((candidate) => candidate.key === key && !candidate[slot] && !candidate.midline)
        : null;
    if (!row) {
      row = {
        key,
        labelZh,
        labelEn,
        sourceBase,
        matchKind,
        matchedText,
        score,
        left: null,
        right: null,
        midline: null,
      };
      group.rows.push(row);
    }
    row[slot] = parcel;
    group.count++;
  }
  const order = [currentAtlasId, ...atlasOrder];
  const rank = (id) => (order.includes(id) ? order.indexOf(id) : Infinity);
  return [...groups.values()].sort((a, b) => rank(a.atlasId) - rank(b.atlasId));
}

export function resolveBestAutoLocate(result, { currentAtlasId = '', hemisphere = 'all' } = {}) {
  if (!result) return null;
  const side = hemisphere === 'all' ? result.hemisphere || 'all' : hemisphere;
  const strong = (parcel) => parcel.matchKind !== 'partial' && sideMatches(parcel, side);

  const current = result.currentAtlasMatches.find(strong);
  if (current) {
    return {
      kind: 'current-region',
      regionId: current.id,
      matchedText: current.matchedText,
      conceptLabel: current.nameEn,
    };
  }

  const other = result.otherAtlasMatches.find((parcel) => strong(parcel) && validMni(parcel.mni));
  if (other) {
    return {
      kind: 'cross-atlas-pin',
      mni: other.mni,
      targetAtlasId: other.atlasId,
      targetRegionId: other.id,
      targetRegionNameZh: other.nameZh,
      targetRegionNameEn: other.nameEn,
      targetSourceName: other.sourceName,
      matchedText: other.matchedText,
      conceptLabel: other.nameEn,
    };
  }

  for (const concept of result.conceptMatches) {
    const ref = reference(concept, side);
    if (ref.bestMni) {
      return {
        kind: 'nomenclature-pin',
        mni: ref.bestMni,
        peaks: concept.peaks,
        mniSource: ref.mniSource,
        peakZ: ref.peakZ,
        concept,
      };
    }
  }

  for (const concept of result.conceptMatches) {
    const parent = concept.parentFallback.find(
      (parcel) => parcel.atlasId === currentAtlasId && sideMatches(parcel, side),
    );
    if (parent) {
      return { kind: 'parent-region', regionId: parent.id, concept };
    }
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
