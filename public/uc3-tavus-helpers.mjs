export const TARGET_SAMPLE_RATE = 24000;
export const CHUNK_SAMPLES = 960;
export const SILENCE_RMS_THRESHOLD = 0.0025;

export function shouldForwardEchoChunk({ ultravoxStatus, rms, sentChunkCount, threshold = SILENCE_RMS_THRESHOLD }) {
  if (ultravoxStatus !== 'speaking' && sentChunkCount === 0) return false;
  if (sentChunkCount === 0) return rms >= threshold;
  return ultravoxStatus === 'speaking';
}

export const REMOTE_DISCONNECT_DRAIN_LOCKED_MS = 850;
export const REMOTE_DISCONNECT_DRAIN_LOW_LATENCY_MS = 250;
export const HANDOFF_DRAIN_LOCKED_MS = 950;
export const HANDOFF_DRAIN_LOW_LATENCY_MS = 180;
export const HANDOFF_EARLY_SWITCH_HEADROOM_MS = 220;

export function computeHandoffDrainMs({
  hasAvatarBridge = false,
  syncMode = 'locked',
  lastSpeakingEndedAt = 0,
  now = Date.now(),
  lockedDrainMs = HANDOFF_DRAIN_LOCKED_MS,
  lowLatencyDrainMs = HANDOFF_DRAIN_LOW_LATENCY_MS,
} = {}) {
  if (!hasAvatarBridge) return 0;
  const windowMs = syncMode === 'locked' ? lockedDrainMs : lowLatencyDrainMs;
  if (windowMs <= 0) return 0;
  if (!Number.isFinite(lastSpeakingEndedAt) || lastSpeakingEndedAt <= 0) return windowMs;
  const elapsed = Math.max(0, now - lastSpeakingEndedAt);
  return Math.max(0, windowMs - elapsed);
}

export function computeDisconnectDrainMs({
  hasAvatarBridge = false,
  syncMode = 'locked',
  lastStatus = 'idle',
  lastSpeakingEndedAt = 0,
  now = Date.now(),
  lockedDrainMs = REMOTE_DISCONNECT_DRAIN_LOCKED_MS,
  lowLatencyDrainMs = REMOTE_DISCONNECT_DRAIN_LOW_LATENCY_MS,
} = {}) {
  if (!hasAvatarBridge) return 0;
  const windowMs = syncMode === 'locked' ? lockedDrainMs : lowLatencyDrainMs;
  if (windowMs <= 0) return 0;
  if (lastStatus === 'speaking') return windowMs;
  if (!Number.isFinite(lastSpeakingEndedAt) || lastSpeakingEndedAt <= 0) return 0;
  const elapsed = Math.max(0, now - lastSpeakingEndedAt);
  return Math.max(0, windowMs - elapsed);
}

export function clampPopupDimensions(desiredWidth, desiredHeight, availWidth, availHeight) {
  const safeAvailW = Number.isFinite(availWidth) && availWidth > 0 ? availWidth : desiredWidth;
  const safeAvailH = Number.isFinite(availHeight) && availHeight > 0 ? availHeight : desiredHeight;
  const width = Math.max(360, Math.min(Math.round(desiredWidth), Math.floor(safeAvailW * 0.92)));
  const height = Math.max(420, Math.min(Math.round(desiredHeight), Math.floor(safeAvailH * 0.88)));
  return { width, height };
}

export function resampleToPcm16Mono(inputFloat32, inputSampleRate, targetSampleRate = TARGET_SAMPLE_RATE, state = { pos: 0, prevSample: 0, hasPrev: false }) {
  if (!inputFloat32 || inputFloat32.length === 0 || !Number.isFinite(inputSampleRate) || inputSampleRate <= 0 || !Number.isFinite(targetSampleRate) || targetSampleRate <= 0) {
    return new Int16Array(0);
  }
  const len = inputFloat32.length;
  const step = inputSampleRate / targetSampleRate;
  let pos = Number.isFinite(state.pos) ? state.pos : 0;
  const hasPrev = Boolean(state.hasPrev);
  const prevSample = Number.isFinite(state.prevSample) ? state.prevSample : 0;
  const out = [];

  while (pos < len) {
    let sample;
    if (pos < 0) {
      const frac = pos + 1;
      sample = prevSample + (inputFloat32[0] - prevSample) * frac;
    } else {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = inputFloat32[idx];
      if (idx + 1 >= len) {
        if (frac > 1e-6) break;
        sample = s0;
      } else {
        sample = s0 + (inputFloat32[idx + 1] - s0) * frac;
      }
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    out.push(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767));
    pos += step;
  }

  state.pos = pos - len;
  state.prevSample = inputFloat32[len - 1];
  state.hasPrev = true;
  void hasPrev;
  return Int16Array.from(out);
}

export function computeInt16Rms(int16Array) {
  if (!int16Array || int16Array.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < int16Array.length; i++) {
    const norm = int16Array[i] / 32768;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / int16Array.length);
}

export function encodeInt16ToBase64(int16Array) {
  if (!int16Array || int16Array.length === 0) return '';
  const bytes = new Uint8Array(int16Array.buffer, int16Array.byteOffset, int16Array.byteLength);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function createSilencePcm16Base64(sampleRate = TARGET_SAMPLE_RATE, durationMs = 40) {
  const sampleCount = Math.max(1, Math.round((sampleRate * durationMs) / 1000));
  return encodeInt16ToBase64(new Int16Array(sampleCount));
}

export function buildTavusEchoMessage({ conversationId, audioBase64, inferenceId, done = false, sampleRate = TARGET_SAMPLE_RATE }) {
  return {
    message_type: 'conversation',
    event_type: 'conversation.echo',
    conversation_id: conversationId,
    properties: {
      modality: 'audio',
      inference_id: inferenceId,
      audio: audioBase64,
      done: Boolean(done),
      sample_rate: sampleRate,
    },
  };
}

export function buildTavusInterruptMessage(conversationId) {
  return {
    message_type: 'conversation',
    event_type: 'conversation.interrupt',
    conversation_id: conversationId,
  };
}

const SARAH_PREWARM_PATTERNS = [
  /\b(?:bring(?:\s+in)?|connect(?:\s+you)?\s+with|hand(?:\s+you)?\s+over\s+to|pass(?:\s+you)?\s+(?:over\s+)?to|transfer(?:\s+you)?\s+to|put(?:\s+you)?\s+through\s+to)\s+sarah\b/i,
  /\bsarah\b[^.!?]{0,80}\b(?:specialist|walk you through|technical specs|take over)\b/i,
  /\b(?:bring(?:\s+in)?|connect(?:\s+you)?\s+with|hand(?:\s+you)?\s+over\s+to|transfer(?:\s+you)?\s+to)\s+(?:our|a|an)\s+(?:commercial\s+)?display\s+specialist\b/i,
];

export function isHandoffInvokingMessage(msg) {
  if (msg?.type !== 'invoking_tool') return false;
  const toolName = String(msg?.toolName || '').replace(/[-_\s]/g, '').toLowerCase();
  return toolName === 'handoff';
}

export function shouldPrewarmSarahForAgentTranscript(text) {
  const normalized = String(text || '').trim();
  if (!normalized) return false;
  return SARAH_PREWARM_PATTERNS.some(pattern => pattern.test(normalized));
}

export function createCharacterController({ initial = 'liam', onChange, onHandoffArmed } = {}) {
  let active = initial === 'sarah' ? 'sarah' : 'liam';
  let autoLatched = false;
  let manualLocked = false;
  let handoffArmed = false;
  let armedOrdinal = null;

  const SARAH_INTRO_PATTERNS = [
    /\b(?:i['’]?m|i am|my name is)\s+sarah\b/i,
    /\bsarah\s+here\b/i,
    /^\s*(?:hi|hello|hey|g['’]?day)[^.!?]{0,30}\b(?:this is|it['’]?s)\s+sarah\b/i,
  ];

  function commit(next, reason) {
    if (next === active) return false;
    active = next;
    onChange?.(active, reason);
    return true;
  }

  return {
    get activeCharacter() { return active; },
    get isAutoLatched() { return autoLatched; },
    get isManualLocked() { return manualLocked; },
    get isHandoffArmed() { return handoffArmed; },

    handleDataMessage(msg, { ultravoxStatus = 'idle', latestAgentOrdinal = null } = {}) {
      if (autoLatched || manualLocked || active === 'sarah') return false;
      if (msg?.type !== 'tool_used') return false;
      const toolName = String(msg?.toolName || '').replace(/[-_\s]/g, '').toLowerCase();
      if (toolName !== 'handoff') return false;
      if (ultravoxStatus === 'speaking') {
        if (!handoffArmed) {
          handoffArmed = true;
          armedOrdinal = Number.isFinite(latestAgentOrdinal) ? latestAgentOrdinal : null;
          onHandoffArmed?.();
        }
        return false;
      }
      handoffArmed = false;
      armedOrdinal = null;
      autoLatched = true;
      return commit('sarah', 'tool_used');
    },

    handleStatusChange(prevStatus, nextStatus) {
      if (!handoffArmed || autoLatched || manualLocked || active === 'sarah') return false;
      if (prevStatus === 'speaking' && nextStatus !== 'speaking') {
        handoffArmed = false;
        armedOrdinal = null;
        autoLatched = true;
        return commit('sarah', 'tool_used_after_speech');
      }
      return false;
    },

    handleAgentTranscript(text, { ordinal = null } = {}) {
      if (autoLatched || manualLocked || active === 'sarah') return false;
      if (handoffArmed) {
        if (Number.isFinite(ordinal) && Number.isFinite(armedOrdinal)) {
          if (ordinal > armedOrdinal) {
            handoffArmed = false;
            armedOrdinal = null;
            autoLatched = true;
            return commit('sarah', 'tool_used_next_turn');
          }
          return false;
        }
      }
      const normalized = String(text || '').trim();
      if (!normalized) return false;
      if (!SARAH_INTRO_PATTERNS.some(pattern => pattern.test(normalized))) return false;
      handoffArmed = false;
      armedOrdinal = null;
      autoLatched = true;
      return commit('sarah', 'transcript');
    },

    manualSwitch(nextCharacter) {
      const target = nextCharacter === 'liam' || nextCharacter === 'sarah'
        ? nextCharacter
        : (active === 'liam' ? 'sarah' : 'liam');
      handoffArmed = false;
      armedOrdinal = null;
      manualLocked = true;
      if (target !== active) commit(target, 'manual');
      return active;
    },
  };
}

export function createTranscriptStore({ customerName = '' } = {}) {
  const entries = new Map();
  const userLabel = String(customerName || '').trim() || 'Customer';

  function labelFor(speaker, character) {
    if (speaker === 'user') return userLabel;
    return character === 'sarah' ? 'Sarah' : 'Liam';
  }

  return {
    update(transcripts, activeCharacter) {
      const list = Array.isArray(transcripts) ? transcripts : [];
      list.forEach((item, index) => {
        if (!item) return;
        const cleanText = String(item.text || '').trim();
        const key = Number.isFinite(item.ordinal) ? item.ordinal : index;
        const existing = entries.get(key);
        if (!existing && !cleanText) return;
        if (!existing || existing.speaker !== item.speaker) {
          if (!cleanText) return;
          const character = item.speaker === 'agent'
            ? (activeCharacter === 'sarah' ? 'sarah' : 'liam')
            : 'user';
          entries.set(key, {
            ordinal: key,
            speaker: item.speaker,
            character,
            speakerLabel: labelFor(item.speaker, character),
            text: cleanText,
            isFinal: Boolean(item.isFinal),
          });
        } else {
          existing.text = cleanText || existing.text;
          existing.isFinal = Boolean(item.isFinal);
        }
      });
      return Array.from(entries.values()).sort((a, b) => a.ordinal - b.ordinal);
    },

    retagAgentOrdinal(ordinal, character) {
      const entry = entries.get(ordinal);
      if (!entry || entry.speaker !== 'agent') return false;
      const nextChar = character === 'sarah' ? 'sarah' : 'liam';
      entry.character = nextChar;
      entry.speakerLabel = labelFor('agent', nextChar);
      return true;
    },

    list() {
      return Array.from(entries.values()).sort((a, b) => a.ordinal - b.ordinal);
    },
  };
}

export function extractTavusSessionList(tavusPayload) {
  const sessions = tavusPayload?.sessions;
  if (!sessions || typeof sessions !== 'object') return [];
  const result = [];
  for (const character of ['liam', 'sarah']) {
    const entry = sessions[character];
    if (entry?.conversationId) {
      result.push({ character, conversationId: String(entry.conversationId) });
    }
  }
  return result;
}
