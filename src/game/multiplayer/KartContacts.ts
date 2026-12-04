import { PLAYER_SLOTS, type KartPose, type PlayerSlot } from './protocol.ts';

/** Velocity deltas are m/s, yaw impulse is rad/s and separation is metres. */
export type KartContactEffect = { deltaVx: number; deltaVz: number; yawImpulse: number; separationX: number; separationZ: number };
export type KartContact = { a: KartContactEffect & { slot: PlayerSlot }; b: KartContactEffect & { slot: PlayerSlot }; impactSpeed: number };

type Vec = { x: number; z: number };
type Sample = { pose: KartPose; receivedAt: number };
type Track = { samples: Sample[]; offsets: { at: number; value: number }[]; offset: number };
type Motion = { start: number; end: number; from: KartPose; to: KartPose; velocity: Vec; receivedAt: number; timingJitter: number };
type Pair = { active: boolean; processedThrough: number };

// A slightly conservative chassis footprint avoids treating protruding tires as solid bumpers.
const HALF_WIDTH = 0.62, HALF_LENGTH = 0.85, VERTICAL_EXTENT = 0.8;
const MAX_SAMPLE_GAP_MS = 250, MAX_OTHER_AGE_MS = 250, OFFSET_WINDOW_MS = 3_000, MAX_SAMPLES = 16;
const MAX_SPEED = 115, REARM_GAP = 0.25, CONTACT_MARGIN = 0.025;
const BUMPER_IMPULSE_LIMIT = 18, SIDE_IMPULSE_LIMIT = 4, HEAD_ON_IMPULSE_LIMIT = 115, YAW_LIMIT = 0.5, SEPARATION_LIMIT = 0.12;
const RESTITUTION = 0, FRICTION = 0.08, INV_INERTIA = 1.7;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const dot = (a: Vec, b: Vec) => a.x * b.x + a.z * b.z;
const yawCross = (r: Vec, v: Vec) => r.z * v.x - r.x * v.z;
const axes = (yaw: number): [Vec, Vec] => [{ x: Math.cos(yaw), z: -Math.sin(yaw) }, { x: Math.sin(yaw), z: Math.cos(yaw) }];
const radius = (basis: [Vec, Vec], axis: Vec) => HALF_WIDTH * Math.abs(dot(basis[0], axis)) + HALF_LENGTH * Math.abs(dot(basis[1], axis));
const add = (a: Vec, b: Vec) => ({ x: a.x + b.x, z: a.z + b.z });
const sub = (a: Vec, b: Vec) => ({ x: a.x - b.x, z: a.z - b.z });
const mul = (a: Vec, n: number) => ({ x: a.x * n, z: a.z * n });
const positionAt = (motion: Motion, time: number): Vec => {
  const t = clamp((time - motion.start) / (motion.end - motion.start), 0, 1);
  return { x: motion.from.x + (motion.to.x - motion.from.x) * t, z: motion.from.z + (motion.to.z - motion.from.z) * t };
};
const verticalAt = (motion: Motion, time: number): number => {
  const t = clamp((time - motion.start) / (motion.end - motion.start), 0, 1);
  return motion.from.y + (motion.to.y - motion.from.y) * t;
};

function overlapDepth(displacement: Vec, basisA: [Vec, Vec], basisB: [Vec, Vec]): number {
  return Math.min(...[...basisA, ...basisB].map((axis) => radius(basisA, axis) + radius(basisB, axis) - Math.abs(dot(displacement, axis))));
}

/** Swept SAT between two observed segments. It never predicts a future position. */
function impact(a: Motion, b: Motion, start: number, end: number): { normal: Vec; depth: number; pointA: Vec; pointB: Vec; closing: number; bumper: boolean; headOn: boolean } | null {
  const pa0 = positionAt(a, start), pb0 = positionAt(b, start);
  const pa1 = positionAt(a, end), pb1 = positionAt(b, end);
  const d0 = sub(pb0, pa0), d1 = sub(pb1, pa1), travel = sub(d1, d0);
  const basisA = axes(a.to.yaw), basisB = axes(b.to.yaw);
  // Permit a shallow approach to mature across successive observed updates.
  if (overlapDepth(d0, basisA, basisB) >= CONTACT_MARGIN) return null;
  // Most contacts require observed overlap; a narrow head-on exception is checked below.
  const depth = overlapDepth(d1, basisA, basisB);
  const sweptOnly = depth < CONTACT_MARGIN;
  let enter = 0, exit = 1, entryAxis: Vec | null = null, leastDepth = Infinity, overlapAxis = basisA[0];
  for (const axis of [...basisA, ...basisB]) {
    const r = radius(basisA, axis) + radius(basisB, axis);
    const position = dot(d0, axis), delta = dot(travel, axis);
    const axisDepth = r - Math.abs(position);
    if (axisDepth < leastDepth) { leastDepth = axisDepth; overlapAxis = axis; }
    if (Math.abs(delta) < 1e-9) { if (Math.abs(position) > r) return null; continue; }
    const t1 = (-r - position) / delta, t2 = (r - position) / delta;
    const low = Math.min(t1, t2), high = Math.max(t1, t2);
    if (low > enter) { enter = low; entryAxis = axis; }
    exit = Math.min(exit, high);
    if (enter > exit) return null;
  }
  if (enter > 1 || exit < 0) return null;
  const t = clamp(enter, 0, 1), time = start + (end - start) * t;
  if (Math.abs(verticalAt(a, time) - verticalAt(b, time)) > VERTICAL_EXTENT) return null;
  const displacement = add(d0, mul(travel, t));
  const axis = entryAxis ?? overlapAxis;
  const normal = dot(displacement, axis) < 0 ? mul(axis, -1) : axis;
  const closing = -dot(sub(b.velocity, a.velocity), normal);
  if (closing < 0.5) return null;
  const tangent = { x: -normal.z, z: normal.x };
  const offset = dot(displacement, tangent) / 2;
  const pointA = add(mul(normal, radius(basisA, normal)), mul(tangent, clamp(offset, -radius(basisA, tangent), radius(basisA, tangent))));
  const pointB = add(mul(normal, -radius(basisB, normal)), mul(tangent, clamp(-offset, -radius(basisB, tangent), radius(basisB, tangent))));
  const bumper = Math.abs(dot(normal, basisA[1])) > 0.7 && Math.abs(dot(normal, basisB[1])) > 0.7;
  const headOn = bumper && Math.abs(dot(displacement, tangent)) < 0.25
    && dot(a.velocity, normal) > 5 && dot(b.velocity, normal) < -5;
  if (sweptOnly) {
    const yawChange = (from: number, to: number) => Math.abs(Math.atan2(Math.sin(to - from), Math.cos(to - from)));
    const credible = headOn && exit < 1 && end - start <= 80 && a.end - a.start <= 80 && b.end - b.start <= 80
      && Math.abs(a.receivedAt - b.receivedAt) <= 35 && a.timingJitter <= 15 && b.timingJitter <= 15
      && dot(basisA[1], basisB[1]) < -0.98
      && Math.abs(dot(normal, basisA[1])) > 0.96 && Math.abs(dot(normal, basisB[1])) > 0.96
      && Math.abs(dot(d0, tangent)) < 0.2 && Math.abs(dot(d1, tangent)) < 0.2
      && Math.abs(dot(sub(b.velocity, a.velocity), tangent)) < 2
      && yawChange(a.from.yaw, a.to.yaw) < 0.06 && yawChange(b.from.yaw, b.to.yaw) < 0.06
      && Math.abs(verticalAt(a, start) - verticalAt(b, start)) <= 0.5
      && Math.abs(verticalAt(a, end) - verticalAt(b, end)) <= 0.5;
    if (!credible) return null;
  }
  return { normal, depth: sweptOnly ? 0 : depth, pointA, pointB, closing, bumper, headOn };
}

function resolve(slotA: PlayerSlot, slotB: PlayerSlot, a: Motion, b: Motion, hit: NonNullable<ReturnType<typeof impact>>): KartContact {
  const n = hit.normal, t = { x: -n.z, z: n.x };
  const crossA = yawCross(hit.pointA, n), crossB = yawCross(hit.pointB, n);
  const limit = hit.headOn ? HEAD_ON_IMPULSE_LIMIT : hit.bumper ? BUMPER_IMPULSE_LIMIT : SIDE_IMPULSE_LIMIT;
  const impulse = Math.min(limit, (1 + RESTITUTION) * hit.closing / (2 + INV_INERTIA * (crossA ** 2 + crossB ** 2)));
  const relative = sub(b.velocity, a.velocity);
  const tangentA = yawCross(hit.pointA, t), tangentB = yawCross(hit.pointB, t);
  const friction = clamp(-dot(relative, t) / (2 + INV_INERTIA * (tangentA ** 2 + tangentB ** 2)), -FRICTION * impulse, FRICTION * impulse);
  const j = add(mul(n, impulse), mul(t, friction));
  const separation = Math.min(SEPARATION_LIMIT, Math.max(0, hit.depth / 2));
  const effect = (slot: PlayerSlot, sign: number, point: Vec): KartContactEffect & { slot: PlayerSlot } => ({
    slot, deltaVx: j.x * sign, deltaVz: j.z * sign,
    yawImpulse: clamp(yawCross(point, j) * sign * INV_INERTIA * 0.2, -YAW_LIMIT, YAW_LIMIT),
    separationX: n.x * sign * separation, separationZ: n.z * sign * separation,
  });
  return { a: effect(slotA, -1, hit.pointA), b: effect(slotB, 1, hit.pointB), impactSpeed: hit.closing };
}

/** One per room. Receipt time uses the authority clock; sample time uses each sender's clock. */
export class KartContacts {
  private readonly tracks = new Map<PlayerSlot, Track>();
  private readonly pairs = new Map<string, Pair>();

  update(slot: PlayerSlot, pose: KartPose, receivedAtMs: number): KartContact[] {
    if (!Number.isFinite(receivedAtMs) || ![pose.x, pose.y, pose.z, pose.yaw, pose.sampleTime].every(Number.isFinite)) return [];
    let track = this.tracks.get(slot);
    const previous = track?.samples.at(-1);
    if (previous && (pose.sampleTime <= previous.pose.sampleTime || receivedAtMs < previous.receivedAt)) return [];
    if (previous) {
      const dt = (pose.sampleTime - previous.pose.sampleTime) / 1000;
      const distance = Math.hypot(pose.x - previous.pose.x, pose.y - previous.pose.y, pose.z - previous.pose.z);
      if (dt * 1000 > MAX_SAMPLE_GAP_MS || distance / dt > MAX_SPEED) {
        this.remove(slot); track = undefined;
      }
    }
    if (!track) { track = { samples: [], offsets: [], offset: receivedAtMs - pose.sampleTime }; this.tracks.set(slot, track); }
    track.offsets.push({ at: receivedAtMs, value: receivedAtMs - pose.sampleTime });
    track.offsets = track.offsets.filter(({ at }) => receivedAtMs - at <= OFFSET_WINDOW_MS).slice(-MAX_SAMPLES);
    track.offset = Math.min(...track.offsets.map(({ value }) => value));
    track.samples.push({ pose, receivedAt: receivedAtMs });
    if (track.samples.length > MAX_SAMPLES) track.samples.shift();
    if (track.samples.length < 2) return [];
    const hits: KartContact[] = [];
    for (const otherSlot of PLAYER_SLOTS) {
      if (otherSlot === slot) continue;
      const other = this.tracks.get(otherSlot);
      if (!other || other.samples.length < 2 || receivedAtMs - other.samples.at(-1)!.receivedAt > MAX_OTHER_AGE_MS) continue;
      const key = this.pairKey(slot, otherSlot);
      const state = this.pairs.get(key) ?? { active: false, processedThrough: -Infinity };
      const windows: { a: Motion; b: Motion; start: number; end: number }[] = [];
      for (const a of this.segments(track)) for (const b of this.segments(other)) {
        const start = Math.max(a.start, b.start, state.processedThrough), end = Math.min(a.end, b.end);
        if (end > start + 0.001) windows.push({ a, b, start, end });
      }
      windows.sort((a, b) => a.start - b.start || a.end - b.end);
      for (const window of windows) {
        const { a, b, end } = window, start = Math.max(window.start, state.processedThrough);
        if (end <= start + 0.001) continue;
        const initial = sub(positionAt(b, start), positionAt(a, start));
        const last = sub(positionAt(b, end), positionAt(a, end));
        if (state.active) {
          if (Math.hypot(last.x, last.z) > 2 * Math.hypot(HALF_WIDTH, HALF_LENGTH) + REARM_GAP) state.active = false;
        } else if (state.processedThrough === -Infinity && overlapDepth(initial, axes(a.to.yaw), axes(b.to.yaw)) >= 0) {
          // Initial overlap or a previously missed touch remains latched until separation.
          state.active = true;
        } else {
          const hit = impact(a, b, start, end);
          if (hit) { state.active = true; hits.push(resolve(slot, otherSlot, a, b, hit)); }
        }
        state.processedThrough = end;
      }
      this.pairs.set(key, state);
    }
    return hits;
  }

  remove(slot: PlayerSlot): void { this.tracks.delete(slot); this.forgetPairs(slot); }
  clear(): void { this.tracks.clear(); this.pairs.clear(); }
  private segments(track: Track): Motion[] {
    const result: Motion[] = [];
    for (let i = 1; i < track.samples.length; i++) {
      const before = track.samples[i - 1], after = track.samples[i];
      const from = before.pose, to = after.pose;
      const dt = (to.sampleTime - from.sampleTime) / 1000;
      result.push({ start: from.sampleTime + track.offset, end: to.sampleTime + track.offset, from, to,
        receivedAt: after.receivedAt, timingJitter: Math.abs(after.receivedAt - before.receivedAt - dt * 1000),
        velocity: { x: (to.x - from.x) / dt, z: (to.z - from.z) / dt } });
    }
    return result;
  }
  private pairKey(a: PlayerSlot, b: PlayerSlot): string { return [a, b].sort().join(':'); }
  private forgetPairs(slot: PlayerSlot): void { for (const key of this.pairs.keys()) if (key.split(':').includes(slot)) this.pairs.delete(key); }
}
