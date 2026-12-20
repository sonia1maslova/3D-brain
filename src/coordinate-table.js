/** Pure import, atlas sampling and export for MNI152 activation tables. */
export const MAX_COORDINATE_TABLE_POINTS = 200;

// Illustrative peaks, with identical numbers in both languages.
const SAMPLE_PEAKS = [
  ['腹内侧前额叶', 'vmPFC', -2, 48, -12, '+5.42'],
  ['后扣带皮层', 'PCC', 0, -52, 28, '+4.96'],
  ['左背外侧前额叶', 'L-dlPFC', -42, 34, 32, '-4.25'],
  ['右背外侧前额叶', 'R-dlPFC', 42, 36, 30, '-4.13'],
  ['右前岛叶', 'R-aINS', 34, 20, 2, '+4.68'],
  ['背侧前扣带皮层', 'dACC', 4, 24, 34, '+5.08'],
  ['右梭状回面孔区', 'R-FFA', 42, -52, -20, '+6.20'],
  ['左海马', 'L-Hippocampus', -24, -18, -18, '-3.87'],
];

function sampleTable(chinese) {
  const header = chinese ? '脑区\tX\tY\tZ\tt值' : 'Region\tX\tY\tZ\tt';
  const rows = SAMPLE_PEAKS.map(([name, abbreviation, ...values]) => {
    const label = chinese ? name + ' (' + abbreviation + ')' : abbreviation;
    return [label, ...values].join('\t');
  });
  return [header, ...rows].join('\n');
}

export const SAMPLE_COORDINATE_TABLE_ZH = sampleTable(true);
export const SAMPLE_COORDINATE_TABLE_EN = sampleTable(false);

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const MISSING = /^(?:-{0,2}|n\/a)$/i;
const INLINE_STAT = /(^|[\s,;|])(stat|t|z)\s*[:=]\s*([^\s,;|]+)/i;
const NON_FINITE = /^[+-]?(?:nan|infinity)$/i;

function normalizeText(text) {
  return text.replace(/[−–—－﹣]/g, '-')
    .replace(/[０-９＋．，（）；：＝]/g, symbol => String.fromCharCode(symbol.charCodeAt(0) - 0xfee0))
    .replace(/[\u00a0\u3000]/g, ' ');
}

function numberValue(token) {
  if (!DECIMAL.test(token)) return null;
  const value = Number(token);
  return Number.isFinite(value) ? value + 0 : null;
}

function triple(cell) {
  if (!cell) return null;
  const body = cell.replace(/^\((.*)\)$/s, '$1').trim();
  const tokens = body.includes(',') ? body.split(/\s*,\s*/) : body.split(/\s+/);
  if (tokens.length !== 3) return null;
  const xyz = tokens.map(numberValue);
  return xyz.every(Number.isFinite) ? xyz : null;
}

// Quoted CSV labels can span physical lines. Keep the starting line for error reporting.
function* records(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  for (let index = 0; index < lines.length; index++) {
    let raw = lines[index];
    const line = index + 1;
    if (/^\s*(?:#|$)/.test(raw)) continue;
    if (raw.includes('|') && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(raw)) continue;

    // Only consume continuation lines when a closing quote actually exists.
    if (hasOpenQuote(raw)) {
      let end = index + 1;
      while (end < lines.length && !hasOpenQuote(lines[end])) end++;
      if (end < lines.length) {
        raw = lines.slice(index, end + 1).join('\n');
        index = end;
      }
    }
    yield { raw, line };
  }
}

function hasOpenQuote(text) {
  return (text.match(/"/g)?.length ?? 0) % 2 === 1;
}

// Delimiters inside quoted labels or a balanced MNI triple are part of that field.
function splitCells(text, delimiter) {
  const cells = [];
  let cell = '';
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const symbol = text[index];
    if (symbol === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && symbol === '(') depth++;
    if (!quoted && symbol === ')') depth--;
    const separator = delimiter ? symbol === delimiter : /\s/.test(symbol);
    if (separator && !quoted && depth === 0) {
      if (delimiter || cell) cells.push(cell.trim());
      cell = '';
      continue;
    }
    cell += symbol;
  }
  if (quoted || depth !== 0) return [];
  if (delimiter || cell) cells.push(cell.trim());
  return cells;
}

function tokenize(text) {
  if (text.trim().startsWith('|')) text = text.trim().slice(1).replace(/\|$/, '');
  for (const delimiter of ['\t', '|', ';', ',']) {
    if (!text.includes(delimiter)) continue;
    const cells = splitCells(text, delimiter);
    // In a PDF row such as "Right FFA 42, -52, -20 6.2" commas separate only the axes.
    if (delimiter === ',' && cells.length === 3 && DECIMAL.test(cells[1])
      && (/\s[+-]?[\d.]+$/.test(cells[0]) || /^[+-]?[\d.]+\s/.test(cells[2]))) {
      return { cells: splitCells(cells.join(' '), null), spaced: true };
    }
    if (cells.length > 1) return { cells, spaced: false };
  }
  return { cells: splitCells(text, null), spaced: true };
}

function columnTitle(cell) {
  const key = cell.toLowerCase().replace(/[\s_(),-]/g, '').replace(/mm$/, '');
  if (/^(?:mni(?:152)?)?[xyz]$/.test(key)) return key.at(-1);
  if (/^(?:mni(?:152)?)?(?:coordinates?|coords?)?(?:xyz)?$/.test(key) && key) return 'mni';
  if (/^(?:region|brainregion|label|area|name|roi|脑区|标签)$/.test(key)) return 'label';
  if (/^(?:hemisphere|hemi|side|半球)$/.test(key)) return 'hemi';
  if (/^(?:peak)?[tz](?:value|stat|statistic|score|值)?$/.test(key)) {
    return key.replace(/^peak/, '')[0] + 'Stat';
  }
  if (/^(?:stat|statistic|beta|f|r|统计值)$/.test(key)) return 'stat';
  // Unknown metadata still occupies a column and must never become a coordinate or statistic.
  return 'metadata';
}

function detectColumns(text) {
  // PDF extraction often inserts spaces within a single column title.
  const header = text.replace(/\bmni +coordinates?\b/gi, 'mni')
    .replace(/(mni|coordinates?|[xyz]) +\(/gi, '$1(')
    .replace(/\bpeak +([tz])\b/gi, 'peak$1')
    .replace(/\b([tzp]) +(score|value)\b/gi, '$1$2')
    .replace(/\bbrain +region\b/gi, 'brainregion');
  const { cells } = tokenize(header);
  const roles = cells.map(columnTitle);
  const x = roles.indexOf('x');
  const y = roles.indexOf('y');
  const z = roles[y + 1] === 'z' ? y + 1 : roles.indexOf('z');
  const separate = x >= 0 && y >= 0 && z >= 0;
  const mni = separate ? -1 : roles.indexOf('mni');
  if (!separate && mni < 0) return null;
  if (cells.some(cell => DECIMAL.test(cell) || triple(cell))) return null;

  // Prefer the Z adjacent to Y. Other plain Z columns represent statistics.
  const stat = roles.findIndex((role, index) => {
    if (role === 'z') return !separate || index !== z;
    return ['tStat', 'zStat', 'stat'].includes(role);
  });
  let statType = null;
  if (stat >= 0) statType = roles[stat].replace('Stat', '');
  return {
    x, y, z: separate ? z : -1, mni, stat, statType,
    label: roles.indexOf('label'),
    hemi: roles.indexOf('hemi'),
    width: cells.length,
  };
}

function labelWithSide(label, side) {
  if (!label || !side || /^(?:[lr][-_ ]|left |right )|_[lr]$|[左右]/i.test(label)) return label;
  if (/^(?:l|left|左)$/i.test(side)) return 'L-' + label;
  if (/^(?:r|right|右)$/i.test(side)) return 'R-' + label;
  return label;
}

function alignCells(cells, columns, spaced) {
  const { label, hemi, mni, width } = columns;
  if (spaced && label >= 0) {
    // Locate the first numeric field rather than counting from the end. A final stat
    // may be missing, and a hemisphere token may sit between the label and the numbers.
    let end = label + 1;
    while (end < cells.length && !DECIMAL.test(cells[end]) && !triple(cells[end])) {
      if (MISSING.test(cells[end])) break;
      end++;
    }
    if (hemi === label + 1) end--;
    if (label === width - 1) end = cells.length;
    if (end > label + 1) {
      cells.splice(label, end - label, cells.slice(label, end).join(' '));
    }
  }
  // A single PDF heading can span three physical data columns.
  if (mni >= 0 && !triple(cells[mni])) {
    const values = cells.slice(mni, mni + 3);
    if (values.length === 3 && values.every(value => DECIMAL.test(value))) {
      cells.splice(mni, 3, values.join(' '));
    }
  }
  return cells;
}

function readPoint(xyz, label, token, statType) {
  if (!xyz?.every(Number.isFinite)) return null;
  if (token == null || MISSING.test(token)) return { xyz, label, stat: null, statType: null };
  const stat = numberValue(token);
  return stat === null ? null : { xyz, label, stat, statType };
}

function parseColumns(row, columns) {
  const cells = alignCells(row.cells, columns, row.spaced);
  if (cells.length > columns.width) return null;
  const { x, y, z, mni, label, hemi, stat, statType } = columns;
  const xyz = mni >= 0
    ? triple(cells[mni])
    : [x, y, z].map(index => numberValue(cells[index]));
  return readPoint(xyz, labelWithSide(cells[label] ?? '', cells[hemi]), cells[stat], statType);
}

function parseFreeRow(text) {
  const inline = text.match(INLINE_STAT);
  if (inline) {
    const separator = inline[1];
    const after = text.slice(inline.index + inline[0].length);
    const replacement = after.startsWith(separator) ? '' : separator;
    text = text.replace(INLINE_STAT, replacement);
  }
  const { cells } = tokenize(text);
  if (cells.some(cell => NON_FINITE.test(cell))) return null;
  const fields = cells.flatMap(cell => {
    const combined = triple(cell);
    return combined ? combined.map(String) : [cell];
  });
  const start = fields.findIndex(field => DECIMAL.test(field));
  if (start < 0 || fields.length < start + 3) return null;
  const xyz = fields.splice(start, 3).map(numberValue);
  let stat = inline?.[3];
  if (!inline && (DECIMAL.test(fields[start]) || MISSING.test(fields[start]))) {
    stat = fields.splice(start, 1)[0];
  }
  if (fields.some(field => DECIMAL.test(field))) return null;
  const label = fields.filter(Boolean).join(' ').trim();
  return readPoint(xyz, label, stat, inline?.[2].toLowerCase() ?? 'stat');
}

export function parseCoordinateTable(rawText, { maxPoints = MAX_COORDINATE_TABLE_POINTS } = {}) {
  const points = [];
  const skippedRows = [];
  let detectedColumns = null;
  let truncated = false;
  for (const { raw, line } of records(String(rawText ?? ''))) {
    const text = normalizeText(raw);
    const header = detectColumns(text);
    if (header) {
      detectedColumns = header;
      continue;
    }

    const point = detectedColumns
      ? parseColumns(tokenize(text), detectedColumns)
      : parseFreeRow(text);
    if (!point) {
      skippedRows.push({ line, raw, reason: 'invalid-row' });
      continue;
    }
    const [x, y, z] = point.xyz;
    if (Math.abs(x) > 120 || Math.abs(y) > 140 || Math.abs(z) > 120) {
      skippedRows.push({ line, raw, reason: 'out-of-bounds' });
      continue;
    }
    if (points.length >= maxPoints) {
      truncated = true;
      continue;
    }
    points.push({ id: 'pt-' + (points.length + 1), ...point });
  }
  return { points, skippedRows, detectedColumns, truncated };
}

function summarizeNetworks(mappedPoints) {
  const groups = new Map();
  for (const point of mappedPoints) {
    const { networkId, networkName, networkNameEn, networkColor } = point;
    if (networkId == null) continue;
    if (!groups.has(networkId)) {
      groups.set(networkId, {
        networkId,
        name: networkName,
        nameEn: networkNameEn,
        color: networkColor,
        pointIds: [],
      });
    }
    groups.get(networkId).pointIds.push(point.id);
  }

  const summary = Array.from(groups.values(), group => {
    const count = group.pointIds.length;
    return { ...group, count, share: count / mappedPoints.length };
  });
  return summary.sort((first, second) => {
    if (first.count !== second.count) return second.count - first.count;
    return String(first.networkId).localeCompare(String(second.networkId), 'en');
  });
}

export function mapCoordinatePoints(points, { sampleAtlas, sampleNetwork } = {}) {
  const mappedPoints = points.map(point => {
    const xyz = [...point.xyz];
    const atlas = sampleAtlas?.(xyz);
    const regionId = atlas?.regionId ?? null;
    // Network volumes can cover points outside the selected anatomical atlas.
    const network = sampleNetwork?.(xyz, regionId);
    return {
      ...point,
      xyz,
      regionId,
      regionName: atlas?.regionName ?? null,
      regionNameEn: atlas?.regionNameEn ?? null,
      hemisphere: atlas?.hemisphere ?? null,
      distanceMm: atlas?.distanceMm ?? null,
      exact: atlas?.exact ?? false,
      networkId: network?.networkId ?? null,
      networkName: network?.networkName ?? null,
      networkNameEn: network?.networkNameEn ?? null,
      networkColor: network?.color ?? null,
      unmapped: regionId == null,
    };
  });

  const total = mappedPoints.length;
  const mappedAtlas = mappedPoints.filter(point => !point.unmapped).length;
  const positiveCount = mappedPoints.filter(point => point.stat > 0).length;
  const negativeCount = mappedPoints.filter(point => point.stat < 0).length;
  const stats = {
    total,
    mappedAtlas,
    unmappedAtlas: total - mappedAtlas,
    mappedNetwork: mappedPoints.filter(point => point.networkId != null).length,
    positiveCount,
    negativeCount,
    neutralCount: total - positiveCount - negativeCount,
  };
  return { mappedPoints, networkSummary: summarizeNetworks(mappedPoints), stats };
}

function csvCell(value) {
  const text = String(value ?? '');
  if (!/[",\r\n]/.test(text)) return text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function coordinatePointsToCsv(mappedPoints, { lang = 'zh' } = {}) {
  const english = lang === 'en';
  const header = english
    ? 'Index,Label,X,Y,Z,Stat,StatType,AtlasRegion,Hemisphere,MatchDistanceMm,FunctionalNetwork'
    : '序号,标签,X,Y,Z,统计值,统计类型,图谱脑区,半球,匹配距离(mm),功能网络';
  const localized = (name, nameEn) => english ? nameEn || name : name || nameEn;
  const rows = mappedPoints.map((point, index) => [
    index + 1,
    point.label,
    ...point.xyz,
    point.stat,
    point.statType,
    localized(point.regionName, point.regionNameEn),
    point.hemisphere,
    point.distanceMm,
    localized(point.networkName, point.networkNameEn),
  ].map(csvCell).join(','));
  return '\uFEFF' + [header, ...rows].join('\r\n');
}
