import { UltravoxSession } from 'https://esm.sh/ultravox-client@0.3.6';

export { UltravoxSession };

export function connectUc3Session(session, joinUrl, onStatus) {
  session.addEventListener('status', () => onStatus(session.status));
  return session.joinCall(joinUrl);
}
