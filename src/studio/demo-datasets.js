/**
 * Realistic built-in sample neuroimaging datasets for instant zero-friction onboarding:
 * 1. Schaefer 100 Cognitive Control vs. Rest (effect size Cohen's d + p_FDR)
 * 2. Schaefer 100 Mismatch Audit Demo (shows unmatched & NaN warning handling)
 * 3. Synthetic MNI152 3D Statistical Volume (demonstrates cortical ribbon trilinear projection)
 */

// Seeded deterministic PRNG for reproducible demo statistics
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate a realistic Schaefer 100 CSV table where Control & Dorsal Attention show
 * strong positive effects, Default Mode shows negative deactivation, and SomMot/Vis
 * exhibit subtle subthreshold trends ideal for demonstrating Taylor (2023) dual-coding.
 */
export function buildSchaeferDemoCsv(regions, { includeAuditIssues = false } = {}) {
  const rand = mulberry32(20261212);
  const lines = ['region,cohen_d,p_fdr'];

  for (const region of regions) {
    const name = region.sourceName || region.name;
    let effect = (rand() - 0.5) * 0.36;
    let pVal = 0.14 + rand() * 0.72;

    if (/Cont_PFCl|Cont_Par|DorsAttn_FEF|DorsAttn_Post_4|DorsAttn_Post_5|SalVentAttn_FrOperIns/.test(name)) {
      effect = 0.62 + rand() * 0.36;
      pVal = 0.0004 + rand() * 0.018;
    } else if (/Default_PFC_[1-5]|Default_pCunPCC|Default_Par/.test(name)) {
      effect = -(0.58 + rand() * 0.38);
      pVal = 0.0006 + rand() * 0.022;
    } else if (/Cont_pCun|Cont_Cing|SalVentAttn_Med|DorsAttn_PrCv/.test(name)) {
      effect = 0.32 + rand() * 0.24;
      pVal = 0.042 + rand() * 0.11;
    } else if (/Default_Temp|Limbic_TempPole/.test(name)) {
      effect = -(0.28 + rand() * 0.22);
      pVal = 0.048 + rand() * 0.14;
    } else if (/SomMot_[1-4]/.test(name)) {
      effect = 0.16 + rand() * 0.18;
      pVal = 0.18 + rand() * 0.32;
    }

    if (includeAuditIssues && region.id === 14) {
      lines.push(`${name},NaN,0.4200`);
      continue;
    }
    if (includeAuditIssues && region.id === 63) {
      lines.push(`Typo_RH_UnknownRegion_99,${effect.toFixed(3)},${pVal.toFixed(4)}`);
      continue;
    }

    lines.push(`${name},${effect.toFixed(3)},${pVal.toFixed(4)}`);
  }

  if (includeAuditIssues) {
    lines.push('Extra_Subcortex_Hippocampus_L,0.512,0.0120');
  }
  return lines.join('\n');
}

/**
 * Build an authentic in-memory MNI152 2mm continuous statistical volume (no disk fetch needed)
 * with bilateral frontoparietal positive clusters and DMN mPFC/PCC negative clusters.
 * Used to demonstrate MNI152 -> fsLR32k cortical ribbon trilinear projection in 1 click.
 */
export function buildSyntheticMniStatVolume() {
  const dims = [91, 109, 91];
  const [nx, ny, nz] = dims;
  const data = new Float32Array(nx * ny * nz);
  // Standard FSL 2mm MNI152 affine (world mm = affine * ijk)
  const affine = [
    -2, 0, 0, 90,
    0, 2, 0, -126,
    0, 0, 2, -72,
    0, 0, 0, 1,
  ];
  const inverseAffine = [
    -0.5, 0, 0, 45,
    0, 0.5, 0, 63,
    0, 0, 0.5, 36,
    0, 0, 0, 1,
  ];

  // Realistic Gaussian activation foci in MNI152 mm space: [x, y, z, amplitude, sigmaMm]
  const foci = [
    // Bilateral dlPFC (+)
    [-44, 24, 30, 5.4, 15],
    [46, 26, 28, 5.1, 15],
    // Bilateral IPS / SPL (+)
    [-36, -54, 46, 4.8, 16],
    [38, -52, 48, 4.5, 16],
    // Anterior insula (+)
    [-36, 18, 2, 3.6, 11],
    [38, 20, 0, 3.4, 11],
    // mPFC (-)
    [-6, 54, 14, -5.2, 16],
    [8, 52, 12, -4.9, 16],
    // PCC / Precuneus (-)
    [-6, -54, 28, -5.0, 15],
    [8, -52, 26, -4.7, 15],
    // Bilateral Angular Gyrus (-)
    [-48, -64, 30, -3.9, 14],
    [50, -62, 28, -3.6, 14],
    // Subthreshold visual / temporal trends
    [-22, -88, 6, 1.9, 18],
    [24, -86, 8, 1.7, 18],
  ];

  let minVal = Infinity;
  let maxVal = -Infinity;
  let nonZeroCount = 0;

  for (let k = 0; k < nz; k++) {
    const z = 2 * k - 72;
    if (z < -55 || z > 82) continue;
    for (let j = 0; j < ny; j++) {
      const y = 2 * j - 126;
      if (y < -108 || y > 74) continue;
      for (let i = 0; i < nx; i++) {
        const x = -2 * i + 90;
        if (x < -74 || x > 74) continue;

        let val = 0;
        for (let f = 0; f < foci.length; f++) {
          const [fx, fy, fz, amp, sigma] = foci[f];
          const dx = x - fx;
          const dy = y - fy;
          const dz = z - fz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > sigma * sigma * 9) continue;
          val += amp * Math.exp(-d2 / (2 * sigma * sigma));
        }

        if (Math.abs(val) >= 0.08) {
          data[i + j * nx + k * nx * ny] = val;
          nonZeroCount++;
          if (val < minVal) minVal = val;
          if (val > maxVal) maxVal = val;
        }
      }
    }
  }

  return {
    name: 'Demo_WorkingMemory_MNI152_tmap.nii.gz',
    dims,
    data,
    affine,
    inverseAffine,
    minVal,
    maxVal,
    nonZeroCount,
    isLikelyDiscrete: false,
  };
}
