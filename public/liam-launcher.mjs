import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';
import { clampPopupDimensions, extractTavusSessionList } from './uc3-tavus-helpers.mjs';

const endpoint = 'https://api.peter-n8n.duckdns.org/uc3/liam/calls';
const tavusStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/start';
const tavusEndEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/end';
const TAVUS_START_TIMEOUT_MS = 8000;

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
  async function call(lead, onCreated, { useAvatar = false } = {}) {
    if (active) { active.focus(); return; }
    const popupUrl = useAvatar ? 'liam-call.html?avatar=1' : 'liam-call.html';
    const dims = useAvatar
      ? clampPopupDimensions(960, 640, globalThis.screen?.availWidth, globalThis.screen?.availHeight)
      : { width: 510, height: 500 };
    const child = window.open(popupUrl, '_blank', `popup,width=${dims.width},height=${dims.height}`);
    if (!child) throw new Error('팝업을 허용한 뒤 통화를 다시 시작하세요.');
    active = child;
    const controller = new AbortController();
    let requested = false;
    let callClosed = false;
    let latestToken = null;
    const trackedTavusSessions = [];
    const endedKeys = new Set();

    function endTavusSessions(sessionsList, { keepalive = false } = {}) {
      if (!latestToken || !Array.isArray(sessionsList) || sessionsList.length === 0) {
        return Promise.resolve();
      }
      const pending = [];
      for (const item of sessionsList) {
        if (!item?.character || !item?.conversationId) continue;
        const key = `${item.character}:${item.conversationId}`;
        if (endedKeys.has(key)) continue;
        endedKeys.add(key);
        pending.push({ character: item.character, conversationId: item.conversationId });
      }
      if (pending.length === 0) return Promise.resolve();
      return fetch(tavusEndEndpoint, {
        method: 'POST',
        keepalive,
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + latestToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessions: pending }),
      }).catch(() => {});
    }

    try {
      return await new Promise((resolve, reject) => {
        const cleanup = () => {
          clearInterval(watch);
          clearTimeout(timer);
          window.removeEventListener('message', receive);
          window.removeEventListener('pagehide', handlePageHide);
          controller.abort();
        };
        function close() {
          callClosed = true;
          void endTavusSessions(trackedTavusSessions);
          child.close();
          cleanup();
          resolve('통화 창이 닫혔습니다.');
        }
        function handlePageHide() {
          callClosed = true;
          void endTavusSessions(trackedTavusSessions, { keepalive: true });
          child.close();
          cleanup();
          resolve('통화 창이 닫혔습니다.');
        }
        function fail(message) {
          callClosed = true;
          void endTavusSessions(trackedTavusSessions);
          child.postMessage({ type: 'liam-stop', detail: message }, location.origin);
          cleanup();
          reject(new Error(message));
        }
        async function receive(event) {
          if (event.origin !== location.origin || event.source !== child) return;
          const { type, detail } = event.data ?? {};
          if (type === 'liam-ended') {
            callClosed = true;
            void endTavusSessions(trackedTavusSessions);
            cleanup();
            resolve(detail);
            return;
          }
          if (type === 'liam-status') { setStatus(detail); return; }
          if (type !== 'liam-ready' || requested) return;
          requested = true;
          try {
            await prepare();
            if (!user) { login.hidden = false; return fail('Google 로그인 후 통화를 다시 시작하세요.'); }
            const token = await user.getIdToken();
            latestToken = token;

            const ultravoxPromise = fetch(endpoint, {
              method: 'POST', cache: 'no-store', signal: controller.signal,
              headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
              body: JSON.stringify(lead),
            }).then(async response => {
              if (!response.ok) {
                throw new Error(response.status === 403 ? '이 계정에는 Liam 테스트 권한이 없습니다.' : '통화를 생성하지 못했습니다 (' + response.status + ').');
              }
              const payload = await response.json();
              if (!payload?.callId || new URL(payload.joinUrl).protocol !== 'wss:') {
                throw new Error('통화 연결 응답이 올바르지 않습니다.');
              }
              return payload;
            });

            let tavusTimedOut = false;
            let tavusPromise = null;
            let tavusRace = Promise.resolve({ tavusPayload: null, tavusError: null });

            if (useAvatar) {
              // Intentionally NOT bound to controller.signal so late responses can still be cleaned up via /end.
              tavusPromise = fetch(tavusStartEndpoint, {
                method: 'POST', cache: 'no-store',
                headers: { Authorization: 'Bearer ' + token },
              }).then(async response => {
                if (!response.ok) throw new Error('아바타 연결 실패 (' + response.status + ')');
                return response.json();
              }).then(payload => {
                const issued = extractTavusSessionList(payload);
                if (callClosed || tavusTimedOut) {
                  void endTavusSessions(issued);
                }
                return payload;
              });

              tavusRace = new Promise(resolveRace => {
                const tTimer = setTimeout(() => {
                  tavusTimedOut = true;
                  resolveRace({ tavusPayload: null, tavusError: '아바타 연결 시간이 초과되어 음성 전용으로 진행합니다.' });
                }, TAVUS_START_TIMEOUT_MS);
                tavusPromise.then(
                  payload => {
                    clearTimeout(tTimer);
                    if (tavusTimedOut) return;
                    resolveRace({ tavusPayload: payload, tavusError: null });
                  },
                  err => {
                    clearTimeout(tTimer);
                    if (tavusTimedOut) return;
                    resolveRace({ tavusPayload: null, tavusError: err?.message || '아바타 연결에 실패했습니다.' });
                  }
                );
              });
            }

            const { callId, joinUrl } = await ultravoxPromise;
            const { tavusPayload, tavusError } = await tavusRace;

            if (tavusPayload) {
              trackedTavusSessions.push(...extractTavusSessionList(tavusPayload));
            }

            if (controller.signal.aborted || child.closed || callClosed) {
              callClosed = true;
              void endTavusSessions(trackedTavusSessions);
              return;
            }

            onCreated(callId);
            clearTimeout(timer);
            child.postMessage({
              type: 'liam-join',
              detail: {
                joinUrl,
                customerName: lead.customerName || '',
                useAvatar,
                tavus: tavusPayload,
                tavusError,
              },
            }, location.origin);
          } catch (e) { if (!controller.signal.aborted) fail(e.message); }
        }
        const watch = setInterval(() => { if (child.closed) close(); }, 350);
        const timer = setTimeout(() => fail('연결 시간이 초과되었습니다. 다시 시작하세요.'), 90000);
        window.addEventListener('message', receive);
        window.addEventListener('pagehide', handlePageHide);
      });
    } finally { active = null; }
  }
  return { call, prepare };
}
