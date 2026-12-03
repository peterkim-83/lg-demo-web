import { UltravoxSession, connectUc3Session } from './uc3-session.mjs';

const parentWindow = window.opener;
const status = document.querySelector('#call-status');
const end = document.querySelector('#call-end');
const send = (type, detail) => parentWindow?.postMessage({ type, detail }, location.origin);
let session;
let ended = false;
let received = false;

async function finish(message = '통화가 종료되었습니다.') {
  if (ended) return;
  ended = true;
  end.disabled = true;
  try { await session?.leaveCall(); }
  finally {
    status.textContent = message;
    send('liam-ended', message);
    end.textContent = '창 닫기';
    end.disabled = false;
  }
}
end.onclick = () => ended ? window.close() : finish();
window.addEventListener('pagehide', () => { void finish(); });
window.addEventListener('message', async event => {
  if (event.origin !== location.origin || event.source !== parentWindow || ended) return;
  if (event.data?.type === 'liam-stop') return finish(event.data.detail);
  if (event.data?.type !== 'liam-join' || received) return;
  received = true;
  try {
    session = new UltravoxSession();
    session.addEventListener('transcripts', () => {
      const last = session.transcripts.at(-1);
      if (last) document.querySelector('#call-turn').textContent = last.text;
    });
    const labels = { connecting: '연결 중', idle: '통화 중', listening: '듣는 중', thinking: '답변 준비 중', speaking: 'Liam이 말하는 중', disconnecting: '종료 중' };
    await connectUc3Session(session, event.data.detail, state => {
      if (ended) return;
      if (state === 'disconnected') return void finish();
      status.textContent = labels[state] || '연결 중';
      send('liam-status', status.textContent);
    });
  } catch { await finish('음성 연결에 실패했습니다. 마이크 권한을 확인한 뒤 다시 시작하세요.'); }
});

async function ready() {
  if (!parentWindow) return finish('Voice Agent Callbot에서 통화를 시작하세요.');
  try {
    // Check permission before allocating a call. The SDK owns its own track.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    if (ended) return;
    status.textContent = 'Liam에게 연결하고 있습니다.';
    send('liam-ready');
  } catch { await finish('마이크를 사용할 수 없습니다. 권한과 입력 장치를 확인하세요.'); }
}
void ready();
