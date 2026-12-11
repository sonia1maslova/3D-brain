import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoundEngine, SOUND_STORAGE_KEY } from '../src/sound-engine.js';

function fakeWindow() {
  const events = [];
  class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = 'running';
      this.sampleRate = 44100;
      this.destination = {};
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
    createStereoPanner() {
      const node = { pan: { value: 0 }, connect() {} };
      events.push({ kind: 'panner', node });
      return node;
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {},
      };
    }
    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect() {},
      };
    }
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { numberOfChannels: channels, length, getChannelData: () => data };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() { events.push({ kind: 'click' }); },
        stop() {},
      };
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: {
          setValueAtTime(freq) { events.push({ kind: 'osc', freq, type: osc.type }); },
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start() {},
        stop() {},
      };
      return osc;
    }
  }
  return { window: { AudioContext: FakeAudioContext }, events };
}

test('sound engine persists mute toggle and produces warm mid-range cortical, deep, and point-probe signatures', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const fake = fakeWindow();
  const engine = createSoundEngine({ window: fake.window, storage });
  assert.equal(engine.enabled, true);

  assert.equal(engine.playRegionSelect({ id: 5, hemisphere: 'left', isDeep: false, sizeRatio: 0.4 }), true);
  const corticalFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  const corticalClicks = fake.events.filter(e => e.kind === 'click');
  const leftPan = fake.events.find(e => e.kind === 'panner')?.node.pan.value;
  assert.ok(corticalFreqs.length >= 2);
  assert.ok(corticalClicks.length >= 1, 'Cortical tap includes a damped tactile micro-transient');
  assert.ok(corticalFreqs[0] >= 310 && corticalFreqs[0] <= 520, 'Cortical fundamental stays inside warm comfort pocket');
  assert.ok(leftPan < 0 && leftPan >= -0.25);

  fake.events.length = 0;
  const deepEngine = createSoundEngine({ window: fake.window, storage });
  assert.equal(deepEngine.playRegionSelect({ id: 109, hemisphere: 'right', isDeep: true, sizeRatio: 0.2 }), true);
  const deepFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  const rightPan = fake.events.find(e => e.kind === 'panner')?.node.pan.value;
  assert.ok(deepFreqs[0] < corticalFreqs[0], 'Subcortical sound uses a warmer deeper fundamental frequency');
  assert.ok(deepFreqs[0] >= 310, 'Subcortical sound stays above boomy low frequencies');
  assert.ok(rightPan > 0 && rightPan <= 0.25);

  fake.events.length = 0;
  const probeEngine = createSoundEngine({ window: fake.window, storage });
  assert.equal(probeEngine.playPointProbe({ hemisphere: 'left' }), true);
  const probeFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  assert.ok(
    probeFreqs[0] > corticalFreqs[0] && probeFreqs[0] < 750,
    'Point probe uses crisp non-piercing ceramic pin tone',
  );

  assert.equal(engine.toggle(), false);
  assert.equal(store.get(SOUND_STORAGE_KEY), '0');
  assert.equal(engine.playPointProbe({}), false);
});

test('sound engine degrades silently when AudioContext is unavailable', () => {
  const engine = createSoundEngine({ window: {}, storage: null });
  assert.equal(engine.playRegionSelect({}), false);
  assert.equal(engine.playPointProbe({}), false);
  assert.equal(engine.playNetworkGlow(1), false);
});
