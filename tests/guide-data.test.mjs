import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { mountBetaLabMenu } from '../src/beta-lab-menu.js';
import { parseDeepLink } from '../src/deep-link.js';
import { decodeGuideBrainBinary } from '../src/guide/guide-assets.js';
import {
  DISPLAY_CONTROL_NOTES,
  DISPLAY_CONTROLS,
  DISPLAY_PRESETS,
  MANUAL_ADVANCED_TOOLS,
  MANUAL_COMPARISONS,
  MANUAL_LENSES,
  PRIMER_CHAPTERS,
  STAR_REGIONS,
  STAR_SELECTION_CRITERIA,
} from '../src/guide/guide-data.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url));
const atlas = JSON.parse(read('public/atlases/aal3/atlas.json'));
const associations = JSON.parse(read('public/atlases/aal3/functional-associations.json'));

function parse(link) {
  assert.match(link, /^\.\/\?/);
  const query = new URL(link, 'https://example.org/').search;
  const result = parseDeepLink(query, { availableAtlasIds: [atlas.id] });
  assert.equal(result.hasDeepLink, true);
  assert.equal(result.atlasId, atlas.id);
  if (result.regionId) assert.ok(atlas.labels.some((label) => label.id === result.regionId));
  return result;
}

test('landmarks match AAL3 and NeuroStore including ranked concept names', () => {
  assert.deepEqual(
    STAR_REGIONS.map((item) => item.id),
    [9, 41, 45, 5, 60, 1],
  );
  for (const item of STAR_REGIONS) {
    const label = atlas.labels.find((row) => row.id === item.id);
    const evidence = associations.regions['label:' + item.id];
    assert.equal(item.source_name, label.source_name);
    assert.equal(item.source_name, evidence.source_name);
    assert.equal(item.id, evidence.label_id);
    assert.deepEqual(item.mni, evidence.center.map(Math.round));
    assert.equal(item.roi_studies, evidence.roi_studies);
    assert.equal(item.volume_cm3, Number((evidence.volume_mm3 / 1000).toFixed(1)));
    assert.equal(parse(item.link).regionId, item.id);
    const top = evidence.rankings.slice(0, 3);
    assert.equal(item.concepts.zh, top.map((term) => term.name_zh).join(' · '));
    assert.equal(item.concepts.en.toLowerCase(), top.map((term) => term.concept_name).join(' · '));
  }
});

function bilingual(value) {
  assert.match(value.zh, /[\u4e00-\u9fff]/);
  assert.match(value.en, /[a-z]/i);
}

test('all guide entries have both languages and usable links', () => {
  assert.equal(PRIMER_CHAPTERS.length, 8);
  assert.equal(STAR_SELECTION_CRITERIA.length, 4);
  assert.equal(MANUAL_LENSES.length, 5);
  assert.equal(MANUAL_LENSES[1].schemes.length, 8);
  assert.equal(MANUAL_COMPARISONS.length, 3);
  assert.equal(DISPLAY_CONTROLS.length, 9);
  for (const item of [...PRIMER_CHAPTERS, ...STAR_REGIONS, ...MANUAL_LENSES]) {
    bilingual(item.title);
    bilingual(item.story);
    parse(item.link);
  }
  for (const chapter of PRIMER_CHAPTERS) bilingual(chapter.cue);
  for (const lens of MANUAL_LENSES) bilingual(lens.heading);
  for (const star of STAR_REGIONS) bilingual(star.milestone);
  STAR_SELECTION_CRITERIA.forEach(bilingual);
  for (const item of [...MANUAL_ADVANCED_TOOLS, ...DISPLAY_CONTROLS, ...DISPLAY_PRESETS]) {
    bilingual(item.title);
  }
  for (const comparison of MANUAL_COMPARISONS) bilingual(comparison.caption);
  const source = read('src/guide/guide-data.js').toString();
  assert.doesNotMatch(source, /\b(mouse|macaque|rat|rodent)\b|小鼠|猕猴/i);
});

test('each manual demo has matching assets and three timed bilingual explanations', () => {
  const corners = new Set(['bottom-left', 'bottom-right', 'top-right']);
  const fallbackTimes = {
    region: [0, 4.4, 8.0],
    network: [0, 5.1, 8.7],
    probe: [0, 5.7, 7.5],
    function: [0, 5.9, 9.0],
    topbar: [0, 4.4, 8.0],
  };
  const recordings = JSON.parse(read('public/guide-assets/manual-demos-manifest.json'));
  assert.deepEqual(MANUAL_LENSES.map((lens) => lens.id), [
    'region',
    'network',
    'probe',
    'function',
    'topbar',
  ]);
  for (const lens of MANUAL_LENSES) {
    const recording = lens.id === 'topbar' ? 'region' : lens.id;
    const demo = recordings.find((entry) => entry.id === recording);
    assert.equal(demo.duration, 12.8);
    assert.equal(lens.video, `./guide-assets/demo-lens-${recording}.mp4`);
    assert.equal(lens.poster, `./guide-assets/demo-lens-${lens.id}-poster.webp`);
    assert.equal(read('public/' + lens.poster).toString('ascii', 8, 12), 'WEBP');
    assert.deepEqual(lens.steps.map((step) => step.at), fallbackTimes[lens.id]);
    for (const step of lens.steps) {
      assert.ok(corners.has(step.corner));
      bilingual(step.label);
      bilingual(step.what);
      bilingual(step.how);
    }
  }
});

test('each guided beat has one bounded focus and a continuous recording timeline', () => {
  const places = new Set(['bottom', 'bottom-left', 'top', 'right', 'left']);
  const shapes = new Set(['pill', 'oval', 'rect']);
  for (const lens of MANUAL_LENSES) {
    const { beats } = lens.mission;
    const toolbar = lens.id === 'topbar';
    assert.equal(beats.length, toolbar ? 6 : 4);
    assert.equal(beats[0].at, toolbar ? 7.75 : 0.08);
    assert.equal(beats.at(-1).kind, 'inspect');
    for (const [index, beat] of beats.entries()) {
      assert.ok(['action', 'inspect'].includes(beat.kind));
      assert.ok(Number.isFinite(beat.at) && beat.at >= 0 && beat.at < 12.8);
      if (beat.kind === 'action') {
        assert.ok(Number.isFinite(beat.playTo) && beat.playTo > beat.at && beat.playTo < 12.8);
      } else {
        assert.equal(beat.playTo, undefined);
      }
      if (index + 1 < beats.length) {
        assert.equal(beats[index + 1].at, beat.playTo ?? beat.at);
      }
      const { x, y, w, h, shape } = beat.focus;
      for (const value of [x, y, w, h]) {
        assert.ok(Number.isFinite(value) && value > 0 && value <= 100);
      }
      assert.ok(x >= w / 2 && x + w / 2 <= 100);
      assert.ok(y >= h / 2 && y + h / 2 <= 100);
      assert.ok(shapes.has(shape));
      assert.ok(places.has(beat.place));
      for (const field of ['label', 'cta', 'what', 'how']) bilingual(beat[field]);
    }
  }
});

test('region and coordinate tours finish in default view, with slices in the top bar tour', () => {
  const [region, network, probe, functions, topbar] = MANUAL_LENSES;
  for (const [lens, stop] of [[region, 7.75], [probe, 7.3]]) {
    assert.doesNotMatch(JSON.stringify(lens.mission), /显示设置|display settings|T1w/i);
    const { beats } = lens.mission;
    assert.deepEqual(beats.map((beat) => beat.at), [0.08, stop, stop, stop]);
    assert.equal(beats[0].playTo, stop);
    assert.ok(beats.every((beat) => (beat.playTo ?? beat.at) <= stop));
  }
  for (const [lens, stop] of [[network, 8.55], [functions, 8.85]]) {
    const { beats } = lens.mission;
    assert.deepEqual(beats.map((beat) => beat.at), [0.08, stop, stop, 12.0]);
    assert.equal(beats[0].playTo, stop);
    assert.equal(beats[2].playTo, 12.0);
  }
  assert.equal(topbar.group, 'toolbar');
  assert.equal(topbar.poster, './guide-assets/demo-lens-topbar-poster.webp');
  assert.equal(topbar.link, region.link);
  const { beats } = topbar.mission;
  assert.deepEqual(beats.map((beat) => beat.at), [7.75, 7.75, 7.75, 7.75, 12.0, 12.0]);
  assert.equal(beats[3].kind, 'action');
  assert.match(beats[3].cta.zh, /显示设置/);
  assert.equal(beats[3].playTo, 12.0);
  assert.match(beats[4].label.en, /T1w/);
});

test('inspection boxes exclude the region heading and the function panel controls', () => {
  const region = MANUAL_LENSES.find((lens) => lens.id === 'region');
  const functions = MANUAL_LENSES.find((lens) => lens.id === 'function');
  assert.deepEqual(region.mission.beats[2].focus, {
    x: 13.8,
    y: 41.2,
    w: 24,
    h: 17.5,
    shape: 'rect',
  });
  assert.deepEqual(functions.mission.beats[3].focus, {
    x: 13.8,
    y: 46.8,
    w: 24,
    h: 30.5,
    shape: 'rect',
  });
});

test('every display control and preset has a bilingual note', () => {
  bilingual(DISPLAY_CONTROL_NOTES.default);
  for (const control of DISPLAY_CONTROLS) bilingual(DISPLAY_CONTROL_NOTES[control.id]);
  for (const preset of DISPLAY_PRESETS) {
    assert.ok(Object.hasOwn(preset.settings, preset.note));
    bilingual(DISPLAY_CONTROL_NOTES[preset.note]);
  }
});

test('manual content only references stable human brain features', () => {
  const content = JSON.stringify([
    MANUAL_LENSES,
    MANUAL_ADVANCED_TOOLS,
    MANUAL_COMPARISONS,
    DISPLAY_CONTROL_NOTES,
    DISPLAY_CONTROLS,
    DISPLAY_PRESETS,
  ]);
  const template = read('templates/manual.html').toString();
  assert.match(template, /data-theme="porcelain" data-surface="manual"/);
  const manual = [
    template,
    content,
    read('src/guide/guide-data.js').toString(),
    read('src/guide/manual-main.js').toString(),
    read('src/guide/manual-demo.js').toString(),
  ].join('\n');
  assert.doesNotMatch(manual, /\b(mouse|macaque|rat|rodent|animal)\b|小鼠|大鼠|猕猴|动物脑/i);
  assert.doesNotMatch(manual, /beta|测试预览|测试版|测试功能|实验性功能/i);
});

test('function lens launches the concept and shows the signed z for its example', () => {
  const lens = MANUAL_LENSES.find((item) => item.id === 'function');
  const evidence = associations.regions['label:' + lens.model.id].rankings[0];
  const result = parse(lens.link);
  assert.equal(result.lens, 'function');
  assert.equal(result.state.functionId, evidence.concept_id);
  assert.equal(lens.signedZ, Number(evidence.z_association_raw.toFixed(2)));
});

test('probe links reproduce the exact AAL3 and Brainnetome voxels', () => {
  const { examples } = MANUAL_LENSES.find((item) => item.id === 'probe');
  assert.equal(examples.length, 3);
  for (const [atlasId, field] of [
    ['aal3', 'id'],
    ['brainnetome246', 'brainnetome'],
  ]) {
    const base = 'public/atlases/' + atlasId + '/';
    const metadata = JSON.parse(read(base + 'atlas.json'));
    const volume = gunzipSync(read(base + metadata.layers[0].file));
    const stride = volume.readUInt16LE(72) / 8;
    const start = volume.readFloatLE(108);
    const { shape, affine } = metadata.grid;
    for (const example of examples) {
      const result = parse(example.link);
      assert.equal(result.lens, 'probe');
      assert.deepEqual(result.coordinate, example.mni);
      const [x, y, z] = example.mni.map(
        (coordinate, axis) => (coordinate - affine[axis][3]) / affine[axis][axis],
      );
      const offset = x + shape[0] * (y + shape[1] * z);
      const id = volume.readUIntLE(start + offset * stride, stride);
      assert.equal(id, example[field]);
      const label = metadata.labels.find((item) => item.id === id);
      const shown = field === 'id' ? example.aal3 : example.label;
      assert.equal(label.name_zh, shown.zh);
    }
  }
});

function triangle() {
  const descriptor = {
    key: 'test_l',
    kind: 'lobe',
    lobe: 'test',
    hemi: 'l',
    center: [0, 0, 0],
    vertices: 3,
    faces: 1,
  };
  const header = Buffer.from(JSON.stringify([descriptor]));
  const offset = Math.ceil((12 + header.length) / 4) * 4;
  const buffer = Buffer.alloc(offset + 24);
  buffer.write('GUIDBM01');
  buffer.writeUInt32LE(header.length, 8);
  header.copy(buffer, 12);
  const values = [-20, 0, 0, 0, 10, 0, 0, 0, 40, 0, 1, 2];
  values.forEach((value, index) => buffer.writeInt16LE(value, offset + 2 * index));
  return buffer;
}

test('GUIDBM01 decodes padded, quantised data and rejects damaged buffers', () => {
  const data = triangle();
  const mesh = decodeGuideBrainBinary(gzipSync(data)).test_l;
  assert.deepEqual([...mesh.positions], [-1, 0, 0, 0, 0.5, 0, 0, 0, 2]);
  assert.deepEqual([...mesh.indices], [0, 1, 2]);
  assert.throws(() => decodeGuideBrainBinary(gzipSync(data.subarray(0, -1))));
  data.writeUInt16LE(3, data.length - 2);
  assert.throws(() => decodeGuideBrainBinary(gzipSync(data)), /triangle/);
  data.write('BADMAGIC');
  assert.throws(() => decodeGuideBrainBinary(gzipSync(data)), /signature/);
  const archive = gzipSync(triangle());
  archive.writeUInt32LE(0xffffffff, archive.length - 4);
  assert.throws(() => decodeGuideBrainBinary(archive), /size/);
});

function element() {
  return {
    children: [],
    setAttribute() {},
    matches: () => false,
    append(...children) {
      this.children.push(...children);
    },
    replaceChildren(...children) {
      this.children = children;
    },
  };
}

test('both Beta menu entries render, translate and launch independently', () => {
  let language = 'zh';
  const calls = [];
  const document = { body: element(), createElement: element, querySelector: element };
  const menu = mountBetaLabMenu({
    document,
    getLanguage: () => language,
    onOpenBrainPrimer: () => calls.push('primer'),
    onOpenInteractiveManual: () => calls.push('manual'),
  });
  assert.equal(menu.popover.id, 'betaLabMenu');
  const list = menu.popover.children.find((node) => node.className === 'beta-lab-list');
  const find = (id) => list.children.find((child) => child.id === id);
  const title = (id) => find(id).children[0].children[0].textContent;
  assert.equal(title('betaTryBrainPrimer'), '认识大脑与明星脑区（测试）');
  assert.equal(title('betaTryManual'), '3D_brain 交互使用手册（测试）');
  language = 'en';
  menu.setLanguage();
  assert.equal(title('betaTryBrainPrimer'), 'Interactive Brain Primer & Landmarks (Beta)');
  assert.equal(title('betaTryManual'), '3D_brain Interactive User Manual (Beta)');
  find('betaTryBrainPrimer').onclick();
  find('betaTryManual').onclick();
  assert.deepEqual(calls, ['primer', 'manual']);
});
