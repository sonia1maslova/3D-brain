export function buildVersionedAssetUrl(file, baseHref, sha256) {
  const url = baseHref ? new URL(file, baseHref) : new URL(file);
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  const hasVersion = typeof sha256 === 'string' && /^[0-9a-f]{12,}$/i.test(sha256);
  if (isHttp && hasVersion && !url.searchParams.has('v')) {
    url.searchParams.set('v', sha256.slice(0, 12).toLowerCase());
  }
  return url.href;
}

export async function fetchVerifiedAssetBytes({
  url,
  expectedSha256,
  computeSha256,
  fetcher = globalThis.fetch,
  fetchInit,
  formatHttpError,
  formatHashError,
}) {
  async function readResponse(response) {
    if (!response.ok) throw new Error(formatHttpError(response.status));
    return new Uint8Array(await response.arrayBuffer());
  }

  const response = fetchInit ? await fetcher(url, fetchInit) : await fetcher(url);
  const bytes = await readResponse(response);
  if (!expectedSha256) return bytes;
  const actual = await computeSha256(bytes);
  if (actual === null || actual === expectedSha256) return bytes;

  const retryInit = { ...(fetchInit || {}), cache: 'reload' };
  let retryResponse;
  try {
    retryResponse = await fetcher(url, retryInit);
  } catch {
    throw new Error(formatHashError());
  }
  const retryBytes = await readResponse(retryResponse);
  const retryActual = await computeSha256(retryBytes);
  if (retryActual !== expectedSha256) throw new Error(formatHashError());
  return retryBytes;
}
