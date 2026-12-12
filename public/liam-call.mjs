import { LIAM_ADDITIONAL_MESSAGES, UltravoxSession, connectUc3Session } from './uc3-session.mjs';
import {
  computeDisconnectDrainMs,
  createCharacterController,
  createTranscriptStore,
  isHandoffInvokingMessage,
  shouldPrewarmSarahForAgentTranscript,
} from './uc3-tavus-helpers.mjs';
import { createTavusBridge } from './uc3-tavus-bridge.mjs';
import { createSimliBridge } from './uc3-simli-bridge.mjs';
import { hasAnySimliSession, normalizeAvatarProvider } from './uc3-simli-helpers.mjs';
import { createTalkingAvatarBridge } from './uc3-talking-avatar-bridge.mjs';
import { hasAnyTalkingAvatarSession } from './uc3-talking-avatar-helpers.mjs';
import { createCallToneController } from './uc3-call-tones.mjs';

const CHARACTER_META = {
  liam: {
    badge: 'Liam · Lead Assistant',
    title: 'Liam과 브라우저 통화',
    speaking: 'Liam 말하는 중',
  },
  sarah: {
    badge: 'Sarah · Display Specialist',
    title: 'Sarah와 브라우저 통화',
    speaking: 'Sarah 말하는 중',
  },
};

const parentWindow = window.opener;
const params = new URLSearchParams(location.search);
const initialAvatarMode = params.get('avatar') === '1';
const initialAvatarProvider = normalizeAvatarProvider(params.get('provider'), initialAvatarMode);

const avatarStage = document.querySelector('#avatar-stage');
const videoLiam = document.querySelector('#avatar-video-liam');
const videoSarah = document.querySelector('#avatar-video-sarah');
const audioLiam = document.querySelector('#avatar-audio-liam');
const audioSarah = document.querySelector('#avatar-audio-sarah');
const avatarFallback = document.querySelector('#avatar-fallback');
const avatarFallbackText = document.querySelector('#avatar-fallback-text');
const unlockBtn = document.querySelector('#audio-unlock-btn');
const characterBadge = document.querySelector('#character-badge');
const characterSwitchBtn = document.querySelector('#character-switch-btn');
const syncModeBtn = document.querySelector('#sync-mode-btn');
const copyLogBtn = document.querySelector('#copy-log-btn');
const statusPill = document.querySelector('#call-status-pill');
const callTitle = document.querySelector('#call-title');
const statusEl = document.querySelector('#call-status');
const transcriptEl = document.querySelector('#call-transcript');
const muteBtn = document.querySelector('#call-mute');
const endBtn = document.querySelector('#call-end');

const send = (type, detail) => parentWindow?.postMessage({ type, detail }, location.origin);

if (initialAvatarMode) {
  document.body.classList.add('is-avatar-mode');
  avatarStage.hidden = false;
}

let session;
let audioContext;
let toneController = null;
let avatarBridge = null;
let characterController = null;
let transcriptStore = null;
let latestBridgeState = { activeCharacter: 'liam', syncMode: 'locked', slots: { liam: 'connecting', sarah: 'connecting' }, hasAudio: { liam: false, sarah: false } };
let syncMode = 'locked';
let avatarModeEnabled = initialAvatarMode;
let activeAvatarProvider = initialAvatarProvider;
let fallbackOverrideMessage = '';
let switchPulseTimer = null;
let lastRenderedDisplayCharacter = 'liam';
let lastSpeakingEndedAt = 0;
let latestAgentOrdinal = null;
let hasConnected = false;
let lastStatus = 'idle';
let ended = false;
let received = false;
const SARAH_PREWARM_TTL_MS = 25000;

let sarahSessionRequested = false;
let sarahSessionFailedMessage = '';
let pendingSarahSession = null;
let liamStoppedAfterHandoff = false;
let sarahPrewarmTimer = null;
let disconnectDrainTimer = null;
let drainingDisconnect = false;

const callJoinAt = performance.now();
const timelineLog = [];
const seenAgentOrdinals = new Set();
const loggedFinalAgentOrdinals = new Set();
window.__UC3_HANDOFF_LOG__ = timelineLog;

function logTimeline(event, detail = {}) {
  const entry = {
    tMs: Math.round(performance.now() - callJoinAt),
    iso: new Date().toISOString(),
    event,
    ...detail,
  };
  timelineLog.push(entry);
  console.info('[uc3-timeline]', `+${entry.tMs}ms`, event, detail);
}

function updateUnlockBanner() {
  if (!audioContext || ended) {
    unlockBtn.hidden = true;
    return;
  }
  unlockBtn.hidden = audioContext.state !== 'suspended';
}

unlockBtn.onclick = async () => {
  try { await audioContext?.resume(); } catch {}
  for (const media of [videoLiam, videoSarah, audioLiam, audioSarah]) {
    if (media?.srcObject) media.play().catch(() => {});
  }
  if (!hasConnected && !ended) {
    toneController?.startRingback();
  }
  avatarBridge?.setSyncMode(syncMode);
  updateUnlockBanner();
};

function renderSyncModeButton() {
  if (!syncModeBtn) return;
  const locked = syncMode === 'locked';
  const providerLabel = activeAvatarProvider === 'simli'
    ? 'Simli'
    : (activeAvatarProvider === 'talking-avatar' ? 'Talking Avatar' : 'Tavus');
  syncModeBtn.classList.toggle('is-locked', locked);
  syncModeBtn.textContent = locked ? '완벽 싱크' : '저지연';
  syncModeBtn.title = locked
    ? `현재: 완벽 싱크 (${providerLabel} 0ms 립싱크 · 클릭 시 저지연 전환)`
    : '현재: 저지연 (Ultravox 즉시 응답 · 클릭 시 완벽 싱크 전환)';
}

function renderAvatarStage() {
  if (!avatarModeEnabled) return;
  const active = avatarBridge
    ? (latestBridgeState.activeCharacter || 'liam')
    : (characterController?.activeCharacter || 'liam');
  const meta = CHARACTER_META[active];
  characterBadge.textContent = meta.badge;
  callTitle.textContent = meta.title;

  if (active !== lastRenderedDisplayCharacter) {
    lastRenderedDisplayCharacter = active;
    clearTimeout(switchPulseTimer);
    characterBadge.classList.add('is-switching');
    switchPulseTimer = setTimeout(() => characterBadge.classList.remove('is-switching'), 1200);
  }

  videoLiam.classList.toggle('is-active', active === 'liam');
  videoSarah.classList.toggle('is-active', active === 'sarah');

  const slotStatus = latestBridgeState.slots[active];
  if (fallbackOverrideMessage && (!avatarBridge || slotStatus !== 'ready')) {
    avatarFallback.hidden = false;
    avatarFallbackText.textContent = fallbackOverrideMessage;
    return;
  }

  if (slotStatus === 'ready') {
    avatarFallback.hidden = true;
    return;
  }

  avatarFallback.hidden = false;
  if (slotStatus === 'connecting' || (active === 'sarah' && slotStatus === 'unavailable' && sarahSessionRequested && !sarahSessionFailedMessage)) {
    avatarFallbackText.textContent = `${active === 'sarah' ? 'Sarah' : 'Liam'} 아바타를 연결하고 있습니다...`;
  } else if (active === 'sarah' && sarahSessionFailedMessage) {
    avatarFallbackText.textContent = sarahSessionFailedMessage;
  } else if (slotStatus === 'ended') {
    avatarFallbackText.textContent = '아바타 연결이 종료되었습니다 · 음성 통화 유지 중';
  } else {
    avatarFallbackText.textContent = '음성 전용 모드로 통화 중';
  }
}

function renderTranscripts() {
  if (!transcriptStore) return;
  const items = transcriptStore.list();
  if (items.length === 0) {
    if (!transcriptEl.querySelector('.transcript-empty')) {
      const empty = document.createElement('p');
      empty.className = 'transcript-empty';
      empty.textContent = '통화가 시작되면 실시간 대화가 여기에 표시됩니다.';
      transcriptEl.replaceChildren(empty);
    }
    return;
  }

  const emptyEl = transcriptEl.querySelector('.transcript-empty');
  if (emptyEl) emptyEl.remove();

  const distanceFromBottom = transcriptEl.scrollHeight - transcriptEl.scrollTop - transcriptEl.clientHeight;
  const shouldStickToBottom = distanceFromBottom < 48;

  const existingNodes = new Map();
  for (const child of transcriptEl.children) {
    if (child.dataset?.ordinal !== undefined) {
      existingNodes.set(child.dataset.ordinal, child);
    }
  }

  for (const item of items) {
    const key = String(item.ordinal);
    const nextClass = `transcript-turn is-${item.character}${item.isFinal ? '' : ' is-partial'}`;
    let row = existingNodes.get(key);
    if (!row) {
      row = document.createElement('div');
      row.dataset.ordinal = key;
      row.className = nextClass;

      const badge = document.createElement('span');
      badge.className = 'transcript-speaker';
      badge.textContent = item.speakerLabel;

      const text = document.createElement('p');
      text.className = 'transcript-text';
      text.textContent = item.text;

      row.append(badge, text);
      transcriptEl.appendChild(row);
    } else {
      if (row.className !== nextClass) row.className = nextClass;
      const badge = row.firstElementChild;
      const text = row.lastElementChild;
      if (badge && badge.textContent !== item.speakerLabel) badge.textContent = item.speakerLabel;
      if (text && text.textContent !== item.text) text.textContent = item.text;
    }
  }

  if (shouldStickToBottom) {
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }
}

function syncMuteButton() {
  if (!session) return;
  const muted = Boolean(session.isMicMuted);
  muteBtn.classList.toggle('is-muted', muted);
  muteBtn.textContent = muted ? '🔇 음소거 해제' : '🎙️ 음소거';
}

async function finish(message = '통화가 종료되었습니다.', { graceful = false } = {}) {
  if (ended) return;
  ended = true;
  clearSarahPrewarmTimer();
  clearDisconnectDrainTimer();
  endBtn.disabled = true;
  muteBtn.disabled = true;
  characterSwitchBtn.disabled = true;
  if (syncModeBtn) syncModeBtn.disabled = true;
  unlockBtn.hidden = true;
  try {
    toneController?.dispose();
    toneController = null;
  } catch {}
  try {
    if (avatarBridge) {
      await avatarBridge.dispose({ graceful });
      avatarBridge = null;
    }
  } catch {}
  try { await session?.leaveCall(); } catch {}
  try {
    if (audioContext && audioContext.state !== 'closed') {
      await audioContext.close();
    }
  } catch {}
  statusEl.textContent = message;
  statusPill.textContent = '종료됨';
  logTimeline('call_finished', { message });
  if (avatarModeEnabled) {
    avatarFallback.classList.add('is-ended');
    avatarFallback.hidden = false;
    avatarFallbackText.textContent = message;
  }
  send('liam-ended', message);
  endBtn.textContent = '창 닫기';
  endBtn.disabled = false;
}

endBtn.onclick = () => (ended ? window.close() : finish());
muteBtn.onclick = () => {
  if (!session || ended) return;
  session.toggleMicMute();
  syncMuteButton();
};
characterSwitchBtn.onclick = () => {
  if (!characterController || ended) return;
  characterController.manualSwitch();
};
if (syncModeBtn) {
  syncModeBtn.onclick = () => {
    if (ended) return;
    syncMode = syncMode === 'locked' ? 'low-latency' : 'locked';
    renderSyncModeButton();
    avatarBridge?.setSyncMode(syncMode);
    logTimeline('sync_mode_toggled', { syncMode });
  };
  renderSyncModeButton();
}
if (copyLogBtn) {
  copyLogBtn.onclick = async () => {
    const text = timelineLog.map(entry => JSON.stringify(entry)).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copyLogBtn.textContent = '복사됨';
      setTimeout(() => { copyLogBtn.textContent = '로그 복사'; }, 1500);
    } catch {
      console.info('[uc3-timeline-dump]\n' + text);
      copyLogBtn.textContent = '콘솔 출력';
      setTimeout(() => { copyLogBtn.textContent = '로그 복사'; }, 1500);
    }
  };
}
window.addEventListener('keydown', event => {
  if (ended || !avatarModeEnabled || !characterSwitchBtn || characterSwitchBtn.hidden) return;
  if (event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    characterController?.manualSwitch();
  }
});
window.addEventListener('pagehide', () => { void finish(); });

function clearSarahPrewarmTimer() {
  if (sarahPrewarmTimer !== null) {
    clearTimeout(sarahPrewarmTimer);
    sarahPrewarmTimer = null;
  }
}

function clearDisconnectDrainTimer() {
  if (disconnectDrainTimer !== null) {
    clearTimeout(disconnectDrainTimer);
    disconnectDrainTimer = null;
  }
  drainingDisconnect = false;
}

function cancelUnusedSarahPrewarm() {
  sarahPrewarmTimer = null;
  if (ended || !avatarModeEnabled || activeAvatarProvider === 'none') return;
  if (characterController?.activeCharacter === 'sarah' || characterController?.isHandoffArmed) return;
  sarahSessionRequested = false;
  pendingSarahSession = null;
  sarahSessionFailedMessage = '';
  logTimeline('avatar_sarah_prewarm_expired', { provider: activeAvatarProvider });
  if (avatarBridge) {
    void Promise.resolve(avatarBridge.stopCharacter('sarah')).then(stoppedId => {
      if (activeAvatarProvider === 'tavus' && stoppedId) {
        send('liam-avatar-end', {
          provider: 'tavus',
          character: 'sarah',
          conversationId: stoppedId,
        });
      } else {
        send('liam-avatar-reset-slot', {
          provider: activeAvatarProvider,
          character: 'sarah',
        });
      }
    });
  } else {
    send('liam-avatar-reset-slot', {
      provider: activeAvatarProvider,
      character: 'sarah',
    });
  }
}

function requestSarahAvatar(reason = 'handoff') {
  if (!avatarModeEnabled || activeAvatarProvider === 'none' || ended) return;
  if (!String(reason).startsWith('prewarm_')) {
    clearSarahPrewarmTimer();
  }
  if (sarahSessionRequested) return;
  sarahSessionRequested = true;
  if (String(reason).startsWith('prewarm_')) {
    clearSarahPrewarmTimer();
    sarahPrewarmTimer = setTimeout(cancelUnusedSarahPrewarm, SARAH_PREWARM_TTL_MS);
  }
  logTimeline('avatar_sarah_requested', { provider: activeAvatarProvider, reason });
  send('liam-avatar-start', { provider: activeAvatarProvider, character: 'sarah' });
  renderAvatarStage();
}

window.addEventListener('message', async event => {
  if (event.origin !== location.origin || event.source !== parentWindow || ended) return;
  if (event.data?.type === 'liam-stop') return finish(event.data.detail);
  if (event.data?.type === 'liam-avatar-session') {
    const detail = event.data.detail || {};
    if (detail.character !== 'sarah' || detail.provider !== activeAvatarProvider) return;
    if (detail.session) {
      sarahSessionFailedMessage = '';
      if (avatarBridge) {
        avatarBridge.startCharacter('sarah', detail.session);
      } else {
        pendingSarahSession = detail.session;
      }
      logTimeline('avatar_sarah_session_received', { provider: activeAvatarProvider });
    } else {
      sarahSessionFailedMessage = detail.error || '음성 전용 모드로 통화 중';
      avatarBridge?.markCharacterFailed('sarah', sarahSessionFailedMessage);
      logTimeline('avatar_sarah_session_failed', { provider: activeAvatarProvider, error: sarahSessionFailedMessage });
      renderAvatarStage();
    }
    return;
  }
  if (event.data?.type !== 'liam-join' || received) return;
  received = true;

  const payload = typeof event.data.detail === 'string'
    ? { joinUrl: event.data.detail, customerName: '', useAvatar: false, avatarProvider: 'none', tavus: null, tavusError: null, simli: null, simliError: null, talkingAvatar: null, talkingAvatarError: null }
    : (event.data.detail || {});

  activeAvatarProvider = normalizeAvatarProvider(payload.avatarProvider, Boolean(payload.useAvatar));
  avatarModeEnabled = activeAvatarProvider !== 'none';
  document.body.classList.toggle('is-avatar-mode', avatarModeEnabled);
  avatarStage.hidden = !avatarModeEnabled;
  renderSyncModeButton();
  logTimeline('call_join', { useAvatar: avatarModeEnabled, avatarProvider: activeAvatarProvider, syncMode });

  transcriptStore = createTranscriptStore({ customerName: payload.customerName || '' });
  characterController = createCharacterController({
    initial: 'liam',
    onHandoffArmed() {
      console.debug('[uc3-liam] handoff armed; waiting for Liam utterance end');
      logTimeline('handoff_armed', { ultravoxStatus: lastStatus, latestAgentOrdinal });
      requestSarahAvatar('handoff_armed');
      if (avatarModeEnabled) statusPill.textContent = 'Sarah 연결 준비';
    },
    onChange(nextCharacter, reason) {
      console.debug('[uc3-liam] character switched:', nextCharacter, reason);
      if (nextCharacter === 'sarah') {
        requestSarahAvatar(reason || 'character_switched');
      }
      const isGraceful = reason === 'tool_used_after_speech' || reason === 'tool_used';
      let drainMs = 0;
      if (isGraceful && avatarBridge) {
        if (syncMode === 'locked') {
          drainMs = lastSpeakingEndedAt > 0
            ? Math.max(0, 450 - (Date.now() - lastSpeakingEndedAt))
            : 450;
        } else {
          drainMs = 120;
        }
      }
      logTimeline('character_switched', { nextCharacter, reason, graceful: isGraceful, drainMs });
      avatarBridge?.setActiveCharacter(nextCharacter, { graceful: isGraceful, drainMs });
      if (drainMs > 0) {
        statusPill.textContent = 'Sarah로 전환 중...';
      } else {
        renderAvatarStage();
      }
      const meta = CHARACTER_META[nextCharacter];
      if (lastStatus === 'speaking') {
        statusEl.textContent = meta.speaking;
        statusPill.textContent = meta.speaking;
        send('liam-status', meta.speaking);
      }
    },
  });
  renderTranscripts();
  renderAvatarStage();

  try {
    if (!audioContext) audioContext = new AudioContext();
    audioContext.resume().catch(() => {});
    updateUnlockBanner();

    session = new UltravoxSession({
      audioContext,
      additionalMessages: new Set(LIAM_ADDITIONAL_MESSAGES),
    });

    session.addEventListener('data_message', ev => {
      const msg = ev.message;
      if (msg?.type && msg.type !== 'transcript') {
        console.debug('[uc3-liam] data_message:', msg);
        logTimeline('data_message', { type: msg.type, toolName: msg.toolName || null });
      }
      characterController.handleDataMessage(msg, {
        ultravoxStatus: lastStatus,
        latestAgentOrdinal,
      });
      if (
        characterController.activeCharacter === 'liam' &&
        !sarahSessionRequested &&
        isHandoffInvokingMessage(msg)
      ) {
        requestSarahAvatar('prewarm_invoking_tool');
      }
      if (
        (msg?.type === 'playback_clear_buffer' || msg?.type === 'user_started_speaking') &&
        lastStatus === 'speaking'
      ) {
        avatarBridge?.interrupt();
      }
    });

    session.addEventListener('transcripts', () => {
      const list = session.transcripts;
      const lastAgent = [...list].reverse().find(item => item?.speaker === 'agent');
      if (lastAgent && Number.isFinite(lastAgent.ordinal)) {
        latestAgentOrdinal = lastAgent.ordinal;
      }
      const beforeOrdinals = new Set(transcriptStore.list().map(item => item.ordinal));
      transcriptStore.update(list, characterController.activeCharacter);

      if (lastAgent?.text) {
        if (Number.isFinite(lastAgent.ordinal) && !seenAgentOrdinals.has(lastAgent.ordinal)) {
          seenAgentOrdinals.add(lastAgent.ordinal);
          logTimeline('agent_transcript_new', {
            ordinal: lastAgent.ordinal,
            activeCharacter: characterController.activeCharacter,
            preview: lastAgent.text.slice(0, 60),
          });
        }
        const switched = characterController.handleAgentTranscript(lastAgent.text, {
          ordinal: lastAgent.ordinal,
        });
        if (switched && Number.isFinite(lastAgent.ordinal) && !beforeOrdinals.has(lastAgent.ordinal)) {
          transcriptStore.retagAgentOrdinal(lastAgent.ordinal, 'sarah');
        } else if (
          characterController.activeCharacter === 'liam' &&
          !sarahSessionRequested &&
          shouldPrewarmSarahForAgentTranscript(lastAgent.text)
        ) {
          requestSarahAvatar('prewarm_transcript');
        }
        if (lastAgent.isFinal && Number.isFinite(lastAgent.ordinal) && !loggedFinalAgentOrdinals.has(lastAgent.ordinal)) {
          loggedFinalAgentOrdinals.add(lastAgent.ordinal);
          const stored = transcriptStore.list().find(item => item.ordinal === lastAgent.ordinal);
          logTimeline('agent_transcript_final', {
            ordinal: lastAgent.ordinal,
            speakerLabel: stored?.speakerLabel || characterController.activeCharacter,
            preview: lastAgent.text.slice(-60),
          });
        }
      }
      renderTranscripts();
    });

    const baseLabels = {
      connecting: '연결 중',
      idle: '통화 중',
      listening: '듣는 중',
      thinking: '답변 준비 중',
      disconnecting: '종료 중',
    };

    if (avatarModeEnabled) {
      const bridgeCallbacks = {
        onTimelineEvent(event, detail) {
          logTimeline(event, detail);
        },
        onDisplaySwitched(prevChar, nextChar) {
          if (prevChar === 'liam' && nextChar === 'sarah' && !liamStoppedAfterHandoff && avatarBridge) {
            liamStoppedAfterHandoff = true;
            void Promise.resolve(avatarBridge.stopCharacter('liam')).then(stoppedId => {
              if (activeAvatarProvider === 'tavus' && stoppedId) {
                send('liam-avatar-end', {
                  provider: 'tavus',
                  character: 'liam',
                  conversationId: stoppedId,
                });
              }
              logTimeline('avatar_liam_stopped_after_handoff', {
                provider: activeAvatarProvider,
                stoppedId: stoppedId || null,
              });
            });
          }
        },
        onStateChange(nextState) {
          latestBridgeState = nextState;
          renderAvatarStage();
          if (!ended && nextState.activeCharacter === characterController?.activeCharacter && statusPill.textContent === 'Sarah로 전환 중...') {
            const meta = CHARACTER_META[nextState.activeCharacter];
            statusPill.textContent = lastStatus === 'speaking' ? meta.speaking : (baseLabels[lastStatus] || '통화 중');
          }
        },
      };

      const attachReadyBridge = bridge => {
        if (ended) {
          void bridge.dispose();
          return;
        }
        avatarBridge = bridge;
        avatarBridge.attachSessionAudioElement(session.audioElement);
        avatarBridge.setSyncMode(syncMode);
        avatarBridge.setActiveCharacter(characterController.activeCharacter);
        avatarBridge.setUltravoxStatus(session.status);
        avatarBridge.syncAgentSource(session.agentSourceNode);
        if (pendingSarahSession) {
          const queued = pendingSarahSession;
          pendingSarahSession = null;
          avatarBridge.startCharacter('sarah', queued);
        } else if (sarahSessionFailedMessage) {
          avatarBridge.markCharacterFailed('sarah', sarahSessionFailedMessage);
        }
        if (characterController.activeCharacter === 'sarah' && !liamStoppedAfterHandoff) {
          liamStoppedAfterHandoff = true;
          void Promise.resolve(avatarBridge.stopCharacter('liam')).then(stoppedId => {
            if (activeAvatarProvider === 'tavus' && stoppedId) {
              send('liam-avatar-end', {
                provider: 'tavus',
                character: 'liam',
                conversationId: stoppedId,
              });
            }
            logTimeline('avatar_liam_stopped_after_handoff', {
              provider: activeAvatarProvider,
              stoppedId: stoppedId || null,
            });
          });
        }
      };

      const handleBridgeInitError = (providerName, err) => {
        console.warn(`[uc3-${providerName}] bridge initialization failed:`, err);
        if (session?.audioElement) session.audioElement.muted = false;
        videoLiam.muted = true;
        videoSarah.muted = true;
        if (audioLiam) audioLiam.muted = true;
        if (audioSarah) audioSarah.muted = true;
        fallbackOverrideMessage = '아바타를 불러오지 못해 음성 전용으로 진행합니다.';
        latestBridgeState = { activeCharacter: characterController.activeCharacter, slots: { liam: 'fallback', sarah: 'fallback' } };
        renderAvatarStage();
      };

      if (activeAvatarProvider === 'simli') {
        if (hasAnySimliSession(payload.simli)) {
          createSimliBridge({
            audioContext,
            sessions: payload.simli.sessions,
            videos: { liam: videoLiam, sarah: videoSarah },
            audios: { liam: audioLiam, sarah: audioSarah },
            sessionAudioElement: session.audioElement,
            syncMode,
            ...bridgeCallbacks,
          }).then(attachReadyBridge).catch(err => handleBridgeInitError('simli', err));
        } else {
          fallbackOverrideMessage = payload.simliError || '음성 전용 모드로 통화 중';
          latestBridgeState = { activeCharacter: 'liam', slots: { liam: 'fallback', sarah: 'fallback' } };
          renderAvatarStage();
        }
      } else if (activeAvatarProvider === 'talking-avatar') {
        if (hasAnyTalkingAvatarSession(payload.talkingAvatar)) {
          createTalkingAvatarBridge({
            audioContext,
            sessions: payload.talkingAvatar.sessions,
            videos: { liam: videoLiam, sarah: videoSarah },
            sessionAudioElement: session.audioElement,
            syncMode,
            ...bridgeCallbacks,
          }).then(attachReadyBridge).catch(err => handleBridgeInitError('talking-avatar', err));
        } else {
          fallbackOverrideMessage = payload.talkingAvatarError || '음성 전용 모드로 통화 중';
          latestBridgeState = { activeCharacter: 'liam', slots: { liam: 'fallback', sarah: 'fallback' } };
          renderAvatarStage();
        }
      } else if (payload.tavus?.sessions) {
        createTavusBridge({
          audioContext,
          sessions: payload.tavus.sessions,
          videos: { liam: videoLiam, sarah: videoSarah },
          sessionAudioElement: session.audioElement,
          syncMode,
          ...bridgeCallbacks,
        }).then(attachReadyBridge).catch(err => handleBridgeInitError('tavus', err));
      } else {
        fallbackOverrideMessage = payload.tavusError || '음성 전용 모드로 통화 중';
        latestBridgeState = { activeCharacter: 'liam', slots: { liam: 'fallback', sarah: 'fallback' } };
        renderAvatarStage();
      }
    }

    await connectUc3Session(session, payload.joinUrl, state => {
      if (ended || drainingDisconnect) return;
      if (state === 'disconnected') {
        const prevStatus = lastStatus;
        lastStatus = state;
        if (prevStatus === 'speaking') {
          lastSpeakingEndedAt = Date.now();
        }
        avatarBridge?.setUltravoxStatus(state);
        const drainMs = computeDisconnectDrainMs({
          hasAvatarBridge: Boolean(avatarBridge),
          syncMode,
          lastStatus: prevStatus,
          lastSpeakingEndedAt,
        });
        if (drainMs > 0) {
          drainingDisconnect = true;
          muteBtn.disabled = true;
          characterSwitchBtn.disabled = true;
          if (syncModeBtn) syncModeBtn.disabled = true;
          statusEl.textContent = '통화 마무리 중...';
          statusPill.textContent = '종료 중';
          logTimeline('disconnect_drain_start', { drainMs, syncMode });
          disconnectDrainTimer = setTimeout(() => {
            disconnectDrainTimer = null;
            drainingDisconnect = false;
            void finish('통화가 종료되었습니다.', { graceful: true });
          }, drainMs);
          return;
        }
        return void finish('통화가 종료되었습니다.', { graceful: true });
      }
      const prevStatus = lastStatus;
      lastStatus = state;
      if (prevStatus === 'speaking' && state !== 'speaking') {
        lastSpeakingEndedAt = Date.now();
      }
      logTimeline('status_change', {
        from: prevStatus,
        to: state,
        activeCharacter: characterController.activeCharacter,
        displayCharacter: avatarBridge ? latestBridgeState.activeCharacter : characterController.activeCharacter,
      });
      avatarBridge?.syncAgentSource(session.agentSourceNode);
      avatarBridge?.setUltravoxStatus(state);
      characterController.handleStatusChange(prevStatus, state);

      if (state === 'idle' || state === 'listening' || state === 'thinking' || state === 'speaking') {
        toneController?.stopRingback();
        muteBtn.disabled = false;
        syncMuteButton();
      }
      const activeMeta = CHARACTER_META[characterController.activeCharacter];
      let text = state === 'speaking' ? activeMeta.speaking : (baseLabels[state] || '연결 중');
      let pillText = text;
      if (!hasConnected && (state === 'idle' || state === 'listening' || state === 'thinking' || state === 'speaking')) {
        hasConnected = true;
        if (state === 'listening' || state === 'idle') {
          toneController?.playConnectedChime();
          text = '연결됨 · 지금 말씀하세요';
          pillText = '말씀하세요';
        }
      }
      if (characterController.isHandoffArmed) {
        pillText = 'Sarah 연결 준비';
      } else if (avatarBridge && latestBridgeState.activeCharacter !== characterController.activeCharacter) {
        pillText = 'Sarah로 전환 중...';
      }
      statusEl.textContent = text;
      statusPill.textContent = pillText;
      send('liam-status', text);
    });
  } catch {
    await finish('음성 연결에 실패했습니다. 마이크 권한을 확인한 뒤 다시 시작하세요.');
  }
});

async function ready() {
  if (!parentWindow) return finish('Voice Agent Callbot에서 통화를 시작하세요.');
  try {
    // Check permission before allocating a call. The SDK owns its own track.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    if (ended) return;
    audioContext = new AudioContext();
    audioContext.addEventListener('statechange', updateUnlockBanner);
    audioContext.resume().catch(() => {});
    toneController = createCallToneController(audioContext);
    toneController.startRingback();
    updateUnlockBanner();
    statusEl.textContent = 'Liam에게 연결하고 있습니다.';
    statusPill.textContent = '연결 중';
    send('liam-ready');
  } catch {
    await finish('마이크를 사용할 수 없습니다. 권한과 입력 장치를 확인하세요.');
  }
}

void ready();
