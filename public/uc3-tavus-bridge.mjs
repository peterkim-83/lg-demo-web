import {
  CHUNK_SAMPLES,
  HANDOFF_EARLY_SWITCH_HEADROOM_MS,
  TARGET_SAMPLE_RATE,
  buildTavusEchoMessage,
  buildTavusInterruptMessage,
  createSilencePcm16Base64,
  encodeInt16ToBase64,
  shouldForwardEchoChunk,
} from './uc3-tavus-helpers.mjs';

const DAILY_SCRIPT_URL = 'https://unpkg.com/@daily-co/daily-js@0.95.0/dist/daily.js';
let dailyLoaderPromise = null;

function loadDailySdk() {
  const existing = window.Daily || window.DailyIframe;
  if (existing) return Promise.resolve(existing);
  if (!dailyLoaderPromise) {
    dailyLoaderPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = DAILY_SCRIPT_URL;
      script.async = true;
      script.onload = () => {
        const sdk = window.Daily || window.DailyIframe;
        if (sdk) resolve(sdk);
        else reject(new Error('Daily SDK did not expose global object'));
      };
      script.onerror = () => {
        dailyLoaderPromise = null;
        reject(new Error('Failed to load Daily SDK'));
      };
      document.head.appendChild(script);
    });
  }
  return dailyLoaderPromise;
}

export async function createTavusBridge({
  audioContext,
  sessions,
  videos,
  sessionAudioElement = null,
  syncMode: initialSyncMode = 'locked',
  onStateChange,
  onTimelineEvent,
  onDisplaySwitched,
}) {
  const Daily = await loadDailySdk();
  await audioContext.audioWorklet.addModule('./uc3-pcm-worklet.js');

  const workletNode = new AudioWorkletNode(audioContext, 'uc3-pcm-processor', {
    processorOptions: {
      targetSampleRate: TARGET_SAMPLE_RATE,
      chunkSamples: CHUNK_SAMPLES,
    },
  });
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;
  workletNode.connect(silentGain);
  silentGain.connect(audioContext.destination);

  const silenceDoneBase64 = createSilencePcm16Base64(TARGET_SAMPLE_RATE, 40);
  const slotStates = {
    liam: {
      status: sessions?.liam ? 'connecting' : 'unavailable',
      call: null,
      conversationId: sessions?.liam?.conversationId || null,
      joined: false,
      videoTrack: null,
      audioTrack: null,
    },
    sarah: {
      status: sessions?.sarah ? 'connecting' : 'unavailable',
      call: null,
      conversationId: sessions?.sarah?.conversationId || null,
      joined: false,
      videoTrack: null,
      audioTrack: null,
    },
  };

  let disposed = false;
  let pcmCharacter = 'liam';
  let displayCharacter = 'liam';
  let displaySwitchTimer = null;
  let pendingDisplayTarget = null;
  let displaySwitchDeadlineAt = 0;
  let ultravoxStatus = 'idle';
  let syncMode = initialSyncMode === 'low-latency' ? 'low-latency' : 'locked';
  let audioEl = sessionAudioElement || null;
  let currentSourceNode = null;
  let activeInferenceId = null;
  let sentChunkCount = 0;
  let lastAudioRouteKey = null;
  let droppedPcmEpisodeKey = null;

  function syncAudioOutput() {
    const activeSlot = slotStates[displayCharacter];
    const hasAudio = Boolean(activeSlot?.audioTrack);
    const useTavusAudio = (
      !disposed &&
      syncMode === 'locked' &&
      Boolean(currentSourceNode) &&
      activeSlot?.status === 'ready' &&
      hasAudio
    );
    if (audioEl) {
      audioEl.muted = useTavusAudio;
    }
    for (const character of ['liam', 'sarah']) {
      const videoEl = videos?.[character];
      if (!videoEl) continue;
      videoEl.muted = !(useTavusAudio && character === displayCharacter);
    }
    if (useTavusAudio && videos?.[displayCharacter]?.srcObject) {
      videos[displayCharacter].play().catch(() => {});
    }
    const route = useTavusAudio ? 'avatar' : 'ultravox';
    const routeKey = `${route}:${displayCharacter}:${activeSlot?.status || 'unavailable'}:${hasAudio}:${Boolean(currentSourceNode)}:${syncMode}:${disposed}`;
    if (routeKey !== lastAudioRouteKey) {
      lastAudioRouteKey = routeKey;
      onTimelineEvent?.('audio_route_changed', {
        provider: 'tavus',
        route,
        displayCharacter,
        pcmCharacter,
        syncMode,
        slotStatus: activeSlot?.status || 'unavailable',
        hasAudio,
        hasSourceNode: Boolean(currentSourceNode),
        ultravoxAudioMuted: Boolean(audioEl?.muted),
        disposed,
      });
    }
  }

  function refreshMediaStream(character) {
    const slot = slotStates[character];
    const videoEl = videos?.[character];
    if (!videoEl) return;
    const tracks = [slot.videoTrack, slot.audioTrack].filter(Boolean);
    if (tracks.length === 0) {
      videoEl.srcObject = null;
      return;
    }
    videoEl.playsInline = true;
    videoEl.srcObject = new MediaStream(tracks);
    videoEl.play().catch(() => {});
  }

  function getSnapshot() {
    return {
      activeCharacter: displayCharacter,
      pcmCharacter,
      syncMode,
      slots: {
        liam: slotStates.liam.status,
        sarah: slotStates.sarah.status,
      },
      hasAudio: {
        liam: Boolean(slotStates.liam.audioTrack),
        sarah: Boolean(slotStates.sarah.audioTrack),
      },
    };
  }

  function emitState() {
    syncAudioOutput();
    onStateChange?.(getSnapshot());
  }

  function completeDisplaySwitch(target, { earlyClamped = false } = {}) {
    displaySwitchTimer = null;
    pendingDisplayTarget = null;
    displaySwitchDeadlineAt = 0;
    if (disposed || displayCharacter === target) return;
    const prevDisplay = displayCharacter;
    displayCharacter = target;
    onTimelineEvent?.('display_switched', {
      from: prevDisplay,
      to: target,
      syncMode,
      earlyClamped,
    });
    emitState();
    onDisplaySwitched?.(prevDisplay, target);
  }

  function scheduleDisplaySwitch(target, delayMs, { earlyClamped = false } = {}) {
    if (displaySwitchTimer !== null) {
      clearTimeout(displaySwitchTimer);
      displaySwitchTimer = null;
    }
    if (delayMs <= 0) {
      completeDisplaySwitch(target, { earlyClamped });
      return;
    }
    pendingDisplayTarget = target;
    displaySwitchDeadlineAt = Date.now() + delayMs;
    displaySwitchTimer = setTimeout(() => {
      completeDisplaySwitch(target, { earlyClamped });
    }, delayMs);
  }

  function clampPendingDisplaySwitchForFirstChunk() {
    if (displaySwitchTimer === null || !pendingDisplayTarget || pendingDisplayTarget !== pcmCharacter) return;
    const maxRemainingMs = syncMode === 'locked' ? HANDOFF_EARLY_SWITCH_HEADROOM_MS : 0;
    const remainingMs = Math.max(0, displaySwitchDeadlineAt - Date.now());
    if (remainingMs > maxRemainingMs) {
      onTimelineEvent?.('handoff_drain_clamped', {
        provider: 'tavus',
        target: pendingDisplayTarget,
        prevRemainingMs: remainingMs,
        clampedMs: maxRemainingMs,
        syncMode,
      });
      scheduleDisplaySwitch(pendingDisplayTarget, maxRemainingMs, { earlyClamped: true });
    }
  }

  function newInferenceId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `utt-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  }

  function sendEchoChunk(int16Array) {
    const slot = slotStates[pcmCharacter];
    if (!slot?.joined || !slot.call || !slot.conversationId) {
      const episodeKey = `${pcmCharacter}:${slot?.status || 'unavailable'}:${Boolean(slot?.joined)}`;
      if (droppedPcmEpisodeKey !== episodeKey) {
        droppedPcmEpisodeKey = episodeKey;
        onTimelineEvent?.('pcm_dropped_slot_not_ready', {
          provider: 'tavus',
          character: pcmCharacter,
          slotStatus: slot?.status || 'unavailable',
          joined: Boolean(slot?.joined),
        });
      }
      return;
    }
    if (!activeInferenceId) activeInferenceId = newInferenceId();
    droppedPcmEpisodeKey = null;
    sentChunkCount += 1;
    if (sentChunkCount === 1) {
      onTimelineEvent?.('tavus_utterance_first_chunk', { character: pcmCharacter, inferenceId: activeInferenceId });
      clampPendingDisplaySwitchForFirstChunk();
    }
    const msg = buildTavusEchoMessage({
      conversationId: slot.conversationId,
      audioBase64: encodeInt16ToBase64(int16Array),
      inferenceId: activeInferenceId,
      done: false,
      sampleRate: TARGET_SAMPLE_RATE,
    });
    try {
      slot.call.sendAppMessage(msg, '*');
    } catch (err) {
      console.warn('[uc3-tavus] sendAppMessage failed:', err);
    }
  }

  function finishUtterance() {
    const slot = slotStates[pcmCharacter];
    if (!activeInferenceId || sentChunkCount <= 0) {
      activeInferenceId = null;
      sentChunkCount = 0;
      return;
    }
    if (slot?.joined && slot.call && slot.conversationId) {
      const msg = buildTavusEchoMessage({
        conversationId: slot.conversationId,
        audioBase64: silenceDoneBase64,
        inferenceId: activeInferenceId,
        done: true,
        sampleRate: TARGET_SAMPLE_RATE,
      });
      try {
        slot.call.sendAppMessage(msg, '*');
        onTimelineEvent?.('tavus_utterance_done', { character: pcmCharacter, inferenceId: activeInferenceId, chunks: sentChunkCount });
      } catch (err) {
        console.warn('[uc3-tavus] sendAppMessage done failed:', err);
      }
    }
    activeInferenceId = null;
    sentChunkCount = 0;
  }

  function interrupt(targetCharacter = pcmCharacter) {
    const slot = slotStates[targetCharacter];
    const shouldSend = Boolean(slot?.joined && slot.call && slot.conversationId && (sentChunkCount > 0 || ultravoxStatus === 'speaking'));
    if (shouldSend) {
      try {
        slot.call.sendAppMessage(buildTavusInterruptMessage(slot.conversationId), '*');
        onTimelineEvent?.('tavus_interrupt', { character: targetCharacter, chunks: sentChunkCount });
      } catch (err) {
        console.warn('[uc3-tavus] interrupt failed:', err);
      }
    }
    if (targetCharacter === pcmCharacter) {
      try {
        workletNode.port.postMessage({ type: 'reset' });
      } catch {}
      activeInferenceId = null;
      sentChunkCount = 0;
    }
  }

  workletNode.port.onmessage = event => {
    if (disposed || event.data?.type !== 'chunk') return;
    const slot = slotStates[pcmCharacter];
    if (!slot?.joined || slot.status !== 'ready') return;

    const rms = Number(event.data.rms) || 0;
    if (!shouldForwardEchoChunk({ ultravoxStatus, rms, sentChunkCount })) return;
    sendEchoChunk(new Int16Array(event.data.pcm));
  };

  async function joinCharacterRoom(character, sessionInfo) {
    if (!sessionInfo?.conversationUrl || !sessionInfo?.conversationId) return;
    const slot = slotStates[character];
    try {
      const call = Daily.createCallObject({
        allowMultipleCallInstances: true,
        audioSource: false,
        videoSource: false,
        subscribeToTracksAutomatically: true,
      });
      slot.call = call;

      call.on('track-started', ev => {
        if (disposed || ev.participant?.local || !ev.track) return;
        if (ev.track.kind === 'video') {
          slot.videoTrack = ev.track;
          slot.status = 'ready';
          refreshMediaStream(character);
          onTimelineEvent?.('tavus_slot_ready', { character, kind: 'video' });
          emitState();
        } else if (ev.track.kind === 'audio') {
          slot.audioTrack = ev.track;
          refreshMediaStream(character);
          onTimelineEvent?.('tavus_slot_ready', { character, kind: 'audio' });
          emitState();
        }
      });

      call.on('track-stopped', ev => {
        if (disposed || ev.participant?.local || !ev.track) return;
        if (ev.track.kind === 'video') {
          slot.videoTrack = null;
          refreshMediaStream(character);
          if (slot.status !== 'ended') slot.status = 'fallback';
          emitState();
        } else if (ev.track.kind === 'audio') {
          slot.audioTrack = null;
          refreshMediaStream(character);
          emitState();
        }
      });

      call.on('left-meeting', () => {
        slot.joined = false;
        slot.videoTrack = null;
        slot.audioTrack = null;
        refreshMediaStream(character);
        if (!disposed && slot.status !== 'unavailable') {
          slot.status = 'ended';
        }
        emitState();
      });

      call.on('error', err => {
        console.warn(`[uc3-tavus] Daily error (${character}):`, err);
        slot.joined = false;
        slot.videoTrack = null;
        slot.audioTrack = null;
        refreshMediaStream(character);
        if (!disposed) {
          slot.status = 'fallback';
        }
        emitState();
      });

      await call.join({
        url: sessionInfo.conversationUrl,
        audioSource: false,
        videoSource: false,
      });
      if (disposed) {
        await call.leave().catch(() => {});
        return;
      }
      slot.joined = true;
      if (slot.status === 'connecting') emitState();
    } catch (err) {
      console.warn(`[uc3-tavus] Daily join failed (${character}):`, err);
      slot.joined = false;
      slot.status = 'fallback';
      emitState();
    }
  }

  async function stopCharacterSlot(character) {
    const slot = slotStates[character];
    if (!slot) return null;
    const stoppedConversationId = slot.conversationId || null;
    slot.videoTrack = null;
    slot.audioTrack = null;
    const videoEl = videos?.[character];
    if (videoEl) {
      videoEl.muted = true;
      videoEl.srcObject = null;
    }
    const call = slot.call;
    slot.call = null;
    slot.joined = false;
    if (!disposed && slot.status !== 'unavailable') {
      slot.status = 'ended';
    }
    if (call) {
      try { await call.leave(); } catch {}
      try { await call.destroy(); } catch {}
    }
    return stoppedConversationId;
  }

  emitState();
  await Promise.all([
    sessions?.liam ? joinCharacterRoom('liam', sessions.liam) : Promise.resolve(),
    sessions?.sarah ? joinCharacterRoom('sarah', sessions.sarah) : Promise.resolve(),
  ]);

  return {
    startCharacter(character, sessionInfo) {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (!sessionInfo?.conversationUrl || !sessionInfo?.conversationId) {
        slot.status = 'fallback';
        emitState();
        return;
      }
      if (slot.call || slot.status === 'ready' || slot.status === 'connecting') {
        return;
      }
      slot.conversationId = sessionInfo.conversationId;
      slot.status = 'connecting';
      emitState();
      void joinCharacterRoom(target, sessionInfo);
    },

    markCharacterFailed(character, reason = 'failed') {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (slot.status === 'ready' || slot.status === 'ended') return;
      slot.status = 'fallback';
      onTimelineEvent?.('tavus_slot_error', {
        character: target,
        reason: String(reason || 'failed'),
      });
      emitState();
    },

    async stopCharacter(character) {
      const target = character === 'sarah' ? 'sarah' : 'liam';
      if (pcmCharacter === target) {
        interrupt(target);
      }
      const conversationId = await stopCharacterSlot(target);
      emitState();
      return conversationId;
    },
    syncAgentSource(agentSourceNode) {
      if (disposed || agentSourceNode === currentSourceNode) return;
      if (currentSourceNode) {
        try { currentSourceNode.disconnect(workletNode); } catch {}
      }
      currentSourceNode = agentSourceNode || null;
      if (currentSourceNode) {
        try {
          currentSourceNode.connect(workletNode);
        } catch (err) {
          console.warn('[uc3-tavus] agentSourceNode connect failed:', err);
          currentSourceNode = null;
        }
      }
      syncAudioOutput();
    },

    attachSessionAudioElement(nextAudioEl) {
      if (disposed) return;
      audioEl = nextAudioEl || null;
      syncAudioOutput();
    },

    setSyncMode(nextMode) {
      if (disposed) return;
      const target = nextMode === 'low-latency' ? 'low-latency' : 'locked';
      if (target === syncMode) return;
      syncMode = target;
      emitState();
    },

    setUltravoxStatus(nextStatus) {
      if (disposed) return;
      const prevStatus = ultravoxStatus;
      if (prevStatus === 'speaking' && nextStatus !== 'speaking') {
        finishUtterance();
      }
      ultravoxStatus = nextStatus;
    },

    setActiveCharacter(nextCharacter, { graceful = false, drainMs = 0 } = {}) {
      if (disposed) return;
      const target = nextCharacter === 'sarah' ? 'sarah' : 'liam';
      if (displaySwitchTimer !== null) {
        clearTimeout(displaySwitchTimer);
        displaySwitchTimer = null;
      }
      pendingDisplayTarget = null;
      displaySwitchDeadlineAt = 0;
      if (target === pcmCharacter && target === displayCharacter) return;

      if (graceful) {
        if (target !== pcmCharacter) {
          const prevPcm = pcmCharacter;
          finishUtterance();
          try { workletNode.port.postMessage({ type: 'reset' }); } catch {}
          pcmCharacter = target;
          onTimelineEvent?.('pcm_target_changed', { from: prevPcm, to: target, graceful: true, drainMs });
        }
        if (drainMs > 0 && displayCharacter !== target) {
          scheduleDisplaySwitch(target, drainMs);
          emitState();
          return;
        }
        if (displayCharacter !== target) {
          completeDisplaySwitch(target);
          return;
        }
        emitState();
        return;
      }

      if (target !== pcmCharacter) {
        const prevPcm = pcmCharacter;
        interrupt(pcmCharacter);
        pcmCharacter = target;
        onTimelineEvent?.('pcm_target_changed', { from: prevPcm, to: target, graceful: false, drainMs: 0 });
      }
      if (displayCharacter !== target) {
        completeDisplaySwitch(target);
        return;
      }
      emitState();
    },

    interrupt,

    getState: getSnapshot,

    async dispose({ graceful = false } = {}) {
      if (disposed) return;
      disposed = true;
      if (displaySwitchTimer !== null) {
        clearTimeout(displaySwitchTimer);
        displaySwitchTimer = null;
      }
      pendingDisplayTarget = null;
      displaySwitchDeadlineAt = 0;
      if (graceful) {
        finishUtterance();
        try { workletNode.port.postMessage({ type: 'reset' }); } catch {}
      } else {
        interrupt(pcmCharacter);
      }
      if (audioEl) {
        audioEl.muted = false;
        audioEl = null;
      }
      if (currentSourceNode) {
        try { currentSourceNode.disconnect(workletNode); } catch {}
        currentSourceNode = null;
      }
      try { workletNode.disconnect(); } catch {}
      try { silentGain.disconnect(); } catch {}
      for (const character of ['liam', 'sarah']) {
        slotStates[character].videoTrack = null;
        slotStates[character].audioTrack = null;
        const videoEl = videos?.[character];
        if (videoEl) {
          videoEl.muted = true;
          videoEl.srcObject = null;
        }
        const call = slotStates[character].call;
        slotStates[character].call = null;
        slotStates[character].joined = false;
        if (call) {
          try { await call.leave(); } catch {}
          try { await call.destroy(); } catch {}
        }
      }
    },
  };
}
