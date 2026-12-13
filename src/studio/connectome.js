/** BrainNet indexes source rows from 1. Studio indexes the retained nodes from 0. */
import { parseDelimitedTable } from './csv-mapper.js';

export const CONNECTOME_MODULE_PALETTE = Object.freeze([
  '#0072B2', '#D55E00', '#009E73', '#E69F00', '#CC79A7', '#56B4E9', '#4A5568', '#E6D838',
]);
export const CONNECTOME_DEFAULT_POS_COLOR = '#C84B28';
export const CONNECTOME_DEFAULT_NEG_COLOR = '#1D63B8';
const MAX_NODES = 1000;
export const MAX_RENDERED_EDGES = 4000;
export const MAX_EDGE_INSTANCES = 12000;

export function getModuleColor(moduleId) {
  const index = Number.isFinite(moduleId) && moduleId > 0 ? Math.abs(Math.round(moduleId) - 1) : 0;
  return CONNECTOME_MODULE_PALETTE[index % CONNECTOME_MODULE_PALETTE.length];
}

function dataLines(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n?|\n/)
    .filter(line => line.trim() && !line.trimStart().startsWith('#'));
}

function headerColumns(line) {
  return line?.split(/[,\t]/).map(cell => cell.trim().replaceAll('"', '').toLowerCase()) ?? [];
}

function readTable(lines, options) {
  const { headers, rows } = parseDelimitedTable(lines.join('\n'), options);
  const field = (...names) => headers.find(header => names.includes(header.toLowerCase()));
  return { rows, field };
}

function* nodeRows(lines, hasHeader) {
  if (!hasHeader) {
    for (const line of lines) {
      const [x, y, z, color, size, ...words] = line.trim().split(/\s+/);
      yield [x, y, z, color, size, words.join(' ')];
    }
    return;
  }
  // Stop decoding rows once enough valid coordinates have been collected.
  for (let start = 1; start < lines.length; start += MAX_NODES) {
    const chunk = lines.slice(start, start + MAX_NODES);
    // Even an all-empty CSV record occupies a row in the source adjacency matrix.
    const { field, rows } = readTable([lines[0], ...chunk], { keepEmptyRows: true });
    const columns = [
      field('x'), field('y'), field('z'),
      field('color', 'module', 'group', 'network'),
      field('size', 'weight', 'value', 'degree'),
      field('label', 'name', 'region', 'id'),
    ];
    for (const row of rows) {
      yield columns.map(key => key == null ? undefined : row[key]);
    }
  }
}

function numericCell(value) {
  return value == null || value === '' ? NaN : Number(value);
}

export function parseBrainNetNode(text, sourceName = 'nodes.node') {
  const lines = dataLines(text);
  const headers = headerColumns(lines[0]);
  const coordinatesPresent = ['x', 'y', 'z'].filter(key => headers.includes(key));
  const hasHeader = coordinatesPresent.length === 3;
  if (!hasHeader && coordinatesPresent.length && !Number.isFinite(numericCell(headers[0]))) {
    throw new Error('节点表必须同时包含 x、y、z 三列。');
  }
  const totalCount = hasHeader ? lines.length - 1 : lines.length;
  const rows = nodeRows(lines, hasHeader);
  const nodes = [];
  const rowToIndex = new Map();
  let originalRow = 0;
  const namedModules = new Map();
  const moduleIds = new Set();
  for (const [rawX, rawY, rawZ, color, rawSize, label] of rows) {
    originalRow++;
    const coordinates = [rawX, rawY, rawZ].map(numericCell);
    if (!coordinates.every(value => Number.isFinite(value) && Math.abs(value) <= 1000)) continue;
    const [x, y, z] = coordinates;
    const size = numericCell(rawSize);
    const rawColorVal = numericCell(color);
    let module = 1;
    if (Number.isFinite(rawColorVal)) {
      module = Math.max(1, Math.round(rawColorVal));
    } else if (color && !/^(?:nan|[-+]?inf(?:inity)?|-)$/i.test(color)) {
      if (!namedModules.has(color)) namedModules.set(color, namedModules.size + 1);
      module = namedModules.get(color);
    }
    moduleIds.add(module);
    rowToIndex.set(originalRow, nodes.length);
    nodes.push({
      id: nodes.length,
      originalRow,
      x,
      y,
      z,
      module,
      size: Number.isFinite(size) && size > 0 ? size : 1,
      label: label && label !== '-' ? label : '',
      rawColorVal: Number.isFinite(rawColorVal) ? rawColorVal : module,
    });
    if (nodes.length === MAX_NODES) break;
  }
  const stats = {
    totalCount,
    skippedCount: totalCount - nodes.length,
    moduleCount: moduleIds.size,
    hasLabels: nodes.some(node => node.label.length > 0),
  };
  return { nodes, rowToIndex, totalSourceRows: totalCount, stats, sourceName };
}

function resolveNodeTarget(target) {
  const nodes = Array.isArray(target) ? target : target?.nodes ?? [];
  const count = typeof target === 'number' ? target : nodes.length;
  if (!Number.isInteger(count) || count < 1 || count > MAX_NODES) {
    throw new Error('请先载入 1 至 1000 个有效节点。');
  }
  let rowToIndex = target?.rowToIndex;
  if (!(rowToIndex instanceof Map)) {
    const mapping = new Map();
    if (Array.isArray(rowToIndex)) {
      rowToIndex.forEach((index, row) => {
        if (row > 0 && Number.isInteger(index) && index >= 0 && index < count) {
          mapping.set(row, index);
        }
      });
    } else {
      for (let index = 0; index < count; index++) {
        mapping.set(nodes[index]?.originalRow ?? index + 1, index);
      }
    }
    rowToIndex = mapping;
  }
  const totalSourceRows = target?.totalSourceRows ?? Math.max(count, ...rowToIndex.keys());
  return { nodes, count, rowToIndex, totalSourceRows };
}

function edgeIndexResolver(nodes, rowToIndex) {
  const labels = new Map();
  nodes.forEach((node, index) => {
    const label = typeof node === 'string' ? node : node.label;
    // Repeated labels are ambiguous. Require an explicit index for these endpoints.
    if (label) labels.set(label, labels.has(label) ? -1 : index);
  });
  return value => {
    if (!/^\d+$/.test(value)) return labels.get(value) ?? -1;
    return rowToIndex.get(Number(value)) ?? -1;
  };
}

function edgeWeight(value, i, j, stats) {
  const weight = numericCell(value);
  if (!Number.isFinite(weight)) {
    stats.ignoredNan++;
    return 0;
  }
  if (!weight) return 0;
  stats.rawCount++;
  if (i === j) {
    stats.ignoredDiag++;
    return 0;
  }
  return weight;
}

function parseEdgeList(table, { nodes, count, rowToIndex }, stats) {
  const { field, rows } = table;
  const resolve = edgeIndexResolver(nodes, rowToIndex);
  const source = field('source');
  const target = field('target');
  const weightField = field('weight');
  const pairs = new Map();
  for (const row of rows) {
    const first = resolve(row[source]);
    const second = resolve(row[target]);
    if (first < 0 || second < 0) {
      stats.skippedEndpoints++;
      continue;
    }
    const i = Math.min(first, second);
    const j = Math.max(first, second);
    const weight = edgeWeight(row[weightField], i, j, stats);
    const key = i * count + j;
    const previous = pairs.get(key);
    if (weight && (!previous || Math.abs(weight) > Math.abs(previous.weight))) {
      pairs.set(key, { i, j, weight });
    }
  }
  return [...pairs.values()];
}

function parseEdgeMatrix(lines, { totalSourceRows, rowToIndex }, stats) {
  const invalidMatrix = () => new Error('连接矩阵的行数和列数必须与节点数一致。');
  if (lines.length !== totalSourceRows) throw invalidMatrix();
  const matrix = lines.map((line, i) => {
    const cells = line.includes(',')
      ? line.split(',').map(cell => cell.trim())
      : line.trim().split(/\s+/);
    if (cells.length !== totalSourceRows) throw invalidMatrix();
    return Float64Array.from(cells, (cell, j) => edgeWeight(cell, i, j, stats));
  });
  const edges = [];
  for (let row = 0; row < totalSourceRows; row++) {
    const i = rowToIndex.get(row + 1);
    for (let column = row + 1; column < totalSourceRows; column++) {
      const upper = matrix[row][column];
      const lower = matrix[column][row];
      if (upper !== lower) stats.asymmetric = true;
      // Retain the stronger signed value. Ties use the upper triangle deterministically.
      const weight = Math.abs(upper) >= Math.abs(lower) ? upper : lower;
      if (!weight) continue;
      const j = rowToIndex.get(column + 1);
      if (i == null || j == null) {
        stats.skippedEndpoints++;
        continue;
      }
      edges.push({ i, j, weight });
    }
  }
  return edges;
}

/** The full node parse also preserves skipped rows at the end of a matrix. */
export function parseBrainNetEdge(text, nodeTarget, sourceName = 'edges.edge') {
  const target = resolveNodeTarget(nodeTarget);
  const lines = dataLines(text);
  const headers = headerColumns(lines[0]);
  const isList = ['source', 'target', 'weight'].every(key => headers.includes(key));
  const stats = {
    rawCount: 0,
    validCount: 0,
    posCount: 0,
    negCount: 0,
    ignoredDiag: 0,
    ignoredNan: 0,
    skippedEndpoints: 0,
  };
  const edges = isList
    ? parseEdgeList(readTable(lines), target, stats)
    : parseEdgeMatrix(lines, target, stats);
  stats.validCount = edges.length;
  stats.posCount = edges.filter(edge => edge.weight > 0).length;
  stats.negCount = edges.length - stats.posCount;
  return { edges, stats, sourceName };
}

export function filterConnectomeForView(connectomeData, settings, hemiFilter = 'both') {
  const { nodes = [], edges = [] } = connectomeData ?? {};
  const visibleIndices = new Set();
  const visibleNodes = nodes.filter((node, index) => {
    if (hemiFilter === 'left' && node.x > 0.5) return false;
    if (hemiFilter === 'right' && node.x < -0.5) return false;
    visibleIndices.add(index);
    return true;
  });
  const valid = edges.filter(({ i, j, weight }) =>
    i !== j && visibleIndices.has(i) && visibleIndices.has(j) &&
    Number.isFinite(weight) && Math.abs(weight) > 1e-9
  );
  const percent = settings.edgeThresholdMode === 'topPct';
  const filtered = percent
    ? valid
    : valid.filter(edge => Math.abs(edge.weight) >= (settings.edgeThreshold ?? 0));
  const count = percent ? Math.ceil(valid.length * settings.edgeTopPct / 100) : filtered.length;
  if (percent || count > MAX_RENDERED_EDGES) {
    filtered.sort((first, second) => Math.abs(second.weight) - Math.abs(first.weight));
  }
  const visibleEdges = filtered.slice(0, Math.min(count, MAX_RENDERED_EDGES));
  const moduleIds = [...new Set(visibleNodes.map(node => node.module))].sort((a, b) => a - b);
  const posCount = visibleEdges.filter(edge => edge.weight > 0).length;
  return {
    visibleNodes,
    visibleEdges,
    moduleIds,
    posCount,
    negCount: visibleEdges.length - posCount,
    totalEdges: valid.length,
    truncatedEdges: Math.max(0, count - MAX_RENDERED_EDGES),
  };
}

// Illustrative MNI152 seeds in mm and synthetic weights, not measured subject data.
const DEMO_NODES = [
  [-6, 54, 12, 1, 4, 'L·mPFC'],
  [6, 54, 12, 1, 4, 'R·mPFC'],
  [0, -52, 26, 1, 5, 'PCC'],
  [4, -62, 42, 1, 3, 'Precuneus'],
  [-48, -66, 34, 1, 4, 'L·Angular Gyrus'],
  [48, -66, 34, 1, 4, 'R·Angular Gyrus'],
  [-42, 36, 30, 2, 5, 'L·dlPFC'],
  [42, 36, 30, 2, 5, 'R·dlPFC'],
  [-36, -54, 48, 2, 4, 'L·IPS'],
  [36, -54, 48, 2, 4, 'R·IPS'],
  [-34, 20, -4, 3, 4, 'L·Anterior Insula'],
  [34, 20, -4, 3, 4, 'R·Anterior Insula'],
  [-4, 24, 30, 3, 5, 'dACC'],
  [4, 12, 52, 3, 3, 'pre-SMA'],
  [-26, -20, -16, 4, 4, 'L·Hippocampus'],
  [26, -20, -16, 4, 4, 'R·Hippocampus'],
  [-22, -4, -18, 4, 3, 'L·Amygdala'],
  [22, -4, -18, 4, 3, 'R·Amygdala'],
];

const DEMO_EDGES = [
  [0, 1, 0.83], [0, 2, 0.72], [1, 2, 0.68], [2, 3, 0.82],
  [2, 4, 0.64], [2, 5, 0.67], [4, 5, 0.55],
  [6, 7, 0.63], [6, 8, 0.79], [7, 9, 0.77], [8, 9, 0.62], [6, 9, 0.38],
  [10, 11, 0.67], [10, 12, 0.71], [11, 12, 0.74], [12, 13, 0.58], [11, 13, 0.44],
  [14, 15, 0.69], [14, 16, 0.59], [15, 17, 0.61], [16, 17, 0.52],
  [0, 6, -0.47], [1, 7, -0.45], [2, 6, -0.38], [4, 8, -0.36], [5, 9, -0.42],
];

export function buildSampleNodeText() {
  const rows = DEMO_NODES.map(row => row.join('\t'));
  return ['# x y z module size label', ...rows, ''].join('\n');
}

export function buildSampleEdgeText() {
  const matrix = DEMO_NODES.map(() => new Array(DEMO_NODES.length).fill(0));
  for (const [i, j, weight] of DEMO_EDGES) {
    matrix[i][j] = weight;
    matrix[j][i] = weight;
  }
  return matrix.map(row => row.join('\t')).join('\n') + '\n';
}

export function buildDemoConnectome() {
  const { nodes } = parseBrainNetNode(buildSampleNodeText());
  const { edges } = parseBrainNetEdge(buildSampleEdgeText(), nodes.length);
  return { nodes, edges, moduleNames: { 1: 'DMN', 2: 'FPN', 3: 'Salience', 4: 'Limbic' } };
}
