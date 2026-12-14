// Keep validation shared with the browser. The build tree-shakes the storage adapters.
const localPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/i;
const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const encoder = new TextEncoder();

export function normalizeEmail(raw) {
  if (typeof raw !== 'string' || raw.length > 120 || /[^\x20-\x7e]/.test(raw)) return null;
  const email = raw.trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (!localPattern.test(local) || local.startsWith('.') || local.endsWith('.')) return null;
  const labels = domain.split('.');
  if (local.includes('..') || labels.length < 2) return null;
  if (!labels.every(label => labelPattern.test(label))) return null;
  return email;
}

function toHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

export async function hashEmail(email) {
  return toHex(await digest(email));
}

export function generateUnsubscribeToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function timingSafeTokenEqual(provided, expected) {
  if (typeof expected !== 'string' || expected.length < 24) return false;
  if (typeof provided !== 'string' || !provided) return false;
  const [actualHash, expectedHash] = await Promise.all([digest(provided), digest(expected)]);
  let difference = 0;
  for (let index = 0; index < expectedHash.length; index++) {
    difference |= actualHash[index] ^ expectedHash[index];
  }
  return difference === 0;
}

export function csvSafeCell(value) {
  const text = String(value ?? '');
  const unsafe = /^[=+@-]/.test(text.trimStart()) || /^\s*[\t\r]/.test(text);
  const escaped = text.replaceAll('"', '""');
  return `"${unsafe ? "'" : ''}${escaped}"`;
}

export function activeSubscribers(records, origin) {
  return records
    .filter(record => record?.active === true)
    .sort((first, second) => second.subscribedAt.localeCompare(first.subscribedAt))
    .map(({ email, subscribedAt, source, lang, unsubToken }) => ({
      email,
      subscribedAt,
      source,
      lang,
      unsubscribeUrl: `${origin}/api/unsubscribe?token=${encodeURIComponent(unsubToken)}`,
    }));
}

export function formatSubscribersCsv(records, origin) {
  const rows = activeSubscribers(records, origin).map(record =>
    Object.values(record).map(csvSafeCell).join(',')
  );
  return ['email,subscribedAt,source,lang,unsubscribeUrl', ...rows].join('\r\n') + '\r\n';
}

export class UnconfiguredSubscriberStorage extends Error {}
export class PrivateStorageRequiredError extends Error {}

const recordPrefix = 'sub:v1:';
const tokenPrefix = 'subtok:v1:';
export const exportPageSize = 500;

function kvStorage(kv) {
  function parseRecord(value) {
    return typeof value === 'string' ? JSON.parse(value) : value;
  }

  async function readBatch(keys) {
    if (keys.length > 1) {
      try {
        const values = await kv.get(keys);
        if (values instanceof Map) return keys.map(key => parseRecord(values.get(key)));
      } catch (error) {
        // Older bindings may accept only scalar keys. Propagate storage failures.
        if (!(error instanceof TypeError)) throw error;
      }
    }
    return Promise.all(keys.map(async key => parseRecord(await kv.get(key))));
  }

  return {
    async update({ emailHash, token }, change) {
      const hash = emailHash ?? await kv.get(tokenPrefix + token);
      if (!hash) return;
      const previous = parseRecord(await kv.get(recordPrefix + hash));
      const next = change(previous);
      if (!next) return;

      // Publish the index first. An orphaned index cannot invalidate a different token.
      if (next.active && (!previous?.active || previous.unsubToken !== next.unsubToken)) {
        await kv.put(tokenPrefix + next.unsubToken, hash);
      }
      await kv.put(recordPrefix + hash, JSON.stringify(next));
      if (previous?.unsubToken && (!next.active || previous.unsubToken !== next.unsubToken)) {
        await kv.delete(tokenPrefix + previous.unsubToken);
      }
    },

    async listActiveSubscribers({ cursor, limit = exportPageSize } = {}) {
      // Bound scanned keys even when the entire page consists of inactive records.
      const page = await kv.list({ prefix: recordPrefix, cursor, limit });
      const keys = page.keys.map(({ name }) => name);
      const records = [];
      for (let offset = 0; offset < keys.length; offset += 100) {
        const batch = await readBatch(keys.slice(offset, offset + 100));
        records.push(...batch.filter(record => record?.active === true));
      }
      return { records, nextCursor: page.list_complete ? undefined : page.cursor };
    },
  };
}

function toBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value.replace(/[\t\n\f\r ]/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function parseFile(bytes) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function deriveKey(secret) {
  return crypto.subtle.importKey('raw', await digest(secret), 'AES-GCM', false, [
    'encrypt', 'decrypt',
  ]);
}

async function encryptFile(data, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data)),
  );
  const envelope = {
    version: 2,
    alg: 'AES-256-GCM',
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
  return toBase64(encoder.encode(JSON.stringify(envelope)));
}

async function decryptFile(envelope, key) {
  // Legacy v1 files are readable for migration. Every write uses the v2 envelope.
  if (envelope.version === 1) return envelope;
  if (envelope.version !== 2 || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Invalid subscriber envelope');
  }
  const iv = fromBase64(envelope.iv);
  if (iv.length !== 12) throw new Error('Invalid subscriber IV');
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv }, key, fromBase64(envelope.ciphertext),
  );
  return parseFile(plaintext);
}

function githubStorage(repo, token, secret, fetchImpl) {
  const validName = /^[a-z0-9_-]+\/[a-z0-9_.-]+$/i;
  if (!validName.test(repo) || /\/\.{1,2}$/.test(repo)) throw new PrivateStorageRequiredError();
  if (typeof secret !== 'string' || secret.trim().length < 24) {
    throw new UnconfiguredSubscriberStorage();
  }
  const key = deriveKey(secret);
  const repoUrl = `https://api.github.com/repos/${repo}`;
  const fileUrl = `${repoUrl}/contents/subscribers.json`;
  const options = {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': '3D-brain-subscriptions',
    },
    redirect: 'error',
    cache: 'no-store',
  };

  // Recheck visibility immediately before every Contents request, including retries.
  async function requirePrivate() {
    try {
      const response = await fetchImpl(repoUrl, { ...options, method: 'GET' });
      if (response.ok && (await response.json()).private === true) return;
    } catch {
      // Do not surface upstream errors, credentials or repository details.
    }
    throw new PrivateStorageRequiredError();
  }

  async function readFile() {
    await requirePrivate();
    const response = await fetchImpl(fileUrl, { ...options, method: 'GET' });
    if (response.status === 404) return { data: { version: 1, subscribers: {} } };
    if (!response.ok) throw new Error('Subscriber file unavailable');
    const { content, sha } = await response.json();
    if (!sha) throw new Error('Missing subscriber file SHA');
    let envelope;
    if (content?.trim()) {
      envelope = parseFile(fromBase64(content));
    } else {
      await requirePrivate();
      const blob = await fetchImpl(`${repoUrl}/git/blobs/${encodeURIComponent(sha)}`, {
        ...options,
        method: 'GET',
        headers: { ...options.headers, Accept: 'application/vnd.github.raw+json' },
      });
      if (!blob.ok) throw new Error('Subscriber blob unavailable');
      envelope = await blob.json();
    }
    const data = await decryptFile(envelope, await key);
    if (data.version !== 1 || data.subscribers?.constructor !== Object) {
      throw new Error('Invalid subscriber file');
    }
    return { data, sha };
  }

  return {
    async update({ emailHash, token }, change) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data, sha } = await readFile();
        if (attempt > 0 && !sha) break;
        const previous = emailHash
          ? data.subscribers[emailHash]
          : Object.values(data.subscribers).find(record => record.unsubToken === token);
        const next = change(previous);
        if (!next) return;
        data.subscribers[next.emailHash] = next;
        const body = JSON.stringify({
          message: 'Update private release subscriptions',
          content: await encryptFile(data, await key),
          sha,
        });
        await requirePrivate();
        const response = await fetchImpl(fileUrl, { ...options, method: 'PUT', body });
        if (response.ok) return;
        const createRace = !sha && response.status === 422;
        if (response.status !== 409 && !createRace) break;
      }
      throw new Error('Subscriber file update failed');
    },

    async listActiveSubscribers({ cursor, limit = exportPageSize } = {}) {
      const { data } = await readFile();
      const hashes = Object.keys(data.subscribers)
        .filter(hash => (!cursor || hash > cursor) && data.subscribers[hash].active === true)
        .sort();
      return {
        records: hashes.slice(0, limit).map(hash => data.subscribers[hash]),
        nextCursor: hashes.length > limit ? hashes[limit - 1] : undefined,
      };
    },
  };
}

export function subscriberStorage(env, fetchImpl = globalThis.fetch) {
  const repo = env.SUBSCRIBERS_GITHUB_REPO?.trim();
  if (repo && repo.toLowerCase() === env.FEEDBACK_GITHUB_REPO?.trim().toLowerCase()) {
    throw new PrivateStorageRequiredError();
  }
  const kv = env.SUBSCRIBERS_KV ?? env.VISITS_KV;
  if (kv) return kvStorage(kv);
  const token = env.SUBSCRIBERS_GITHUB_TOKEN;
  if (repo && token) return githubStorage(repo, token, env.SUBSCRIBERS_ENCRYPTION_KEY, fetchImpl);
  throw new UnconfiguredSubscriberStorage();
}

export async function subscribe(storage, details, now) {
  const emailHash = await hashEmail(details.email);
  const timestamp = now.toISOString();
  let changed = false;
  await storage.update({ emailHash }, previous => {
    // A conflict can retry this callback against a newer record.
    changed = previous?.active !== true;
    if (!changed) return null;
    return {
      ...details,
      emailHash,
      active: true,
      subscribedAt: timestamp,
      updatedAt: timestamp,
      unsubscribedAt: null,
      unsubToken: generateUnsubscribeToken(),
    };
  });
  return { ok: true, subscribed: true, changed };
}

export async function unsubscribe(storage, token, now) {
  let changed = false;
  await storage.update({ token }, previous => {
    changed = Boolean(previous?.active && previous.unsubToken === token);
    if (!changed) return;
    const timestamp = now.toISOString();
    return { ...previous, active: false, unsubscribedAt: timestamp, updatedAt: timestamp };
  });
  return { changed };
}

export function jsonResponse(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

// Bound the stream even for chunked requests without a Content-Length header.
export async function readSmallBody(request) {
  const limit = 4096;
  if (!request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(limit);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > limit) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, length);
    length += value.length;
  }
  return new TextDecoder().decode(buffer.subarray(0, length));
}
