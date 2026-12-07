class Uc3PcmProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};
    this.targetSampleRate = Number(opts.targetSampleRate) > 0 ? Number(opts.targetSampleRate) : 24000;
    this.chunkSamples = Number(opts.chunkSamples) > 0 ? Number(opts.chunkSamples) : 1600;
    this.buffer = new Int16Array(this.chunkSamples);
    this.offset = 0;
    this.resamplePos = 0;
    this.prevSample = 0;

    this.port.onmessage = event => {
      if (event.data?.type === 'reset') {
        this.offset = 0;
        this.resamplePos = 0;
        this.prevSample = 0;
      }
    };
  }

  _emitChunk() {
    const out = this.buffer.slice(0, this.chunkSamples);
    let sumSq = 0;
    for (let i = 0; i < out.length; i++) {
      const norm = out[i] / 32768;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / out.length);
    this.port.postMessage({ type: 'chunk', pcm: out.buffer, rms }, [out.buffer]);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const channelCount = input.length;
    const frames = input[0].length;
    let mono;
    if (channelCount === 1) {
      mono = input[0];
    } else {
      mono = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let ch = 0; ch < channelCount; ch++) {
          sum += input[ch][i] || 0;
        }
        mono[i] = sum / channelCount;
      }
    }

    // Read global AudioWorklet sampleRate dynamically (supports 44.1kHz, 48kHz, 96kHz, etc.)
    const inputRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;
    const step = inputRate / this.targetSampleRate;
    let pos = this.resamplePos;

    while (pos < frames) {
      let sample;
      if (pos < 0) {
        const frac = pos + 1;
        sample = this.prevSample + (mono[0] - this.prevSample) * frac;
      } else {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = mono[idx];
        if (idx + 1 >= frames) {
          if (frac > 1e-6) break;
          sample = s0;
        } else {
          sample = s0 + (mono[idx + 1] - s0) * frac;
        }
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer[this.offset++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      if (this.offset >= this.chunkSamples) {
        this._emitChunk();
      }
      pos += step;
    }

    this.resamplePos = pos - frames;
    this.prevSample = mono[frames - 1];
    return true;
  }
}

registerProcessor('uc3-pcm-processor', Uc3PcmProcessor);
