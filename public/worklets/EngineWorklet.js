// A single-cylinder, four-stroke kart exhaust. Each firing excites the same
// short pipe impulse in real time, so the notes overlap naturally as revs rise.

export const RPM_IDLE = 1000;
export const RPM_MAX = 6700;
const TAU = 2 * Math.PI;
const smooth = (seconds, sampleRate) => 1 - Math.exp(-1 / (seconds * sampleRate));
const lowPass = (frequency, sampleRate) => 1 - Math.exp(-TAU * frequency / sampleRate);

export class EngineCore {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.phase = 0.99;
    this.rpm = RPM_IDLE;
    this.load = 0;
    this.nitro = 0;
    this.rpmSmooth = smooth(0.032, sampleRate);
    this.loadSmooth = smooth(0.042, sampleRate);
    this.nitroSmooth = smooth(0.065, sampleRate);

    const pulseLength = Math.ceil(0.058 * sampleRate);
    this.thump = new Float32Array(pulseLength);
    this.bark = new Float32Array(pulseLength);
    this.pipe = new Float32Array(2 ** Math.ceil(Math.log2(pulseLength)));
    this.pipeMask = this.pipe.length - 1;
    this.pipeHead = 0;

    for (let index = 0; index < pulseLength; index += 1) {
      const time = index / sampleRate;
      const attack = Math.min(1, time / 0.0019);
      const tail = Math.min(1, (pulseLength - index - 1) / (sampleRate * 0.01));
      const envelope = attack * attack * (3 - 2 * attack) * tail;
      const pressure = Math.sin(TAU * (104 * time + 0.56 * (1 - Math.exp(-140 * time)))) * Math.exp(-time / 0.013);
      const throat = Math.sin(TAU * 248 * time) * Math.exp(-time / 0.0062);
      const edge = Math.sin(TAU * 465 * time) * Math.exp(-time / 0.0038);
      this.thump[index] = (pressure * 0.78 + throat * 0.25) * envelope;
      this.bark[index] = (throat * 0.29 + edge * 0.16) * envelope;
    }

    this.crankOffset = 0;
    this.dcSmooth = lowPass(34, sampleRate);
    this.airFast = 0;
    this.airSlow = 0;
    this.airBand = 0;
    this.airFastSmooth = lowPass(1750, sampleRate);
    this.airSlowSmooth = lowPass(480, sampleRate);
    this.airBandSmooth = lowPass(2350, sampleRate);
    this.noiseSeed = 22222;
  }

  fire() {
    const rpmFraction = (this.rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE);
    const idleFuel = 0.30 - rpmFraction * 0.13;
    const pressure = (idleFuel + this.load * 0.76) * (0.96 + this.random() * 0.08);
    const brightness = this.load * (0.72 + rpmFraction * 0.28);
    const { thump, bark, pipe, pipeMask, pipeHead } = this;
    for (let index = 0; index < thump.length; index += 1) {
      pipe[(pipeHead + index) & pipeMask] += (thump[index] + brightness * bark[index]) * pressure;
    }
  }

  process(output, length, targetRpm, targetLoad, nitroThrust = 0) {
    targetRpm = Math.max(RPM_IDLE, Math.min(RPM_MAX, targetRpm));
    for (let index = 0; index < length; index += 1) {
      this.rpm += (targetRpm - this.rpm) * this.rpmSmooth;
      this.load += (targetLoad - this.load) * this.loadSmooth;
      this.nitro += (nitroThrust - this.nitro) * this.nitroSmooth;
      this.phase += this.rpm / (120 * this.sampleRate);
      if (this.phase >= 1) {
        this.phase -= 1;
        this.fire();
      }

      const pressure = this.pipe[this.pipeHead];
      this.pipe[this.pipeHead] = 0;
      this.pipeHead = (this.pipeHead + 1) & this.pipeMask;
      const crank = Math.sin(TAU * 2 * this.phase);
      const rpmFraction = (this.rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE);
      const motor = pressure + crank * (0.012 + rpmFraction * 0.026);
      this.crankOffset += (motor - this.crankOffset) * this.dcSmooth;

      // Two low-pass states and a second stage shape the boost rush into a
      // soft mid-band airflow. The normal engine signal has no noise layer.
      const white = this.random() * 2 - 1;
      this.airFast += (white - this.airFast) * this.airFastSmooth;
      this.airSlow += (white - this.airSlow) * this.airSlowSmooth;
      this.airBand += (this.airFast - this.airSlow - this.airBand) * this.airBandSmooth;
      const air = this.airBand * this.nitro * (0.49 + crank * 0.035);
      output[index] = 0.86 * Math.tanh((motor - this.crankOffset + air) * 1.18);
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

      this.core.process(first, first.length, parameters.rpm[0], parameters.load[0], parameters.nitro[0]);
      for (let channel = 1; channel < channels.length; channel += 1) channels[channel].set(first);
      return true;
    }
  }

  registerProcessor('engine-sound', EngineSoundProcessor);
}
