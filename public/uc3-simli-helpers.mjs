export const SIMLI_SAMPLE_RATE = 16000;
export const SIMLI_CHUNK_SAMPLES = 640;

export function normalizeAvatarProvider(avatarProvider, useAvatar = false) {
  const normalized = String(avatarProvider || '').trim().toLowerCase();
  if (
    normalized === 'tavus' ||
    normalized === 'simli' ||
    normalized === 'talking-avatar' ||
    normalized === 'none'
  ) {
    return normalized;
  }
  return useAvatar ? 'tavus' : 'none';
}

export function int16ToPcmBytes(int16Array) {
  if (!int16Array || int16Array.length === 0) {
    return new Uint8Array(0);
  }
  return new Uint8Array(
    int16Array.buffer,
    int16Array.byteOffset,
    int16Array.byteLength
  );
}

export function createSilencePcm16Bytes(
  sampleRate = SIMLI_SAMPLE_RATE,
  durationMs = 100
) {
  const sampleCount = Math.max(1, Math.round((sampleRate * durationMs) / 1000));
  return new Uint8Array(sampleCount * 2);
}

export function hasAnySimliSession(simliPayload) {
  const sessions = simliPayload?.sessions;
  if (!sessions || typeof sessions !== 'object') return false;
  return Boolean(sessions.liam?.sessionToken || sessions.sarah?.sessionToken);
}
