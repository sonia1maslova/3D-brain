import { normalizeEmail } from '../lib/subscribers.js';
import { MAIL_STRINGS } from './i18n.js';

export const SUBSCRIBE_API_ENDPOINT = '/api/subscribe';
const subscribedKey = '3d-brain-mail-subscribed-v1';
const dismissedKey = '3d-brain-mail-dismissed-v1';

export function validateEmailClient(raw) {
  return normalizeEmail(raw) !== null;
}

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function getSubscribeState(storage = browserStorage()) {
  try {
    return {
      subscribed: storage?.getItem(subscribedKey) === '1',
      dismissed: storage?.getItem(dismissedKey) === '1',
    };
  } catch {
    return { subscribed: false, dismissed: false };
  }
}

function persistFlag(storage, key) {
  try {
    storage?.setItem(key, '1');
  } catch {
    // Restricted storage still permits in-memory suppression for this page.
  }
}

export function markSubscribed(storage = browserStorage()) {
  persistFlag(storage, subscribedKey);
}

export function markDismissed(storage = browserStorage()) {
  persistFlag(storage, dismissedKey);
}

export async function submitEmailSubscription({
  email,
  source = 'other',
  lang = 'zh',
  website = '',
  endpoint = SUBSCRIBE_API_ENDPOINT,
  fetchImpl = globalThis.fetch,
}) {
  const strings = lang === 'en' ? MAIL_STRINGS.en : MAIL_STRINGS.zh;
  const failure = key => ({ ok: false, key, message: strings[key] });
  const normalized = normalizeEmail(email);
  if (!normalized) return failure('subscribeInvalid');
  if (globalThis.location?.protocol === 'file:') {
    return failure('subscribeFile');
  }
  if (globalThis.navigator?.onLine === false) {
    return failure('subscribeOffline');
  }
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalized, source, lang, website }),
      redirect: 'error',
      mode: 'same-origin',
      referrerPolicy: 'no-referrer',
    });
    if (response.status === 400) return failure('subscribeInvalid');
    const data = response.ok && await response.json().catch(() => null);
    if (data?.ok !== true || data.subscribed !== true) {
      return failure('subscribeUnavailable');
    }
    return { ok: true, message: strings.subscribeSuccess };
  } catch {
    return failure('subscribeNetwork');
  }
}

const promptKeys = {
  zotero_download: 'subscribeDownload',
  animal_download: 'subscribeDownload',
  pwa_install: 'subscribeInstall',
  studio_export: 'subscribeExport',
};

export function initSubscribePrompt({
  bar,
  getLanguage = () => 'zh',
  isEmbedded = () => false,
  onToast,
  endpoint,
}) {
  const form = bar.querySelector('form');
  const input = form.elements.email;
  const submit = form.querySelector('button[type="submit"]');
  const status = bar.querySelector('[role="status"]');
  const intro = bar.querySelector('[data-subscribe-intro]');
  const state = getSubscribeState();
  let source = 'other';
  let feedback = { key: null, customText: '' };

  function enabled() {
    return !isEmbedded() && !new URLSearchParams(location.search).has('embed')
      && location.protocol !== 'file:';
  }

  function refresh() {
    const strings = MAIL_STRINGS[getLanguage()];
    intro.textContent = strings[promptKeys[source] ?? 'subscribeIntro'];
    status.textContent = strings[feedback.key] ?? feedback.customText;
  }

  function open(trigger) {
    if (!enabled()) return false;
    source = trigger;
    feedback = { key: null, customText: '' };
    refresh();
    bar.hidden = false;
    document.addEventListener('keydown', handleEscape, true);
    return true;
  }

  function openAuto(trigger) {
    const stored = getSubscribeState();
    if (!bar.hidden || !enabled() || state.subscribed || stored.subscribed) return false;
    if (state.dismissed || stored.dismissed) return false;
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      dialog.addEventListener('close', () => openAuto(trigger), { once: true });
      return false;
    }
    return open(trigger);
  }

  function openManual(trigger) {
    if (!open(trigger)) return false;
    input.focus();
    return true;
  }

  function hide() {
    document.removeEventListener('keydown', handleEscape, true);
    form.reset();
    bar.hidden = true;
  }

  function dismiss() {
    state.dismissed = true;
    markDismissed();
    hide();
  }

  function handleEscape(event) {
    if (event.key !== 'Escape' || bar.hidden || document.querySelector('dialog[open]')) return;
    event.stopPropagation();
    dismiss();
  }

  bar.querySelector('[data-subscribe-dismiss]').addEventListener('click', dismiss);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || bar.hidden || !enabled()) return;
    submit.disabled = true;
    input.readOnly = true;
    feedback = { key: null, customText: '' };
    refresh();
    const result = await submitEmailSubscription({
      email: input.value,
      website: form.elements.website.value,
      lang: getLanguage(),
      source,
      endpoint,
    });
    submit.disabled = false;
    input.readOnly = false;
    if (!result.ok) {
      feedback = { key: result.key, customText: result.message };
      refresh();
      return;
    }
    state.subscribed = true;
    markSubscribed();
    if (!bar.hidden) onToast(MAIL_STRINGS[getLanguage()].subscribeSuccess);
    hide();
  });
  return { openAuto, openManual, refresh, enabled };
}
