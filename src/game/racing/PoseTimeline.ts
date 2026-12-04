import type { KartPose } from '../multiplayer/protocol';

// Playback lags slightly behind arrivals so normal jitter is interpolated, not chased.
const BUFFER_MS = 120;
const MAX_EXTRAPOLATION_MS = 150;
const OFFSET_WINDOW_MS = 3_000;
const MAX_SAMPLES = 64;
const MAX_SPEED = 100; // m/s; includes the 300 km/h Speedway kart.
const MAX_YAW_RATE = 6; // rad/s
const RESTART_GAP_MS = 1_000;

const angleDelta = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Buffered sender-clock snapshots mapped to the receiver's monotonic clock. */
export class PoseTimeline {
  private samples: KartPose[] = [];
  private playback = -Infinity;
  private buffer = BUFFER_MS;
  private previousFrame: number | null = null;
  private offsets: { at: number; value: number }[] = [];
  private offset = 0;
  private epoch = 0;
  private lastReceipt: number | null = null;

  get revision(): number { return this.epoch; }
  get lastReceivedAt(): number | null { return this.lastReceipt; }

  push(pose: KartPose, receivedAt: number): boolean {
    if (!Number.isFinite(receivedAt) || !Number.isFinite(pose.sampleTime)) return false;
    const last = this.samples.at(-1);
    if (last && (pose.sampleTime <= last.sampleTime || (this.lastReceipt !== null && receivedAt < this.lastReceipt))) return false;
    if (last) {
      const dt = (pose.sampleTime - last.sampleTime) / 1000;
      const distance = Math.hypot(pose.x - last.x, pose.y - last.y, pose.z - last.z);
      // A respawn or long silence starts a fresh timeline instead of drawing a path across the map.
      if (dt * 1000 > RESTART_GAP_MS || distance > Math.max(8, dt * 115 + 4)) {
        this.samples = [];
        this.offsets = [];
        this.playback = -Infinity;
        this.previousFrame = null;
        this.epoch += 1;
      }
    }
    this.lastReceipt = receivedAt;
    this.offsets.push({ at: receivedAt, value: receivedAt - pose.sampleTime });
    this.offsets = this.offsets.filter((entry) => receivedAt - entry.at <= OFFSET_WINDOW_MS).slice(-MAX_SAMPLES);
    this.offset = Math.min(...this.offsets.map((entry) => entry.value));
    this.samples.push(pose);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    return true;
  }

  sample(now: number, distanceToPlayer = Infinity): KartPose | null {
    if (!this.samples.length || !Number.isFinite(now)) return null;
    // Nearby rivals need to appear close to their current position for bumper contact.
    // Slew the playback delay as distance changes so crossing that range cannot snap a kart.
    const proximity = clamp((distanceToPlayer - 12) / 30, 0, 1);
    const targetBuffer = 32 + (BUFFER_MS - 32) * proximity;
    const adjustment = this.previousFrame === null ? BUFFER_MS : clamp(now - this.previousFrame, 0, 100) * 0.25;
    this.buffer += clamp(targetBuffer - this.buffer, -adjustment, adjustment);
    this.previousFrame = now;
    this.playback = Math.max(this.playback, now - this.offset - this.buffer);
    const t = this.playback;
    while (this.samples.length > 2 && this.samples[1].sampleTime <= t) this.samples.shift();
    const first = this.samples[0];
    if (t <= first.sampleTime || this.samples.length === 1) return { ...first };
    for (let i = 1; i < this.samples.length; i++) {
      const next = this.samples[i];
      if (t <= next.sampleTime) {
        const previous = this.samples[i - 1];
        const f = clamp((t - previous.sampleTime) / (next.sampleTime - previous.sampleTime), 0, 1);
        return {
          sampleTime: t,
          x: previous.x + (next.x - previous.x) * f,
          y: previous.y + (next.y - previous.y) * f,
          z: previous.z + (next.z - previous.z) * f,
          yaw: previous.yaw + angleDelta(previous.yaw, next.yaw) * f,
          steer: previous.steer + (next.steer - previous.steer) * f,
        };
      }
    }
    const last = this.samples.at(-1)!;
    const previous = this.samples.at(-2)!;
    const dt = (last.sampleTime - previous.sampleTime) / 1000;
    const ahead = clamp((t - last.sampleTime) / 1000, 0, MAX_EXTRAPOLATION_MS / 1000);
    const vx = (last.x - previous.x) / dt, vy = (last.y - previous.y) / dt, vz = (last.z - previous.z) / dt;
    const scale = Math.min(1, MAX_SPEED / (Math.hypot(vx, vy, vz) || 1));
    return { ...last, sampleTime: t, x: last.x + vx * scale * ahead, y: last.y + vy * scale * ahead,
      z: last.z + vz * scale * ahead, yaw: last.yaw + clamp(angleDelta(previous.yaw, last.yaw) / dt, -MAX_YAW_RATE, MAX_YAW_RATE) * ahead };
  }
}
