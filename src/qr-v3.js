/**
 * Minimal, dependency-free ISO/IEC 18004 QR Code encoder (Version 3-M, 29x29 modules).
 * Capacity: up to 42 UTF-8 bytes in Byte mode with 15% error-correction recovery (single RS block).
 */

const QR_VERSION = 3;
export const QR_V3_SIZE = 4 * QR_VERSION + 17; // 29
const DATA_CODEWORDS = 44;
const EC_CODEWORDS = 26;
const EC_LEVEL_M_BITS = 0b00;
const FORMAT_MASK = 0x5412;
const FORMAT_GENERATOR = 0x537;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if (value >= 256) value ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

const RS_GENERATOR_26 = buildRsGenerator(EC_CODEWORDS);

function computeEcCodewords(data) {
  const remainder = new Uint8Array(EC_CODEWORDS);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ remainder[0];
    for (let j = 0; j < EC_CODEWORDS - 1; j += 1) {
      remainder[j] = remainder[j + 1];
    }
    remainder[EC_CODEWORDS - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < EC_CODEWORDS; j += 1) {
        remainder[j] ^= gfMul(RS_GENERATOR_26[j + 1], factor);
      }
    }
  }
  return remainder;
}

function encodeBytePayload(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  if (bytes.length > DATA_CODEWORDS - 2) {
    throw new RangeError(`QR V3-M supports up to ${DATA_CODEWORDS - 2} bytes (got ${bytes.length}).`);
  }
  const bits = [];
  const pushBits = (val, width) => {
    for (let i = width - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };
  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(bytes.length, 8); // Character count (8 bits for V1..V9)
  for (const byte of bytes) {
    pushBits(byte, 8);
  }
  const capacityBits = DATA_CODEWORDS * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(DATA_CODEWORDS);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let b = 0; b < 8; b += 1) value = (value << 1) | bits[i + b];
    codewords[idx] = value;
    idx += 1;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < DATA_CODEWORDS) {
    codewords[idx] = padBytes[padIdx % 2];
    idx += 1;
    padIdx += 1;
  }
  return codewords;
}

function formatBitsForMask(maskId) {
  const data5 = (EC_LEVEL_M_BITS << 3) | (maskId & 0b111);
  let rem = data5 << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >> bit) & 1) {
      rem ^= FORMAT_GENERATOR << (bit - 10);
    }
  }
  return ((data5 << 10) | rem) ^ FORMAT_MASK;
}

function maskPredicate(maskId, row, col) {
  switch (maskId) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatBits(modules, size, format15) {
  const bitAt = idx => (format15 >> (14 - idx)) & 1;
  for (let i = 0; i < 6; i += 1) {
    const bit = bitAt(i);
    modules[8 * size + i] = bit;
    modules[(size - 1 - i) * size + 8] = bit;
  }
  modules[8 * size + 7] = bitAt(6);
  modules[(size - 7) * size + 8] = bitAt(6);

  modules[8 * size + 8] = bitAt(7);
  modules[8 * size + (size - 8)] = bitAt(7);

  modules[7 * size + 8] = bitAt(8);
  modules[8 * size + (size - 7)] = bitAt(8);

  for (let i = 9; i < 15; i += 1) {
    const bit = bitAt(i);
    modules[(14 - i) * size + 8] = bit;
    modules[8 * size + (size - 15 + i)] = bit;
  }
}

function scorePenalty(modules, size) {
  let penalty = 0;
  // Rule 1: runs of 5+ identical modules in rows and columns
  for (let r = 0; r < size; r += 1) {
    let rowRun = 1;
    let colRun = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r * size + c] === modules[r * size + c - 1]) rowRun += 1;
      else {
        if (rowRun >= 5) penalty += 3 + (rowRun - 5);
        rowRun = 1;
      }
      if (modules[c * size + r] === modules[(c - 1) * size + r]) colRun += 1;
      else {
        if (colRun >= 5) penalty += 3 + (colRun - 5);
        colRun = 1;
      }
    }
    if (rowRun >= 5) penalty += 3 + (rowRun - 5);
    if (colRun >= 5) penalty += 3 + (colRun - 5);
  }
  // Rule 2: 2x2 uniform blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c];
      if (v === modules[r * size + c + 1]
          && v === modules[(r + 1) * size + c]
          && v === modules[(r + 1) * size + c + 1]) {
        penalty += 3;
      }
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns with 4-module quiet side
  const patA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const patB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      let rowA = true;
      let rowB = true;
      let colA = true;
      let colB = true;
      for (let k = 0; k < 11; k += 1) {
        const rv = modules[r * size + c + k];
        const cv = modules[(c + k) * size + r];
        if (rv !== patA[k]) rowA = false;
        if (rv !== patB[k]) rowB = false;
        if (cv !== patA[k]) colA = false;
        if (cv !== patB[k]) colB = false;
      }
      if (rowA || rowB) penalty += 40;
      if (colA || colB) penalty += 40;
    }
  }
  // Rule 4: dark module balance around 50%
  let darkCount = 0;
  for (let i = 0; i < modules.length; i += 1) darkCount += modules[i];
  const pctDiff = Math.abs((darkCount * 100) / modules.length - 50);
  penalty += Math.floor(pctDiff / 5) * 10;
  return penalty;
}

export function encodeQrV3M(text) {
  const size = QR_V3_SIZE;
  const data = encodeBytePayload(text);
  const ec = computeEcCodewords(data);
  const codewords = new Uint8Array(DATA_CODEWORDS + EC_CODEWORDS);
  codewords.set(data, 0);
  codewords.set(ec, DATA_CODEWORDS);

  const base = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    const idx = r * size + c;
    base[idx] = dark ? 1 : 0;
    isFunc[idx] = 1;
  };

  // Three 7x7 finder patterns with 1-module white separators
  const placeFinder = (topRow, leftCol) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(topRow + dr, leftCol + dc, inOuter && (onRing || inCore));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Single 5x5 alignment pattern centered at (22, 22) for Version 3
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setFunc(22 + dr, 22 + dc, dist !== 1);
    }
  }

  // Timing patterns
  for (let i = 8; i <= size - 9; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Fixed dark module at (row = 4*version + 9, col = 8) = (21, 8)
  setFunc(21, 8, true);

  // Reserve format info cells (values filled per mask below)
  for (let i = 0; i < 9; i += 1) {
    if (!isFunc[8 * size + i]) setFunc(8, i, false);
    if (!isFunc[i * size + 8]) setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }

  // Build 567-bit stream (560 codeword bits + 7 zero remainder bits)
  const bitStream = new Uint8Array(codewords.length * 8 + 7);
  for (let i = 0; i < codewords.length; i += 1) {
    const byte = codewords[i];
    for (let b = 0; b < 8; b += 1) {
      bitStream[i * 8 + b] = (byte >> (7 - b)) & 1;
    }
  }

  // Zigzag placement across unreserved modules
  let bitPos = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const offset of [0, 1]) {
        const c = col - offset;
        const idx = row * size + c;
        if (!isFunc[idx]) {
          base[idx] = bitPos < bitStream.length ? bitStream[bitPos] : 0;
          bitPos += 1;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 ISO masks and pick the lowest penalty matrix
  let bestModules = null;
  let bestPenalty = Infinity;
  let bestMask = 0;
  for (let maskId = 0; maskId < 8; maskId += 1) {
    const candidate = base.slice();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c;
        if (!isFunc[idx] && maskPredicate(maskId, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    writeFormatBits(candidate, size, formatBitsForMask(maskId));
    const penalty = scorePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
      bestMask = maskId;
    }
  }

  return { size, mask: bestMask, modules: bestModules };
}
