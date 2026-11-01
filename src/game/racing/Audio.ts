import * as THREE from 'three';
import { assetPath } from './assetPath';
import { RPM_IDLE, RPM_MAX } from './Transmission';

type Sample = { sound: THREE.PositionalAudio; tone: BiquadFilterNode };

export class GameAudio {
  private listener: THREE.AudioListener | null = null;
  private target: THREE.Object3D | null = null;
  private controller = new AbortController();
  private skid: Sample | null = null;
  private engineGain: GainNode | null = null;
  private rpm: AudioParam | null = null;
  private load: AudioParam | null = null;
  private impact: THREE.PositionalAudio[] = [];
  private unlocked = false;
  private disposed = false;

  init(camera: THREE.Camera, target: THREE.Object3D): void {
    this.listener = new THREE.AudioListener(); camera.add(this.listener); this.target = target;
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
    const node = new AudioWorkletNode(context, 'engine-sound', { numberOfInputs: 0, outputChannelCount: [1] });
    this.engineGain = context.createGain(); this.engineGain.gain.value = 0; node.connect(this.engineGain);
    const sound = new THREE.PositionalAudio(this.listener); sound.setRefDistance(11); sound.setNodeSource(this.engineGain); this.target.add(sound);
    this.rpm = node.parameters.get('rpm') ?? null; this.load = node.parameters.get('load') ?? null;
  }

  private startSkid(): void { if (this.skid?.sound.buffer && !this.skid.sound.isPlaying) this.skid.sound.play(); }

  update(_delta: number, engineRpm: number, engineLoad: number, drift: number): void {
    if (!this.listener) return;
    const now = this.listener.context.currentTime;
    const rpm = THREE.MathUtils.clamp(engineRpm, RPM_IDLE, RPM_MAX);
    const magnitude = (rpm - RPM_IDLE) / (RPM_MAX - RPM_IDLE);
    if (this.rpm) this.rpm.setTargetAtTime(rpm, now, 0.025);
    if (this.load) this.load.setTargetAtTime(THREE.MathUtils.clamp(engineLoad, 0, 1), now, 0.025);
    if (this.engineGain) this.engineGain.gain.setTargetAtTime(0.05 + magnitude * 0.2, now, 0.08);
    if (this.skid) { this.skid.sound.gain.gain.setTargetAtTime(drift > 0.5 ? Math.min(0.14, drift * 0.08) : 0, now, 0.05); this.skid.tone.frequency.setTargetAtTime(1800 + Math.min(1800, drift * 900), now, 0.1); }
  }

  playImpact(velocity: number): void {
    if (!this.listener || !this.target || !this.unlocked || velocity < 0.5) return;
    const sound = new THREE.PositionalAudio(this.listener); sound.setRefDistance(7); this.target.add(sound);
    const context = this.listener.context; const oscillator = context.createOscillator(); const gain = context.createGain(); oscillator.type = 'triangle'; oscillator.frequency.setValueAtTime(160 + Math.min(480, velocity * 80), context.currentTime); gain.gain.setValueAtTime(Math.min(0.18, velocity * 0.03), context.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.12); oscillator.connect(gain); sound.setNodeSource(gain); oscillator.start(); oscillator.stop(context.currentTime + 0.13); this.impact.push(sound);
  }

  dispose(): void {
    this.disposed = true;
    this.controller.abort();
    if (this.skid?.sound.isPlaying) this.skid.sound.stop();
    this.skid?.sound.disconnect();
    this.impact.forEach((sound) => { if (sound.isPlaying) sound.stop(); sound.disconnect(); });
    void this.listener?.context.close();
  }
}
