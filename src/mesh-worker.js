import { extractRegionMesh, normalizeSmoothVox } from './geometry.js';
import { regionLabelData } from './volume.js';

self.onmessage = ({ data: message }) => {
  if (message.type !== 'build') return;
  try {
    const { volume } = message;
    const smoothVox = normalizeSmoothVox(message.smoothVox);
    let done = 0, totalTriangles = 0;
    const total = volume.regions.length;
    for (const region of volume.regions) {
      const mesh = extractRegionMesh({ ...volume, data: regionLabelData(volume, region.id) }, region, { smoothVox });
      totalTriangles += mesh.positions.length / 9;
      if (totalTriangles > 6_000_000) throw new Error('整个图谱的网格超过 600 万个三角形，请先降低图谱分辨率。');
      self.postMessage({ type: 'mesh', ...mesh }, [mesh.positions.buffer]);
      self.postMessage({ type: 'progress', done: ++done, total });
    }
    self.postMessage({ type: 'done' });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || String(error) });
  }
};
