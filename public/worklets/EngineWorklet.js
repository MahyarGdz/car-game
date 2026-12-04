// Road-car combustion pulses, muffled exhaust and intake for the three karts.
// Phase covers two crank revolutions so different firing orders share the same RPM.

export const RPM_IDLE = 1000;
export const RPM_MAX = 6700;
const TAU = 2 * Math.PI;
const ease = (seconds, sampleRate) => 1 - Math.exp(-1 / (seconds * sampleRate));
const lowPass = (frequency, sampleRate) => 1 - Math.exp(-TAU * frequency / sampleRate);

const KARTS = [
  // Pine: a balanced four-cylinder with an even cadence.
  { firing: [[0, 1], [0.25, 1], [0.5, 1], [0.75, 1]], pipe: 151, throat: 292, decay: 0.0058, reflection: 0.0035, level: 1, intake: 0.85 },
  // Ember: an uneven six-cylinder with a lower, fuller exhaust note.
  { firing: [[0, 1], [0.13, 0.70], [0.33, 0.82], [0.5, 1], [0.63, 0.70], [0.83, 0.82]], pipe: 116, throat: 242, decay: 0.0072, reflection: 0.0043, level: 0.91, intake: 0.73 },
  // Glacier: a quieter three-cylinder with a light, rounded pulse.
  { firing: [[0, 1], [1 / 3, 1], [2 / 3, 1]], pipe: 177, throat: 320, decay: 0.0054, reflection: 0.0030, level: 0.80, intake: 1.10 },
];

function impulse(sampleRate, kart) {
  const length = Math.ceil(0.046 * sampleRate);
  const exhaust = new Float32Array(length);
  const reed = new Float32Array(length);
  const reflection = Math.round(kart.reflection * sampleRate);
  for (let index = 0; index < length; index += 1) {
    const time = index / sampleRate;
    const rise = Math.min(1, time / 0.0025);
    const tail = Math.min(1, (length - index - 1) / (sampleRate * 0.008));
    const envelope = rise * rise * (3 - 2 * rise) * tail;

    // The soft attack and damped pipe limit the sharp edges of each pulse.
    const pressure = (1 - time / 0.0034) * Math.exp(-time / 0.0034);
    const shell = Math.sin(TAU * kart.pipe * time) * Math.exp(-time / kart.decay);
    const throat = Math.sin(TAU * kart.throat * time) * Math.exp(-time / 0.0035);
    const delayed = index >= reflection ? exhaust[index - reflection] : 0;
    exhaust[index] = (pressure * 0.29 + shell * 0.49 + throat * 0.19) * envelope - delayed * 0.15 * tail;
    reed[index] = throat * 0.15 * envelope;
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

    this.voices = KARTS.map((kart) => ({ ...kart, ...impulse(sampleRate, kart), weight: 0 }));
    this.voiceEase = ease(0.08, sampleRate);
    this.started = false;
    this.pipe = new Float32Array(2 ** Math.ceil(Math.log2(this.voices[0].exhaust.length)));
    this.pipeMask = this.pipe.length - 1;
    this.pipeHead = 0;

    this.crankOffset = 0;
    this.dcEase = lowPass(34, sampleRate);
    this.intakeLow = 0;
    this.jetLow = 0;
    this.jetHigh = 0;
    this.jetBand = 0;
    this.intakeEase = lowPass(240, sampleRate);
    this.jetLowEase = lowPass(590, sampleRate);
    this.jetHighEase = lowPass(1550, sampleRate);
    this.jetBandEase = lowPass(1350, sampleRate);
    this.outputLow = 0;
    this.outputSmooth = 0;
    this.quietToneEase = lowPass(540, sampleRate);
    this.loadedToneEase = lowPass(780, sampleRate);
    this.noiseSeed = 22222;
  }

  fire(voice, strength, rpmFraction) {
    const quietFuel = 0.14 - rpmFraction * 0.07;
    const variation = 0.96 + this.random() * 0.08;
    const pressure = (quietFuel + 0.66 * this.load) * variation * voice.weight * voice.level * strength;
    const brightness = this.load * (0.26 + rpmFraction * 0.74);
    const { exhaust, reed } = voice;
    for (let index = 0; index < exhaust.length; index += 1) {
      this.pipe[(this.pipeHead + index) & this.pipeMask] += (exhaust[index] + brightness * reed[index]) * pressure;
    }
  }

  process(output, length, targetRpm, targetLoad, nitroThrust = 0, selected = 0) {
    targetRpm = Math.max(RPM_IDLE, Math.min(RPM_MAX, targetRpm));
    const active = Math.max(0, Math.min(KARTS.length - 1, Math.round(selected)));
    if (!this.started) {
      this.voices[active].weight = 1;
      this.started = true;
    }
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
        for (let firing = 0; firing < voice.firing.length; firing += 1) {
          const [phase, strength] = voice.firing[firing];
          if (phase === 0 ? newCycle : !newCycle && previousPhase < phase && this.phase >= phase) {
            this.fire(voice, strength, rpmFraction);
          }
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
      const intake = (this.jetLow - this.intakeLow) * (0.076 + 0.023 * crank) * this.load * intakeMix;
      const jet = this.jetBand * this.nitro * (0.41 + 0.042 * crank);
      const motor = pressure + crank * (0.004 + this.load * 0.012) + intake;
      this.crankOffset += (motor - this.crankOffset) * this.dcEase;
      const toneEase = this.quietToneEase + (this.loadedToneEase - this.quietToneEase) * this.load;
      const mixed = 0.84 * Math.tanh((motor - this.crankOffset + jet) * 1.23);
      this.outputLow += (mixed - this.outputLow) * toneEase;
      this.outputSmooth += (this.outputLow - this.outputSmooth) * toneEase;
      output[index] = this.outputSmooth;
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
