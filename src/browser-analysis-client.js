/**
 * Browser-side custom MNI152 atlas analysis client.
 * Fetches compact cloud-hosted NeuroStore + Yeo reference assets lazily inside
 * a dedicated Web Worker and runs all decoding locally in the user's browser.
 */
export function createBrowserAnalysisClient({
  workerSource,
  baseUrl,
  location = globalThis.location,
  WorkerCtor = globalThis.Worker,
  URLApi = globalThis.URL,
  BlobCtor = globalThis.Blob,
} = {}) {
  // file:// single-file pages cannot fetch sibling assets over HTTP(S).
  const protocol = location?.protocol || '';
  if (!['http:', 'https:'].includes(protocol)) return null;
  if (typeof workerSource !== 'string' || !workerSource || typeof WorkerCtor !== 'function') return null;

  const resolvedBase = baseUrl || new URLApi('./analysis/decoder/', location.href).href;
  let worker = null;
  let workerUrl = null;
  let seq = 0;
  const pending = new Map();

  function ensureWorker() {
    if (worker) return worker;
    workerUrl = URLApi.createObjectURL(new BlobCtor([workerSource], { type: 'text/javascript' }));
    worker = new WorkerCtor(workerUrl);
    worker.onmessage = event => {
      const msg = event.data;
      const entry = pending.get(msg?.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg.progress);
        return;
      }
      pending.delete(msg.id);
      if (msg.type === 'profile') entry.resolve(msg.profile);
      else if (msg.type === 'result') entry.resolve(msg.result);
      else if (msg.type === 'cancelled') entry.reject(new DOMException('分析已取消。', 'AbortError'));
      else entry.reject(new Error(msg.message || '浏览器本地分析失败。'));
    };
    worker.onerror = event => {
      const err = new Error(event?.message || '浏览器分析线程发生异常。');
      for (const entry of pending.values()) entry.reject(err);
      pending.clear();
      destroyWorker();
    };
    return worker;
  }

  function destroyWorker() {
    if (worker) {
      try { worker.terminate(); } catch {}
      worker = null;
    }
    if (workerUrl) {
      try { URLApi.revokeObjectURL(workerUrl); } catch {}
      workerUrl = null;
    }
  }

  function send(payload, { signal, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('分析已取消。', 'AbortError'));
        return;
      }
      const id = ++seq;
      const w = ensureWorker();
      const onAbort = () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        try { w.postMessage({ type: 'cancel', id }); } catch {}
        reject(new DOMException('分析已取消。', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      pending.set(id, {
        onProgress,
        resolve: value => {
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        },
        reject: err => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
      w.postMessage({ ...payload, id, baseUrl: resolvedBase });
    });
  }

  return {
    mode: 'browser-worker',
    async profile(signal) {
      return send({ type: 'profile' }, { signal });
    },
    async analyze(record, { signal, onProgress } = {}) {
      const v = record.volume;
      if (v.hasSpatialTransform === false) {
        throw new Error('该图谱 NIfTI 文件头缺少 qform/sform 空间变换矩阵，无法映射到 MNI152 文献坐标。');
      }
      return send(
        {
          type: 'analyze',
          identity: record.identity,
          volume: {
            dims: [...v.dims],
            affine: [...v.affine],
            inverseAffine: [...v.inverseAffine],
            voxelVolume: v.voxelVolume,
            data: v.data, // structured-clone copy keeps main-thread volume intact
          },
        },
        { signal, onProgress }
      );
    },
    async cancel() {},
    dispose: destroyWorker,
  };
}
