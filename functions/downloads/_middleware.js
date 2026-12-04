import { isCrawlerUserAgent, recordDownloadEvent } from '../api/downloads.js';

export async function handleDownloadsMiddleware(
  context, fetchImpl = globalThis.fetch, now = new Date(),
) {
  const response = await context.next();
  const { request } = context;
  const url = new URL(request.url);
  const userAgent = request.headers.get('user-agent') || '';
  if (
    request.method !== 'GET'
    || url.pathname !== '/downloads/3d-brain-zotero.xpi'
    || response.status !== 200
    || isCrawlerUserAgent(userAgent)
  ) return response;

  const eventKey = /\bzotero\b/i.test(userAgent) ? 'zotero_xpi_update' : 'zotero_xpi';
  const recordPromise = Promise.resolve()
    .then(() => recordDownloadEvent(eventKey, context.env, fetchImpl, now))
    .catch(() => {});
  if (typeof context.waitUntil === 'function') {
    context.waitUntil(recordPromise);
  } else {
    await recordPromise;
  }
  return response;
}

export async function onRequest(context) {
  return handleDownloadsMiddleware(context);
}
