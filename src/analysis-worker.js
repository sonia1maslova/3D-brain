import { gunzipSync } from 'fflate';
import { buildVersionedAssetUrl, fetchVerifiedAssetBytes } from './verified-fetch.js';
import {
  parseNeurostoreIndex,
  parseNeurostoreBib,
  parseYeoReferenceNifti,
  runBrowserAnalysis,
} from './browser-analysis-core.js';

let cachedBaseUrl = null;
let cachedManifest = null;
let cachedAssets = null;
let assetsPromise = null;
const cancelledJobs = new Set();

async function sha256Hex(bytes) {
  if (!self.crypto?.subtle) return null;
  const digest = await self.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fallback to fflate below
    }
  }
  return gunzipSync(bytes);
}

async function fetchVerifiedBytes(rawUrl, expectedSha256) {
  const versionedUrl = buildVersionedAssetUrl(rawUrl, undefined, expectedSha256);
  return fetchVerifiedAssetBytes({
    url: versionedUrl,
    expectedSha256,
    computeSha256: sha256Hex,
    fetchInit: { credentials: 'omit' },
    formatHttpError: status => `无法获取云端分析索引（HTTP ${status}）：${rawUrl}`,
    formatHashError: () => `云端分析索引校验失败：${rawUrl}`,
  });
}

async function loadManifest(baseUrl) {
  if (cachedManifest && cachedBaseUrl === baseUrl) return cachedManifest;
  const url = new URL('manifest.json', baseUrl).href;
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`无法读取云端分析清单（HTTP ${response.status}）。`);
  }
  const manifest = await response.json();
  if (manifest?.schema_version !== 1 || !manifest.profile?.signature || !manifest.files?.index) {
    throw new Error('云端分析清单格式无效。');
  }
  cachedBaseUrl = baseUrl;
  cachedManifest = manifest;
  return manifest;
}

async function ensureAssets(baseUrl, onProgress) {
  const manifest = await loadManifest(baseUrl);
  if (cachedAssets && cachedAssets.signature === manifest.profile.signature) {
    return { manifest, ...cachedAssets };
  }
  if (!assetsPromise) {
    assetsPromise = (async () => {
      const files = manifest.files;
      const entries = [
        ['index', files.index],
        ['bib', files.bib],
        ['yeo7', files.yeo7],
        ['yeo17', files.yeo17],
      ];
      let done = 0;
      onProgress({
        phase: 'download',
        completed: 0,
        total: entries.length,
        message: '正在按需下载云端 NeuroStore 文献索引与 Yeo 网络模板（约 2.8 MB）…',
      });

      const downloaded = {};
      await Promise.all(entries.map(async ([key, meta]) => {
        const bytes = await fetchVerifiedBytes(new URL(meta.file, baseUrl).href, meta.sha256);
        downloaded[key] = bytes;
        done += 1;
        onProgress({
          phase: 'download',
          completed: done,
          total: entries.length,
          message: `正在按需下载云端分析索引（${done}/${entries.length}）…`,
        });
      }));

      onProgress({
        phase: 'prepare',
        completed: 0,
        total: 4,
        message: '正在解压并载入 NeuroStore 文献索引与 Yeo 网络模板…',
      });

      const indexRaw = await gunzipBytes(downloaded.index);
      const index = parseNeurostoreIndex(indexRaw);
      onProgress({ phase: 'prepare', completed: 1, total: 4, message: '已载入 512,379 个文献峰值坐标…' });

      const bibRaw = await gunzipBytes(downloaded.bib);
      const bibPayload = JSON.parse(new TextDecoder().decode(bibRaw));
      const bib = parseNeurostoreBib(bibPayload, index.studyCount);
      onProgress({ phase: 'prepare', completed: 2, total: 4, message: '已载入支持文献元数据…' });

      const yeo7Raw = await gunzipBytes(downloaded.yeo7);
      const yeo7 = parseYeoReferenceNifti(yeo7Raw);
      onProgress({ phase: 'prepare', completed: 3, total: 4, message: '已载入 Yeo 7 网络参照模板…' });

      const yeo17Raw = await gunzipBytes(downloaded.yeo17);
      const yeo17 = parseYeoReferenceNifti(yeo17Raw);
      onProgress({ phase: 'prepare', completed: 4, total: 4, message: '云端索引就绪，开始本地计算…' });

      cachedAssets = { signature: manifest.profile.signature, index, bib, yeo7, yeo17 };
      return cachedAssets;
    })().finally(() => {
      assetsPromise = null;
    });
  }
  const assets = await assetsPromise;
  return { manifest, ...assets };
}

const yieldToMacrotask = () => new Promise(resolve => setTimeout(resolve, 0));

self.onmessage = async event => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'cancel') {
    cancelledJobs.add(msg.id);
    return;
  }

  if (msg.type === 'profile') {
    try {
      const manifest = await loadManifest(msg.baseUrl);
      self.postMessage({ type: 'profile', id: msg.id, profile: manifest.profile });
    } catch (error) {
      self.postMessage({ type: 'error', id: msg.id, message: error?.message || String(error) });
    }
    return;
  }

  if (msg.type === 'analyze') {
    const jobId = msg.id;
    const isCancelled = () => cancelledJobs.has(jobId);
    const emitProgress = progress => {
      if (!isCancelled()) self.postMessage({ type: 'progress', id: jobId, progress });
    };
    try {
      if (isCancelled()) throw new DOMException('分析已取消。', 'AbortError');
      const { manifest, index, bib, yeo7, yeo17 } = await ensureAssets(msg.baseUrl, emitProgress);
      if (isCancelled()) throw new DOMException('分析已取消。', 'AbortError');
      const result = await runBrowserAnalysis({
        volume: msg.volume,
        identity: msg.identity,
        manifest,
        index,
        bib,
        yeo7,
        yeo17,
        onProgress: emitProgress,
        isCancelled,
        yieldStep: yieldToMacrotask,
      });
      if (isCancelled()) throw new DOMException('分析已取消。', 'AbortError');
      self.postMessage({ type: 'result', id: jobId, result });
    } catch (error) {
      if (error?.name === 'AbortError' || isCancelled()) {
        self.postMessage({ type: 'cancelled', id: jobId });
      } else {
        self.postMessage({ type: 'error', id: jobId, message: error?.message || String(error) });
      }
    } finally {
      cancelledJobs.delete(jobId);
    }
  }
};
