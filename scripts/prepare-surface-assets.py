"""Fetch pinned public surface templates and build small offline assets.

No global packages are installed. Requires Python 3.9+ and numpy.
"""
from pathlib import Path
import base64
import concurrent.futures
import gzip
import hashlib
import io
import json
import struct
import urllib.request
import xml.etree.ElementTree as ET
import zlib
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'surface'
RAW = OUT / 'source-files'
CBIG = '634f676630929a71297852d01dd92a287103e861'
NILEARN = 'cccc7ab5b157fcd2e747323ace72599a3a04fb98'
FS_LICENSE_COMMIT = '4d62e6707105e4292196724dc12fdd846efaab69'
FSLR32_COMMIT = '8ad85c20b95dcab5c8935a85eeb634b35db833ae'
HCP_TPL_COMMIT = 'eba8b60c2b4f3b3a0ed12b32f7b28e1e5ba89753'

def digest(data):
    return hashlib.sha256(data).hexdigest()

def fetch(task):
    relative, url = task
    path = OUT / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        request = urllib.request.Request(url, headers={'User-Agent': '3D_brain asset provenance'})
        with urllib.request.urlopen(request, timeout=60) as response:
            data = response.read()
        path.write_bytes(data)
    data = path.read_bytes()
    return {'file': relative, 'url': url, 'bytes': len(data), 'sha256': digest(data)}

def parse_gifti(path):
    raw = path.read_bytes()
    if raw[:2] == b'\x1f\x8b':
        raw = gzip.decompress(raw)
    xml = ET.fromstring(raw)
    arrays = {}
    for item in xml.findall('.//DataArray'):
        dtype = {'NIFTI_TYPE_FLOAT32': 'f4', '16': 'f4', 'NIFTI_TYPE_INT32': 'i4', '8': 'i4'}[item.attrib['DataType']]
        dtype = np.dtype(('<' if item.attrib.get('Endian', 'LittleEndian') == 'LittleEndian' else '>') + dtype)
        data = item.findtext('Data') or ''
        encoding = item.attrib['Encoding']
        if encoding == 'ASCII':
            values = np.fromstring(data, sep=' ', dtype=dtype)
        else:
            packed = base64.b64decode(data)
            if encoding == 'GZipBase64Binary':
                try:
                    packed = zlib.decompress(packed)
                except zlib.error:
                    packed = gzip.decompress(packed)
            elif encoding != 'Base64Binary':
                raise ValueError('Unsupported GIfTI encoding: ' + encoding)
            values = np.frombuffer(packed, dtype=dtype)
        shape = tuple(int(item.attrib['Dim' + str(i)]) for i in range(int(item.attrib['Dimensionality'])))
        assert values.size == np.prod(shape)
        order = 'F' if item.attrib.get('ArrayIndexingOrder') == 'ColumnMajorOrder' else 'C'
        arrays[item.attrib['Intent']] = values.reshape(shape, order=order)
    return arrays

def geometry(path):
    arrays = parse_gifti(path)
    positions = arrays.get('NIFTI_INTENT_POINTSET', arrays.get('1008'))
    indices = arrays.get('NIFTI_INTENT_TRIANGLE', arrays.get('1009'))
    assert positions is not None and indices is not None
    positions = np.asarray(positions, dtype='<f4')
    indices = np.asarray(indices, dtype='<u4')
    assert positions.ndim == 2 and positions.shape[1] == 3 and np.isfinite(positions).all()
    assert indices.ndim == 2 and indices.shape[1] == 3 and indices.max() < len(positions)
    return positions, indices

def fs_geometry(path):
    stream = io.BytesIO(path.read_bytes())
    assert int.from_bytes(stream.read(3), 'big') == 16777214
    stream.readline(); stream.readline()
    vertices, triangles = struct.unpack('>ii', stream.read(8))
    positions = np.frombuffer(stream.read(vertices * 12), dtype='>f4').reshape(-1, 3).astype('<f4')
    indices = np.frombuffer(stream.read(triangles * 12), dtype='>i4').reshape(-1, 3).astype('<u4')
    assert np.isfinite(positions).all() and indices.max() < vertices
    return positions, indices

def annot_labels(path, canonical_table):
    stream = io.BytesIO(path.read_bytes())
    read_int = lambda: struct.unpack('>i', stream.read(4))[0]
    read_string = lambda: stream.read(read_int()).rstrip(b'\x00').decode('utf-8')
    count = read_int()
    vertices = np.frombuffer(stream.read(count * 8), dtype='>i4').reshape(-1, 2)
    assert read_int() != 0
    entries = read_int()
    colors = {}
    if entries > 0:
        read_string()
        for index in range(entries):
            name = read_string()
            rgba = [read_int() for _ in range(4)]
            colors[rgba[0] + rgba[1] * 256 + rgba[2] * 65536] = name
    else:
        assert entries == -2
        read_int(); read_string()
        for _ in range(read_int()):
            read_int()
            name = read_string()
            rgba = [read_int() for _ in range(4)]
            colors[rgba[0] + rgba[1] * 256 + rgba[2] * 65536] = name
    by_name = {entry.text: int(entry.attrib['Key']) for entry in canonical_table}
    labels = np.zeros(count, dtype='<i4')
    for vertex, packed in vertices:
        if packed == 0:
            continue
        name = colors[int(packed)]
        if name == 'Background+FreeSurfer_Defined_Medial_Wall':
            continue
        assert name in by_name, (path.name, name)
        labels[int(vertex)] = by_name[name]
    return labels

def topology(positions, indices):
    edges = np.sort(np.concatenate([indices[:, [0,1]], indices[:, [1,2]], indices[:, [2,0]]]), axis=1)
    unique, counts = np.unique(edges, axis=0, return_counts=True)
    assert np.all(counts == 2), 'reference surface has open/non-manifold edges'
    p = positions.astype(np.float64) - positions.mean(axis=0)
    signed = np.einsum('ij,ij->i', p[indices[:,0]], np.cross(p[indices[:,1]], p[indices[:,2]])).sum() / 6
    return {'vertices': len(positions), 'triangles': len(indices), 'edges': len(unique),
            'eulerCharacteristic': int(len(positions) - len(unique) + len(indices)),
            'boundaryEdges': int(np.count_nonzero(counts == 1)), 'nonManifoldEdges': int(np.count_nonzero(counts > 2)),
            'signedVolumeMM3': float(signed), 'bounds': [positions.min(axis=0).tolist(), positions.max(axis=0).tolist()]}

def binary_template(path, positions, indices):
    raw = b'BRAINSM1' + struct.pack('<II', len(positions), len(indices)) + positions.tobytes() + indices.tobytes()
    data = gzip.compress(raw, compresslevel=9, mtime=0)
    path.write_bytes(data)
    return {'file': path.name, 'vertexCount': len(positions), 'triangleCount': len(indices),
            'bytes': len(data), 'sha256': digest(data), 'uncompressedSha256': digest(raw)}

def read_cifti(path):
    raw = path.read_bytes()
    assert struct.unpack_from('<i', raw)[0] == 540
    datatype = struct.unpack_from('<h', raw, 12)[0]
    dtype = {16: '<f4', 8: '<i4'}[datatype]
    dims = struct.unpack_from('<8q', raw, 16)
    offset = struct.unpack_from('<q', raw, 168)[0]
    size, code = struct.unpack_from('<ii', raw, 544)
    assert code == 32
    xml = ET.fromstring(raw[552:544+size].rstrip(b'\x00'))
    label_axis = next(item for item in xml.findall('.//MatrixIndicesMap') if item.attrib['IndicesMapToDataType'] == 'CIFTI_INDEX_TYPE_LABELS')
    brain_axis = next(item for item in xml.findall('.//MatrixIndicesMap') if item.attrib['IndicesMapToDataType'] == 'CIFTI_INDEX_TYPE_BRAIN_MODELS')
    label_dim = int(label_axis.attrib['AppliesToMatrixDimension'])
    brain_dim = int(brain_axis.attrib['AppliesToMatrixDimension'])
    shape = tuple(int(x) for x in dims[5:5+max(label_dim, brain_dim)+1])
    values = np.frombuffer(raw, dtype=dtype, offset=offset, count=int(np.prod(shape))).reshape(shape, order='F')
    values = np.moveaxis(values, [label_dim, brain_dim], [0, 1])
    assert values.shape[0] == 1
    assert np.isfinite(values).all() and np.equal(values, np.round(values)).all()
    values = values.astype('<i4')
    hemispheres = {}
    for brain in brain_axis.findall('BrainModel'):
        assert brain.attrib['ModelType'] == 'CIFTI_MODEL_TYPE_SURFACE'
        structure = brain.attrib['BrainStructure']
        hemi = {'CIFTI_STRUCTURE_CORTEX_LEFT': 'left', 'CIFTI_STRUCTURE_CORTEX_RIGHT': 'right'}[structure]
        vertices = np.fromstring(brain.findtext('VertexIndices'), sep=' ', dtype=np.int64)
        start, count = int(brain.attrib['IndexOffset']), int(brain.attrib['IndexCount'])
        assert len(vertices) == count
        labels = np.zeros(int(brain.attrib['SurfaceNumberOfVertices']), dtype='<i4')
        labels[vertices] = values[0, start:start+count]
        hemispheres[hemi] = labels
    named = label_axis.find('NamedMap')
    return hemispheres, named.find('LabelTable'), named.findtext('MapName')

def write_label_gifti(path, labels, table, hemi, template, source=None):
    root = ET.Element('GIFTI', Version='1.0', NumberOfDataArrays='1')
    meta = ET.SubElement(root, 'MetaData')
    for name, value in [('AnatomicalStructurePrimary', 'CortexLeft' if hemi == 'left' else 'CortexRight'),
                        ('SurfaceSpace', template), ('GeometricType', 'Anatomical'),
                        ('Source', source or ('Schaefer2018_100Parcels_7Networks_order.dlabel.nii; ' + CBIG))]:
        md = ET.SubElement(meta, 'MD')
        ET.SubElement(md, 'Name').text = name
        ET.SubElement(md, 'Value').text = value
    table_node = ET.SubElement(root, 'LabelTable')
    for label in table:
        node = ET.SubElement(table_node, 'Label', dict(label.attrib))
        node.text = label.text
    array = ET.SubElement(root, 'DataArray', Intent='NIFTI_INTENT_LABEL', DataType='NIFTI_TYPE_INT32',
                          ArrayIndexingOrder='RowMajorOrder', Dimensionality='1', Dim0=str(len(labels)),
                          Encoding='GZipBase64Binary', Endian='LittleEndian', ExternalFileName='', ExternalFileOffset='0')
    ET.SubElement(array, 'MetaData')
    ET.SubElement(array, 'Data').text = base64.b64encode(zlib.compress(labels.astype('<i4').tobytes(), level=9)).decode('ascii')
    ET.indent(root, space='  ')
    path.write_bytes(ET.tostring(root, encoding='utf-8', xml_declaration=True))

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    tasks = []
    for hemi, side in [('left', 'L'), ('right', 'R')]:
        for shape in ['midthickness_orig', 'inflated']:
            name = 'fsaverage.' + side + '.' + shape + '.32k_fs_LR.surf.gii'
            tasks.append(('source-files/' + name, 'https://raw.githubusercontent.com/ThomasYeoLab/CBIG/' + CBIG + '/data/templates/surface/fs_LR_32k/' + name))
        for shape in ['very_inflated', 'flat']:
            name = 'fs_LR.32k.' + side + '.' + shape + '.surf.gii'
            tasks.append(('source-files/' + name, 'https://raw.githubusercontent.com/DiedrichsenLab/fs_LR_32/' + FSLR32_COMMIT + '/' + name))
        fs_side = 'lh' if hemi == 'left' else 'rh'
        fs_base = 'https://raw.githubusercontent.com/ThomasYeoLab/CBIG/' + CBIG + '/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/FreeSurfer5.3/fsaverage5/'
        for shape in ['pial', 'inflated']:
            tasks.append(('source-files/fsaverage5_' + fs_side + '.' + shape, fs_base + 'surf/' + fs_side + '.' + shape))
        tasks.append(('source-files/' + fs_side + '.Schaefer2018_100Parcels_7Networks_order.annot', fs_base + 'label/' + fs_side + '.Schaefer2018_100Parcels_7Networks_order.annot'))
    demo_name = 'Schaefer2018_100Parcels_7Networks_order.dlabel.nii'
    demo_file = 'Schaefer100_fsLR32k.dlabel.nii'
    tasks += [(demo_file, 'https://raw.githubusercontent.com/ThomasYeoLab/CBIG/' + CBIG + '/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations/HCP/fslr32k/cifti/' + demo_name),
              ('licenses/CBIG-LICENSE.txt', 'https://raw.githubusercontent.com/ThomasYeoLab/CBIG/' + CBIG + '/LICENSE.md'),
              ('licenses/NILEARN-LICENSE.txt', 'https://raw.githubusercontent.com/nilearn/nilearn/' + NILEARN + '/LICENSE'),
              ('licenses/FREESURFER-LICENSE.txt', 'https://raw.githubusercontent.com/freesurfer/freesurfer/' + FS_LICENSE_COMMIT + '/LICENSE.txt'),
              ('licenses/HCP-PIPELINES-LICENSE.txt', 'https://raw.githubusercontent.com/templateflow/tpl-fsLR/' + HCP_TPL_COMMIT + '/LICENSE')]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        records = list(pool.map(fetch, tasks))
    templates = []
    configs = [('fsLR32k', 'fs_LR · 32k', 'fs_LR', '32k', 'midthickness', CBIG),
               ('fsaverage5', 'fsaverage5 · 10k', 'fsaverage', '10k', 'pial', CBIG)]
    checks = {}
    for identifier, name, family, density, shape, commit in configs:
        template = {'id': identifier, 'name': name, 'family': family, 'density': density, 'shape': shape,
                    'sourceCommit': commit, 'coordinateSpace': 'surface RAS; display geometry, not a declared MNI152 transform',
                    'hemispheres': {}, 'optionalShapes': {'inflated': {}}}
        for hemi, side in [('left', 'L'), ('right', 'R')]:
            if identifier == 'fsLR32k':
                original = RAW / ('fsaverage.' + side + '.midthickness_orig.32k_fs_LR.surf.gii')
                inflated = RAW / ('fsaverage.' + side + '.inflated.32k_fs_LR.surf.gii')
            else:
                fs_side = 'lh' if hemi == 'left' else 'rh'
                original = RAW / ('fsaverage5_' + fs_side + '.pial')
                inflated = RAW / ('fsaverage5_' + fs_side + '.inflated')
            reader = geometry if identifier == 'fsLR32k' else fs_geometry
            points, faces = reader(original)
            inflated_points, inflated_faces = reader(inflated)
            assert np.array_equal(faces, inflated_faces), (identifier, hemi, 'different topology')
            assert points.shape == inflated_points.shape
            expected = 32492 if identifier == 'fsLR32k' else 10242
            assert len(points) == expected
            checks[identifier + '-' + hemi] = topology(points, faces)
            template['hemispheres'][hemi] = binary_template(OUT / (identifier + '-' + hemi + '.bin.gz'), points, faces)
            template['optionalShapes']['inflated'][hemi] = binary_template(OUT / (identifier + '-' + hemi + '-inflated.bin.gz'), inflated_points, faces)
            if identifier == 'fsLR32k':
                very_infl_pts, very_infl_faces = geometry(RAW / ('fs_LR.32k.' + side + '.very_inflated.surf.gii'))
                assert np.array_equal(faces, very_infl_faces), (identifier, hemi, 'very_inflated topology mismatch')
                assert very_infl_pts.shape == points.shape
                template['optionalShapes'].setdefault('very_inflated', {})[hemi] = binary_template(
                    OUT / (identifier + '-' + hemi + '-very-inflated.bin.gz'), very_infl_pts, very_infl_faces
                )
                flat_pts, flat_faces = geometry(RAW / ('fs_LR.32k.' + side + '.flat.surf.gii'))
                assert flat_pts.shape == points.shape
                assert len(flat_faces) > 50000 and flat_faces.max() < expected
                template['optionalShapes'].setdefault('flat', {})[hemi] = binary_template(
                    OUT / (identifier + '-' + hemi + '-flat.bin.gz'), flat_pts, flat_faces
                )
        templates.append(template)
    hemispheres, table, map_name = read_cifti(OUT / demo_file)
    labels_files = {}
    for hemi, labels in hemispheres.items():
        assert len(labels) == 32492
        path = OUT / ('Schaefer100_fsLR32k-' + hemi + '.label.gii')
        write_label_gifti(path, labels, table, hemi, 'fs_LR32k')
        actual = parse_gifti(path)['NIFTI_INTENT_LABEL']
        assert np.array_equal(actual, labels)
        labels_files[hemi] = {'file': path.name, 'sha256': digest(path.read_bytes()), 'nonzeroVertices': int(np.count_nonzero(labels)),
                              'nonzeroLabels': sorted(int(x) for x in np.unique(labels) if x != 0)}
    templates[0]['demoLabels'] = labels_files
    fsaverage_labels = {}
    for hemi, fs_side in [('left', 'lh'), ('right', 'rh')]:
        labels = annot_labels(RAW / (fs_side + '.Schaefer2018_100Parcels_7Networks_order.annot'), table)
        assert len(labels) == 10242
        path = OUT / ('Schaefer100_fsaverage5-' + hemi + '.label.gii')
        write_label_gifti(path, labels, table, hemi, 'fsaverage5',
                          fs_side + '.Schaefer2018_100Parcels_7Networks_order.annot; exact structure-name mapping to CIFTI LabelTable; ' + CBIG)
        assert np.array_equal(parse_gifti(path)['NIFTI_INTENT_LABEL'], labels)
        fsaverage_labels[hemi] = {'file': path.name, 'sha256': digest(path.read_bytes()),
                                 'nonzeroVertices': int(np.count_nonzero(labels)),
                                 'nonzeroLabels': sorted(int(x) for x in np.unique(labels) if x != 0)}
    templates[1]['demoLabels'] = fsaverage_labels
    license_parts = ['3D_brain reference surface assets. Geometry has been re-encoded, not registered or remeshed.\n',
                     'CBIG sources and Schaefer labels: ' + CBIG + '\n',
                     (OUT / 'licenses/CBIG-LICENSE.txt').read_text(encoding='utf-8'),
                     'All or portions of this licensed product (such portions are the "Software") have been obtained under license from The General Hospital Corporation "MGH" and are subject to the following terms and conditions:\n',
                     (OUT / 'licenses/FREESURFER-LICENSE.txt').read_text(encoding='utf-8'),
                     'Nilearn files retained for source comparison only (not the runtime template source):\n',
                     (OUT / 'licenses/NILEARN-LICENSE.txt').read_text(encoding='utf-8'),
                     'HCP fs_LR 32k very_inflated & flat surfaces (DiedrichsenLab/fs_LR_32 @ ' + FSLR32_COMMIT + '; WU-Minn HCP Pipelines):\n',
                     (OUT / 'licenses/HCP-PIPELINES-LICENSE.txt').read_text(encoding='utf-8')]
    (OUT / 'SURFACE-LICENSES.txt').write_text('\n\n'.join(license_parts), encoding='utf-8')
    comparisons = []
    for hemi in ['left', 'right']:
        for shape in ['pial', 'infl']:
            filename = shape + '_' + hemi + '.gii.gz'
            path = RAW / ('fsaverage5_' + filename)
            if path.exists():
                comparisons.append({'file': path.relative_to(OUT).as_posix(),
                                    'url': 'https://raw.githubusercontent.com/nilearn/nilearn/' + NILEARN + '/nilearn/datasets/data/fsaverage5/' + filename,
                                    'sha256': digest(path.read_bytes()), 'runtime': False})
    manifest = {'schema': '3d-brain-standard-surface-assets-v1', 'binaryFormat': 'BRAINSM1+u32LE(V,F)+float32LE(3V)+uint32LE(3F), gzip',
                'templates': templates,
                'demo': {'file': demo_file, 'format': 'cifti-label', 'templateId': 'fsLR32k', 'name': 'Schaefer 2018 · 100分区 · fs_LR32k',
                         'mapName': map_name, 'sha256': digest((OUT / demo_file).read_bytes()), 'giftiLabels': labels_files},
                'sources': records, 'comparisonSources': comparisons, 'geometryChecks': checks,
                'licenses': ['licenses/CBIG-LICENSE.txt', 'licenses/NILEARN-LICENSE.txt', 'licenses/FREESURFER-LICENSE.txt', 'licenses/HCP-PIPELINES-LICENSE.txt'],
                'combinedLicense': 'SURFACE-LICENSES.txt'}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    summary = {'templates': [{'id': x['id'], 'vertices': sum(y['vertexCount'] for y in x['hemispheres'].values()),
                                  'triangles': sum(y['triangleCount'] for y in x['hemispheres'].values())} for x in templates],
                      'demo': labels_files}
    (OUT / 'preparation-summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
