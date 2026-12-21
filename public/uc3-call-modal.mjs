import { LIAM_ADDITIONAL_MESSAGES, UltravoxSession, connectUc3Session } from './uc3-session.mjs';
import {
  computeDisconnectDrainMs,
  computeHandoffDrainMs,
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
import {
  buildToolActivityLabel,
  categorizeCallError,
  copyTimelineLog,
  extractDiscussedModels,
  formatCallDuration,
  formatTimelineLogNdjson,
} from './uc3-call-modal-helpers.mjs';

const CHARACTER_META = {
  liam: {
    name: 'Liam',
    role: 'Lead Assistant',
    speaking: 'Liam 응답 중',
    monogram: 'L',
  },
  sarah: {
    name: 'Sarah',
    role: 'Commercial Display Specialist',
    speaking: 'Sarah 응답 중',
    monogram: 'S',
  },
};

const PROVIDER_LABELS = {
  'talking-avatar': 'Talking Avatar',
  simli: 'Simli',
  tavus: 'Tavus',
  none: '음성 전용',
};

const BASE_STATUS_LABELS = {
  connecting: '연결 중',
  idle: '통화 중',
  listening: '고객 발화 청취 중',
  thinking: '답변 준비 중',
  disconnecting: '통화 마무리 중',
};

const SARAH_PREWARM_TTL_MS = 25000;
const LIAM_POST_HANDOFF_STOP_DELAY_MS = 480;

export {
  buildToolActivityLabel,
  categorizeCallError,
  copyTimelineLog,
  extractDiscussedModels,
  formatCallDuration,
  formatTimelineLogNdjson,
};

export function createUc3CallModalController(modalEl) {
  if (!modalEl) throw new Error('UC3 call modal element is required');

  const q = sel => modalEl.querySelector(sel);

  const liveDotEl = q('#uc3-live-dot');
  const headerTitleEl = q('#uc3-modal-title');
  const timerEl = q('#uc3-modal-timer');
  const rosterLiamEl = q('#uc3-roster-liam');
  const rosterSarahEl = q('#uc3-roster-sarah');
  const presenterBtn = q('#uc3-presenter-menu-btn');
  const presenterPopover = q('#uc3-presenter-popover');
  const popoverSyncBtn = q('#uc3-popover-sync-btn');
  const popoverSyncMeta = q('#uc3-popover-sync-meta');
  const popoverSwitchBtn = q('#uc3-popover-switch-btn');
  const popoverCopyLogBtn = q('#uc3-popover-copy-btn');
  const popoverEngineMeta = q('#uc3-popover-engine-meta');
  const fullscreenBtn = q('#uc3-fullscreen-btn');
  const headerCloseBtn = q('#uc3-modal-close-btn');

  const videoLiam = q('#uc3-avatar-video-liam');
  const videoSarah = q('#uc3-avatar-video-sarah');
  const audioLiam = q('#uc3-avatar-audio-liam');
  const audioSarah = q('#uc3-avatar-audio-sarah');
  const audioUnlockBar = q('#uc3-audio-unlock-bar');
  const audioUnlockBtn = q('#uc3-audio-unlock-btn');

  const stageOverlay = q('#uc3-stage-overlay');
  const connectingCard = q('#uc3-connect-card');
  const connectSubtitleEl = q('#uc3-connect-subtitle');
  const connectMetaEl = q('#uc3-connect-meta');
  const connectEnquiryEl = q('#uc3-connect-enquiry');
  const connectStepEls = [
    q('#uc3-connect-step-1'),
    q('#uc3-connect-step-2'),
    q('#uc3-connect-step-3'),
  ];

  const voiceStudioCard = q('#uc3-voice-studio');
  const voiceMonogramEl = q('#uc3-voice-monogram');
  const voiceNameEl = q('#uc3-voice-studio-name');
  const voiceNoteEl = q('#uc3-voice-studio-note');

  const recapCard = q('#uc3-recap-card');
  const recapDurationEl = q('#uc3-recap-duration');
  const recapHandoffEl = q('#uc3-recap-handoff');
  const recapModelsEl = q('#uc3-recap-models');
  const recapLogBoxEl = q('#uc3-recap-log-box');
  const recapViewLogBtn = q('#uc3-recap-view-log-btn');
  const recapCloseBtn = q('#uc3-recap-close-btn');

  const errorCard = q('#uc3-error-card');
  const errorTitleEl = q('#uc3-error-title');
  const errorDetailEl = q('#uc3-error-detail');
  const errorHintEl = q('#uc3-error-hint');
  const errorRetryBtn = q('#uc3-error-retry-btn');
  const errorCloseBtn = q('#uc3-error-close-btn');

  const lowerThirdEl = q('#uc3-lower-third');
  const speakerNameEl = q('#uc3-speaker-name');
  const speakerRoleEl = q('#uc3-speaker-role');
  const voiceBarsEl = q('#uc3-voice-bars');
  const voiceBarItems = Array.from(modalEl.querySelectorAll('.uc3-voice-bar'));
  const activityLineEl = q('#uc3-activity-line');
  const activityTextEl = q('#uc3-activity-text');

  const tabTranscriptBtn = q('#uc3-tab-transcript');
  const tabBriefBtn = q('#uc3-tab-brief');
  const transcriptPanel = q('#uc3-modal-transcript');
  const briefPanel = q('#uc3-modal-brief');
  const briefCustomerEl = q('#uc3-brief-customer');
  const briefSourceEl = q('#uc3-brief-source');
  const briefEnquiryEl = q('#uc3-brief-enquiry');
  const briefNotesEl = q('#uc3-brief-notes');
  const briefNotesCard = q('#uc3-brief-notes-card');

  const muteBtn = q('#uc3-modal-mute');
  const muteLabelEl = q('#uc3-modal-mute-label');
  const micStatusEl = q('#uc3-mic-status');
  const closeGuardEl = q('#uc3-close-guard');
  const guardConfirmBtn = q('#uc3-guard-confirm');
  const guardCancelBtn = q('#uc3-guard-cancel');
  const modalCopyLogBtn = q('#uc3-modal-copy-log');
  const modalCopyLogLabelEl = q('#uc3-modal-copy-log-label');
  const modalLogCountEl = q('#uc3-modal-log-count');
  const endBtn = q('#uc3-modal-end');
  const srLiveEl = q('#uc3-sr-live');

  let activeRun = null;
  let previousFocusEl = null;

  function announceSr(text) {
    if (!srLiveEl || !text) return;
    srLiveEl.textContent = '';
    queueMicrotask(() => {
      srLiveEl.textContent = text;
    });
  }

  function setRailTab(tabName) {
    const isBrief = tabName === 'brief';
    tabTranscriptBtn.setAttribute('aria-selected', String(!isBrief));
    tabBriefBtn.setAttribute('aria-selected', String(isBrief));
    transcriptPanel.hidden = isBrief;
    briefPanel.hidden = !isBrief;
  }

  tabTranscriptBtn.addEventListener('click', () => setRailTab('transcript'));
  tabBriefBtn.addEventListener('click', () => setRailTab('brief'));

  function setPresenterMenuOpen(open) {
    presenterBtn.setAttribute('aria-expanded', String(open));
    presenterPopover.hidden = !open;
  }

  presenterBtn.addEventListener('click', ev => {
    ev.stopPropagation();
    setPresenterMenuOpen(presenterPopover.hidden);
  });

  modalEl.addEventListener('click', ev => {
    if (!presenterPopover.hidden && !presenterPopover.contains(ev.target) && ev.target !== presenterBtn) {
      setPresenterMenuOpen(false);
    }
    if (ev.target === modalEl && (!activeRun || activeRun.ended)) {
      closeModal();
    }
  });

  fullscreenBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === modalEl) {
        await document.exitFullscreen();
      } else {
        await modalEl.requestFullscreen();
      }
    } catch {
      modalEl.classList.toggle('is-fullscreen');
    }
  });

  document.addEventListener('fullscreenchange', () => {
    const isFs = document.fullscreenElement === modalEl;
    modalEl.classList.toggle('is-fullscreen', isFs);
    fullscreenBtn.setAttribute('aria-pressed', String(isFs));
  });

  function closeModal() {
    setPresenterMenuOpen(false);
    closeGuardEl.hidden = true;
    if (document.fullscreenElement === modalEl) {
      document.exitFullscreen().catch(() => {});
    }
    if (modalEl.open) {
      modalEl.close();
    }
    if (previousFocusEl && typeof previousFocusEl.focus === 'function') {
      try { previousFocusEl.focus(); } catch {}
    }
    previousFocusEl = null;
  }

  modalEl.addEventListener('cancel', ev => {
    if (activeRun && !activeRun.ended) {
      ev.preventDefault();
      closeGuardEl.hidden = false;
      guardCancelBtn.focus();
      return;
    }
    ev.preventDefault();
    closeModal();
  });

  modalEl.addEventListener('keydown', ev => {
    if (!modalEl.open) return;
    const tag = String(ev.target?.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (!isTyping && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === 'm') {
      if (activeRun && !activeRun.ended && !muteBtn.disabled) {
        ev.preventDefault();
        muteBtn.click();
      }
      return;
    }
    if (ev.altKey && ev.key.toLowerCase() === 's') {
      if (activeRun && !activeRun.ended && activeRun.characterController) {
        ev.preventDefault();
        activeRun.characterController.manualSwitch();
      }
      return;
    }
    if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'd') {
      ev.preventDefault();
      setPresenterMenuOpen(presenterPopover.hidden);
    }
  });

  function renderConnectSteps(activeStep) {
    connectStepEls.forEach((el, idx) => {
      if (!el) return;
      const stepNum = idx + 1;
      el.classList.toggle('is-done', stepNum < activeStep);
      el.classList.toggle('is-active', stepNum === activeStep);
      const ind = el.querySelector('.uc3-step-indicator');
      if (ind) {
        ind.textContent = stepNum < activeStep ? '✓' : String(stepNum);
      }
    });
  }

  function populateBrief(lead) {
    briefCustomerEl.textContent = lead?.customerName || '미지정';
    briefSourceEl.textContent = lead?.leadSource || '직접 입력';
    briefEnquiryEl.textContent = lead?.enquiry || '';
    if (lead?.advisorNotes) {
      briefNotesEl.textContent = lead.advisorNotes;
      briefNotesCard.hidden = false;
    } else {
      briefNotesEl.textContent = '';
      briefNotesCard.hidden = true;
    }
    const metaParts = [lead?.customerName || '고객', lead?.leadSource || 'LG Commercial Display'].filter(Boolean);
    connectMetaEl.textContent = metaParts.join(' · ');
    connectEnquiryEl.textContent = lead?.enquiry || '';
  }

  function updateRoster(activeCharacter, { prewarming = false, handoffCompleted = false } = {}) {
    const isSarah = activeCharacter === 'sarah';
    rosterLiamEl.classList.toggle('is-active', !isSarah);
    rosterLiamEl.classList.toggle('is-done', isSarah || handoffCompleted);
    rosterSarahEl.classList.toggle('is-active', isSarah);
    rosterSarahEl.classList.toggle('is-prewarming', !isSarah && prewarming);
    rosterSarahEl.classList.toggle('is-done', false);
  }

  async function startSession({
    lead,
    useAvatar = false,
    avatarProvider = null,
    audioContext: preCreatedAudioContext = null,
    prepareAuth,
    createCallAndAvatar,
    requestSarahAvatarSession,
    endTavusSessions,
    onCallCreated,
    onCallEnded,
    onViewCallLog,
  }) {
    if (activeRun && !activeRun.ended) {
      await activeRun.finish('새 통화를 위해 이전 통화를 종료했습니다.');
    }

    previousFocusEl = document.activeElement;
    const provider = normalizeAvatarProvider(avatarProvider, useAvatar);
    const avatarEnabled = provider !== 'none';

    const state = {
      ended: false,
      disposing: false,
      drainingDisconnect: false,
      hasConnected: false,
      lastStatus: 'idle',
      lastSpeakingEndedAt: 0,
      latestAgentOrdinal: null,
      syncMode: 'locked',
      sarahSessionRequested: false,
      sarahSessionFailedMessage: '',
      pendingSarahSession: null,
      liamStoppedAfterHandoff: false,
      liamStopTimer: null,
      sarahPrewarmTimer: null,
      disconnectDrainTimer: null,
      callTimerInterval: null,
      callConnectedAt: null,
      callId: null,
      handoffDividerInserted: false,
      toolActivityText: '',
      toolActivityTimer: null,
      latestBridgeState: {
        activeCharacter: 'liam',
        syncMode: 'locked',
        slots: { liam: avatarEnabled ? 'connecting' : 'unavailable', sarah: 'unavailable' },
        hasAudio: { liam: false, sarah: false },
      },
      audioContext: preCreatedAudioContext || null,
      toneController: null,
      session: null,
      avatarBridge: null,
      characterController: null,
      transcriptStore: null,
      analyser: null,
      analyserData: null,
      analyserSource: null,
      meterRafId: null,
      abortController: new AbortController(),
      callJoinAt: performance.now(),
      timelineLog: [],
      seenAgentOrdinals: new Set(),
      loggedFinalAgentOrdinals: new Set(),
      copyFeedbackTimer: null,
      finish: null,
    };

    window.__UC3_HANDOFF_LOG__ = state.timelineLog;
    activeRun = state;

    function logTimeline(event, detail = {}) {
      const entry = {
        tMs: Math.round(performance.now() - state.callJoinAt),
        iso: new Date().toISOString(),
        event,
        ...detail,
      };
      state.timelineLog.push(entry);
      console.info('[uc3-timeline]', `+${entry.tMs}ms`, event, detail);
      if (modalLogCountEl) {
        modalLogCountEl.textContent = String(state.timelineLog.length);
      }
    }

    function clearSarahPrewarmTimer() {
      if (state.sarahPrewarmTimer !== null) {
        clearTimeout(state.sarahPrewarmTimer);
        state.sarahPrewarmTimer = null;
      }
    }

    function clearDisconnectDrainTimer() {
      if (state.disconnectDrainTimer !== null) {
        clearTimeout(state.disconnectDrainTimer);
        state.disconnectDrainTimer = null;
      }
      state.drainingDisconnect = false;
    }

    function setLiveDot(mode) {
      liveDotEl.classList.remove('is-live', 'is-ended', 'is-error');
      if (mode) liveDotEl.classList.add(mode);
    }

    function updateAudioUnlockBanner() {
      if (!state.audioContext || state.ended) {
        audioUnlockBar.hidden = true;
        return;
      }
      audioUnlockBar.hidden = state.audioContext.state !== 'suspended';
    }

    function renderSyncControl() {
      const locked = state.syncMode === 'locked';
      popoverSyncMeta.textContent = locked ? '완벽 싱크' : '저지연';
      popoverSyncMeta.classList.toggle('is-locked', locked);
      popoverSyncBtn.setAttribute('aria-pressed', String(locked));
    }

    function renderLowerThird(activeChar, status) {
      const meta = CHARACTER_META[activeChar] || CHARACTER_META.liam;
      speakerNameEl.textContent = meta.name;
      speakerRoleEl.textContent = meta.role;
      if (state.toolActivityText) {
        activityLineEl.classList.add('is-tool');
        activityTextEl.textContent = state.toolActivityText;
      } else {
        activityLineEl.classList.remove('is-tool');
        activityTextEl.textContent = status === 'speaking'
          ? meta.speaking
          : (BASE_STATUS_LABELS[status] || '실시간 상담 대기 중');
      }
    }

    function setToolActivity(text) {
      clearTimeout(state.toolActivityTimer);
      state.toolActivityText = text || '';
      const activeChar = state.avatarBridge
        ? (state.latestBridgeState.activeCharacter || 'liam')
        : (state.characterController?.activeCharacter || 'liam');
      renderLowerThird(activeChar, state.lastStatus);
      if (text) {
        state.toolActivityTimer = setTimeout(() => {
          state.toolActivityText = '';
          const currChar = state.avatarBridge
            ? (state.latestBridgeState.activeCharacter || 'liam')
            : (state.characterController?.activeCharacter || 'liam');
          renderLowerThird(currChar, state.lastStatus);
        }, 6000);
      }
    }

    function renderStageSurface() {
      const activeChar = state.avatarBridge
        ? (state.latestBridgeState.activeCharacter || 'liam')
        : (state.characterController?.activeCharacter || 'liam');

      videoLiam.classList.toggle('is-active', avatarEnabled && activeChar === 'liam');
      if (activeChar === 'liam') {
        videoLiam.classList.remove('is-crossfading-out');
      }
      videoSarah.classList.toggle('is-active', avatarEnabled && activeChar === 'sarah');

      const meta = CHARACTER_META[activeChar] || CHARACTER_META.liam;
      voiceMonogramEl.textContent = meta.monogram;
      voiceMonogramEl.classList.toggle('is-speaking', state.lastStatus === 'speaking');
      voiceNameEl.textContent = `${meta.name} · ${meta.role}`;

      if (state.ended) return;

      const slotStatus = state.latestBridgeState.slots[activeChar];
      const videoReady = avatarEnabled && state.hasConnected && slotStatus === 'ready';

      if (videoReady) {
        stageOverlay.hidden = true;
        connectingCard.hidden = true;
        voiceStudioCard.hidden = true;
        lowerThirdEl.hidden = false;
        renderLowerThird(activeChar, state.lastStatus);
        return;
      }

      if (!state.hasConnected) {
        stageOverlay.hidden = false;
        connectingCard.hidden = false;
        voiceStudioCard.hidden = true;
        recapCard.hidden = true;
        errorCard.hidden = true;
        lowerThirdEl.hidden = true;
        return;
      }

      // Connected, but voice-only or avatar still connecting/fallback
      stageOverlay.hidden = false;
      connectingCard.hidden = true;
      voiceStudioCard.hidden = false;
      recapCard.hidden = true;
      errorCard.hidden = true;
      lowerThirdEl.hidden = false;
      renderLowerThird(activeChar, state.lastStatus);
      if (!avatarEnabled) {
        voiceNoteEl.textContent = '고음질 WebRTC 음성 전용 모드로 상담이 진행 중입니다.';
      } else if (slotStatus === 'connecting' || (activeChar === 'sarah' && state.sarahSessionRequested && !state.sarahSessionFailedMessage)) {
        voiceNoteEl.textContent = `${meta.name} 아바타 영상을 연결하고 있습니다. 음성은 즉시 이용 가능합니다.`;
      } else {
        voiceNoteEl.textContent = state.sarahSessionFailedMessage || '아바타 대신 음성 전용 모드로 상담을 이어갑니다.';
      }
    }

    function renderTranscripts() {
      if (!state.transcriptStore) return;
      const items = state.transcriptStore.list();
      if (items.length === 0) {
        if (!transcriptPanel.querySelector('.uc3-transcript-empty')) {
          const empty = document.createElement('p');
          empty.className = 'uc3-transcript-empty';
          empty.lang = 'ko';
          empty.textContent = '통화가 시작되면 실시간 영문 대화가 여기에 기록됩니다.';
          transcriptPanel.replaceChildren(empty);
        }
        return;
      }

      const emptyEl = transcriptPanel.querySelector('.uc3-transcript-empty');
      if (emptyEl) emptyEl.remove();

      const distanceFromBottom = transcriptPanel.scrollHeight - transcriptPanel.scrollTop - transcriptPanel.clientHeight;
      const shouldStick = distanceFromBottom < 56;

      const existingNodes = new Map();
      for (const child of transcriptPanel.children) {
        if (child.dataset?.ordinal !== undefined) {
          existingNodes.set(child.dataset.ordinal, child);
        }
      }

      for (const item of items) {
        if (item.character === 'sarah' && !state.handoffDividerInserted) {
          state.handoffDividerInserted = true;
          const divider = document.createElement('div');
          divider.className = 'uc3-handoff-divider';
          divider.setAttribute('role', 'separator');
          const tag = document.createElement('span');
          tag.className = 'uc3-handoff-badge';
          tag.lang = 'ko';
          tag.textContent = 'Sarah · Commercial Display Specialist 합류';
          divider.appendChild(tag);
          transcriptPanel.appendChild(divider);
        }

        const key = String(item.ordinal);
        const nextClass = `uc3-turn is-${item.character}${item.isFinal ? '' : ' is-partial'}`;
        let row = existingNodes.get(key);
        if (!row) {
          row = document.createElement('div');
          row.dataset.ordinal = key;
          row.className = nextClass;
          row.lang = 'en';

          const badge = document.createElement('span');
          badge.className = 'uc3-turn-speaker';
          badge.textContent = item.speakerLabel;

          const text = document.createElement('p');
          text.className = 'uc3-turn-text';
          text.textContent = item.text;

          row.append(badge, text);
          transcriptPanel.appendChild(row);
        } else {
          if (row.className !== nextClass) row.className = nextClass;
          const badge = row.firstElementChild;
          const text = row.lastElementChild;
          if (badge && badge.textContent !== item.speakerLabel) badge.textContent = item.speakerLabel;
          if (text && text.textContent !== item.text) text.textContent = item.text;
        }
      }

      if (shouldStick) {
        transcriptPanel.scrollTop = transcriptPanel.scrollHeight;
      }
    }

    function syncMuteControl() {
      const muted = Boolean(state.session?.isMicMuted);
      muteBtn.classList.toggle('is-muted', muted);
      muteBtn.setAttribute('aria-pressed', String(muted));
      muteLabelEl.textContent = muted ? '음소거 해제' : '음소거';
      micStatusEl.textContent = muted ? '마이크 음소거됨' : '마이크 입력 활성';
    }

    function stopVoiceBars() {
      if (state.meterRafId !== null) {
        cancelAnimationFrame(state.meterRafId);
        state.meterRafId = null;
      }
      voiceBarsEl.classList.remove('is-speaking');
      voiceBarItems.forEach(bar => { bar.style.height = '4px'; });
    }

    function startVoiceBarsLoop() {
      if (state.meterRafId !== null) return;
      const tick = () => {
        if (state.ended) {
          stopVoiceBars();
          return;
        }
        const speaking = state.lastStatus === 'speaking';
        voiceBarsEl.classList.toggle('is-speaking', speaking);
        if (speaking && state.analyser && state.analyserData) {
          state.analyser.getByteFrequencyData(state.analyserData);
          const bins = [2, 5, 9, 14, 20];
          voiceBarItems.forEach((bar, i) => {
            const val = state.analyserData[bins[i]] || 0;
            const px = Math.max(4, Math.min(16, Math.round(4 + (val / 255) * 12)));
            bar.style.height = `${px}px`;
          });
        } else if (speaking) {
          const t = performance.now() * 0.012;
          voiceBarItems.forEach((bar, i) => {
            const px = Math.round(6 + Math.abs(Math.sin(t + i * 0.9)) * 9);
            bar.style.height = `${px}px`;
          });
        } else {
          voiceBarItems.forEach(bar => { bar.style.height = '4px'; });
        }
        state.meterRafId = requestAnimationFrame(tick);
      };
      state.meterRafId = requestAnimationFrame(tick);
    }

    function attachVoiceAnalyser(sourceNode) {
      if (!sourceNode || !state.audioContext || state.analyserSource === sourceNode) return;
      try {
        if (!state.analyser) {
          state.analyser = state.audioContext.createAnalyser();
          state.analyser.fftSize = 64;
          state.analyserData = new Uint8Array(state.analyser.frequencyBinCount);
        }
        if (state.analyserSource) {
          try { state.analyserSource.disconnect(state.analyser); } catch {}
        }
        sourceNode.connect(state.analyser);
        state.analyserSource = sourceNode;
      } catch {}
    }

    function requestSarahAvatar(reason = 'handoff') {
      if (!avatarEnabled || provider === 'none' || state.ended) return;
      if (!String(reason).startsWith('prewarm_')) {
        clearSarahPrewarmTimer();
      }
      if (state.sarahSessionRequested) return;
      state.sarahSessionRequested = true;
      updateRoster(state.characterController?.activeCharacter || 'liam', { prewarming: true });
      if (String(reason).startsWith('prewarm_')) {
        clearSarahPrewarmTimer();
        state.sarahPrewarmTimer = setTimeout(() => {
          state.sarahPrewarmTimer = null;
          if (state.ended || !avatarEnabled || provider === 'none') return;
          if (state.characterController?.activeCharacter === 'sarah' || state.characterController?.isHandoffArmed) return;
          state.sarahSessionRequested = false;
          state.pendingSarahSession = null;
          state.sarahSessionFailedMessage = '';
          updateRoster('liam', { prewarming: false });
          logTimeline('avatar_sarah_prewarm_expired', { provider });
          if (state.avatarBridge) {
            void Promise.resolve(state.avatarBridge.stopCharacter('sarah'));
          }
        }, SARAH_PREWARM_TTL_MS);
      }
      logTimeline('avatar_sarah_requested', { provider, reason });
      void requestSarahAvatarSession(provider).then(result => {
        if (state.ended || !state.sarahSessionRequested) return;
        if (result?.session) {
          state.sarahSessionFailedMessage = '';
          if (state.avatarBridge) {
            state.avatarBridge.startCharacter('sarah', result.session);
          } else {
            state.pendingSarahSession = result.session;
          }
          logTimeline('avatar_sarah_session_received', { provider });
        } else {
          state.sarahSessionFailedMessage = result?.error || '음성 전용 모드로 전환합니다.';
          state.avatarBridge?.markCharacterFailed('sarah', state.sarahSessionFailedMessage);
          logTimeline('avatar_sarah_session_failed', { provider, error: state.sarahSessionFailedMessage });
          renderStageSurface();
        }
      });
    }

    async function finish(message = '통화가 종료되었습니다.', { graceful = false, error = null } = {}) {
      if (state.ended) return;
      state.ended = true;
      state.abortController.abort();
      clearSarahPrewarmTimer();
      clearDisconnectDrainTimer();
      clearTimeout(state.liamStopTimer);
      state.liamStopTimer = null;
      clearTimeout(state.toolActivityTimer);
      clearTimeout(state.copyFeedbackTimer);
      videoLiam.classList.remove('is-crossfading-out');
      videoSarah.classList.remove('is-crossfading-out');
      if (state.callTimerInterval !== null) {
        clearInterval(state.callTimerInterval);
        state.callTimerInterval = null;
      }
      stopVoiceBars();
      setPresenterMenuOpen(false);
      closeGuardEl.hidden = true;
      audioUnlockBar.hidden = true;
      muteBtn.disabled = true;
      popoverSwitchBtn.disabled = true;

      try {
        state.toneController?.dispose();
        state.toneController = null;
      } catch {}
      try {
        if (state.avatarBridge) {
          await state.avatarBridge.dispose({ graceful });
          state.avatarBridge = null;
        }
      } catch {}
      try { await state.session?.leaveCall(); } catch {}
      try {
        if (state.analyserSource && state.analyser) {
          state.analyserSource.disconnect(state.analyser);
        }
      } catch {}
      try {
        if (state.audioContext && state.audioContext.state !== 'closed') {
          await state.audioContext.close();
        }
      } catch {}
      try { void endTavusSessions?.({ keepalive: false }); } catch {}

      logTimeline('call_finished', { message, hadError: Boolean(error) });

      endBtn.textContent = '닫기';
      endBtn.classList.add('is-neutral');
      endBtn.disabled = false;
      lowerThirdEl.hidden = true;
      stageOverlay.hidden = false;
      connectingCard.hidden = true;
      voiceStudioCard.hidden = true;

      if (error) {
        const info = categorizeCallError(error);
        setLiveDot('is-error');
        headerTitleEl.textContent = '연결 오류';
        micStatusEl.textContent = '통화가 연결되지 않았습니다';
        recapCard.hidden = true;
        errorCard.hidden = false;
        errorTitleEl.textContent = info.title;
        errorDetailEl.textContent = info.detail;
        errorHintEl.textContent = info.hint;
        errorRetryBtn.hidden = !info.canRetry;
        announceSr(`${info.title}. ${info.hint}`);
        onCallEnded?.({ callId: state.callId, message: info.title, hadError: true });
        return;
      }

      setLiveDot('is-ended');
      headerTitleEl.textContent = '상담 완료';
      micStatusEl.textContent = message;
      errorCard.hidden = true;
      recapCard.hidden = false;

      const elapsedSec = state.callConnectedAt ? (Date.now() - state.callConnectedAt) / 1000 : 0;
      recapDurationEl.textContent = formatCallDuration(elapsedSec);
      const reachedSarah = state.characterController?.activeCharacter === 'sarah' || state.handoffDividerInserted;
      recapHandoffEl.textContent = reachedSarah ? 'Liam → Sarah' : 'Liam';
      const models = extractDiscussedModels(state.transcriptStore?.list() || []);
      recapModelsEl.textContent = models.length > 0 ? models.join(', ') : '일반 문의';
      recapLogBoxEl.textContent = state.callId
        ? 'AI 통화 요약 및 구조화 콜 로그를 생성하고 있습니다...'
        : message;
      recapViewLogBtn.hidden = !state.callId;
      announceSr('통화가 완료되었습니다. 요약과 구조화 콜 로그를 확인할 수 있습니다.');
      onCallEnded?.({ callId: state.callId, message, hadError: false });
    }

    state.finish = finish;

    // Bind interactive controls for this active run (using .onclick to avoid listener stacking across runs)
    audioUnlockBtn.onclick = async () => {
      logTimeline('audio_unlock_clicked', { audioContextState: state.audioContext?.state || 'none' });
      try { await state.audioContext?.resume(); } catch {}
      for (const media of [videoLiam, videoSarah, audioLiam, audioSarah]) {
        if (media?.srcObject) media.play().catch(() => {});
      }
      if (!state.hasConnected && !state.ended) {
        state.toneController?.startRingback();
      }
      state.avatarBridge?.setSyncMode(state.syncMode);
      updateAudioUnlockBanner();
    };

    muteBtn.onclick = () => {
      if (!state.session || state.ended) return;
      state.session.toggleMicMute();
      syncMuteControl();
    };

    popoverSyncBtn.onclick = () => {
      if (state.ended) return;
      state.syncMode = state.syncMode === 'locked' ? 'low-latency' : 'locked';
      renderSyncControl();
      state.avatarBridge?.setSyncMode(state.syncMode);
      logTimeline('sync_mode_toggled', { syncMode: state.syncMode });
    };

    popoverSwitchBtn.onclick = () => {
      if (!state.characterController || state.ended) return;
      state.characterController.manualSwitch();
      setPresenterMenuOpen(false);
    };

    async function handleCopyTimelineLog() {
      const result = await copyTimelineLog(state.timelineLog);
      clearTimeout(state.copyFeedbackTimer);
      const popoverMeta = popoverCopyLogBtn.querySelector('.uc3-popover-meta');
      if (result.mode === 'clipboard') {
        if (modalCopyLogLabelEl) modalCopyLogLabelEl.textContent = '복사됨';
        modalCopyLogBtn?.classList.add('is-copied');
        if (popoverMeta) popoverMeta.textContent = '복사됨';
      } else if (result.mode === 'console') {
        if (modalCopyLogLabelEl) modalCopyLogLabelEl.textContent = '콘솔 출력';
        modalCopyLogBtn?.classList.remove('is-copied');
        if (popoverMeta) popoverMeta.textContent = '콘솔 출력';
      } else {
        if (modalCopyLogLabelEl) modalCopyLogLabelEl.textContent = '로그 없음';
        modalCopyLogBtn?.classList.remove('is-copied');
        if (popoverMeta) popoverMeta.textContent = '없음';
      }
      state.copyFeedbackTimer = setTimeout(() => {
        state.copyFeedbackTimer = null;
        if (modalCopyLogLabelEl) modalCopyLogLabelEl.textContent = '로그 복사';
        modalCopyLogBtn?.classList.remove('is-copied');
        const meta = popoverCopyLogBtn.querySelector('.uc3-popover-meta');
        if (meta) meta.textContent = 'JSON';
      }, 1500);
    }

    popoverCopyLogBtn.onclick = handleCopyTimelineLog;
    if (modalCopyLogBtn) {
      modalCopyLogBtn.onclick = handleCopyTimelineLog;
    }

    const requestCloseOrGuard = () => {
      if (!state.ended) {
        closeGuardEl.hidden = false;
        guardCancelBtn.focus();
      } else {
        closeModal();
      }
    };

    headerCloseBtn.onclick = requestCloseOrGuard;
    guardCancelBtn.onclick = () => {
      closeGuardEl.hidden = true;
      endBtn.focus();
    };
    guardConfirmBtn.onclick = () => {
      closeGuardEl.hidden = true;
      void finish('사용자가 통화를 종료했습니다.', { graceful: false });
    };
    endBtn.onclick = () => {
      if (state.ended) {
        closeModal();
      } else {
        void finish('통화가 종료되었습니다.', { graceful: false });
      }
    };
    recapCloseBtn.onclick = closeModal;
    errorCloseBtn.onclick = closeModal;
    recapViewLogBtn.onclick = () => {
      closeModal();
      onViewCallLog?.();
    };
    errorRetryBtn.onclick = () => {
      void startSession({
        lead,
        useAvatar,
        avatarProvider: provider,
        audioContext: null,
        prepareAuth,
        createCallAndAvatar,
        requestSarahAvatarSession,
        endTavusSessions,
        onCallCreated,
        onCallEnded,
        onViewCallLog,
      });
    };

    // Reset modal UI for a fresh call
    modalEl.classList.toggle('is-voice-only', !avatarEnabled);
    setLiveDot('');
    headerTitleEl.textContent = avatarEnabled ? '아바타 상담 연결 중' : '음성 상담 연결 중';
    timerEl.textContent = '00:00';
    popoverEngineMeta.textContent = PROVIDER_LABELS[provider] || provider;
    popoverSwitchBtn.disabled = false;
    renderSyncControl();
    setPresenterMenuOpen(false);
    closeGuardEl.hidden = true;
    muteBtn.disabled = true;
    muteBtn.classList.remove('is-muted');
    muteBtn.setAttribute('aria-pressed', 'false');
    muteLabelEl.textContent = '음소거';
    micStatusEl.textContent = '마이크 권한 확인 중...';
    if (modalLogCountEl) modalLogCountEl.textContent = '0';
    if (modalCopyLogLabelEl) modalCopyLogLabelEl.textContent = '로그 복사';
    if (modalCopyLogBtn) {
      modalCopyLogBtn.classList.remove('is-copied');
      modalCopyLogBtn.disabled = false;
    }
    const popoverCopyMeta = popoverCopyLogBtn.querySelector('.uc3-popover-meta');
    if (popoverCopyMeta) popoverCopyMeta.textContent = 'JSON';
    endBtn.textContent = '통화 종료';
    endBtn.classList.remove('is-neutral');
    endBtn.disabled = false;

    videoLiam.srcObject = null;
    videoSarah.srcObject = null;
    videoLiam.classList.remove('is-active', 'is-crossfading-out');
    videoSarah.classList.remove('is-active', 'is-crossfading-out');
    audioUnlockBar.hidden = true;

    stageOverlay.hidden = false;
    connectingCard.hidden = false;
    voiceStudioCard.hidden = true;
    recapCard.hidden = true;
    errorCard.hidden = true;
    lowerThirdEl.hidden = true;
    connectSubtitleEl.textContent = avatarEnabled
      ? `${PROVIDER_LABELS[provider]} 실사 아바타와 음성 채널을 준비하고 있습니다.`
      : '실시간 WebRTC 음성 채널을 준비하고 있습니다.';

    populateBrief(lead);
    setRailTab('transcript');
    updateRoster('liam', { prewarming: false });
    renderConnectSteps(1);

    state.transcriptStore = createTranscriptStore({ customerName: lead?.customerName || '' });
    renderTranscripts();

    state.characterController = createCharacterController({
      initial: 'liam',
      onHandoffArmed() {
        logTimeline('handoff_armed', { ultravoxStatus: state.lastStatus, latestAgentOrdinal: state.latestAgentOrdinal });
        requestSarahAvatar('handoff_armed');
        updateRoster('liam', { prewarming: true });
      },
      onChange(nextCharacter, reason) {
        if (nextCharacter === 'sarah') {
          requestSarahAvatar(reason || 'character_switched');
        }
        const isGraceful = reason === 'tool_used_after_speech' || reason === 'tool_used';
        const drainMs = isGraceful
          ? computeHandoffDrainMs({
              hasAvatarBridge: Boolean(state.avatarBridge),
              syncMode: state.syncMode,
              lastSpeakingEndedAt: state.lastSpeakingEndedAt,
            })
          : 0;
        logTimeline('character_switched', {
          nextCharacter,
          reason,
          graceful: isGraceful,
          drainMs,
          syncMode: state.syncMode,
          ultravoxStatus: state.lastStatus,
          liamSlot: state.latestBridgeState.slots.liam,
          sarahSlot: state.latestBridgeState.slots.sarah,
          sarahHasAudio: Boolean(state.latestBridgeState.hasAudio?.sarah),
        });
        state.avatarBridge?.setActiveCharacter(nextCharacter, { graceful: isGraceful, drainMs });
        updateRoster(nextCharacter, { prewarming: false, handoffCompleted: nextCharacter === 'sarah' });
        if (nextCharacter === 'sarah') {
          announceSr('Commercial Display Specialist Sarah가 상담에 합류했습니다.');
        }
        renderStageSurface();
      },
    });

    if (!modalEl.open) {
      modalEl.showModal();
    }
    logTimeline('call_join', { useAvatar: avatarEnabled, avatarProvider: provider, syncMode: state.syncMode });

    try {
      // Check mic permission cleanly before allocating call
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop());
      if (state.ended) return;

      if (!state.audioContext) {
        state.audioContext = new AudioContext();
      }
      state.audioContext.addEventListener('statechange', () => {
        logTimeline('audio_context_state_change', { state: state.audioContext?.state || 'none' });
        updateAudioUnlockBanner();
      });
      state.audioContext.resume().catch(() => {});
      updateAudioUnlockBanner();

      state.toneController = createCallToneController(state.audioContext);
      state.toneController.startRingback();

      renderConnectSteps(2);
      await prepareAuth?.();
      if (state.ended) return;

      const bridgeCallbacks = avatarEnabled ? {
        onTimelineEvent(event, detail) {
          logTimeline(event, detail);
        },
        onDisplaySwitched(prevChar, nextChar) {
          if (prevChar === 'liam' && nextChar === 'sarah' && !state.liamStoppedAfterHandoff && state.avatarBridge) {
            state.liamStoppedAfterHandoff = true;
            videoLiam.classList.add('is-crossfading-out');
            clearTimeout(state.liamStopTimer);
            state.liamStopTimer = setTimeout(() => {
              state.liamStopTimer = null;
              videoLiam.classList.remove('is-crossfading-out');
              if (state.ended || !state.avatarBridge) return;
              void Promise.resolve(state.avatarBridge.stopCharacter('liam')).then(stoppedId => {
                if (provider === 'tavus' && stoppedId) {
                  void endTavusSessions?.({
                    singleSession: { character: 'liam', conversationId: stoppedId },
                  });
                }
                logTimeline('avatar_liam_stopped_after_handoff', {
                  provider,
                  stoppedId: stoppedId || null,
                  crossfadeDelayMs: LIAM_POST_HANDOFF_STOP_DELAY_MS,
                });
              });
            }, LIAM_POST_HANDOFF_STOP_DELAY_MS);
          }
        },
        onStateChange(nextState) {
          state.latestBridgeState = nextState;
          renderStageSurface();
        },
      } : null;

      const attachReadyBridge = bridge => {
        if (state.ended) {
          void bridge.dispose();
          return;
        }
        state.avatarBridge = bridge;
        logTimeline('avatar_bridge_attached', {
          provider,
          activeCharacter: state.characterController.activeCharacter,
          hasPendingSarah: Boolean(state.pendingSarahSession),
          hasSourceNode: Boolean(state.session?.agentSourceNode),
        });
        if (state.session) {
          state.avatarBridge.attachSessionAudioElement(state.session.audioElement);
        }
        state.avatarBridge.setSyncMode(state.syncMode);
        state.avatarBridge.setActiveCharacter(state.characterController.activeCharacter);
        if (state.session) {
          state.avatarBridge.setUltravoxStatus(state.session.status);
          state.avatarBridge.syncAgentSource(state.session.agentSourceNode);
        }
        if (state.pendingSarahSession) {
          const queued = state.pendingSarahSession;
          state.pendingSarahSession = null;
          state.avatarBridge.startCharacter('sarah', queued);
        } else if (state.sarahSessionFailedMessage) {
          state.avatarBridge.markCharacterFailed('sarah', state.sarahSessionFailedMessage);
        }
        if (state.characterController.activeCharacter === 'sarah' && !state.liamStoppedAfterHandoff) {
          state.liamStoppedAfterHandoff = true;
          void Promise.resolve(state.avatarBridge.stopCharacter('liam')).then(stoppedId => {
            if (provider === 'tavus' && stoppedId) {
              void endTavusSessions?.({
                singleSession: { character: 'liam', conversationId: stoppedId },
              });
            }
            logTimeline('avatar_liam_stopped_after_handoff', {
              provider,
              stoppedId: stoppedId || null,
            });
          });
        }
        renderStageSurface();
      };

      const handleBridgeInitError = (providerName, err) => {
        console.warn(`[uc3-${providerName}] bridge initialization failed:`, err);
        logTimeline('avatar_bridge_init_error', {
          provider: providerName,
          error: err?.message || String(err || ''),
        });
        if (state.session?.audioElement) state.session.audioElement.muted = false;
        videoLiam.muted = true;
        videoSarah.muted = true;
        if (audioLiam) audioLiam.muted = true;
        if (audioSarah) audioSarah.muted = true;
        state.latestBridgeState = {
          activeCharacter: state.characterController.activeCharacter,
          slots: { liam: 'fallback', sarah: 'fallback' },
          hasAudio: { liam: false, sarah: false },
        };
        renderStageSurface();
      };

      let bridgePromise = null;
      let earlyBridgeStarted = false;
      const startTalkingAvatarBridgeEarly = payload => {
        if (!avatarEnabled || provider !== 'talking-avatar' || state.ended || earlyBridgeStarted) return bridgePromise;
        if (!hasAnyTalkingAvatarSession(payload)) return bridgePromise;
        earlyBridgeStarted = true;
        if (payload?.sessions?.sarah?.wsUrl) {
          state.sarahSessionRequested = true;
        }
        bridgePromise = createTalkingAvatarBridge({
          audioContext: state.audioContext,
          sessions: payload.sessions,
          videos: { liam: videoLiam, sarah: videoSarah },
          sessionAudioElement: state.session?.audioElement || null,
          syncMode: state.syncMode,
          ...bridgeCallbacks,
        }).then(attachReadyBridge).catch(err => handleBridgeInitError('talking-avatar', err));
        return bridgePromise;
      };

      const callPayload = await createCallAndAvatar(provider, state.abortController.signal, {
        onEarlyAvatarPayload(earlyProvider, earlyPayload) {
          if (earlyProvider === 'talking-avatar' && hasAnyTalkingAvatarSession(earlyPayload)) {
            startTalkingAvatarBridgeEarly(earlyPayload);
          }
        },
      });
      if (state.ended) return;

      state.callId = callPayload.callId;
      logTimeline('call_created', {
        callId: callPayload.callId,
        avatarProvider: provider,
        hasAvatarPayload: Boolean(callPayload.simli || callPayload.talkingAvatar || callPayload.tavus),
        avatarError: callPayload.talkingAvatarError || callPayload.simliError || callPayload.tavusError || null,
      });
      onCallCreated?.(callPayload.callId);
      renderConnectSteps(3);

      state.session = new UltravoxSession({
        audioContext: state.audioContext,
        additionalMessages: new Set(LIAM_ADDITIONAL_MESSAGES),
      });
      if (state.avatarBridge) {
        state.avatarBridge.attachSessionAudioElement(state.session.audioElement);
        state.avatarBridge.setUltravoxStatus(state.session.status);
        state.avatarBridge.syncAgentSource(state.session.agentSourceNode);
      }

      state.session.addEventListener('data_message', ev => {
        const msg = ev.message;
        if (msg?.type && msg.type !== 'transcript') {
          logTimeline('data_message', { type: msg.type, toolName: msg.toolName || null });
        }
        const toolLabel = buildToolActivityLabel(msg);
        if (toolLabel) {
          setToolActivity(toolLabel);
        } else if (msg?.type === 'tool_used') {
          setToolActivity('');
        }

        state.characterController.handleDataMessage(msg, {
          ultravoxStatus: state.lastStatus,
          latestAgentOrdinal: state.latestAgentOrdinal,
        });
        if (
          state.characterController.activeCharacter === 'liam' &&
          !state.sarahSessionRequested &&
          isHandoffInvokingMessage(msg)
        ) {
          requestSarahAvatar('prewarm_invoking_tool');
        }
        if (
          (msg?.type === 'playback_clear_buffer' || msg?.type === 'user_started_speaking') &&
          state.lastStatus === 'speaking'
        ) {
          logTimeline('avatar_interrupt_sent', {
            triggerType: msg.type,
            activeCharacter: state.characterController.activeCharacter,
            displayCharacter: state.latestBridgeState.activeCharacter,
          });
          state.avatarBridge?.interrupt();
        }
      });

      state.session.addEventListener('transcripts', () => {
        const list = state.session.transcripts;
        const lastAgent = [...list].reverse().find(item => item?.speaker === 'agent');
        if (lastAgent && Number.isFinite(lastAgent.ordinal)) {
          state.latestAgentOrdinal = lastAgent.ordinal;
        }
        const beforeOrdinals = new Set(state.transcriptStore.list().map(item => item.ordinal));
        state.transcriptStore.update(list, state.characterController.activeCharacter);

        const trimmedAgentText = String(lastAgent?.text || '').trim();
        if (trimmedAgentText) {
          if (Number.isFinite(lastAgent.ordinal) && !state.seenAgentOrdinals.has(lastAgent.ordinal)) {
            state.seenAgentOrdinals.add(lastAgent.ordinal);
            logTimeline('agent_transcript_new', {
              ordinal: lastAgent.ordinal,
              activeCharacter: state.characterController.activeCharacter,
              preview: trimmedAgentText.slice(0, 60),
            });
          }
          const switched = state.characterController.handleAgentTranscript(trimmedAgentText, {
            ordinal: lastAgent.ordinal,
          });
          if (switched && Number.isFinite(lastAgent.ordinal) && !beforeOrdinals.has(lastAgent.ordinal)) {
            state.transcriptStore.retagAgentOrdinal(lastAgent.ordinal, 'sarah');
          } else if (
            state.characterController.activeCharacter === 'liam' &&
            !state.sarahSessionRequested &&
            shouldPrewarmSarahForAgentTranscript(trimmedAgentText)
          ) {
            requestSarahAvatar('prewarm_transcript');
          }
          if (lastAgent.isFinal && Number.isFinite(lastAgent.ordinal) && !state.loggedFinalAgentOrdinals.has(lastAgent.ordinal)) {
            state.loggedFinalAgentOrdinals.add(lastAgent.ordinal);
            const stored = state.transcriptStore.list().find(item => item.ordinal === lastAgent.ordinal);
            logTimeline('agent_transcript_final', {
              ordinal: lastAgent.ordinal,
              speakerLabel: stored?.speakerLabel || state.characterController.activeCharacter,
              preview: trimmedAgentText.slice(-60),
            });
          }
        }
        renderTranscripts();
      });

      if (avatarEnabled) {
        if (provider === 'simli' && hasAnySimliSession(callPayload.simli)) {
          createSimliBridge({
            audioContext: state.audioContext,
            sessions: callPayload.simli.sessions,
            videos: { liam: videoLiam, sarah: videoSarah },
            audios: { liam: audioLiam, sarah: audioSarah },
            sessionAudioElement: state.session.audioElement,
            syncMode: state.syncMode,
            ...bridgeCallbacks,
          }).then(attachReadyBridge).catch(err => handleBridgeInitError('simli', err));
        } else if (provider === 'talking-avatar' && (earlyBridgeStarted || hasAnyTalkingAvatarSession(callPayload.talkingAvatar))) {
          startTalkingAvatarBridgeEarly(callPayload.talkingAvatar);
        } else if (provider === 'tavus' && callPayload.tavus?.sessions) {
          createTavusBridge({
            audioContext: state.audioContext,
            sessions: callPayload.tavus.sessions,
            videos: { liam: videoLiam, sarah: videoSarah },
            sessionAudioElement: state.session.audioElement,
            syncMode: state.syncMode,
            ...bridgeCallbacks,
          }).then(attachReadyBridge).catch(err => handleBridgeInitError('tavus', err));
        } else {
          state.latestBridgeState = {
            activeCharacter: 'liam',
            slots: { liam: 'fallback', sarah: 'fallback' },
            hasAudio: { liam: false, sarah: false },
          };
          renderStageSurface();
        }
      }

      if (avatarEnabled && provider === 'talking-avatar' && bridgePromise) {
        connectSubtitleEl.textContent = 'Liam 실사 아바타 영상·음성 채널을 동기화하고 있습니다...';
        await bridgePromise;
        if (state.ended) return;
        if (state.avatarBridge?.waitForCharacterReady) {
          const waitStart = performance.now();
          const waitRes = await state.avatarBridge.waitForCharacterReady('liam', 11000);
          logTimeline('avatar_initial_ready_wait_done', {
            provider,
            character: 'liam',
            waitedMs: Math.round(performance.now() - waitStart),
            ready: Boolean(waitRes?.ready),
            slotStatus: waitRes?.status || 'unknown',
            timedOut: Boolean(waitRes?.timedOut),
          });
          if (state.ended) return;
        }
      }

      await connectUc3Session(state.session, callPayload.joinUrl, nextState => {
        if (state.ended || state.drainingDisconnect) return;

        if (nextState === 'disconnected') {
          const prevStatus = state.lastStatus;
          state.lastStatus = nextState;
          if (prevStatus === 'speaking') {
            state.lastSpeakingEndedAt = Date.now();
          }
          state.avatarBridge?.setUltravoxStatus(nextState);
          const drainMs = computeDisconnectDrainMs({
            hasAvatarBridge: Boolean(state.avatarBridge),
            syncMode: state.syncMode,
            lastStatus: prevStatus,
            lastSpeakingEndedAt: state.lastSpeakingEndedAt,
          });
          if (drainMs > 0) {
            state.drainingDisconnect = true;
            muteBtn.disabled = true;
            popoverSwitchBtn.disabled = true;
            headerTitleEl.textContent = '통화 마무리 중...';
            renderLowerThird(
              state.avatarBridge?.getState().activeCharacter || state.characterController.activeCharacter,
              'disconnecting'
            );
            logTimeline('disconnect_drain_start', { drainMs, syncMode: state.syncMode });
            state.disconnectDrainTimer = setTimeout(() => {
              state.disconnectDrainTimer = null;
              state.drainingDisconnect = false;
              void finish('통화가 종료되었습니다.', { graceful: true });
            }, drainMs);
            return;
          }
          void finish('통화가 종료되었습니다.', { graceful: true });
          return;
        }

        const prevStatus = state.lastStatus;
        state.lastStatus = nextState;
        if (prevStatus === 'speaking' && nextState !== 'speaking') {
          state.lastSpeakingEndedAt = Date.now();
        }
        if (nextState === 'speaking') {
          setToolActivity('');
        }

        logTimeline('status_change', {
          from: prevStatus,
          to: nextState,
          activeCharacter: state.characterController.activeCharacter,
          displayCharacter: state.avatarBridge ? state.latestBridgeState.activeCharacter : state.characterController.activeCharacter,
        });

        state.avatarBridge?.syncAgentSource(state.session.agentSourceNode);
        state.avatarBridge?.setUltravoxStatus(nextState);
        attachVoiceAnalyser(state.session.agentSourceNode);
        state.characterController.handleStatusChange(prevStatus, nextState);

        if (nextState === 'idle' || nextState === 'listening' || nextState === 'thinking' || nextState === 'speaking') {
          state.toneController?.stopRingback();
          muteBtn.disabled = false;
          syncMuteControl();
          if (!state.hasConnected) {
            state.hasConnected = true;
            state.callConnectedAt = Date.now();
            setLiveDot('is-live');
            headerTitleEl.textContent = '실시간 AI 상담 중';
            if (nextState === 'listening' || nextState === 'idle') {
              state.toneController?.playConnectedChime();
            }
            state.callTimerInterval = setInterval(() => {
              if (!state.ended && state.callConnectedAt) {
                timerEl.textContent = formatCallDuration((Date.now() - state.callConnectedAt) / 1000);
              }
            }, 500);
            startVoiceBarsLoop();
          }
        }
        renderStageSurface();
      });
    } catch (err) {
      if (!state.ended) {
        await finish('연결 실패', { graceful: false, error: err });
      }
    }
  }

  return {
    startSession,
    updateCallLogStatus({ state: logState, summary = '' } = {}) {
      if (!activeRun || !activeRun.ended || recapCard.hidden) return;
      if (logState === 'loading') {
        recapLogBoxEl.textContent = 'AI 통화 요약 및 구조화 콜 로그를 생성하고 있습니다...';
      } else if (logState === 'ready') {
        recapLogBoxEl.textContent = summary || '구조화 콜 로그 생성이 완료되었습니다.';
        recapViewLogBtn.hidden = false;
      } else if (logState === 'error') {
        recapLogBoxEl.textContent = '요약 로그 생성 중 오류가 발생했습니다. 메인 화면에서 상세 내용을 확인하세요.';
        recapViewLogBtn.hidden = false;
      }
    },
    isOpen() {
      return modalEl.open;
    },
    close: closeModal,
  };
}
