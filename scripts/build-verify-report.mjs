/** Publish the three capture sets only after checking their labels, order and original bytes. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { assertSafe } from './package-submission-source.mjs';

process.chdir(resolve(import.meta.dirname, '..'));

const cache = '.cache/verify_report';
const assets = 'docs/verify-assets';
const downloads = 'docs/downloads';
const offlineName = '3D_brain-verification-report.html';
const manifestName = 'verify-sampling-manifest.json';
const repository = 'https://github.com/sonia1maslova/3D-brain';
const site = 'https://3d-brain.pages.dev/';
const anatomy = 'anatomical-mni152';
const tracts = 'hcp1065-tracts';
const extra = 'scripts/prepare-extra-atlases.py';
const dataIO = 'scripts/atlas_data_io.py';
const spec = readJson('scripts/verify-visual-spec.json');
const palette = spec.palette.map(color => color.hex);

function schaeferSource(count, revision) {
  return `https://github.com/ThomasYeoLab/CBIG/blob/${revision}/stable_projects/`
    + 'brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/MNI/'
    + `Schaefer2018_${count}Parcels_7Networks_order_FSLMNI152_2mm.nii.gz`;
}

// Keep the original distributors and mirrors explicit, including derived volume editions.
const sources = [
  {
    id: anatomy,
    name: 'Harvard–Oxford',
    provider: 'FSL · data_atlases',
    upstream: 'https://git.fmrib.ox.ac.uk/fsl/data_atlases/-/tree/'
      + '0710b98b574ac89f91cfac0a47eb95cc21f034a9',
    files: ['cortex.nii.gz', 'subcortex.nii.gz', 'cerebellum.nii.gz'],
    method: '原 2 mm 网格保留，皮层按 X 分左右（原派生脚本未入公库）',
    references: [
      `public/atlases/${anatomy}/SOURCES.md`,
      `public/atlases/${anatomy}/mask-validation.json`,
      'scripts/verify-all-atlases.py',
    ],
  },
  {
    id: 'aal3',
    name: 'AAL3',
    provider: 'OXCNS · AAL3 v1',
    upstream: 'https://www.oxcns.org/AAL3v1_for_SPM12.zip',
    method: '保留 2 mm 标签值，规范 NIfTI 头信息',
    references: [extra + '#L307'],
  },
  {
    id: 'brainnetome246',
    name: 'Brainnetome 246',
    provider: 'INCF · BNA 镜像',
    upstream: 'https://scalablebrainatlas.incf.org/templates/BNA/source/'
      + 'BN_Atlas_274_noCb_uint16.nii.gz',
    method: '提取 1–246 号分区，最近邻重采样至 2 mm',
    references: [extra + '#L482'],
  },
  {
    id: 'glasser360',
    name: 'Glasser 360',
    provider: 'HCP-MMP · FSL 版',
    upstream: 'https://github.com/mbedini/The-HCP-MMP1.0-atlas-in-FSL',
    method: '体积版非线性配准至 MNI152，重编右半球编号',
    references: ['scripts/prepare-glasser360.py', dataIO],
  },
  {
    id: 'brodmann',
    name: 'Brodmann',
    provider: 'AFNI · Pijnenburg',
    upstream: 'https://afni.nimh.nih.gov/pub/dist/atlases/afni_atlases_dist/'
      + 'Brodmann_pijn_afni.nii.gz',
    method: '非线性配准至 MNI152，右半球编号改为 40–78',
    references: ['scripts/prepare-brodmann.py', dataIO],
  },
  {
    id: 'schaefer100',
    name: 'Schaefer 100',
    provider: 'CBIG · 100 分区',
    upstream: schaeferSource(100, 'master'),
    files: ['Schaefer100_2mm.nii.gz'],
    method: '官方原文件直用，字节未修改',
    references: ['public/demo/sources.md'],
  },
  {
    id: 'schaefer200',
    name: 'Schaefer 200',
    provider: 'CBIG · 200 分区',
    upstream: schaeferSource(200, '634f676630929a71297852d01dd92a287103e861'),
    method: '官方原文件字节未改，整理标签元数据',
    references: [extra + '#L618'],
  },
  {
    id: 'desikan-killiany',
    name: 'Desikan–Killiany',
    provider: 'abagen · 体积版',
    upstream: 'https://github.com/rmarkello/abagen/blob/main/abagen/data/'
      + 'atlas-desikankilliany.nii.gz',
    method: '从 1 mm 最近邻重采样至 2 mm，保留 83 区',
    references: [extra + '#L739'],
  },
  {
    id: 'destrieux2009',
    name: 'Destrieux 2009',
    provider: 'NITRC · Nilearn',
    upstream: 'https://www.nitrc.org/frs/download.php/11942/destrieux2009.tgz',
    method: '保留原 2 mm 网格与 148 区，规范 NIfTI 头信息',
    references: [extra + '#L900'],
  },
  {
    id: tracts,
    name: 'HCP-1065',
    provider: 'Fiber Data Hub',
    upstream: 'https://github.com/data-others/atlas/releases/download/hcp1065/'
      + 'hcp1065_avg_tracts_tt.zip',
    files: ['tracts.bin.gz'],
    method: '逐点变换流线坐标，按弧长重采样并压缩',
    references: ['scripts/prepare-hcp1065-tracts.py', dataIO],
  },
  {
    id: 'mouse-ccfv3',
    name: '小鼠 Allen CCFv3',
    provider: 'Allen Institute',
    upstream: 'https://download.alleninstitute.org/informatics-archive/current-release/'
      + 'mouse_ccf/annotation/ccf_2017/annotation_100.nrrd',
    files: ['atlas.nii.gz'],
    method: '按结构层级合并为 146 区，以前囟为坐标原点',
    references: ['scripts/prepare-mouse-ccfv3.py'],
  },
  {
    id: 'macaque-nmt2',
    name: '猕猴 NMT v2.1',
    provider: 'NIMH · AFNI',
    upstream: 'https://afni.nimh.nih.gov/pub/dist/atlases/macaque/nmt/NMT_v2.1_sym.tgz',
    files: ['atlas.nii.gz'],
    method: '合并 CHARM 第 4 层与 SARM 第 3 层，保留 0.5 mm 网格',
    references: ['scripts/prepare-macaque-nmt2.py'],
  },
];

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function hash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function repoURL(reference, id) {
  const [path, line] = reference.split('#L');
  assert(existsSync(path) && statSync(path).isFile(), `Missing repository file: ${path}`);
  if (line) {
    const definition = readFileSync(path, 'utf8').split(/\r?\n/)[Number(line) - 1];
    const expected = 'def build_' + id.replaceAll('-', '_') + '(';
    assert(definition?.startsWith(expected), `Outdated anchor for ${id}: ${reference}`);
  }
  return `${repository}/blob/main/${reference}`;
}

function provenanceFor({ id, name, provider, upstream, method, files, references }) {
  const directory = id === 'schaefer100' ? 'public/demo' : `public/atlases/${id}`;
  const filenames = files ?? [id + '.nii.gz'];
  return {
    id,
    name,
    provider,
    upstream_url: upstream,
    method,
    files: filenames.map(filename => {
      const path = directory + '/' + filename;
      return { path, repo_url: repoURL(path), sha256: hash(path) };
    }),
    script_urls: references.map(path => repoURL(path, id)),
  };
}

const provenance = sources.map(provenanceFor);
const volumes = provenance.filter(atlas => atlas.id !== tracts);
const volumeIds = new Set(volumes.map(atlas => atlas.id));
assert.deepEqual(new Set(Object.keys(spec.atlases)), volumeIds);
assert.deepEqual(palette, ['#3B6CF6', '#E05A47', '#1FA97C']);

function sampleFor({ id, files }) {
  const { title, space, min_norm_distance, rois } = spec.atlases[id];
  assert.equal(rois.length, 3);
  assert.equal(new Set(rois.map(roi => roi.id)).size, 3);
  assert.deepEqual(new Set(rois.map(roi => roi.hemisphere)), new Set(['L', 'R']));
  assert(min_norm_distance > 0);
  assert.deepEqual(new Set(rois.map(roi => 'public/' + roi.volume)), new Set(
    files.map(file => file.path)
  ));
  return {
    title,
    space,
    min_norm_distance,
    rois: rois.map(({ id, zh, en, hemisphere, voxels, centroid_mm }) => ({
      id, zh, en, hemisphere, voxels, centroid_mm,
    })),
  };
}

const samples = Object.fromEntries(volumes.map(atlas => [atlas.id, sampleFor(atlas)]));
const { seed, method, version } = spec.sampling;
const sampling = { seed, method, version, script_url: repoURL('scripts/sample-verify-rois.py') };
const manifest = JSON.stringify({ sampling, provenance, atlases: samples }, null, 2) + '\n';

const captures = {
  '3dbrain': 'unified_3d',
  'mricrogl-3d': 'unified_mricrogl_3d',
  'mricrogl-slices': 'unified_mricrogl',
};

function collectCaptures() {
  const jobs = [];
  for (const [suffix, directory] of Object.entries(captures)) {
    const records = readJson(`${cache}/${directory}_manifest.json`);
    assert.deepEqual(new Set(Object.keys(records)), volumeIds);
    for (const id of volumeIds) {
      const record = records[id];
      const input = `${cache}/${directory}/${id}.png`;
      assert.deepEqual(record.ids, samples[id].rois.map(roi => roi.id), input);
      assert.equal(hash(input), record.sha256, input);
      if (suffix === '3dbrain') {
        assert.deepEqual(record.materials, palette);
        assert.deepEqual(record.errors, []);
      }
      jobs.push({ input, size: record.size, output: `${assets}/${id}-${suffix}.webp` });
    }
  }
  return jobs;
}

function encodeCaptures(jobs) {
  const encoder = `
import json
import sys
from PIL import Image

for job in json.load(sys.stdin):
    with Image.open(job["input"]) as image:
        if list(image.size) != job["size"]:
            raise ValueError(job["input"])
        image.save(job["output"], format="WEBP", quality=84, method=6)
`;
  execFileSync('python', ['-c', encoder], { input: JSON.stringify(jobs) });
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function external(url, label) {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
}

function sourceRow(atlas) {
  const { id, name, provider, upstream_url, files, method, script_urls } = atlas;
  const title = id === tracts ? name : `<a href="#compare=${id}">${name}</a>`;
  const dataLinks = files.map(file => {
    const filename = basename(file.path);
    const label = files.length > 1 ? filename.replace('.nii.gz', '') : filename;
    return external(file.repo_url, label);
  });
  const refs = script_urls.map(url => external(url, basename(url)));
  return `<tr data-source="${id}">
    <th scope="row">${title}</th>
    <td data-label="官方来源">${external(upstream_url, provider + ' ↗')}</td>
    <td data-label="本仓库文件"><span>${dataLinks.join(' · ')}</span></td>
    <td data-label="处理方式与脚本">${method}<small>${refs.join(' · ')}</small></td>
  </tr>`;
}

function table(title, rows) {
  return `<table>
    <caption>${title}</caption>
    <thead><tr>
      <th scope="col">图谱</th>
      <th scope="col">官方来源</th>
      <th scope="col">本仓库文件</th>
      <th scope="col">处理方式与脚本</th>
    </tr></thead>
    <tbody>${rows.map(sourceRow).join('\n')}</tbody>
  </table>`;
}

function switches(group) {
  return group.map(({ id, name }) =>
    `<button data-atlas="${id}" aria-pressed="${id === anatomy}">${name}</button>`
  ).join('\n');
}

function options(group) {
  return group.map(({ id, name }) => `<option value="${id}">${name}</option>`).join('\n');
}

function legendItem(roi, index) {
  return `<li style="--color: ${palette[index]}">
    <strong>${escapeHtml(roi.zh)}</strong> <span>ID ${roi.id}</span>
    <small lang="en">${escapeHtml(roi.en)}</small>
  </li>`;
}

function comparison({ id, name }) {
  const { title, space, rois } = samples[id];
  function image(suffix, label) {
    const hidden = suffix === 'mricrogl-slices' ? ' hidden' : '';
    return `<img loading="lazy" src="./verify-assets/${id}-${suffix}.webp"
      alt="${name} · ${label}"${hidden}>`;
  }
  return `<article data-panel="${id}"${id === anatomy ? '' : ' hidden'}>
    <div class="meta">
      <div><h3 lang="en">${escapeHtml(title)}</h3> <span>${escapeHtml(space)}</span></div>
      <div>固定种子随机抽样 · 空间均匀（Seed: ${escapeHtml(seed)}）
        ${external(sampling.script_url, '抽样脚本 ↗')}
      </div>
    </div>
    <ul class="legend">${rois.map(legendItem).join('\n')}</ul>
    <div class="viewers">
      <figure>
        <figcaption>3D_brain · 四视角立体</figcaption>
        <button class="zoom" aria-haspopup="dialog">
          ${image('3dbrain', '3D_brain · 四视角立体')}
        </button>
      </figure>
      <figure>
        <figcaption>MRIcroGL
          <span class="modes" role="group" aria-label="MRIcroGL 视图">
            <button aria-pressed="true">3D 多视角</button>
            <button aria-pressed="false">切面对照</button>
          </span>
        </figcaption>
        <button class="zoom" aria-haspopup="dialog">
          ${image('mricrogl-3d', 'MRIcroGL · 3D 多视角')}
          ${image('mricrogl-slices', 'MRIcroGL · 切面对照')}
        </button>
      </figure>
    </div>
  </article>`;
}

function template(name) {
  return readFileSync('templates/' + name, 'utf8').replaceAll('\r\n', '\n');
}

function renderPage(offline) {
  const human = volumes.filter(atlas => !spec.atlases[atlas.id].animal);
  const animals = volumes.filter(atlas => spec.atlases[atlas.id].animal);
  const values = {
    style: template('verify.css'),
    home: offline ? site : './',
    core: table('核心 · 人脑灰质图谱（9 套）', human),
    extended: table('延伸 · 白质纤维与动物脑（3 套）', provenance.slice(human.length)),
    hashes: provenance.flatMap(atlas => atlas.files).map(file =>
      `<div><dt>${file.path}</dt><dd>${file.sha256}</dd></div>`
    ).join('\n'),
    humanButtons: switches(human),
    animalButtons: switches(animals),
    humanOptions: options(human),
    animalOptions: options(animals),
    cards: volumes.map(comparison).join('\n'),
    count: volumes.length,
    repository,
    offlineLink: offline ? '' :
      `<a download href="./downloads/${offlineName}">下载离线单文件版 (.html)</a> · `,
    manifestName,
    manifestURL: offline
      ? 'data:application/json;base64,' + Buffer.from(manifest).toString('base64')
      : './downloads/' + manifestName,
  };
  const page = template('verify.html').replace(/{{(\w+)}}/g, (_, key) => {
    assert(Object.hasOwn(values, key), 'Unknown template field ' + key);
    return values[key];
  });
  if (!offline) return page;

  return page.replace(/\.\/verify-assets\/[\w-]+\.webp/g, path =>
    'data:image/webp;base64,' + readFileSync('docs/' + path).toString('base64')
  );
}

async function removeObsoleteFiles() {
  for (const name of await readdir(assets)) {
    if (/-(?:triptychs|unified_\w+)\.webp$/.test(name)) await rm(assets + '/' + name);
  }
  for (const name of [
    'verification-audit.json',
    'verification-summary.csv',
    'verify-atlases-standalone.py',
  ]) {
    await rm(downloads + '/' + name, { force: true });
  }
}

const jobs = collectCaptures();
await mkdir(assets, { recursive: true });
await mkdir(downloads, { recursive: true });
encodeCaptures(jobs);
const outputs = {
  'docs/verify.html': renderPage(false),
  [downloads + '/' + offlineName]: renderPage(true),
  [downloads + '/' + manifestName]: manifest,
};
for (const [path, contents] of Object.entries(outputs)) {
  assertSafe(path, contents);
  assert.doesNotMatch(contents, /\b[A-Z]:[\\/]|\.cache[\\/]|\/(?:home|Users)\/|\.ssh[\\/]/i);
}
for (const [path, contents] of Object.entries(outputs)) {
  await writeFile(path, contents);
  console.log(path, Buffer.byteLength(contents), 'bytes');
}
// Keep the previous report usable if the inputs fail validation or encoding.
await removeObsoleteFiles();
const bytes = jobs.reduce((total, job) => total + statSync(job.output).size, 0);
console.log(jobs.length, 'WebP images,', bytes, 'bytes');
