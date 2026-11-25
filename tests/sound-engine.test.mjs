import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoundEngine, SOUND_STORAGE_KEY } from '../src/sound-engine.js';

function fakeWindow() {
  const events = [];
  class FakeAudioContext {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createGain() {
      return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createStereoPanner() {
      const node = { pan: { value: 0 }, connect() {} };
      events.push({ kind: 'panner', node });
      return node;
    }
    createBiquadFilter() { return { type: 'lowpass', frequency: { setValueAtTime() {} }, connect() {} }; }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: {
          setValueAtTime(freq) { events.push({ kind: 'osc', freq }); },
          exponentialRampToValueAtTime() {}
        },
        connect() {}, start() {}, stop() {}
      };
      return osc;
    }
  }
  return { window: { AudioContext: FakeAudioContext }, events };
}

test('sound engine persists mute toggle and produces distinct cortical, deep, and point-probe signatures', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const fake = fakeWindow();
  const engine = createSoundEngine({ window: fake.window, storage });
  assert.equal(engine.enabled, true);

  assert.equal(engine.playRegionSelect({ id: 5, hemisphere: 'left', isDeep: false, sizeRatio: 0.4 }), true);
  const corticalFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  const leftPan = fake.events.find(e => e.kind === 'panner')?.node.pan.value;
  assert.ok(corticalFreqs.length >= 2);
  assert.ok(leftPan < 0);

  fake.events.length = 0;
  // Bypass throttle with fresh engine instance reading same storage
  const deepEngine = createSoundEngine({ window: fake.window, storage });
  assert.equal(deepEngine.playRegionSelect({ id: 109, hemisphere: 'right', isDeep: true, sizeRatio: 0.2 }), true);
  const deepFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  const rightPan = fake.events.find(e => e.kind === 'panner')?.node.pan.value;
  assert.ok(deepFreqs[0] < corticalFreqs[0], 'Subcortical sound uses a deeper fundamental frequency');
  assert.ok(rightPan > 0);

  fake.events.length = 0;
  const probeEngine = createSoundEngine({ window: fake.window, storage });
  assert.equal(probeEngine.playPointProbe({ hemisphere: 'left' }), true);
  const probeFreqs = fake.events.filter(e => e.kind === 'osc').map(e => e.freq);
  assert.ok(probeFreqs[0] > 900, 'Point probe uses crisp high-frequency pin-drop ping');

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
