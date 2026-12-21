import { getFirebaseBrowserAuthClient, signInWithGoogle } from './firebase-auth-client.mjs';
import { extractTavusSessionList } from './uc3-tavus-helpers.mjs';
import { normalizeAvatarProvider } from './uc3-simli-helpers.mjs';
import { createUc3CallModalController } from './uc3-call-modal.mjs';

const endpoint = 'https://api.peter-n8n.duckdns.org/uc3/liam/calls';
const tavusStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/start';
const tavusEndEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/tavus/sessions/end';
const simliStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/simli/sessions/start';
const talkingAvatarStartEndpoint = 'https://api.peter-n8n.duckdns.org/uc3/talking-avatar/sessions/start';
const TAVUS_START_TIMEOUT_MS = 8000;
const SIMLI_START_TIMEOUT_MS = 10000;
const TALKING_AVATAR_START_TIMEOUT_MS = 10000;

export function initLiamLauncher(
  login,
  setStatus,
  { modalEl = null, onCallFinished = null, onViewCallLog = null } = {}
) {
  let authReady;
  let client;
  let user;
  let activeRunPromise = null;
  const modalController = modalEl ? createUc3CallModalController(modalEl) : null;

  async function prepare() {
    if (!authReady) {
      authReady = getFirebaseBrowserAuthClient().then(async firebase => {
        client = firebase;
        await client.auth.authStateReady();
        user = client.auth.currentUser;
        login.hidden = !!user;
        client.authMod.onAuthStateChanged(client.auth, next => {
          user = next;
          login.hidden = !!next;
        });
      }).catch(() => {
        authReady = null;
        login.hidden = false;
        throw new Error('로그인 서비스를 열 수 없습니다.');
      });
    }
    return authReady;
  }

  login.onclick = async () => {
    try {
      await prepare();
      await signInWithGoogle(client);
    } catch {
      setStatus('로그인을 완료하지 못했습니다. 다시 시도하세요.');
    }
  };

  async function call(lead, onCreated, { useAvatar = false, avatarProvider = null, audioContext = null } = {}) {
    if (activeRunPromise) return activeRunPromise;
    if (!modalController) {
      throw new Error('통화 모달을 찾을 수 없습니다.');
    }

    const provider = normalizeAvatarProvider(avatarProvider, useAvatar);
    let latestToken = null;
    const trackedTavusSessions = [];
    const endedKeys = new Set();
    let startedCharacters = new Set();
    let callClosed = false;
    let lastEndMessage = '통화가 종료되었습니다.';

    function endTavusSessions({ singleSession = null, keepalive = false } = {}) {
      const list = singleSession ? [singleSession] : trackedTavusSessions;
      if (!latestToken || !Array.isArray(list) || list.length === 0) {
        return Promise.resolve();
      }
      const pending = [];
      for (const item of list) {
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

    async function requestAvatarSessions(targetProvider, characters, token, signal) {
      if (targetProvider === 'tavus') {
        const timeoutMs = TAVUS_START_TIMEOUT_MS;
        let timedOut = false;
        const startPromise = fetch(tavusStartEndpoint, {
          method: 'POST',
          cache: 'no-store',
          signal,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ characters }),
        }).then(async response => {
          if (!response.ok) throw new Error('아바타 연결 실패 (' + response.status + ')');
          return response.json();
        }).then(payload => {
          const issued = extractTavusSessionList(payload);
          if (callClosed || timedOut) {
            void endTavusSessions();
            for (const s of issued) void endTavusSessions({ singleSession: s });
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
          signal,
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
          signal,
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

    async function createCallAndAvatar(targetProvider, signal, { onEarlyAvatarPayload } = {}) {
      await prepare();
      if (!user) {
        login.hidden = false;
        throw new Error('Google 로그인 후 통화를 다시 시작하세요.');
      }
      const token = await user.getIdToken();
      latestToken = token;
      callClosed = false;
      startedCharacters = new Set();

      const ultravoxPromise = fetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        signal,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(lead),
      }).then(async response => {
        if (!response.ok) {
          throw new Error(
            response.status === 403
              ? '이 계정에는 Liam 테스트 권한이 없습니다.'
              : '통화를 생성하지 못했습니다 (' + response.status + ').'
          );
        }
        const payload = await response.json();
        if (!payload?.callId || new URL(payload.joinUrl).protocol !== 'wss:') {
          throw new Error('통화 연결 응답이 올바르지 않습니다.');
        }
        return payload;
      });

      const initialCharacters = targetProvider === 'talking-avatar' ? ['liam', 'sarah'] : ['liam'];
      if (targetProvider !== 'none') {
        startedCharacters.add(`${targetProvider}:liam`);
      }
      const avatarRace = targetProvider === 'none'
        ? Promise.resolve({ payload: null, error: null })
        : requestAvatarSessions(targetProvider, initialCharacters, token, signal).then(res => {
          if (res?.payload?.sessions?.sarah?.wsUrl) {
            startedCharacters.add(`${targetProvider}:sarah`);
          }
          if (!callClosed && targetProvider === 'talking-avatar' && res?.payload) {
            try {
              onEarlyAvatarPayload?.(targetProvider, res.payload);
            } catch {}
          }
          return res;
        });

      const { callId, joinUrl } = await ultravoxPromise;
      const { payload: avatarPayload, error: avatarError } = await avatarRace;

      return {
        callId,
        joinUrl,
        tavus: targetProvider === 'tavus' ? avatarPayload : null,
        tavusError: targetProvider === 'tavus' ? avatarError : null,
        simli: targetProvider === 'simli' ? avatarPayload : null,
        simliError: targetProvider === 'simli' ? avatarError : null,
        talkingAvatar: targetProvider === 'talking-avatar' ? avatarPayload : null,
        talkingAvatarError: targetProvider === 'talking-avatar' ? avatarError : null,
      };
    }

    async function requestSarahAvatarSession(targetProvider) {
      if (targetProvider === 'none' || callClosed) return { session: null, error: null };
      const dedupKey = `${targetProvider}:sarah`;
      if (startedCharacters.has(dedupKey)) return { session: null, error: null };
      startedCharacters.add(dedupKey);
      try {
        await prepare();
        if (!user || callClosed) return { session: null, error: '인증 정보를 확인할 수 없습니다.' };
        const freshToken = await user.getIdToken();
        latestToken = freshToken;
        const { payload, error } = await requestAvatarSessions(targetProvider, ['sarah'], freshToken);
        const session = payload?.sessions?.sarah || null;
        return { session, error: session ? null : (error || '아바타 연결에 실패했습니다.') };
      } catch (err) {
        return { session: null, error: err?.message || '아바타 연결에 실패했습니다.' };
      }
    }

    activeRunPromise = new Promise(resolve => {
      const handleModalClose = () => {
        callClosed = true;
        modalEl.removeEventListener('close', handleModalClose);
        window.removeEventListener('pagehide', handlePageHide);
        activeRunPromise = null;
        resolve(lastEndMessage);
      };

      const handlePageHide = () => {
        callClosed = true;
        void endTavusSessions({ keepalive: true });
      };

      modalEl.addEventListener('close', handleModalClose);
      window.addEventListener('pagehide', handlePageHide);

      void modalController.startSession({
        lead,
        useAvatar,
        avatarProvider: provider,
        audioContext,
        prepareAuth: prepare,
        createCallAndAvatar,
        requestSarahAvatarSession,
        endTavusSessions,
        onCallCreated(callId) {
          onCreated?.(callId);
        },
        onCallEnded({ callId, message, hadError }) {
          callClosed = true;
          lastEndMessage = message || '통화가 종료되었습니다.';
          void endTavusSessions();
          onCallFinished?.({ callId, message: lastEndMessage, hadError });
        },
        onViewCallLog() {
          onViewCallLog?.();
        },
      });
    });

    return activeRunPromise;
  }

  function updateCallLogStatus(info) {
    modalController?.updateCallLogStatus(info);
  }

  return { call, prepare, updateCallLogStatus };
}
