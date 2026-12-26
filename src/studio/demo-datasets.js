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

// Bilateral Frontoparietal Control / Dorsal Attention / Salience hubs (positive pole)
const SIGNIFICANT_POS_RE = new RegExp(
  '(?:Cont_PFCl_|SalVentAttn_PFCl_|Cont_Par_|DorsAttn_Post_[456](?:$|_)|' +
  'DorsAttn_FEF_|SalVentAttn_FrOperIns_|SalVentAttn_Med_[12](?:$|_)|Cont_Cing_|Cont_PFCmp_)'
);

// Bilateral Default Mode Network hubs across LH & RH Schaefer-100 naming conventions (negative pole)
const SIGNIFICANT_NEG_RE = new RegExp(
  '(?:Default_PFC_|Default_PFCv_|Default_PFCdPFCm_|Default_pCunPCC_|Default_Par_)'
);

// Coherent subthreshold transition zones bridging association poles
const SUBTHRESHOLD_NEG_RE = /(?:Default_Temp_|Limbic_TempPole_|Limbic_OFC_)/;
const SUBTHRESHOLD_POS_RE = new RegExp(
  '(?:DorsAttn_PrCv_|DorsAttn_Post_[123](?:$|_)|Cont_pCun_|' +
  'SalVentAttn_Med_3(?:$|_)|SalVentAttn_ParOper_|SalVentAttn_TempOccPar_)'
);

// Primary sensory & motor cortex remain near zero for serene porcelain-ceramic breathing room
const CALM_NEUTRAL_RE = /(?:Vis_|SomMot_)/;

/**
 * Generate a bilateral, anatomically symmetric Schaefer-100 CSV table modeling a classic
 * Frontoparietal Control (+) vs. Default Mode (-) sensorimotor-association dissociation,
 * with coherent subthreshold transitions and calm primary sensory/motor cortex.
 */
export function buildSchaeferDemoCsv(regions, { includeAuditIssues = false } = {}) {
  const rand = mulberry32(20261212);
  const lines = ['region,cohen_d,p_fdr'];

  for (const region of regions) {
    const name = region.sourceName || region.name;
    let effect = (rand() - 0.5) * 0.10;
    let pVal = 0.62 + rand() * 0.30;

    if (SIGNIFICANT_POS_RE.test(name)) {
      const strength = rand();
      effect = 0.72 + strength * 0.22;
      pVal = 0.0002 + (1 - strength * 0.75 - rand() * 0.25) * 0.0078;
    } else if (SIGNIFICANT_NEG_RE.test(name)) {
      const strength = rand();
      effect = -(0.68 + strength * 0.24);
      pVal = 0.0003 + (1 - strength * 0.75 - rand() * 0.25) * 0.0097;
    } else if (SUBTHRESHOLD_NEG_RE.test(name)) {
      const strength = rand();
      effect = -(0.22 + strength * 0.14);
      pVal = 0.075 + (1 - strength * 0.65 - rand() * 0.35) * 0.115;
    } else if (SUBTHRESHOLD_POS_RE.test(name)) {
      const strength = rand();
      effect = 0.22 + strength * 0.14;
      pVal = 0.075 + (1 - strength * 0.65 - rand() * 0.35) * 0.115;
    } else if (CALM_NEUTRAL_RE.test(name)) {
      effect = (rand() - 0.5) * 0.10;
      pVal = 0.62 + rand() * 0.30;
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
    if (z < -55 || z > 76) continue;
    for (let j = 0; j < ny; j++) {
      const y = 2 * j - 126;
      if (y < -104 || y > 70) continue;
      for (let i = 0; i < nx; i++) {
        const x = -2 * i + 90;
        if (x < -68 || x > 68) continue;

        // Smooth brain-envelope taper keeps synthetic activations inside cortical bounds.
        const ex = x / 66;
        const ey = (y + 18) / 84;
        const ez = (z - 12) / 62;
        const envR2 = ex * ex + ey * ey + ez * ez;
        if (envR2 >= 1.0) continue;
        const envWeight = envR2 > 0.78 ? Math.max(0, (1.0 - envR2) / 0.22) : 1.0;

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
        val *= envWeight;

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
