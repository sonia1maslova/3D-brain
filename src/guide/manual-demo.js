import { lang, link, main, number, text } from './guide-page.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const timingManifest = fetch('./guide-assets/manual-demos-manifest.json')
  .then((response) => (response.ok ? response.json() : null))
  .catch(() => null);

function playerButtons() {
  return `
    <button data-play>${text('播放', 'Play')}</button>
    <button data-notes aria-pressed="true">${text('说明卡', 'Notes')}</button>`;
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
      <div class="demo-viewport">
        <video class="demo-video" ${reducedMotion.matches ? '' : 'autoplay'} loop muted
          playsinline preload="metadata" poster="${lens.poster}" src="${lens.video}"
          aria-label="${lens.heading[lang]}"></video>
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

function bindCinema(video, viewport, play) {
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
  video.onclick = openCinema;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => {
    movePlayer(frame, null);
    enlarge.focus({ preventScroll: true });
  };
}

export function bindDemo(lens) {
  const viewport = main.querySelector('.demo-viewport');
  const video = viewport.querySelector('video');
  const notes = viewport.querySelector('.demo-notes');
  const cards = notes.querySelectorAll('.glass-callout');
  const slider = viewport.querySelector('input');
  const track = viewport.querySelector('.progress-track');
  const stepButtons = main.querySelectorAll('[data-step]');
  const noteButtons = main.querySelectorAll('[data-notes]');
  const playButtons = main.querySelectorAll('[data-play]');
  let phases = lens.steps.map((step) => step.at);
  let activeIndex = -1;
  let pendingStep = null;

  function updateProgress() {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    slider.value = video.currentTime;
    track.style.setProperty('--played', (100 * video.currentTime) / video.duration + '%');
  }

  function sync() {
    updateProgress();
    const time = pendingStep === null ? video.currentTime : phases[pendingStep];
    const index = phases.filter((start) => time >= start).length - 1;
    if (index === activeIndex) return;
    activeIndex = index;
    stepButtons.forEach((button) => {
      button.setAttribute('aria-pressed', Number(button.dataset.step) === index);
    });
    cards.forEach((card, position) => {
      card.setAttribute('aria-hidden', position !== index);
    });
  }

  function updateTimeline() {
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    slider.disabled = false;
    slider.max = video.duration;
    track.querySelectorAll('i').forEach((tick, index) => {
      tick.style.left = (100 * phases[index + 1]) / video.duration + '%';
    });
    if (pendingStep !== null) {
      video.currentTime = phases[pendingStep];
      pendingStep = null;
    }
    sync();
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

  // timeupdate is sufficient for notes but can be several frames apart on an 8 s clip.
  let animation;
  function animateProgress() {
    if (video.paused || !video.isConnected) return;
    updateProgress();
    animation = requestAnimationFrame(animateProgress);
  }

  function updatePlayback() {
    cancelAnimationFrame(animation);
    if (video.error) return;
    if (!video.paused) animateProgress();
    const label = video.paused ? text('播放', 'Play') : text('暂停', 'Pause');
    playButtons.forEach((button) => {
      button.textContent = label;
    });
  }

  function play() {
    video.play().catch(updatePlayback);
  }

  stepButtons.forEach((button) => {
    button.onclick = () => {
      const index = Number(button.dataset.step);
      if (video.readyState) video.currentTime = phases[index];
      else pendingStep = index;
      sync();
      if (!reducedMotion.matches && !video.error) play();
    };
  });
  playButtons.forEach((button) => {
    button.onclick = () => {
      if (video.paused) play();
      else video.pause();
    };
  });
  noteButtons.forEach((button) => {
    button.onclick = () => {
      notes.hidden = !notes.hidden;
      noteButtons.forEach((item) => item.setAttribute('aria-pressed', !notes.hidden));
    };
  });
  slider.oninput = () => {
    video.currentTime = slider.valueAsNumber;
    sync();
  };
  video.onplay = updatePlayback;
  video.onpause = updatePlayback;
  video.ontimeupdate = sync;
  video.onloadedmetadata = updateTimeline;
  video.onerror = () => {
    playButtons.forEach((button) => {
      button.disabled = true;
      button.textContent = text('视频不可用', 'Unavailable');
    });
  };
  bindCinema(video, viewport, play);
  updateTimeline();
  updatePlayback();
  sync();
}
