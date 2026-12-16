/* Shared MNI152 / stereotaxic coordinate & brain-region query helper for Zotero 7–11 & Node tests. */
(function (root) {
  'use strict';

  const BASE_URL = 'https://sonia1maslova.github.io/3D-brain/';
  const ANIMAL_BASE_URL = 'https://sonia1maslova.github.io/3D-brain/animal/';

  const ATLAS_OPTIONS = [
    { id: 'anatomical-mni152', zh: 'Harvard–Oxford 解剖组合', en: 'Harvard–Oxford', count: 139, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'aal3', zh: 'AAL3 解剖图谱', en: 'AAL3 Anatomical', count: 166, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'brainnetome246', zh: 'Brainnetome 246 脑网络组', en: 'Brainnetome 246', count: 246, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'glasser360', zh: 'Glasser 360 (HCP-MMP1.0)', en: 'Glasser 360 (HCP-MMP1.0)', count: 360, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'brodmann', zh: 'Brodmann 分区', en: 'Brodmann Areas', count: 78, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'schaefer100', zh: 'Schaefer 100', en: 'Schaefer 100', count: 100, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'schaefer200', zh: 'Schaefer 200', en: 'Schaefer 200', count: 200, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'desikan-killiany', zh: 'Desikan–Killiany', en: 'Desikan–Killiany', count: 83, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'destrieux2009', zh: 'Destrieux 2009', en: 'Destrieux 2009', count: 148, tissue: 'gray-matter', edition: 'human', coordParam: 'mni' },
    { id: 'hcp1065-tracts', zh: 'HCP-1065 白质纤维束 · 流线', en: 'HCP-1065 WM Tractography', count: 46, tissue: 'white-matter', edition: 'human', coordParam: 'mni' },
    { id: 'mouse-ccfv3', zh: '小鼠 Allen CCFv3', en: 'Mouse Allen CCFv3', count: 146, tissue: 'animal', edition: 'animal', coordParam: 'coord' },
    { id: 'macaque-nmt2', zh: '猕猴 NMT v2.1 · CHARM+SARM', en: 'Macaque NMT v2.1 (CHARM+SARM)', count: 174, tissue: 'animal', edition: 'animal', coordParam: 'coord' },
  ];

  const NUM = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
  const PM_NUM = '(?:±|\\+/-|[+-])?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';

  const WHITE_MATTER_RE = new RegExp(
    '(?:\\b(?:uncinate|arcuate|cingulum|fornix|callosum|corpus\\s+callosum|fasciculus|lemniscus|peduncle|corona\\s+radiata|internal\\s+capsule|optic\\s+radiation|corticospinal|cortico-?spinal|thalamic\\s+radiation|SLF|ILF|IFOF|UF|AF|CST|ATR|PTR|OR|MLF|MCP|ICP|SCP|CC|FX|CG|UNC)\\b|白质|纤维束|钩束|弓状束|上纵束|下纵束|下额枕束|皮质脊髓束|胼胝体|穹窿|扣带束|视辐射|内囊|放射冠)',
    'i',
  );

  const ANIMAL_MOUSE_RE = /(?:\b(?:mouse|mice|murine|ccfv3|allen\s+brain|bregma|ca1|ca3|dentate\s+gyrus|vta|nacc|bla|cea|pag|pvn|scn|m2|infralimbic|prelimbic)\b|小鼠|大鼠|前囟)/i;
  const ANIMAL_MACAQUE_RE = /(?:\b(?:macaque|monkey|rhesus|nmt\s*v?2|ebz|ear\s*bar|charm|sarm|fef|lip|vip|mst|te[ao]?)\b|猕猴|恒河猴|耳杆)/i;

  const NEURO_POPUP_TERM_RE = new RegExp(
    '(?:' +
      '\\b(?:b\\.?a\\.?\\s*\\d{1,2}|brodmann(?:\\s+areas?)?\\s*\\d{1,2})\\b|' +
      '\\b(?:gyrus|gyri|sulcus|sulci|cortex|cortices|cortical|subcortical|lobe|lobule|nucleus|nuclei|tract|fasciculus|peduncle|capsule|commissure|operculum|opercular|pole|polar|precuneus|cuneus|lingual|fusiform|calcarine|parahippocamp\\w*|hippocamp\\w*|amygdal\\w*|thalam\\w*|hypothalam\\w*|striat\\w*|caudate|putamen|pallid\\w*|globus|accumbens|insula\\w*|cerebell\\w*|vermis|brainstem|midbrain|pons|medulla|substantia|coeruleus|habenula|claustrum|septum|fornix|cingul\\w*|prefrontal|orbitofrontal|frontal|parietal|temporal|occipital|precentral|postcentral|paracentral|supramarginal|angular|entorhinal|perirhinal|retrosplenial|somatosensory|premotor|supplementary\\s+motor|auditory|visual|olfactory|piriform|broca|wernicke|hentschl|heschl)\\b|' +
      '\\b(?:[lrLR]?\\s*(?:PFC|DLPFC|VLPFC|DMPFC|VMPFC|MPFC|OFC|IFG|MFG|SFG|ITG|MTG|STG|STS|IPL|SPL|IPS|TPJ|SMA|pre-?SMA|ACC|dACC|sgACC|rACC|PCC|RSC|MCC|A1|V1|V2|V3|V4|V5|MT|M1|S1|FEF|FFA|PPA|EBA|VWFA|AG|SMG|AI|aINS|pINS|NAc|NAcc|VS|VTA|SNc|SNr|LC|PAG|STN|GPe|GPi|MD|LGN|MGN|DMN|FPN|DAN|VAN|SN|SLF|ILF|IFOF|UF|AF|CST|ATR|CC|CA1|CA2|CA3|DG|BLA|CeA))\\b|' +
      '(?:大脑|脑区|皮层|皮质|脑回|脑沟|脑叶|核团|纤维束|白质|灰质|额叶|顶叶|颞叶|枕叶|岛叶|脑岛|边缘叶|扣带|楔前叶|楔叶|舌回|梭状回|海马|杏仁核|杏仁体|丘脑|下丘脑|纹状体|尾状核|壳核|苍白球|伏隔核|蓝斑|黑质|红核|小脑|脑干|中脑|脑桥|延髓|胼胝体|穹窿|内囊|钩束|弓状束|纵束|视皮层|运动皮层|感觉皮层|前额叶|眶额|布罗卡|韦尼克|中央前回|中央后回|角回|缘上回|颞极|额下回|额中回|额上回|颞上回|颞中回|颞下回)' +
    ')',
    'i',
  );

  const POPUP_NOISE_RE = /^(?:(?:table|fig(?:ure)?|panel|box|eq(?:uation)?|section|step|model|exp(?:eriment)?|study|session|run|block|trial|group|subject|patient|control)\s*[#.\dA-Za-z-]*|p\s*[<=>≤≥]\s*[\d.e-]+|n\s*=\s*\d+|r\s*=\s*-?[\d.]+|t\s*\(\d+\)\s*=\s*-?[\d.]+|f\s*\(\d+,\s*\d+\)\s*=\s*[\d.]+|z\s*=\s*-?[\d.]+|d\s*=\s*-?[\d.]+|ci\s*[:=].*|doi\s*[:/].*|https?:\/\/.*|\d{4}(?:[,\s–-]+\d{4})*|[\d.,\s%+-]+)$/i;

  function getAtlasMeta(atlasId) {
    return ATLAS_OPTIONS.find(a => a.id === atlasId) || ATLAS_OPTIONS[0];
  }

  function resolveTargetAtlasId(
    parsed,
    preferredAtlasId,
    preferredHumanAtlasId = 'anatomical-mni152',
  ) {
    const humanMeta = getAtlasMeta(preferredHumanAtlasId);
    const fallbackHumanId = humanMeta.edition === 'human' && humanMeta.tissue === 'gray-matter'
      ? humanMeta.id
      : 'anatomical-mni152';
    if (!parsed) return getAtlasMeta(preferredAtlasId).id;
    if (parsed.suggestedAtlasId) return getAtlasMeta(parsed.suggestedAtlasId).id;

    const prefMeta = getAtlasMeta(preferredAtlasId);
    if (parsed.edition === 'animal') {
      return prefMeta.edition === 'animal' ? prefMeta.id : 'mouse-ccfv3';
    }
    if (prefMeta.edition === 'animal') return fallbackHumanId;
    if (parsed.kind === 'region' && prefMeta.tissue === 'white-matter') return fallbackHumanId;
    return prefMeta.id;
  }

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

  function isPlausibleStereotaxic(ml, ap, dv) {
    return (
      Number.isFinite(ml) && Number.isFinite(ap) && Number.isFinite(dv) &&
      Math.abs(ml) <= 45 &&
      Math.abs(ap) <= 45 &&
      Math.abs(dv) <= 45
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

  function dedupeCoordinateItems(items) {
    const seen = new Set();
    const out = [];
    for (const item of items) {
      const key = formatCoordCompact(item.point);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  function cleanRowLabel(rawPrefix) {
    const cleaned = String(rawPrefix || '')
      .replace(/\b(?:b\.?a\.?|brodmann(?:\s+areas?)?)\s*\d+(?:\s*[/,–-]\s*\d+)*/gi, ' ')
      .replace(/\b(?:mni(?:152)?|tal(?:airach)?|x\s*,?\s*y\s*,?\s*z|peak|coord(?:inate)?s?|cluster)\b[:=\s]*/gi, ' ')
      .replace(/[\t|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?:\s+[+-]?\d+(?:\.\d+)?)+$/g, '')
      .replace(/^[\s:;,\-–—•·()[\]]+|[\s:;,\-–—•·()[\]]+$/g, '')
      .trim();
    if (!cleaned || /^[\d.\s+-]+$/.test(cleaned)) return '';
    return cleaned.length > 40 ? `${cleaned.slice(0, 39)}…` : cleaned;
  }

  function extractStereotaxicItems(normalized) {
    const re = new RegExp(
      `\\b(?:A\\/?P|AP)\\s*[:=]?\\s*(${PM_NUM})\\s*(?:mm)?\\s*[,;\\s]+(?:M\\/?L|ML)\\s*[:=]?\\s*(${PM_NUM})\\s*(?:mm)?\\s*[,;\\s]+(?:D\\/?V|DV)\\s*[:=]?\\s*(${PM_NUM})\\s*(?:mm)?`,
      'gi',
    );
    const items = [];
    let m;
    while ((m = re.exec(normalized)) !== null) {
      const ap = Number(m[1].replace(/^(?:±|\+\/-)/, ''));
      const rawMl = m[2];
      const bilateral = /^(?:±|\+\/-)/.test(rawMl);
      const mlVal = Number(rawMl.replace(/^(?:±|\+\/-)/, ''));
      const dv = Number(m[3].replace(/^(?:±|\+\/-)/, ''));
      if (!isPlausibleStereotaxic(mlVal, ap, dv)) continue;
      if (bilateral && mlVal !== 0) {
        items.push({ point: [-Math.abs(mlVal), ap, dv], label: 'L' });
        items.push({ point: [Math.abs(mlVal), ap, dv], label: 'R' });
      } else {
        items.push({ point: [mlVal, ap, dv], label: '' });
      }
    }
    if (!items.length) return null;
    const uniqueItems = dedupeCoordinateItems(items);
    const maxAbs = Math.max(...uniqueItems.flatMap(it => it.point.map(Math.abs)));
    const isMacaque = ANIMAL_MACAQUE_RE.test(normalized) || maxAbs > 10;
    const suggestedAtlasId = isMacaque ? 'macaque-nmt2' : 'mouse-ccfv3';
    return {
      kind: 'coordinate',
      coordinate: uniqueItems[0].point,
      coordinates: uniqueItems.map(it => it.point),
      coordinateItems: uniqueItems,
      space: isMacaque ? 'NMTv2.1-EBZ' : 'AllenCCFv3-Bregma',
      edition: 'animal',
      suggestedAtlasId,
      rawText: normalized,
    };
  }

  function isSuspiciousTinyOrStatTriple(a, b, c, { isPureNumericRow, hasMniWord }) {
    if (hasMniWord) return false;
    const vals = [a, b, c];
    const allPositive = vals.every(v => v >= 0);
    const allFractionalP = vals.every(v => v > 0 && v < 1);
    if (allFractionalP) return true;
    const allTiny = allPositive && vals.every(v => v <= 5);
    if (allTiny && !isPureNumericRow) return true;
    if (allTiny && isPureNumericRow && ((a === 1 && b === 2 && c === 3) || (a === b && b === c && a <= 4))) {
      return true;
    }
    return false;
  }

  function pickBestTableTriple(line, hasMniWord) {
    const blank = match => ' '.repeat(match.length);
    // Strip explicit Brodmann/stat annotations while preserving exact character offsets.
    const sanitized = line
      .replace(/\b(?:b\.?a\.?|brodmann(?:\s+areas?)?)\s*\d+(?:\s*[/,–-]\s*\d+)*/gi, blank)
      .replace(/\bp\s*[<=>≤≥]\s*[\d.e-]+/gi, blank)
      .replace(/\b(?:k|voxels?|cluster)\s*[:=]\s*\d+/gi, blank)
      .replace(/\b(?:t|z|f)\s*(?:\(\d+(?:,\s*\d+)?\))?\s*[:=]\s*[+-]?\d+(?:\.\d+)?/gi, blank);

    const tokenRe = new RegExp(`(^|[^\\dA-Za-z.])(${NUM})(?=$|[^\\dA-Za-z.])`, 'g');
    const tokens = [];
    let tm;
    while ((tm = tokenRe.exec(sanitized)) !== null) {
      const start = tm.index + tm[1].length;
      const raw = tm[2];
      const num = Number(raw);
      tokens.push({
        raw,
        num,
        start,
        end: start + raw.length,
        hasDecimal: raw.includes('.'),
        isNegative: raw.startsWith('-'),
      });
    }
    if (tokens.length < 3) return null;

    const candidates = [];
    for (let i = 0; i <= tokens.length - 3; i++) {
      const t0 = tokens[i];
      const t1 = tokens[i + 1];
      const t2 = tokens[i + 2];
      const gap1 = sanitized.slice(t0.end, t1.start);
      const gap2 = sanitized.slice(t1.end, t2.start);
      if (!/^(?:\s*[,;/]\s*|\t+|\s+)$/.test(gap1) || !/^(?:\s*[,;/]\s*|\t+|\s+)$/.test(gap2)) continue;
      if (!isPlausibleMni(t0.num, t1.num, t2.num)) continue;

      // Reject pure year triples or p-value triples.
      if ([t0.num, t1.num, t2.num].every(v => v > 0 && v < 1)) continue;

      let score = 0;
      const decimals = [t0, t1, t2].filter(t => t.hasDecimal).length;
      const negatives = [t0, t1, t2].filter(t => t.isNegative).length;
      const ints = 3 - decimals;

      // Real MNI coordinates in fMRI tables are overwhelmingly integers (or all uniformly 1 decimal),
      // often include at least one negative value, and have spread > 0.
      if (ints === 3) score += 28;
      else if (decimals === 3) score += 10;
      else score -= 18; // Mixing integer k/BA with decimal t-value like (85, 24, 5.42)

      if (negatives >= 1) score += 16;
      if (gap1.includes(',') && gap2.includes(',')) score += 14;
      if (gap1.includes('/') && gap2.includes('/')) score += 12;

      // Penalize a leading integer that looks like a cluster size k immediately followed by a negative x coord.
      const prev = tokens[i - 1];
      const next = tokens[i + 3];
      if (!t0.isNegative && t0.num >= 20 && t1.isNegative && next && !next.hasDecimal && isPlausibleMni(t1.num, t2.num, next.num)) {
        score -= 22;
      }
      // Bonus if preceded by a big cluster integer (>100) or followed by a decimal t/Z stat!
      if (prev && !prev.hasDecimal && prev.num > 100) score += 14;
      if (next && next.hasDecimal && Math.abs(next.num) < 40) score += 14;
      if (hasMniWord) score += 10;

      // Mild preference for consistent precision and non-tiny values
      if ([t0.num, t1.num, t2.num].every(v => v >= 0 && v <= 5) && !hasMniWord) score -= 30;

      candidates.push({
        point: [t0.num, t1.num, t2.num],
        start: t0.start,
        score,
      });
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score || a.start - b.start);
    const best = candidates[0];
    if (best.score < 0 && !hasMniWord) return null;
    const label = cleanRowLabel(line.slice(0, best.start));
    return { point: best.point, label };
  }

  /**
   * Extract MNI152 / stereotaxic coordinate(s) or a brain region term from text selected in a Zotero PDF.
   *
   * @param {string} rawText
   * @param {{ mode?: 'manual' | 'popup' }} [options]
   */
  function extractBrainQueryFromSelection(rawText, { mode = 'manual' } = {}) {
    const normalized = normalizeText(rawText).trim();
    if (!normalized) return null;

    const isTalairach = /\btal(?:airach)?\b/i.test(normalized);
    const hasMniWord = /\bmni(?:152)?\b/i.test(normalized);

    // 0. Rodent / Macaque stereotaxic notation: AP: -2.0, ML: ±1.5, DV: -1.8
    const stereo = extractStereotaxicItems(normalized);
    if (stereo) return stereo;

    const items = [];

    // 1a. Interleaved labeled coordinates: x = -42, y = 18, z = 24
    const xyzRe = new RegExp(
      `\\bx\\s*[:=]?\\s*(${NUM})\\s*[,;\\s]+y\\s*[:=]?\\s*(${NUM})\\s*[,;\\s]+z\\s*[:=]?\\s*(${NUM})`,
      'gi',
    );
    let m;
    while ((m = xyzRe.exec(normalized)) !== null) {
      const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (isPlausibleMni(pt[0], pt[1], pt[2])) {
        items.push({ point: pt, label: cleanRowLabel(normalized.slice(Math.max(0, m.index - 48), m.index)) });
      }
    }

    // 1b. Grouped labeled coordinates: x, y, z = -42, 18, 24
    if (!items.length) {
      const groupedXyzRe = new RegExp(
        `\\bx\\s*,\\s*y\\s*,\\s*z\\s*[:=]\\s*[\\(\\[]?\\s*(${NUM})\\s*(?:[,;/]\\s*|\\s+)(${NUM})\\s*(?:[,;/]\\s*|\\s+)(${NUM})`,
        'gi',
      );
      while ((m = groupedXyzRe.exec(normalized)) !== null) {
        const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (isPlausibleMni(pt[0], pt[1], pt[2])) {
          items.push({ point: pt, label: cleanRowLabel(normalized.slice(Math.max(0, m.index - 48), m.index)) });
        }
      }
    }

    // 2. Parenthesized / bracketed triples (including trailing "; Z = 4.82", ", t = 5.1", "mm", or "/" separators)
    if (!items.length) {
      const bracketRe = new RegExp(
        `[\\(\\[]\\s*(?:(?:MNI(?:152)?|Tal(?:airach)?)\\s*[:=]?\\s*)?(${NUM})\\s*(?:[,;/]\\s*|\\s+)(${NUM})\\s*(?:[,;/]\\s*|\\s+)(${NUM})\\s*(?:mm)?(?:\\s*[;,][^\\)\\]]{0,48})?[\\)\\]]`,
        'gi',
      );
      while ((m = bracketRe.exec(normalized)) !== null) {
        const pt = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (isPlausibleMni(pt[0], pt[1], pt[2]) && !isSuspiciousTinyOrStatTriple(pt[0], pt[1], pt[2], { isPureNumericRow: false, hasMniWord })) {
          const lineStart = normalized.lastIndexOf('\n', m.index) + 1;
          items.push({ point: pt, label: cleanRowLabel(normalized.slice(lineStart, m.index)) });
        }
      }
    }

    // 3. Bare / table-row triples per line (column-aware, handles BA / cluster k / t / Z / p / slash)
    if (!items.length) {
      const lines = normalized.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
      const pureRowRe = new RegExp(`^${NUM}(?:\\s*(?:[,;/]\\s*|\\s+)${NUM}){2}$`);
      for (const line of lines) {
        const lineHasMni = /\bmni(?:152)?\b|\bx\s*,\s*y\s*,\s*z\b/i.test(line);
        const areaOnlyList = /\b(?:b\.?a\.?|brodmann(?:\s+areas?)?|areas?)\s*\d+(?:\s*,\s*\d+){2,}/i.test(line);
        if (areaOnlyList && !lineHasMni) continue;
        const strippedForPure = line.replace(/\b(?:mni(?:152)?|tal(?:airach)?)\s*[:=]?\s*/i, '').trim();
        const isPureNumericRow = pureRowRe.test(strippedForPure);
        if (!lineHasMni && !isPureNumericRow && lines.length === 1 && line.length > 110) continue;

        const picked = pickBestTableTriple(line, lineHasMni || isPureNumericRow);
        if (picked && !isSuspiciousTinyOrStatTriple(picked.point[0], picked.point[1], picked.point[2], { isPureNumericRow, hasMniWord: lineHasMni })) {
          items.push(picked);
        }
      }
    }

    const uniqueItems = dedupeCoordinateItems(items);
    if (uniqueItems.length) {
      return {
        kind: 'coordinate',
        coordinate: uniqueItems[0].point,
        coordinates: uniqueItems.map(it => it.point),
        coordinateItems: uniqueItems,
        space: isTalairach && !hasMniWord ? 'talairach' : 'MNI152',
        edition: 'human',
        suggestedAtlasId: null,
        rawText: normalized,
      };
    }

    // 4. Short anatomical / region name lookup (skip multi-sentence paragraphs)
    const compact = normalized
      .replace(/\s+/g, ' ')
      .replace(/(?:\s*\[\d+(?:[\s,–-]+\d+)*\]|[\s.,，。;；:])+$/gu, '')
      .trim();
    const sentenceCheck = compact.replace(/\b(?:[LR]\.|B\.A\.)\s*/gi, ' ');
    const maxLen = mode === 'popup' ? 60 : 96;
    if (compact.length >= 2 && compact.length <= maxLen && !/[。！？.!?]\s+\S/.test(sentenceCheck)) {
      if (mode === 'popup') {
        if (POPUP_NOISE_RE.test(compact)) return null;
        if (!NEURO_POPUP_TERM_RE.test(compact)) return null;
      }
      let suggestedAtlasId = null;
      let edition = 'human';
      if (WHITE_MATTER_RE.test(compact)) {
        suggestedAtlasId = 'hcp1065-tracts';
      } else if (ANIMAL_MOUSE_RE.test(compact) && /\b(?:mouse|mice|ccfv3|bregma|allen)\b|小鼠|前囟/i.test(compact)) {
        suggestedAtlasId = 'mouse-ccfv3';
        edition = 'animal';
      } else if (ANIMAL_MACAQUE_RE.test(compact) && /\b(?:macaque|monkey|rhesus|nmt|ebz|charm|sarm)\b|猕猴|恒河猴/i.test(compact)) {
        suggestedAtlasId = 'macaque-nmt2';
        edition = 'animal';
      }
      return {
        kind: 'region',
        query: compact,
        coordinate: null,
        coordinates: [],
        coordinateItems: [],
        edition,
        suggestedAtlasId,
        rawText: compact,
      };
    }

    return null;
  }

  function buildAppUrl({
    baseUrl = '',
    edition = '',
    atlasId = '',
    coordinate = null,
    coordParam = '',
    regionIds = null,
    query = '',
    lang = 'zh',
    embed = false,
    host = '',
    theme = '',
    asHash = false,
    bridgeKind = '',
    seq = null,
    clear = false,
    auto = false,
    pluginVersion = '',
  } = {}) {
    const meta = atlasId ? ATLAS_OPTIONS.find(a => a.id === atlasId) : null;
    const resolvedEdition = edition || meta?.edition || 'human';
    const resolvedCoordParam = coordParam || meta?.coordParam || (resolvedEdition === 'animal' ? 'coord' : 'mni');
    const params = new URLSearchParams();

    if (asHash) {
      if (bridgeKind) params.set('b', bridgeKind);
      if (Number.isInteger(seq) && seq >= 0) params.set('seq', String(seq));
      if (atlasId) params.set('atlas', atlasId);
      if (clear) {
        params.set('clear', '1');
      } else if (Array.isArray(coordinate) && coordinate.length === 3 && coordinate.every(Number.isFinite)) {
        params.set(resolvedCoordParam, formatCoordCompact(coordinate));
      } else if (Array.isArray(regionIds) && regionIds.length) {
        params.set('region', regionIds.join(','));
      } else if (query && String(query).trim()) {
        params.set('q', String(query).trim());
        if (auto) params.set('auto', '1');
      }
      if (lang === 'en' || (bridgeKind && lang === 'zh')) params.set('lang', lang);
      if (theme === 'dark' || theme === 'light') params.set('theme', theme);
      const serializedHash = params.toString()
        .replace(/(?:mni|coord)=([^&]+)/, m => m.replaceAll('%2C', ','))
        .replace(/region=([^&]+)/, m => m.replaceAll('%2C', ','));
      return serializedHash ? `#${serializedHash}` : '';
    }

    if (embed === 'companion' || embed === 'mini') params.set('embed', embed);
    else if (embed) params.set('embed', '1');
    if (host) params.set('host', host);
    if (theme === 'dark' || theme === 'light') params.set('theme', theme);
    if (pluginVersion) params.set('zv', pluginVersion);
    if (atlasId) params.set('atlas', atlasId);
    if (Array.isArray(coordinate) && coordinate.length === 3 && coordinate.every(Number.isFinite)) {
      params.set(resolvedCoordParam, formatCoordCompact(coordinate));
    } else if (Array.isArray(regionIds) && regionIds.length) {
      params.set('region', regionIds.join(','));
    } else if (query && String(query).trim()) {
      params.set('q', String(query).trim());
      if (auto) params.set('auto', '1');
    }
    if (lang === 'en') params.set('lang', 'en');

    const serialized = params.toString()
      .replace(/(?:mni|coord)=([^&]+)/, m => m.replaceAll('%2C', ','))
      .replace(/region=([^&]+)/, m => m.replaceAll('%2C', ','));
    const rawBase = baseUrl || (resolvedEdition === 'animal' ? ANIMAL_BASE_URL : BASE_URL);
    const cleanBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
    return serialized ? `${cleanBase}?${serialized}` : cleanBase;
  }

  function parseBridgeStateHash(hashOrUrl) {
    const raw = String(hashOrUrl || '');
    const idx = raw.indexOf('#');
    const clean = (idx >= 0 ? raw.slice(idx + 1) : raw).trim();
    if (!clean) return null;
    const params = new URLSearchParams(clean);
    if (params.get('b') !== 'state') return null;
    const ack = Number(params.get('ack') || '0');
    const edition = params.get('ed') === 'animal' ? 'animal' : 'human';
    const mode = params.get('mode') === 'surface' ? 'surface' : 'volume';
    const atlasId = params.get('atlas') || '';
    const space = params.get('space') || (edition === 'animal' ? '' : 'MNI152NLin6Asym');
    const rawPoint = params.get('mni') || params.get('coord') || '';
    let coordinate = null;
    if (rawPoint) {
      const nums = rawPoint.split(',').map(Number);
      if (nums.length === 3 && nums.every(Number.isFinite)) coordinate = nums;
    }
    const rawRid = params.get('rid') || '';
    const regionIds = rawRid
      ? rawRid.split(',').map(Number).filter(Number.isInteger)
      : [];
    const regionName = params.get('rname') || '';
    const yeo7 = params.get('yeo7') || '';
    const lang = params.get('lang') === 'en' ? 'en' : (params.get('lang') === 'zh' ? 'zh' : '');
    return {
      ack: Number.isInteger(ack) && ack >= 0 ? ack : 0,
      autoAtlas: params.get('aa') === '1' || params.get('aa') === 'true',
      edition,
      mode,
      atlasId,
      space,
      coordinate,
      regionIds,
      regionName,
      yeo7,
      lang,
    };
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

  function spacePrefixForNote(atlasId, space) {
    if (space === 'talairach') return 'Talairach';
    if (atlasId === 'mouse-ccfv3') return 'Allen CCFv3';
    if (atlasId === 'macaque-nmt2') return 'NMT v2.1';
    return 'MNI152';
  }

  function buildZoteroNoteEntryHtml({
    coordinate = null,
    query = '',
    regionName = '',
    regionIds = null,
    yeo7 = '',
    atlasId = 'anatomical-mni152',
    space = '',
    memo = '',
    pageLabel = '',
    pdfOpenUrl = '',
    lang = 'zh',
  } = {}) {
    const en = lang === 'en';
    const meta = getAtlasMeta(atlasId);
    const shareUrl = buildAppUrl({
      edition: meta.edition,
      atlasId,
      coordinate,
      regionIds: coordinate ? null : regionIds,
      query: coordinate || (regionIds && regionIds.length) ? '' : query,
      lang,
      embed: false,
    });
    const spaceTag = spacePrefixForNote(atlasId, space);
    const coordStr = Array.isArray(coordinate) && coordinate.length === 3
      ? `${spaceTag} (${formatCoord(coordinate)} mm)`
      : '';
    const cleanRegion = String(regionName || '').trim();
    const cleanQuery = String(query || '').trim();
    const primaryTitle = cleanRegion && coordStr
      ? `${cleanRegion} · ${coordStr}`
      : (cleanRegion || coordStr || cleanQuery);

    const parts = [
      `<strong>${escapeHtml(primaryTitle)}</strong>`,
      ` · ${escapeHtml(atlasLabel(atlasId, lang))}`,
    ];
    if (yeo7 && String(yeo7).trim()) {
      parts.push(` · Yeo 7: ${escapeHtml(String(yeo7).trim())}`);
    }
    if (pageLabel) {
      const pageText = `${en ? 'p.' : '第'} ${escapeHtml(pageLabel)}${en ? '' : ' 页'}`;
      if (pdfOpenUrl && /^zotero:\/\/open-pdf\//i.test(pdfOpenUrl)) {
        parts.push(` · <a href="${escapeHtml(pdfOpenUrl)}">${pageText}</a>`);
      } else {
        parts.push(` · ${pageText}`);
      }
    }
    if (memo && memo.trim()) parts.push(` — ${escapeHtml(memo.trim())}`);
    parts.push(` (<a href="${escapeHtml(shareUrl)}">${en ? 'Open in 3D_brain' : '在 3D_brain 中查看'}</a>)`);
    return `<li>${parts.join('')}</li>`;
  }

  const api = {
    BASE_URL,
    ANIMAL_BASE_URL,
    ATLAS_OPTIONS,
    getAtlasMeta,
    resolveTargetAtlasId,
    normalizeText,
    isPlausibleMni,
    isPlausibleStereotaxic,
    formatCoord,
    formatCoordCompact,
    extractBrainQueryFromSelection,
    buildAppUrl,
    parseBridgeStateHash,
    buildZoteroNoteEntryHtml,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.ThreeDBrainQuery = api;
  }
})(this && typeof this === 'object' ? this : (typeof globalThis !== 'undefined' ? globalThis : {}));
