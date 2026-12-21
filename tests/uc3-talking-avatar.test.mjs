import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  TALKING_AVATAR_CHUNK_SAMPLES,
  TALKING_AVATAR_SAMPLE_RATE,
  encodeTalkingAvatarAudioFrame,
  hasAnyTalkingAvatarSession,
} from '../public/uc3-talking-avatar-helpers.mjs';
import { createTalkingAvatarBridge } from '../public/uc3-talking-avatar-bridge.mjs';
import { normalizeAvatarProvider } from '../public/uc3-simli-helpers.mjs';
import {
  computeDisconnectDrainMs,
  computeHandoffDrainMs,
} from '../public/uc3-tavus-helpers.mjs';

test('encodeTalkingAvatarAudioFrame, hasAnyTalkingAvatarSession, and normalizeAvatarProvider work accurately', () => {
  assert.equal(normalizeAvatarProvider('talking-avatar', false), 'talking-avatar');
  assert.equal(normalizeAvatarProvider('TALKING-AVATAR', false), 'talking-avatar');

  assert.equal(encodeTalkingAvatarAudioFrame(null).length, 0);
  assert.equal(encodeTalkingAvatarAudioFrame(new Int16Array(0)).length, 0);

  const pcm = Int16Array.from([0x0102, -1]);
  const frame = encodeTalkingAvatarAudioFrame(pcm, 24000, 0);
  assert.equal(frame.length, 16);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  assert.equal(view.getFloat64(0, true), 0);
  assert.equal(view.getUint32(8, true), 24000);
  assert.deepEqual([...frame.subarray(12)], [0x02, 0x01, 0xff, 0xff]);

  assert.equal(hasAnyTalkingAvatarSession({ sessions: { liam: { wsUrl: 'wss://example/ws/liam' }, sarah: null } }), true);
  assert.equal(hasAnyTalkingAvatarSession({ sessions: { liam: null, sarah: { wsUrl: 'wss://example/ws/sarah' } } }), true);
  assert.equal(hasAnyTalkingAvatarSession({ sessions: { liam: null, sarah: null } }), false);
  assert.equal(hasAnyTalkingAvatarSession(null), false);
});

function createMockVideoElement() {
  return {
    muted: true,
    playsInline: true,
    srcObject: null,
    playCalls: 0,
    play() {
      this.playCalls += 1;
      return Promise.resolve();
    },
  };
}

test('createTalkingAvatarBridge handles WebRTC negotiation, PCM streaming, clear, republished, Sarah handoff, and Liam stop', async () => {
  const createdWorkletOpts = [];
  const workletPosts = [];
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  const origMediaStream = globalThis.MediaStream;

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
  globalThis.MediaStream = class MockMediaStream {
    constructor(tracks) {
      this.tracks = tracks;
    }
  };

  const sockets = [];
  const peerConnections = [];

  class MockPeerConnection {
    constructor(config) {
      this.config = config;
      this.ontrack = null;
      this.onconnectionstatechange = null;
      this.connectionState = 'new';
      this.remoteDescription = null;
      this.localDescription = null;
      this.closed = false;
      peerConnections.push(this);
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'v=0-answer-sdp' };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
    close() {
      this.closed = true;
    }
  }

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 1; // OPEN
      this.binaryType = 'blob';
      this.sent = [];
      this.closedWith = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      this.pcIndex = peerConnections.length;
      sockets.push(this);
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ type: 'ready', width: 832, height: 468, audio: true }) });
      });
    }
    send(payload) {
      this.sent.push(payload);
      if (typeof payload === 'string') {
        const msg = JSON.parse(payload);
        if (msg.type === 'view') {
          queueMicrotask(() => {
            this.onmessage?.({
              data: JSON.stringify({ type: 'view_offer', id: msg.id, viewId: 'v-1', sdp: 'v=0-offer-sdp' }),
            });
          });
        } else if (msg.type === 'view_answer') {
          queueMicrotask(() => {
            this.onmessage?.({
              data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }),
            });
            const pc = peerConnections.at(-1);
            pc?.ontrack?.({ track: { kind: 'video', id: 'vid-1' } });
            pc?.ontrack?.({ track: { kind: 'audio', id: 'aud-1' } });
          });
        }
      }
    }
    close(code = 1000) {
      this.readyState = 3;
      this.closedWith = code;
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

  const videos = { liam: createMockVideoElement(), sarah: createMockVideoElement() };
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
    const bridge = await createTalkingAvatarBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { wsUrl: 'wss://example/uc3/talking-avatar/ws/liam?ticket=t1', avatarId: 'ava19', sampleRate: 24000 },
        sarah: null,
      },
      videos,
      sessionAudioElement: sessionAudioEl,
      syncMode: 'locked',
      connectTimeoutMs: 200,
      WebSocketImpl: MockWebSocket,
      RTCPeerConnectionImpl: MockPeerConnection,
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
      onDisplaySwitched: (from, to) => displaySwitches.push([from, to]),
    });

    await new Promise(resolve => setTimeout(resolve, 35));

    assert.equal(mockAudioContext.audioWorklet.modules[0], './uc3-pcm-worklet.js');
    assert.deepEqual(createdWorkletOpts[0], {
      processorOptions: {
        targetSampleRate: TALKING_AVATAR_SAMPLE_RATE,
        chunkSamples: TALKING_AVATAR_CHUNK_SAMPLES,
      },
    });
    assert.equal(sockets.length, 1);
    const liamWs = sockets[0];
    const liamPc1 = peerConnections[0];
    assert.equal(liamPc1.remoteDescription.sdp, 'v=0-offer-sdp');
    assert.equal(liamPc1.localDescription.sdp, 'v=0-answer-sdp');

    let state = bridge.getState();
    assert.equal(state.slots.liam, 'ready');
    assert.equal(state.slots.sarah, 'unavailable');
    assert.equal(state.hasAudio.liam, true);

    // Locked vs low-latency audio routing
    bridge.syncAgentSource(mockAgentSource);
    assert.equal(sourceConnectCount, 1);
    assert.equal(sessionAudioEl.muted, true);
    assert.equal(videos.liam.muted, false);

    bridge.setSyncMode('low-latency');
    assert.equal(sessionAudioEl.muted, false);
    assert.equal(videos.liam.muted, true);

    bridge.setSyncMode('locked');
    assert.equal(sessionAudioEl.muted, true);
    assert.equal(videos.liam.muted, false);

    // PCM16 binary frame forwarding + silence tail + clear
    bridge.setUltravoxStatus('speaking');
    const pcmChunk = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(900);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    const binarySent = liamWs.sent.filter(item => item instanceof Uint8Array);
    assert.equal(binarySent.length, 1);
    assert.equal(binarySent[0].length, 12 + TALKING_AVATAR_CHUNK_SAMPLES * 2);

    bridge.setUltravoxStatus('listening');
    const binarySentAfterDone = liamWs.sent.filter(item => item instanceof Uint8Array);
    assert.equal(binarySentAfterDone.length, 2);
    assert.equal(binarySentAfterDone[1].length, 12 + 2400 * 2);

    bridge.setUltravoxStatus('speaking');
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    bridge.interrupt();
    assert.ok(liamWs.sent.some(item => typeof item === 'string' && JSON.parse(item).type === 'clear'));
    assert.deepEqual(workletPosts.at(-1), { type: 'reset' });

    // Republished triggers clean WebRTC renegotiation
    liamWs.onmessage({ data: JSON.stringify({ type: 'republished' }) });
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(liamPc1.closed, true);
    assert.equal(peerConnections.length, 2);

    // On-demand Sarah start + graceful switch + stop Liam
    bridge.startCharacter('sarah', {
      wsUrl: 'wss://example/uc3/talking-avatar/ws/sarah?ticket=t2',
      avatarId: 'ava7',
      sampleRate: 24000,
    });
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(sockets.length, 2);
    const sarahWs = sockets[1];
    assert.equal(bridge.getState().slots.sarah, 'ready');

    bridge.setActiveCharacter('sarah', { graceful: true, drainMs: 25 });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(bridge.getState().activeCharacter, 'sarah');
    assert.deepEqual(displaySwitches, [['liam', 'sarah']]);

    const stoppedId = await bridge.stopCharacter('liam');
    assert.equal(stoppedId, 'ava19');
    assert.equal(liamWs.closedWith, 1000);
    assert.equal(bridge.getState().slots.liam, 'ended');
    assert.equal(videos.liam.srcObject, null);

    // Sarah receives subsequent audio frames cleanly
    bridge.setUltravoxStatus('speaking');
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });
    assert.equal(sarahWs.sent.filter(item => item instanceof Uint8Array).length, 1);

    await bridge.dispose();
    assert.equal(sarahWs.closedWith, 1000);
    assert.equal(sessionAudioEl.muted, false);
    assert.equal(sourceDisconnectCount, 1);
    assert.ok(timeline.some(([ev]) => ev === 'talking_avatar_slot_ready'));
  } finally {
    globalThis.AudioWorkletNode = origAudioWorkletNode;
    globalThis.MediaStream = origMediaStream;
  }
});

test('static contracts: Talking Avatar UI checkbox, no lead leakage, and bridge exports', async () => {
  const [indexHtml, leadsSrc, bridgeSrc, launcherSrc, callSrc] = await Promise.all([
    readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-leads.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-talking-avatar-bridge.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-launcher.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-call.mjs', import.meta.url), 'utf8'),
  ]);

  assert.match(indexHtml, /name="useAvatarMode"/);
  assert.match(indexHtml, /name="uc3AvatarEngine"[^>]*value="talking-avatar"/);
  assert.doesNotMatch(leadsSrc, /useTalkingAvatar|useAvatarMode|uc3AvatarEngine|talkingAvatar/i);
  assert.match(bridgeSrc, /startCharacter\(/);
  assert.match(bridgeSrc, /stopCharacter\(/);
  assert.match(bridgeSrc, /type:\s*'clear'/);
  assert.match(launcherSrc, /\/uc3\/talking-avatar\/sessions\/start/);
  assert.match(launcherSrc, /targetProvider\s*===\s*'talking-avatar'\s*\?\s*\['liam',\s*'sarah'\]/);
  assert.match(launcherSrc, /createUc3CallModalController/);
  assert.match(callSrc, /createTalkingAvatarBridge/);
  assert.match(callSrc, /computeDisconnectDrainMs/);
  assert.match(callSrc, /disconnect_drain_start/);
});

test('computeDisconnectDrainMs computes remaining avatar buffer drain window accurately', () => {
  assert.equal(computeDisconnectDrainMs({ hasAvatarBridge: false, lastStatus: 'speaking' }), 0);
  assert.equal(computeDisconnectDrainMs({ hasAvatarBridge: true, syncMode: 'locked', lastStatus: 'speaking' }), 850);
  assert.equal(computeDisconnectDrainMs({ hasAvatarBridge: true, syncMode: 'low-latency', lastStatus: 'speaking' }), 250);
  assert.equal(
    computeDisconnectDrainMs({
      hasAvatarBridge: true,
      syncMode: 'locked',
      lastStatus: 'disconnecting',
      lastSpeakingEndedAt: 1000,
      now: 1053,
    }),
    797
  );
  assert.equal(
    computeDisconnectDrainMs({
      hasAvatarBridge: true,
      syncMode: 'locked',
      lastStatus: 'disconnecting',
      lastSpeakingEndedAt: 1000,
      now: 2200,
    }),
    0
  );
  assert.equal(
    computeDisconnectDrainMs({
      hasAvatarBridge: true,
      syncMode: 'locked',
      lastStatus: 'listening',
      lastSpeakingEndedAt: 0,
      now: 2000,
    }),
    0
  );
});

test('createTalkingAvatarBridge flushes silence tail on speaking->disconnecting and skips clear on graceful dispose', async () => {
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  const origMediaStream = globalThis.MediaStream;

  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };
  globalThis.MediaStream = class MockMediaStream {
    constructor(tracks) {
      this.tracks = tracks;
    }
  };

  const sockets = [];
  const peerConnections = [];
  class MockPeerConnection {
    constructor() {
      this.ontrack = null;
      this.onconnectionstatechange = null;
      peerConnections.push(this);
    }
    async setRemoteDescription() {}
    async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    close() {}
  }
  class MockWebSocket {
    constructor() {
      this.readyState = 1;
      this.sent = [];
      this.closedWith = null;
      this.onmessage = null;
      sockets.push(this);
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) });
      });
    }
    send(payload) {
      this.sent.push(payload);
      if (typeof payload === 'string') {
        const msg = JSON.parse(payload);
        if (msg.type === 'view') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_offer', id: msg.id, viewId: 'v-1', sdp: 'v=0-offer' }) });
          });
        } else if (msg.type === 'view_answer') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }) });
            const pc = peerConnections.at(-1);
            pc?.ontrack?.({ track: { kind: 'video', id: 'vid-1' } });
            pc?.ontrack?.({ track: { kind: 'audio', id: 'aud-1' } });
          });
        }
      }
    }
    close(code = 1000) {
      this.readyState = 3;
      this.closedWith = code;
    }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: { async addModule() {} },
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
  };
  const videos = { liam: createMockVideoElement(), sarah: createMockVideoElement() };
  const timeline = [];

  try {
    const bridge = await createTalkingAvatarBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { wsUrl: 'wss://example/uc3/talking-avatar/ws/liam?ticket=t1', avatarId: 'ava19', sampleRate: 24000 },
        sarah: null,
      },
      videos,
      syncMode: 'locked',
      connectTimeoutMs: 200,
      WebSocketImpl: MockWebSocket,
      RTCPeerConnectionImpl: MockPeerConnection,
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
    });

    await new Promise(resolve => setTimeout(resolve, 35));
    const ws = sockets[0];

    bridge.setUltravoxStatus('speaking');
    const pcmChunk = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(700);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcmChunk.buffer, rms: 0.05 } });

    // Transition directly from speaking -> disconnecting (hangUp behavior)
    bridge.setUltravoxStatus('disconnecting');
    const binarySent = ws.sent.filter(item => item instanceof Uint8Array);
    assert.equal(binarySent.length, 2);
    assert.equal(binarySent[1].length, 12 + 2400 * 2);
    assert.ok(timeline.some(([ev]) => ev === 'talking_avatar_utterance_done'));

    await bridge.dispose({ graceful: true });
    assert.equal(ws.closedWith, 1000);
    assert.equal(ws.sent.some(item => typeof item === 'string' && JSON.parse(item).type === 'clear'), false);
    assert.equal(timeline.some(([ev]) => ev === 'talking_avatar_interrupt'), false);
  } finally {
    globalThis.AudioWorkletNode = origAudioWorkletNode;
    globalThis.MediaStream = origMediaStream;
  }
});

test('computeHandoffDrainMs preserves full locked tail buffer and subtracts elapsed time', () => {
  assert.equal(computeHandoffDrainMs({ hasAvatarBridge: false, syncMode: 'locked' }), 0);
  assert.equal(
    computeHandoffDrainMs({ hasAvatarBridge: true, syncMode: 'locked', lastSpeakingEndedAt: 0 }),
    950
  );
  assert.equal(
    computeHandoffDrainMs({
      hasAvatarBridge: true,
      syncMode: 'locked',
      lastSpeakingEndedAt: 1000,
      now: 1250,
    }),
    700
  );
  assert.equal(
    computeHandoffDrainMs({
      hasAvatarBridge: true,
      syncMode: 'locked',
      lastSpeakingEndedAt: 1000,
      now: 2500,
    }),
    0
  );
  assert.equal(
    computeHandoffDrainMs({
      hasAvatarBridge: true,
      syncMode: 'low-latency',
      lastSpeakingEndedAt: 1000,
      now: 1050,
    }),
    130
  );
});

test('createTalkingAvatarBridge clamps pending handoff drain when Sarah first chunk arrives early', async () => {
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  const origMediaStream = globalThis.MediaStream;

  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };
  globalThis.MediaStream = class MockMediaStream {
    constructor(tracks) {
      this.tracks = tracks;
    }
  };

  const peerConnections = [];
  class MockPeerConnection {
    constructor() {
      this.ontrack = null;
      this.onconnectionstatechange = null;
      peerConnections.push(this);
    }
    async setRemoteDescription() {}
    async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    close() {}
  }
  class MockWebSocket {
    constructor() {
      this.readyState = 1;
      this.sent = [];
      this.onmessage = null;
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) });
      });
    }
    send(payload) {
      this.sent.push(payload);
      if (typeof payload === 'string') {
        const msg = JSON.parse(payload);
        if (msg.type === 'view') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_offer', id: msg.id, viewId: 'v-1', sdp: 'v=0-offer' }) });
          });
        } else if (msg.type === 'view_answer') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }) });
            const pc = peerConnections.at(-1);
            pc?.ontrack?.({ track: { kind: 'video', id: 'vid-1' } });
            pc?.ontrack?.({ track: { kind: 'audio', id: 'aud-1' } });
          });
        }
      }
    }
    close() {
      this.readyState = 3;
    }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: { async addModule() {} },
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
  };
  const videos = { liam: createMockVideoElement(), sarah: createMockVideoElement() };
  const timeline = [];
  const displaySwitches = [];
  let bridge = null;

  try {
    bridge = await createTalkingAvatarBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { wsUrl: 'wss://example/ws/liam', sampleRate: 24000 },
        sarah: { wsUrl: 'wss://example/ws/sarah', sampleRate: 24000 },
      },
      videos,
      connectTimeoutMs: 200,
      WebSocketImpl: MockWebSocket,
      RTCPeerConnectionImpl: MockPeerConnection,
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
      onDisplaySwitched: (from, to) => displaySwitches.push([from, to]),
    });

    await new Promise(r => setTimeout(r, 25));
    bridge.syncAgentSource({ connect() {}, disconnect() {} });

    bridge.setActiveCharacter('sarah', { graceful: true, drainMs: 650 });
    assert.equal(bridge.getState().activeCharacter, 'liam');

    bridge.setUltravoxStatus('speaking');
    const pcm = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES);
    pcm.fill(3000);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcm.buffer, rms: 0.1 } });

    const clampEv = timeline.find(([ev]) => ev === 'handoff_drain_clamped');
    assert.ok(clampEv, 'expected handoff_drain_clamped when Sarah first chunk arrives during long drain');
    assert.equal(clampEv[1].clampedMs, 220);

    await new Promise(r => setTimeout(r, 270));
    assert.equal(bridge.getState().activeCharacter, 'sarah');
    assert.deepEqual(displaySwitches, [['liam', 'sarah']]);
    const switchedEv = timeline.find(([ev]) => ev === 'display_switched');
    assert.equal(switchedEv[1].earlyClamped, true);
  } finally {
    await bridge?.dispose({ graceful: true });
    globalThis.AudioWorkletNode = origAudioWorkletNode;
    globalThis.MediaStream = origMediaStream;
  }
});

test('createTalkingAvatarBridge waits for audio+video, queues pre-ready PCM, avoids route bounce on handoff, and returns fallback on error', async () => {
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  const origMediaStream = globalThis.MediaStream;

  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };
  globalThis.MediaStream = class MockMediaStream {
    constructor(tracks) {
      this.tracks = tracks;
    }
  };

  const sockets = new Map();
  const peerConnections = new Map();
  class MockPeerConnection {
    constructor() {
      this.ontrack = null;
      this.onconnectionstatechange = null;
      this.role = this._pendingRole;
    }
    async setRemoteDescription() {}
    async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    close() {}
  }
  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.role = url.includes('/sarah') ? 'sarah' : 'liam';
      this.readyState = 1;
      this.sent = [];
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.set(this.role, this);
    }
    emitReadyAndNegotiate() {
      this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) });
    }
    emitTracks(kind) {
      const pc = peerConnections.get(this.role);
      pc?.ontrack?.({ track: { kind, id: `${this.role}-${kind}` } });
    }
    send(payload) {
      this.sent.push(payload);
      if (typeof payload === 'string') {
        const msg = JSON.parse(payload);
        if (msg.type === 'view') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_offer', id: msg.id, viewId: 'v-1', sdp: 'v=0-offer' }) });
          });
        } else if (msg.type === 'view_answer') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }) });
          });
        }
      }
    }
    close() {
      this.readyState = 3;
    }
  }
  class TrackingPeerConnection extends MockPeerConnection {
    constructor(config) {
      super(config);
      const pendingRole = sockets.has('sarah') && !peerConnections.has('sarah') ? 'sarah' : 'liam';
      peerConnections.set(pendingRole, this);
    }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: { async addModule() {} },
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
  };
  const videos = { liam: createMockVideoElement(), sarah: createMockVideoElement() };
  const sessionAudioEl = { muted: false };
  const timeline = [];
  let bridge = null;

  try {
    bridge = await createTalkingAvatarBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { wsUrl: 'wss://example/ws/liam', avatarId: 'ava19', sampleRate: 24000 },
        sarah: null,
      },
      videos,
      sessionAudioElement: sessionAudioEl,
      syncMode: 'locked',
      connectTimeoutMs: 500,
      WebSocketImpl: MockWebSocket,
      RTCPeerConnectionImpl: TrackingPeerConnection,
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
    });

    bridge.syncAgentSource({ connect() {}, disconnect() {} });
    const liamWait = bridge.waitForCharacterReady('liam', 500);

    // Emit Liam ready + video only: waiter must NOT resolve yet, and no duplicate ultravox route event
    sockets.get('liam').emitReadyAndNegotiate();
    await new Promise(r => setTimeout(r, 20));
    sockets.get('liam').emitTracks('video');
    let liamResolved = false;
    liamWait.then(() => { liamResolved = true; });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(liamResolved, false);

    // Emit Liam audio: now waiter resolves and route transitions once to avatar
    sockets.get('liam').emitTracks('audio');
    const liamRes = await liamWait;
    assert.deepEqual(liamRes, { ready: true, status: 'ready' });
    const liamRoutes = timeline.filter(([ev]) => ev === 'audio_route_changed').map(([, d]) => `${d.route}:${d.displayCharacter}`);
    assert.deepEqual(liamRoutes, ['ultravox:liam', 'avatar:liam']);

    // Start Sarah (still connecting), switch gracefully with short drain while Sarah speaks
    bridge.startCharacter('sarah', { wsUrl: 'wss://example/ws/sarah', avatarId: 'ava7', sampleRate: 24000 });
    const routeCountBeforeHandoff = timeline.filter(([ev]) => ev === 'audio_route_changed').length;

    bridge.setActiveCharacter('sarah', { graceful: true, drainMs: 25 });
    bridge.setUltravoxStatus('speaking');
    const pcm1 = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(1111);
    const pcm2 = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(2222);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcm1.buffer, rms: 0.1 } });
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcm2.buffer, rms: 0.1 } });

    // Let the 25ms drain expire while Sarah is still connecting -> must hold on Liam without bouncing to ultravox
    await new Promise(r => setTimeout(r, 45));
    assert.equal(bridge.getState().activeCharacter, 'liam');
    assert.equal(sessionAudioEl.muted, true);
    assert.ok(timeline.some(([ev, d]) => ev === 'handoff_waiting_target_ready' && d.target === 'sarah'));
    const bounceRoutes = timeline.filter(([ev]) => ev === 'audio_route_changed').slice(routeCountBeforeHandoff);
    assert.equal(bounceRoutes.length, 0, 'must not bounce to ultravox while holding for Sarah ready');

    // Now Sarah completes WebRTC video + audio -> queued PCM flushes in order and display switches cleanly
    sockets.get('sarah').emitReadyAndNegotiate();
    await new Promise(r => setTimeout(r, 20));
    sockets.get('sarah').emitTracks('video');
    assert.equal(bridge.getState().activeCharacter, 'liam');
    sockets.get('sarah').emitTracks('audio');

    assert.equal(bridge.getState().activeCharacter, 'sarah');
    assert.equal(sessionAudioEl.muted, true);
    const sarahBinary = sockets.get('sarah').sent.filter(item => item instanceof Uint8Array);
    assert.equal(sarahBinary.length, 2);
    const firstView = new DataView(sarahBinary[0].buffer, sarahBinary[0].byteOffset, sarahBinary[0].byteLength);
    const secondView = new DataView(sarahBinary[1].buffer, sarahBinary[1].byteOffset, sarahBinary[1].byteLength);
    assert.equal(firstView.getInt16(12, true), 1111);
    assert.equal(secondView.getInt16(12, true), 2222);

    const flushEv = timeline.find(([ev]) => ev === 'talking_avatar_preready_flushed');
    assert.ok(flushEv);
    assert.equal(flushEv[1].chunks, 2);
    const switchedEv = timeline.find(([ev]) => ev === 'display_switched');
    assert.equal(switchedEv[1].waitedForReady, true);

    const postHandoffRoutes = timeline.filter(([ev]) => ev === 'audio_route_changed').slice(routeCountBeforeHandoff);
    assert.deepEqual(
      postHandoffRoutes.map(([, d]) => `${d.route}:${d.displayCharacter}`),
      ['avatar:sarah']
    );

    // Verify waitForCharacterReady resolves false immediately on error/fallback
    bridge.startCharacter('liam', { wsUrl: 'wss://example/ws/liam', avatarId: 'ava19', sampleRate: 24000 });
    await bridge.stopCharacter('liam');
    const endedRes = await bridge.waitForCharacterReady('liam', 500);
    assert.deepEqual(endedRes, { ready: false, status: 'ended' });
  } finally {
    await bridge?.dispose({ graceful: true });
    globalThis.AudioWorkletNode = origAudioWorkletNode;
    globalThis.MediaStream = origMediaStream;
  }
});

test('createTalkingAvatarBridge gates readiness on view_answer, ICE connected, and video frame decoded in real browsers', async () => {
  let workletInstance = null;
  const origAudioWorkletNode = globalThis.AudioWorkletNode;
  const origMediaStream = globalThis.MediaStream;

  globalThis.AudioWorkletNode = class MockAudioWorkletNode {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
      workletInstance = this;
    }
    connect() {}
    disconnect() {}
  };
  globalThis.MediaStream = class MockMediaStream {
    constructor(tracks) {
      this._tracks = [...tracks];
    }
    getTracks() {
      return [...this._tracks];
    }
    addTrack(track) {
      this._tracks.push(track);
    }
  };

  function createBrowserVideoElement() {
    const listeners = new Map();
    return {
      muted: true,
      playsInline: true,
      srcObject: null,
      readyState: 0,
      play() { return Promise.resolve(); },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      emit(type) {
        for (const fn of [...(listeners.get(type) || [])]) {
          listeners.get(type)?.delete(fn);
          fn();
        }
      },
    };
  }

  const sockets = new Map();
  const peerConnections = new Map();
  class BrowserLikePeerConnection {
    constructor() {
      this.ontrack = null;
      this.onconnectionstatechange = null;
      this.oniceconnectionstatechange = null;
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      const role = sockets.has('sarah') && !peerConnections.has('sarah') ? 'sarah' : 'liam';
      peerConnections.set(role, this);
      this.role = role;
    }
    addEventListener() {}
    removeEventListener() {}
    async setRemoteDescription() {
      // Real browsers fire ontrack immediately inside setRemoteDescription BEFORE createAnswer/view_answer/ICE!
      this.ontrack?.({ track: { kind: 'video', id: `${this.role}-video` } });
      this.ontrack?.({ track: { kind: 'audio', id: `${this.role}-audio` } });
    }
    async createAnswer() { return { type: 'answer', sdp: 'v=0-answer' }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    emitConnected() {
      this.iceConnectionState = 'connected';
      this.connectionState = 'connected';
      this.oniceconnectionstatechange?.();
      this.onconnectionstatechange?.();
    }
    close() {}
  }

  class MockWebSocket {
    constructor(url) {
      this.role = url.includes('/sarah') ? 'sarah' : 'liam';
      this.readyState = 1;
      this.sent = [];
      this.onmessage = null;
      this.pendingViewAnswer = null;
      sockets.set(this.role, this);
    }
    emitReady() {
      this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) });
    }
    send(payload) {
      this.sent.push(payload);
      if (typeof payload === 'string') {
        const msg = JSON.parse(payload);
        if (msg.type === 'view') {
          queueMicrotask(() => {
            this.onmessage?.({ data: JSON.stringify({ type: 'view_offer', id: msg.id, viewId: 'v-1', sdp: 'v=0-offer' }) });
          });
        } else if (msg.type === 'view_answer') {
          if (this.role === 'liam') {
            queueMicrotask(() => {
              this.onmessage?.({ data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }) });
            });
          } else {
            this.pendingViewAnswer = () => {
              this.onmessage?.({ data: JSON.stringify({ type: 'view_ready', id: msg.id, viewId: msg.viewId }) });
            };
          }
        }
      }
    }
    close() {
      this.readyState = 3;
    }
  }

  const mockAudioContext = {
    destination: {},
    audioWorklet: { async addModule() {} },
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
  };
  const videos = { liam: createBrowserVideoElement(), sarah: createBrowserVideoElement() };
  const sessionAudioEl = { muted: false };
  const timeline = [];
  let bridge = null;

  try {
    bridge = await createTalkingAvatarBridge({
      audioContext: mockAudioContext,
      sessions: {
        liam: { wsUrl: 'wss://example/ws/liam', avatarId: 'ava19', sampleRate: 24000 },
        sarah: null,
      },
      videos,
      sessionAudioElement: sessionAudioEl,
      syncMode: 'locked',
      connectTimeoutMs: 500,
      WebSocketImpl: MockWebSocket,
      RTCPeerConnectionImpl: BrowserLikePeerConnection,
      onTimelineEvent: (ev, detail) => timeline.push([ev, detail]),
    });
    bridge.syncAgentSource({ connect() {}, disconnect() {} });

    // Bring Liam fully ready (ontrack -> view_answer -> ICE connected -> loadeddata)
    sockets.get('liam').emitReady();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bridge.getState().slots.liam, 'connecting', 'Liam must not be ready on ontrack alone');
    peerConnections.get('liam').emitConnected();
    assert.equal(bridge.getState().slots.liam, 'connecting', 'Liam must wait for decoded video frame');
    videos.liam.readyState = 2;
    videos.liam.emit('loadeddata');
    assert.equal(bridge.getState().slots.liam, 'ready');
    assert.equal(sessionAudioEl.muted, true);

    // Start Sarah and let setRemoteDescription fire ontrack BEFORE view_answer, ICE, and video frame
    bridge.startCharacter('sarah', { wsUrl: 'wss://example/ws/sarah', avatarId: 'ava7', sampleRate: 24000 });
    const routeCountBeforeHandoff = timeline.filter(([ev]) => ev === 'audio_route_changed').length;
    sockets.get('sarah').emitReady();
    await new Promise(r => setTimeout(r, 20));

    const sarahStreamRef = videos.sarah.srcObject;
    assert.equal(sarahStreamRef.getTracks().length, 2, 'MediaStream should addTrack in place without replacing srcObject');
    assert.equal(bridge.getState().slots.sarah, 'connecting', 'Sarah must NOT be ready on ontrack alone');

    // Graceful handoff + Sarah speaking while view_answer/ICE/frame are still pending
    bridge.setActiveCharacter('sarah', { graceful: true, drainMs: 25 });
    bridge.setUltravoxStatus('speaking');
    const pcm1 = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(1234);
    const pcm2 = new Int16Array(TALKING_AVATAR_CHUNK_SAMPLES).fill(2345);
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcm1.buffer, rms: 0.1 } });
    workletInstance.port.onmessage({ data: { type: 'chunk', pcm: pcm2.buffer, rms: 0.1 } });

    await new Promise(r => setTimeout(r, 40));
    assert.equal(bridge.getState().activeCharacter, 'liam');
    assert.equal(sockets.get('sarah').sent.filter(item => item instanceof Uint8Array).length, 0, 'must buffer PCM until Sarah transport + frame ready');

    // Step A: view_answer resolves -> still not ready
    sockets.get('sarah').pendingViewAnswer();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(bridge.getState().slots.sarah, 'connecting');
    assert.equal(bridge.getState().activeCharacter, 'liam');

    // Step B: ICE connects -> still waiting for first decoded frame
    peerConnections.get('sarah').emitConnected();
    assert.equal(bridge.getState().slots.sarah, 'connecting');
    assert.equal(bridge.getState().activeCharacter, 'liam');
    assert.equal(sockets.get('sarah').sent.filter(item => item instanceof Uint8Array).length, 0);

    // Step C: First video frame decoded -> NOW Sarah flips ready, flushes PCM in order, and switches display with zero bounce
    videos.sarah.readyState = 2;
    videos.sarah.emit('loadeddata');

    assert.equal(bridge.getState().slots.sarah, 'ready');
    assert.equal(bridge.getState().activeCharacter, 'sarah');
    assert.equal(sessionAudioEl.muted, true);

    const sarahBinary = sockets.get('sarah').sent.filter(item => item instanceof Uint8Array);
    assert.equal(sarahBinary.length, 2);
    assert.equal(new DataView(sarahBinary[0].buffer, sarahBinary[0].byteOffset, sarahBinary[0].byteLength).getInt16(12, true), 1234);
    assert.equal(new DataView(sarahBinary[1].buffer, sarahBinary[1].byteOffset, sarahBinary[1].byteLength).getInt16(12, true), 2345);

    assert.ok(timeline.some(([ev, d]) => ev === 'talking_avatar_transport_connected' && d.character === 'sarah'));
    assert.ok(timeline.some(([ev, d]) => ev === 'talking_avatar_video_frame_ready' && d.character === 'sarah'));
    assert.ok(timeline.some(([ev, d]) => ev === 'talking_avatar_slot_ready' && d.character === 'sarah' && d.kind === 'media'));

    const postHandoffRoutes = timeline.filter(([ev]) => ev === 'audio_route_changed').slice(routeCountBeforeHandoff);
    assert.deepEqual(
      postHandoffRoutes.map(([, d]) => `${d.route}:${d.displayCharacter}`),
      ['avatar:sarah']
    );
  } finally {
    await bridge?.dispose({ graceful: true });
    globalThis.AudioWorkletNode = origAudioWorkletNode;
    globalThis.MediaStream = origMediaStream;
  }
});
