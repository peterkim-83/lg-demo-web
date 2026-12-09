export const TALKING_AVATAR_SAMPLE_RATE = 24000;
export const TALKING_AVATAR_CHUNK_SAMPLES = 960;

export function encodeTalkingAvatarAudioFrame(
  int16Array,
  sampleRate = TALKING_AVATAR_SAMPLE_RATE,
  playAtMs = 0
) {
  if (!int16Array || int16Array.length === 0) {
    return new Uint8Array(0);
  }
  const pcmBytes = new Uint8Array(
    int16Array.buffer,
    int16Array.byteOffset,
    int16Array.byteLength
  );
  const frame = new Uint8Array(12 + pcmBytes.length);
  const header = new DataView(frame.buffer);
  header.setFloat64(0, Number(playAtMs) || 0, true);
  header.setUint32(8, Number(sampleRate) || TALKING_AVATAR_SAMPLE_RATE, true);
  frame.set(pcmBytes, 12);
  return frame;
}

export function hasAnyTalkingAvatarSession(payload) {
  const sessions = payload?.sessions;
  if (!sessions || typeof sessions !== 'object') return false;
  return Boolean(sessions.liam?.wsUrl || sessions.sarah?.wsUrl);
}
