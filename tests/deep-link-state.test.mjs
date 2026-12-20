import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIEW_STATE_VERSION,
  MAX_SHARED_STATE_POINTS,
  MAX_ENCODED_STATE_LENGTH,
  encodeViewState,
  decodeViewState,
  buildShareUrlWithMeta,
  buildShareUrl,
  parseDeepLink,
} from '../src/deep-link.js';

const state = {
  v: 1,
  position: [-120.4, 38, 114.9],
  target: [1, 2.5, 3],
  zoom: 1,
  background: '#041b30',
  shellStyle: 'xray',
  explode: 0.25,
  linkedTracts: true,
  networkId: 'DMN',
  functionId: 'memory',
  points: [
    { id: 'pt-1', label: '腹内侧前额叶 (vmPFC)', xyz: [-2, 48, -12], stat: 0, statType: 't' },
    { id: 'pt-2', label: '左海马', xyz: [-24, -18, -18], stat: -3.8, statType: 'z' },
    { id: 'pt-3', label: '', xyz: [1, 2, 3], stat: 1.23, statType: 'stat' },
    { id: 'pt-4', label: '', xyz: [4, 5, 6], stat: null, statType: null },
  ],
};

function wirePayload(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function readWire(encoded) {
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
}

function makePoints(count, label = '') {
  return Array.from({ length: count }, (_, index) => ({
    id: 'pt-' + (index + 1),
    xyz: [index, -52, -20],
    label,
    stat: -index + 0,
    statType: 't',
  }));
}

test('canonical state round-trips Chinese labels and signed statistics in compact tuples', () => {
  assert.equal(VIEW_STATE_VERSION, 1);
  const result = encodeViewState(state);
  assert.equal(result.truncatedPoints, 0);
  assert.equal(result.exceededLimit, false);
  assert.match(result.encoded, /^[a-zA-Z0-9_-]+$/);
  assert.deepEqual(decodeViewState(result.encoded), state);
  assert.deepEqual(readWire(result.encoded), {
    v: 1, p: state.position, t: state.target, bg: '#041b30', sh: 'xray',
    ex: 0.25, lt: 1, nw: 'DMN', fn: 'memory',
    pts: [
      [-2, 48, -12, '腹内侧前额叶 (vmPFC)', 0, 't'],
      [-24, -18, -18, '左海马', -3.8, 'z'],
      [1, 2, 3, '', 1.23, 's'],
      [4, 5, 6],
    ],
  });
  const link = parseDeepLink('?vstate=' + result.encoded);
  assert.equal(link.hasDeepLink, true);
  assert.deepEqual(link.state, state);
});

test('share URL wrappers round-trip state and leave legacy commas unescaped', () => {
  for (const selection of [
    { regionIds: [41, 42] },
    { coordinate: [-42, 18, 24] },
    { coordinate: [-42, 18, 24], coordParam: 'coord' },
  ]) {
    const options = { atlasId: 'aal3', ...selection, lens: 'probe', lang: 'en', state };
    const url = buildShareUrl(options);
    const expectedMeta = { url, truncatedPoints: 0, exceededLimit: false };
    assert.deepEqual(buildShareUrlWithMeta(options), expectedMeta);
    assert.match(url, /(?:region=41,42|(?:mni|coord)=-42,18,24)&lens=probe&lang=en&vstate=/);
    const parsed = parseDeepLink(new URL(url).search, { availableAtlasIds: ['aal3'] });
    assert.deepEqual(parsed.state, state);
    assert.equal(parsed.atlasId, 'aal3');
    assert.equal(parsed.lens, 'probe');
    const expectedSelection = selection.coordinate ?? selection.regionIds;
    assert.deepEqual(parsed.coordinate ?? parsed.regionIds, expectedSelection);
  }
});

test('legacy links including an invalid optional state retain their original selection', () => {
  for (const search of [
    '?atlas=aal', '?mni=-42,18,24', '?coord=1,2,3', '?region=41', '?q=海马',
    '?mode=surface', '?lens=network', '?lang=en', '?region=42&vstate=!!',
  ]) {
    assert.equal(parseDeepLink(search, { availableAtlasIds: ['aal3'] }).state, null);
  }
  assert.equal(parseDeepLink('?region=42&vstate=!!').regionId, 42);
  assert.equal(parseDeepLink('?vstate=!!').hasDeepLink, false);
  assert.equal(parseDeepLink(Symbol('invalid')).state, null);
  assert.equal(new URL(buildShareUrl({ lang: 'en' })).search, '?lang=en');
});

test('single region IDs survive normalization and explicit lenses coexist with selection', () => {
  for (const regionIds of [[41], [41, 41], new Set([41])]) {
    assert.equal(new URL(buildShareUrl({ regionIds, lens: 'region' })).search, '?region=41');
  }
  for (const lens of ['network', 'probe', 'function']) {
    const region = buildShareUrl({ regionId: 41, lens });
    const coordinate = buildShareUrl({ coordinate: [1, 2, 3], lens });
    assert.equal(new URL(region).search, '?region=41&lens=' + lens);
    assert.equal(new URL(coordinate).search, '?mni=1,2,3&lens=' + lens);
  }
});

test('defaults are omitted and camera precision, trims and clamping are stable', () => {
  for (const input of [
    null, {}, { v: 1, points: [] }, { zoom: 1.004, linkedTracts: false, explode: -1 },
    { zoom: null, shellStyle: 'opaque', position: [NaN, 1, 2], target: [0, 1] },
  ]) {
    assert.deepEqual(encodeViewState(input), {
      encoded: null, truncatedPoints: 0, exceededLimit: false,
    });
  }
  const { encoded } = encodeViewState({
    position: [-0.01, 2.67, -3.12], target: [2.01, 0, 1.33], zoom: 1.567,
    explode: 2, background: ' dark ', networkId: ' a ', functionId: ' b ', shellStyle: 'frosted',
  });
  assert.deepEqual(readWire(encoded), {
    v: 1, p: [0, 2.7, -3.1], t: [2, 0, 1.3], z: 1.57, ex: 1,
    bg: 'dark', nw: 'a', fn: 'b', sh: 'frosted',
  });
});

test('only valid coordinates count toward the cap and decoded IDs are contiguous', () => {
  assert.equal(MAX_SHARED_STATE_POINTS, 25);
  const points = makePoints(31);
  points.unshift(null, { xyz: [121, 0, 0] }, { xyz: [0, Infinity, 0] });
  const result = encodeViewState({ points });
  assert.equal(result.truncatedPoints, 6);
  assert.equal(result.exceededLimit, false);
  assert.deepEqual(decodeViewState(result.encoded).points, makePoints(25));
  const custom = encodeViewState({ points }, { maxPoints: 2 });
  assert.equal(custom.truncatedPoints, 29);
  assert.deepEqual(decodeViewState(custom.encoded).points, makePoints(2));
  const incoming = wirePayload({ v: 1, pts: makePoints(31).map(point => point.xyz) });
  assert.equal(decodeViewState(incoming).points.length, 25);
});

test('excess labels are shed before any coordinates, even for very large Unicode input', () => {
  assert.equal(MAX_ENCODED_STATE_LENGTH, 1600);
  const points = makePoints(25, '左海马'.repeat(2000));
  const result = encodeViewState({ points });
  assert.ok(result.encoded.length <= MAX_ENCODED_STATE_LENGTH);
  assert.equal(result.exceededLimit, true);
  assert.equal(result.truncatedPoints, 0);
  assert.deepEqual(decodeViewState(result.encoded).points, makePoints(25));
  assert.ok(points[0].label.length > 0);
});

test('tight budgets trim only the tail and report all lost points in URL metadata', () => {
  const points = makePoints(32, '脑区');
  const maxEncodedLength = encodeViewState({ points: makePoints(3) }).encoded.length;
  const result = buildShareUrlWithMeta({ regionId: 41, state: { points }, maxEncodedLength });
  const encoded = new URL(result.url).searchParams.get('vstate');
  assert.equal(result.exceededLimit, true);
  assert.equal(result.truncatedPoints, 29);
  assert.equal(encoded.length, maxEncodedLength);
  assert.deepEqual(decodeViewState(encoded).points, makePoints(3));
  assert.deepEqual(encodeViewState(state, { maxEncodedLength: 1 }), {
    encoded: null, exceededLimit: true, truncatedPoints: 4,
  });
  assert.equal(new URL(buildShareUrl({ state, maxEncodedLength: 1 })).search, '');
});

test('malformed, overlong, non-UTF-8, non-JSON and unsupported versions fail closed', () => {
  const invalid = [
    '', null, undefined, 15, Symbol('bad'), {}, [], '!!', 'abcd=', 'a', 'AA+/', 'not_json',
    Buffer.from('text').toString('base64url'),
    Buffer.concat([Buffer.from('{"v":1,"bg":"'), Buffer.from([255]), Buffer.from('"}')])
      .toString('base64url'),
    wirePayload({}), wirePayload(null), wirePayload([]), wirePayload({ v: 2 }),
    wirePayload({ v: '1' }), wirePayload({ v: 1, extra: 'x'.repeat(5000) }),
  ];
  for (const encoded of invalid) assert.equal(decodeViewState(encoded), null);
});

test('untrusted fields are validated independently and invalid MNI points do not shift IDs', () => {
  const encoded = wirePayload({
    v: 1, p: [1, 2, 100001], t: ['0', 1, 2], z: 'abc',
    bg: 'bad<color>', sh: 'bad', ex: 5, lt: 'true', nw: 'x'.repeat(65), fn: 'bad\nid',
    pts: [
      [121, 0, 0], [0, -141, 0], [0, 0, -121], [1, 2], null, ['1', 2, 3],
      [-120, 140, 120, ' 海马 ', 0, 's'],
    ],
  });
  assert.deepEqual(decodeViewState(encoded), {
    v: 1, position: null, target: null, zoom: 1, background: null, shellStyle: null,
    explode: 1, linkedTracts: false, networkId: null, functionId: null,
    points: [{ id: 'pt-1', xyz: [-120, 140, 120], label: '海马', stat: 0, statType: 'stat' }],
  });
  const decoded = decodeViewState(wirePayload({ v: 1, ex: -2, lt: true, z: -5, pts: [] }));
  assert.equal(decoded.explode, 0);
  assert.equal(decoded.linkedTracts, true);
  assert.equal(decoded.zoom, 1);
  assert.equal(decoded.points, null);
});
