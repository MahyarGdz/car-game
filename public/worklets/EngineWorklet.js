// Combustion pulses, pipe reflections and intake for three original kart engines.
// Phase covers two crank revolutions so different firing orders share the same RPM.

export const RPM_IDLE = 1000;
export const RPM_MAX = 6700;
const TAU = 2 * Math.PI;
const ease = (seconds, sampleRate) => 1 - Math.exp(-1 / (seconds * sampleRate));
const lowPass = (frequency, sampleRate) => 1 - Math.exp(-TAU * frequency / sampleRate);

const KARTS = [
  // Pine: one pulse every two revolutions, with a round, dry exhaust.
  { secondFire: 0, secondStrength: 0, pipe: 170, throat: 415, edge: 790, decay: 0.009, reflection: 0.0031, level: 1.0, intake: 0.92 },
  // Ember: a twin with unevenly spaced pulses and a deeper pipe.
  { secondFire: 0.375, secondStrength: 0.85, pipe: 133, throat: 308, edge: 660, decay: 0.011, reflection: 0.0040, level: 0.83, intake: 0.72 },
  // Glacier: a light two-stroke with a brighter pulse each revolution.
  { secondFire: 0.5, secondStrength: 1, pipe: 214, throat: 492, edge: 940, decay: 0.006, reflection: 0.0024, level: 0.87, intake: 1.04 },
];

function impulse(sampleRate, kart) {
  const length = Math.ceil(0.046 * sampleRate);
  const exhaust = new Float32Array(length);
  const reed = new Float32Array(length);
  const reflection = Math.round(kart.reflection * sampleRate);
  for (let index = 0; index < length; index += 1) {
    const time = index / sampleRate;
    const rise = Math.min(1, time / 0.0012);
    const tail = Math.min(1, (length - index - 1) / (sampleRate * 0.008));
    const envelope = rise * rise * (3 - 2 * rise) * tail;

    // A broad pressure front excites two pipe resonances and a short return wave.
    const pressure = (1 - 2 * time / 0.0018) * Math.exp(-time / 0.0018);
    const shell = Math.sin(TAU * kart.pipe * time) * Math.exp(-time / kart.decay);
    const throat = Math.sin(TAU * kart.throat * time) * Math.exp(-time / 0.0037);
    const edge = Math.sin(TAU * kart.edge * time) * Math.exp(-time / 0.0023);
    const delayed = index >= reflection ? exhaust[index - reflection] : 0;
    exhaust[index] = (pressure * 0.24 + shell * 0.48 + throat * 0.40) * envelope - delayed * 0.19 * tail;
    reed[index] = (throat * 0.25 + edge * 0.24) * envelope;
  }
  return { exhaust, reed };
}

export class EngineCore {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.phase = 0.995;
    this.rpm = RPM_IDLE;
    this.load = 0;
    this.nitro = 0;
    this.rpmRise = ease(0.041, sampleRate);
    this.rpmFall = ease(0.072, sampleRate);
    this.loadEase = ease(0.042, sampleRate);
    this.nitroEase = ease(0.065, sampleRate);

    this.voices = KARTS.map((kart, id) => ({ ...kart, ...impulse(sampleRate, kart), weight: id === 0 ? 1 : 0 }));
    this.voiceEase = ease(0.065, sampleRate);
    this.pipe = new Float32Array(2 ** Math.ceil(Math.log2(this.voices[0].exhaust.length)));
    this.pipeMask = this.pipe.length - 1;
    this.pipeHead = 0;

    this.crankOffset = 0;
    this.dcEase = lowPass(43, sampleRate);
    this.intakeLow = 0;
    this.jetLow = 0;
    this.jetHigh = 0;
    this.jetBand = 0;
    this.intakeEase = lowPass(370, sampleRate);
    this.jetLowEase = lowPass(960, sampleRate);
    this.jetHighEase = lowPass(2650, sampleRate);
    this.jetBandEase = lowPass(2100, sampleRate);
    this.noiseSeed = 22222;
  }

  fire(voice, strength, rpmFraction) {
    const quietFuel = 0.24 - rpmFraction * 0.10;
    const variation = 0.94 + this.random() * 0.12;
    const pressure = (quietFuel + 0.83 * this.load) * variation * voice.weight * voice.level * strength;
    const brightness = this.load * (0.50 + rpmFraction * 0.50);
    const { exhaust, reed } = voice;
    for (let index = 0; index < exhaust.length; index += 1) {
      this.pipe[(this.pipeHead + index) & this.pipeMask] += (exhaust[index] + brightness * reed[index]) * pressure;
    }
  }

  process(output, length, targetRpm, targetLoad, nitroThrust = 0, selected = 0) {
    targetRpm = Math.max(RPM_IDLE, Math.min(RPM_MAX, targetRpm));
    const active = Math.max(0, Math.min(KARTS.length - 1, Math.round(selected)));
    for (let index = 0; index < length; index += 1) {
      this.rpm += (targetRpm - this.rpm) * (targetRpm >= this.rpm ? this.rpmRise : this.rpmFall);
      this.load += (targetLoad - this.load) * this.loadEase;
      this.nitro += (nitroThrust - this.nitro) * this.nitroEase;
      const rpmFraction = (this.rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE);

      const previousPhase = this.phase;
      this.phase += this.rpm / (120 * this.sampleRate);
      const newCycle = this.phase >= 1;
      if (newCycle) this.phase -= 1;
      let intakeMix = 0;
      for (let id = 0; id < this.voices.length; id += 1) {
        const voice = this.voices[id];
        voice.weight += (Number(id === active) - voice.weight) * this.voiceEase;
        intakeMix += voice.intake * voice.weight;
        if (voice.weight < 0.001) continue;
        if (newCycle) this.fire(voice, 1, rpmFraction);
        if (!newCycle && previousPhase < voice.secondFire && this.phase >= voice.secondFire) {
          this.fire(voice, voice.secondStrength, rpmFraction);
        }
      }

      const pressure = this.pipe[this.pipeHead];
      this.pipe[this.pipeHead] = 0;
      this.pipeHead = (this.pipeHead + 1) & this.pipeMask;

      // The crank and filtered intake give texture between individual explosions.
      const crank = Math.sin(TAU * 2 * this.phase);
      const white = this.random() * 2 - 1;
      this.intakeLow += (white - this.intakeLow) * this.intakeEase;
      this.jetLow += (white - this.jetLow) * this.jetLowEase;
      this.jetHigh += (white - this.jetHigh) * this.jetHighEase;
      this.jetBand += (this.jetHigh - this.jetLow - this.jetBand) * this.jetBandEase;
      const intake = (this.jetLow - this.intakeLow) * (0.093 + 0.046 * crank) * this.load * intakeMix;
      const jet = this.jetBand * this.nitro * (0.51 + 0.065 * crank);
      const motor = pressure + crank * (0.011 + rpmFraction * 0.017) + intake;
      this.crankOffset += (motor - this.crankOffset) * this.dcEase;
      output[index] = 0.86 * Math.tanh((motor - this.crankOffset + jet) * 1.55);
    }
  }

  random() {
    this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) | 0;
    return (this.noiseSeed >>> 9) / 8388608;
  }
}

if (typeof registerProcessor !== 'undefined') {
  class EngineSoundProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [
        { name: 'rpm', defaultValue: RPM_IDLE, minValue: RPM_IDLE, maxValue: RPM_MAX, automationRate: 'k-rate' },
        { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        { name: 'nitro', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        { name: 'kart', defaultValue: 0, minValue: 0, maxValue: KARTS.length - 1, automationRate: 'k-rate' },
      ];
    }

    constructor() {
      super();
      this.core = new EngineCore(sampleRate);
      this.stopped = false;
      this.port.onmessage = ({ data }) => {
        if (data !== 'stop') return;
        this.stopped = true;
        this.port.close();
      };
    }

    process(inputs, outputs, parameters) {
      if (this.stopped) return false;
      const channels = outputs[0];
      const first = channels[0];
      if (!first) return true;

      this.core.process(first, first.length, parameters.rpm[0], parameters.load[0], parameters.nitro[0], parameters.kart[0]);
      for (let channel = 1; channel < channels.length; channel += 1) channels[channel].set(first);
      return true;
    }
  }

  registerProcessor('engine-sound', EngineSoundProcessor);
}
