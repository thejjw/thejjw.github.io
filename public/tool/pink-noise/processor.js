const tau = 2 * Math.PI;

// Wash range, nearby drops per second, brightness and stereo spread.
const weather = {
  drizzle: { low: 0.28, high: 0.56, drops: 7, cutoff: 4900, width: 0.65 },
  steady: { low: 0.65, high: 1, drops: 18, cutoff: 3800, width: 0 },
  showers: { low: 0.38, high: 1.18, drops: 30, cutoff: 3600, width: 0.8 },
  downpour: { low: 1, high: 1.4, drops: 65, cutoff: 2700, width: 0.55 },
};

class Rain {
  constructor(style) {
    this.slow = 1 - Math.exp((-tau * 320) / sampleRate);
    this.high = this.low = this.side = 0;
    this.smooth = 1 / (0.7 * sampleRate);
    // A fixed pool allows overlapping splashes without allocating during playback.
    this.drops = Array.from({ length: 8 }, () => ({ level: 0 }));
    this.setStyle(style);
    this.wash = this.target;
    this.fast = this.cutoff;
    this.width = this.style.width;
    this.rate = this.density;
    this.pan = 0;
  }

  // Keep the filters and active drops ringing when changing style.
  setStyle(style) {
    this.style = weather[style];
    this.swell = Math.random() < 0.5;
    this.forecast();
  }

  // Showers alternate between passing bands of rain and quieter breaks.
  forecast() {
    const style = this.style;
    let strength = Math.random();
    if (style === weather.showers) {
      this.swell = !this.swell;
      strength = strength * 0.35 + (this.swell ? 0.65 : 0);
    }
    this.frames = Math.round(
      (2 + Math.random() * (style === weather.steady ? 4 : 10)) * sampleRate,
    );
    this.target = style.low + (style.high - style.low) * strength;
    this.density = (style.drops * (0.4 + strength)) / sampleRate;
    this.direction = (Math.random() - 0.5) * style.width * 0.5;
    const hz = style.cutoff * (1 + (Math.random() - 0.5) * style.width * 0.65);
    this.cutoff = 1 - Math.exp((-tau * hz) / sampleRate);
  }

  // Small drops are brighter and decay faster than large splashes.
  scatter() {
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i];
      if (drop.level > 0) continue;
      const size = Math.random();
      drop.step = (tau * (500 + (1 - size) * 2400)) / sampleRate;
      drop.phase = 0;
      drop.pan = (Math.random() * 2 - 1) * this.width;
      drop.level = 0.035 + size * size * 0.105;
      drop.decay = Math.exp(-1 / ((0.004 + size * 0.011) * sampleRate));
      break;
    }
  }

  // A shared wash anchors the center; independent filtered noise adds width.
  sample() {
    if (--this.frames <= 0) this.forecast();
    this.wash += (this.target - this.wash) * this.smooth;
    this.fast += (this.cutoff - this.fast) * this.smooth;
    this.width += (this.style.width - this.width) * this.smooth;
    this.rate += (this.density - this.rate) * this.smooth;
    this.pan += (this.direction - this.pan) * this.smooth;
    const white = Math.random() * 2 - 1;
    this.high += this.fast * (white - this.high);
    this.low += this.slow * (white - this.low);
    this.side += this.fast * (Math.random() * 2 - 1 - this.side);
    const center = this.wash * (0.34 * this.high + 0.22 * this.low);
    const spread =
      this.side * this.wash * this.width * 0.19 + center * this.pan;
    this.left = center - spread;
    this.right = center + spread;
    if (Math.random() < this.rate) this.scatter();
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[i];
      if (!drop.level) continue;
      drop.phase += drop.step;
      drop.level *= drop.decay;
      const splash = drop.level * (Math.sin(drop.phase) * 0.55 + white);
      this.left += splash * (1 - drop.pan);
      this.right += splash * (1 + drop.pan);
      if (drop.level < 0.0005) drop.level = 0;
    }
  }
}

// All voicings share the A major pentatonic scale, so long fades can overlap.
const pitches = [
  110, 123.47, 138.59, 164.81, 185, 220, 246.94, 277.18, 329.63, 370,
];
const chords = [
  [0, 3, 5, 7],
  [4, 5, 7, 8],
  [3, 6, 8, 9],
  [1, 4, 6, 8],
  [2, 3, 5, 7],
  [0, 3, 6, 9],
];
const styles = {
  gentle: { chord: 29, note: 10, motion: 0.35, fade: 3.2 },
  flowing: { chord: 15, note: 4, motion: 0.65, fade: 1.8 },
  dreamlike: { chord: 19, note: 3, motion: 1, fade: 2.5 },
};

// Four unequal delay lines scatter reflections between the stereo channels.
class Reflection {
  constructor(seconds) {
    this.buffer = new Float32Array(Math.round(seconds * sampleRate));
    this.index = 0;
    this.value = 0;
    this.damping = 1 - Math.exp((-tau * 2400) / sampleRate);
  }

  // Absorb high frequencies on each trip through the room.
  push(input) {
    this.value += this.damping * (this.buffer[this.index] - this.value);
    this.buffer[this.index++] = input;
    if (this.index === this.buffer.length) this.index = 0;
  }
}

class AmbientPad {
  constructor(mode) {
    this.time = 0;
    this.voices = pitches.map((hz) => ({
      step: (tau * hz) / sampleRate,
      phase: Math.random() * tau,
      level: 0,
      target: 0,
      pan: 0,
      drift: 0,
      color: 0,
      frames: 0,
    }));
    this.room = [0.0371, 0.0437, 0.0593, 0.0719].map(
      (delay) => new Reflection(delay),
    );
    this.chord = -1;
    this.started = false;
    this.notePhase = this.noteLevel = this.noteStep = this.notePan = 0;
    this.attack = this.release = 0;
    this.glide = 1 / (1.5 * sampleRate);
    this.blend = mode === 'still' ? 0 : 1;
    this.setMode(mode);
  }

  // Retain oscillator phases and room tails across live changes.
  setMode(mode) {
    this.still = mode === 'still';
    if (!this.still) {
      this.style = styles[mode];
      this.chordFrames = 0;
      const next = Math.round(
        (2 + Math.random() * this.style.note) * sampleRate,
      );
      if (!this.noteLevel) this.noteFrames = next;
      else if (next < this.noteFrames) {
        // Finish the current note smoothly when switching to a busier mode.
        this.noteFrames = next;
        this.decay = Math.exp((-7 - Math.log(this.release)) / next);
      }
      for (const voice of this.voices) voice.frames = 0;
    }
  }

  // Keep shared notes ringing, fading the other voices at different rates.
  changeChord() {
    const offset =
      1 +
      Math.floor(
        Math.random() * (this.started ? chords.length - 1 : chords.length),
      );
    this.chord = (this.chord + offset) % chords.length;
    const notes = chords[this.chord];
    this.chordFrames = Math.round(
      (this.style.chord + 11 * Math.random()) * sampleRate,
    );
    for (let i = 0; i < this.voices.length; i++) {
      const voice = this.voices[i];
      const rank = notes.indexOf(i);
      voice.target =
        rank < 0 ? 0 : (0.105 + Math.random() * 0.025) / (1 + 0.45 * rank);
      voice.fade =
        1 / (sampleRate * this.style.fade * (0.6 + Math.random() * 0.6));
      if (!this.started) voice.level = voice.target;
    }
    this.started = true;
  }

  // A soft, struck upper note with a slow attack and a longer decay.
  ring() {
    const notes = chords[this.chord];
    const pitch = pitches[notes[Math.floor(Math.random() * notes.length)]];
    const motion = this.style.motion;
    this.noteStep = (tau * pitch * (pitch < 200 ? 4 : 2)) / sampleRate;
    this.notePan = (Math.random() - 0.5) * motion;
    this.noteLevel = (0.022 + motion * 0.035) * (0.7 + Math.random() * 0.3);
    this.attack = this.release = 1;
    this.noteFrames = Math.round(
      this.style.note * (1 + Math.random()) * sampleRate,
    );
    this.decay = Math.exp(-7 / this.noteFrames);
    this.rise = Math.exp(-1 / (sampleRate * (0.22 - 0.15 * motion)));
  }

  // Preserve the original drone in Still mode.
  drone() {
    const t = (tau * this.time++) / sampleRate;
    const low = Math.sin(110 * t) + 0.6 * Math.sin(110.085 * t);
    const fifth = Math.sin(165 * t) * (0.65 + 0.25 * Math.sin(t / 23));
    const upper = Math.sin(247.5 * t) * (0.3 + 0.27 * Math.sin(t / 37));
    const color = Math.sin(275 * t) * (0.22 - 0.2 * Math.sin(t / 31));
    return 0.095 * (low + fifth + upper + color);
  }

  // Render into reusable fields; no per-sample arrays on the audio thread.
  sample() {
    const step = 1 / (2 * sampleRate);
    this.blend = this.still
      ? Math.max(0, this.blend - step)
      : Math.min(1, this.blend + step);
    const dry = this.blend < 1 ? this.drone() * (1 - this.blend) : 0;
    this.left = this.right = dry;
    if (!this.blend) return;

    if (--this.chordFrames <= 0) this.changeChord();
    if (--this.noteFrames <= 0) this.ring();
    let left = 0,
      right = 0;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.target && v.level < 0.000001) continue;
      if (--v.frames <= 0) {
        const motion = this.style.motion;
        v.frames = Math.round((3 + Math.random() * 7) * sampleRate);
        v.nextPan = (Math.random() - 0.5) * motion;
        v.nextDrift = (Math.random() - 0.5) * 0.006 * motion;
        v.nextColor = 0.04 + Math.random() * 0.28 * motion;
      }
      v.level += (v.target - v.level) * v.fade;
      v.pan += (v.nextPan - v.pan) * this.glide;
      v.drift += (v.nextDrift - v.drift) * this.glide;
      v.color += (v.nextColor - v.color) * this.glide;
      v.phase += v.step * (1 + v.drift);
      if (v.phase >= tau) v.phase -= tau;
      const tone =
        v.level * (Math.sin(v.phase) + v.color * Math.sin(2 * v.phase));
      left += tone * (1 - v.pan);
      right += tone * (1 + v.pan);
    }
    if (this.noteLevel) {
      this.notePhase += this.noteStep;
      if (this.notePhase >= tau) this.notePhase -= tau;
      this.attack *= this.rise;
      this.release *= this.decay;
      const bell =
        this.noteLevel *
        (1 - this.attack) *
        Math.max(0, this.release - Math.exp(-7)) *
        (Math.sin(this.notePhase) +
          0.24 * this.release * Math.sin(3 * this.notePhase));
      left += bell * (1 - this.notePan);
      right += bell * (1 + this.notePan);
    }

    // Orthogonal feedback mixing with gain below unity keeps the tail stable.
    const room = this.room;
    const a = room[0].value,
      b = room[1].value,
      c = room[2].value,
      d = room[3].value;
    room[0].push(left + 0.41 * (a + b + c + d));
    room[1].push(right + 0.41 * (a - b + c - d));
    room[2].push(0.41 * (a + b - c - d));
    room[3].push(0.41 * (a - b - c + d));
    this.left += this.blend * (left + 0.12 * (a + c));
    this.right += this.blend * (right + 0.12 * (b + d));
  }
}

// Independent filter state for the center and side signals keeps stereo
// movement from changing the underlying noise color.
class NoiseSource {
  constructor(color) {
    this.color = color;
    this.previous = 0;
    this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0;
  }

  // Brown is a leaky integrator; pink uses Paul Kellet's octave filters.
  // https://www.firstpr.com.au/dsp/pink-noise/
  sample() {
    const white = Math.random() * 2 - 1;
    if (this.color === 'white') return white * 0.2;
    if (this.color === 'brown') {
      this.previous = brownDecay * this.previous + brownDrive * white;
      return this.previous;
    }
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.969 * this.b2 + white * 0.153852;
    this.b3 = 0.8665 * this.b3 + white * 0.3104856;
    this.b4 = 0.55 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.016898;
    const pink =
      this.b0 +
      this.b1 +
      this.b2 +
      this.b3 +
      this.b4 +
      this.b5 +
      this.b6 +
      white * 0.5362;
    this.b6 = white * 0.115926;
    return pink * 0.1;
  }
}

// Leak below 20 Hz to prevent DC drift; normalize across sample rates.
const brownDecay = Math.exp((-tau * 20) / sampleRate);
const brownDrive = 0.3 * Math.sqrt(1 - brownDecay ** 2);
const halfCycle = { 'very-slow': 30, slow: 14, moderate: 7, fast: 3 };
const controlFrames = Math.round(sampleRate / 50);

class Noise {
  constructor(color, settings) {
    this.center = new NoiseSource(color);
    this.side = new NoiseSource(color);
    this.filter =
      1 -
      Math.exp(
        (-tau * { white: 3200, pink: 650, brown: 90 }[color]) / sampleRate,
      );
    this.low = this.pan = this.width = this.tone = 0;
    this.gain = 1;
    this.phase = Math.random();
    this.rising = Math.random() < 0.5;
    this.vary();
    this.configure(settings);
  }

  // Keep the current cycle and ramp from the audible values on live edits.
  configure({ mode = 'pure', depth = 50, speed = 'slow' } = {}) {
    this.mode = mode;
    this.depth = mode === 'pure' ? 0 : depth / 100;
    this.period = halfCycle[speed] * sampleRate;
    this.frames = 0;
    this.active =
      this.depth > 0 ||
      this.gain !== 1 ||
      this.width !== 0 ||
      this.pan !== 0 ||
      this.tone !== 0;
  }

  // Randomize the duration and extent of each rise and fall independently.
  vary() {
    this.duration = 0.65 + Math.random() * 0.7;
    this.extent = 0.65 + Math.random() * 0.35;
    this.balance = Math.random() * 2 - 1;
    this.space = 0.15 + Math.random() * 0.45;
    this.warmth = Math.random() * 2 - 1;
  }

  // Smooth random targets at control rate, then interpolate per sample.
  advance() {
    this.phase += controlFrames / (this.period * this.duration);
    if (this.phase >= 1) {
      this.phase -= 1;
      this.rising = !this.rising;
      this.vary();
    }
    const swell =
      0.5 -
      0.5 * Math.cos(Math.PI * (this.rising ? this.phase : 1 - this.phase));
    const organic = this.mode === 'organic';
    const spatial = this.mode === 'drifting' || organic;
    const motion = spatial ? this.depth : 0;
    const width = this.space * motion;
    const dip =
      this.mode === 'waves'
        ? 0.85 * (1 - swell * swell)
        : this.mode === 'breathing' || organic
          ? 0.42 * (1 - swell)
          : 0;
    const gain =
      (1 - this.depth * dip * this.extent) / Math.sqrt(1 + width * width);
    const glide = this.depth
      ? Math.min(1, (controlFrames * 5) / this.period)
      : 1;
    this.gainStep = ((gain - this.gain) * glide) / controlFrames;
    this.panStep =
      ((this.balance * motion * 0.4 - this.pan) * (spatial ? glide : 1)) /
      controlFrames;
    this.widthStep =
      ((width - this.width) * (spatial ? glide : 1)) / controlFrames;
    this.toneStep =
      (organic
        ? (this.warmth * this.depth * 0.4 - this.tone) * glide
        : -this.tone) / controlFrames;
    this.frames = controlFrames;
  }

  // Pure bypasses modulation, including the second noise generator.
  sample() {
    let center = this.center.sample();
    if (!this.active) {
      this.left = this.right = center;
      return;
    }
    if (!this.frames) this.advance();
    this.gain += this.gainStep;
    this.pan += this.panStep;
    this.width += this.widthStep;
    this.tone += this.toneStep;
    if (this.tone) {
      this.low += (center - this.low) * this.filter;
      center += this.tone * (2 * this.low - center);
    }
    const side = this.width ? this.side.sample() * this.width : 0;
    this.left = this.gain * (center * (1 - this.pan) - side);
    this.right = this.gain * (center * (1 + this.pan) + side);
    if (--this.frames === 0) {
      // Snap ramp endpoints to zero so unused filters can stop completely.
      if (!this.depth || this.mode !== 'organic') this.tone = 0;
      if (!this.depth || (this.mode !== 'organic' && this.mode !== 'drifting'))
        this.pan = this.width = 0;
      if (!this.depth) {
        this.active = false;
        this.gain = 1;
      }
    }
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
  constructor(options) {
    super();
    this.rain = new Rain(options.processorOptions?.rainStyle ?? 'showers');
    this.pad = new AmbientPad(options.processorOptions?.evolution ?? 'gentle');
    this.noise = {};
    for (const color of ['pink', 'white', 'brown']) {
      this.noise[color] = new Noise(
        color,
        options.processorOptions?.noise?.[color],
      );
    }
    this.level = 0;
    this.elapsed = 0;
    this.remaining = Infinity;
    this.playing = false;
    this.port.onmessage = ({ data }) => {
      if (data.color) {
        this.noise[data.color].configure(data.settings);
        return;
      }
      if (data.rainStyle) {
        this.rain.setStyle(data.rainStyle);
        return;
      }
      if (data.evolution) {
        this.pad.setMode(data.evolution);
        return;
      }
      this.playing = data.playing;
      if (this.playing) this.generation = data.generation;
      if (data.immediate) {
        this.level = 0;
        return; // The main thread already completed this interrupted pause.
      }
      if (!this.playing && !this.level) {
        this.port.postMessage({ stopped: true, generation: this.generation });
        return;
      }
      if (data.minutes !== undefined) {
        this.remaining = data.minutes
          ? data.minutes * 60 * sampleRate
          : Infinity;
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

  // Round off only the loudest peaks when multiple layers coincide.
  limit(mix) {
    if (Math.abs(mix) <= 0.8) return mix;
    return Math.sign(mix) * (0.8 + 0.2 * Math.tanh((Math.abs(mix) - 0.8) * 5));
  }

  // Count audio frames rather than wall time so background timer throttling
  // cannot delay the fade or consume listening time while paused.
  process(inputs, outputs, { pink, white, brown, rain, pad }) {
    if (!this.playing && !this.level) return true;
    const samples = outputs[0][0];
    const right = outputs[0][1];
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
      let mix = 0,
        rightMix = 0;
      if (pinkLevel) {
        this.noise.pink.sample();
        mix += this.noise.pink.left * pinkLevel;
        rightMix += this.noise.pink.right * pinkLevel;
      }
      if (whiteLevel) {
        this.noise.white.sample();
        mix += this.noise.white.left * whiteLevel;
        rightMix += this.noise.white.right * whiteLevel;
      }
      if (brownLevel) {
        this.noise.brown.sample();
        mix += this.noise.brown.left * brownLevel;
        rightMix += this.noise.brown.right * brownLevel;
      }
      if (rainLevel) {
        this.rain.sample();
        mix += this.rain.left * rainLevel;
        rightMix += this.rain.right * rainLevel;
      }
      if (padLevel) {
        this.pad.sample();
        mix += this.pad.left * padLevel;
        rightMix += this.pad.right * padLevel;
      }

      // Fade in over one second, fade out over the last ten, or pause in 80 ms.
      if (this.playing) {
        this.remaining--;
        this.level = Math.min(
          1,
          this.level + 1 / sampleRate,
          this.remaining / (10 * sampleRate),
        );
      } else {
        this.level = Math.max(0, this.level - 1 / (0.08 * sampleRate));
      }
      samples[i] = this.limit(mix) * this.level;
      right[i] =
        rightMix === mix ? samples[i] : this.limit(rightMix) * this.level;
      if (!this.level) {
        this.playing = false;
        if (!this.remaining) {
          this.reportTime();
          this.elapsed = 0;
        }
        this.port.postMessage({
          stopped: true,
          finished: !this.remaining,
          generation: this.generation,
        });
        return true;
      }
    }
    // A timer selected mid-session can tick between elapsed-second boundaries.
    if (
      Math.floor(this.elapsed / sampleRate) !== elapsedBefore ||
      Math.ceil(this.remaining / sampleRate) !== remainingBefore
    ) {
      this.reportTime();
    }
    return true;
  }
}

registerProcessor('sound-mixer', SoundMixer);
