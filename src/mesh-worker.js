import { extractRegionMesh, normalizeSmoothVox, weldPositions } from './geometry.js';
import { createSmoothingData, normalizeSmoothingLevel, smoothPositions } from './smoothing.js';
import { meshConcavity } from './mesh-concavity.js';
import { regionLabelData } from './volume.js';

self.onmessage = ({ data: message }) => {
  if (message.type !== 'build') return;
  try {
    const { volume } = message;
    const smoothVox = normalizeSmoothVox(message.smoothVox);
    const preSmooth = Boolean(message.preSmooth) && smoothVox > 0;
    const smoothingLevel = normalizeSmoothingLevel(message.smoothingLevel ?? 0);
    const spacing = Number.isFinite(message.spacing) && message.spacing > 0 ? message.spacing : 1;
    let done = 0;
    let totalTriangles = 0;
    const total = volume.regions.length;

    for (const region of volume.regions) {
      const raw = extractRegionMesh({ ...volume, data: regionLabelData(volume, region.id) }, region, { smoothVox });
      const welded = weldPositions(raw.positions, 0.0001);
      const triCount = welded.indices.length / 3;
      totalTriangles += triCount;
      if (totalTriangles > 6_000_000) {
        throw new Error('整个图谱的网格超过 600 万个三角形，请先降低图谱分辨率。');
      }

      if (preSmooth && welded.indices.length > 0) {
        const originalPositions = welded.positions;
        const originalIndices = welded.indices;
        const smoothData = createSmoothingData(originalPositions, originalIndices, spacing);
        const smoothedPositions = smoothPositions(smoothData, smoothingLevel);
        const concavity = meshConcavity(smoothedPositions, originalIndices);
        self.postMessage(
          {
            type: 'mesh',
            id: region.id,
            positions: smoothedPositions,
            originalPositions,
            indices: originalIndices,
            concavity,
            smoothVox,
            smoothingLevel,
            welded: true,
          },
          [smoothedPositions.buffer, originalPositions.buffer, originalIndices.buffer, concavity.buffer],
        );
      } else {
        self.postMessage(
          {
            type: 'mesh',
            id: region.id,
            positions: welded.positions,
            indices: welded.indices,
            smoothVox,
            smoothingLevel: 0,
            welded: true,
          },
          [welded.positions.buffer, welded.indices.buffer],
        );
      }
      self.postMessage({ type: 'progress', done: ++done, total });
    }
    self.postMessage({ type: 'done' });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || String(error) });
  }
};
