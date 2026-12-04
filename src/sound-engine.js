export const SOUND_STORAGE_KEY = '3d-brain-sound-v1';

// Pentatonic-friendly museum ceramic frequencies (Hz) for cortical regions
const CORTICAL_SCALE = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33];
const DEEP_SCALE = [174.61, 196.0, 220.0, 246.94];
const NETWORK_ROOTS = [261.63, 293.66, 329.63, 349.23, 392.0, 440.0, 493.88];

function readSavedEnabled(storage) {
  try {
    const raw = storage?.getItem(SOUND_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch { /* Storage may be disabled on local HTML. */ }
  return true;
}

/**
 * Procedural Web Audio synthesizer for tactile spatial brain feedback.
 * Zero external audio assets; distinct sonic signatures for cortical regions,
 * deep subcortical nuclei, stereotactic point probes, and network activation.
 */
export function createSoundEngine({ window: win = globalThis.window, storage } = {}) {
  if (storage === undefined) {
    try { storage = win?.localStorage; } catch { storage = null; }
  }
  let enabled = readSavedEnabled(storage);
  let ctx = null;
  let lastPlayed = -Infinity;

  function ensureContext() {
    if (!enabled) return null;
    const AudioCtor = win?.AudioContext || win?.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      if (!ctx) ctx = new AudioCtor();
      if (ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
      return ctx;
    } catch {
      return null;
    }
  }

  function makeOutput(audio, pan = 0) {
    const master = audio.createGain();
    master.gain.value = 1;
    if (typeof audio.createStereoPanner === 'function' && pan !== 0) {
      const panner = audio.createStereoPanner();
      panner.pan.value = Math.max(-0.4, Math.min(0.4, pan));
      master.connect(panner);
      panner.connect(audio.destination);
    } else {
      master.connect(audio.destination);
    }
    return master;
  }

  function tone(audio, dest, { type = 'sine', freq = 440, endFreq = null, delay = 0, attack = 0.008, decay = 0.24, gain = 0.12, filterHz = null }) {
    const t0 = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const env = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + attack + decay * 0.7);
    }
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);

    if (filterHz && typeof audio.createBiquadFilter === 'function') {
      const filter = audio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterHz, t0);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(dest);
    osc.start(t0);
    osc.stop(t0 + attack + decay + 0.02);
  }

  function panFor(hemisphere) {
    return hemisphere === 'left' ? -0.22 : hemisphere === 'right' ? 0.22 : 0;
  }

  function throttle(ms = 35) {
    const now = performance.now();
    if (now - lastPlayed < ms) return false;
    lastPlayed = now;
    return true;
  }

  return {
    get enabled() { return enabled; },
    setEnabled(next) {
      enabled = Boolean(next);
      try { storage?.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0'); } catch {}
      if (enabled) this.playLensSwitch();
      return enabled;
    },
    toggle() { return this.setEnabled(!enabled); },

    /** Organic ceramic/glass resonance tailored to cortical vs deep subcortical structures. */
    playRegionSelect({ id = 1, hemisphere = null, isDeep = false, sizeRatio = 0.5 } = {}) {
      if (!throttle(40)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, panFor(hemisphere));
      const clampedSize = Math.max(0, Math.min(1, Number.isFinite(sizeRatio) ? sizeRatio : 0.5));
      if (isDeep) {
        // Deeper, hollow amber harmonic interval evoking subcortical depth reveal.
        const idx = Math.abs(Math.round(id)) % DEEP_SCALE.length;
        const root = DEEP_SCALE[idx] * (1.06 - clampedSize * 0.12);
        tone(audio, out, { type: 'sine', freq: root, attack: 0.014, decay: 0.42, gain: 0.14 });
        tone(audio, out, { type: 'sine', freq: root * 1.498, delay: 0.02, attack: 0.018, decay: 0.36, gain: 0.055 });
        tone(audio, out, { type: 'triangle', freq: root * 2.0, delay: 0.01, attack: 0.012, decay: 0.24, gain: 0.028, filterHz: 900 });
      } else {
        // Warm museum porcelain chime: larger regions sound slightly lower and fuller.
        const idx = Math.min(CORTICAL_SCALE.length - 1, Math.floor((1 - clampedSize) * (CORTICAL_SCALE.length - 0.01)));
        const root = CORTICAL_SCALE[idx] * (0.98 + (Math.abs(id) % 5) * 0.01);
        tone(audio, out, { type: 'sine', freq: root, attack: 0.007, decay: 0.26, gain: 0.115 });
        tone(audio, out, { type: 'triangle', freq: root * 1.5, attack: 0.006, decay: 0.18, gain: 0.036, filterHz: 1800 });
      }
      return true;
    },

    /** Crisp surgical stereotactic pin-drop ping with faint echo — distinct from region chimes. */
    playPointProbe({ hemisphere = null } = {}) {
      if (!throttle(35)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, panFor(hemisphere));
      tone(audio, out, { type: 'sine', freq: 1080, endFreq: 988, attack: 0.002, decay: 0.095, gain: 0.10 });
      tone(audio, out, { type: 'sine', freq: 1480, delay: 0.052, attack: 0.003, decay: 0.12, gain: 0.038 });
      return true;
    },

    /** Ascending soft 3-note triad representing a distributed brain network lighting up. */
    playNetworkGlow(networkIndex = 0) {
      if (!throttle(50)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      const root = NETWORK_ROOTS[Math.abs(Math.round(networkIndex)) % NETWORK_ROOTS.length];
      tone(audio, out, { type: 'sine', freq: root, delay: 0, attack: 0.01, decay: 0.22, gain: 0.075 });
      tone(audio, out, { type: 'sine', freq: root * 1.25, delay: 0.045, attack: 0.01, decay: 0.24, gain: 0.068 });
      tone(audio, out, { type: 'sine', freq: root * 1.5, delay: 0.09, attack: 0.012, decay: 0.30, gain: 0.062 });
      return true;
    },

    /** Warm open chord swell for activating functional heatmap decoding. */
    playHeatmapActivate() {
      if (!throttle(60)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      tone(audio, out, { type: 'sine', freq: 246.94, delay: 0, attack: 0.025, decay: 0.34, gain: 0.08 });
      tone(audio, out, { type: 'sine', freq: 369.99, delay: 0.02, attack: 0.025, decay: 0.32, gain: 0.055 });
      tone(audio, out, { type: 'triangle', freq: 493.88, delay: 0.04, attack: 0.02, decay: 0.28, gain: 0.025, filterHz: 1600 });
      return true;
    },

    /** Subtle damped tactile glass tick for switching top-level lenses. */
    playLensSwitch() {
      if (!throttle(25)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      tone(audio, out, { type: 'sine', freq: 520, endFreq: 420, attack: 0.003, decay: 0.045, gain: 0.055 });
      return true;
    },

    /** Gentle airy slide tone for opening/closing voxel slices or separating hemispheres. */
    playDrawerToggle(opening = true) {
      if (!throttle(35)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      tone(audio, out, {
        type: 'sine',
        freq: opening ? 330 : 415,
        endFreq: opening ? 415 : 330,
        attack: 0.008,
        decay: 0.11,
        gain: 0.055
      });
      return true;
    },

    /** Bright cheerful ascending double-chime for lighting up the cute jelly star. */
    playStarChime() {
      if (!throttle(40)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      tone(audio, out, { type: 'sine', freq: 880, attack: 0.006, decay: 0.16, gain: 0.085 });
      tone(audio, out, { type: 'sine', freq: 1318.5, delay: 0.065, attack: 0.006, decay: 0.24, gain: 0.09 });
      tone(audio, out, { type: 'triangle', freq: 1760, delay: 0.11, attack: 0.008, decay: 0.18, gain: 0.032, filterHz: 3200 });
      return true;
    }
  };
}
