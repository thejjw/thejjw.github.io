const tau = 2 * Math.PI;

class Rain {
  // Two low-pass filters isolate the soft, broadband wash of distant rain.
  constructor() {
    this.fast = 1 - Math.exp(-tau * 3800 / sampleRate);
    this.slow = 1 - Math.exp(-tau * 320 / sampleRate);
    this.high = this.low = 0;
    this.wash = 0.8;
    this.frames = 0;
    this.decay = Math.exp(-1 / (0.009 * sampleRate));
    this.drop = this.phase = this.pitch = 0;
  }

  // Scatter short splashes with a different resonance for each nearby drop.
  sample() {
    // Let the background shower rise and fall over irregular intervals.
    if (!this.frames) {
      this.frames = Math.round((1.5 + Math.random() * 4) * sampleRate);
      this.step = (0.65 + Math.random() * 0.35 - this.wash) / this.frames;
    }
    this.frames--;
    this.wash += this.step;
    const white = Math.random() * 2 - 1;
    this.high += this.fast * (white - this.high);
    this.low += this.slow * (white - this.low);
    if (this.drop < 0.003 && Math.random() < 48 / sampleRate) {
      this.pitch = tau * (550 + Math.random() * 1900) / sampleRate;
      this.phase = 0;
      this.drop = 0.045 + Math.random() ** 2 * 0.14;
    }
    this.phase += this.pitch;
    this.drop *= this.decay;
    const splash = this.drop * (Math.sin(this.phase) * 0.55 + white);
    return this.wash * (0.34 * this.high + 0.22 * this.low) + splash;
  }
}

class AmbientPad {
  // An open fifth and soft upper voices swell independently, without a beat.
  constructor() {
    this.time = 0;
  }

  // Slight detuning in the low pair keeps the sustained chord moving.
  sample() {
    const t = tau * this.time++ / sampleRate;
    const low = Math.sin(110 * t) + 0.6 * Math.sin(110.085 * t);
    const fifth = Math.sin(165 * t) * (0.65 + 0.25 * Math.sin(t / 23));
    const upper = Math.sin(247.5 * t) * (0.3 + 0.27 * Math.sin(t / 37));
    const color = Math.sin(275 * t) * (0.22 - 0.2 * Math.sin(t / 31));
    return 0.095 * (low + fifth + upper + color);
  }
}

class SoundMixer extends AudioWorkletProcessor {
  // Expose independent levels for sample-accurate gain changes.
  static get parameterDescriptors() {
    return [
      { name: 'pink', defaultValue: 1, minValue: 0, maxValue: 1 },
      { name: 'white', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'brown', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'rain', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'pad', defaultValue: 0, minValue: 0, maxValue: 1 },
    ];
  }

  // Keep generator state between render blocks, including across pauses.
  constructor() {
    super();
    this.rain = new Rain();
    this.pad = new AmbientPad();
    // Leak below 20 Hz to prevent DC drift. Normalize the brown noise's
    // steady-state power across sample rates.
    this.brown = 0;
    this.decay = Math.exp(-tau * 20 / sampleRate);
    this.drive = 0.3 * Math.sqrt(1 - this.decay ** 2);
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
    this.level = 0;
    this.elapsed = 0;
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
        this.reportTime();
      }
    };
  }

  // Publish whole seconds only, keeping the fractional frames across pauses.
  reportTime() {
    this.port.postMessage({
      elapsed: Math.floor(this.elapsed / sampleRate),
      remaining: Math.ceil(this.remaining / sampleRate),
    });
  }

  // Paul Kellet's pink filter: https://www.firstpr.com.au/dsp/pink-noise/
  pinkSample() {
    const white = Math.random() * 2 - 1;
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.969 * this.b2 + white * 0.153852;
    this.b3 = 0.8665 * this.b3 + white * 0.3104856;
    this.b4 = 0.55 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.016898;
    const pink = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362;
    this.b6 = white * 0.115926;
    return pink * 0.1;
  }

  // Count audio frames rather than wall time so background timer throttling
  // cannot delay the fade or consume listening time while paused.
  process(inputs, outputs, { pink, white, brown, rain, pad }) {
    if (!this.playing && !this.level) return true;
    const samples = outputs[0][0];
    const elapsedBefore = Math.floor(this.elapsed / sampleRate);
    const remainingBefore = Math.ceil(this.remaining / sampleRate);
    if (this.playing) this.elapsed += Math.min(samples.length, this.remaining);
    for (let i = 0; i < samples.length; i++) {
      // Constant AudioParams supply just one value for the entire block.
      const pinkLevel = pink[i] ?? pink[0];
      const whiteLevel = white[i] ?? white[0];
      const brownLevel = brown[i] ?? brown[0];
      const rainLevel = rain[i] ?? rain[0];
      const padLevel = pad[i] ?? pad[0];
      let mix = 0;
      if (pinkLevel) mix += this.pinkSample() * pinkLevel;
      if (whiteLevel) mix += (Math.random() * 2 - 1) * 0.2 * whiteLevel;
      if (brownLevel) {
        this.brown = this.decay * this.brown + this.drive * (Math.random() * 2 - 1);
        mix += this.brown * brownLevel;
      }
      if (rainLevel) mix += this.rain.sample() * rainLevel;
      if (padLevel) mix += this.pad.sample() * padLevel;

      // Fade in over one second, fade out over the last ten, or pause in 80 ms.
      if (this.playing) {
        this.remaining--;
        this.level = Math.min(1, this.level + 1 / sampleRate, this.remaining / (10 * sampleRate));
      } else {
        this.level = Math.max(0, this.level - 1 / (0.08 * sampleRate));
      }
      // Round off only the loudest peaks when multiple layers coincide.
      if (Math.abs(mix) > 0.8) {
        mix = Math.sign(mix) * (0.8 + 0.2 * Math.tanh((Math.abs(mix) - 0.8) * 5));
      }
      samples[i] = mix * this.level;
      if (!this.level) {
        this.playing = false;
        if (!this.remaining) {
          this.reportTime();
          this.elapsed = 0;
        }
        this.port.postMessage({ stopped: true, finished: !this.remaining });
        return true;
      }
    }
    // A timer selected mid-session can tick between elapsed-second boundaries.
    if (Math.floor(this.elapsed / sampleRate) !== elapsedBefore ||
        Math.ceil(this.remaining / sampleRate) !== remainingBefore) {
      this.reportTime();
    }
    return true;
  }
}

registerProcessor('sound-mixer', SoundMixer);
