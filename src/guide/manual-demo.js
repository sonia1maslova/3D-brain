import { lang, link, main, number, text } from './guide-page.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let mode = 'guided';
const timingManifest = fetch('./guide-assets/manual-demos-manifest.json')
  .then((response) => (response.ok ? response.json() : null))
  .catch(() => null);

function playerButtons() {
  return `
    <div class="mode-switch" role="group" aria-label="${text('播放模式', 'Playback mode')}">
      <button data-mode-btn="guided" aria-pressed="${mode === 'guided'}">
        ${text('任务引导', 'Guided')}
      </button>
      <button data-mode-btn="auto" aria-pressed="${mode === 'auto'}">
        ${text('自动连播', 'Auto')}
      </button>
    </div>
    <button data-play>${text('播放', 'Play')}</button>
    <button data-notes aria-pressed="true">${text('标注', 'Notes')}</button>`;
}

function calloutMarkup(step, index) {
  return `
    <aside class="glass-callout" data-corner="${step.corner}" aria-hidden="true">
      <div class="step-badge">${number(index)} / 03</div>
      <strong>${step.what[lang]}</strong>
      <p>${step.how[lang]}</p>
    </aside>`;
}

export function demoMarkup(lens) {
  const enlarge = text('放大看清', 'Enlarge');
  return `
    <section class="demo-window" aria-label="${lens.title[lang]}">
      <div class="demo-chrome">
        <span class="window-dots" aria-hidden="true"></span>
        <span class="window-path">${lens.windowPath.replaceAll('&', '&amp;')}</span>
        ${playerButtons()}
        <button class="accent" id="enlarge" aria-haspopup="dialog">${enlarge} ⤢</button>
      </div>
      <div class="demo-viewport" data-mode="${mode}" data-state="paused">
        <div class="demo-stage-frame">
          <div class="demo-stage">
            <video class="demo-video" muted playsinline preload="metadata"
              poster="${lens.poster}" src="${lens.video}"
              aria-label="${lens.heading[lang]}"></video>
            ${spotlightMarkup()}
          </div>
        </div>
        <div class="mission-mobile-card" hidden></div>
        <div class="demo-progress">
          <div class="progress-track" aria-hidden="true"><i></i><i></i></div>
          <input type="range" min="0" max="1" step="0.01" value="0" disabled
            aria-label="${text('演示进度', 'Demo position')}">
        </div>
        <div class="demo-notes">${lens.steps.map(calloutMarkup).join('')}</div>
      </div>
    </section>
    <dialog class="demo-lightbox" aria-label="${lens.heading[lang]}">
      <div class="cinema-controls">
        <div class="cinema-steps"></div>
        ${playerButtons()}
        <a class="primary" href="${link(lens.link)}">${text('在主站试一试', 'Try in atlas')} →</a>
        <button autofocus data-close>${text('关闭', 'Close')} ×</button>
      </div>
    </dialog>`;
}

function bindCinema(video, viewport, play, cinema) {
  const frame = main.querySelector('.demo-window');
  const dialog = main.querySelector('.demo-lightbox');
  const enlarge = frame.querySelector('#enlarge');

  // Keeping one decoder also keeps the playhead and the selected step in sync.
  function movePlayer(parent, before) {
    if (parent.moveBefore) {
      parent.moveBefore(viewport, before);
      return;
    }
    const playing = !video.paused;
    parent.insertBefore(viewport, before);
    if (playing) play();
  }

  function openCinema() {
    if (dialog.open) return;
    movePlayer(dialog, dialog.firstElementChild);
    dialog.showModal();
  }

  enlarge.onclick = openCinema;
  video.onclick = () => {
    if (mode === 'auto') return openCinema();
    if (reducedMotion.matches || !video.paused || viewport.hasAttribute('data-transition')) return;
    if (viewport.dataset.complete === 'true') return;
    viewport.querySelector('.mission-spotlight-target')?.animate(
      [{ scale: 1 }, { scale: 1.06 }, { scale: 1 }],
      { duration: 340, easing: 'ease-out' },
    );
  };
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!dialog.isConnected) return;
    movePlayer(frame, null);
    enlarge.focus({ preventScroll: true });
  };
  if (cinema) openCinema();
}

function stepMarkup(step, index, compact) {
  const label = step.label[lang];
  if (compact) {
    return `
      <button data-step="${index}" aria-label="${label}" title="${label}">
        <span data-number>${number(index)}</span>
      </button>`;
  }
  return `
    <button data-step="${index}">
      <span data-number>${number(index)}</span> ${label}
      <span data-next-hint hidden aria-hidden="true">→</span>
    </button>`;
}

function spotlightMarkup() {
  return `
    <div class="mission-scrim" aria-hidden="true">
      <div class="spotlight-aperture"></div>
    </div>
    <button class="mission-spotlight-target">
      <svg class="hotspot-cue" aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 3L21 13L13 14L10 21Z" fill="currentColor"
          stroke="white" stroke-width="2" stroke-linejoin="round" />
      </svg>
    </button>
    <aside class="mission-callout" aria-live="polite" hidden></aside>
    <div class="mission-complete" aria-live="polite" hidden></div>`;
}

function beatMarkup(beat, index, count) {
  const action = beat.kind === 'action';
  const tag = action ? text('点击亮区', 'Click highlight') : text('点击继续', 'Inspect');
  let next = text('下一步 →', 'Next →');
  if (action) next = text('点击发光处，或点此演示 →', 'Click highlight or play →');
  if (index === count - 1) next = text('完成本关 ✓', 'Finish ✓');
  return `
    <div class="step-badge">
      ${text('步骤', 'Step')} ${number(index)} / ${number(count - 1)}
      <span>${tag}</span>
    </div>
    <strong>${beat.label[lang]}</strong>
    <p>${beat.what[lang]}</p>
    <p>${beat.how[lang]}</p>
    <div class="beat-controls">
      ${index > 0 ? `<button data-prev-beat>← ${text('上一步', 'Back')}</button>` : ''}
      <button class="primary" data-next-beat>${next}</button>
    </div>`;
}

function completionMarkup(lens, allDone) {
  const message = allDone
    ? text('全部 5 关通关', 'All 5 missions complete')
    : text('本关完成', 'Mission complete');
  return `
    <strong><span class="mission-check">✓</span> ${message}</strong>
    <button data-next>${text('下一关', 'Next mission')} →</button>
    <button data-replay>${text('重玩本关', 'Replay')} ↺</button>
    <a href="${link(lens.link)}">${text('去主站试试', 'Try in atlas')} ↗</a>`;
}

const focusPadding = 4;

function positionSpotlight(element, { x, y, w, h, shape }) {
  element.style.left = x + '%';
  element.style.top = y + '%';
  element.style.width = `calc(${w}% + ${2 * focusPadding}px)`;
  element.style.height = `calc(${h}% + ${2 * focusPadding}px)`;
  element.dataset.shape = shape;
}

// Use the destination bounds. Measuring a moving target would anchor the card to a prior beat.
function placeCallout(card, { width, height }, { focus, place }) {
  const margin = 12;
  const gap = 18;
  const centerX = width * focus.x / 100;
  const centerY = height * focus.y / 100;
  const offsetX = width * focus.w / 200 + focusPadding + gap;
  const offsetY = height * focus.h / 200 + focusPadding + gap;
  const right = centerX + offsetX;
  const left = centerX - offsetX;
  const bottom = centerY + offsetY;
  const top = centerY - offsetY;
  const spaces = {
    right: width - right - margin,
    left: left - margin,
    top: width - 2 * margin,
    bottom: width - 2 * margin,
    'bottom-left': width - 2 * margin,
  };
  for (const side of new Set([place, 'right', 'left', 'bottom', 'top'])) {
    if (spaces[side] < 230) continue;
    card.style.width = Math.min(354, spaces[side]) + 'px';
    const box = card.getBoundingClientRect();
    if (box.height > height - 2 * margin) continue;
    if (side === 'top' && top - box.height < margin) continue;
    if (side.startsWith('bottom') && bottom + box.height > height - margin) continue;
    const positions = {
      right: [right, centerY - box.height / 2],
      left: [left - box.width, centerY - box.height / 2],
      top: [centerX - box.width / 2, top - box.height],
      bottom: [centerX - box.width / 2, bottom],
      'bottom-left': [centerX - box.width, bottom],
    };
    const [x, y] = positions[side];
    card.style.left = Math.max(margin, Math.min(x, width - box.width - margin)) + 'px';
    card.style.top = Math.max(margin, Math.min(y, height - box.height - margin)) + 'px';
    return true;
  }
  return false;
}

function bindMission(viewport, lens, advance, inspect, nextMission) {
  const stage = viewport.querySelector('.demo-stage');
  const mobile = viewport.querySelector('.mission-mobile-card');
  const aperture = stage.querySelector('.spotlight-aperture');
  const target = stage.querySelector('.mission-spotlight-target');
  const callout = stage.querySelector('.mission-callout');
  const footer = stage.querySelector('.mission-complete');
  const { beats } = lens.mission;
  let beat;
  let notesVisible = true;
  target.onclick = advance;

  function layout() {
    if (!stage.isConnected || viewport.dataset.mode !== 'guided') return;
    const bounds = stage.getBoundingClientRect();
    const card = beat ? callout : footer;
    callout.hidden = !beat || !notesVisible;
    footer.hidden = Boolean(beat);
    mobile.hidden = true;
    if (card.hidden) return;

    if (bounds.width > 680) {
      if (card.parentNode !== stage) stage.append(card);
      if (!beat || placeCallout(card, bounds, beat)) return;
    }
    // Also allow large text settings to move a card below the video if no side fits.
    card.removeAttribute('style');
    if (card.parentNode !== mobile) mobile.append(card);
    mobile.hidden = false;
  }

  function render(index, allDone) {
    const previous = beat;
    beat = beats[index];
    viewport.dataset.complete = String(!beat);
    target.hidden = !beat;
    if (beat) {
      viewport.dataset.kind = beat.kind;
      target.dataset.place = beat.place;
      positionSpotlight(aperture, beat.focus);
      positionSpotlight(target, beat.focus);
      target.setAttribute('aria-label', beat.cta[lang]);
      callout.innerHTML = beatMarkup(beat, index, beats.length);
      callout.querySelector('[data-next-beat]').onclick = advance;
      const back = callout.querySelector('[data-prev-beat]');
      if (back) back.onclick = () => inspect(index - 1);
    } else {
      footer.innerHTML = completionMarkup(lens, allDone);
      footer.querySelector('[data-next]').onclick = nextMission;
      footer.querySelector('[data-replay]').onclick = () => inspect(0);
    }
    layout();
    // Allow the aperture to clear the new card's position before revealing its text.
    if (!previous || !beat || previous === beat || !notesVisible || reducedMotion.matches) return;
    if (callout.parentNode === stage) {
      callout.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: 220,
        duration: 140,
        fill: 'backwards',
      });
    }
  }

  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  document.fonts.ready.then(layout);
  return {
    render,
    block(blocked) {
      target.inert = blocked;
      callout.inert = blocked;
      footer.inert = blocked;
    },
    showNotes(visible) {
      notesVisible = visible;
      layout();
    },
  };
}

let shortcutController;

export function bindDemo(lens, { finishMission, nextMission, cinema }) {
  const viewport = main.querySelector('.demo-viewport');
  const video = viewport.querySelector('video');
  const notes = viewport.querySelector('.demo-notes');
  const cards = notes.querySelectorAll('.glass-callout');
  const slider = viewport.querySelector('input');
  const track = viewport.querySelector('.progress-track');
  const noteButtons = main.querySelectorAll('[data-notes]');
  const playButtons = main.querySelectorAll('[data-play]');
  const modeButtons = main.querySelectorAll('[data-mode-btn]');
  const { beats } = lens.mission;
  const stops = beats.filter((beat) => beat.kind === 'action').map((beat) => beat.playTo);
  const mission = bindMission(viewport, lens, advance, inspect, nextMission);
  let stepButtons;
  let phases = lens.steps.map((step) => step.at);
  let beatIndex = 0;
  let highlightedStep;
  let focusNext = false;
  let pendingTime = null;
  let transitioning = false;
  let notesVisible = true;
  let animation;

  function seek(time) {
    if (video.readyState >= 1) {
      // Metadata can be available before its queued event delivers the initial seek.
      pendingTime = null;
      video.currentTime = time;
    } else {
      pendingTime = time;
    }
  }

  function updateProgress() {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    slider.value = video.currentTime;
    track.style.setProperty('--played', (100 * video.currentTime) / video.duration + '%');
  }

  function syncSteps() {
    const guided = mode === 'guided';
    const time = pendingTime ?? video.currentTime;
    const current = guided ? beatIndex : phases.findLastIndex((start) => time >= start);
    if (highlightedStep === current) return;
    highlightedStep = current;
    stepButtons.forEach((button) => {
      const index = Number(button.dataset.step);
      button.setAttribute('aria-pressed', index === current);
      const badge = button.querySelector('[data-number]');
      const reached = guided && index < current;
      badge.textContent = reached ? '✓' : number(index);
      badge.classList.toggle('mission-check', reached);
      const hint = button.querySelector('[data-next-hint]');
      if (hint) hint.hidden = !guided || index !== current + 1;
    });
    cards.forEach((card, position) => {
      card.setAttribute('aria-hidden', guided || position !== current);
    });
  }

  function updateTimeline() {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    slider.disabled = false;
    slider.max = video.duration;
    track.querySelectorAll('i').forEach((tick, index) => {
      const time = mode === 'guided' ? stops[index] : phases[index + 1];
      tick.hidden = time == null;
      if (tick.hidden) return;
      tick.style.left = (100 * time) / video.duration + '%';
    });
    if (pendingTime !== null && video.readyState >= 1) {
      video.currentTime = pendingTime;
      pendingTime = null;
    }
    updateProgress();
    syncSteps();
  }

  // Render immediately with fallback times. Ignore incomplete or stale recording metadata.
  timingManifest.then((manifest) => {
    const recording = lens.id === 'topbar' ? 'region' : lens.id;
    const demo = Array.isArray(manifest)
      ? manifest.find((entry) => entry?.id === recording)
      : manifest?.demos?.[recording];
    const times = demo?.phases;
    if (!video.isConnected || !Array.isArray(times) || times.length !== phases.length) return;
    if (times[0] !== 0 || !times.every(Number.isFinite)) return;
    if (!times.every((time, index) => !index || time > times[index - 1])) return;
    if (times[times.length - 1] >= (video.duration || demo.duration)) return;
    phases = times;
    updateTimeline();
  });

  function inspect(index) {
    transitioning = false;
    video.pause();
    beatIndex = index;
    const complete = index === beats.length;
    const frame = (beats[index] ?? beats.at(-1)).at;
    // Consecutive inspection beats share one decoded frame, including the toolbar action.
    if (Math.abs((pendingTime ?? video.currentTime) - frame) > 0.001) seek(frame);
    mission.render(index, complete && finishMission());
    updateProgress();
    syncSteps();
    updatePlayback();
    if (focusNext) {
      const selector = complete ? '[data-next]' : '.mission-spotlight-target';
      viewport.querySelector(selector)?.focus({ preventScroll: true });
      focusNext = false;
    }
  }

  function advance(event) {
    if (transitioning) {
      if (video.paused) play();
      return;
    }
    focusNext = event?.detail === 0;
    const beat = beats[beatIndex];
    if (!beat) return inspect(0);
    if (beat.kind === 'inspect') return inspect(beatIndex + 1);
    transitioning = true;
    play();
  }

  function checkProgress() {
    if (!video.isConnected) return;
    if (transitioning && (video.ended || video.currentTime >= beats[beatIndex].playTo)) {
      inspect(beatIndex + 1);
      return;
    }
    updateProgress();
  }

  function animateProgress() {
    checkProgress();
    if (!video.paused && video.isConnected) animation = requestAnimationFrame(animateProgress);
  }

  function playLabel() {
    if (video.error) return text('视频不可用', 'Unavailable');
    if (!video.paused) return text('暂停', 'Pause');
    if (mode === 'auto') return text('播放', 'Play');
    if (transitioning) return text('继续', 'Resume');
    if (beatIndex === beats.length) return text('重玩本关', 'Replay');
    return text('执行下一步', 'Next step');
  }

  function updatePlayback() {
    cancelAnimationFrame(animation);
    if (!video.isConnected) return;
    if (!video.paused) animation = requestAnimationFrame(animateProgress);
    // A manually paused transition has no matching annotation frame yet.
    viewport.dataset.state = video.paused ? 'paused' : 'playing';
    viewport.toggleAttribute('data-transition', transitioning);
    mission.block(mode === 'auto' || transitioning);
    playButtons.forEach((button) => {
      button.disabled = Boolean(video.error);
      button.textContent = playLabel();
      button.hidden = mode === 'auto' && button.classList.contains('mission-action');
    });
  }

  function play() {
    if (video.error) return;
    video.play().catch(updatePlayback);
    updatePlayback();
  }

  function setMode(value, autoplay = true) {
    mode = value;
    highlightedStep = undefined;
    focusNext = false;
    const guided = mode === 'guided';
    transitioning = false;
    pendingTime = null;
    viewport.dataset.mode = mode;
    video.autoplay = false;
    video.loop = !guided;
    notes.hidden = guided || !notesVisible;
    modeButtons.forEach((button) => {
      button.setAttribute('aria-pressed', button.dataset.modeBtn === mode);
    });
    renderSteps(guided ? beats : lens.steps);
    if (guided) inspect(beatIndex);
    else if (autoplay) play();
    updateTimeline();
    updatePlayback();
    syncSteps();
  }

  function renderSteps(steps) {
    main.querySelector('.step-list').innerHTML = steps
      .map((step, index) => stepMarkup(step, index, false))
      .join('');
    main.querySelector('.cinema-steps').innerHTML = steps
      .map((step, index) => stepMarkup(step, index, true))
      .join('');
    stepButtons = main.querySelectorAll('[data-step]');
    stepButtons.forEach((button) => {
      button.onclick = () => {
        const index = Number(button.dataset.step);
        if (mode === 'guided') {
          focusNext = false;
          inspect(index);
          return;
        }
        seek(phases[index]);
        syncSteps();
        play();
      };
    });
  }

  function shortcut(event) {
    if (mode !== 'guided' || !viewport.isConnected || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('dialog[open]:not(.demo-lightbox)')) return;
    const activate = event.key === 'Enter' || event.key === ' ';
    if (activate && event.target.closest('button, a')) return;
    if (!activate && !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowLeft') {
      focusNext = true;
      inspect(transitioning ? beatIndex : Math.max(0, beatIndex - 1));
    } else {
      advance(event);
    }
  }

  shortcutController?.abort();
  shortcutController = new AbortController();
  document.addEventListener('keydown', shortcut, { signal: shortcutController.signal });

  modeButtons.forEach((button) => {
    button.onclick = () => {
      if (button.dataset.modeBtn !== mode) setMode(button.dataset.modeBtn);
    };
  });
  playButtons.forEach((button) => {
    button.onclick = () => {
      if (!video.paused) {
        video.pause();
        updatePlayback();
      } else if (mode === 'guided') {
        advance();
      } else {
        play();
      }
    };
  });
  noteButtons.forEach((button) => {
    button.onclick = () => {
      notesVisible = !notesVisible;
      notes.hidden = mode === 'guided' || !notesVisible;
      mission.showNotes(notesVisible);
      noteButtons.forEach((item) => item.setAttribute('aria-pressed', notesVisible));
    };
  });
  slider.oninput = () => {
    const time = slider.valueAsNumber;
    if (mode === 'guided') setMode('auto', false);
    seek(time);
    updateProgress();
    syncSteps();
  };
  video.onplay = updatePlayback;
  video.onpause = updatePlayback;
  video.onended = checkProgress;
  video.ontimeupdate = () => {
    checkProgress();
    if (mode === 'auto') syncSteps();
  };
  video.onloadedmetadata = updateTimeline;
  video.onerror = updatePlayback;
  bindCinema(video, viewport, play, cinema);
  setMode(mode);
}
