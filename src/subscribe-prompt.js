import { normalizeEmail } from '../lib/subscribers.js';
import { MAIL_STRINGS } from './i18n.js';

export const SUBSCRIBE_API_ENDPOINT = '/api/subscribe';
const subscribedKey = '3d-brain-mail-subscribed-v1';
const dismissedKey = '3d-brain-mail-dismissed-v1';
const snoozeUntilKey = '3d-brain-mail-snooze-until-v1';
const dismissCountKey = '3d-brain-mail-dismiss-count-v1';
export const SNOOZE_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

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

function readValue(storage, key) {
  try {
    return storage?.getItem(key);
  } catch {
    return null;
  }
}

export function getSubscribeState(storage = browserStorage(), now = Date.now()) {
  const subscribed = readValue(storage, subscribedKey) === '1';
  const dismissed = readValue(storage, dismissedKey) === '1';
  const snoozeUntil = Number(readValue(storage, snoozeUntilKey)) || 0;
  const dismissCount = Number(readValue(storage, dismissCountKey)) || 0;
  const snoozed = !dismissed && snoozeUntil > now;
  if (dismissCount || snoozeUntil) {
    return { subscribed, dismissed, snoozed, snoozeUntil, dismissCount };
  }
  // Legacy records serialize as just the two original flags until the first snooze.
  return Object.defineProperties({ subscribed, dismissed }, {
    snoozed: { value: false },
    snoozeUntil: { value: 0 },
    dismissCount: { value: 0 },
  });
}

function persistValue(storage, key, value) {
  try {
    storage?.setItem(key, String(value));
  } catch {
    // Restricted storage still permits in-memory suppression for this page.
  }
}

export function markSubscribed(storage = browserStorage()) {
  persistValue(storage, subscribedKey, 1);
}

export function markDismissed(storage = browserStorage()) {
  persistValue(storage, dismissedKey, 1);
}

export function recordPromptDismiss(storage = browserStorage(), now = Date.now()) {
  const state = getSubscribeState(storage, now);
  if (state.subscribed || state.dismissed) return;
  persistValue(storage, dismissCountKey, state.dismissCount + 1);
  if (state.dismissCount >= 1) {
    markDismissed(storage);
    return;
  }
  persistValue(storage, snoozeUntilKey, now + SNOOZE_DURATION_MS);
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
  const points = bar.querySelector('[data-subscribe-points]');
  const expand = bar.querySelector('[data-subscribe-expand]');
  const dismissButtons = bar.querySelectorAll?.('[data-subscribe-dismiss]')
    ?? [bar.querySelector('[data-subscribe-dismiss]')];
  let subscribedForPage = false;
  let snoozedUntil = 0;
  let source = 'other';
  let feedback = { key: null, customText: '' };

  function enabled() {
    return !isEmbedded() && !new URLSearchParams(location.search).has('embed')
      && location.protocol !== 'file:';
  }

  function refresh() {
    const strings = MAIL_STRINGS[getLanguage()];
    intro.textContent = strings[promptKeys[source] ?? 'subscribeIntro'];
    if (points) {
      points.hidden = Boolean(promptKeys[source]);
      intro.hidden = !points.hidden;
    }
    status.textContent = strings[feedback.key] ?? feedback.customText;
  }

  function open(trigger, stage = 'expanded') {
    if (!enabled()) return false;
    if (bar.dataset) bar.dataset.stage = stage;
    source = trigger;
    feedback = { key: null, customText: '' };
    refresh();
    bar.hidden = false;
    document.addEventListener('keydown', handleEscape, true);
    return true;
  }

  function canAutoOpen() {
    if (!bar.hidden || !enabled() || subscribedForPage || snoozedUntil > Date.now()) return false;
    const stored = getSubscribeState();
    return !stored.subscribed && !stored.dismissed && !stored.snoozed;
  }

  function openAuto(trigger) {
    if (!canAutoOpen()) return false;
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      dialog.addEventListener('close', () => openAuto(trigger), { once: true });
      return false;
    }
    const showPill = trigger === 'dwell_30s' && expand;
    return open(trigger, showPill ? 'pill' : 'expanded');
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
    if (bar.hidden) return;
    const now = Date.now();
    snoozedUntil = now + SNOOZE_DURATION_MS;
    recordPromptDismiss(browserStorage(), now);
    hide();
  }

  function handleEscape(event) {
    if (event.key !== 'Escape' || bar.hidden || document.querySelector('dialog[open]')) return;
    const overlay = document.querySelector(
      ':popover-open, #sidebar.open, #atlasPickerPanel:not([hidden]), ' +
      '#mobileMoreMenu:not([hidden])',
    );
    if (overlay) return;
    if (bar.dataset?.stage === 'pill' && !bar.contains?.(document.activeElement)) {
      const selection = document.querySelector(
        '.floating-card:not([hidden]), #reopenCardChip:not([hidden]), .region-row.selected',
      );
      if (selection) return;
    }
    event.stopPropagation();
    dismiss();
  }

  expand?.addEventListener('click', () => {
    if (bar.hidden) return;
    if (bar.dataset) bar.dataset.stage = 'expanded';
    input.focus();
  });
  for (const button of dismissButtons) button.addEventListener('click', dismiss);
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
      if (expand && !bar.hidden) status.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    subscribedForPage = true;
    markSubscribed();
    if (!bar.hidden) onToast?.(MAIL_STRINGS[getLanguage()].subscribeSuccess);
    hide();
  });
  return { openAuto, openManual, refresh, enabled, canAutoOpen, dismiss };
}
