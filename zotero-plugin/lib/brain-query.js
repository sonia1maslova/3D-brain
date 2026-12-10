/* Shared MNI152 coordinate & brain-region query helper for Zotero 7–11 & Node tests. */
(function (root) {
  'use strict';

  const BASE_URL = 'https://3d-brain.pages.dev/';

  const ATLAS_OPTIONS = [
    { id: 'anatomical-mni152', zh: 'Harvard–Oxford 解剖组合', en: 'Harvard–Oxford (139)' },
    { id: 'aal3', zh: 'AAL3 解剖图谱 (166区)', en: 'AAL3 Anatomical (166)' },
    { id: 'brainnetome246', zh: 'Brainnetome 246 脑网络组', en: 'Brainnetome 246' },
    { id: 'glasser360', zh: 'Glasser 360 (HCP-MMP1.0)', en: 'Glasser 360 (HCP-MMP1.0)' },
    { id: 'brodmann', zh: 'Brodmann 分区 (78区)', en: 'Brodmann Areas (78)' },
    { id: 'schaefer100', zh: 'Schaefer 100', en: 'Schaefer 100' },
    { id: 'schaefer200', zh: 'Schaefer 200', en: 'Schaefer 200' },
    { id: 'desikan-killiany', zh: 'Desikan–Killiany (83区)', en: 'Desikan–Killiany (83)' },
    { id: 'destrieux2009', zh: 'Destrieux 2009 (148区)', en: 'Destrieux 2009 (148)' },
    { id: 'hcp1065-tracts', zh: 'HCP-1065 白质纤维束 · 流线 (46束)', en: 'HCP-1065 WM Tractography (46)' },
  ];

  const NUM = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';

  function normalizeText(raw) {
    return String(raw || '')
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
      .replace(/([A-Za-z])-\s*[\r\n]+\s*(?=[A-Za-z])/g, '$1')
      .replace(/[\u2212\u2013\u2014\uFE63\uFF0D]/g, '-')
      .replace(/[\uFF0C\u3001]/g, ',')
      .replace(/[\uFF1B]/g, ';')
      .replace(/\u00A0/g, ' ');
  }

  function isPlausibleMni(x, y, z) {
    return (
      Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) &&
      Math.abs(x) <= 100 &&
      y >= -130 && y <= 110 &&
      z >= -90 && z <= 120
    );
  }

  function formatCoord(point) {
    return point.map(n => {
      const r = Number(Number(n).toFixed(1));
      return Object.is(r, -0) ? '0' : String(r);
    }).join(', ');
  }

  function formatCoordCompact(point) {
    return point.map(n => {
      const r = Number(Number(n).toFixed(1));
      return Object.is(r, -0) ? '0' : String(r);
    }).join(',');
  }

  function dedupeCoordinates(coords) {
    const seen = new Set();
    const out = [];
    for (const pt of coords) {
      const key = formatCoordCompact(pt);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(pt);
    }
    return out;
  }

  /**
   * Extract MNI152 coordinate(s) or a brain region term from text selected in a Zotero PDF.
   * Supports:
   *  - (-42, 18, 24), [-42, 18, 24], −42, 18, 24
   *  - -42  18  24  /  -42\t18\t24 (PDF tables)
   *  - x = -42, y = 18, z = 24
   *  - Multiple coordinate triples in a highlighted table block
   *  - Short region names / abbreviations (e.g., Hippocampus, rIFG, BA44, 海马)
   */
  function extractBrainQueryFromSelection(rawText) {
    const normalized = normalizeText(rawText).trim();
    if (!normalized) return null;

    const coords = [];

    // 1. Explicit labeled coordinates: x = -42, y = 18, z = 24
    const xyzRe = new RegExp(
      `\\bx\\s*[:=]?\\s*(${NUM})\\s*[,;\\s]+y\\s*[:=]?\\s*(${NUM})\\s*[,;\\s]+z\\s*[:=]?\\s*(${NUM})`,
      'gi',
    );
    let m;
    while ((m = xyzRe.exec(normalized)) !== null) {
      const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (isPlausibleMni(pt[0], pt[1], pt[2])) coords.push(pt);
    }

    // 2. Parenthesized / bracketed triples: (-42, 18, 24) or [-42 18 24]
    if (!coords.length) {
      const bracketRe = new RegExp(
        `[\\(\\[]\\s*(?:MNI(?:152)?\\s*[:=]?\\s*)?(${NUM})\\s*(?:[,;]\\s*|\\s+)(${NUM})\\s*(?:[,;]\\s*|\\s+)(${NUM})\\s*[\\)\\]]`,
        'gi',
      );
      while ((m = bracketRe.exec(normalized)) !== null) {
        const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (isPlausibleMni(pt[0], pt[1], pt[2])) coords.push(pt);
      }
    }

    // 3. Bare comma/tab/space triples per line (or direct short selection)
    if (!coords.length) {
      const lines = normalized.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
      const bareTripleRe = new RegExp(
        `(?:^|[^\\d.])(${NUM})\\s*(?:[,;]\\s*|\\t+|\\s+)(${NUM})\\s*(?:[,;]\\s*|\\t+|\\s+)(${NUM})(?=$|[^\\d.])`,
        'g',
      );
      for (const line of lines) {
        // Avoid matching single-line narrative prose with random numbers unless the line is concise or explicitly mentions MNI
        const hasMniWord = /\bmni(?:152)?\b/i.test(line);
        const areaList = /\b(?:b\.?a\.?|brodmann(?:\s+areas?)?|areas?)\s*\d/i.test(line);
        if (areaList && !hasMniWord && !/\bx\s*,\s*y\s*,\s*z\b/i.test(line)) continue;
        const coordinatesLine = areaList ? line.slice(line.search(/\bmni(?:152)?\b|\bx\s*,\s*y\s*,\s*z\b/i)) : line;
        const stripped = coordinatesLine.replace(/\bmni(?:152)?\s*[:=]?\s*/i, '').trim();
        const isPureNumericRow = new RegExp(`^${NUM}(?:\\s*(?:[,;]\\s*|\\s+)${NUM}){2}$`).test(stripped);
        if (!hasMniWord && !isPureNumericRow && line.length > 96) continue;
        bareTripleRe.lastIndex = 0;
        while ((m = bareTripleRe.exec(stripped)) !== null) {
          const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
          // Reject plain years or monotonically small integer lists like "1, 2, 3" when not pure MNI selection
          const isTinyCount = pt[0] >= 0 && pt[1] >= 0 && pt[2] >= 0 && pt[0] <= 5 && pt[1] <= 5 && pt[2] <= 5 && !isPureNumericRow && !hasMniWord;
          if (!isTinyCount && isPlausibleMni(pt[0], pt[1], pt[2])) {
            coords.push(pt);
          }
        }
      }
    }

    const uniqueCoords = dedupeCoordinates(coords);
    if (uniqueCoords.length) {
      return {
        kind: 'coordinate',
        coordinate: uniqueCoords[0],
        coordinates: uniqueCoords,
        rawText: normalized,
      };
    }

    // 4. Short anatomical / region name lookup (skip multi-sentence paragraphs)
    const compact = normalized.replace(/\s+/g, ' ').replace(/(?:\s*\[\d+(?:[\s,–-]+\d+)*\]|[\s.,，。;；:])+$/gu, '').trim();
    const sentenceCheck = compact.replace(/\b(?:[LR]\.|B\.A\.)\s*/gi, ' ');
    if (compact.length >= 2 && compact.length <= 96 && !/[。！？.!?]\s+\S/.test(sentenceCheck)) {
      return {
        kind: 'region',
        query: compact,
        coordinate: null,
        coordinates: [],
        rawText: compact,
      };
    }

    return null;
  }

  function buildAppUrl({
    baseUrl = BASE_URL,
    atlasId = '',
    coordinate = null,
    query = '',
    lang = 'zh',
    embed = false,
    asHash = false,
  } = {}) {
    const params = new URLSearchParams();
    if (embed && !asHash) params.set('embed', '1');
    if (atlasId) params.set('atlas', atlasId);
    if (Array.isArray(coordinate) && coordinate.length === 3 && coordinate.every(Number.isFinite)) {
      params.set('mni', formatCoordCompact(coordinate));
    } else if (query && String(query).trim()) {
      params.set('q', String(query).trim());
    }
    if (lang === 'en') params.set('lang', 'en');
    const serialized = params.toString().replace(/mni=([^&]+)/, m => m.replaceAll('%2C', ','));
    if (asHash) return serialized ? `#${serialized}` : '';
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    return serialized ? `${cleanBase}?${serialized}` : cleanBase;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function atlasLabel(atlasId, lang) {
    const found = ATLAS_OPTIONS.find(a => a.id === atlasId);
    if (!found) return atlasId || (lang === 'en' ? 'Default Atlas' : '默认图谱');
    return lang === 'en' ? found.en : found.zh;
  }

  function buildZoteroNoteEntryHtml({
    coordinate = null,
    query = '',
    atlasId = 'anatomical-mni152',
    memo = '',
    pageLabel = '',
    lang = 'zh',
  } = {}) {
    const en = lang === 'en';
    const shareUrl = buildAppUrl({ atlasId, coordinate, query, lang, embed: false });
    const targetText = coordinate
      ? `MNI152 (${formatCoord(coordinate)} mm)`
      : String(query || '').trim();
    const parts = [
      `<strong>${escapeHtml(targetText)}</strong>`,
      ` · ${escapeHtml(atlasLabel(atlasId, lang))}`,
    ];
    if (pageLabel) parts.push(` · ${en ? 'p.' : '第'} ${escapeHtml(pageLabel)}${en ? '' : ' 页'}`);
    if (memo && memo.trim()) parts.push(` — ${escapeHtml(memo.trim())}`);
    parts.push(` (<a href="${escapeHtml(shareUrl)}">${en ? 'Open in 3D_brain' : '在 3D_brain 中查看'}</a>)`);
    return `<li>${parts.join('')}</li>`;
  }

  const api = {
    BASE_URL,
    ATLAS_OPTIONS,
    normalizeText,
    isPlausibleMni,
    formatCoord,
    formatCoordCompact,
    extractBrainQueryFromSelection,
    buildAppUrl,
    buildZoteroNoteEntryHtml,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.ThreeDBrainQuery = api;
  }
})(this && typeof this === 'object' ? this : (typeof globalThis !== 'undefined' ? globalThis : {}));
