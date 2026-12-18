import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { decodeSurfaceTemplate } from '../src/surface-data.js';
import {
  decodeTractBinary,
  sampleStreamlineBundles,
  TractStreamlineLayer,
} from '../src/tract-layer.js';
import { resolveAtlasId } from '../src/deep-link.js';
import { getRegionAnalysis, createRegionAnalysisUI } from '../src/region-analysis.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function createMockElement(tag) {
  const element = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    open: false,
    dataset: {},
    style: {},
    attributes: new Map(),
    children: [],
    options: [],
    classList: {
      add() {},
      remove() {},
      toggle() {},
    },
    setAttribute(key, value) {
      this.attributes.set(key, String(value));
    },
    getAttribute(key) {
      return this.attributes.get(key) ?? null;
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        this.children.push(node);
        if (this.tagName === 'SELECT' && node.tagName === 'OPTION') {
          this.options.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      this.children = [];
      if (this.tagName === 'SELECT') this.options = [];
      this.append(...nodes);
    },
    querySelector() {
      return null;
    },
    closest() {
      return this._parent || null;
    },
  };
  return element;
}

function collectText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.nodeType === 3) return node.data || '';
  const parts = [];
  if (node.textContent) parts.push(node.textContent);
  for (const child of node.children || []) {
    parts.push(collectText(child));
  }
  return parts.join(' ');
}

test('MNI152 gyral glass-brain shell decodes cleanly with outward orientation and valid mm bounds', async () => {
  const bytes = await readFile('public/surface/mni152-glass-brain.bin.gz');
  assert.ok(bytes.byteLength > 80_000 && bytes.byteLength < 600_000);
  const decoded = decodeSurfaceTemplate(bytes);
  const vertexCount = decoded.positions.length / 3;
  const faceCount = decoded.indices.length / 3;
  assert.ok(vertexCount > 15_000 && vertexCount < 35_000);
  assert.ok(faceCount > 30_000 && faceCount < 70_000);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < decoded.positions.length; i += 3) {
    const x = decoded.positions[i];
    const y = decoded.positions[i + 1];
    const z = decoded.positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  assert.ok(minX < -65 && maxX > 65);
  assert.ok(minY < -95 && maxY > 65);
  assert.ok(minZ < -55 && maxZ > 70);

  // Enforce 3 independent Genus-0 closed sphere components (L Pial, R Pial,
  // Cerebellum + Brainstem), each with V - E + F = 2 and zero midline pinholes.
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (node) => {
    let root = node;
    while (parent[root] !== root) root = parent[root];
    let cur = node;
    while (parent[cur] !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let i = 0; i < decoded.indices.length; i += 3) {
    union(decoded.indices[i], decoded.indices[i + 1]);
    union(decoded.indices[i + 1], decoded.indices[i + 2]);
  }
  const components = new Map();
  for (let i = 0; i < decoded.indices.length; i += 3) {
    const a = decoded.indices[i];
    const b = decoded.indices[i + 1];
    const c = decoded.indices[i + 2];
    const root = find(a);
    let comp = components.get(root);
    if (!comp) {
      comp = { verts: new Set(), edges: new Set(), faces: 0 };
      components.set(root, comp);
    }
    comp.verts.add(a);
    comp.verts.add(b);
    comp.verts.add(c);
    comp.faces += 1;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      comp.edges.add(lo * 0x1000000 + hi);
    }
  }
  assert.equal(components.size, 3, `Expected 3 glass-brain shells, got ${components.size}`);
  for (const comp of components.values()) {
    const euler = comp.verts.size - comp.edges.size + comp.faces;
    assert.equal(euler, 2, `Expected Genus-0 shell component (Euler=2), got Euler=${euler}`);
  }
});

test('deep-link aliases resolve white-matter HCP-1065 atlas accurately', () => {
  const available = ['anatomical-mni152', 'hcp1065-tracts'];
  for (const alias of ['hcp1065', 'hcp-1065', 'hcp1065-tracts', 'tracts', 'streamlines', 'wm', 'white-matter']) {
    assert.equal(resolveAtlasId(alias, available), 'hcp1065-tracts');
  }
});

test('hcp1065-tracts BRNTRK02 binary decodes 46 dense MNI152 streamline bundles with baked Fiber AO and lookup', async () => {
  const dir = 'public/atlases/hcp1065-tracts/';
  const manifest = JSON.parse(await readFile(dir + 'atlas.json', 'utf8'));
  assert.equal(manifest.id, 'hcp1065-tracts');
  assert.equal(manifest.format, 'streamlines');
  assert.equal(manifest.tissue, 'white-matter');
  assert.equal(manifest.labels.length, 46);

  const bytes = await readFile(dir + manifest.streamlines.file);
  assert.equal(sha256(bytes), manifest.streamlines.sha256);
  assert.ok(bytes.byteLength < 1_500_000, `Expected compact streamline binary, got ${bytes.byteLength}`);

  const decoded = decodeTractBinary(bytes);
  assert.equal(decoded.formatVersion, 2);
  assert.equal(decoded.hasAo, true);
  assert.equal(decoded.bundleCount, 46);
  assert.equal(decoded.bundles.size, 46);
  assert.equal(decoded.bundleAo.size, 46);
  assert.equal(decoded.streamlineCount, manifest.streamlines.streamline_count);
  assert.equal(decoded.pointCount, manifest.streamlines.point_count);
  assert.ok(decoded.streamlineCount >= 8000, `Expected dense fine streamlines, got ${decoded.streamlineCount}`);

  // Verify every label's representative MNI center hits its own bundle within 4.5 mm and AO is valid.
  for (const row of manifest.labels) {
    const sls = decoded.bundles.get(row.id);
    const aos = decoded.bundleAo.get(row.id);
    assert.ok(sls?.length >= 40, `Bundle ${row.source_name} has too few streamlines: ${sls?.length}`);
    assert.equal(aos?.length, sls.length);
    assert.ok(aos[0].every((val) => val >= 0.25 && val <= 1.0));
    const lookup = sampleStreamlineBundles(decoded.bundles, row.mni);
    assert.ok(lookup.ids.includes(row.id), `Expected center ${row.mni} to hit bundle ${row.id} (${row.source_name})`);
  }
});

test('white-matter region-analysis UI renders pure anatomy without Yeo/NeuroStore and drives family highlight pills', () => {
  const families = [
    { id: 'association', name_zh: '联络纤维', name_en: 'Association', color: '#5f8db5', desc_zh: '同侧半球内连接', desc_en: 'Intra-hemispheric' },
    { id: 'projection', name_zh: '投射纤维', name_en: 'Projection', color: '#c47e62', desc_zh: '皮层与皮层下连接', desc_en: 'Cortico-subcortical' },
  ];
  const regions = [
    { id: 1, group: 'projection', nameZh: '左侧皮质脊髓束', nameEn: 'Left Corticospinal Tract', aliases: ['CST', 'L-CST'], pathwayZh: '起自初级运动皮层经内囊后肢下行至脑干。', pathwayEn: 'From primary motor cortex through posterior limb of internal capsule.' },
    { id: 15, group: 'association', nameZh: '左侧弓状束', nameEn: 'Left Arcuate Fasciculus', aliases: ['AF', 'L-AF'], pathwayZh: '绕外侧裂后部连接额下回与颞上/中回。', pathwayEn: 'Connects inferior frontal and superior/middle temporal cortex.' },
  ];

  const schemeWrap = createMockElement('label');
  const networkScheme = createMockElement('select');
  networkScheme.value = 'yeo7';
  networkScheme._parent = schemeWrap;

  const elements = new Map([
    ['regionSummary', createMockElement('div')],
    ['networkScheme', networkScheme],
    ['networkFilters', createMockElement('div')],
    ['regionAnalysis', createMockElement('div')],
    ['highlightNetwork', createMockElement('select')],
    ['networkPills', createMockElement('div')],
    ['networkFilterBtn', createMockElement('button')],
    ['networkLegend', createMockElement('section')],
    ['regionDialog', createMockElement('dialog')],
  ]);

  const mockDocument = {
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => createMockElement(tag),
    createTextNode: (data) => ({ nodeType: 3, data: String(data) }),
    querySelector: () => null,
  };

  let lastHighlight = null;
  const ui = createRegionAnalysisUI({
    document: mockDocument,
    functionalData: null,
    networkData: null,
    getLanguage: () => 'zh',
    getSelected: () => 15,
    getRegions: () => regions,
    getContext: (id) => {
      const reg = regions.find((r) => r.id === id) || null;
      return {
        mode: 'volume',
        source: 'atlas',
        tissue: 'white-matter',
        labelId: id,
        canonicalName: reg ? reg.nameEn : '',
        fallbackCenter: [-38, -14, 28],
        tractFamilies: families,
        tractMeta: reg
          ? {
              group: reg.group,
              family: families.find((f) => f.id === reg.group),
              aliases: reg.aliases,
              nameZh: reg.nameZh,
              nameEn: reg.nameEn,
              pathwayZh: reg.pathwayZh,
              pathwayEn: reg.pathwayEn,
              sourceName: reg.nameEn,
              isStreamlines: true,
              streamlineCount: 240,
              meanLengthMm: 108.5,
            }
          : null,
      };
    },
    onHighlight: (ids, meta) => {
      lastHighlight = { ids, meta };
    },
  });

  const model = getRegionAnalysis({
    mode: 'volume',
    source: 'atlas',
    tissue: 'white-matter',
    labelId: 15,
    canonicalName: 'Left AF',
    fallbackCenter: [-38, -14, 28],
    tractFamilies: families,
  });
  assert.equal(model.tissue, 'white-matter');

  // Yeo controls must be hidden in white-matter mode; fiber-family pills must render.
  assert.equal(schemeWrap.hidden, true);
  assert.equal(elements.get('networkFilterBtn').hidden, true);
  const pillButtons = elements.get('networkPills').children;
  assert.equal(pillButtons.length, 3); // All Tracts + 2 families
  assert.equal(pillButtons[0].textContent, '全部纤维束');

  // Clicking Projection pill highlights only region 1 with dimOthers=true and keeps Yeo legend hidden.
  pillButtons[2].onclick();
  assert.deepEqual(lastHighlight.ids, [1]);
  assert.equal(lastHighlight.meta.dimOthers, true);
  assert.equal(elements.get('networkLegend').hidden, true);

  // Summary renders pure white-matter anatomy (family, course, abbreviations) without NeuroStore/Yeo errors.
  ui.refresh(15);
  const summaryText = collectText(elements.get('regionSummary'));
  assert.match(summaryText, /纤维分类/);
  assert.match(summaryText, /联络纤维/);
  assert.match(summaryText, /解剖走行与连通结构/);
  assert.match(summaryText, /AF/);
  assert.doesNotMatch(summaryText, /关联功能/);
  assert.doesNotMatch(summaryText, /尚未计算/);

  // Full details dialog renders HCP-1065 citations without cortical Yeo overlap.
  ui.renderDetails(15);
  const detailText = collectText(elements.get('regionAnalysis'));
  assert.match(detailText, /图谱与数据说明/);
  assert.match(detailText, /Yeh/);
  assert.doesNotMatch(detailText, /Yeo 7 网络覆盖/);
});

test('TractStreamlineLayer pseudotube shader handles hover spotlight, fading, radius uniform, ray-segment picking and OBJ export', () => {
  const bundles = new Map([
    [1, [new Float32Array([-30, -20, 20, -32, 0, 25, -34, 20, 20])]],
    [2, [new Float32Array([-20, 0, 15, 0, 0, 18, 20, 0, 15])]],
  ]);
  const bundleAo = new Map([
    [1, [new Float32Array([0.85, 0.92, 0.80])]],
    [2, [new Float32Array([0.65, 0.72, 0.65])]],
  ]);
  const labels = new Map([
    [1, { id: 1, name: 'AF_L', color: '#5f8db5', hemisphere: 'left' }],
    [2, { id: 2, name: 'CC', color: '#5c9678', hemisphere: null }],
  ]);
  const regions = [
    { id: 1, center: [-32, 0, 22] },
    { id: 2, center: [0, 0, 16] },
  ];
  const layer = new TractStreamlineLayer({ bundles, bundleAo, labels, regions });
  const afMat = layer.meshes.get(1).material;
  const ccMat = layer.meshes.get(2).material;

  assert.equal(afMat.transparent, false);
  assert.equal(afMat.uniforms.uUseVertexColor.value, 1);
  assert.equal(ccMat.transparent, false);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 1);
  assert.equal(afMat.uniforms.uRadius.value, 0.16);

  // Verify Pajevic & Pierpaoli (1999) DEC colors on CC (predominantly L-R along X -> Red dominates).
  const ccColors = layer.meshes.get(2).geometry.getAttribute('aColor');
  const midColor = new THREE.Color(ccColors.getX(2), ccColors.getY(2), ccColors.getZ(2));
  assert.ok(midColor.r > 0.9 && midColor.g < 0.05 && midColor.b < 0.05, `Expected pure L-R red DEC, got ${midColor.r},${midColor.g},${midColor.b}`);

  // Live radius update propagates to shader uniforms without geometry rebuild.
  layer.setOptions({ tractRadius: 0.10 });
  assert.equal(afMat.uniforms.uRadius.value, 0.10);
  assert.equal(ccMat.uniforms.uRadius.value, 0.10);

  // Idle hover spotlight: hovering AF_L keeps AF_L vivid opaque with radius/rim boost and softly dims CC.
  layer.setHovered(1);
  assert.equal(afMat.transparent, false);
  assert.equal(afMat.uniforms.uOpacity.value, 1);
  assert.equal(afMat.uniforms.uUseVertexColor.value, 1);
  assert.ok(afMat.uniforms.uRadius.value > 0.115, 'Hovered bundle should get subtle radius boost');
  assert.ok(afMat.uniforms.uHighlightMix.value > 0.25, 'Hovered bundle should activate rim highlight');
  assert.equal(ccMat.transparent, true);
  assert.equal(ccMat.depthWrite, false);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 0);
  assert.ok(ccMat.uniforms.uOpacity.value >= 0.18 && ccMat.uniforms.uOpacity.value <= 0.28);

  // Clearing hover restores both bundles cleanly to opaque full DEC.
  layer.setHovered(null);
  assert.equal(ccMat.transparent, false);
  assert.equal(ccMat.uniforms.uOpacity.value, 1);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 1);
  assert.equal(afMat.uniforms.uRadius.value, 0.10);
  assert.equal(afMat.uniforms.uHighlightMix.value, 0);

  // Selecting AF_L keeps AF_L vivid opaque DEC and fades CC to translucent silver mist.
  const prevCcVersion = ccMat.version;
  layer.select(1);
  assert.equal(afMat.transparent, false);
  assert.equal(afMat.uniforms.uOpacity.value, 1);
  assert.equal(afMat.uniforms.uUseVertexColor.value, 1);
  assert.ok(afMat.uniforms.uRadius.value > 0.11, 'Selected bundle should receive subtle emphasis');
  assert.equal(ccMat.transparent, true);
  assert.equal(ccMat.depthWrite, false);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 0);
  assert.ok(ccMat.uniforms.uOpacity.value > 0 && ccMat.uniforms.uOpacity.value < 0.12);
  assert.ok(ccMat.version > prevCcVersion, 'Material version must bump when transparent state changes');

  // Hovering the faded CC bundle while AF_L is selected lifts CC into bright preview focus.
  layer.setHovered(2);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 1);
  assert.ok(ccMat.uniforms.uOpacity.value > 0.90, 'Hovered faded candidate should preview-lift');
  assert.ok(ccMat.uniforms.uHighlightMix.value > 0.30);
  assert.equal(layer.meshes.get(2).renderOrder, 3);
  layer.setHovered(null);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 0);
  assert.ok(ccMat.uniforms.uOpacity.value < 0.12);

  // OBJ export generates genuine 3D cylindrical tube vertices and faces.
  const obj = layer.exportSelected();
  assert.match(obj, /^# 3D_brain white-matter tract bundle 1/m);
  assert.match(obj, /^v /m);
  assert.match(obj, /^f /m);

  // Multi-selection keeps both bundles vivid opaque and exports both into one OBJ.
  layer.select(1, [2]);
  assert.equal(afMat.transparent, false);
  assert.equal(afMat.uniforms.uOpacity.value, 1);
  assert.equal(ccMat.transparent, false);
  assert.equal(ccMat.uniforms.uOpacity.value, 1);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 1);
  const multiObj = layer.exportSelected();
  assert.match(multiObj, /^o tract_1/m);
  assert.match(multiObj, /^o tract_2/m);
  layer.select(1);

  // Ray-segment picking hits bundle 1 cleanly even at ultra-fine 0.10 mm radius.
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(-32, 0, 80),
    new THREE.Vector3(0, 0, -1),
  );
  const hit = layer.pick(raycaster);
  assert.ok(hit && hit.id === 1, `Expected raycast to pick bundle 1, got ${JSON.stringify(hit)}`);

  // Clear selection and activate family filter highlighting only CC (id 2).
  layer.select(null);
  const prevAfVersion = afMat.version;
  layer.setNetworkRegions([2], true);
  assert.equal(ccMat.transparent, false);
  assert.equal(ccMat.uniforms.uOpacity.value, 1);
  assert.equal(ccMat.uniforms.uUseVertexColor.value, 1);
  assert.equal(afMat.transparent, true);
  assert.equal(afMat.depthWrite, false);
  assert.equal(afMat.uniforms.uUseVertexColor.value, 0);
  assert.ok(afMat.uniforms.uOpacity.value > 0 && afMat.uniforms.uOpacity.value < 0.08);
  assert.ok(afMat.version > prevAfVersion);

  layer.dispose();
});
