import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync, deflateSync } from 'node:zlib';
import { parseSurfaceLabelFile, parseGiftiSurface } from '../src/surface-formats.js';

const metadata = values => '<MetaData>' + Object.entries(values).map(([name, value]) => `<MD><Name>${name}</Name><Value>${value}</Value></MD>`).join('') + '</MetaData>';
const table = '<LabelTable><Label Key="0" Red="0" Green="0" Blue="0" Alpha="0">背景</Label><Label Key="7" Red="1" Green="0.5" Blue="0" Alpha="1">区域 &amp; A</Label><Label Key="8" Red="0" Green="1" Blue="0" Alpha="1">B</Label></LabelTable>';
function array({ values, dimensions = [values.length], encoding = 'ASCII', type = 'NIFTI_TYPE_INT32', little = true, order = 'RowMajorOrder', intent = 'NIFTI_INTENT_LABEL', meta = {}, compress = 'zlib' }) {
  let data;
  if (encoding === 'ASCII') data = values.join(' ');
  else {
    const float = type === 'NIFTI_TYPE_FLOAT32', bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
    values.forEach((value, index) => float ? view.setFloat32(index * 4, value, little) : view.setInt32(index * 4, value, little));
    data = encoding === 'GZipBase64Binary' ? Buffer.from(compress === 'gzip' ? gzipSync(bytes) : deflateSync(bytes)).toString('base64') : Buffer.from(bytes).toString('base64');
  }
  return `<DataArray Intent="${intent}" DataType="${type}" ArrayIndexingOrder="${order}" Dimensionality="${dimensions.length}" ${dimensions.map((value, i) => `Dim${i}="${value}"`).join(' ')} Encoding="${encoding}" Endian="${little ? 'LittleEndian' : 'BigEndian'}">${metadata(meta)}<Data>${data}</Data></DataArray>`;
}
const gifti = (arrays, meta = {}, labels = table) => `<?xml version="1.0" encoding="UTF-8"?><GIFTI Version="1.0" NumberOfDataArrays="${arrays.length}">${metadata(meta)}${labels}${arrays.join('')}</GIFTI>`;

test('GIfTI parses explicit hemisphere, names, colors and distinct maps without guessing a template', async () => {
  const xml = gifti([array({ values: [7,8,0], meta: { Name: 'Map one' } }), array({ values: [8,7,7], meta: { Name: 'Map two' } })], { AnatomicalStructurePrimary: 'CortexLeft', SurfaceSpace: 'fs_LR32k' });
  const parsed = await parseSurfaceLabelFile(xml, { name: 'fixture.label.gii' });
  assert.equal(parsed.format, 'gifti-label'); assert.equal(parsed.maps.length, 2);
  assert.equal(parsed.metadata.SurfaceSpace, 'fs_LR32k');
  assert.deepEqual(parsed.maps[0].hemispheres.left, new Int32Array([7,8,0]));
  assert.deepEqual(parsed.maps[1].hemispheres.left, new Int32Array([8,7,7]));
  assert.equal(parsed.maps[0].labels.get(7).name, '区域 & A');
  assert.equal(parsed.maps[0].labels.get(7).color, '#ff8000');
  assert.equal(parsed.maps[0].labels.get(0).alpha, 0);
  assert.equal(parsed.maps[0].name, 'Map one');
  await assert.rejects(parseSurfaceLabelFile(xml, { hemisphere: 'right' }), /半球/);
});

test('GIfTI accepts Base64 with either byte order and both common compressed binary streams', async () => {
  for (const options of [
    { encoding: 'Base64Binary', little: true }, { encoding: 'Base64Binary', little: false },
    { encoding: 'GZipBase64Binary', compress: 'zlib' }, { encoding: 'GZipBase64Binary', compress: 'gzip' },
  ]) {
    const parsed = await parseSurfaceLabelFile(gifti([array({ values: [7,-3,8,0], ...options })]), { hemisphere: 'right' });
    assert.deepEqual(parsed.maps[0].hemispheres.right, new Int32Array([7,-3,8,0]));
  }
});

test('compressed surface arrays retain the same values when native DecompressionStream is unavailable', async () => {
  const previous = globalThis.DecompressionStream;
  globalThis.DecompressionStream = undefined;
  try {
    for (const compress of ['zlib','gzip']) {
      const parsed = await parseSurfaceLabelFile(gifti([array({values:[7,8,0],encoding:'GZipBase64Binary',compress})]));
      assert.deepEqual(parsed.maps[0].unassigned,new Int32Array([7,8,0]));
    }
  } finally { globalThis.DecompressionStream = previous; }
});

test('GIfTI keeps an unknown hemisphere unassigned and reads two-dimensional map storage orders', async () => {
  const unknown = await parseSurfaceLabelFile(gifti([array({ values: [7,0,8] })]), { name: 'lh_name_is_not_proof.label.gii' });
  assert.deepEqual(unknown.maps[0].hemispheres, {});
  assert.deepEqual(unknown.maps[0].unassigned, new Int32Array([7,0,8]));
  for (const [order, values] of [['RowMajorOrder', [7,8,7,0,8,8]], ['ColumnMajorOrder', [7,7,8,8,0,8]]]) {
    const parsed = await parseSurfaceLabelFile(gifti([array({ values, dimensions: [3,2], order })]), { hemisphere: 'left' });
    assert.deepEqual(parsed.maps[0].hemispheres.left, new Int32Array([7,7,8]));
    assert.deepEqual(parsed.maps[1].hemispheres.left, new Int32Array([8,0,8]));
  }
});

test('GIfTI rejects malformed dimensions, unsafe XML and noninteger labels', async () => {
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7,8], dimensions: [3] })])), /数量/);
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7,.5] })])), /标签值/);
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7,Infinity] })])), /数值/);
  await assert.rejects(parseSurfaceLabelFile('<!DOCTYPE GIFTI [<!ENTITY x SYSTEM="file:///private">]>' + gifti([array({ values: [7] })])), /DTD/);
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7] })]).replace('Key="8"', 'Key="7"')), /重复/);
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7] })]).replace('NumberOfDataArrays="1"', 'NumberOfDataArrays="2"')), /数组数量/);
  await assert.rejects(parseSurfaceLabelFile(gifti([array({ values: [7] })]).replace('Encoding="ASCII"', 'Encoding="ExternalFileBinary"')), /编码/);
  const inertDTD = gifti([array({ values: [7] })]).replace('<GIFTI', '<!DOCTYPE GIFTI SYSTEM "https://example.invalid/not-fetched.dtd"><GIFTI');
  assert.deepEqual((await parseSurfaceLabelFile(inertDTD)).maps[0].unassigned, new Int32Array([7]));
});

test('GIfTI surface geometry keeps vertex order, triangle indexing and declared coordinate metadata', async () => {
  const xml = gifti([
    array({ values: [0,1,0,0,0,1,0,0,0], dimensions: [3,3], order: 'ColumnMajorOrder', type: 'NIFTI_TYPE_FLOAT32', encoding: 'GZipBase64Binary', intent: 'NIFTI_INTENT_POINTSET', meta: { AnatomicalStructurePrimary: 'CortexRight', GeometricType: 'Anatomical' } }),
    array({ values: [0,1,2], dimensions: [1,3], intent: 'NIFTI_INTENT_TRIANGLE' }),
  ], { SurfaceSpace: 'native' }, '');
  const result = await parseGiftiSurface(xml);
  assert.deepEqual(result.positions, new Float32Array([0,0,0,1,0,0,0,1,0]));
  assert.deepEqual(result.indices, new Uint32Array([0,1,2]));
  assert.equal(result.hemisphere, 'right'); assert.equal(result.metadata.SurfaceSpace, 'native');
  await assert.rejects(parseGiftiSurface(xml.replace('<Data>0 1 2</Data>', '<Data>0 1 3</Data>')), /索引/);
});

function ciftiFixture({ labelAxis = 0, little = true, type = 8, models, rawValues, labelType = 'CIFTI_INDEX_TYPE_LABELS' } = {}) {
  models ||= '<BrainModel IndexOffset="0" IndexCount="3" ModelType="CIFTI_MODEL_TYPE_SURFACE" BrainStructure="CIFTI_STRUCTURE_CORTEX_LEFT" SurfaceNumberOfVertices="5"><VertexIndices>0 2 4</VertexIndices></BrainModel>'
    + '<BrainModel IndexOffset="3" IndexCount="2" ModelType="CIFTI_MODEL_TYPE_SURFACE" BrainStructure="CIFTI_STRUCTURE_CORTEX_RIGHT" SurfaceNumberOfVertices="4"><VertexIndices>1 3</VertexIndices></BrainModel>'
    + '<BrainModel IndexOffset="5" IndexCount="1" ModelType="CIFTI_MODEL_TYPE_VOXELS" BrainStructure="CIFTI_STRUCTURE_THALAMUS_LEFT"><VoxelIndicesIJK>2 3 4</VoxelIndicesIJK></BrainModel>';
  const namedMap = (name, ids) => `<NamedMap><MapName>${name}</MapName><LabelTable>${ids.map(id => `<Label Key="${id}" Red="1" Green="0" Blue="0" Alpha="1">Label ${id}</Label>`).join('')}</LabelTable></NamedMap>`;
  const volume='<Volume VolumeDimensions="10,10,10"><TransformationMatrixVoxelIndicesIJKtoXYZ MeterExponent="-3">1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1</TransformationMatrixVoxelIndicesIJKtoXYZ></Volume>';
  const xml = `<CIFTI Version="2.0"><Matrix>${metadata({ SurfaceSpace: 'fixture' })}<MatrixIndicesMap AppliesToMatrixDimension="${labelAxis}" IndicesMapToDataType="${labelType}">${namedMap('First', [0,11,20,21,99])}${namedMap('Second', [7,8,30,100])}</MatrixIndicesMap><MatrixIndicesMap AppliesToMatrixDimension="${1-labelAxis}" IndicesMapToDataType="CIFTI_INDEX_TYPE_BRAIN_MODELS">${models}${volume}</MatrixIndicesMap></Matrix></CIFTI>`;
  const xmlBytes = new TextEncoder().encode(xml), extensionLength = Math.ceil((xmlBytes.length + 8) / 16) * 16, offset = 544 + extensionLength;
  const values = rawValues || (labelAxis === 0 ? [0,7,11,7,11,8,20,30,21,30,99,100] : [0,11,11,20,21,99,7,7,8,30,30,100]);
  const bytes = new Uint8Array(offset + values.length * 4), view = new DataView(bytes.buffer);
  view.setInt32(0, 540, little); bytes.set([110,43,50,0,13,10,26,10],4);
  view.setInt16(12,type,little);view.setInt16(14,32,little);
  [6,1,1,1,1,...(labelAxis === 0 ? [2,6] : [6,2]),1].forEach((n,i) => view.setBigInt64(16+i*8,BigInt(n),little));
  view.setBigInt64(168,BigInt(offset),little); view.setFloat64(176,1,little);
  bytes[540]=1;view.setInt32(544,extensionLength,little);view.setInt32(548,32,little);bytes.set(xmlBytes,552);
  values.forEach((value,i) => type === 16 ? view.setFloat32(offset+i*4,value,little) : view.setInt32(offset+i*4,value,little));
  return bytes;
}

test('CIFTI restores sparse hemispheres via BrainModels, distinguishes omitted vertices from real source zero, and retains subcortical summary', async () => {
  for (const options of [{}, {labelAxis:1}, {little:false}, {type:16}]) {
    const parsed=await parseSurfaceLabelFile(ciftiFixture(options), {name:'fixture.dlabel.nii'});
    assert.equal(parsed.format,'cifti-label');assert.equal(parsed.maps.length,2);
    const first=parsed.maps[0],second=parsed.maps[1];
    assert.deepEqual(first.hemispheres.left,new Int32Array([0,0,11,0,11]));
    assert.deepEqual(first.vertexMasks.left,new Uint8Array([1,0,1,0,1]));
    assert.deepEqual(first.hemispheres.right,new Int32Array([0,20,0,21]));
    assert.deepEqual(first.vertexMasks.right,new Uint8Array([0,1,0,1]));
    assert.deepEqual(second.hemispheres.left,new Int32Array([7,0,7,0,8]));
    assert.equal(first.labels.get(0).name,'Label 0');assert.equal(second.labels.has(0),false);
    assert.equal(first.subcorticalCount,1);assert.equal(first.subcorticalLabelCounts.get(99),1);
    assert.equal(second.subcorticalLabelCounts.get(100),1);
    assert.match(parsed.warnings[0],/皮层下/);
  }
});

test('CIFTI validates axis types, vertex indices, ranges and file truncation', async () => {
  await assert.rejects(parseSurfaceLabelFile(ciftiFixture({labelType:'CIFTI_INDEX_TYPE_SCALARS'})), /不是密集标签/);
  const original = ciftiFixture();
  await assert.rejects(parseSurfaceLabelFile(original.subarray(0,original.length-1)), /截断/);
  const model = '<BrainModel IndexOffset="0" IndexCount="6" ModelType="CIFTI_MODEL_TYPE_SURFACE" BrainStructure="CIFTI_STRUCTURE_CORTEX_LEFT" SurfaceNumberOfVertices="5"><VertexIndices>0 1 2 3 4 5</VertexIndices></BrainModel>';
  await assert.rejects(parseSurfaceLabelFile(ciftiFixture({models:model})), /VertexIndices/);
  await assert.rejects(parseSurfaceLabelFile(ciftiFixture({models:model.replace('4 5','4 4')})), /重复/);
  await assert.rejects(parseSurfaceLabelFile(ciftiFixture({models:model.replace('IndexOffset="0"','IndexOffset="1"')})), /范围/);
  await assert.rejects(parseSurfaceLabelFile(ciftiFixture({type:16,rawValues:[0,.5,11,7,11,8,20,30,21,30,99,100]})), /标签值/);
});

test('whole-file gzip is accepted without treating a CIFTI label as a 3-D label volume', async () => {
  const parsed=await parseSurfaceLabelFile(gzipSync(ciftiFixture()),{name:'fixture.dlabel.nii.gz'});
  assert.equal(parsed.format,'cifti-label');assert.equal(parsed.maps[0].hemispheres.left.length,5);
  await assert.rejects(parseSurfaceLabelFile(new Uint8Array(544)),/NIfTI-2/);
});

test('real CBIG CIFTI and derived left/right GIfTI agree at every vertex and preserve the same source name table', async () => {
  const root=new URL('../public/surface/',import.meta.url);
  const cifti=await parseSurfaceLabelFile(await readFile(new URL('Schaefer100_fsLR32k.dlabel.nii',root)));
  const left=await parseSurfaceLabelFile(await readFile(new URL('Schaefer100_fsLR32k-left.label.gii',root)));
  const right=await parseSurfaceLabelFile(await readFile(new URL('Schaefer100_fsLR32k-right.label.gii',root)));
  assert.deepEqual(cifti.maps[0].hemispheres.left,left.maps[0].hemispheres.left);
  assert.deepEqual(cifti.maps[0].hemispheres.right,right.maps[0].hemispheres.right);
  assert.equal(cifti.maps[0].hemispheres.left.length,32492);
  assert.equal(cifti.maps[0].hemispheres.left.filter(id=>id!==0).length,29300);
  assert.equal(cifti.maps[0].hemispheres.right.filter(id=>id!==0).length,29309);
  assert.equal(cifti.maps[0].labels.size,101);
  for(const [id,label]of cifti.maps[0].labels){assert.equal(label.name,left.maps[0].labels.get(id).name);assert.equal(label.color,right.maps[0].labels.get(id).color);}
});

test('actual fs_LR and fsaverage5 GIfTI template geometry decode with their declared topology', async () => {
  const root=new URL('../public/surface/source-files/',import.meta.url);
  for(const [name,count]of [['fsaverage.L.midthickness_orig.32k_fs_LR.surf.gii',32492],['fsaverage5_pial_left.gii.gz',10242]]){
    const surface=await parseGiftiSurface(await readFile(new URL(name,root)),{name});
    assert.equal(surface.positions.length/3,count);
    assert.ok(surface.indices.length>count);
    assert.ok(surface.positions.every(Number.isFinite));
  }
});

test('native fsaverage5 GIfTI label files keep their hemisphere, sample counts and original names', async () => {
  const root=new URL('../public/surface/',import.meta.url);
  for(const [side,count]of [['left',9372],['right',9369]]){
    const parsed=await parseSurfaceLabelFile(await readFile(new URL(`Schaefer100_fsaverage5-${side}.label.gii`,root)));
    assert.equal(parsed.maps[0].hemispheres[side].length,10242);
    assert.equal(parsed.maps[0].hemispheres[side].filter(value=>value!==0).length,count);
    assert.equal(parsed.metadata.SurfaceSpace,'fsaverage5');
    assert.equal(parsed.maps[0].labels.size,101);
    assert.match(parsed.maps[0].labels.get(side==='left'?1:51).name,/7Networks/);
  }
});
