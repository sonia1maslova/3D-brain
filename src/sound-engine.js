export const SOUND_STORAGE_KEY = '3d-brain-sound-v1';

// Unified G-major / E-minor pentatonic comfort pocket (Hz): zero semitones, zero shrill highs.
const CORTICAL_COMFORT_SCALE = [392.0, 440.0, 493.88];
const DEEP_ANCHOR_HZ = 329.63;
const NETWORK_PAIRS = [
  [329.63, 440.0],
  [392.0, 493.88],
  [329.63, 392.0],
  [392.0, 440.0],
];
const PROBE_START_HZ = 587.33;
const PROBE_END_HZ = 493.88;
const ENVELOPE_FLOOR = 0.0001;

function readSavedEnabled(storage) {
  try {
    const raw = storage?.getItem(SOUND_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch { /* Storage may be disabled on local HTML. */ }
  return true;
}

function createNoiseClickBuffer(audio) {
  if (typeof audio.createBuffer !== 'function' || typeof audio.createBufferSource !== 'function') {
    return null;
  }
  const sampleRate = Number.isFinite(audio.sampleRate) && audio.sampleRate > 0
    ? audio.sampleRate
    : 44100;
  const length = Math.max(64, Math.round(sampleRate * 0.016));
  const buffer = audio.createBuffer(1, length, sampleRate);
  const channel = buffer.getChannelData(0);
  let seed = 0x5f3759df;
  for (let i = 0; i < length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    const shape = Math.pow(1 - i / length, 2.6);
    channel[i] = white * shape;
  }
  return buffer;
}

/**
 * Procedural Web Audio synthesizer — "Warm Porcelain-Kalimba" (S4).
 * Zero external audio assets; soft damped ceramic-wood micro-transient + narrow mid-range
 * body locked inside 310–520 Hz for fatigue-free spatial feedback.
 */
export function createSoundEngine({ window: win = globalThis.window, storage } = {}) {
  if (storage === undefined) {
    try { storage = win?.localStorage; } catch { storage = null; }
  }
  let enabled = readSavedEnabled(storage);
  let ctx = null;
  let masterBus = null;
  let clickBuffer = null;
  let lastPlayed = -Infinity;
  let lastCorticalTime = -Infinity;
  let lastCorticalIdx = 1;

  function ensureContext() {
    if (!enabled) return null;
    const AudioCtor = win?.AudioContext || win?.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      if (!ctx) {
        ctx = new AudioCtor();
        masterBus = null;
        clickBuffer = null;
      }
      if (ctx.state === 'suspended') ctx.resume?.().catch?.(() => {});
      if (!masterBus) {
        const gainNode = ctx.createGain();
        gainNode.gain.value = 0.85;
        if (typeof ctx.createDynamicsCompressor === 'function') {
          const comp = ctx.createDynamicsCompressor();
          if (comp.threshold) comp.threshold.value = -14;
          if (comp.knee) comp.knee.value = 12;
          if (comp.ratio) comp.ratio.value = 4;
          if (comp.attack) comp.attack.value = 0.003;
          if (comp.release) comp.release.value = 0.08;
          gainNode.connect(comp);
          comp.connect(ctx.destination);
        } else {
          gainNode.connect(ctx.destination);
        }
        masterBus = gainNode;
      }
      if (!clickBuffer) {
        clickBuffer = createNoiseClickBuffer(ctx);
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function makeOutput(audio, pan = 0) {
    const dest = masterBus || audio.destination;
    const channel = audio.createGain();
    channel.gain.value = 1;
    if (typeof audio.createStereoPanner === 'function' && pan !== 0) {
      const panner = audio.createStereoPanner();
      panner.pan.value = Math.max(-0.25, Math.min(0.25, pan));
      channel.connect(panner);
      panner.connect(dest);
    } else {
      channel.connect(dest);
    }
    return channel;
  }

  function clickTransient(audio, dest, { delay = 0, bandHz = 1150, q = 1.5, duration = 0.012, gain = 0.028 }) {
    if (!clickBuffer || typeof audio.createBufferSource !== 'function') return;
    const t0 = audio.currentTime + delay;
    const src = audio.createBufferSource();
    src.buffer = clickBuffer;
    const env = audio.createGain();
    const attack = Math.min(0.002, duration * 0.25);
    env.gain.setValueAtTime(ENVELOPE_FLOOR, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(ENVELOPE_FLOOR, t0 + duration);
    if (typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.linearRampToValueAtTime(0, t0 + duration + 0.003);
    }
    if (typeof audio.createBiquadFilter === 'function') {
      const filter = audio.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(bandHz, t0);
      if (filter.Q && typeof filter.Q.setValueAtTime === 'function') {
        filter.Q.setValueAtTime(q, t0);
      }
      src.connect(filter);
      filter.connect(env);
    } else {
      src.connect(env);
    }
    env.connect(dest);
    src.start(t0);
    src.stop(t0 + duration + 0.006);
  }

  function tone(audio, dest, {
    freq = 440,
    endFreq = null,
    glideDuration = null,
    delay = 0,
    attack = 0.0035,
    decay = 0.052,
    gain = 0.068,
    filterHz = null,
  }) {
    const t0 = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const env = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq && endFreq !== freq) {
      const glideEnd = t0 + (glideDuration ?? attack + decay * 0.65);
      osc.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), glideEnd);
    }
    env.gain.setValueAtTime(ENVELOPE_FLOOR, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(ENVELOPE_FLOOR, t0 + attack + decay);
    env.gain.linearRampToValueAtTime(0, t0 + attack + decay + 0.004);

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
    osc.stop(t0 + attack + decay + 0.01);
  }

  function panFor(hemisphere) {
    return hemisphere === 'left' ? -0.14 : hemisphere === 'right' ? 0.14 : 0;
  }

  function throttle(ms = 35) {
    const now = performance.now();
    if (now - lastPlayed < ms) return false;
    lastPlayed = now;
    return true;
  }

  function pickCorticalIndex(sizeRatio) {
    const clampedSize = Math.max(0, Math.min(1, Number.isFinite(sizeRatio) ? sizeRatio : 0.5));
    let targetIdx = Math.min(
      CORTICAL_COMFORT_SCALE.length - 1,
      Math.floor((1 - clampedSize) * (CORTICAL_COMFORT_SCALE.length - 0.001)),
    );
    const now = performance.now();
    if (now - lastCorticalTime < 600) {
      if (targetIdx > lastCorticalIdx + 1) targetIdx = lastCorticalIdx + 1;
      if (targetIdx < lastCorticalIdx - 1) targetIdx = lastCorticalIdx - 1;
    }
    lastCorticalTime = now;
    lastCorticalIdx = targetIdx;
    return targetIdx;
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

    /** Warm damped porcelain-wood tap locked inside 310–520 Hz comfort pocket. */
    playRegionSelect({ id = 1, hemisphere = null, isDeep = false, sizeRatio = 0.5 } = {}) {
      if (!throttle(40)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, panFor(hemisphere));
      const cleanId = Math.abs(Math.round(Number(id) || 0));

      if (isDeep) {
        // Warmer hollow wood-ceramic tap for subcortical nuclei — never boomy.
        clickTransient(audio, out, {
          bandHz: 780 + (cleanId % 3) * 55,
          q: 1.4,
          duration: 0.014,
          gain: 0.028,
        });
        tone(audio, out, {
          freq: DEEP_ANCHOR_HZ,
          attack: 0.005,
          decay: 0.064,
          gain: 0.082,
          filterHz: 1100,
        });
        tone(audio, out, {
          freq: DEEP_ANCHOR_HZ * 1.5,
          attack: 0.006,
          decay: 0.032,
          gain: 0.014,
          filterHz: 1150,
        });
      } else {
        const idx = pickCorticalIndex(sizeRatio);
        const root = CORTICAL_COMFORT_SCALE[idx];
        clickTransient(audio, out, {
          bandHz: 1120 + (cleanId % 4) * 75,
          q: 1.5,
          duration: 0.012,
          gain: 0.032,
        });
        tone(audio, out, {
          freq: root,
          endFreq: root * 0.988,
          glideDuration: 0.014,
          attack: 0.0035,
          decay: 0.048,
          gain: 0.072,
          filterHz: 1350,
        });
        tone(audio, out, {
          freq: root * 2.0,
          attack: 0.003,
          decay: 0.02,
          gain: 0.011,
          filterHz: 1400,
        });
      }
      return true;
    },

    /** Crisp velvety ceramic stylus pin-drop (non-piercing D5 → B4). */
    playPointProbe({ hemisphere = null } = {}) {
      if (!throttle(38)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, panFor(hemisphere));
      clickTransient(audio, out, { bandHz: 1480, q: 1.9, duration: 0.01, gain: 0.036 });
      tone(audio, out, {
        freq: PROBE_START_HZ,
        endFreq: PROBE_END_HZ,
        glideDuration: 0.028,
        attack: 0.0025,
        decay: 0.044,
        gain: 0.062,
        filterHz: 1450,
      });
      tone(audio, out, {
        freq: PROBE_START_HZ,
        attack: 0.0025,
        decay: 0.018,
        gain: 0.012,
        filterHz: 1450,
      });
      return true;
    },

    /** Soft velvety 2-note kalimba whisper for lighting up a network or anatomical division. */
    playNetworkGlow(networkIndex = 0) {
      if (!throttle(55)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      const pair = NETWORK_PAIRS[Math.abs(Math.round(Number(networkIndex) || 0)) % NETWORK_PAIRS.length];
      clickTransient(audio, out, { bandHz: 950, q: 1.4, duration: 0.01, gain: 0.016 });
      tone(audio, out, {
        freq: pair[0],
        delay: 0,
        attack: 0.008,
        decay: 0.078,
        gain: 0.056,
        filterHz: 1300,
      });
      tone(audio, out, {
        freq: pair[1],
        delay: 0.042,
        attack: 0.009,
        decay: 0.095,
        gain: 0.052,
        filterHz: 1350,
      });
      tone(audio, out, {
        freq: pair[1] * 2.0,
        delay: 0.042,
        attack: 0.008,
        decay: 0.026,
        gain: 0.007,
        filterHz: 1400,
      });
      return true;
    },

    /** Calm open-5th warm swell for activating functional heatmap decoding. */
    playHeatmapActivate() {
      if (!throttle(60)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      tone(audio, out, {
        freq: DEEP_ANCHOR_HZ,
        delay: 0,
        attack: 0.014,
        decay: 0.11,
        gain: 0.054,
        filterHz: 1200,
      });
      tone(audio, out, {
        freq: 493.88,
        delay: 0.028,
        attack: 0.016,
        decay: 0.12,
        gain: 0.044,
        filterHz: 1250,
      });
      return true;
    },

    /** Whisper-quiet matte porcelain detent tick for switches, segmented controls, and lenses. */
    playLensSwitch() {
      if (!throttle(28)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      clickTransient(audio, out, { bandHz: 1250, q: 1.6, duration: 0.01, gain: 0.024 });
      tone(audio, out, {
        freq: 440.0,
        endFreq: 392.0,
        glideDuration: 0.02,
        attack: 0.0025,
        decay: 0.024,
        gain: 0.036,
        filterHz: 1300,
      });
      return true;
    },

    /** Soft damped ceramic latch for slices drawer, explode preset, and collapsible accordions. */
    playDrawerToggle(opening = true) {
      if (!throttle(35)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      clickTransient(audio, out, {
        bandHz: opening ? 1100 : 880,
        q: 1.5,
        duration: 0.012,
        gain: 0.024,
      });
      tone(audio, out, {
        freq: opening ? 392.0 : 440.0,
        endFreq: opening ? 440.0 : 392.0,
        glideDuration: 0.034,
        attack: 0.004,
        decay: 0.046,
        gain: 0.04,
        filterHz: 1250,
      });
      return true;
    },

    /** Warm celebratory marimba double-tap (A4 → D5) for lighting up the cute jelly star. */
    playStarChime() {
      if (!throttle(45)) return false;
      const audio = ensureContext();
      if (!audio) return false;
      const out = makeOutput(audio, 0);
      clickTransient(audio, out, { delay: 0, bandHz: 1100, q: 1.5, duration: 0.01, gain: 0.02 });
      tone(audio, out, {
        freq: 440.0,
        delay: 0,
        attack: 0.0035,
        decay: 0.072,
        gain: 0.058,
        filterHz: 1350,
      });
      clickTransient(audio, out, { delay: 0.052, bandHz: 1320, q: 1.5, duration: 0.01, gain: 0.02 });
      tone(audio, out, {
        freq: 587.33,
        delay: 0.052,
        attack: 0.0035,
        decay: 0.105,
        gain: 0.06,
        filterHz: 1400,
      });
      tone(audio, out, {
        freq: 1174.66,
        delay: 0.052,
        attack: 0.003,
        decay: 0.022,
        gain: 0.008,
        filterHz: 1500,
      });
      return true;
    },
  };
}
