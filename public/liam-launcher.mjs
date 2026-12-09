import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';
import { clampPopupDimensions, extractTavusSessionList } from './uc3-tavus-helpers.mjs';
import { normalizeAvatarProvider } from './uc3-simli-helpers.mjs';

const endpoint = 'https://api.peter-n8n.duckdns.org/uc3/liam/calls';
const tavusStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/start';
const tavusEndEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/end';
const simliStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/simli/sessions/start';
const talkingAvatarStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/talking-avatar/sessions/start';
const TAVUS_START_TIMEOUT_MS = 8000;
const SIMLI_START_TIMEOUT_MS = 10000;
const TALKING_AVATAR_START_TIMEOUT_MS = 10000;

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
  async function call(lead, onCreated, { useAvatar = false, avatarProvider = null } = {}) {
    if (active) { active.focus(); return; }
    const provider = normalizeAvatarProvider(avatarProvider, useAvatar);
    const avatarEnabled = provider !== 'none';
    const popupUrl = avatarEnabled ? `liam-call.html?avatar=1&provider=${provider}` : 'liam-call.html';
    const dims = avatarEnabled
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
    const startedCharacters = new Set();

    async function requestAvatarSessions(targetProvider, characters, token) {
      if (targetProvider === 'tavus') {
        const timeoutMs = TAVUS_START_TIMEOUT_MS;
        let timedOut = false;
        const startPromise = fetch(tavusStartEndpoint, {
          method: 'POST',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ characters }),
        }).then(async response => {
          if (!response.ok) throw new Error('아바타 연결 실패 (' + response.status + ')');
          return response.json();
        }).then(payload => {
          const issued = extractTavusSessionList(payload);
          if (callClosed || timedOut) {
            void endTavusSessions(issued);
          } else if (issued.length > 0) {
            trackedTavusSessions.push(...issued);
          }
          return payload;
        });

        return new Promise(resolveRace => {
          const tTimer = setTimeout(() => {
            timedOut = true;
            resolveRace({ payload: null, error: '아바타 연결 시간이 초과되어 음성 전용으로 진행합니다.' });
          }, timeoutMs);
          startPromise.then(
            payload => {
              clearTimeout(tTimer);
              if (timedOut) return;
              resolveRace({ payload, error: null });
            },
            err => {
              clearTimeout(tTimer);
              if (timedOut) return;
              resolveRace({ payload: null, error: err?.message || '아바타 연결에 실패했습니다.' });
            }
          );
        });
      }

      if (targetProvider === 'simli') {
        const timeoutMs = SIMLI_START_TIMEOUT_MS;
        let timedOut = false;
        const startPromise = fetch(simliStartEndpoint, {
          method: 'POST',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ characters }),
        }).then(async response => {
          if (!response.ok) {
            if (response.status === 404 || response.status === 503) {
              throw new Error('Simli 서버 설정이 없어 음성 전용으로 진행합니다.');
            }
            throw new Error('Simli 아바타 연결 실패 (' + response.status + ')');
          }
          return response.json();
        });

        return new Promise(resolveRace => {
          const sTimer = setTimeout(() => {
            timedOut = true;
            resolveRace({ payload: null, error: 'Simli 연결 시간이 초과되어 음성 전용으로 진행합니다.' });
          }, timeoutMs);
          startPromise.then(
            payload => {
              clearTimeout(sTimer);
              if (timedOut) return;
              resolveRace({ payload, error: null });
            },
            err => {
              clearTimeout(sTimer);
              if (timedOut) return;
              resolveRace({ payload: null, error: err?.message || 'Simli 아바타 연결에 실패했습니다.' });
            }
          );
        });
      }

      if (targetProvider === 'talking-avatar') {
        const timeoutMs = TALKING_AVATAR_START_TIMEOUT_MS;
        let timedOut = false;
        const startPromise = fetch(talkingAvatarStartEndpoint, {
          method: 'POST',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ characters }),
        }).then(async response => {
          if (!response.ok) {
            if (response.status === 404 || response.status === 503) {
              throw new Error('Talking Avatar 서버 설정이 없어 음성 전용으로 진행합니다.');
            }
            throw new Error('Talking Avatar 연결 실패 (' + response.status + ')');
          }
          return response.json();
        });

        return new Promise(resolveRace => {
          const taTimer = setTimeout(() => {
            timedOut = true;
            resolveRace({ payload: null, error: 'Talking Avatar 연결 시간이 초과되어 음성 전용으로 진행합니다.' });
          }, timeoutMs);
          startPromise.then(
            payload => {
              clearTimeout(taTimer);
              if (timedOut) return;
              resolveRace({ payload, error: null });
            },
            err => {
              clearTimeout(taTimer);
              if (timedOut) return;
              resolveRace({ payload: null, error: err?.message || 'Talking Avatar 연결에 실패했습니다.' });
            }
          );
        });
      }

      return { payload: null, error: null };
    }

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
          if (type === 'liam-avatar-end') {
            if (detail?.character === 'sarah') {
              const resetProvider = normalizeAvatarProvider(detail?.provider || provider, false);
              startedCharacters.delete(`${resetProvider}:sarah`);
            }
            if (detail?.provider === 'tavus' && detail?.character && detail?.conversationId) {
              void endTavusSessions([{ character: detail.character, conversationId: detail.conversationId }]);
            }
            return;
          }
          if (type === 'liam-avatar-reset-slot') {
            const resetProvider = normalizeAvatarProvider(detail?.provider || provider, false);
            if (detail?.character === 'sarah' && resetProvider !== 'none') {
              startedCharacters.delete(`${resetProvider}:sarah`);
            }
            return;
          }
          if (type === 'liam-avatar-start') {
            const targetProvider = normalizeAvatarProvider(detail?.provider || provider, false);
            const targetChar = detail?.character === 'sarah' ? 'sarah' : null;
            if (!targetChar || targetProvider === 'none' || callClosed) return;
            const dedupKey = `${targetProvider}:${targetChar}`;
            if (startedCharacters.has(dedupKey)) return;
            startedCharacters.add(dedupKey);
            try {
              await prepare();
              if (!user || callClosed) return;
              const freshToken = await user.getIdToken();
              latestToken = freshToken;
              const { payload: nextPayload, error: nextError } = await requestAvatarSessions(
                targetProvider,
                [targetChar],
                freshToken
              );
              if (callClosed || child.closed) return;
              const session = nextPayload?.sessions?.[targetChar] || null;
              child.postMessage({
                type: 'liam-avatar-session',
                detail: {
                  provider: targetProvider,
                  character: targetChar,
                  session,
                  error: session ? null : (nextError || '아바타 연결에 실패했습니다.'),
                },
              }, location.origin);
            } catch (err) {
              if (!callClosed && !child.closed) {
                child.postMessage({
                  type: 'liam-avatar-session',
                  detail: {
                    provider: targetProvider,
                    character: targetChar,
                    session: null,
                    error: err?.message || '아바타 연결에 실패했습니다.',
                  },
                }, location.origin);
              }
            }
            return;
          }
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

            if (provider !== 'none') {
              startedCharacters.add(`${provider}:liam`);
            }
            const avatarRace = provider === 'none'
              ? Promise.resolve({ payload: null, error: null })
              : requestAvatarSessions(provider, ['liam'], token);

            const { callId, joinUrl } = await ultravoxPromise;
            const { payload: avatarPayload, error: avatarError } = await avatarRace;

            const tavusPayload = provider === 'tavus' ? avatarPayload : null;
            const tavusError = provider === 'tavus' ? avatarError : null;
            const simliPayload = provider === 'simli' ? avatarPayload : null;
            const simliError = provider === 'simli' ? avatarError : null;
            const talkingAvatarPayload = provider === 'talking-avatar' ? avatarPayload : null;
            const talkingAvatarError = provider === 'talking-avatar' ? avatarError : null;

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
                useAvatar: avatarEnabled,
                avatarProvider: provider,
                tavus: tavusPayload,
                tavusError,
                simli: simliPayload,
                simliError,
                talkingAvatar: talkingAvatarPayload,
                talkingAvatarError,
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
