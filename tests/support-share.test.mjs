import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrV3M, QR_V3_SIZE } from '../src/qr-v3.js';
import {
  buildShareText,
  CANONICAL_GITHUB_URL,
  CANONICAL_SITE_URL,
  ZOTERO_PLUGIN_URLS,
} from '../src/support-share.js';
import { initVisitCounter } from '../src/visit-counter.js';

// Independent ISO/IEC 18004 V3-M verifier (BCH format check + GF(256) RS syndrome check + byte decode)
function decodeAndVerifyQrV3M(qr) {
  const { size, modules } = qr;
  assert.equal(size, 29);
  assert.equal(modules.length, 29 * 29);

  // 1. Check all 3 finder patterns (7x7) and dark module (21, 8)
  const checkFinder = (r0, c0) => {
    for (let dr = 0; dr < 7; dr += 1) {
      for (let dc = 0; dc < 7; dc += 1) {
        const expected = (dr === 0 || dr === 6 || dc === 0 || dc === 6
          || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)) ? 1 : 0;
        assert.equal(modules[(r0 + dr) * size + (c0 + dc)], expected);
      }
    }
  };
  checkFinder(0, 0);
  checkFinder(0, 22);
  checkFinder(22, 0);
  assert.equal(modules[21 * size + 8], 1, 'Fixed dark module (21,8) must be dark');

  // 2. Check alignment pattern centered at (22, 22)
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const expected = Math.max(Math.abs(dr), Math.abs(dc)) === 1 ? 0 : 1;
      assert.equal(modules[(22 + dr) * size + (22 + dc)], expected);
    }
  }

  // 3. Extract both 15-bit format info copies and verify exact equality + valid BCH(15,5)
  const readBits = coords => coords.reduce((acc, [r, c]) => (acc << 1) | modules[r * size + c], 0);
  const copy1Coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8],
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const copy2Coords = [
    [28, 8], [27, 8], [26, 8], [25, 8], [24, 8], [23, 8], [22, 8],
    [8, 21], [8, 22], [8, 23], [8, 24], [8, 25], [8, 26], [8, 27], [8, 28],
  ];
  const fmt1 = readBits(copy1Coords);
  const fmt2 = readBits(copy2Coords);
  assert.equal(fmt1, fmt2, 'Both format information copies must match');
  const unmaskedFmt = fmt1 ^ 0x5412;
  let bchRem = unmaskedFmt;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((bchRem >> bit) & 1) bchRem ^= 0x537 << (bit - 10);
  }
  assert.equal(bchRem, 0, 'Format info BCH(15,5) syndrome must be 0');
  const ecBits = (unmaskedFmt >> 13) & 0b11;
  const maskId = (unmaskedFmt >> 10) & 0b111;
  assert.equal(ecBits, 0b00, 'EC level must be M (00)');
  assert.equal(maskId, qr.mask);

  // 4. Mark function modules, unmask data/EC modules, extract 70 codewords
  const isFunc = new Uint8Array(size * size);
  const markRect = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r += 1) {
      for (let c = c0; c < c0 + w; c += 1) {
        if (r >= 0 && r < size && c >= 0 && c < size) isFunc[r * size + c] = 1;
      }
    }
  };
  markRect(0, 0, 9, 9);
  markRect(0, 21, 9, 8);
  markRect(21, 0, 8, 9);
  markRect(20, 20, 5, 5);
  for (let i = 0; i < size; i += 1) {
    isFunc[6 * size + i] = 1;
    isFunc[i * size + 6] = 1;
  }

  const maskHit = (r, c) => {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };

  const bits = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const offset of [0, 1]) {
        const c = col - offset;
        const idx = row * size + c;
        if (!isFunc[idx]) {
          bits.push(modules[idx] ^ (maskHit(row, c) ? 1 : 0));
        }
      }
    }
    upward = !upward;
  }
  assert.equal(bits.length, 567, 'Version 3 must yield exactly 567 data+EC+remainder bits');

  const codewords = new Uint8Array(70);
  for (let i = 0; i < 70; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | bits[i * 8 + b];
    codewords[i] = val;
  }

  // 5. Independent GF(256) Reed-Solomon syndrome verification at all 26 roots alpha^0..alpha^25
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x >= 256) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) exp[i] = exp[i - 255];
  const mul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);
  for (let rootIdx = 0; rootIdx < 26; rootIdx += 1) {
    const alpha = exp[rootIdx];
    let acc = 0;
    for (let i = 0; i < codewords.length; i += 1) {
      acc = mul(acc, alpha) ^ codewords[i];
    }
    assert.equal(acc, 0, `RS syndrome at alpha^${rootIdx} must equal 0`);
  }

  // 6. Decode Byte-mode payload
  const readStream = (start, len) => {
    let v = 0;
    for (let i = 0; i < len; i += 1) v = (v << 1) | bits[start + i];
    return v;
  };
  assert.equal(readStream(0, 4), 0b0100, 'Mode indicator must be Byte (0100)');
  const byteLen = readStream(4, 8);
  const decodedBytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    decodedBytes[i] = readStream(12 + i * 8, 8);
  }
  return new TextDecoder().decode(decodedBytes);
}

test('encodeQrV3M produces valid ISO/IEC 18004 V3-M QR codes with zero RS syndrome errors', () => {
  assert.equal(QR_V3_SIZE, 29);
  const mainQr = encodeQrV3M(CANONICAL_SITE_URL);
  assert.equal(decodeAndVerifyQrV3M(mainQr), CANONICAL_SITE_URL);

  const animalUrl = 'https://3d-brain.pages.dev/animal/';
  const animalQr = encodeQrV3M(animalUrl);
  assert.equal(decodeAndVerifyQrV3M(animalQr), animalUrl);
});

test('buildShareText includes official slogan, main site, Zotero store, and GitHub links in ZH & EN', () => {
  const zh = buildShareText('zh');
  assert.match(zh, /一个从脑图谱出发，带你认识大脑的工具/);
  assert.ok(zh.includes(CANONICAL_SITE_URL));
  assert.ok(zh.includes(ZOTERO_PLUGIN_URLS.zh));
  assert.ok(zh.includes(`GitHub：${CANONICAL_GITHUB_URL}`));
  assert.doesNotMatch(zh, /GitHub 开源|7–11|7-11/);

  const en = buildShareText('en');
  assert.match(en, /Starting from brain atlases/i);
  assert.ok(en.includes(CANONICAL_SITE_URL));
  assert.ok(en.includes(ZOTERO_PLUGIN_URLS.en));
  assert.ok(en.includes(`GitHub: ${CANONICAL_GITHUB_URL}`));
  assert.doesNotMatch(en, /7–11|7-11/);
});

test('initVisitCounter continues silent background POST even when bottom-left badge DOM is removed', async () => {
  let posted = 0;
  const store = new Map();
  const storage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
  const counter = initVisitCounter({
    document: { getElementById: () => null },
    window: { location: new URL('https://3d-brain.pages.dev/') },
    storage,
    localStorage: storage,
    now: () => new Date('2026-12-19T08:00:00Z'),
    fetchImpl: async () => {
      posted += 1;
      return { ok: true, json: async () => ({ ok: true, total: 900, today: 8 }) };
    },
  });
  await counter.ready;
  assert.equal(posted, 1);
  assert.deepEqual(counter.state, { total: 900, today: 8 });
});
