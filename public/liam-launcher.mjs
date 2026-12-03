import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';

const endpoint = 'https://api.peter-n8n.duckdns.org/uc3/liam/calls';

export function initLiamLauncher(login, setStatus) {
  let authReady;
  let client;
  let user;
  let active;
  async function prepare() {
    if (!authReady) authReady = getFirebaseBrowserAuthClient().then(async firebase => {
      client = firebase;
      await client.auth.authStateReady();
      user = client.auth.currentUser;
      login.hidden = !!user;
      client.authMod.onAuthStateChanged(client.auth, next => {
        user = next;
        login.hidden = !!next;
      });
    }).catch(() => { authReady = null; login.hidden = false; throw new Error('로그인 서비스를 열 수 없습니다.'); });
    return authReady;
  }
  login.onclick = async () => {
    try { await prepare(); await signInWithGoogle(client); }
    catch { setStatus('로그인을 완료하지 못했습니다. 다시 시도하세요.'); }
  };
  async function call(lead, onCreated) {
    if (active) { active.focus(); return; }
    const child = window.open('liam-call.html', '_blank', 'popup,width=510,height=500');
    if (!child) throw new Error('팝업을 허용한 뒤 통화를 다시 시작하세요.');
    active = child;
    const controller = new AbortController();
    let requested = false;
    try {
      return await new Promise((resolve, reject) => {
        const cleanup = () => {
          clearInterval(watch);
          clearTimeout(timer);
          window.removeEventListener('message', receive);
          window.removeEventListener('pagehide', close);
          controller.abort();
        };
        function close() { child.close(); cleanup(); resolve('통화 창이 닫혔습니다.'); }
        function fail(message) {
          child.postMessage({ type: 'liam-stop', detail: message }, location.origin);
          cleanup();
          reject(new Error(message));
        }
        async function receive(event) {
          if (event.origin !== location.origin || event.source !== child) return;
          const { type, detail } = event.data ?? {};
          if (type === 'liam-ended') { cleanup(); resolve(detail); return; }
          if (type === 'liam-status') { setStatus(detail); return; }
          if (type !== 'liam-ready' || requested) return;
          requested = true;
          try {
            await prepare();
            if (!user) { login.hidden = false; return fail('Google 로그인 후 통화를 다시 시작하세요.'); }
            const token = await user.getIdToken();
            const response = await fetch(endpoint, {
              method: 'POST', cache: 'no-store', signal: controller.signal,
              headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
              body: JSON.stringify(lead),
            });
            if (!response.ok) throw new Error(response.status === 403 ? '이 계정에는 Liam 테스트 권한이 없습니다.' : '통화를 생성하지 못했습니다 (' + response.status + ').');
            const { callId, joinUrl } = await response.json();
            if (!callId || new URL(joinUrl).protocol !== 'wss:') throw new Error('통화 연결 응답이 올바르지 않습니다.');
            if (controller.signal.aborted || child.closed) return;
            onCreated(callId);
            clearTimeout(timer);
            child.postMessage({ type: 'liam-join', detail: joinUrl }, location.origin);
          } catch (e) { if (!controller.signal.aborted) fail(e.message); }
        }
        const watch = setInterval(() => { if (child.closed) close(); }, 350);
        const timer = setTimeout(() => fail('연결 시간이 초과되었습니다. 다시 시작하세요.'), 90000);
        window.addEventListener('message', receive);
        window.addEventListener('pagehide', close);
      });
    } finally { active = null; }
  }
  return { call, prepare };
}
