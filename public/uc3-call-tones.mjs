export function createCallToneController(audioContext) {
  let disposed = false;
  let ringbackActive = false;
  let chimePlayed = false;
  let cycleTimer = null;
  let stopTimer = null;
  let activeNodes = null;

  function clearTimers() {
    if (cycleTimer !== null) {
      clearTimeout(cycleTimer);
      cycleTimer = null;
    }
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
  }

  function releaseActiveNodes(fadeSeconds = 0.035) {
    if (!activeNodes || !audioContext) return;
    const { oscA, oscB, gain } = activeNodes;
    activeNodes = null;
    try {
      const now = audioContext.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value || 0, now);
      gain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
      oscA.stop(now + fadeSeconds + 0.01);
      oscB.stop(now + fadeSeconds + 0.01);
    } catch {
      try { oscA.stop(); } catch {}
      try { oscB.stop(); } catch {}
    }
  }

  function scheduleCycle() {
    if (disposed || !ringbackActive || !audioContext) return;
    releaseActiveNodes(0.01);

    try {
      const now = audioContext.currentTime;
      const gain = audioContext.createGain();
      gain.gain.setValueAtTime(0, now);
      // Australian ringback cadence: 400ms ON, 200ms OFF, 400ms ON, 2000ms OFF
      gain.gain.linearRampToValueAtTime(0.032, now + 0.03);
      gain.gain.setValueAtTime(0.032, now + 0.37);
      gain.gain.linearRampToValueAtTime(0, now + 0.40);
      gain.gain.setValueAtTime(0, now + 0.60);
      gain.gain.linearRampToValueAtTime(0.032, now + 0.63);
      gain.gain.setValueAtTime(0.032, now + 0.97);
      gain.gain.linearRampToValueAtTime(0, now + 1.00);
      gain.connect(audioContext.destination);

      const oscA = audioContext.createOscillator();
      oscA.type = 'sine';
      oscA.frequency.setValueAtTime(400, now);
      oscA.connect(gain);

      const oscB = audioContext.createOscillator();
      oscB.type = 'sine';
      oscB.frequency.setValueAtTime(425, now);
      oscB.connect(gain);

      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + 1.02);
      oscB.stop(now + 1.02);
      activeNodes = { oscA, oscB, gain };

      stopTimer = setTimeout(() => {
        if (activeNodes?.oscA === oscA) activeNodes = null;
      }, 1050);

      cycleTimer = setTimeout(() => {
        scheduleCycle();
      }, 3000);
    } catch {
      ringbackActive = false;
      clearTimers();
    }
  }

  return {
    get isRingbackActive() { return ringbackActive; },
    get hasPlayedChime() { return chimePlayed; },

    startRingback() {
      if (disposed || ringbackActive || !audioContext) return false;
      ringbackActive = true;
      scheduleCycle();
      return true;
    },

    stopRingback() {
      if (!ringbackActive && !activeNodes) return false;
      ringbackActive = false;
      clearTimers();
      releaseActiveNodes(0.035);
      return true;
    },

    playConnectedChime() {
      if (disposed || chimePlayed || !audioContext) return false;
      chimePlayed = true;
      try {
        const now = audioContext.currentTime;
        const notes = [523.25, 659.25];
        notes.forEach((freq, idx) => {
          const t0 = now + idx * 0.11;
          const gain = audioContext.createGain();
          gain.gain.setValueAtTime(0, t0);
          gain.gain.linearRampToValueAtTime(0.038, t0 + 0.015);
          gain.gain.setValueAtTime(0.038, t0 + 0.08);
          gain.gain.linearRampToValueAtTime(0, t0 + 0.11);
          gain.connect(audioContext.destination);

          const osc = audioContext.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t0);
          osc.connect(gain);
          osc.start(t0);
          osc.stop(t0 + 0.12);
        });
        return true;
      } catch {
        return false;
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      ringbackActive = false;
      clearTimers();
      releaseActiveNodes(0.02);
    },
  };
}
