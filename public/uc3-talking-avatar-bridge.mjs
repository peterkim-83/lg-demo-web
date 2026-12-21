import {
  HANDOFF_EARLY_SWITCH_HEADROOM_MS,
  shouldForwardEchoChunk,
} from './uc3-tavus-helpers.mjs';
import {
  TALKING_AVATAR_CHUNK_SAMPLES,
  TALKING_AVATAR_SAMPLE_RATE,
  encodeTalkingAvatarAudioFrame,
} from './uc3-talking-avatar-helpers.mjs';

const DEFAULT_ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];
const MAX_PRE_READY_CHUNKS = 38;
const HANDOFF_TARGET_READY_HOLD_MS = 1800;
const VIDEO_READY_FALLBACK_MS = 350;

export async function createTalkingAvatarBridge({
  audioContext,
  sessions,
  videos,
  sessionAudioElement = null,
  syncMode: initialSyncMode = 'locked',
  connectTimeoutMs = 25000,
  WebSocketImpl = globalThis.WebSocket,
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  onStateChange,
  onTimelineEvent,
  onDisplaySwitched,
}) {
  if (typeof WebSocketImpl !== 'function') {
    throw new Error('WebSocket is unavailable');
  }
  if (typeof RTCPeerConnectionImpl !== 'function') {
    throw new Error('RTCPeerConnection is unavailable');
  }

  await audioContext.audioWorklet.addModule('./uc3-pcm-worklet.js');

  const workletNode = new AudioWorkletNode(audioContext, 'uc3-pcm-processor', {
    processorOptions: {
      targetSampleRate: TALKING_AVATAR_SAMPLE_RATE,
      chunkSamples: TALKING_AVATAR_CHUNK_SAMPLES,
    },
  });
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;
  workletNode.connect(silentGain);
  silentGain.connect(audioContext.destination);

  const silenceTailSamples = Math.round((TALKING_AVATAR_SAMPLE_RATE * 100) / 1000);
  const silenceTailFrame = encodeTalkingAvatarAudioFrame(
    new Int16Array(silenceTailSamples),
    TALKING_AVATAR_SAMPLE_RATE,
    0
  );

  function createEmptySlot(sessionInfo) {
    return {
      status: sessionInfo?.wsUrl ? 'connecting' : 'unavailable',
      ws: null,
      pc: null,
      wsUrl: sessionInfo?.wsUrl || null,
      avatarId: sessionInfo?.avatarId || null,
      sampleRate: Number(sessionInfo?.sampleRate) || TALKING_AVATAR_SAMPLE_RATE,
      ready: false,
      joined: false,
      videoTrack: null,
      audioTrack: null,
      connectTimer: null,
      pendingRequests: new Map(),
      requestSeq: 0,
      negotiating: false,
      preReadyQueue: [],
      pendingUtteranceDone: false,
      readyWaiters: [],
      viewReady: false,
      iceConnected: false,
      videoFrameReady: false,
      requiresTransportReady: false,
      videoReadyFallbackTimer: null,
      cleanupVideoListeners: null,
    };
  }

  function clearSlotVideoListeners(slot) {
    if (!slot) return;
    if (slot.videoReadyFallbackTimer !== null) {
      clearTimeout(slot.videoReadyFallbackTimer);
      slot.videoReadyFallbackTimer = null;
    }
    if (typeof slot.cleanupVideoListeners === 'function') {
      try { slot.cleanupVideoListeners(); } catch {}
      slot.cleanupVideoListeners = null;
    }
  }

  function isSlotMediaPipelineReady(slot) {
    if (!slot || !slot.videoTrack) return false;
    if (!slot.requiresTransportReady) return true;
    return Boolean(slot.audioTrack && slot.viewReady && slot.iceConnected && slot.videoFrameReady);
  }

  function isSlotAudioVideoReady(slot) {
    return Boolean(slot && slot.joined && slot.status === 'ready' && slot.audioTrack);
  }

  function resolveSlotReadyWaiters(slot, result) {
    if (!slot || !Array.isArray(slot.readyWaiters) || slot.readyWaiters.length === 0) return;
    const waiters = slot.readyWaiters.splice(0, slot.readyWaiters.length);
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(result);
    }
  }

  const slotStates = {
    liam: createEmptySlot(sessions?.liam),
    sarah: createEmptySlot(sessions?.sarah),
  };

  let disposed = false;
  let pcmCharacter = 'liam';
  let displayCharacter = 'liam';
  let displaySwitchTimer = null;
  let pendingDisplayTarget = null;
  let displaySwitchDeadlineAt = 0;
  let waitingReadyTarget = null;
  let waitingReadyTimer = null;
  let ultravoxStatus = 'idle';
  let syncMode = initialSyncMode === 'low-latency' ? 'low-latency' : 'locked';
  let audioEl = sessionAudioElement || null;
  let currentSourceNode = null;
  let sentChunkCount = 0;
  let lastAudioRouteKey = null;
  let droppedPcmEpisodeKey = null;

  function syncAudioOutput() {
    const activeSlot = slotStates[displayCharacter];
    const hasAudio = Boolean(activeSlot?.audioTrack);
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
      if (!videoEl) continue;
      videoEl.muted = !(useAvatarAudio && character === displayCharacter);
      if (useAvatarAudio && character === displayCharacter && videoEl.srcObject) {
        videoEl.play?.().catch?.(() => {});
      }
    }
    const route = useAvatarAudio ? 'avatar' : 'ultravox';
    const routeKey = `${route}:${displayCharacter}:${Boolean(audioEl?.muted)}:${syncMode}:${disposed}`;
    if (routeKey !== lastAudioRouteKey) {
      lastAudioRouteKey = routeKey;
      onTimelineEvent?.('audio_route_changed', {
        provider: 'talking-avatar',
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
    const existingStream = videoEl.srcObject;
    if (
      existingStream &&
      typeof existingStream.getTracks === 'function' &&
      typeof existingStream.addTrack === 'function'
    ) {
      const existingTracks = existingStream.getTracks();
      const targetSet = new Set(tracks);
      const isSubset = existingTracks.every(t => targetSet.has(t));
      if (isSubset) {
        const existingSet = new Set(existingTracks);
        for (const t of tracks) {
          if (!existingSet.has(t)) existingStream.addTrack(t);
        }
        videoEl.play?.().catch?.(() => {});
        return;
      }
    }
    videoEl.srcObject = typeof MediaStream === 'function' ? new MediaStream(tracks) : { tracks };
    videoEl.play?.().catch?.(() => {});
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

  function clearWaitingReadyHold() {
    if (waitingReadyTimer !== null) {
      clearTimeout(waitingReadyTimer);
      waitingReadyTimer = null;
    }
    waitingReadyTarget = null;
  }

  function releaseWaitingReadyHoldIfTarget(character) {
    if (waitingReadyTarget !== character) return;
    clearWaitingReadyHold();
    completeDisplaySwitch(character, { allowReadyHold: false, waitedForReady: true });
  }

  function flushPreReadyQueue(character) {
    const slot = slotStates[character];
    if (character !== pcmCharacter || !isSlotAudioVideoReady(slot) || slot.preReadyQueue.length === 0) return;
    const queued = slot.preReadyQueue.splice(0, slot.preReadyQueue.length);
    for (const chunk of queued) {
      sendPcmChunk(chunk);
    }
    onTimelineEvent?.('talking_avatar_preready_flushed', {
      character,
      chunks: queued.length,
    });
    if (slot.pendingUtteranceDone) {
      slot.pendingUtteranceDone = false;
      finishUtterance();
    }
  }

  function completeDisplaySwitch(target, { earlyClamped = false, allowReadyHold = false, waitedForReady = false } = {}) {
    displaySwitchTimer = null;
    pendingDisplayTarget = null;
    displaySwitchDeadlineAt = 0;
    if (disposed || displayCharacter === target) return;
    if (allowReadyHold && syncMode === 'locked') {
      const targetSlot = slotStates[target];
      if (targetSlot && (targetSlot.status === 'connecting' || (targetSlot.status === 'ready' && !targetSlot.audioTrack))) {
        clearWaitingReadyHold();
        waitingReadyTarget = target;
        onTimelineEvent?.('handoff_waiting_target_ready', {
          provider: 'talking-avatar',
          target,
          maxHoldMs: HANDOFF_TARGET_READY_HOLD_MS,
        });
        waitingReadyTimer = setTimeout(() => {
          clearWaitingReadyHold();
          completeDisplaySwitch(target, { earlyClamped, allowReadyHold: false, waitedForReady: true });
        }, HANDOFF_TARGET_READY_HOLD_MS);
        return;
      }
    }
    clearWaitingReadyHold();
    const prevDisplay = displayCharacter;
    displayCharacter = target;
    onTimelineEvent?.('display_switched', {
      from: prevDisplay,
      to: target,
      syncMode,
      earlyClamped,
      waitedForReady,
    });
    emitState();
    onDisplaySwitched?.(prevDisplay, target);
  }

  function scheduleDisplaySwitch(target, delayMs, { earlyClamped = false, allowReadyHold = false } = {}) {
    if (displaySwitchTimer !== null) {
      clearTimeout(displaySwitchTimer);
      displaySwitchTimer = null;
    }
    clearWaitingReadyHold();
    if (delayMs <= 0) {
      completeDisplaySwitch(target, { earlyClamped, allowReadyHold });
      return;
    }
    pendingDisplayTarget = target;
    displaySwitchDeadlineAt = Date.now() + delayMs;
    displaySwitchTimer = setTimeout(() => {
      completeDisplaySwitch(target, { earlyClamped, allowReadyHold });
    }, delayMs);
  }

  function clampPendingDisplaySwitchForFirstChunk() {
    if (displaySwitchTimer === null || !pendingDisplayTarget || pendingDisplayTarget !== pcmCharacter) return;
    const maxRemainingMs = syncMode === 'locked' ? HANDOFF_EARLY_SWITCH_HEADROOM_MS : 0;
    const remainingMs = Math.max(0, displaySwitchDeadlineAt - Date.now());
    if (remainingMs > maxRemainingMs) {
      onTimelineEvent?.('handoff_drain_clamped', {
        provider: 'talking-avatar',
        target: pendingDisplayTarget,
        prevRemainingMs: remainingMs,
        clampedMs: maxRemainingMs,
        syncMode,
      });
      scheduleDisplaySwitch(pendingDisplayTarget, maxRemainingMs, {
        earlyClamped: true,
        allowReadyHold: syncMode === 'locked',
      });
    }
  }

  function sendPcmChunk(int16Array) {
    const slot = slotStates[pcmCharacter];
    if (!slot?.joined || !slot.ws || slot.ws.readyState !== 1) {
      const episodeKey = `${pcmCharacter}:${slot?.status || 'unavailable'}:${Boolean(slot?.joined)}`;
      if (droppedPcmEpisodeKey !== episodeKey) {
        droppedPcmEpisodeKey = episodeKey;
        onTimelineEvent?.('pcm_dropped_slot_not_ready', {
          provider: 'talking-avatar',
          character: pcmCharacter,
          slotStatus: slot?.status || 'unavailable',
          joined: Boolean(slot?.joined),
        });
      }
      return;
    }
    const frame = encodeTalkingAvatarAudioFrame(int16Array, slot.sampleRate, 0);
    if (frame.length === 0) return;
    droppedPcmEpisodeKey = null;
    sentChunkCount += 1;
    if (sentChunkCount === 1) {
      onTimelineEvent?.('talking_avatar_utterance_first_chunk', {
        character: pcmCharacter,
        byteLength: frame.length,
      });
      clampPendingDisplaySwitchForFirstChunk();
    }
    try {
      slot.ws.send(frame);
    } catch (err) {
      console.warn('[uc3-talking-avatar] ws.send audio failed:', err);
    }
  }

  function finishUtterance() {
    const slot = slotStates[pcmCharacter];
    if (sentChunkCount <= 0) {
      if (slot?.preReadyQueue?.length > 0) {
        slot.pendingUtteranceDone = true;
        return;
      }
      sentChunkCount = 0;
      return;
    }
    if (slot?.joined && slot.ws && slot.ws.readyState === 1) {
      try {
        slot.ws.send(silenceTailFrame);
        onTimelineEvent?.('talking_avatar_utterance_done', {
          character: pcmCharacter,
          chunks: sentChunkCount,
        });
      } catch (err) {
        console.warn('[uc3-talking-avatar] ws.send silence tail failed:', err);
      }
    }
    sentChunkCount = 0;
  }

  function interrupt(targetCharacter = pcmCharacter) {
    const slot = slotStates[targetCharacter];
    if (slot) {
      slot.preReadyQueue.length = 0;
      slot.pendingUtteranceDone = false;
    }
    const shouldSend = Boolean(
      slot?.joined &&
      slot.ws &&
      slot.ws.readyState === 1 &&
      (sentChunkCount > 0 || ultravoxStatus === 'speaking')
    );
    if (shouldSend) {
      try {
        slot.ws.send(JSON.stringify({ type: 'clear' }));
        onTimelineEvent?.('talking_avatar_interrupt', {
          character: targetCharacter,
          chunks: sentChunkCount,
        });
      } catch (err) {
        console.warn('[uc3-talking-avatar] clear failed:', err);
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
    const rms = Number(event.data.rms) || 0;
    if (slot && (slot.status === 'connecting' || (slot.status === 'ready' && !slot.audioTrack))) {
      if (!shouldForwardEchoChunk({
        ultravoxStatus,
        rms,
        sentChunkCount: sentChunkCount + slot.preReadyQueue.length,
      })) {
        return;
      }
      if (slot.preReadyQueue.length >= MAX_PRE_READY_CHUNKS) {
        slot.preReadyQueue.shift();
      }
      slot.preReadyQueue.push(new Int16Array(event.data.pcm));
      return;
    }
    if (!slot?.joined || slot.status !== 'ready') return;

    if (!shouldForwardEchoChunk({ ultravoxStatus, rms, sentChunkCount })) return;
    sendPcmChunk(new Int16Array(event.data.pcm));
  };

  function rejectPendingRequests(slot, err) {
    for (const entry of slot.pendingRequests.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    slot.pendingRequests.clear();
  }

  function sendWsRequest(slot, payload) {
    if (!slot.ws || slot.ws.readyState !== 1) {
      return Promise.reject(new Error('Talking Avatar WebSocket is not open'));
    }
    const id = `r${++slot.requestSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        slot.pendingRequests.delete(id);
        reject(new Error(`Talking Avatar request timed out (${payload.type})`));
      }, 15000);
      slot.pendingRequests.set(id, { resolve, reject, timer });
      try {
        slot.ws.send(JSON.stringify({ ...payload, id }));
      } catch (err) {
        clearTimeout(timer);
        slot.pendingRequests.delete(id);
        reject(err);
      }
    });
  }

  async function stopSlotResources(slot, nextStatus = 'ended') {
    if (slot.connectTimer !== null) {
      clearTimeout(slot.connectTimer);
      slot.connectTimer = null;
    }
    rejectPendingRequests(slot, new Error('Session closed'));
    clearSlotVideoListeners(slot);
    slot.ready = false;
    slot.joined = false;
    slot.negotiating = false;
    slot.viewReady = false;
    slot.iceConnected = false;
    slot.videoFrameReady = false;
    slot.requiresTransportReady = false;
    slot.videoTrack = null;
    slot.audioTrack = null;
    slot.preReadyQueue.length = 0;
    slot.pendingUtteranceDone = false;

    const pc = slot.pc;
    slot.pc = null;
    if (pc) {
      try { pc.ontrack = null; } catch {}
      try { pc.onconnectionstatechange = null; } catch {}
      try { pc.oniceconnectionstatechange = null; } catch {}
      try { pc.close(); } catch {}
    }

    const ws = slot.ws;
    slot.ws = null;
    if (ws) {
      try { ws.onopen = null; } catch {}
      try { ws.onmessage = null; } catch {}
      try { ws.onerror = null; } catch {}
      try { ws.onclose = null; } catch {}
      try { ws.close(1000); } catch {}
    }

    if (!disposed && slot.status !== 'unavailable' && nextStatus) {
      slot.status = nextStatus;
    }
    resolveSlotReadyWaiters(slot, { ready: false, status: slot.status || nextStatus || 'ended' });
  }

  function armVideoFrameReadyWatch(character, slot) {
    if (!slot?.requiresTransportReady || slot.videoFrameReady || slot.cleanupVideoListeners) return;
    const videoEl = videos?.[character];
    if (!videoEl || typeof videoEl.addEventListener !== 'function' || Number(videoEl.readyState) >= 2) {
      slot.videoFrameReady = true;
      return;
    }
    const events = ['loadeddata', 'canplay', 'playing'];
    const onReady = () => {
      if (disposed || slot.videoFrameReady) return;
      slot.videoFrameReady = true;
      clearSlotVideoListeners(slot);
      onTimelineEvent?.('talking_avatar_video_frame_ready', {
        character,
        readyState: Number(videoEl.readyState) || 0,
      });
      checkSlotMediaReady(character);
    };
    for (const evt of events) {
      videoEl.addEventListener(evt, onReady, { once: true });
    }
    slot.cleanupVideoListeners = () => {
      for (const evt of events) {
        try { videoEl.removeEventListener?.(evt, onReady); } catch {}
      }
    };
  }

  function armVideoReadyFallbackIfTransportLive(character, slot) {
    if (
      !slot?.requiresTransportReady ||
      slot.videoFrameReady ||
      !slot.viewReady ||
      !slot.iceConnected ||
      !slot.videoTrack ||
      !slot.audioTrack
    ) {
      return;
    }
    const videoEl = videos?.[character];
    if (Number(videoEl?.readyState) >= 2) {
      slot.videoFrameReady = true;
      clearSlotVideoListeners(slot);
      return;
    }
    if (slot.videoReadyFallbackTimer !== null) return;
    slot.videoReadyFallbackTimer = setTimeout(() => {
      slot.videoReadyFallbackTimer = null;
      if (disposed || slot.videoFrameReady) return;
      slot.videoFrameReady = true;
      clearSlotVideoListeners(slot);
      onTimelineEvent?.('talking_avatar_video_frame_ready', {
        character,
        readyState: Number(videos?.[character]?.readyState) || 0,
        fallbackTimer: true,
      });
      checkSlotMediaReady(character);
    }, VIDEO_READY_FALLBACK_MS);
  }

  function checkSlotMediaReady(character) {
    const slot = slotStates[character];
    if (disposed || !slot) return;
    if (slot.requiresTransportReady) {
      armVideoFrameReadyWatch(character, slot);
      armVideoReadyFallbackIfTransportLive(character, slot);
    }
    if (!isSlotMediaPipelineReady(slot)) return;
    const wasReady = slot.status === 'ready' && slot.joined;
    slot.joined = true;
    slot.status = 'ready';
    if (slot.connectTimer !== null) {
      clearTimeout(slot.connectTimer);
      slot.connectTimer = null;
    }
    if (!wasReady && slot.requiresTransportReady) {
      onTimelineEvent?.('talking_avatar_slot_ready', {
        character,
        kind: 'media',
        videoReadyState: Number(videos?.[character]?.readyState) || 0,
      });
    }
    if (isSlotAudioVideoReady(slot)) {
      resolveSlotReadyWaiters(slot, { ready: true, status: slot.status });
      flushPreReadyQueue(character);
      if (waitingReadyTarget === character) {
        releaseWaitingReadyHoldIfTarget(character);
      } else {
        emitState();
      }
    } else {
      emitState();
    }
  }

  async function negotiateWebRtc(character, slot) {
    if (disposed || !slot.ws || slot.ws.readyState !== 1 || slot.negotiating) return;
    slot.negotiating = true;
    const prevPc = slot.pc;
    if (prevPc) {
      slot.pc = null;
      try { prevPc.ontrack = null; } catch {}
      try { prevPc.onconnectionstatechange = null; } catch {}
      try { prevPc.oniceconnectionstatechange = null; } catch {}
      try { prevPc.close(); } catch {}
    }
    clearSlotVideoListeners(slot);
    slot.viewReady = false;
    slot.iceConnected = false;
    slot.videoFrameReady = false;
    slot.videoTrack = null;
    slot.audioTrack = null;
    if (prevPc && videos?.[character]) {
      videos[character].srcObject = null;
    }
    try {
      const pc = new RTCPeerConnectionImpl({ iceServers: DEFAULT_ICE_SERVERS });
      slot.pc = pc;
      slot.requiresTransportReady = typeof pc.addEventListener === 'function';
      pc.ontrack = ev => {
        if (disposed || slot.pc !== pc || !ev?.track) return;
        if (ev.track.kind === 'video') {
          slot.videoTrack = ev.track;
          refreshMediaStream(character);
          if (slot.requiresTransportReady) {
            onTimelineEvent?.('talking_avatar_track_received', { character, kind: 'video' });
            checkSlotMediaReady(character);
          } else {
            slot.joined = true;
            slot.status = 'ready';
            if (slot.connectTimer !== null) {
              clearTimeout(slot.connectTimer);
              slot.connectTimer = null;
            }
            onTimelineEvent?.('talking_avatar_slot_ready', { character, kind: 'video' });
            emitState();
          }
        } else if (ev.track.kind === 'audio') {
          slot.audioTrack = ev.track;
          refreshMediaStream(character);
          if (slot.requiresTransportReady) {
            onTimelineEvent?.('talking_avatar_track_received', { character, kind: 'audio' });
          } else {
            onTimelineEvent?.('talking_avatar_slot_ready', { character, kind: 'audio' });
          }
          checkSlotMediaReady(character);
        }
      };
      const handleTransportState = () => {
        if (disposed || slot.pc !== pc) return;
        if (pc.connectionState === 'failed' && slot.ready && slot.ws?.readyState === 1) {
          void negotiateWebRtc(character, slot);
          return;
        }
        if (
          !slot.iceConnected &&
          (pc.connectionState === 'connected' ||
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed')
        ) {
          slot.iceConnected = true;
          onTimelineEvent?.('talking_avatar_transport_connected', {
            character,
            connectionState: pc.connectionState || null,
            iceConnectionState: pc.iceConnectionState || null,
          });
          checkSlotMediaReady(character);
        }
      };
      pc.onconnectionstatechange = handleTransportState;
      pc.oniceconnectionstatechange = handleTransportState;

      const offer = await sendWsRequest(slot, { type: 'view' });
      if (disposed || slot.pc !== pc) return;
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (disposed || slot.pc !== pc) return;
      await sendWsRequest(slot, {
        type: 'view_answer',
        viewId: offer.viewId,
        sdp: pc.localDescription?.sdp || answer?.sdp,
      });
      if (disposed || slot.pc !== pc) return;
      slot.viewReady = true;
      handleTransportState();
      checkSlotMediaReady(character);
    } catch (err) {
      console.warn(`[uc3-talking-avatar] WebRTC negotiation failed (${character}):`, err);
      if (!disposed && slot.status !== 'ended') {
        onTimelineEvent?.('talking_avatar_slot_error', {
          character,
          reason: String(err?.message || err || 'negotiation_failed'),
        });
        await stopSlotResources(slot, 'fallback');
        refreshMediaStream(character);
        releaseWaitingReadyHoldIfTarget(character);
        emitState();
      }
    } finally {
      slot.negotiating = false;
    }
  }

  function startCharacterSlot(character, sessionInfo) {
    if (!sessionInfo?.wsUrl) return;
    const slot = slotStates[character];
    slot.wsUrl = sessionInfo.wsUrl;
    slot.avatarId = sessionInfo.avatarId || slot.avatarId;
    slot.sampleRate = Number(sessionInfo.sampleRate) || TALKING_AVATAR_SAMPLE_RATE;

    const ws = new WebSocketImpl(sessionInfo.wsUrl);
    ws.binaryType = 'arraybuffer';
    slot.ws = ws;

    slot.connectTimer = setTimeout(() => {
      slot.connectTimer = null;
      if (disposed || slot.ws !== ws || slot.status === 'ready') return;
      onTimelineEvent?.('talking_avatar_slot_error', {
        character,
        reason: 'Talking Avatar connection timed out',
      });
      void stopSlotResources(slot, 'fallback').then(() => {
        refreshMediaStream(character);
        releaseWaitingReadyHoldIfTarget(character);
        emitState();
      });
    }, connectTimeoutMs);

    ws.onmessage = ev => {
      if (disposed || slot.ws !== ws || typeof ev?.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.id && slot.pendingRequests.has(msg.id)) {
        const pending = slot.pendingRequests.get(msg.id);
        slot.pendingRequests.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.type === 'error') {
          pending.reject(new Error(msg.message || 'Talking Avatar request error'));
        } else {
          pending.resolve(msg);
        }
        return;
      }

      if (msg.type === 'ready') {
        slot.ready = true;
        void negotiateWebRtc(character, slot);
      } else if (msg.type === 'republished') {
        if (slot.ready) {
          void negotiateWebRtc(character, slot);
        }
      } else if (msg.type === 'error') {
        console.warn(`[uc3-talking-avatar] server error (${character}):`, msg.message);
        onTimelineEvent?.('talking_avatar_slot_error', {
          character,
          reason: String(msg.message || 'server_error'),
        });
        void stopSlotResources(slot, 'fallback').then(() => {
          refreshMediaStream(character);
          releaseWaitingReadyHoldIfTarget(character);
          emitState();
        });
      }
    };

    ws.onerror = () => {
      if (disposed || slot.ws !== ws) return;
      onTimelineEvent?.('talking_avatar_slot_error', {
        character,
        reason: 'WebSocket error',
      });
      void stopSlotResources(slot, 'fallback').then(() => {
        refreshMediaStream(character);
        releaseWaitingReadyHoldIfTarget(character);
        emitState();
      });
    };

    ws.onclose = () => {
      if (disposed || slot.ws !== ws) return;
      const nextStatus = slot.status === 'ready' ? 'ended' : 'fallback';
      void stopSlotResources(slot, nextStatus).then(() => {
        refreshMediaStream(character);
        releaseWaitingReadyHoldIfTarget(character);
        emitState();
      });
    };
  }

  async function stopCharacterSlot(character) {
    const slot = slotStates[character];
    if (!slot) return;
    await stopSlotResources(slot, 'ended');
    refreshMediaStream(character);
  }

  emitState();
  if (sessions?.liam?.wsUrl) {
    startCharacterSlot('liam', sessions.liam);
  }
  if (sessions?.sarah?.wsUrl) {
    startCharacterSlot('sarah', sessions.sarah);
  }

  return {
    startCharacter(character, sessionInfo) {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (!sessionInfo?.wsUrl) {
        slot.status = 'fallback';
        slot.preReadyQueue.length = 0;
        slot.pendingUtteranceDone = false;
        resolveSlotReadyWaiters(slot, { ready: false, status: 'fallback' });
        releaseWaitingReadyHoldIfTarget(target);
        emitState();
        return;
      }
      if (slot.ws || slot.status === 'ready' || slot.status === 'connecting') {
        return;
      }
      slot.status = 'connecting';
      emitState();
      startCharacterSlot(target, sessionInfo);
    },

    markCharacterFailed(character, reason = 'failed') {
      if (disposed) return;
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (slot.status === 'ready' || slot.status === 'ended') return;
      slot.status = 'fallback';
      slot.preReadyQueue.length = 0;
      slot.pendingUtteranceDone = false;
      resolveSlotReadyWaiters(slot, { ready: false, status: 'fallback' });
      onTimelineEvent?.('talking_avatar_slot_error', {
        character: target,
        reason: String(reason || 'failed'),
      });
      releaseWaitingReadyHoldIfTarget(target);
      emitState();
    },

    async stopCharacter(character) {
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const stoppedId = slotStates[target]?.avatarId || target;
      if (pcmCharacter === target) {
        interrupt(target);
      }
      await stopCharacterSlot(target);
      releaseWaitingReadyHoldIfTarget(target);
      emitState();
      return stoppedId;
    },

    waitForCharacterReady(character, timeoutMs = 11000) {
      const target = character === 'sarah' ? 'sarah' : 'liam';
      const slot = slotStates[target];
      if (disposed || !slot || slot.status === 'fallback' || slot.status === 'unavailable' || slot.status === 'ended') {
        return Promise.resolve({ ready: false, status: slot?.status || 'unavailable' });
      }
      if (isSlotAudioVideoReady(slot)) {
        return Promise.resolve({ ready: true, status: slot.status });
      }
      return new Promise(resolve => {
        const safeTimeoutMs = Math.max(0, Number(timeoutMs) || 0);
        const entry = {
          resolve,
          timer: setTimeout(() => {
            const idx = slot.readyWaiters.indexOf(entry);
            if (idx >= 0) slot.readyWaiters.splice(idx, 1);
            resolve({ ready: false, status: slot.status, timedOut: true });
          }, safeTimeoutMs),
        };
        slot.readyWaiters.push(entry);
      });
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
          console.warn('[uc3-talking-avatar] agentSourceNode connect failed:', err);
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
      clearWaitingReadyHold();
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
          scheduleDisplaySwitch(target, drainMs, { allowReadyHold: true });
          emitState();
          return;
        }
        if (displayCharacter !== target) {
          completeDisplaySwitch(target, { allowReadyHold: true });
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
      clearWaitingReadyHold();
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
        await stopSlotResources(slotStates[character], null);
        const videoEl = videos?.[character];
        if (videoEl) {
          videoEl.muted = true;
          videoEl.srcObject = null;
        }
      }
    },
  };
}
