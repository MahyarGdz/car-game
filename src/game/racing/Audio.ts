import * as THREE from 'three';
import { assetPath } from './assetPath';
import type { KartId } from './KartRoster';
import { RPM_IDLE, RPM_MAX } from './Transmission';

type Sample = { sound: THREE.PositionalAudio; tone: BiquadFilterNode };
type Engine = { sound: THREE.PositionalAudio; node: AudioWorkletNode; gain: GainNode; rpm?: AudioParam; load?: AudioParam; nitro?: AudioParam; kart?: AudioParam };
type Impact = { buffer: AudioBuffer; gain: GainNode; source: AudioBufferSourceNode | null };
const ENGINE_LEVEL = 0.30;
// Indices match the worklet's Pine, Ember and Glacier voices.
const ENGINE_VOICE: Record<KartId, number> = { pine: 0, ember: 1, glacier: 2 };

function createImpact(context: AudioContext, output: AudioNode): Impact {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.18), context.sampleRate);
  const samples = buffer.getChannelData(0);
  let noise = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / context.sampleRate;
    noise = noise * 0.7 + (Math.random() * 2 - 1) * 0.3;
    const phase = 2 * Math.PI * (72 * time + 0.6 * (1 - Math.exp(-56 * time)));
    const thud = Math.sin(phase) * Math.exp(-26 * time);
    const clack = noise * Math.exp(-48 * time);
    const attack = Math.min(1, time * 1200);
    const tail = Math.min(1, (samples.length - 1 - index) / (context.sampleRate * 0.012));
    samples[index] = (thud * 0.62 + clack * 0.38) * attack * tail;
  }
  const gain = context.createGain();
  gain.connect(output);
  return { buffer, gain, source: null };
}

export class GameAudio {
  private listener: THREE.AudioListener | null = null;
  private target: THREE.Object3D | null = null;
  private controller = new AbortController();
  private skid: Sample | null = null;
  private engine: Engine | null = null;
  private impact: Impact | null = null;
  private kart: KartId = 'pine';
  private muted = false;
  private unlocked = false;
  private paused = false;
  private disposed = false;

  init(camera: THREE.Camera, target: THREE.Object3D): void {
    this.listener = new THREE.AudioListener(); camera.add(this.listener); this.target = target;
    this.listener.gain.gain.value = this.muted ? 0 : 1;
    const context = this.listener.context;
    const unlock = () => { if (this.unlocked) return; this.unlocked = true; void context.resume(); this.startSkid(); };
    window.addEventListener('keydown', unlock, { signal: this.controller.signal }); window.addEventListener('pointerdown', unlock, { signal: this.controller.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) void context.suspend(); else if (this.unlocked) void context.resume(); }, { signal: this.controller.signal });
    this.skid = this.sample(assetPath('/audio/skid.ogg'));
    this.makeEngine().catch(() => undefined);
  }

  private sample(url: string): Sample {
    if (!this.listener || !this.target) throw new Error('Audio must be initialized first');
    const tone = this.listener.context.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2500;
    const sound = new THREE.PositionalAudio(this.listener); sound.setRefDistance(8); sound.setFilter(tone); this.target.add(sound);
    new THREE.AudioLoader().load(url, (buffer) => {
      if (this.disposed) return;
      sound.setBuffer(buffer); sound.setLoop(true); sound.setVolume(0);
      if (this.unlocked) this.startSkid();
    });
    return { sound, tone };
  }

  private async makeEngine(): Promise<void> {
    if (!this.listener || !this.target) return;
    const context = this.listener.context;
    await context.audioWorklet.addModule(assetPath('/worklets/EngineWorklet.js'));
    if (this.disposed || !this.listener || !this.target) return;
    const node = new AudioWorkletNode(context, 'engine-sound', {
      numberOfInputs: 0,
      outputChannelCount: [1],
      parameterData: { kart: ENGINE_VOICE[this.kart] },
    });
    const gain = context.createGain(); gain.gain.value = 0; node.connect(gain);
    const sound = new THREE.PositionalAudio(this.listener);
    sound.position.set(0, 0.22, -0.5);
    sound.setRefDistance(11);
    sound.setNodeSource(gain);
    this.target.add(sound);
    this.engine = { sound, node, gain, rpm: node.parameters.get('rpm'), load: node.parameters.get('load'), nitro: node.parameters.get('nitro'), kart: node.parameters.get('kart') };
    if (!this.paused) gain.gain.setTargetAtTime(ENGINE_LEVEL, context.currentTime, 0.065);
  }

  private startSkid(): void { if (this.skid?.sound.buffer && !this.skid.sound.isPlaying) this.skid.sound.play(); }

  setKart(kart: KartId): void {
    this.kart = kart;
    if (this.listener) this.engine?.kart?.setValueAtTime(ENGINE_VOICE[kart], this.listener.context.currentTime);
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (!this.listener) return;

    const { state, currentTime } = this.listener.context;
    const volume = this.listener.gain.gain;
    const currentVolume = volume.value;
    const targetVolume = muted ? 0 : 1;
    volume.cancelScheduledValues(currentTime);
    if (!this.unlocked || state !== 'running') {
      volume.setValueAtTime(targetVolume, currentTime);
      return;
    }
    volume.setValueAtTime(currentVolume, currentTime);
    volume.linearRampToValueAtTime(targetVolume, currentTime + 0.018);
  }

  update(_delta: number, engineRpm: number, engineLoad: number, drift: number, nitroThrust = 0): void {
    if (!this.listener || this.paused) return;
    const now = this.listener.context.currentTime;
    const rpm = THREE.MathUtils.clamp(engineRpm, RPM_IDLE, RPM_MAX);
    this.engine?.rpm?.setTargetAtTime(rpm, now, 0.022);
    this.engine?.load?.setTargetAtTime(THREE.MathUtils.clamp(engineLoad, 0, 1), now, 0.022);
    this.engine?.nitro?.setTargetAtTime(THREE.MathUtils.clamp(nitroThrust, 0, 1), now, 0.02);
    if (this.skid) { this.skid.sound.gain.gain.setTargetAtTime(drift > 0.5 ? Math.min(0.14, drift * 0.08) : 0, now, 0.05); this.skid.tone.frequency.setTargetAtTime(1800 + Math.min(1800, drift * 900), now, 0.1); }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.listener) return;
    const now = this.listener.context.currentTime;
    this.engine?.gain.gain.setTargetAtTime(paused ? 0 : ENGINE_LEVEL, now, 0.045);
    if (paused) {
      this.skid?.sound.gain.gain.setTargetAtTime(0, now, 0.035);
      this.engine?.rpm?.setTargetAtTime(RPM_IDLE, now, 0.045);
      this.engine?.load?.setTargetAtTime(0, now, 0.035);
      this.engine?.nitro?.setTargetAtTime(0, now, 0.035);
    }
  }

  /** Plays a brief player collision sound, scaled by a 0–1 contact strength. */
  playImpact(strength: number): void {
    if (!this.listener || !this.unlocked || this.muted || this.disposed || strength <= 0) return;
    const context = this.listener.context;
    if (context.state !== 'running') return;
    const impact = this.impact ??= createImpact(context, this.listener.getInput());
    if (impact.source) return;

    const intensity = Math.min(strength, 1);
    const source = context.createBufferSource();
    source.buffer = impact.buffer;
    source.playbackRate.value = 1.18 - intensity * 0.33;
    impact.gain.gain.value = 0.13 + intensity * 0.33;
    source.connect(impact.gain);
    source.onended = () => {
      source.disconnect();
      impact.source = null;
    };
    impact.source = source;
    source.start();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.abort();
    if (this.skid) {
      const { sound } = this.skid;
      if (sound.isPlaying) sound.stop();
      sound.disconnect();
      sound.gain.disconnect();
      sound.removeFromParent();
    }
    if (this.engine) {
      this.engine.node.port.postMessage('stop');
      this.engine.node.disconnect();
      this.engine.sound.disconnect();
      this.engine.sound.gain.disconnect();
      this.engine.sound.removeFromParent();
    }
    if (this.impact) {
      const { source, gain } = this.impact;
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      gain.disconnect();
    }
    // Three.js shares its context across listeners, including subsequent game mounts.
    this.listener?.gain.disconnect();
    this.listener?.removeFromParent();
  }
}
