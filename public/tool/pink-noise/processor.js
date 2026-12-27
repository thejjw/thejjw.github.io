class PinkNoise extends AudioWorkletProcessor {
  // Keep filter history between render blocks, including across pauses.
  constructor() {
    super();
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
    this.level = 0;
    this.remaining = Infinity;
    this.playing = false;
    this.port.onmessage = ({ data }) => {
      this.playing = data.playing;
      if (!this.playing && !this.level) {
        this.port.postMessage({ stopped: true });
        return;
      }
      if (data.minutes !== undefined) {
        this.remaining = data.minutes ? data.minutes * 60 * sampleRate : Infinity;
      }
    };
  }

  // Count audio frames rather than wall time so background timer throttling
  // cannot delay the fade or consume listening time while paused.
  process(inputs, outputs) {
    if (!this.playing && !this.level) return true;
    const samples = outputs[0][0];
    const before = Math.ceil(this.remaining / sampleRate);
    for (let i = 0; i < samples.length; i++) {
      // Paul Kellet's pink filter: https://www.firstpr.com.au/dsp/pink-noise/
      const white = Math.random() * 2 - 1;
      this.b0 = 0.99886 * this.b0 + white * 0.0555179;
      this.b1 = 0.99332 * this.b1 + white * 0.0750759;
      this.b2 = 0.969 * this.b2 + white * 0.153852;
      this.b3 = 0.8665 * this.b3 + white * 0.3104856;
      this.b4 = 0.55 * this.b4 + white * 0.5329522;
      this.b5 = -0.7616 * this.b5 - white * 0.016898;
      const pink = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362;
      this.b6 = white * 0.115926;

      // Fade in over one second, fade out over the last ten, or pause in 80 ms.
      if (this.playing) {
        this.remaining--;
        this.level = Math.min(1, this.level + 1 / sampleRate, this.remaining / (10 * sampleRate));
      } else {
        this.level = Math.max(0, this.level - 1 / (0.08 * sampleRate));
      }
      samples[i] = pink * 0.1 * this.level;
      if (!this.level) {
        this.playing = false;
        this.port.postMessage({ stopped: true, finished: !this.remaining });
        break;
      }
    }
    const seconds = Math.ceil(this.remaining / sampleRate);
    if (seconds && seconds !== before) this.port.postMessage({ seconds });
    return true;
  }
}

registerProcessor('pink-noise', PinkNoise);
