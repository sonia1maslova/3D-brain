import { regionName, regionHemisphere } from './region-names.js';

// These are search cues for a known network vocabulary, not aliases for each
// individual parcel mask. Anatomical names are never inferred from a network.
const NETWORKS = Object.freeze({
  Vis: { zh: '视觉网络', en: 'Visual', terms: ['Vis', 'visual', 'visual network', '视觉', '视觉网络'] },
  SomMot: { zh: '躯体运动网络', en: 'Somatomotor', terms: ['SomMot', 'somatomotor', 'somatomotor network', 'sensorimotor', 'sensorimotor network', '躯体运动', '躯体运动网络', '感觉运动', '感觉运动网络'] },
  DorsAttn: { zh: '背侧注意网络', en: 'Dorsal attention', terms: ['DorsAttn', 'dorsal attention', 'dorsal attention network', 'DAN', '背侧注意', '背侧注意网络'] },
  SalVentAttn: { zh: '显著性 / 腹侧注意网络', en: 'Salience / ventral attention', terms: ['SalVentAttn', 'salience', 'salience network', 'ventral attention', 'ventral attention network', 'salience ventral attention', 'VAN', '显著性', '显著性网络', '腹侧注意', '腹侧注意网络', '显著性腹侧注意网络'] },
  Limbic: { zh: '边缘网络', en: 'Limbic', terms: ['Limbic', 'limbic network', '边缘', '边缘网络'] },
  Cont: { zh: '控制网络', en: 'Control', terms: ['Cont', 'control', 'control network', 'frontoparietal control', 'frontoparietal control network', '控制', '控制网络', '额顶控制', '额顶控制网络'] },
  Default: { zh: '默认网络', en: 'Default mode', terms: ['Default', 'default mode', 'default mode network', 'DMN', '默认', '默认网络', '默认模式', '默认模式网络'] },
});

// Component glosses apply only to suffixes actually present in the source LUT.
// Chinese glosses are reading aids. A compound parcel can be related to a term
// without delineating that entire anatomical structure. Original component
// vocabulary: CBIG Yeo2011_7networks_N1000.split_components.glossary.csv.
const COMPONENTS = Object.freeze({
  OFC: ['OFC', 'orbitofrontal', 'orbitofrontal cortex', '眶额皮层', '眶额叶皮质', '眶额叶', '眶额'],
  TempPole: ['TempPole', 'temporal pole', '颞极'],
  pCunPCC: ['pCunPCC', 'PCC', 'precuneus posterior cingulate', 'posterior cingulate', 'precuneus', '楔前叶与后扣带皮层', '后扣带皮层', '后扣带', '楔前叶'],
  pCun: ['pCun', 'precuneus', '楔前叶'],
  FEF: ['FEF', 'frontal eye field', 'frontal eye fields', '额眼场', '额叶眼区'],
  FrOperIns: ['FrOperIns', 'frontal operculum insula', 'frontal operculum', 'insula', '额叶岛盖与岛叶', '额叶岛盖', '岛叶'],
  PFCl: ['PFCl', 'lateral prefrontal', 'lateral prefrontal cortex', '外侧前额叶皮层', '外侧前额叶'],
  PFC: ['PFC', 'prefrontal', 'prefrontal cortex', '前额叶皮层', '前额叶'],
  Cing: ['Cing', 'cingulate', 'cingulate cortex', '扣带皮层', '扣带'],
  TempOccPar: ['TempOccPar', 'temporal occipital parietal', '颞枕顶区', '颞枕顶分区'],
});

const text = value => typeof value === 'string' ? value.trim() : '';
const unique = values => [...new Set(values.filter(Boolean))];
const normalize = value => text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const compact = value => normalize(value).replace(/\s/g, '');
const sideWords = /\b(?:left|right|lh|rh)(?:\s+hemisphere)?\b|左(?:侧|半球|脑)?|右(?:侧|半球|脑)?/gu;
const withoutSide = value => normalize(value).replace(sideWords, ' ').replace(/\b7\s*networks\b/g, ' ').trim().replace(/\s+/g, ' ');
const withoutNumbers = value => value.replace(/\d+/g, ' ').trim().replace(/\s+/g, ' ');
const numbers = value => unique((value.match(/\d+/g) || []).map(number => String(Number(number))));
const networkTerms = Object.entries(NETWORKS).flatMap(([code, info]) => info.terms.map(term => ({ code, term, normalized: normalize(term), compact: compact(term) })))
  .sort((a, b) => b.compact.length - a.compact.length);
const componentTerms = Object.entries(COMPONENTS).flatMap(([code, terms]) => terms.map(term => ({ code, term, normalized: normalize(term), compact: compact(term) })))
  .sort((a, b) => b.compact.length - a.compact.length);

/** Construct only entries that have a label mask in the currently loaded atlas. */
export function buildRegionCatalog(regions, labels, { atlasName = '' } = {}) {
  return regions.map(region => {
    const id = region.id;
    const label = labels?.get ? labels.get(id) : labels?.[id];
    const canonicalName = text(label?.name) || text(label?.nameEn) || text(label?.nameZh) || `Region ${id}`;
    const nameZh = regionName(label, id, 'zh');
    const nameEn = regionName(label, id, 'en');
    const suppliedAliases = Array.isArray(label?.aliases) ? label.aliases.map(text)
      : text(label?.aliases).split('|').map(text);
    const aliases = unique([text(label?.nameZh), text(label?.nameEn), nameZh, nameEn, ...suppliedAliases])
      .filter(value => value !== canonicalName);
    const match = canonicalName.match(/^7Networks_(LH|RH)_([^_]+)_(.+)$/);
    const networkCode = match && NETWORKS[match[2]] ? match[2] : null;
    const parcelSuffix = networkCode ? match[3] : null;
    return {
      id, canonicalName, nameZh, nameEn, aliases,
      relatedTerms: unique((label?.relatedTerms || []).map(text)),
      hemisphere: regionHemisphere(label), atlasName: text(atlasName),
      networkCode, parcelSuffix,
      parcelNumber: parcelSuffix && /\d+$/.test(parcelSuffix) ? Number(parcelSuffix.match(/\d+$/)[0]) : null,
      networkNameZh: networkCode ? NETWORKS[networkCode].zh : null,
      networkNameEn: networkCode ? NETWORKS[networkCode].en : null,
    };
  });
}

function queryParts(query) {
  const raw = text(query).normalize('NFKC').slice(0, 256);
  const pureId = raw.match(/^(?:id\s*[:#=]?\s*)?([+-]?\d+)$/i);
  const explicitId = raw.match(/(?:^|\s)id\s*[:#=]?\s*([+-]?\d+)(?=\s|$)/i);
  const normalized = normalize(raw);
  const left = /\b(?:left|lh)\b|左(?:侧|半球)?/u.test(normalized);
  const right = /\b(?:right|rh)\b|右(?:侧|半球)?/u.test(normalized);
  const source = explicitId ? raw.replace(explicitId[0], ' ') : raw;
  const numberedSource = source.replace(/第\s*(\d+)\s*(?:号|分区|脑区|区)?/gu, ' $1 ').replace(/(\d+)\s*(?:号|分区|脑区|区)/gu, ' $1 ');
  const base = withoutSide(numberedSource);
  return {
    raw, normalized, compact: compact(raw),
    id: pureId ? Number(pureId[1]) : explicitId ? Number(explicitId[1]) : null,
    pureId: Boolean(pureId), hemisphere: left !== right ? left ? 'left' : 'right' : null,
    numericParts: pureId ? [] : numbers(base), body: withoutNumbers(base),
  };
}

// Restricted optimal-string-alignment distance: one adjacent transposition is
// one edit. The small bound prevents distant terms becoming recommendations.
function editDistance(a, b, bound) {
  if (Math.abs(a.length - b.length) > bound) return bound + 1;
  let beforePrevious = null;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      let value = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (beforePrevious && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, beforePrevious[j - 2] + 1);
      current.push(value);
    }
    if (Math.min(...current) > bound) return bound + 1;
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length];
}

function approximate(a, b) {
  // Avoid character-edit guesses for short words, Chinese names and numbers.
  if (!/^[a-z]{5,}$/.test(a) || !/^[a-z]{5,}$/.test(b)) return null;
  const bound = Math.max(a.length, b.length) >= 10 ? 2 : 1;
  const distance = editDistance(a, b, bound);
  const similarity = 1 - distance / Math.max(a.length, b.length);
  return distance > 0 && distance <= bound && similarity >= .82 ? similarity : null;
}

function networkCue(body) {
  const normalized = normalize(body), bodyCompact = compact(body);
  for (const candidate of networkTerms) {
    // Abbreviations must be complete tokens. Longer spellings may join a
    // Chinese side qualifier or a suffix without whitespace.
    if (candidate.compact.length < 4 && !normalized.split(' ').includes(candidate.normalized)) continue;
    if (!bodyCompact.includes(candidate.compact)) continue;
    const remainder = bodyCompact.replace(candidate.compact, '').replace(/networks?|网络|脑区|区域|分区|parcel|region|的/g, '');
    return { ...candidate, remainder, kind: 'partial', score: 84 };
  }
  let best = null;
  for (const candidate of networkTerms) {
    const similarity = approximate(bodyCompact, candidate.compact);
    if (similarity !== null && (!best || similarity > best.similarity)) best = { ...candidate, remainder: '', kind: 'fuzzy', score: 65 + similarity * 10, similarity };
  }
  return best;
}

function componentCue(body) {
  const normalized = normalize(body), bodyCompact = compact(body);
  const matches = componentTerms.filter(candidate => {
    if (candidate.compact.length < 4 && !normalized.split(' ').includes(candidate.normalized)) return false;
    return bodyCompact.includes(candidate.compact);
  });
  if (!matches.length) return null;
  const longest = matches[0];
  return {
    codes: unique(matches.filter(candidate => candidate.compact === longest.compact).map(candidate => candidate.code)),
    term: longest.term,
    remainder: bodyCompact.replace(longest.compact, '').replace(/脑区|区域|分区|parcel|region|的/g, ''),
  };
}

function matchesComponent(entry, cue) {
  return entry.parcelSuffix?.split('_').some(part => cue.codes.some(code => part === code || code === 'PFC' && part.startsWith('PFC')));
}

function fieldsFor(entry) {
  return [{ value: entry.canonicalName, canonical: true }, ...unique([entry.nameZh, entry.nameEn, ...(entry.aliases || [])]).map(value => ({ value, canonical: false }))]
    .map(field => ({ ...field, normalized: normalize(field.value), compact: compact(field.value), body: withoutNumbers(withoutSide(field.value)) }));
}

function matchesNumbers(entry, fields, query) {
  if (!query.numericParts.length) return true;
  const available = entry.networkCode ? numbers(entry.parcelSuffix) : unique(fields.flatMap(field => numbers(withoutSide(field.value))));
  return query.numericParts.every(number => available.includes(number));
}

/**
 * Scores rank candidates; they are not calibrated probabilities. A network cue
 * yields multiple parcels with matchScope='network', never a fabricated mask.
 */
export function searchRegionCatalog(catalog, query, { hemisphere = 'all', limit = 512 } = {}) {
  const parsed = queryParts(query);
  const queryToken = withoutSide(query);
  const shortCode = /^[a-z][a-z0-9]{0,3}$/.test(queryToken);
  const cue = networkCue(parsed.body);
  const component = componentCue(cue ? cue.remainder : parsed.body);
  const results = [];
  for (const entry of catalog) {
    if (hemisphere !== 'all' && entry.hemisphere !== hemisphere) continue;
    if (parsed.hemisphere && entry.hemisphere !== parsed.hemisphere) continue;
    if (parsed.id !== null && entry.id !== parsed.id) continue;
    const fields = fieldsFor(entry);
    const exact = fields.find(field => field.compact === parsed.compact);
    const related = entry.relatedTerms?.find(term => compact(term) === compact(parsed.body));
    // A provided alias can contain an identifier unrelated to the parcel's
    // suffix. Exact provided spellings take precedence over heuristic numbers.
    if (!exact && !matchesNumbers(entry, fields, parsed)) continue;
    let result = null;
    if (!parsed.raw) result = { score: 0, kind: 'partial', matchedText: entry.canonicalName };
    else if (parsed.pureId || parsed.id !== null && !parsed.body) result = { score: 120, kind: 'exact', matchedText: String(entry.id) };
    else {
      if (exact) result = { score: exact.canonical ? 110 : 105, kind: exact.canonical ? 'exact' : 'alias', matchedText: exact.value };
      else if (related) result = { score: 86, kind: 'partial', matchedText: related, matchScope: 'anatomical-related' };
      // Matching a network is a group search. Do not let a raw partial token
      // bypass an explicit, but different, network requested by the user.
      else if (cue && entry.networkCode) {
        if (entry.networkCode !== cue.code) continue;
        const haystack = fields.map(field => compact(field.body)).join(' ');
        if (component && matchesComponent(entry, component) && (!component.remainder || haystack.includes(component.remainder))) result = {
          score: cue.kind === 'fuzzy' ? cue.score : 86, kind: cue.kind,
          matchedText: `${component.term} · ${entry.parcelSuffix}`, matchScope: 'component',
        };
        else if (!component && (!cue.remainder || haystack.includes(cue.remainder))) result = {
          score: cue.score, kind: cue.kind,
          matchedText: `${entry.networkNameZh} / ${entry.networkNameEn}`, matchScope: 'network',
        };
      } else if (component && entry.networkCode) {
        const haystack = fields.map(field => compact(field.body)).join(' ');
        if (matchesComponent(entry, component) && (!component.remainder || haystack.includes(component.remainder))) result = {
          score: 86, kind: 'partial', matchedText: `${component.term} · ${entry.parcelSuffix}`, matchScope: 'component',
        };
      } else {
        const bodyCompact = compact(parsed.body);
        const tokens = parsed.body.split(' ').filter(Boolean);
        const partial = shortCode ? fields.find(field => field.normalized.split(' ').includes(queryToken))
          : fields.find(field => bodyCompact && (compact(field.body).includes(bodyCompact) || tokens.every(token => compact(field.body).includes(compact(token)))));
        if (partial) result = { score: partial.canonical ? 90 : 88, kind: 'partial', matchedText: partial.value };
        else if (!parsed.body && (parsed.hemisphere || parsed.numericParts.length)) result = { score: 80, kind: 'partial', matchedText: entry.canonicalName };
        else {
          let fuzzy = null;
          for (const field of fields) {
            for (const word of unique([compact(field.body), ...field.body.split(' ')])) {
              const similarity = approximate(bodyCompact, word);
              if (similarity !== null && (!fuzzy || similarity > fuzzy.similarity)) fuzzy = { similarity, value: field.value };
            }
          }
          if (fuzzy) result = { score: 60 + fuzzy.similarity * 10, kind: 'fuzzy', matchedText: fuzzy.value };
        }
      }
    }
    if (result) results.push({ entry, ...result });
  }
  const maximum = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : 512;
  return results.sort((a, b) => b.score - a.score || a.entry.id - b.entry.id).slice(0, maximum);
}
