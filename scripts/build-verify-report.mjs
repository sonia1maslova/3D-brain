/**
 * Publish a frozen audit snapshot. Run after the audit and the three capture scripts.
 * Requires Node.js and Python with Pillow. The published pages need only a browser.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

process.chdir(resolve(import.meta.dirname, '..'));
const input = '.cache/verify_report';
const assets = 'docs/verify-assets';
const downloads = 'docs/downloads';
const site = 'https://3d-brain.pages.dev/';
const portable = '3D_brain-verification-report.html';
const anatomy = 'anatomical-mni152';
const tracts = 'hcp1065-tracts';
const macaque = 'macaque-nmt2';
const atlasNames = {
  schaefer100: 'Schaefer 100',
  schaefer200: 'Schaefer 200',
  aal3: 'AAL3',
  destrieux2009: 'Destrieux 2009',
  [anatomy]: 'Harvard–Oxford 解剖组合',
  brainnetome246: 'Brainnetome 246',
  'desikan-killiany': 'Desikan–Killiany',
  glasser360: 'Glasser 360',
  brodmann: 'Brodmann',
  'mouse-ccfv3': '小鼠 Allen CCFv3',
  [macaque]: '猕猴 NMT v2.1',
  [tracts]: 'HCP-1065 白质纤维束',
};
const groups = {
  A: '原网格零形变',
  B: '仿射最近邻降采样',
  C: '跨模板非线性',
  D: '动物脑与流线',
};
const layerNames = { cortex: '皮层', subcortex: '皮层下', cerebellum: '小脑' };
const sources = {
  glasser360: 'https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL',
  brodmann: 'https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/'
    + 'Brodmann_pijn_afni.nii.gz',
  'mouse-ccfv3': 'https://download.alleninstitute.org/informatics-archive/current-release/'
    + 'mouse_ccf/annotation/ccf_2017/annotation_100.nrrd',
  [macaque]: 'https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/NMT_v2.1_sym.tgz',
  [tracts]: 'https://github.com/data-others/atlas/releases/download/hcp1065/'
    + 'hcp1065_avg_tracts_tt.zip',
};

const readAudit = async name => JSON.parse(await readFile(`${input}/${name}.json`, 'utf8'));
const stage = await readAudit('audit_stage1');
const coordinates = await readAudit('audit_js_coords');
const truth = await readAudit('coord_ground_truth');
const upstream = await readAudit('upstream');
const fsl = await readAudit('fsleyes/fslmaths');
// Retain the original probe coordinates and int16 compatibility checks for the audit.
const eyes = await readAudit('fsleyes/fsleyes_manifest');
const desktop = await readAudit('mricrogl_manifest');
const web = await readAudit('ui_shots_manifest');
const plan = await readAudit('unified_masks/slice_plan');
const fourViews = await readAudit('unified_3d_manifest');
const mosaics = await readAudit('unified_mricrogl_manifest');
const lightboxes = await readAudit('unified_fsleyes_manifest');
const manifests = {
  unified_3d: fourViews,
  unified_mricrogl: mosaics,
  unified_fsleyes: lightboxes.shots,
};
const palette = plan.palette.map(colour => colour.hex);
const visualIds = [anatomy, 'aal3', 'schaefer100', 'glasser360', 'brainnetome246',
  'mouse-ccfv3', macaque];
const atlasIds = Object.keys(atlasNames);
const stats = stage.atlases;
const hash = data => createHash('sha256').update(data).digest('hex');
const count = value => value.toLocaleString('en-US');
const percent = value => value.toFixed(3) + '%';
const escapeHtml = value => String(value).replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const asSet = object => new Set(Object.keys(object));
const ofGroup = key => atlasIds.filter(id => stats[id].class === key);
const nativeSize = ofGroup('A').reduce((sum, id) => sum + stats[id].total_voxels, 0);
const files = {};
const images = {};
const captures = {};
const landmarks = {};

// Reject a changed snapshot before publishing the accompanying scientific interpretation.
assert.deepEqual(asSet(stats), asSet(atlasNames));
assert.deepEqual(stage.upstream, upstream);
assert.equal(stage.simpleitk, '2.4.1');
assert.equal(eyes.version, 'FSL 6.0.4 / FSLeyes 0.34.2');
assert.deepEqual(asSet(eyes.shots), asSet(desktop));
assert.deepEqual(asSet(web), asSet(desktop));
assert.equal(asSet(web).size, 7);
assert.deepEqual(palette, ['#3B6CF6', '#E05A47', '#1FA97C']);
assert.equal(lightboxes.version, eyes.version);
assert.deepEqual(asSet(plan.atlases), new Set(visualIds));
for (const manifest of Object.values(manifests)) {
  assert.deepEqual(asSet(manifest), asSet(plan.atlases));
}
assert.equal(nativeSize, 5952942);
assert.equal(asSet(fsl).size, 7);
assert.equal(coordinates.total, 2480);
assert.equal(coordinates.mismatches, 0);
assert.equal(coordinates.seed, truth.seed);
assert.equal(stats[macaque].raw_composition.diff_voxels, 409);
assert.deepEqual(stats[macaque].unlisted_source_ids, { 45: 209, 545: 200 });
assert.equal(stats[tracts].passed, false);
assert.equal(stats[tracts].points_outside_glass_bounds, 33);
assert.equal(stats[tracts].bundles, 46);
assert.equal(stats[tracts].points, 278284);
assert.equal(stats[tracts].streamlines, 9844);

function collectLandmarks(id) {
  const { samples } = truth.atlases[id];
  const result = coordinates.atlases[id];
  const selected = samples.filter(sample => sample.kind === 'landmark');
  assert.equal(samples.length, result.total);
  assert.equal(selected.length, result.landmarks.length);
  assert.equal(result.indexErrors + result.labelErrors + result.signErrors, 0);
  for (const [kind, expected] of [['interior', 200], ['boundary', 10], ['background', 10]]) {
    assert.equal(samples.filter(sample => sample.kind === kind).length, expected);
  }
  return selected.map((sample, index) => {
    const actual = result.landmarks[index];
    for (const key of ['point', 'voxel', 'ids']) assert.deepEqual(actual[key], sample[key]);
    const { point, voxel, ids, layer_ids } = sample;
    return { point, simpleitk: { voxel, ids, layer_ids }, js: actual };
  });
}

async function verifyFile(id, layer, file) {
  const record = stats[id];
  const key = id === anatomy ? layer : id;
  const path = file.replace(/^public\//, '');
  assert.match(path, /^(atlases|demo)\/[\w./-]+\.gz$/);
  assert(!path.includes('..'));
  const payload = await readFile('docs/' + path);
  const digest = hash(payload);
  const expected = id === tracts ? record.built_sha256 : record.built_sha256[layer];
  assert.equal(digest, expected, path);
  const source = upstream[key]?.url ?? sources[key];
  assert.match(source, /^https:\/\//);
  if (record.class === 'A') {
    assert.deepEqual(fsl[key], { diff_voxels: 0, volume_mm3: 0, min: 0, max: 0 });
  }
  if (id !== tracts) {
    const raw = gunzipSync(payload);
    assert(raw.readInt16LE(254) > 0, 'Missing NIfTI sform');
    const matrix = record.grid.affine.slice(0, 3).flat();
    matrix.forEach((entry, index) => {
      assert(Math.abs(raw.readFloatLE(280 + index * 4) - entry) < 1e-6);
    });
    const copy = 'int16-' + basename(path);
    if (desktop[id]?.scalar_int16_header_only.includes(copy)) {
      const viewed = gunzipSync(await readFile(`${input}/${copy}`));
      // Only intent_code and datatype may differ in the MRIcroGL display copy.
      assert(raw.subarray(0, 68).equals(viewed.subarray(0, 68)));
      assert(raw.subarray(72).equals(viewed.subarray(72)));
      assert.equal(viewed.readInt16LE(70), 4);
      for (let offset = raw.readFloatLE(108); offset < raw.length; offset += 2) {
        assert(raw.readUInt16LE(offset) <= 32767);
      }
    }
  }
  return { layer, key, path, sha256: digest, source };
}

for (const id of atlasIds) {
  const record = stats[id];
  if (id === tracts) {
    files[id] = [await verifyFile(id, 'tracts', 'atlases/hcp1065-tracts/tracts.bin.gz')];
    continue;
  }
  assert(record.passed && record.diff_voxels === 0 && record.mask_dice === 1);
  landmarks[id] = collectLandmarks(id);
  const paths = truth.atlases[id].files;
  files[id] = await Promise.all(Object.keys(record.built_sha256).map((layer, index) =>
    verifyFile(id, layer, paths[index])
  ));
  if (!web[id]) continue;
  const { point, voxel, world } = web[id];
  const probe = landmarks[id].find(item => item.point.join() === point.join());
  assert.deepEqual(probe.js.voxel, voxel);
  assert.equal(probe.js.ids.at(-1) ?? null, web[id].id);
  assert.deepEqual(point, world);
  assert.deepEqual(point, eyes.shots[id].point);
  assert.deepEqual(point, desktop[id].point);
  assert.match(eyes.shots[id].lut, /^random_big/);
  captures[id] = {
    point, voxel, id: web[id].id, names: probe.js.sampledNames,
    int16_display_copies: desktop[id].scalar_int16_header_only,
    lut: eyes.shots[id].lut,
  };
}

function verifiedCounts(counts) {
  assert.deepEqual(asSet(counts), new Set(palette));
  for (const pixels of Object.values(counts)) {
    assert(Number.isSafeInteger(pixels) && pixels > 0, 'Missing landmark colour');
  }
  return counts;
}

// Publish only coordinate, label and colour fields. Capture routes and local paths stay private.
function collectVisual(id) {
  const { title, rois, slices } = plan.atlases[id];
  assert.equal(rois.length, 3);
  const views = fourViews[id];
  const mosaic = mosaics[id];
  const lightbox = lightboxes.shots[id];
  const ids = rois.map(roi => roi.id);
  assert.equal(new Set(ids).size, 3);
  for (const manifest of Object.values(manifests)) {
    assert.deepEqual(manifest[id].ids, ids);
  }
  assert.deepEqual(views.errors, []);
  assert.deepEqual(views.materials, palette);
  assert.equal(views.directions.length, 4);
  const mosaicSlices = {
    axial: slices.axial.mosaic_mm,
    coronal: slices.coronal.mosaic_mm,
    sagittal: slices.sagittal.mosaic_mm,
  };
  assert.deepEqual(Object.values(mosaicSlices).map(values => values.length), [6, 4, 2]);
  const positions = Object.values(mosaicSlices).flat();
  // MRIcroGL takes six decimal places. Keep the unrounded plan in the public audit.
  const command = mosaic.mosaic.replace(/^A L- H 0 /, '');
  const rendered = command.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.equal(rendered.length, positions.length);
  positions.forEach((value, index) => {
    assert(Number.isFinite(value) && Math.abs(value - rendered[index]) <= 0.00000051);
  });
  for (const [axis, length] of [['axial', 12], ['coronal', 6]]) {
    assert.equal(slices[axis].mm.length, length);
    assert.deepEqual(lightbox.slices_mm[axis], slices[axis].mm);
    assert(mosaicSlices[axis].every(value => slices[axis].mm.includes(value)));
  }
  return {
    title,
    rois: rois.map(({ id, zh, en }, index) => ({ id, zh, en, hex: palette[index] })),
    brain_3d: {
      views: ['Left Lateral', 'Right Lateral', 'Dorsal', '3/4 Oblique'],
      rgb_counts: verifiedCounts(views.rgb_counts),
    },
    mricrogl: {
      slices_mm: mosaicSlices,
      rgb_counts_100: verifiedCounts(mosaic.rgb_counts_100),
    },
    fsleyes: {
      slices_mm: lightbox.slices_mm,
      rgb_counts: {
        axial: verifiedCounts(lightbox.rgb_counts.axial),
        coronal: verifiedCounts(lightbox.rgb_counts.coronal),
      },
    },
  };
}

const visuals = Object.fromEntries(visualIds.map(id => [id, collectVisual(id)]));
const tasks = [];
for (const id of atlasIds) {
  images[id] = {};
  const kinds = visuals[id] ? ['triptychs', ...Object.keys(manifests)] : ['triptychs'];
  for (const kind of kinds) {
    const png = `${input}/${kind}/${id}.png`;
    const original = hash(await readFile(png));
    if (manifests[kind]) assert.equal(original, manifests[kind][id].sha256, png);
    const name = `${id}-${kind}.webp`;
    images[id][kind] = { name, original_png_sha256: original };
    tasks.push({ png, output: assets + '/' + name, kind });
  }
}

assert.equal(tasks.length, 33);
// Bound download size without upscaling. Original PNG and display WebP have distinct hashes.
await mkdir(assets, { recursive: true });
await mkdir(downloads, { recursive: true });
execFileSync(process.env.PYTHON || 'python', ['-c', `
import json
import sys
from PIL import Image

for task in json.load(sys.stdin):
    with Image.open(task["png"]) as image:
        width = 1400 if task["kind"] == "unified_fsleyes" else 1600
        frame = image.convert("RGB")
        if frame.width > width:
            height = round(frame.height * width / frame.width)
            frame = frame.resize((width, height), Image.Resampling.LANCZOS)
        frame.info.clear()
        frame.save(task["output"], "WEBP", quality=86, method=6)
`], { input: JSON.stringify(tasks) });

const inline = {};
let assetSize = 0;
for (const group of Object.values(images)) {
  for (const entry of Object.values(group)) {
    const data = await readFile(assets + '/' + entry.name);
    assetSize += data.length;
    entry.webp_sha256 = hash(data);
    inline[entry.name] = 'data:image/webp;base64,' + data.toString('base64');
  }
}

const spaces = {
  'mouse-ccfv3': 'AllenCCFv3-Bregma',
  [macaque]: 'NMTv2.1-EBZ',
};
const space = id => spaces[id] ?? 'MNI152NLin6Asym';
const metadata = Object.fromEntries(atlasIds.map(id => [
  id, { name: atlasNames[id], space: space(id), files: files[id] },
]));
const references = Object.fromEntries(Object.entries(upstream).map(([key, entry]) => {
  const { url, sha256, expected_download_sha256, fallback, download_error } = entry;
  return [key, { url, sha256, expected_download_sha256, fallback, download_error }];
}));
const audit = {
  simpleitk: stage.simpleitk, fsl_version: eyes.version, scope: stage.scope,
  upstream: references, metadata, atlases: stats, warp: stage.warp, fslmaths: fsl,
  coordinates, landmarks, captures, images,
  unified_visual_comparison: visuals,
};

function makeCsv() {
  const rows = [[
    'atlas', '名称', '类别', '空间', '分区或束数', '图层', '差异体素', '比较体素',
    '一致率百分数', '前景Dice', '最大仿射差', 'FSL差异体素', '坐标数_整套', '错误点_整套',
    '原图差异体素', '原图一致率百分数', '流线数', '越界点数', '总采样点', '最大越界mm',
    '整套通过', 'SHA256', '文件', '上游',
  ]];
  for (const id of atlasIds) {
    const record = stats[id];
    const result = coordinates.atlases[id];
    for (const file of files[id]) {
      const item = record.layers?.[file.layer] ?? record;
      rows.push([
        id, atlasNames[id], record.class, space(id), item.regions ?? item.bundles, file.layer,
        item.diff_voxels, item.total_voxels, item.exact_percent, item.mask_dice,
        item.max_affine_delta, fsl[file.key]?.diff_voxels, result?.total, result?.mismatches.length,
        record.raw_composition?.diff_voxels, record.raw_composition?.exact_percent,
        record.streamlines, record.points_outside_glass_bounds, record.points,
        record.max_overrun_xyz_mm?.[1], record.passed, file.sha256, site + file.path, file.source,
      ]);
    }
  }
  const quote = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

const notes = {
  [anatomy]: '按原编号反向映射，皮层按左右拆分，皮层下只保留 4–11 和 15–21。三层分开计数。',
  destrieux2009: '对照文件为 Nilearn 缓存中的官方侧化体积，未能重新下载 NITRC 压缩包。',
  brainnetome246: '以最近邻插值对齐至 2 mm，保留编号 1–246。',
  'desikan-killiany': '以最近邻插值对齐至 2 mm。重采样会改变部分分区边界。',
  glasser360: '按 2009c 来源假设投影至 NLin6。右半球编号从 1001–1180 改为 181–360。',
  brodmann: '从 2009c 投影至 NLin6。右半球编号从 101 起减去 61。',
  'mouse-ccfv3': '按 Allen 结构树合并并拆分左右侧，去除 67 个零散体素后比较。',
  [macaque]: '合并 CHARM 四级与 SARM 三级。未收录编号 45 有 209 个体素，545 有 200 个。',
};
const tractWarning = '33 / 278,284 采样点（0.012%）轻度超出玻璃脑包围盒，最大约 1.50 mm';
const headings = {
  overview: '总览', summary: '12套图谱总表', gallery: '四引擎对照画廊',
  probes: '2,480点盲测', repeat: '自行复验', limits: '已知边界',
};
const mapHtml = (list, render) => list.map(render).join('\n');
const slug = id => 'plate-' + id;

function navigation(base) {
  const compact = {
    summary: '图谱总表', gallery: '画廊', probes: '坐标盲测', repeat: '复验', limits: '边界',
  };
  const links = mapHtml(Object.entries(headings), ([key, label]) =>
    `<a href="#${key}" aria-label="${label}">
      <span class="full">${label}</span><span class="compact">${compact[key] ?? label}</span>
    </a>`
  );
  return `<header><div class="wrap bar">
    <a class="brand" href="#overview">
      <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#16191d"/>
        <path d="M15 7C10 1 3 8 6 12C0 17 5 25 10 23C11 29 16 27 16 23V9
          M17 7C22 1 29 8 26 12C32 17 27 25 22 23C21 29 16 27 16 23
          M8 13C13 11 15 15 12 18M24 13C19 11 17 15 20 18"
          stroke="white" stroke-width="1.8" stroke-linecap="round"/>
      </svg>3D_brain · 准确性交叉检验报告</a>
    <nav aria-label="报告章节">${links}</nav>
    <div class="external">
      <a href="${base}">返回 3D_brain</a>
      <a href="${base}pipeline.html">技术路线</a>
    </div>
  </div></header>`;
}

function overview(base, bytes) {
  const toolbar = bytes ? `<div>
    <a class="action primary" href="./downloads/${portable}" download>
      <span aria-hidden="true">↓</span> 下载完整离线对照网页（单文件 HTML）</a>
    <small>${(bytes / 1e6).toFixed(2)} MB · 含全部高清对照图，断网双击可看</small>
  </div>` : `<div class="notice">当前为单文件离线便携版 · 所有对照图片已内联，可直接转发同行双击断网查阅
    <a href="${site}verify.html">查看在线版 ↗</a></div>`;
  const buttons = [
    ['verification-audit.json', '审计数据 .json'],
    ['verification-summary.csv', '汇总表 .csv'],
    ['verify-atlases-standalone.py', '独立复验脚本 .py'],
  ];
  const metrics = [
    ['12 套', '内置标准图谱', '10 套人脑 · 2 套动物脑'],
    ['0 差异体素', '原网格 7 层 · 0 / ' + count(nativeSize), 'SimpleITK 2.4.1 与 FSL 6.0.4 fslmaths'],
    ['2,480 / 2,480', '坐标盲测 · 100.000% 一致', 'SimpleITK 与网页采样代码 volume.js'],
    ['4 大引擎', 'FSLeyes 0.34.2 · MRIcroGL', 'SimpleITK 2.4.1 · 3D_brain'],
  ];
  return `<section id="overview">
    <div class="lead">
      <div>
        <h1>图谱准确性交叉检验报告</h1>
        <p>从上游文件追溯每套图谱，逐体素核对脑区编号，再用同一批物理坐标检验网页采样。
          在 7 套代表图谱中，用三种固定颜色标出脑区，逐一对照 3D 四视角与两款桌面软件的 30 层切片。</p>
      </div>
      <a class="preview" href="#gallery" data-atlas="${anatomy}">
        <div id="preview"></div>
        <span>Harvard–Oxford · 查看同色系四视角 3D 与 30 层多切片对照 →</span>
      </a>
    </div>
    <div class="metrics panel">
      ${mapHtml(metrics, ([value, title, text]) => `<div>
        <strong>${value}</strong>${title}<small>${text}</small></div>`)}
    </div>
    <div class="toolbar">
      ${toolbar}
      <div class="actions">${mapHtml(buttons, ([file, title]) =>
        `<a class="action" href="${base}downloads/${file}" download>${title}</a>`)}
      </div>
    </div>
  </section>`;
}

function comparison(id) {
  const item = stats[id];
  if (id === tracts) {
    return `<b>46/46 束 · 9,844 流线</b>
      <small class="warning">包围盒检查未通过。${tractWarning}。</small>`;
  }
  const mapped = id === macaque ? '（官方四级表映射）' : '';
  const exceptions = {
    [macaque]: `<small class="warning">${percent(stats[macaque].raw_composition.exact_percent)}
      （未过滤原图。排除 409 个官方表未收录体素，编号 45 / 545）</small>`,
    'mouse-ccfv3': '<small>按结构树合并，剔除 67 个零散体素后比较</small>',
    [anatomy]: '<small>还原上游编号并筛选皮层下标签后比较</small>',
    destrieux2009: '<small>Nilearn 缓存的侧化体积</small>',
  };
  const external = item.class === 'A'
    ? `<small class="good">FSL fslmaths · ${files[id].length} 层零差异</small>` : '';
  return `<b>${count(item.diff_voxels)} / ${count(item.total_voxels)}</b>
    <small>${percent(item.exact_percent)}${mapped} · Dice ${item.mask_dice.toFixed(4)}</small>
    ${external}${exceptions[id] ?? ''}`;
}

function fileLinks(file, base) {
  const { path, layer, sha256, source } = file;
  const label = layerNames[layer] ?? (layer === 'tracts' ? '.bin.gz' : '.nii.gz');
  return `<div class="file">
    <div><a href="${base}${path}" download>${label} ↓</a>
      <a href="${escapeHtml(source)}" target="_blank" rel="noreferrer">上游 ↗</a>
    </div>
    <div class="digest"><code>${sha256}</code>
      <button class="copy" data-copy="${sha256}" aria-label="复制 ${label} SHA-256">复制</button>
    </div>
  </div>`;
}

function summary(base) {
  const filters = [['', '全部 12'], ...Object.entries(groups).map(([key, name]) =>
    [key, key + '. ' + name + ' ' + ofGroup(key).length]
  )];
  return `<section id="summary">
    <h2>全量 12 套图谱逐体素量化总表</h2>
    <p>分母为比较的体素总数，含背景。Dice 衡量前景范围的重叠程度，1 表示完全重合。
      B、C 类先对齐到目标网格再比较。流线单独检验束数与空间范围。</p>
    <div class="tabs" role="group" aria-label="按处理类别筛选">
      ${mapHtml(filters, ([key, name]) =>
        `<button data-group="${key}" aria-pressed="${!key}">${name}</button>`)}
    </div>
    <div class="panel">
      <table class="atlas-table">
        <thead><tr><th>图谱与标准空间</th><th>SimpleITK 差异 / 总量</th>
          <th>底层文件与上游来源</th><th>发布文件 SHA-256</th></tr></thead>
        <tbody>${mapHtml(atlasIds, id => {
          const item = stats[id];
          const group = item.class;
          const amount = item.regions ? item.regions + ' 区' : item.bundles + ' 束';
          return `<tr data-class="${group}">
            <th scope="row"><a href="#gallery" data-atlas="${id}">${atlasNames[id]} ↘</a>
              <small>${space(id)} · ${amount}</small>
              <small>${group}. ${groups[group]}</small>
            </th>
            <td>${comparison(id)}</td>
            <td colspan="2">
              ${mapHtml(files[id], file => fileLinks(file, base))}
              ${item.byte_exact ? '<small class="good">官方原字节一致</small>' : ''}
            </td>
          </tr>`;
        })}</tbody>
      </table>
    </div>
  </section>`;
}

function technique(id) {
  const item = stats[id];
  if (id === tracts) {
    return `<details><summary>流线计数与空间包围盒</summary>
      <p>上游 ${count(item.native_streamlines)} 条流线，发布版保留 ${count(item.streamlines)} 条。
        31 条流线含越界点，仅前后轴越界，最大 ${item.max_overrun_xyz_mm[1]} mm。
        此项未逐点重建原始纤维追踪。</p></details>`;
  }
  const { dims, spacing, affine } = item.grid;
  const matrix = mapHtml(affine, row =>
    row.map(value => String(value).padStart(21)).join(' ')
  );
  const shift = item.native_to_built_centroid_mm;
  const warp = stage.warp;
  let extra = '';
  if (item.class === 'A') {
    extra = mapHtml(files[id], ({ key, layer }) => {
      const raw = fsl[key];
      return `<small>fslmaths / fslstats · ${layerNames[layer] ?? id} · 差异体素 ${raw.diff_voxels}
        · ${raw.volume_mm3.toFixed(6)} mm³ · 范围 [${raw.min}, ${raw.max}]</small>`;
    });
  }
  if (shift) {
    extra += `<p>原网格至发布版的分区质心偏移，均值 ${shift.mean.toFixed(4)} mm，
      最大 ${shift.max.toFixed(4)} mm。对齐后的参照与发布版质心偏移为 0 mm。</p>`;
  }
  if (item.class === 'C') {
    extra += `<p>2009c → NLin6 · T1 相关 r = ${warp.t1_r.toFixed(4)} ·
      Brain Mask Dice = ${warp.mask_dice.toFixed(4)} ·
      Jacobian 行列式 ${warp.jacobian_lps.map(value => value.toFixed(4)).join('–')}。
      往返平均误差从 NLin6 出发为 3.4 × 10⁻⁸ mm，从 2009c 出发为
      ${warp['2009c'].mean_mm.toFixed(4)} mm。</p>`;
  }
  return `<details>
    <summary>技术明细 · 网格、仿射矩阵与检验结果${visuals[id] ? '、RGB 像素计数' : ''}</summary>
    <p>${notes[id] ?? '直接比较上游与发布文件的原网格标签。'}</p>
    <p>dims ${dims.join(' × ')} · spacing ${spacing.join(' × ')} mm
      · max|Δaffine| = ${item.max_affine_delta}</p>
    <small>4 × 4 sform 仿射矩阵 · 体素索引 → RAS 毫米坐标</small>
    <pre>${matrix}</pre>${extra}
    ${pixelTable(visuals[id])}
  </details>`;
}

function pixelTable(visual) {
  if (!visual) return '';
  const rows = [
    ['3D_brain 四视角', visual.brain_3d.rgb_counts],
    ['MRIcroGL 全部切片', visual.mricrogl.rgb_counts_100],
    ['FSLeyes 轴向', visual.fsleyes.rgb_counts.axial],
    ['FSLeyes 冠状', visual.fsleyes.rgb_counts.coronal],
  ];
  return `<h3>原始截图中的固定 RGB 像素数</h3>
    <p>统计不透明度设为 100% 时与各色值完全相同的像素，不计图例。
      光照、边缘混色和缩放会影响像素值。网页使用压缩的 WebP，计数以原始 PNG 为准。
      像素数不能换算成脑区体积。</p>
    <div class="scroll"><table class="numbers">
      <thead><tr><th>实拍范围</th>${mapHtml(palette, hex => `<th>${hex}</th>`)}</tr></thead>
      <tbody>${mapHtml(rows, ([label, counts]) => `<tr>
        <th scope="row">${label}</th>
        ${mapHtml(palette, hex => `<td>${count(counts[hex])}</td>`)}
      </tr>`)}</tbody>
    </table></div>`;
}

function plate(id, kind, title, offline) {
  const { name } = images[id][kind];
  const url = offline ? inline[name] : './verify-assets/' + name;
  const alt = escapeHtml((visuals[id]?.title ?? atlasNames[id]) + ' · ' + title);
  return `<button class="zoom" aria-label="放大 ${alt}">
    <img src="${url}" alt="${alt}">
  </button>`;
}

const millimetres = value => Number(value.toFixed(3)).toString();
const axes = { axial: '轴向 Z', coronal: '冠状 Y', sagittal: '矢状 X' };

function sliceRanges(slices) {
  return Object.entries(slices).map(([axis, values]) => {
    const start = millimetres(values[0]);
    const end = millimetres(values.at(-1));
    return `<span>${axes[axis]}　${start} 至 ${end} mm</span>`;
  }).join(' · ');
}

// The axial and coronal mosaic positions form a subset of the lightbox positions.
function sharedSlices(visual) {
  const mosaic = visual.mricrogl.slices_mm;
  const lightbox = visual.fsleyes.slices_mm;
  return `<div class="positions">
    <b>按位置对照切片</b>
    <small>两款软件共用 10 个切面。按从左到右、从上到下的顺序，在各自切面内从 1 开始编号。</small>
    ${mapHtml(['axial', 'coronal'], axis => `<table>
      <caption>${axes[axis]} · MRIcroGL 切片位置与 FSLeyes 层号</caption>
      <tbody><tr><th scope="row">位置 (mm)</th>
        ${mapHtml(mosaic[axis], value => `<td>${millimetres(value)}</td>`)}
      </tr><tr><th scope="row">层号</th>
        ${mapHtml(mosaic[axis], value => `<td>${lightbox[axis].indexOf(value) + 1}</td>`)}
      </tr></tbody>
    </table>`)}
    <small>矢状 X 仅见于 MRIcroGL，两层分别为 ${mosaic.sagittal.map(millimetres).join('、')} mm。</small>
  </div>`;
}

function viewerPanels(id, offline) {
  const visual = visuals[id];
  if (!visual) return '';
  const brainTitle = '3D_brain 四视角立体实拍';
  const mosaicTitle = 'MRIcroGL 同色系 12 层多切面灯箱';
  const eyesTitle = 'FSLeyes 0.34.2 同色系 18 层多切面灯箱';
  return `<h3>${escapeHtml(visual.title)}<span class="subtitle">同色系多视角 3D 与多切片实拍对照</span></h3>
    <div class="legend">
      ${mapHtml(visual.rois, roi => `<div>
        <i style="background: ${roi.hex}" aria-hidden="true"></i>
        <div><code>${roi.hex}</code> <b>${escapeHtml(roi.zh)}</b>
          <small>(${escapeHtml(roi.en)}, ID ${roi.id})</small>
        </div>
      </div>`)}
    </div>
    <p class="orientation">三款软件使用同一套底层 .nii.gz，固定 RGB 配色 100% 一致
      （${palette.join(' / ')}，100% 不透明像素实测通过）。
      MRIcroGL 与 FSLeyes 加载从图谱提取的脑区掩膜，轴向和冠状切片采用放射学视角（R 在左、L 在右）。
      点击任意图片可高清放大。</p>
    <figure class="four-views">
      <figcaption><b>${brainTitle}</b><small>左外侧 · 右外侧 · 背侧俯视 · 3/4 立体透视</small></figcaption>
      ${plate(id, 'unified_3d', brainTitle, offline)}
    </figure>
    <div class="viewers">
      <figure>
        <figcaption><b>${mosaicTitle}</b>
          <small>6 轴向 + 4 冠状 + 2 矢状</small>
          <small>${sliceRanges(visual.mricrogl.slices_mm)}</small>
        </figcaption>
        <div>
          ${plate(id, 'unified_mricrogl', mosaicTitle, offline)}
          ${sharedSlices(visual)}
        </div>
      </figure>
      <figure>
        <figcaption><b>${eyesTitle}</b>
          <small>12 轴向 + 6 冠状 · FSL 6.0.4 无头实拍</small>
          <small>${sliceRanges(visual.fsleyes.slices_mm)}</small>
        </figcaption>
        ${plate(id, 'unified_fsleyes', eyesTitle, offline)}
      </figure>
    </div>`;
}

function gallery(offline) {
  const order = [...visualIds, ...atlasIds.filter(id => !visuals[id])];
  return `<section id="gallery">
    <div class="gallery-head">
      <h2>交互式同色系四引擎对照画廊</h2>
      <div class="picker">
        <label for="choice">选择图谱</label>
        <select id="choice">${mapHtml(order, id => {
          const label = visuals[id] ? visuals[id].title + ' · 实拍' : atlasNames[id];
          return `<option value="${id}">${escapeHtml(label)}</option>`;
        })}</select>
        <button data-step="-1" aria-label="上一套">←</button>
        <button data-step="1" aria-label="下一套">→</button>
      </div>
    </div>
    ${mapHtml(order, id => {
      const title = id === tracts ? '流线与玻璃脑三视图' : 'SimpleITK 2.4.1 逐体素差分图';
      const caption = id === tracts
        ? '轴向、冠状、矢状正交投影。' + tractWarning + '。'
        : '官方上游原图按本套规则生成的参照 | 3D_brain 底层 .nii.gz | 逐体素 Diff（红色标记差异）';
      return `<article class="panel" id="${slug(id)}" ${id === anatomy ? '' : 'hidden'}>
        ${viewerPanels(id, offline)}
        <h3>${atlasNames[id]} · ${title}</h3>
        <small class="caption">${caption}　点击图片放大 · Esc 关闭</small>
        ${plate(id, 'triptychs', title, offline)}
        ${technique(id)}
      </article>`;
    })}
  </section>`;
}

function spotChecks(id) {
  const rows = landmarks[id];
  const selected = rows.filter(row => row.js.ids.length).slice(0, 2);
  if (captures[id]) {
    const probe = rows.find(row => row.point.join() === captures[id].point.join());
    if (!selected.includes(probe)) selected.unshift(probe);
  }
  const cell = item => item.voxel.join(', ') + ' / ' + (item.ids.join('+') || '0');
  return mapHtml(selected, ({ point, simpleitk, js }) => `<tr>
    <th scope="row">${atlasNames[id]}</th>
    <td>${point.join(', ')}</td>
    <td>${cell(simpleitk)}</td>
    <td>${cell(js)}</td>
    <td>${escapeHtml(js.sampledNames.join(' + ') || '背景，未命中')}</td>
  </tr>`);
}

function probes() {
  const volumes = Object.keys(landmarks);
  return `<section id="probes">
    <h2>2,480 点跨引擎坐标盲测</h2>
    <p>SimpleITK 2.4.1 预先生成物理坐标与参照答案。
      Node.js 调用网页实际使用的 <code>src/volume.js</code> 和
      <code>src/coordinate-search.js</code>，按坐标独立读取体素索引和各层标签，再比对答案。</p>
    <p>每套取 200 个随机前景点、10 个边界点、10 个背景点，另加人脑每套 6 个、动物脑每套 3 个地标。
      随机种子为 ${coordinates.seed}。左右翻转检查限有侧别的地标，核对物理坐标符号及命中标签的侧别。</p>
    <small class="compact">左右滑动表格查看全部指标</small>
    <div class="panel scroll">
      <table class="numbers">
        <thead><tr><th>体积图谱</th><th>点数</th><th>地标</th><th>体素误差</th>
          <th>标签误差</th><th>左右翻转</th><th>一致率</th></tr></thead>
        <tbody>${mapHtml(volumes, id => {
          const row = coordinates.atlases[id];
          return `<tr><th scope="row">${atlasNames[id]}</th><td>${row.total}</td>
            <td>${row.landmarks.length}</td><td>${row.indexErrors}</td>
            <td>${row.labelErrors}</td><td>${row.signErrors}</td>
            <td>${percent(row.exactPercent)}</td></tr>`;
        })}</tbody>
        <tfoot><tr><th>合计 · 11 套</th><td>${count(coordinates.total)}</td>
          <td>60</td><td>0</td><td>0</td><td>0</td><td>${percent(coordinates.exactPercent)}</td>
        </tr></tfoot>
      </table>
    </div>
    <details><summary>地标抽查 · 查看坐标、体素索引与实际脑区名称</summary>
      <p>坐标单位为 mm，各图谱采用总表所列空间。索引从 0 开始，ID 0 表示背景。
        表中列出实际采样名称，完整地标见审计数据。</p>
      <small class="compact">左右滑动表格查看全部地标数据</small>
      <div class="panel scroll"><table class="landmarks">
        <thead><tr><th>图谱</th><th>物理坐标</th><th>SimpleITK 索引 / ID</th>
          <th>JS 索引 / ID</th><th>实际命中</th></tr></thead>
        <tbody>${mapHtml(volumes, spotChecks)}</tbody>
      </table></div>
    </details>
  </section>`;
}

function command(title, text) {
  return `<div class="command">
    <div><small>${title}</small>
      <button class="copy" data-copy="${escapeHtml(text)}">复制</button>
    </div>
    <pre><code>${escapeHtml(text)}</code></pre>
  </div>`;
}

function repeat(base) {
  const compare = 'fslmaths -dt float built.nii.gz -sub official.nii.gz -abs diff -odt float'
    + ' && fslstats diff -V -R';
  const sample = 'python verify-atlases-standalone.py official.nii.gz built.nii.gz'
    + ' --coord -26 -20 -16';
  return `<section id="repeat">
    <h2>3 步独立复验</h2>
    <p>建议先选 Schaefer 100 或 200。以下命令要求两份文件的网格和标签编号相同。
      组合图谱需先恢复编号并筛选标签，B、C 类需先重采样，动物脑需先按相同规则映射。</p>
    <h3>1　下载文件并核对 SHA-256</h3>
    <p>从 3D_brain「导出 / 图谱信息」或上方总表下载 .nii.gz，保存为 built.nii.gz。
      将上游对应体积保存为 official.nii.gz。核对发布文件的哈希值，确认文件内容未改变。</p>
    ${command('Windows · PowerShell', 'Get-FileHash .\\built.nii.gz -Algorithm SHA256')}
    ${command('Linux / 已安装 GNU coreutils 的 macOS', 'sha256sum built.nii.gz')}
    ${command('macOS 自带命令', 'shasum -a 256 built.nii.gz')}
    <h3>2　用 FSL 计算差异</h3>
    <p>取两份图像逐体素之差的绝对值。若完全一致，非零体素数、体积、最小值和最大值都为 0。</p>
    ${command('FSL · fslmaths 与 fslstats', compare)}
    <h3>3　用独立 Python 脚本核对坐标</h3>
    <p>将<a href="${base}downloads/verify-atlases-standalone.py" download>复验脚本</a>
      与两份图像放在同一目录。使用 Python 3.9 或更高版本，无需安装第三方库。
      脚本要求两份文件均有有效 sform。示例点在 Schaefer 图谱中为背景，在 AAL3 中命中左侧海马。</p>
    ${command('Python · 同网格 NIfTI-1', sample)}
    <aside class="panel">
      <h3>桌面阅片提示</h3>
      <p><b>FSLeyes</b>　查看 Glasser 360、Brainnetome 246 或 AAL3 等超过 100 区的图谱时，
        选择 Random (big) 色表（1,200 色）。</p>
      <p><b>MRIcroGL</b>　部分旧版加载 uint16 与 NIFTI_INTENT_LABEL 组合较慢。
        若整数标签均在 0–32767 内，可将显示副本转为 int16，保留原文件用于哈希核验。</p>
      ${command('FSL · 仅生成显示副本', 'fslmaths in.nii.gz out.nii.gz -odt short')}
      <p>早期单切片兼容性测试中，Harvard–Oxford 皮层、皮层下及 Glasser 360 的显示副本只改写了
        intent_code 和 datatype 两个头字段。解压后逐字节核验，仿射矩阵和体素数据均未改变。</p>
    </aside>
  </section>`;
}

function limits() {
  return `<section id="limits">
    <h2>已知边界与实测发现</h2>
    <ol>
      <li><b>猕猴 NMT v2.1 有 409 个体素被排除。</b>
        CHARM 四级表未收录编号 45 和 545，占比较网格的 0.024%。
        与未过滤原图的一致率为 99.976%，按表映射后为 100.000%。</li>
      <li><b>HCP-1065 未通过严格包围盒检查。</b>
        ${tractWarning}，位于皮层玻璃脑前额极一侧。包围盒只描述整体范围，无法证明每条流线的解剖准确性。</li>
      <li><b>三维外壳与体素标签分开处理。</b>
        默认 smoothVox 和 Taubin 平滑改变显示外壳，坐标查询仍读取原始体素。
        将平滑设为 0 可查看原始阶梯状边界。</li>
      <li><b>模板和来源限制定位精度。</b>
        跨模板可能有 1–3 mm 的局部差异。从表面投影到体积时，脑沟两侧尤其容易混淆，参见
        <a href="https://doi.org/10.1073/pnas.1801582115">Coalson 等，2018，PNAS</a>。
        C 类复验共用既定逆位移场，只检验流程的可重复性。NITRC 下载页返回反机器人校验，
        Destrieux 2009 改用本地 Nilearn 缓存的官方侧化体素文件，未重新验证上游压缩包。</li>
      <li><b>适用范围。</b>本报告供科研探索、定位参考和教学展示。3D_brain 非临床诊断工具。</li>
    </ol>
    <a href="#overview">返回总览 ↑</a>
  </section>`;
}

// This function is embedded verbatim so file:// has no script or fetch dependencies.
function bindReport() {
  const choice = document.querySelector('#choice');
  const preview = document.querySelector('#preview');
  const firstImage = document.querySelector('.four-views img');
  preview.append(firstImage.cloneNode());
  function showAtlas(id) {
    choice.value = id;
    for (const article of document.querySelectorAll('article')) {
      article.hidden = article.id !== 'plate-' + id;
    }
  }
  choice.onchange = () => showAtlas(choice.value);
  for (const button of document.querySelectorAll('[data-step]')) {
    button.onclick = () => {
      const index = choice.selectedIndex + Number(button.dataset.step);
      choice.selectedIndex = (index + choice.length) % choice.length;
      showAtlas(choice.value);
    };
  }
  for (const link of document.querySelectorAll('[data-atlas]')) {
    link.onclick = () => showAtlas(link.dataset.atlas);
  }
  const filters = document.querySelectorAll('[data-group]');
  for (const filter of filters) {
    filter.onclick = () => {
      const key = filter.dataset.group;
      for (const tab of filters) tab.setAttribute('aria-pressed', tab === filter);
      for (const row of document.querySelectorAll('[data-class]')) {
        row.hidden = Boolean(key && key !== row.dataset.class);
      }
    };
  }
  const dialog = document.querySelector('dialog');
  const frame = dialog.querySelector('.frame');
  const title = dialog.querySelector('strong');
  const toggle = dialog.querySelector('.scale');
  const close = dialog.querySelector('.close');
  toggle.onclick = () => {
    const expanded = frame.classList.toggle('expanded');
    toggle.textContent = expanded ? '适应窗口' : '原始尺寸';
  };
  for (const button of document.querySelectorAll('.zoom')) {
    button.onclick = () => {
      const image = button.querySelector('img');
      title.textContent = image.alt;
      frame.replaceChildren(image.cloneNode());
      frame.classList.remove('expanded');
      toggle.textContent = '原始尺寸';
      dialog.showModal();
      close.focus();
    };
  }
  close.onclick = () => dialog.close();
  dialog.onclick = event => {
    if (event.target === dialog) dialog.close();
  };
  for (const button of document.querySelectorAll('.copy')) {
    button.onclick = async () => {
      const value = button.dataset.copy;
      let success = false;
      try {
        await navigator.clipboard.writeText(value);
        success = true;
      } catch {
        const field = document.createElement('textarea');
        field.value = value;
        field.style.position = 'fixed';
        field.style.top = '0';
        document.body.append(field);
        field.select();
        success = document.execCommand('copy');
        field.remove();
        button.focus();
      }
      button.textContent = success ? '已复制' : '请手动复制';
      setTimeout(() => { button.textContent = '复制'; }, 1800);
    };
  }
  const links = [...document.querySelectorAll('nav a')];
  function trackSections() {
    const link = links.filter(item => {
      return document.querySelector(item.hash).getBoundingClientRect().top <= 135;
    }).at(-1) ?? links[0];
    for (const item of links) item.toggleAttribute('data-current', item === link);
  }
  addEventListener('scroll', trackSections, { passive: true });
  trackSections();
}

const styles = `
:root {
  --bg: #f6f6f3;
  --surface: #ffffff;
  --ink: #16191d;
  --muted: #4f5861;
  --accent: #0f6c78;
  --line: rgba(22, 25, 29, 0.09);
  --border: rgba(22, 25, 29, 0.16);
  --soft: #e6efed;
  --mono: "SF Mono", "Cascadia Code", Consolas, monospace;
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}
html {
  scroll-padding-top: 86px;
  font-variant-numeric: tabular-nums;
  background: var(--bg);
  color: var(--ink);
}
body {
  margin: 0;
  font: 16px/1.72 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei",
    "Segoe UI", sans-serif;
  font-variant-numeric: tabular-nums;
}
.compact {
  display: none;
}
.wrap {
  width: min(1120px, 92%);
  margin: auto;
}
a,
button,
summary {
  color: var(--accent);
  text-decoration: none;
  cursor: pointer;
}
a:hover,
summary:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 3px;
}
button,
select,
.action {
  border: 1px solid var(--border);
  border-radius: 9px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  background: var(--surface);
  padding: 9px 14px;
}
select {
  min-width: 0;
  color: var(--ink);
  cursor: pointer;
}
button:hover,
.action:hover {
  background: var(--soft);
  border-color: var(--accent);
  text-decoration: none;
}
header {
  position: sticky;
  z-index: 5;
  top: 0;
  background: rgba(246, 246, 243, .96);
  backdrop-filter: blur(18px);
  border-bottom: 1px solid var(--line);
}
.bar,
.brand,
nav,
.external,
.toolbar,
.actions,
.picker,
.command > div,
.dialog-head,
.digest {
  display: flex;
  align-items: center;
  gap: 12px;
}
.bar {
  justify-content: space-between;
  padding: 14px 0;
  font-size: 13px;
  white-space: nowrap;
}
.brand {
  font-size: 15px;
  font-weight: 650;
  gap: 8px;
  color: var(--ink);
}
nav {
  gap: 18px;
}
nav a {
  color: var(--muted);
}
nav [data-current] {
  color: var(--accent);
  font-weight: bold;
}
section {
  padding: 42px 0 48px;
  border-bottom: 1px solid var(--border);
}
#overview {
  padding: 36px 0;
}
.lead {
  display: grid;
  grid-template-columns: 1.45fr 1fr;
  gap: 48px;
  align-items: center;
  margin-bottom: 30px;
}
h1,
h2,
h3,
p,
figure,
pre {
  margin: 0;
}
h1,
h2,
h3 {
  line-height: 1.35;
  letter-spacing: -.025em;
  text-wrap: balance;
}
h1 {
  font-size: clamp(30px, 3.4vw, 46px);
  margin-bottom: 16px;
}
h2 {
  font-size: clamp(24px, 2.25vw, 32px);
  margin-bottom: 14px;
}
h3 {
  font-size: 20px;
  margin: 26px 0 12px;
}
p {
  max-width: 60em;
  color: var(--muted);
  margin: 10px 0 16px;
}
.lead p {
  font-size: 17px;
  margin: 0;
}
.preview {
  font-size: 13px;
  text-align: center;
}
#preview {
  border: 1px solid var(--line);
  border-radius: 14px;
  overflow: hidden;
  background: var(--surface);
  aspect-ratio: 40 / 27;
  margin-bottom: 6px;
}
img {
  display: block;
  width: 100%;
}
.panel {
  background: var(--surface);
  border-radius: 16px;
  border: 1px solid var(--line);
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(22, 25, 29, .04);
}
.metrics {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  font-size: 14px;
}
.metrics > div {
  padding: 18px 20px;
  border-left: 1px solid var(--line);
}
.metrics strong {
  display: block;
  font-size: clamp(24px, 2.1vw, 30px);
  line-height: 1.3;
  margin-bottom: 7px;
  letter-spacing: -.025em;
}
small {
  display: block;
  font-size: 13px;
  color: var(--muted);
  font-weight: 400;
}
.toolbar {
  justify-content: space-between;
  margin-top: 24px;
  flex-wrap: wrap;
}
.toolbar small {
  margin-top: 5px;
  text-align: center;
}
.actions {
  flex-wrap: wrap;
}
.action {
  display: inline-block;
}
.primary {
  color: white;
  background: var(--accent);
  padding: 11px 20px;
}
.primary:hover {
  background: #0b5059;
}
.notice {
  font-size: 14px;
  color: var(--muted);
}
.notice a {
  display: block;
  font-weight: 600;
}
.tabs {
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
  margin: 18px 0 14px;
}
.tabs button {
  background: transparent;
  padding: 8px 2px;
  border: 0;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-weight: 500;
}
.tabs button:hover,
.tabs [aria-pressed="true"] {
  color: var(--accent);
  border-color: var(--accent);
}
.tabs [aria-pressed="true"] {
  font-weight: 700;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  text-align: left;
  line-height: 1.6;
}
th,
td {
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
}
thead {
  color: var(--muted);
  font-size: 13px;
}
tbody tr:last-child > *,
tfoot > tr > * {
  border-bottom: 0;
}
tbody tr:hover {
  background: #f9fbfa;
}
.atlas-table {
  table-layout: fixed;
}
.atlas-table thead th:nth-child(1) {
  width: 23%;
}
.atlas-table thead th:nth-child(2) {
  width: 26%;
}
.atlas-table thead th:nth-child(3) {
  width: 15%;
}
.atlas-table tbody th,
.atlas-table td {
  padding-block: 17px;
}
.file {
  display: grid;
  grid-template-columns: 31% 1fr;
  align-items: center;
  min-height: 44px;
}
.file + .file {
  border-top: 1px solid var(--line);
  margin-top: 6px;
  padding-top: 6px;
}
.file a {
  margin-right: 8px;
  display: inline-block;
}
code,
pre {
  font-family: var(--mono);
  font-size: 14px;
}
.digest {
  min-width: 0;
  justify-content: space-between;
}
.digest code {
  color: var(--muted);
  font-size: 13px;
  word-break: break-all;
  max-width: 32ch;
  user-select: all;
}
.copy {
  flex-shrink: 0;
  padding: 6px 10px;
  font-size: 13px;
}
.good,
tfoot {
  color: var(--accent);
  font-weight: 600;
}
.warning {
  color: #91460d;
}
.gallery-head,
.four-views figcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}
.gallery-head h2 {
  margin: 0;
}
.picker {
  min-width: 0;
  font-size: 14px;
}
.picker select {
  padding: 12px;
}
.picker button {
  font-size: 18px;
  padding: 6px 14px;
}
article,
aside {
  padding: 26px;
}
article h3:first-child,
aside h3 {
  margin-top: 0;
}
article p {
  font-size: 15px;
}
.zoom {
  width: 100%;
  display: block;
  padding: 0;
  border-color: var(--line);
  cursor: zoom-in;
  overflow: hidden;
  margin-bottom: 10px;
}
.zoom:hover {
  outline: 2px solid var(--accent);
}
.legend,
.viewers {
  display: grid;
  gap: 20px;
}
.legend {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 14px 0;
  border-block: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.legend > div {
  display: flex;
  gap: 10px;
}
.legend code {
  margin-right: 6px;
  color: var(--muted);
}
.legend i {
  flex: none;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  margin-top: 6px;
}
.subtitle::before {
  content: " · ";
}
.orientation {
  font-size: 14px;
  max-width: none;
  margin-bottom: 18px;
}
.viewers {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: 24px;
}
.viewers figure {
  display: grid;
  grid-row: span 2;
  grid-template-rows: subgrid;
  align-content: start;
  gap: 10px;
}
.viewers .zoom {
  align-self: start;
  margin: 0;
}
figcaption {
  font-size: 17px;
}
figcaption span {
  display: inline-block;
}
.four-views figcaption,
.caption {
  margin-bottom: 10px;
}
.positions {
  padding-top: 20px;
  overflow: auto;
}
.positions table {
  margin: 14px 0;
  text-align: center;
  white-space: nowrap;
}
.positions caption,
.positions th {
  text-align: left;
}
.positions caption {
  color: var(--muted);
}
.positions th,
.positions td {
  padding: 7px 4px;
  font-size: 13px;
}
details {
  margin-top: 20px;
}
article details {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
summary {
  font-weight: 600;
  padding: 6px 0;
}
pre {
  overflow: auto;
  margin: 10px 0;
  background: #f3f5f4;
  padding: 14px;
  border-radius: 9px;
}
.scroll {
  overflow: auto;
}
.numbers {
  white-space: nowrap;
  text-align: right;
}
.numbers th:first-child {
  text-align: left;
}
tfoot {
  border-top: 2px solid var(--border);
}
.landmarks {
  min-width: 900px;
}
.landmarks td:not(:last-child) {
  white-space: nowrap;
}
.command {
  border-radius: 12px;
  background: var(--surface);
  padding: 12px 18px;
  border: 1px solid var(--line);
  margin: 10px 0;
}
.command > div {
  justify-content: space-between;
}
.command pre {
  padding: 0;
  margin: 6px 0;
  background: transparent;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
aside {
  margin-top: 30px;
}
aside p:last-child {
  margin-bottom: 0;
}
ol {
  max-width: 58em;
  padding-left: 24px;
}
li {
  padding: 8px 0 8px 6px;
  color: var(--muted);
}
li b {
  color: var(--ink);
}
li::marker {
  font-weight: bold;
  color: var(--accent);
}
dialog {
  width: min(96vw, 1750px);
  max-width: 96vw;
  max-height: 96dvh;
  border: 0;
  padding: 0;
  border-radius: 14px;
}
dialog::backdrop {
  background: rgba(15, 21, 26, .8);
}
.dialog-head {
  padding: 10px 14px;
}
.dialog-head strong {
  flex: 1;
  font-size: 14px;
}
.frame {
  max-height: 80dvh;
  overflow: auto;
}
.frame img {
  max-height: 80dvh;
  object-fit: contain;
}
.expanded img {
  width: auto;
  max-height: none;
  margin: auto;
}
body:has(dialog[open]) {
  overflow: hidden;
}
@media (max-width: 1120px) {
  html {
    scroll-padding-top: 114px;
  }
  .bar {
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 0;
  }
  nav {
    order: 3;
    width: 100%;
    overflow-x: auto;
    padding: 3px 0;
  }
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
  .metrics > div:nth-child(n+3) {
    border-top: 1px solid var(--line);
  }
  .lead {
    gap: 20px;
  }
  .file {
    display: block;
  }
  .digest {
    margin-top: 6px;
  }
  .atlas-table thead th:nth-child(3) {
    width: 24%;
  }
}
@media (max-width: 850px) {
  .lead,
  .legend,
  .viewers {
    grid-template-columns: minmax(0, 1fr);
  }
  .legend {
    gap: 10px;
  }
  .subtitle {
    display: block;
    margin-top: 4px;
    font-size: 15px;
    color: var(--muted);
  }
  .subtitle::before {
    content: none;
  }
  .four-views figcaption {
    gap: 2px;
  }
  .viewers figure {
    display: block;
    grid-row: auto;
  }
  figcaption {
    margin-bottom: 10px;
  }
  .positions {
    padding-top: 12px;
  }
  .positions td,
  .positions th {
    font-size: 12px;
    padding: 6px 2px;
  }
  .preview {
    max-width: 480px;
    margin: auto;
  }
  .atlas-table,
  .atlas-table tbody,
  .atlas-table th,
  .atlas-table td,
  .atlas-table tr {
    display: block;
    width: 100%;
  }
  .atlas-table thead {
    display: none;
  }
  .atlas-table tr {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }
  .atlas-table tbody th,
  .atlas-table td {
    border: 0;
    padding: 4px 0;
  }
  .atlas-table tbody th a {
    font-size: 17px;
  }
  .digest::before {
    content: "SHA-256";
    font: 12px var(--mono);
    color: var(--muted);
  }
  .digest {
    gap: 8px;
  }
  .picker {
    width: 100%;
    flex-wrap: wrap;
    gap: 6px;
  }
  .picker label {
    position: absolute;
    clip-path: inset(50%);
  }
  .picker select {
    flex: 1;
    font-size: 13px;
    padding: 11px 4px;
  }
  .picker button {
    padding: 5px 11px;
  }
  .tabs {
    gap: 4px 14px;
  }
  .actions {
    gap: 6px;
  }
  .toolbar .action {
    font-size: 13px;
    padding: 9px;
  }
  article,
  aside {
    padding: 16px;
  }
  .dialog-head {
    gap: 6px;
  }
  .dialog-head button {
    padding: 6px;
    white-space: nowrap;
  }
  .dialog-head strong {
    font-size: 12px;
  }
}
@media (max-width: 620px) {
  .wrap {
    width: calc(100% - 32px);
  }
  nav {
    gap: 6px;
    justify-content: space-between;
  }
  nav .full {
    display: none;
  }
  .compact {
    display: block;
  }
  small.compact {
    margin: 6px 0;
  }
  .bar {
    font-size: 12px;
  }
  .brand {
    font-size: 13px;
    gap: 4px;
  }
  .brand svg {
    display: none;
  }
  .external {
    gap: 8px;
  }
  section,
  #overview {
    padding: 24px 0;
  }
  .lead {
    margin-bottom: 18px;
  }
  .lead p,
  body {
    font-size: 15px;
  }
  .metrics > div {
    padding: 12px 10px;
    font-size: 13px;
  }
  .metrics strong {
    font-size: 21px;
  }
  small,
  .digest code {
    font-size: 12px;
  }
  .toolbar {
    margin-top: 18px;
  }
  .toolbar > div {
    width: 100%;
    text-align: center;
  }
  .toolbar .action {
    flex: auto;
    font-size: 12px;
    padding: 9px 5px;
  }
  .toolbar .primary {
    display: block;
    font-size: 14px;
  }
  .preview {
    font-size: 12px;
  }
  h3 {
    font-size: 18px;
  }
  .digest::before {
    display: none;
  }
  .file > div:first-child::after {
    content: "SHA-256";
    font: 12px var(--mono);
    color: var(--muted);
  }
}
@media (max-width: 370px) {
  .picker select {
    flex-basis: 100%;
  }
}
@media print {
  html,
  body {
    background: white;
    font-size: 10pt;
  }
  header,
  .toolbar,
  .tabs,
  .copy,
  .picker,
  .preview,
  dialog {
    display: none;
  }
  .wrap,
  .lead {
    width: 100%;
    display: block;
  }
  section {
    padding: 16px 0;
  }
  .panel,
  .scroll,
  pre {
    overflow: visible;
    box-shadow: none;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .landmarks {
    min-width: 0;
  }
  table,
  .landmarks td:not(:last-child) {
    font-size: 8pt;
    white-space: normal;
  }
  .viewers {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  tr,
  figure,
  .zoom,
  .command {
    break-inside: avoid;
  }
  h2,
  h3 {
    break-after: avoid;
  }
}
`;

function render(bytes) {
  const base = bytes ? './' : site;
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="3D_brain 12 套图谱的量化检验、实拍对照、坐标盲测与复验方法">
  <link rel="icon" href="data:,">
  <title>3D_brain · 准确性交叉检验报告</title>
  <style>${styles}</style>
</head>
<body>
  ${navigation(base)}
  <main class="wrap">
    ${overview(base, bytes)}
    ${summary(base)}
    ${gallery(!bytes)}
    ${probes()}
    ${repeat(base)}
    ${limits()}
  </main>
  <dialog aria-labelledby="zoom-title">
    <div class="dialog-head">
      <strong id="zoom-title"></strong>
      <button class="scale">原始尺寸</button>
      <button class="close">关闭</button>
    </div>
    <div class="frame"></div>
  </dialog>
  <script>(${bindReport.toString()})();</script>
</body>
</html>
`;
}

const offlinePage = render();
const outputs = {
  'docs/verify.html': render(Buffer.byteLength(offlinePage)),
  [downloads + '/' + portable]: offlinePage,
  [downloads + '/verification-audit.json']: JSON.stringify(audit, null, 2) + '\n',
  [downloads + '/verification-summary.csv']: makeCsv(),
};
for (const [path, contents] of Object.entries(outputs)) {
  assert(!/(?:\b[A-Za-z]:[\\/]|\.cache[\\/]|\/(?:home|Users)\/|\.ssh[\\/])/i.test(contents),
    'Unexpected local path in ' + path);
  await writeFile(path, contents);
  console.log(path, Buffer.byteLength(contents), 'bytes');
}
// Delete only known, superseded single-slice assets after all new files are written.
for (const id of visualIds) {
  for (const kind of ['ui_shots', 'mricrogl', 'fsleyes']) {
    const path = `${assets}/${id}-${kind}.webp`;
    await rm(path, { force: true });
  }
}
assert.deepEqual(new Set(await readdir(assets)), asSet(inline));
console.log(assets, tasks.length, 'images', assetSize, 'bytes');

