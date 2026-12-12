import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  SIMLI_CHUNK_SAMPLES,
  SIMLI_SAMPLE_RATE,
  createSilencePcm16Bytes,
  hasAnySimliSession,
  int16ToPcmBytes,
  normalizeAvatarProvider,
} from '../public/uc3-simli-helpers.mjs';
import { createSimliBridge } from '../public/uc3-simli-bridge.mjs';
import {
  isHandoffInvokingMessage,
  shouldPrewarmSarahForAgentTranscript,
} from '../public/uc3-tavus-helpers.mjs';

test('normalizeAvatarProvider handles explicit providers and legacy useAvatar boolean', () => {
  assert.equal(normalizeAvatarProvider('simli', false), 'simli');
  assert.equal(normalizeAvatarProvider('TAVUS', false), 'tavus');
  assert.equal(normalizeAvatarProvider('none', true), 'none');
  assert.equal(normalizeAvatarProvider(null, true), 'tavus');
  assert.equal(normalizeAvatarProvider(undefined, false), 'none');
});

test('int16ToPcmBytes, createSilencePcm16Bytes, and hasAnySimliSession work accurately', () => {
  assert.equal(int16ToPcmBytes(null).length, 0);
  assert.equal(int16ToPcmBytes(new Int16Array(0)).length, 0);

  const pcm = Int16Array.from([0x0102, -1]);
  const bytes = int16ToPcmBytes(pcm);
  assert.deepEqual([...bytes], [0x02, 0x01, 0xff, 0xff]);

  const silence = createSilencePcm16Bytes(SIMLI_SAMPLE_RATE, 100);
  assert.equal(silence.length, 3200);
  assert.equal(silence.every(b => b === 0), true);

  assert.equal(hasAnySimliSession({ sessions: { liam: { sessionToken: 'tok-1' }, sarah: null } }), true);
  assert.equal(hasAnySimliSession({ sessions: { liam: null, sarah: { sessionToken: 'tok-2' } } }), true);
  assert.equal(hasAnySimliSession({ sessions: { liam: null, sarah: null } }), false);
  assert.equal(hasAnySimliSession(null), false);
});

function createMockMediaElement() {
  const listeners = new Map();
  return {
    muted: true,
    autoplay: true,
    playsInline: true,
    srcObject: null,
    playCalls: 0,
    play() {
      this.playCalls += 1;
      return Promise.resolve();
    },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    emit(name) {
      listeners.get(name)?.forEach(fn => fn());
    },
  };
}

test('createSimliBridge supports Liam-only start, on-demand Sarah handoff, stopping Liam, fallback, and dispose', async () => {
  const createdWorkletOpts = [];
  const workletPosts = [];
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;

  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor(_ctx, _name, options) {
      createdWorkletOpts.push(options);
      this.port = {
        onmessage: null,
        postMessage(msg) {
          workletPosts.push(msg);
        },
      };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };

  const simliClients = [];
  class MockSimliClient {
    constructor(sessionToken, videoEl, audioEl, iceServers, logLevel, transport) {
      this.sessionToken = sessionToken;
      this.videoEl = videoEl;
      this.audioEl = audioEl;
      this.iceServers = iceServers;
      this.logLevel = logLevel;
      this.transport = transport;
      this.handlers = new Map();
      this.sentAudio = [];
      this.clearBufferCount = 0;
      this.stopCount = 0;
      this.audioContextClosed = false;
      this.audioContext = {
        close: async () => {
          this.audioContextClosed = true;
        },
      };
      simliClients.push(this);
    }
    on(ev, cb) {
      if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
      this.handlers.get(ev).add(cb);
    }
    emit(ev, ...args) {
      this.handlers.get(ev)?.forEach(cb => cb(...args));
    }
    async start() {
      this.audioEl.srcObject = { id: `${this.sessionToken}-audio-stream` };
      this.audioEl.emit('canplay');
      this.emit('start');
    }
    async stop() {
      this.stopCount += 1;
    }
    sendAudioData(bytes) {
      this.sentAudio.push(bytes);
    }
    ClearBuffer() {
      this.clearBufferCount += 1;
    }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: {
      modules: [],
      async addModule(url) {
        this.modules.push(url);
      },
    },
    createGain() {
      return { gain: { value: 1 }, connect() {}, disconnect() {} };
    },
  };

  const videos = { liam: createMockMediaElement(), sarah: createMockMediaElement() };
  const audios = { liam: createMockMediaElement(), sarah: createMockMediaElement() };
  const sessionAudioEl = { muted: false };
  let sourceConnectCount = 0;
  let sourceDisconnectCount = 0;
  const mockAgentSource = {
    connect() { sourceConnectCount += 1; },
    disconnect() { sourceDisconnectCount += 1; },
  };
  const displaySwitches = [];
  const timeline = [];

  try {
    // 1. Start with Liam ONLY (Sarah initially null -> unavailable)
    const bridge = await createSimliBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { sessionToken: 'tok-liam', faceId: 'face-liam' },
        sarah: null,
      },
      videos,
      audios,
      sessionAudioElement: sessionAudioEl,
      syncMode: 'locked',
      connectTimeoutMs: 50,
      loadSdk: async () => ({ SimliClient: MockSimliClient, LogLevel: { WARN: 2 } }),
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
      onDisplaySwitched: (from, to) => displaySwitches.push([from, to]),
    });

    await new Promise(resolve => setTimeout(resolve, 20));

    assert.equal(mockAudioContext.audioWorklet.modules[0], './uc3-pcm-worklet.js');
    assert.deepEqual(createdWorkletOpts[0], {
      processorOptions: {
        targetSampleRate: SIMLI_SAMPLE_RATE,
        chunkSamples: SIMLI_CHUNK_SAMPLES,
      },
    });
    assert.equal(simliClients.length, 1);
    const liamClient = simliClients[0];
    assert.equal(liamClient.transport, 'livekit');
    assert.equal(liamClient.iceServers, null);

    let state = bridge.getState();
    assert.equal(state.slots.liam, 'ready');
    assert.equal(state.slots.sarah, 'unavailable');
    assert.equal(state.hasAudio.liam, true);

    // 2. Attach agent audio source & test locked vs low-latency
    bridge.syncAgentSource(mockAgentSource);
    assert.equal(sourceConnectCount, 1);
    assert.equal(sessionAudioEl.muted, true);
    assert.equal(audios.liam.muted, false);
    assert.equal(videos.liam.muted, true);

    bridge.setSyncMode('low-latency');
    assert.equal(sessionAudioEl.muted, false);
    assert.equal(audios.liam.muted, true);

    bridge.setSyncMode('locked');
    assert.equal(sessionAudioEl.muted, true);
    assert.equal(audios.liam.muted, false);

    // 3. Stream speech chunks, silence tail, and interrupt
    bridge.setUltravoxStatus('speaking');
    const pcmChunk = new Int16Array(SIMLI_CHUNK_SAMPLES).fill(1000);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: new Int16Array(SIMLI_CHUNK_SAMPLES).buffer, rms: 0.0001 } });
    assert.equal(liamClient.sentAudio.length, 0);

    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    assert.equal(liamClient.sentAudio.length, 1);
    assert.equal(liamClient.sentAudio[0].length, SIMLI_CHUNK_SAMPLES * 2);

    bridge.setUltravoxStatus('listening');
    assert.equal(liamClient.sentAudio.length, 2);
    assert.equal(liamClient.sentAudio[1].length, 3200);

    bridge.setUltravoxStatus('speaking');
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    bridge.interrupt();
    assert.equal(liamClient.clearBufferCount, 1);
    assert.deepEqual(workletPosts.at(-1), { type: 'reset' });

    // 4. On-demand Sarah start during handoff + graceful switch + stop Liam
    bridge.startCharacter('sarah', { sessionToken: 'tok-sarah', faceId: 'face-sarah' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(simliClients.length, 2);
    const sarahClient = simliClients[1];
    assert.equal(bridge.getState().slots.sarah, 'ready');

    bridge.setActiveCharacter('sarah', { graceful: true, drainMs: 25 });
    assert.equal(bridge.getState().pcmCharacter, 'sarah');
    assert.equal(bridge.getState().activeCharacter, 'liam');
    assert.deepEqual(displaySwitches, []);

    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(bridge.getState().activeCharacter, 'sarah');
    assert.deepEqual(displaySwitches, [['liam', 'sarah']]);

    await bridge.stopCharacter('liam');
    assert.equal(liamClient.stopCount, 1);
    assert.equal(liamClient.audioContextClosed, true);
    assert.equal(bridge.getState().slots.liam, 'ended');
    assert.equal(bridge.getState().slots.sarah, 'ready');

    // Sarah receives subsequent PCM chunks cleanly while Liam is stopped
    bridge.setUltravoxStatus('speaking');
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    assert.equal(sarahClient.sentAudio.length, 1);

    // 5. Dispose cleans up Sarah & audio
    await bridge.dispose();
    assert.equal(sessionAudioEl.muted, false);
    assert.equal(sourceDisconnectCount, 1);
    assert.equal(sarahClient.stopCount, 1);
    assert.equal(sarahClient.audioContextClosed, true);
    assert.equal(videos.sarah.srcObject, null);
    assert.equal(audios.sarah.srcObject, null);
    assert.ok(timeline.some(([ev]) => ev === 'simli_slot_ready'));
  } finally {
    globalThis.AudioWorkletNode = origAudioWorkletNode;
  }
});

test('static contracts: Simli/Tavus checkboxes, no browser API key input, call audio elements, no lead leakage, and lazy bridge APIs', async () => {
  const [indexHtml, callHtml, leadsSrc, simliBridgeSrc, tavusBridgeSrc, sessionSrc, callSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-call.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-leads.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-simli-bridge.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-tavus-bridge.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-session.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-call.mjs', import.meta.url), 'utf8'),
  ]);

  assert.match(indexHtml, /name="useAvatarMode"/);
  assert.match(indexHtml, /name="uc3AvatarEngine"[^>]*value="simli"/);
  assert.match(indexHtml, /name="uc3AvatarEngine"[^>]*value="tavus"/);
  assert.doesNotMatch(indexHtml, /simliApiKey|avatarProvider/);

  assert.match(callHtml, /id="avatar-audio-liam"/);
  assert.match(callHtml, /id="avatar-audio-sarah"/);
  assert.match(callHtml, /id="character-switch-btn"[^>]*hidden/);

  assert.doesNotMatch(leadsSrc, /useTavusAvatar|useSimliAvatar|useAvatarMode|uc3AvatarEngine|avatarProvider|simli/i);

  assert.match(simliBridgeSrc, /https:\/\/esm\.sh\/simli-client@3\.2\.0/);
  assert.match(simliBridgeSrc, /startCharacter\(/);
  assert.match(simliBridgeSrc, /stopCharacter\(/);
  assert.match(simliBridgeSrc, /ClearBuffer\(\)/);

  assert.match(tavusBridgeSrc, /startCharacter\(/);
  assert.match(tavusBridgeSrc, /stopCharacter\(/);

  assert.match(sessionSrc, /'invoking_tool'/);
  assert.match(callSrc, /prewarm_invoking_tool/);
  assert.match(callSrc, /prewarm_transcript/);
  assert.match(callSrc, /SARAH_PREWARM_TTL_MS/);
});

test('predictive Sarah prewarm matchers detect handoff cues without false positives', () => {
  assert.equal(
    shouldPrewarmSarahForAgentTranscript(
      'Let me bring in Sarah, our commercial display specialist, who can walk you through the exact technical specs right now.'
    ),
    true
  );
  assert.equal(
    shouldPrewarmSarahForAgentTranscript("I'll connect you with Sarah now."),
    true
  );
  assert.equal(
    shouldPrewarmSarahForAgentTranscript('Let me bring in our commercial display specialist.'),
    true
  );
  assert.equal(
    shouldPrewarmSarahForAgentTranscript("Hi James, I'm Liam, LG's AI assistant."),
    false
  );
  assert.equal(
    shouldPrewarmSarahForAgentTranscript('The 55XS4P has 4,000 nits brightness for shop windows.'),
    false
  );

  assert.equal(isHandoffInvokingMessage({ type: 'invoking_tool', toolName: 'hand_off' }), true);
  assert.equal(isHandoffInvokingMessage({ type: 'invoking_tool', toolName: 'handOff' }), true);
  assert.equal(isHandoffInvokingMessage({ type: 'tool_used', toolName: 'hand_off' }), false);
  assert.equal(isHandoffInvokingMessage({ type: 'invoking_tool', toolName: 'queryCorpus' }), false);
});

test('createSimliBridge flushes silence tail on speaking->disconnecting and skips ClearBuffer on graceful dispose', async () => {
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };

  const simliClients = [];
  class MockSimliClient {
    constructor(sessionToken, videoEl, audioEl) {
      this.sessionToken = sessionToken;
      this.videoEl = videoEl;
      this.audioEl = audioEl;
      this.handlers = new Map();
      this.sentAudio = [];
      this.clearBufferCount = 0;
      this.stopCount = 0;
      this.audioContext = { close: async () => {} };
      simliClients.push(this);
    }
    on(ev, cb) {
      if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
      this.handlers.get(ev).add(cb);
    }
    emit(ev, ...args) {
      this.handlers.get(ev)?.forEach(cb => cb(...args));
    }
    async start() {
      this.audioEl.srcObject = { id: `${this.sessionToken}-audio` };
      this.audioEl.emit('canplay');
      this.emit('start');
    }
    async stop() { this.stopCount += 1; }
    sendAudioData(bytes) { this.sentAudio.push(bytes); }
    ClearBuffer() { this.clearBufferCount += 1; }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: { async addModule() {} },
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
  };
  const videos = { liam: createMockMediaElement(), sarah: createMockMediaElement() };
  const audios = { liam: createMockMediaElement(), sarah: createMockMediaElement() };
  const timeline = [];

  try {
    const bridge = await createSimliBridge({
      audioContext: mockAudioContext,
      sessions: { liam: { sessionToken: 'tok-liam', faceId: 'face-liam' }, sarah: null },
      videos,
      audios,
      syncMode: 'locked',
      connectTimeoutMs: 50,
      loadSdk: async () => ({ SimliClient: MockSimliClient, LogLevel: { WARN: 2 } }),
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
    });

    await new Promise(resolve => setTimeout(resolve, 20));
    const client = simliClients[0];

    bridge.setUltravoxStatus('speaking');
    const pcmChunk = new Int16Array(SIMLI_CHUNK_SAMPLES).fill(800);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });

    bridge.setUltravoxStatus('disconnecting');
    assert.equal(client.sentAudio.length, 2);
    assert.equal(client.sentAudio[1].length, 3200);
    assert.ok(timeline.some(([ev]) => ev === 'simli_utterance_done'));

    await bridge.dispose({ graceful: true });
    assert.equal(client.clearBufferCount, 0);
    assert.equal(client.stopCount, 1);
    assert.equal(timeline.some(([ev]) => ev === 'simli_interrupt'), false);
  } finally {
    globalThis.AudioWorkletNode = origAudioWorkletNode;
  }
});
