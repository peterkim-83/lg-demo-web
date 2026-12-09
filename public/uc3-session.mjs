import { UltravoxSession } from 'https://esm.sh/ultravox-client@0.6.0';

export { UltravoxSession };

export const LIAM_ADDITIONAL_MESSAGES = Object.freeze(['invoking_tool', 'tool_used', 'call_event', 'debug']);

export function connectUc3Session(session, joinUrl, onStatus) {
  session.addEventListener('status', () => onStatus(session.status));
  return session.joinCall(joinUrl);
}
