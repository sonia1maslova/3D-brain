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
  const chips = lens.steps
    .map(
      (step, index) => `
        <button data-step="${index}" aria-label="${step.label[lang]}" title="${step.label[lang]}">
          ${number(index)}
        </button>`,
    )
    .join('');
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
            <div class="mission-overlay" aria-live="polite"></div>
          </div>
        </div>
        <div class="mission-mobile-card" aria-live="polite" hidden></div>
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
        <div class="cinema-steps">${chips}</div>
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
    if (reducedMotion.matches) return;
    viewport.querySelector('.mission-hotspot')?.animate(
      [{ scale: 1 }, { scale: 1.12 }, { scale: 1 }],
      { duration: 380, easing: 'ease-out' },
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

function hotspotMarkup({ hotspot, prompt }) {
  if (!hotspot) return '';
  const { x, y, w, h, pillPlace, cta } = hotspot;
  return `
    <button class="mission-hotspot" data-place="${pillPlace}"
      style="left: ${x}%; top: ${y}%; width: ${w}%; height: ${h}%">
      <span class="hotspot-prompt">
        <strong>${cta[lang]}</strong>
        <span>${prompt[lang]}</span>
      </span>
    </button>`;
}

function pinMarkup(tag, index) {
  return `
    <button class="mission-pin" data-pin="${tag.id}" data-place="${tag.place}"
      style="left: ${tag.x}%; top: ${tag.y}%">
      <b>${index + 1}</b><span>${tag.short[lang]}</span>
    </button>`;
}

function completionMarkup(lens, allDone) {
  const message = allDone
    ? text('全部 4 关通关', 'All 4 missions complete')
    : text('本关完成', 'Mission complete');
  return `
    <div class="mission-complete">
      <strong><span class="mission-check">✓</span> ${message}</strong>
      ${allDone ? '' : `<button data-next>${text('下一关', 'Next mission')} →</button>`}
      <button data-replay>${text('重玩本关', 'Replay')} ↺</button>
      <a href="${link(lens.link)}">${text('去主站试试', 'Try in atlas')} ↗</a>
    </div>`;
}

function intersects(first, second) {
  return (
    first.left < second.right &&
    first.right > second.left &&
    first.top < second.bottom &&
    first.bottom > second.top
  );
}

// Prefer the authored placement, but leave every numbered target reachable on small stages.
function clampPopover(stage, popover, pin, obstacles, compact = false) {
  const bounds = stage.getBoundingClientRect();
  // A long translation may not fit between three closely spaced pins at full height.
  popover.style.maxHeight = compact ? Math.floor(bounds.height * 0.38) + 'px' : '';
  const anchor = pin.getBoundingClientRect();
  const { width, height } = popover.getBoundingClientRect();
  const x = anchor.left + anchor.width / 2;
  const y = anchor.top + anchor.height / 2;
  const placements = {
    right: [x + 26, y - height / 2],
    left: [x - width - 26, y - height / 2],
    top: [x - width / 2, y - height - 26],
    'top-right': [x - 16, y - height - 26],
    bottom: [x - width / 2, y + 26],
  };
  const footer = stage.querySelector('.mission-complete');
  const bottom = footer ? footer.getBoundingClientRect().top : bounds.bottom;
  const [preferredX, preferredY] = placements[pin.dataset.place];
  const columns = [preferredX, bounds.left + 8, bounds.right - width - 8];
  const rows = [preferredY, bounds.top + 8, bottom - height - 8];
  for (const box of obstacles) {
    columns.push(box.left - width - 6, box.right + 6);
    rows.push(box.top - height - 6, box.bottom + 6);
  }
  // The nearest free rectangle must touch a boundary or align with the preferred position.
  let best;
  for (const column of columns) {
    const left = Math.max(bounds.left + 8, Math.min(column, bounds.right - width - 8));
    for (const row of rows) {
      const top = Math.max(bounds.top + 8, Math.min(row, bottom - height - 8));
      const rect = { left, top, right: left + width, bottom: top + height };
      const conflicts = obstacles.filter((box) => intersects(rect, box)).length;
      const distance = Math.hypot(left - preferredX, top - preferredY);
      const score = conflicts * bounds.width * 2 + distance;
      if (!best || score < best.score) best = { left, top, score };
    }
  }
  if (!compact && best.score >= bounds.width * 2) {
    return clampPopover(stage, popover, pin, obstacles, true);
  }
  popover.style.left = best.left - bounds.left + 'px';
  popover.style.top = best.top - bounds.top + 'px';
}

function bindMission(viewport, lens, advance, replay, nextMission) {
  const stage = viewport.querySelector('.demo-stage');
  const overlay = viewport.querySelector('.mission-overlay');
  const mobile = viewport.querySelector('.mission-mobile-card');
  let checkpoint;
  let selected;
  let notesVisible = true;

  function layout() {
    if (!checkpoint || !stage.isConnected) return;
    const narrow = stage.getBoundingClientRect().width <= 680;
    const pins = overlay.querySelector('.mission-pins');
    pins.hidden = !notesVisible;
    const buttons = [...pins.querySelectorAll('button')];
    const active = buttons.find((button) => button.dataset.pin === selected?.id);
    for (const button of buttons) {
      button.setAttribute('aria-expanded', button === active);
    }

    const footer = viewport.querySelector('.mission-complete');
    const popover = viewport.querySelector('.mission-popover');
    const description = mobile.querySelector('.mission-description');
    description.hidden = !narrow;
    if (footer) {
      const host = narrow ? mobile : overlay;
      if (footer.parentNode !== host) host.append(footer);
    }
    const showDetails = notesVisible && Boolean(active);
    popover.hidden = !showDetails;
    mobile.hidden = !narrow || (!showDetails && !footer && !checkpoint.hotspot);
    if (showDetails) {
      const host = narrow ? mobile : pins;
      host.append(popover);
      popover.style.maxHeight = '';
      popover.innerHTML = `
        <strong>${selected.short[lang]}</strong>
        <p>${selected.what[lang]}</p>
        <p>${selected.how[lang]}</p>`;
    }
    if (narrow || !notesVisible) return;

    const obstacles = buttons.map((button) => button.getBoundingClientRect());
    const prompt = overlay.querySelector('.hotspot-prompt');
    if (prompt) {
      obstacles.push(prompt.getBoundingClientRect(), prompt.parentNode.getBoundingClientRect());
    }
    if (showDetails) {
      clampPopover(stage, popover, active, obstacles);
      obstacles.push(popover.getBoundingClientRect());
    }
    // Keep badges at their exact coordinates even when adjacent titles cannot both fit.
    for (const button of buttons) {
      const label = button.querySelector('span');
      const box = label.getBoundingClientRect();
      const overlaps = obstacles.some((other, index) => {
        return buttons[index] !== button && intersects(box, other);
      });
      button.classList.toggle('compact', overlaps);
      if (!overlaps) obstacles.push(box);
    }
  }

  function render(value) {
    checkpoint = value;
    selected = value.tags.find((tag) => tag.defaultOpen);
    overlay.innerHTML = `
      ${hotspotMarkup(value)}
      <div class="mission-pins">
        ${value.tags.map(pinMarkup).join('')}
        <aside class="mission-popover" hidden></aside>
      </div>
      ${value.complete ? completionMarkup(lens, value.allDone) : ''}`;
    mobile.innerHTML = `<div class="mission-description">${value.prompt[lang]}</div>`;
    const hotspot = overlay.querySelector('.mission-hotspot');
    if (hotspot) {
      hotspot.setAttribute('aria-label', value.prompt[lang]);
      hotspot.onclick = advance;
    }
    for (const button of overlay.querySelectorAll('[data-pin]')) {
      const tag = value.tags.find((item) => item.id === button.dataset.pin);
      const badge = button.querySelector('b').textContent;
      button.setAttribute('aria-label', `${badge} · ${tag.short[lang]}`);
      button.onclick = () => {
        selected = selected === tag ? null : tag;
        layout();
      };
    }
    const next = overlay.querySelector('[data-next]');
    if (next) next.onclick = nextMission;
    const reset = overlay.querySelector('[data-replay]');
    if (reset) reset.onclick = replay;
    layout();
  }

  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  document.fonts.ready.then(layout);
  return {
    render,
    showNotes(visible) {
      notesVisible = visible;
      layout();
    },
  };
}

export function bindDemo(lens, { finishMission, nextMission, cinema }) {
  const viewport = main.querySelector('.demo-viewport');
  const video = viewport.querySelector('video');
  const notes = viewport.querySelector('.demo-notes');
  const cards = notes.querySelectorAll('.glass-callout');
  const slider = viewport.querySelector('input');
  const track = viewport.querySelector('.progress-track');
  const stepButtons = main.querySelectorAll('[data-step]');
  const noteButtons = main.querySelectorAll('[data-notes]');
  const playButtons = main.querySelectorAll('[data-play]');
  const modeButtons = main.querySelectorAll('[data-mode-btn]');
  const { stages } = lens.mission;
  const mission = bindMission(viewport, lens, advance, () => inspect(0), nextMission);
  let phases = lens.steps.map((step) => step.at);
  let stageIndex = 0;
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
    const current = guided ? stageIndex : phases.findLastIndex((start) => time >= start);
    if (highlightedStep === current) return;
    highlightedStep = current;
    stepButtons.forEach((button) => {
      const index = Number(button.dataset.step);
      button.setAttribute('aria-pressed', index === current);
      const badge = button.querySelector('[data-number]');
      if (!badge) return;
      const reached = guided && index < current;
      badge.textContent = reached ? '✓' : number(index);
      badge.classList.toggle('mission-check', reached);
      button.querySelector('[data-next-hint]').hidden = !guided || index !== current + 1;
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
      const time = mode === 'guided' ? stages[index + 1].at : phases[index + 1];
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
    const demo = Array.isArray(manifest)
      ? manifest.find((entry) => entry?.id === lens.id)
      : manifest?.demos?.[lens.id];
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
    stageIndex = index;
    const checkpoint = stages[index];
    seek(checkpoint.at);
    const allDone = checkpoint.complete && finishMission();
    mission.render({ ...checkpoint, allDone });
    updateProgress();
    syncSteps();
    updatePlayback();
    if (focusNext && document.activeElement === document.body) {
      viewport.querySelector('.mission-hotspot, .mission-pin')?.focus({ preventScroll: true });
    }
    focusNext = false;
  }

  function advance(event) {
    if (event?.detail === 0) focusNext = true;
    if (stages[stageIndex].complete) return inspect(0);
    if (reducedMotion.matches) return inspect(stageIndex + 1);
    const start = stages[stageIndex].at;
    const end = stages[stageIndex + 1].at;
    if (video.currentTime < start || video.currentTime > end - 0.15) seek(start);
    transitioning = true;
    play();
  }

  function checkProgress() {
    if (!video.isConnected) return;
    if (transitioning && (video.ended || video.currentTime >= stages[stageIndex + 1].at - 0.025)) {
      inspect(stageIndex + 1);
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
    if (stages[stageIndex].complete) return text('重玩本关', 'Replay');
    return text('执行下一步', 'Next step');
  }

  function updatePlayback() {
    cancelAnimationFrame(animation);
    if (!video.isConnected) return;
    if (!video.paused) animation = requestAnimationFrame(animateProgress);
    // A manually paused transition has no matching annotation frame yet.
    viewport.dataset.state = video.paused ? 'paused' : 'playing';
    viewport.toggleAttribute('data-transition', transitioning);
    const blocked = mode === 'auto' || transitioning;
    viewport.querySelector('.mission-overlay').inert = blocked;
    viewport.querySelector('.mission-mobile-card').inert = blocked;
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
    if (guided) inspect(stageIndex);
    else if (autoplay) play();
    updateTimeline();
    updatePlayback();
    syncSteps();
  }

  stepButtons.forEach((button) => {
    button.onclick = () => {
      const index = Number(button.dataset.step);
      if (mode === 'guided') {
        if (index === stageIndex + 1) advance();
        else inspect(index);
        return;
      }
      seek(phases[index]);
      syncSteps();
      play();
    };
  });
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
