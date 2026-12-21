import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHUNK_SAMPLES,
  TARGET_SAMPLE_RATE,
  buildTavusEchoMessage,
  buildTavusInterruptMessage,
  clampPopupDimensions,
  computeInt16Rms,
  createCharacterController,
  createSilencePcm16Base64,
  createTranscriptStore,
  encodeInt16ToBase64,
  extractTavusSessionList,
  resampleToPcm16Mono,
  shouldForwardEchoChunk,
} from '../public/uc3-tavus-helpers.mjs';
import { createCallToneController } from '../public/uc3-call-tones.mjs';

test('shouldForwardEchoChunk gates only leading silence and preserves mid-utterance pauses', () => {
  assert.equal(CHUNK_SAMPLES, 960);
  // Idle with no utterance -> skip
  assert.equal(shouldForwardEchoChunk({ ultravoxStatus: 'listening', rms: 0.2, sentChunkCount: 0 }), false);
  // Speaking start with leading silence -> skip
  assert.equal(shouldForwardEchoChunk({ ultravoxStatus: 'speaking', rms: 0.0001, sentChunkCount: 0 }), false);
  // Speaking start with audible speech -> forward
  assert.equal(shouldForwardEchoChunk({ ultravoxStatus: 'speaking', rms: 0.05, sentChunkCount: 0 }), true);
  // Mid-utterance pause (rms=0) MUST still be forwarded so Tavus FIFO timeline never compresses!
  assert.equal(shouldForwardEchoChunk({ ultravoxStatus: 'speaking', rms: 0, sentChunkCount: 3 }), true);
  // Once status leaves speaking -> stop
  assert.equal(shouldForwardEchoChunk({ ultravoxStatus: 'listening', rms: 0.05, sentChunkCount: 3 }), false);
});

test('clampPopupDimensions handles 100%, 125%, and 150% DPI laptop screens', () => {
  // 1920x1080 @ 100%
  assert.deepEqual(clampPopupDimensions(960, 640, 1920, 1032), { width: 960, height: 640 });
  // 1920x1080 @ 150% (~1280x680 avail)
  assert.deepEqual(clampPopupDimensions(960, 640, 1280, 680), { width: 960, height: 598 });
  // 1366x768 @ 125% (~1093x582 avail)
  assert.deepEqual(clampPopupDimensions(960, 640, 1093, 582), { width: 960, height: 512 });
  // Narrow window clamps both dimensions safely
  assert.deepEqual(clampPopupDimensions(960, 640, 900, 600), { width: 828, height: 528 });
});

test('resampleToPcm16Mono converts 48kHz, 44.1kHz, and 24kHz streams with clamping and chunk continuity', () => {
  // 48kHz -> 24kHz across consecutive 128-frame Web Audio quanta
  const state48 = { pos: 0, prevSample: 0, hasPrev: false };
  let total48 = 0;
  for (let q = 0; q < 10; q++) {
    const chunk = new Float32Array(128);
    chunk.fill(q === 0 ? 1.5 : -1.5); // exercises clamping to [-1, 1]
    const out = resampleToPcm16Mono(chunk, 48000, TARGET_SAMPLE_RATE, state48);
    total48 += out.length;
    if (q === 0) assert.equal(out[0], 32767);
    if (q >= 1) assert.equal(out[out.length - 1], -32768);
  }
  assert.equal(total48, 640);

  // 44.1kHz -> 24kHz (~240 samples for 441 input frames)
  const state44 = { pos: 0, prevSample: 0, hasPrev: false };
  const input44 = new Float32Array(441).fill(0.25);
  const out44 = resampleToPcm16Mono(input44, 44100, TARGET_SAMPLE_RATE, state44);
  assert.ok(out44.length >= 239 && out44.length <= 241);

  // 24kHz -> 24kHz passthrough
  const state24 = { pos: 0, prevSample: 0, hasPrev: false };
  const input24 = new Float32Array(240).fill(0.5);
  const out24 = resampleToPcm16Mono(input24, 24000, TARGET_SAMPLE_RATE, state24);
  assert.equal(out24.length, 240);
  assert.ok(computeInt16Rms(out24) > 0.49);
});

test('encodeInt16ToBase64 and createSilencePcm16Base64 produce exact 40ms 24kHz zero bytes', () => {
  const b64 = createSilencePcm16Base64(24000, 40);
  const buf = Buffer.from(b64, 'base64');
  assert.equal(buf.length, 1920);
  assert.equal(buf.every(b => b === 0), true);

  const sample = Int16Array.from([0x0102, -1]);
  const encoded = encodeInt16ToBase64(sample);
  assert.deepEqual([...Buffer.from(encoded, 'base64')], [0x02, 0x01, 0xff, 0xff]);
});

test('buildTavusEchoMessage and buildTavusInterruptMessage match Phase 0 verified schema', () => {
  const echo = buildTavusEchoMessage({
    conversationId: 'conv-123',
    audioBase64: 'AAAA',
    inferenceId: 'inf-1',
    done: true,
    sampleRate: 24000,
  });
  assert.deepEqual(echo, {
    message_type: 'conversation',
    event_type: 'conversation.echo',
    conversation_id: 'conv-123',
    properties: {
      modality: 'audio',
      inference_id: 'inf-1',
      audio: 'AAAA',
      done: true,
      sample_rate: 24000,
    },
  });

  assert.deepEqual(buildTavusInterruptMessage('conv-123'), {
    message_type: 'conversation',
    event_type: 'conversation.interrupt',
    conversation_id: 'conv-123',
  });
});

test('createCharacterController ignores invoking_tool, latches on tool_used/transcript, and locks after manualSwitch', () => {
  const events = [];
  const c1 = createCharacterController({
    onChange: (char, reason) => events.push([char, reason]),
  });

  // invoking_tool must NOT switch
  assert.equal(c1.handleDataMessage({ type: 'invoking_tool', toolName: 'hand_off' }), false);
  assert.equal(c1.activeCharacter, 'liam');

  // tool_used hand_off / handOff / handoff switches once
  assert.equal(c1.handleDataMessage({ type: 'tool_used', toolName: 'hand_off' }), true);
  assert.equal(c1.activeCharacter, 'sarah');
  assert.equal(c1.handleAgentTranscript("Hi James, I'm Sarah."), false);
  assert.deepEqual(events, [['sarah', 'tool_used']]);

  const cNorm = createCharacterController();
  assert.equal(cNorm.handleDataMessage({ type: 'invoking_tool', toolName: 'handOff' }), false);
  assert.equal(cNorm.handleDataMessage({ type: 'tool_used', toolName: 'handOff' }), true);
  assert.equal(cNorm.activeCharacter, 'sarah');

  // tool_used while speaking arms handoff without switching mid-sentence, then switches on speech end
  const armedEvents = [];
  let armedNotified = 0;
  const cArmed = createCharacterController({
    onHandoffArmed: () => { armedNotified += 1; },
    onChange: (char, reason) => armedEvents.push([char, reason]),
  });
  assert.equal(cArmed.handleDataMessage({ type: 'tool_used', toolName: 'hand_off' }, { ultravoxStatus: 'speaking', latestAgentOrdinal: 3 }), false);
  assert.equal(cArmed.isHandoffArmed, true);
  assert.equal(cArmed.activeCharacter, 'liam');
  assert.equal(armedNotified, 1);
  // While still speaking, remains Liam
  assert.equal(cArmed.handleStatusChange('speaking', 'speaking'), false);
  assert.equal(cArmed.activeCharacter, 'liam');
  // Once Liam finishes speaking -> switches to Sarah
  assert.equal(cArmed.handleStatusChange('speaking', 'thinking'), true);
  assert.equal(cArmed.isHandoffArmed, false);
  assert.equal(cArmed.activeCharacter, 'sarah');
  assert.deepEqual(armedEvents, [['sarah', 'tool_used_after_speech']]);

  // Armed handoff also switches if next agent ordinal arrives without status dip,
  // but NEVER triggers on Liam's own ordinal or 3rd-person mention of Sarah!
  const nextTurnEvents = [];
  const cNextTurn = createCharacterController({
    onChange: (char, reason) => nextTurnEvents.push([char, reason]),
  });
  assert.equal(cNextTurn.handleAgentTranscript('Let me bring in Sarah, our commercial display specialist, to help with those specs.', { ordinal: 3 }), false);
  assert.equal(cNextTurn.activeCharacter, 'liam');
  assert.equal(cNextTurn.handleDataMessage({ type: 'tool_used', toolName: 'hand_off' }, { ultravoxStatus: 'speaking', latestAgentOrdinal: 3 }), false);
  // Even if Liam says "I'm bringing in Sarah" on ordinal 3 while armed, ordinal <= armedOrdinal stays Liam
  assert.equal(cNextTurn.handleAgentTranscript("Sure, I'm connecting you with Sarah now.", { ordinal: 3 }), false);
  assert.equal(cNextTurn.activeCharacter, 'liam');
  // New agent ordinal > armedOrdinal switches to Sarah
  assert.equal(cNextTurn.handleAgentTranscript('Let me check those specs.', { ordinal: 5 }), true);
  assert.equal(cNextTurn.activeCharacter, 'sarah');
  assert.deepEqual(nextTurnEvents, [['sarah', 'tool_used_next_turn']]);

  // 1st-person Sarah intro patterns still trigger fallback when no tool_used arrived
  const cFallback1 = createCharacterController();
  assert.equal(cFallback1.handleAgentTranscript("Hi James, I'm Sarah, LG's AI Commercial Display Specialist."), true);
  const cFallback2 = createCharacterController();
  assert.equal(cFallback2.handleAgentTranscript("G'day James, this is Sarah."), true);
  const cFallback3 = createCharacterController();
  assert.equal(cFallback3.handleAgentTranscript('Sarah here, happy to help with the 75XS4P-M.'), true);

  // Manual lock cancels armed handoff and prevents auto-heuristics from reverting or re-triggering
  const events2 = [];
  const c2 = createCharacterController({
    onChange: (char, reason) => events2.push([char, reason]),
  });
  c2.handleDataMessage({ type: 'tool_used', toolName: 'hand_off' }, { ultravoxStatus: 'speaking', latestAgentOrdinal: 1 });
  assert.equal(c2.isHandoffArmed, true);
  c2.manualSwitch('sarah');
  assert.equal(c2.isHandoffArmed, false);
  c2.manualSwitch('liam');
  assert.equal(c2.isManualLocked, true);
  assert.equal(c2.handleStatusChange('speaking', 'listening'), false);
  assert.equal(c2.handleDataMessage({ type: 'tool_used', toolName: 'hand_off' }), false);
  assert.equal(c2.handleAgentTranscript("Hi James, I'm Sarah, LG's AI Commercial Display Specialist."), false);
  assert.equal(c2.activeCharacter, 'liam');
  assert.deepEqual(events2, [['sarah', 'manual'], ['liam', 'manual']]);
});

test('createTranscriptStore freezes earlier Liam ordinals after switching to Sarah', () => {
  const store = createTranscriptStore({ customerName: 'James' });
  store.update([
    { ordinal: 1, speaker: 'agent', text: 'Hi James, Liam here.', isFinal: true },
    { ordinal: 2, speaker: 'user', text: 'Tell me about specs.', isFinal: true },
  ], 'liam');

  // Switch active character to sarah and receive later transcript updates including old ordinal
  store.update([
    { ordinal: 1, speaker: 'agent', text: 'Hi James, Liam here.', isFinal: true },
    { ordinal: 2, speaker: 'user', text: 'Tell me about specs.', isFinal: true },
    { ordinal: 3, speaker: 'agent', text: "Hi James, I'm Sarah.", isFinal: false },
  ], 'sarah');

  const items = store.list();
  assert.equal(items.length, 3);
  assert.equal(items[0].speakerLabel, 'Liam');
  assert.equal(items[0].character, 'liam');
  assert.equal(items[1].speakerLabel, 'James');
  assert.equal(items[2].speakerLabel, 'Sarah');
  assert.equal(items[2].character, 'sarah');

  // If speaker changes at an existing slot, never preserve stale agent label on a user turn
  store.update([
    { ordinal: 1, speaker: 'user', text: 'Corrected speaker slot', isFinal: true },
  ], 'sarah');
  const updated = store.list().find(i => i.ordinal === 1);
  assert.equal(updated.speakerLabel, 'James');
  assert.equal(updated.character, 'user');

  assert.equal(extractTavusSessionList({
    sessions: {
      liam: { conversationId: 'c-1', conversationUrl: 'https://tavus.daily.co/1' },
      sarah: null,
    },
  }).length, 1);
});

test('createTranscriptStore ignores whitespace-only ghost turns and trims real text', () => {
  const store = createTranscriptStore({ customerName: 'James' });
  store.update([
    { ordinal: 0, speaker: 'agent', text: '\n', isFinal: false },
    { ordinal: 1, speaker: 'agent', text: '\n  Hi James, Liam here.\n', isFinal: true },
    { ordinal: 2, speaker: 'agent', text: '   \n\t  ', isFinal: true },
  ], 'liam');

  const items = store.list();
  assert.equal(items.length, 1);
  assert.equal(items[0].ordinal, 1);
  assert.equal(items[0].text, 'Hi James, Liam here.');

  // Subsequent whitespace-only update on an existing real ordinal preserves its text
  store.update([
    { ordinal: 1, speaker: 'agent', text: '\n', isFinal: true },
  ], 'liam');
  assert.equal(store.list()[0].text, 'Hi James, Liam here.');
});

test('static contracts: uc3-session 0.6.0 compatibility, worklet dynamic sampleRate, readLead schema, and Daily multi-instance', async () => {
  const [sessionSrc, workletSrc, leadsSrc, bridgeSrc] = await Promise.all([
    readFile(new URL('../public/uc3-session.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-pcm-worklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/liam-leads.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../public/uc3-tavus-bridge.mjs', import.meta.url), 'utf8'),
  ]);

  assert.match(sessionSrc, /ultravox-client@0\.6\.0/);
  assert.match(sessionSrc, /export \{ UltravoxSession \}/);
  assert.match(sessionSrc, /export function connectUc3Session/);

  assert.match(workletSrc, /typeof sampleRate === 'number'/);
  assert.doesNotMatch(workletSrc, /const inputRate\s*=\s*48000\b/);

  assert.doesNotMatch(leadsSrc, /useAvatar/);

  assert.match(bridgeSrc, /allowMultipleCallInstances:\s*true/);
  assert.match(bridgeSrc, /Boolean\(currentSourceNode\)/);
  assert.match(bridgeSrc, /pcmCharacter/);
  assert.match(bridgeSrc, /displayCharacter/);
});

test('createCallToneController handles ringback start/stop, single ready chime, and dispose cleanly', () => {
  const startedOscs = [];
  const stoppedOscs = [];
  const mockAudioContext = {
    currentTime: 10,
    destination: {},
    createGain() {
      return {
        gain: {
          value: 0,
          cancelScheduledValues() {},
          setValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
      };
    },
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { setValueAtTime() {} },
        connect() {},
        start(t) { startedOscs.push(t); },
        stop(t) { stoppedOscs.push(t); },
      };
      return osc;
    },
  };

  const tones = createCallToneController(mockAudioContext);
  assert.equal(tones.startRingback(), true);
  assert.equal(tones.startRingback(), false); // idempotent while active
  assert.equal(tones.isRingbackActive, true);
  assert.equal(startedOscs.length, 2); // 400Hz + 425Hz

  assert.equal(tones.stopRingback(), true);
  assert.equal(tones.isRingbackActive, false);
  assert.equal(tones.stopRingback(), false);

  assert.equal(tones.playConnectedChime(), true);
  assert.equal(tones.playConnectedChime(), false); // plays at most once per call
  assert.equal(tones.hasPlayedChime, true);
  assert.equal(startedOscs.length, 4); // +2 chime notes

  tones.dispose();
  assert.equal(tones.startRingback(), false);
  assert.ok(stoppedOscs.length >= 4);
});
