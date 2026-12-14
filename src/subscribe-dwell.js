// Count focused reading time independently of pointer activity or rendering frames.
export function createSubscribeDwellController({
  delayMs = 15000,
  calmMs = 1500,
  isEligible = () => true,
  isBusy = () => false,
  onTrigger,
  windowObj = globalThis.window,
  documentObj = globalThis.document,
  now = () => performance.now(),
  setTimeoutFn = globalThis.setTimeout,
  clearTimeoutFn = globalThis.clearTimeout,
}) {
  const pointers = new Set();
  let phase = 'idle';
  let elapsedMs = 0;
  let foregroundSince = null;
  let lastActivity = -Infinity;
  let timer = null;
  let blurred = false;

  function activeTime() {
    if (foregroundSince === null) return elapsedMs;
    return elapsedMs + now() - foregroundSince;
  }

  function getState() {
    return { phase, elapsedMs: activeTime(), activePointers: pointers.size };
  }

  function clearTimer() {
    if (timer !== null) clearTimeoutFn(timer);
    timer = null;
  }

  function pause() {
    clearTimer();
    elapsedMs = activeTime();
    foregroundSince = null;
    pointers.clear();
    phase = 'paused';
  }

  function check() {
    clearTimer();
    const visible = documentObj.visibilityState === 'visible';
    if (blurred || !visible || documentObj.hasFocus?.() === false) {
      pause();
      return;
    }
    if (!isEligible()) {
      cancel();
      return;
    }
    foregroundSince ??= now();
    const remaining = delayMs - activeTime();
    if (remaining > 0) {
      phase = 'counting';
      timer = setTimeoutFn(check, remaining);
      return;
    }

    phase = 'pending';
    if (pointers.size) return;
    const quietRemaining = calmMs - (now() - lastActivity);
    if (quietRemaining > 0) {
      timer = setTimeoutFn(check, quietRemaining);
      return;
    }
    if (!isBusy() && onTrigger() === true) {
      stop('triggered');
      return;
    }
    // Loading and overlays can settle without another input event.
    if (phase === 'pending') timer = setTimeoutFn(check, 500);
  }

  function onFocusChange(event) {
    blurred = event.type === 'blur';
    check();
  }

  function onActivity(event) {
    if (foregroundSince === null) return;
    lastActivity = now();
    if (event.type === 'pointerdown') pointers.add(event.pointerId);
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      pointers.delete(event.pointerId);
      if (phase === 'pending' && !pointers.size) check();
    }
  }

  const activityEvents = [
    'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'keydown',
  ];
  const activityOptions = { capture: true, passive: true };

  function start() {
    if (phase !== 'idle') return;
    if (!isEligible()) {
      cancel();
      return;
    }
    documentObj.addEventListener('visibilitychange', check);
    windowObj.addEventListener('blur', onFocusChange);
    windowObj.addEventListener('focus', onFocusChange);
    for (const type of activityEvents) {
      windowObj.addEventListener(type, onActivity, activityOptions);
    }
    check();
  }

  function stop(finalPhase) {
    if (phase === 'cancelled' || phase === 'triggered') return;
    pause();
    phase = finalPhase;
    documentObj.removeEventListener('visibilitychange', check);
    windowObj.removeEventListener('blur', onFocusChange);
    windowObj.removeEventListener('focus', onFocusChange);
    for (const type of activityEvents) {
      windowObj.removeEventListener(type, onActivity, activityOptions);
    }
  }

  function cancel() {
    stop('cancelled');
  }

  return { start, cancel, destroy: cancel, getState };
}
