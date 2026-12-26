/**
 * Robust CSV / TSV parser and fuzzy neuroimaging atlas parcel matcher.
 * Prevents silent row/order misalignment, duplicate stat mixing, and invalid p-values.
 */

function detectDelimiter(headerLine) {
  const counts = [
    ['\t', (headerLine.match(/\t/g) || []).length],
    [',', (headerLine.match(/,/g) || []).length],
    [';', (headerLine.match(/;/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function splitDelimitedLine(line, delimiter) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseDelimitedTable(rawText, { keepEmptyRows = false } = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('CSV / TSV 表格内容为空。');
  }
  const cleanText = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const lines = cleanText.split('\n').filter(line => line.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('表格至少需要 1 行表头与 1 行数据。');
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitDelimitedLine(lines[0], delimiter);
  if (headers.length < 2) {
    throw new Error('表格至少需要 2 列（脑区名称/ID 与统计数值）。');
  }

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitDelimitedLine(lines[i], delimiter);
    if (!keepEmptyRows && cells.every(cell => cell === '')) continue;
    const row = {};
    for (let col = 0; col < headers.length; col++) {
      row[headers[col]] = cells[col] ?? '';
    }
    rows.push(row);
  }

  return { headers, rows, delimiter };
}

function parseFiniteNumber(raw) {
  if (raw === null || raw === undefined) return NaN;
  const text = String(raw).trim();
  if (!text || /^(?:na|nan|null|none|inf|-inf|-|\.)$/i.test(text)) return NaN;
  const num = Number(text);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * Determine the scientific display symbol for a significance column name.
 * Distinguishes FDR, Bonferroni, Holm, FWE, spin-test, generic adjusted p, q, and uncorrected p.
 * Never mislabels Bonferroni/Holm/uncorrected `p` as `p_FDR`.
 */
export function inferPLabelType(colName) {
  const s = String(colName || '').trim().toLowerCase();
  if (/bonf/i.test(s)) return 'p_bonf';
  if (/holm/i.test(s)) return 'p_holm';
  if (/fwe/i.test(s)) return 'p_fwe';
  if (/spin/i.test(s)) return 'p_spin';
  if (/fdr/i.test(s)) return 'p_fdr';
  if (/^q(?:val|_?val)?$/i.test(s)) return 'q';
  if (/(?:padj|p_?adj|p_?corr)/i.test(s)) return 'p_adj';
  return 'p';
}

/**
 * Automatically infer region, effect-size, and optional p-value columns from headers and values.
 * Never silently reuses the p-value column as the effect-size column.
 */
export function inferTableColumns(headers, rows) {
  const sample = rows.slice(0, Math.min(30, rows.length));
  const numericRatio = col => {
    let valid = 0;
    for (const row of sample) {
      if (Number.isFinite(parseFiniteNumber(row[col]))) valid++;
    }
    return sample.length ? valid / sample.length : 0;
  };

  const regionNameRe =
    /^(?:region|parcel|label|roi|area|name|structure|atlas_?id|region_?name|parcel_?name|id|node|脑区|区域)$/i;
  const pColRe =
    /^(?:p|pval|p_?val|p_?value|p_?fdr|fdr|p_?fwe|fwe|p_?bonf|bonf|p_?holm|holm|p_?spin|spin|q|qval|q_?val|p_?adj|padj|p_?corr|sig)$/i;
  const effectColRe =
    /^(?:d|cohen_?d|effect|effect_?size|t|tval|t_?stat|z|zval|z_?score|beta|b|r|corr|stat|value|score|mean|diff|fc)$/i;

  let regionCol = headers.find(h => regionNameRe.test(h.trim())) || null;
  if (!regionCol) {
    regionCol = headers.find(h => numericRatio(h) < 0.5) || headers[0];
  }

  const numericCols = headers.filter(h => h !== regionCol && numericRatio(h) >= 0.5);
  const pCandidate = numericCols.find(h => pColRe.test(h.trim())) || null;
  const nonPCols = numericCols.filter(h => h !== pCandidate);

  let effectCol = nonPCols.find(h => effectColRe.test(h.trim())) || null;
  if (!effectCol && nonPCols.length > 0) {
    effectCol = nonPCols[0];
  }

  let pCol = pCandidate;
  // If table only has [region, p] with no separate effect column, treat that single numeric column
  // as the primary value column and do NOT duplicate it as a separate p-value overlay column.
  if (!effectCol && pCandidate) {
    effectCol = pCandidate;
    pCol = null;
  }

  if (!effectCol) {
    effectCol = headers.find(h => h !== regionCol) || headers[1] || null;
  }

  return { regionCol, effectCol, pCol, numericCols };
}

/**
 * Normalize an anatomical/parcellation label string into a canonical match key.
 */
export function normalizeParcelKey(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^(?:7networks_|17networks_|schaefer\d+_|aal3?_|dk_|ctx[-_])/i, '');
  s = s
    .replace(/^left[\s._-]+/, 'lh_')
    .replace(/^right[\s._-]+/, 'rh_')
    .replace(/^l[\s._-]+/, 'lh_')
    .replace(/^r[\s._-]+/, 'rh_')
    .replace(/[\s._-]+left$/, '_lh')
    .replace(/[\s._-]+right$/, '_rh')
    .replace(/[\s._-]+l$/, '_lh')
    .replace(/[\s._-]+r$/, '_rh');
  if (s.endsWith('_lh')) s = 'lh_' + s.slice(0, -3);
  else if (s.endsWith('_rh')) s = 'rh_' + s.slice(0, -3);

  return s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/**
 * Build fast lookup indexes for an atlas region catalog.
 */
export function buildParcelMatcher(regions) {
  const byId = new Map();
  const byExact = new Map();
  const byNorm = new Map();

  for (const region of regions) {
    byId.set(Number(region.id), region);
    const candidates = [
      region.sourceName,
      region.name,
      region.nameEn,
      region.nameZh,
      ...(Array.isArray(region.aliases) ? region.aliases : []),
    ].filter(Boolean);

    for (const cand of candidates) {
      const exact = String(cand).trim().toLowerCase();
      if (exact && !byExact.has(exact)) byExact.set(exact, region);
      const norm = normalizeParcelKey(cand);
      if (norm && !byNorm.has(norm)) byNorm.set(norm, region);
    }
  }

  return function matchRow(rawKey) {
    const trimmed = String(rawKey ?? '').trim();
    if (!trimmed) return null;

    if (/^\d+$/.test(trimmed)) {
      const hit = byId.get(Number(trimmed));
      if (hit) return { region: hit, method: 'id' };
    }

    const lower = trimmed.toLowerCase();
    if (byExact.has(lower)) {
      return { region: byExact.get(lower), method: 'exact' };
    }

    const norm = normalizeParcelKey(trimmed);
    if (norm && byNorm.has(norm)) {
      return { region: byNorm.get(norm), method: 'normalized' };
    }
    return null;
  };
}

/**
 * Map parsed table rows onto an atlas region catalog with complete audit trail.
 * Duplicate region rows overwrite the entire record cleanly (no stale p-value leakage),
 * and invalid/out-of-range p-values are flagged and excluded from significance.
 */
export function mapTableToParcels(
  table,
  regions,
  { regionCol, effectCol, pCol } = {}
) {
  const inferred = inferTableColumns(table.headers, table.rows);
  const activeRegionCol = regionCol || inferred.regionCol;
  const activeEffectCol = effectCol || inferred.effectCol;
  let activePCol = pCol === undefined ? inferred.pCol : pCol;
  if (activePCol && activePCol === activeEffectCol) {
    activePCol = null;
  }

  const matcher = buildParcelMatcher(regions);
  const effectById = new Map();
  const statById = new Map();
  const unmatchedRows = [];
  const nanRows = [];
  const invalidPRows = [];
  const duplicateIds = [];
  const seenIds = new Set();

  for (let idx = 0; idx < table.rows.length; idx++) {
    const row = table.rows[idx];
    const key = row[activeRegionCol];
    const hit = matcher(key);
    if (!hit) {
      unmatchedRows.push({ rowIndex: idx + 2, rawName: String(key ?? '') });
      continue;
    }

    const id = hit.region.id;
    if (seenIds.has(id)) {
      duplicateIds.push({ rowIndex: idx + 2, rawName: String(key ?? ''), regionId: id });
    }
    seenIds.add(id);

    const eff = parseFiniteNumber(row[activeEffectCol]);
    if (!Number.isFinite(eff)) {
      // Whole-row overwrite semantics: clear any stale prior value if a duplicate row is NaN
      effectById.delete(id);
      statById.delete(id);
      nanRows.push({ rowIndex: idx + 2, rawName: String(key ?? ''), regionId: id });
      continue;
    }

    effectById.set(id, eff);
    statById.delete(id);

    if (activePCol) {
      const pVal = parseFiniteNumber(row[activePCol]);
      if (Number.isFinite(pVal) && pVal >= 0 && pVal <= 1) {
        statById.set(id, pVal);
      } else {
        invalidPRows.push({
          rowIndex: idx + 2,
          rawName: String(key ?? ''),
          rawP: String(row[activePCol] ?? ''),
          regionId: id,
        });
      }
    }
  }

  // Recompute summary metrics strictly from the final deduplicated Maps
  let minVal = Infinity;
  let maxVal = -Infinity;
  let significantCount = 0;

  for (const [id, eff] of effectById.entries()) {
    if (eff < minVal) minVal = eff;
    if (eff > maxVal) maxVal = eff;
    if (activePCol && statById.has(id) && statById.get(id) < 0.05) {
      significantCount++;
    }
  }

  const matchedCount = effectById.size;
  const totalRegions = regions.length;
  const coveragePct = totalRegions > 0 ? Math.round((matchedCount / totalRegions) * 1000) / 10 : 0;

  const absPeak = Math.max(Math.abs(minVal), Math.abs(maxVal));
  const cleanPeak = Number.isFinite(absPeak) && absPeak > 0
    ? Number(absPeak.toPrecision(2))
    : 1.0;
  const isDiverging = Number.isFinite(minVal) && Number.isFinite(maxVal) && minVal < 0 && maxVal > 0;
  let suggestedVmin = 0;
  let suggestedVmax = cleanPeak;
  if (isDiverging) {
    suggestedVmin = -cleanPeak;
    suggestedVmax = cleanPeak;
  } else if (Number.isFinite(maxVal) && maxVal <= 0 && Number.isFinite(minVal)) {
    suggestedVmin = -cleanPeak;
    suggestedVmax = 0;
  } else if (Number.isFinite(minVal)) {
    suggestedVmin = Number(minVal.toPrecision(2));
  }

  return {
    columns: {
      regionCol: activeRegionCol,
      effectCol: activeEffectCol,
      pCol: activePCol,
      pLabelType: activePCol ? inferPLabelType(activePCol) : 'p',
      headers: table.headers,
      numericCols: inferred.numericCols,
    },
    effectById,
    statById,
    hasPValues: Boolean(activePCol),
    stats: {
      matchedCount,
      totalRegions,
      coveragePct,
      rowCount: table.rows.length,
      unmatchedCount: unmatchedRows.length,
      nanCount: nanRows.length,
      invalidPCount: invalidPRows.length,
      duplicateCount: duplicateIds.length,
      significantCount,
      minVal: Number.isFinite(minVal) ? minVal : -1,
      maxVal: Number.isFinite(maxVal) ? maxVal : 1,
      suggestedVmin,
      suggestedVmax,
      isDiverging,
    },
    unmatchedRows,
    nanRows,
    invalidPRows,
    duplicateIds,
  };
}
