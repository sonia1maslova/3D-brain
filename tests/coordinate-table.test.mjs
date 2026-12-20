import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_COORDINATE_TABLE_POINTS,
  SAMPLE_COORDINATE_TABLE_EN,
  SAMPLE_COORDINATE_TABLE_ZH,
  coordinatePointsToCsv,
  mapCoordinatePoints,
  parseCoordinateTable,
} from '../src/coordinate-table.js';

function cleanPoints(text) {
  const { points, skippedRows, truncated } = parseCoordinateTable(text);
  assert.deepEqual(skippedRows, []);
  assert.equal(truncated, false);
  assert.ok(points.length > 0);
  return points;
}

test('bilingual samples share eight valid signed activation peaks', () => {
  assert.equal(MAX_COORDINATE_TABLE_POINTS, 200);
  assert.ok(SAMPLE_COORDINATE_TABLE_ZH.startsWith('脑区\tX\tY\tZ\tt值\n'));
  assert.ok(SAMPLE_COORDINATE_TABLE_EN.startsWith('Region\tX\tY\tZ\tt\n'));
  const english = cleanPoints(SAMPLE_COORDINATE_TABLE_EN);
  const chinese = cleanPoints(SAMPLE_COORDINATE_TABLE_ZH);
  assert.deepEqual(english.map(point => point.label), [
    'vmPFC', 'PCC', 'L-dlPFC', 'R-dlPFC', 'R-aINS', 'dACC', 'R-FFA', 'L-Hippocampus',
  ]);
  assert.equal(chinese.length, 8);
  assert.ok(english.some(point => point.stat < 0));
  assert.ok(english.some(point => point.stat > 0));
  english.forEach((point, index) => {
    assert.equal(point.id, 'pt-' + (index + 1));
    assert.ok(point.xyz.every(Number.isFinite));
    assert.equal(point.statType, 't');
    assert.ok(chinese[index].label.includes(point.label));
    assert.deepEqual({ ...chinese[index], label: point.label }, point);
  });
});

test('quoted CSV, multiline labels and balanced coordinates preserve field boundaries', () => {
  const points = cleanPoints([
    '\uFEFFRegion,Coordinates,t-value',
    '"Gyrus, ""middle""","(-42, -54, -20)",-4.2',
    '"Line one\nLine two",(-42, -54, -20),0',
    'FFA,"42, -52, -20",+6.2',
  ].join('\r\n'));
  assert.deepEqual(points[0], {
    id: 'pt-1', label: 'Gyrus, "middle"', xyz: [-42, -54, -20], stat: -4.2, statType: 't',
  });
  assert.equal(points[1].label, 'Line one\nLine two');
  assert.deepEqual(points[1].xyz, points[0].xyz);
  assert.equal(points[1].stat, 0);
  assert.deepEqual(points[2].xyz, [42, -52, -20]);
  assert.equal(points[2].stat, 6.2);
});

test('Word, Markdown, semicolon and PDF tables support different spatial titles', () => {
  const tables = [
    'Label\tMNI_X\tMNI_Y\tMNI_Z\tt-stat\nLeft anterior insula\t-36\t22\t2\t4.68',
    'Area;x (mm);y (mm);z (mm);t\nLeft anterior insula;-36;22;2;4.68',
    '| ROI | X | Y | Z | t |\n| :--- | --- | --- | --- | ---: |\n'
      + '| Left anterior insula | -36 | 22 | 2 | 4.68 |',
    'Region X Y Z t\nLeft anterior insula -36 22 2 4.68',
    'Region   MNI (x, y, z)    t\nLeft anterior insula   -36   22  2   4.68',
    'Region MNI coordinates (x, y, z) t\nLeft anterior insula -36, 22, 2 4.68',
    'Name\tMNI\tt\nLeft anterior insula\t(-36 22 2)\t4.68',
    'Name\tMNI\tt\nLeft anterior insula\t-36, 22, 2\t4.68',
  ];
  for (const table of tables) {
    assert.deepEqual(cleanPoints(table), [{
      id: 'pt-1', label: 'Left anterior insula', xyz: [-36, 22, 2], stat: 4.68, statType: 't',
    }], table);
  }
});

test('spatial Z remains distinct from a second Z, Peak Z and Z-score', () => {
  for (const title of ['Z', 'Peak Z', 'Z-score', 'Z-value', 'Z-stat', 'z值']) {
    const [point] = cleanPoints('Region\tX\tY\tZ\t' + title + '\nPCC\t0\t-52\t28\t4.3');
    assert.deepEqual(point.xyz, [0, -52, 28]);
    assert.equal(point.stat, 4.3);
    assert.equal(point.statType, 'z');
  }
  const [combined] = cleanPoints('Region\tMNI\tZ\nPCC\t(0, -52, 28)\t-3.8');
  assert.deepEqual(combined.xyz, [0, -52, 28]);
  assert.equal(combined.statType, 'z');
  assert.equal(combined.stat, -3.8);
  const [pdf] = cleanPoints('Region X Y Z k Z p\nRight FFA 42 -52 -20 123 6.2 .001');
  assert.equal(pdf.label, 'Right FFA');
  assert.deepEqual(pdf.xyz, [42, -52, -20]);
  assert.equal(pdf.stat, 6.2);
  assert.equal(pdf.statType, 'z');
});

test('a generic stat heading after Z stays separate from the spatial coordinate', () => {
  for (const title of ['stat', 'statistic', 'beta', 'f', 'r']) {
    const [point] = cleanPoints('Region X Y Z ' + title + ' p\nRight FFA 42 -52 -20 -0.2 .03');
    assert.deepEqual(point.xyz, [42, -52, -20]);
    assert.equal(point.stat, -0.2);
    assert.equal(point.statType, 'stat');
  }
});

test('explicit mapping excludes metadata and applies hemisphere once', () => {
  const names = [
    'Hippocampus', 'R-FFA', 'L_INS', 'R_INS', 'FFA_R', 'FFA_L',
    'Left insula', 'Right insula', '左海马', '右海马', 'L-FFA',
  ];
  const rows = names.map(name => name + '\tL\t45\t900\t-24\t-18\t-18\t4.5\t.03');
  const header = 'Region\tHemisphere\tBA\tk\tX\tY\tZ\tZ-score\tp';
  const points = cleanPoints([header, ...rows].join('\n'));
  assert.deepEqual(points.map(point => point.label), ['L-Hippocampus', ...names.slice(1)]);
  assert.ok(points.every(point => point.stat === 4.5 && point.statType === 'z'));
  const [metadata] = cleanPoints(
    'Index;Cluster;Voxels;Side;Area;Z;X;Y;p-value;FDR;FWE\n2;4;999;右;FFA;-20;42;-52;0;.01;.02',
  );
  assert.deepEqual(metadata, {
    id: 'pt-1', label: 'R-FFA', xyz: [42, -52, -20], stat: null, statType: null,
  });
});

test('Unicode signs, spaces, punctuation and digits normalize before numeric parsing', () => {
  for (const minus of ['−', '–', '—', '－', '﹣']) {
    const [point] = cleanPoints('左海马　（' + minus + '２４，−１８，−１８）\u00a0t＝＋４．５');
    assert.deepEqual(point, {
      id: 'pt-1', label: '左海马', xyz: [-24, -18, -18], stat: 4.5, statType: 't',
    });
  }
  assert.equal(cleanPoints('FFA；42；−52；−20；z：−3.8')[0].stat, -3.8);
});

test('headerless labels, optional statistics and inline types can precede or follow xyz', () => {
  const rows = [
    ['Right FFA 42 -52 -20 6.2', 'Right FFA', 6.2, 'stat'],
    ['42 -52 -20 6.2 Right FFA', 'Right FFA', 6.2, 'stat'],
    ['42, -52, -20', '', null, null],
    ['(42, -52, -20) Right FFA', 'Right FFA', null, null],
    ['Right FFA (42, -52, -20) -3', 'Right FFA', -3, 'stat'],
    ['t=5.4 Right FFA 42 -52 -20', 'Right FFA', 5.4, 't'],
    ['Right FFA z=-3.8 (42, -52, -20)', 'Right FFA', -3.8, 'z'],
    ['42 -52 -20 Right FFA Z = 4.1', 'Right FFA', 4.1, 'z'],
    ['42 -52 -20 stat=0', '', 0, 'stat'],
    ['42,t=5.4,-52,-20,Right FFA', 'Right FFA', 5.4, 't'],
  ];
  for (const [raw, label, stat, statType] of rows) {
    const expected = { id: 'pt-1', xyz: [42, -52, -20], label, stat, statType };
    assert.deepEqual(cleanPoints(raw), [expected]);
  }
});

test('zero never becomes missing and missing PDF statistics do not shift names', () => {
  const points = cleanPoints([
    'Region X Y Z t',
    'Left anterior insula -36 22 2',
    'PCC -0 -52 28 -0',
    'PCC 0 -52 28 -',
    'PCC 0 -52 28 --',
    'PCC 0 -52 28 N/A',
  ].join('\n'));
  assert.deepEqual(points[0].xyz, [-36, 22, 2]);
  assert.equal(points[0].label, 'Left anterior insula');
  assert.equal(points[1].xyz[0], 0);
  assert.deepEqual(points.map(point => point.stat), [null, 0, null, null, null]);
  assert.deepEqual(points.map(point => point.statType), [null, 't', null, null, null]);
  assert.equal(cleanPoints('X,Y,Z,t,p\n1,2,3,,0.01')[0].stat, null);
});

test('errors retain original lines, including invalid rows after the valid point limit', () => {
  const lines = [
    '# ignored', '', '   # comment', '120 -140 120', '121 0 0', '0 -141 0', '0 0 121',
    'broken row', '0 0 0', '1 2 3', '0 NaN 0',
  ];
  const result = parseCoordinateTable(lines.join('\r\n'), { maxPoints: 2 });
  assert.deepEqual(result.points.map(point => point.id), ['pt-1', 'pt-2']);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.skippedRows.map(row => row.line), [5, 6, 7, 8, 11]);
  for (const row of result.skippedRows) {
    assert.equal(row.raw, lines[row.line - 1]);
    assert.ok(row.reason);
  }
  assert.equal(parseCoordinateTable('1 2 3\nbad', { maxPoints: 1 }).truncated, false);
});

test('an unclosed field or non-finite number does not hide later valid rows', () => {
  const result = parseCoordinateTable('"bad,1,2,3\n1 2 3 NaN\n1 2 3 Infinity\nGood,1,2,3');
  assert.deepEqual(result.skippedRows.map(row => row.line), [1, 2, 3]);
  assert.equal(result.skippedRows[0].raw, '"bad,1,2,3');
  assert.deepEqual(result.points, [
    { id: 'pt-1', xyz: [1, 2, 3], label: 'Good', stat: null, statType: null },
  ]);
});

test('atlas and network coverage are independent, with shares over all inputs', () => {
  const points = cleanPoints('1 2 3 1\n2 2 3 -2\n3 2 3 0\n4 2 3\n5 2 3 -3');
  const result = mapCoordinatePoints(points, {
    sampleAtlas([x]) {
      if (x === 5) return null;
      if (x === 4) return { regionId: null };
      return { regionId: x, distanceMm: 0, exact: true };
    },
    sampleNetwork([x], regionId) {
      assert.equal(regionId, x > 3 ? null : x);
      const networkId = ['B', 'A', 'B', 'C'][x - 1];
      if (!networkId) return null;
      return { networkId, networkName: '网络', networkNameEn: 'Network', color: '#123456' };
    },
  });
  assert.deepEqual(result.stats, {
    total: 5, mappedAtlas: 3, unmappedAtlas: 2, mappedNetwork: 4,
    positiveCount: 1, negativeCount: 2, neutralCount: 2,
  });
  assert.deepEqual(result.networkSummary.map(group => group.networkId), ['B', 'A', 'C']);
  assert.deepEqual(result.networkSummary[0], {
    networkId: 'B', name: '网络', nameEn: 'Network', color: '#123456',
    count: 2, share: 0.4, pointIds: ['pt-1', 'pt-3'],
  });
  assert.equal(result.mappedPoints.length, 5);
  assert.notEqual(result.mappedPoints[0].xyz, points[0].xyz);
  assert.equal(result.mappedPoints[0].distanceMm, 0);
  assert.equal(result.mappedPoints[3].unmapped, true);
  assert.equal(result.mappedPoints[4].unmapped, true);
  assert.deepEqual(mapCoordinatePoints([]).networkSummary, []);
});

test('CSV localizes headers and names, falls back, escapes and retains unmapped rows', () => {
  const points = cleanPoints('1 2 3 t=0\n4 5 6');
  points[0].label = 'A, "quoted"\nlabel';
  const { mappedPoints } = mapCoordinatePoints(points, {
    sampleAtlas: ([x]) => x === 1 ? {
      regionId: 1, regionName: '海马', regionNameEn: 'Hippocampus', hemisphere: 'L', distanceMm: 0,
    } : null,
    sampleNetwork: ([x]) => x === 1 ? { networkId: 1, networkName: '默认' } : null,
  });
  const english = coordinatePointsToCsv(mappedPoints, { lang: 'en' });
  const chinese = coordinatePointsToCsv(mappedPoints);
  assert.equal(english, '\uFEFFIndex,Label,X,Y,Z,Stat,StatType,AtlasRegion,Hemisphere,'
    + 'MatchDistanceMm,FunctionalNetwork\r\n1,"A, ""quoted""\nlabel",1,2,3,0,t,Hippocampus,L,0,默认'
    + '\r\n2,,4,5,6,,,,,,');
  assert.ok(chinese.startsWith('\uFEFF序号,标签,X,Y,Z,统计值,统计类型,图谱脑区,半球,匹配距离(mm),功能网络\r\n'));
  assert.ok(chinese.includes('0,t,海马,L,0,默认\r\n'));
});
