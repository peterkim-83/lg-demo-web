import {
  HANDOFF_EARLY_SWITCH_HEADROOM_MS,
  shouldForwardEchoChunk,
} from './uc3-tavus-helpers.mjs';
import {
  SIMLI_CHUNK_SAMPLES,
  SIMLI_SAMPLE_RATE,
  createSilencePcm16Bytes,
  int16ToPcmBytes,
} from './uc3-simli-helpers.mjs';

const SIMLI_SDK_URL = 'https://esm.sh/simli-client@3.2.0';
let simliSdkPromise = null;

function defaultLoadSimliSdk() {
  if (!simliSdkPromise) {
    simliSdkPromise = import(SIMLI_SDK_URL).catch(err => {
      simliSdkPromise = null;
      throw err;
    });
  }
  return simliSdkPromise;
}

export async function createSimliBridge({
  audioContext,
  sessions,
  videos,
  audios,
  sessionAudioElement = null,
  syncMode: initialSyncMode = 'locked',
  connectTimeoutMs = 25000,
  loadSdk = defaultLoadSimliSdk,
  onStateChange,
  onTimelineEvent,
  onDisplaySwitched,
}) {
  const { SimliClient, LogLevel } = await loadSdk();
  await audioContext.audioWorklet.addModule('./uc3-pcm-worklet.js');

  const workletNode = new AudioWorkletNode(audioContext, 'uc3-pcm-processor', {
    processorOptions: {
      targetSampleRate: SIMLI_SAMPLE_RATE,
      chunkSamples: SIMLI_CHUNK_SAMPLES,
    },
  });
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;
  workletNode.connect(silentGain);
  silentGain.connect(audioContext.destination);

  const silenceTailBytes = createSilencePcm16Bytes(SIMLI_SAMPLE_RATE, 100);
  const slotStates = {
    liam: {
      status: sessions?.liam?.sessionToken ? 'connecting' : 'unavailable',
      client: null,
      sessionToken: sessions?.liam?.sessionToken || null,
      faceId: sessions?.liam?.faceId || null,
      joined: false,
      hasAudio: false,
      connectTimer: null,
      cleanupAudioListeners: null,
    },
    sarah: {
      status: sessions?.sarah?.sessionToken ? 'connecting' : 'unavailable',
      client: null,
      sessionToken: sessions?.sarah?.sessionToken || null,
      faceId: sessions?.sarah?.faceId || null,
      joined: false,
      hasAudio: false,
      connectTimer: null,
      cleanupAudioListeners: null,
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
  let sentChunkCount = 0;
  let lastAudioRouteKey = null;
  let droppedPcmEpisodeKey = null;

  function syncAudioOutput() {
    const activeSlot = slotStates[displayCharacter];
    const hasAudio = Boolean(activeSlot?.hasAudio);
    const useAvatarAudio = (
      !disposed &&
      syncMode === 'locked' &&
      Boolean(currentSourceNode) &&
      activeSlot?.status === 'ready' &&
      hasAudio
    );
    if (audioEl) {
      audioEl.muted = useAvatarAudio;
    }
    for (const character of ['liam', 'sarah']) {
      const videoEl = videos?.[character];
      if (videoEl) {
        videoEl.muted = true;
        if (videoEl.srcObject) {
          videoEl.play?.().catch?.(() => {});
        }
      }
      const avatarAudioEl = audios?.[character];
      if (avatarAudioEl) {
        const shouldUnmute = useAvatarAudio && character === displayCharacter;
        avatarAudioEl.muted = !shouldUnmute;
        if (shouldUnmute && avatarAudioEl.srcObject) {
          avatarAudioEl.play?.().catch?.(() => {});
        }
      }
    }
    const route = useAvatarAudio ? 'avatar' : 'ultravox';
    const routeKey = `${route}:${displayCharacter}:${activeSlot?.status || 'unavailable'}:${hasAudio}:${Boolean(currentSourceNode)}:${syncMode}:${disposed}`;
    if (routeKey !== lastAudioRouteKey) {
      lastAudioRouteKey = routeKey;
      onTimelineEvent?.('audio_route_changed', {
        provider: 'simli',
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
        liam: Boolean(slotStates.liam.hasAudio),
        sarah: Boolean(slotStates.sarah.hasAudio),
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
        provider: 'simli',
        target: pendingDisplayTarget,
        prevRemainingMs: remainingMs,
        clampedMs: maxRemainingMs,
        syncMode,
      });
      scheduleDisplaySwitch(pendingDisplayTarget, maxRemainingMs, { earlyClamped: true });
    }
  }

  function sendPcmChunk(int16Array) {
    const slot = slotStates[pcmCharacter];
    if (!slot?.joined || !slot.client) {
      const episodeKey = `${pcmCharacter}:${slot?.status || 'unavailable'}:${Boolean(slot?.joined)}`;
      if (droppedPcmEpisodeKey !== episodeKey) {
        droppedPcmEpisodeKey = episodeKey;
        onTimelineEvent?.('pcm_dropped_slot_not_ready', {
          provider: 'simli',
          character: pcmCharacter,
          slotStatus: slot?.status || 'unavailable',
          joined: Boolean(slot?.joined),
        });
      }
      return;
    }
    const bytes = int16ToPcmBytes(int16Array);
    if (bytes.length === 0) return;
    droppedPcmEpisodeKey = null;
    sentChunkCount += 1;
    if (sentChunkCount === 1) {
      onTimelineEvent?.('simli_utterance_first_chunk', {
        character: pcmCharacter,
        byteLength: bytes.length,
      });
      clampPendingDisplaySwitchForFirstChunk();
    }
    try {
      slot.client.sendAudioData(bytes);
    } catch (err) {
      console.warn('[uc3-simli] sendAudioData failed:', err);
    }
  }

  function finishUtterance() {
    const slot = slotStates[pcmCharacter];
    if (sentChunkCount <= 0) {
      sentChunkCount = 0;
      return;
    }
    if (slot?.joined && slot.client) {
      try {
        slot.client.sendAudioData(silenceTailBytes);
        onTimelineEvent?.('simli_utterance_done', {
          character: pcmCharacter,
          chunks: sentChunkCount,
        });
      } catch (err) {
        console.warn('[uc3-simli] sendAudioData silence tail failed:', err);
      }
    }
    sentChunkCount = 0;
  }

  function interrupt(targetCharacter = pcmCharacter) {
    const slot = slotStates[targetCharacter];
    const shouldSend = Boolean(
      slot?.joined &&
      slot.client &&
      (sentChunkCount > 0 || ultravoxStatus === 'speaking')
    );
    if (shouldSend) {
      try {
        slot.client.ClearBuffer();
        onTimelineEvent?.('simli_interrupt', {
          character: targetCharacter,
          chunks: sentChunkCount,
        });
      } catch (err) {
        console.warn('[uc3-simli] ClearBuffer failed:', err);
      }
    }
    if (targetCharacter === pcmCharacter) {
      try {
        workletNode.port.postMessage({ type: 'reset' });
      } catch {}
      sentChunkCount = 0;
    }
  }

  workletNode.port.onmessage = event => {
    if (disposed || event.data?.type !== 'chunk') return;
    const slot = slotStates[pcmCharacter];
    if (!slot?.joined || slot.status !== 'ready') return;

    const rms = Number(event.data.rms) || 0;
    if (!shouldForwardEchoChunk({ ultravoxStatus, rms, sentChunkCount })) return;
    sendPcmChunk(new Int16Array(event.data.pcm));
  };

  async function stopSlotClient(slot) {
    if (slot.connectTimer !== null) {
      clearTimeout(slot.connectTimer);
      slot.connectTimer = null;
    }
    if (slot.cleanupAudioListeners) {
      slot.cleanupAudioListeners();
      slot.cleanupAudioListeners = null;
    }
    const client = slot.client;
    slot.client = null;
    slot.joined = false;
    slot.hasAudio = false;
    if (client) {
      try { await client.stop(); } catch {}
      try { await client.audioContext?.close?.(); } catch {}
    }
  }

  async function startCharacterSlot(character, sessionInfo) {
    if (!sessionInfo?.sessionToken) return;
    const slot = slotStates[character];
    const videoEl = videos?.[character];
    const avatarAudioEl = audios?.[character];
    if (!videoEl || !avatarAudioEl) {
      slot.status = 'fallback';
      emitState();
      return;
    }

    videoEl.playsInline = true;
    videoEl.muted = true;
    avatarAudioEl.autoplay = true;
    avatarAudioEl.playsInline = true;
    avatarAudioEl.muted = true;

    const syncAudioPresence = () => {
      if (disposed || !slot.client) return;
      const present = Boolean(avatarAudioEl.srcObject);
      if (present !== slot.hasAudio) {
        slot.hasAudio = present;
        if (present) {
          onTimelineEvent?.('simli_slot_ready', { character, kind: 'audio' });
        }
        emitState();
      }
    };

    const audioEvents = ['loadedmetadata', 'canplay', 'play'];
    for (const evName of audioEvents) {
      avatarAudioEl.addEventListener?.(evName, syncAudioPresence);
    }
    slot.cleanupAudioListeners = () => {
      for (const evName of audioEvents) {
        avatarAudioEl.removeEventListener?.(evName, syncAudioPresence);
      }
    };

    const client = new SimliClient(
      sessionInfo.sessionToken,
      videoEl,
      avatarAudioEl,
      null,
      LogLevel?.WARN ?? 2,
      'livekit'
    );
    slot.client = client;

    let settled = false;
    const markFallback = reason => {
      if (slot.connectTimer !== null) {
        clearTimeout(slot.connectTimer);
        slot.connectTimer = null;
      }
      if (disposed) return;
      if (slot.status !== 'fallback') {
        slot.status = 'fallback';
        onTimelineEvent?.('simli_slot_error', {
          character,
          reason: String(reason || 'unknown'),
        });
      }
      void stopSlotClient(slot);
      emitState();
    };

    client.on('start', () => {
      if (disposed || slot.client !== client) return;
      settled = true;
      if (slot.connectTimer !== null) {
        clearTimeout(slot.connectTimer);
        slot.connectTimer = null;
      }
      slot.joined = true;
      slot.status = 'ready';
      slot.hasAudio = Boolean(avatarAudioEl.srcObject);
      onTimelineEvent?.('simli_slot_ready', { character, kind: 'video' });
      emitState();
    });

    client.on('stop', () => {
      if (disposed || slot.client !== client) return;
      slot.joined = false;
      slot.hasAudio = false;
      if (slot.status !== 'fallback' && slot.status !== 'unavailable') {
        slot.status = 'ended';
      }
      emitState();
    });

    client.on('error', detail => {
      console.warn(`[uc3-simli] client error (${character}):`, detail);
      if (slot.client !== client) return;
      settled = true;
      markFallback(detail || 'simli_error');
    });

    try {
      const startPromise = Promise.resolve(client.start());
      const timeoutPromise = new Promise((_, reject) => {
        slot.connectTimer = setTimeout(() => {
          reject(new Error('Simli connection timed out'));
        }, connectTimeoutMs);
      });
      await Promise.race([startPromise, timeoutPromise]);
      if (disposed) {
        await stopSlotClient(slot);
        return;
      }
      if (slot.connectTimer !== null) {
        clearTimeout(slot.connectTimer);
        slot.connectTimer = null;
      }
      if (!settled && slot.client === client && slot.status === 'connecting') {
        settled = true;
        slot.joined = true;
        slot.status = 'ready';
        slot.hasAudio = Boolean(avatarAudioEl.srcObject);
        onTimelineEvent?.('simli_slot_ready', { character, kind: 'video' });
        emitState();
      }
    } catch (err) {
      console.warn(`[uc3-simli] start failed (${character}):`, err);
      if (!settled && slot.client === client) {
        settled = true;
        markFallback(err?.message || err);
      }
    }
  }

  async function stopCharacterSlot(character) {
    const slot = slotStates[character];
    if (!slot) return;
    await stopSlotClient(slot);
    const videoEl = videos?.[character];
    if (videoEl) {
      videoEl.muted = true;
      videoEl.srcObject = null;
    }
    const avatarAudioEl = audios?.[character];
    if (avatarAudioEl) {
      avatarAudioEl.muted = true;
      avatarAudioEl.srcObject = null;
    }
    if (!disposed && slot.status !== 'unavailable') {
      slot.status = 'ended';
    }
  }

  emitState();
  if (sessions?.liam?.sessionToken) {
    void startCharacterSlot('liam', sessions.liam);
  }
  if (sessions?.sarah?.sessionToken) {
    void startCharacterSlot('sarah', sessions.sarah);
  }

  return {
    startCharacter(character, sessionInfo) {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (!sessionInfo?.sessionToken) {
        slot.status = 'fallback';
        emitState();
        return;
      }
      if (slot.client || slot.status === 'ready' || slot.status === 'connecting') {
        return;
      }
      slot.sessionToken = sessionInfo.sessionToken;
      slot.faceId = sessionInfo.faceId || null;
      slot.status = 'connecting';
      emitState();
      void startCharacterSlot(target, sessionInfo);
    },

    markCharacterFailed(character, reason = 'failed') {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (slot.status === 'ready' || slot.status === 'ended') return;
      slot.status = 'fallback';
      onTimelineEvent?.('simli_slot_error', {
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
      await stopCharacterSlot(target);
      emitState();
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
          console.warn('[uc3-simli] agentSourceNode connect failed:', err);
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
          onTimelineEvent?.('pcm_target_changed', {
            from: prevPcm,
            to: target,
            graceful: true,
            drainMs,
          });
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
        onTimelineEvent?.('pcm_target_changed', {
          from: prevPcm,
          to: target,
          graceful: false,
          drainMs: 0,
        });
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
        const slot = slotStates[character];
        await stopSlotClient(slot);
        const videoEl = videos?.[character];
        if (videoEl) {
          videoEl.muted = true;
          videoEl.srcObject = null;
        }
        const avatarAudioEl = audios?.[character];
        if (avatarAudioEl) {
          avatarAudioEl.muted = true;
          avatarAudioEl.srcObject = null;
        }
      }
    },
  };
}
