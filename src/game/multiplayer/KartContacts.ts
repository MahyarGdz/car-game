import { PLAYER_SLOTS, type KartPose, type PlayerSlot } from './protocol.ts';

/** Velocity deltas are m/s, yaw impulse is rad/s and separation is metres. */
export type KartContactEffect = { deltaVx: number; deltaVz: number; yawImpulse: number; separationX: number; separationZ: number };
export type KartContact = { a: KartContactEffect & { slot: PlayerSlot }; b: KartContactEffect & { slot: PlayerSlot }; impactSpeed: number };

type Vec = { x: number; z: number };
type Sample = { pose: KartPose; receivedAt: number };
type Motion = { sample: Sample; previous: Sample; velocity: Vec };
type Pair = { active: boolean };

// Model bounds are ~1.4 m wide, ~1.9 m long and <0.9 m tall.
const HALF_WIDTH = 0.72, HALF_LENGTH = 0.95, VERTICAL_EXTENT = 0.85;
const MAX_SAMPLE_GAP_MS = 400, MAX_OTHER_AGE_MS = 100, MAX_PREDICTION_MS = 80;
const MAX_SPEED = 115, MAX_IMPULSE = 140, REARM_GAP = 0.45;
const RESTITUTION = 0.2, FRICTION = 0.22, INV_INERTIA = 1.7;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const dot = (a: Vec, b: Vec) => a.x * b.x + a.z * b.z;
const yawCross = (r: Vec, v: Vec) => r.z * v.x - r.x * v.z;
const axes = (yaw: number): [Vec, Vec] => [{ x: Math.cos(yaw), z: -Math.sin(yaw) }, { x: Math.sin(yaw), z: Math.cos(yaw) }];
const radius = (basis: [Vec, Vec], axis: Vec) => HALF_WIDTH * Math.abs(dot(basis[0], axis)) + HALF_LENGTH * Math.abs(dot(basis[1], axis));
const add = (a: Vec, b: Vec) => ({ x: a.x + b.x, z: a.z + b.z });
const sub = (a: Vec, b: Vec) => ({ x: a.x - b.x, z: a.z - b.z });
const mul = (a: Vec, n: number) => ({ x: a.x * n, z: a.z * n });

function positionAt(motion: Motion, time: number): Vec {
  const dt = clamp(time - motion.sample.receivedAt, -MAX_SAMPLE_GAP_MS, MAX_PREDICTION_MS) / 1000;
  return { x: motion.sample.pose.x + motion.velocity.x * dt, z: motion.sample.pose.z + motion.velocity.z * dt };
}

/** Swept SAT for two oriented boxes, using each kart's latest orientation. */
function impact(a: Motion, b: Motion, start: number, end: number): { normal: Vec; depth: number; pointA: Vec; pointB: Vec; closing: number } | null {
  const pa0 = positionAt(a, start), pb0 = positionAt(b, start);
  const pa1 = positionAt(a, end), pb1 = positionAt(b, end);
  const d0 = sub(pb0, pa0), d1 = sub(pb1, pa1), travel = sub(d1, d0);
  const basisA = axes(a.sample.pose.yaw), basisB = axes(b.sample.pose.yaw);
  let enter = 0, exit = 1, entryAxis: Vec | null = null, leastDepth = Infinity, overlapAxis: Vec = basisA[0];
  for (const axis of [...basisA, ...basisB]) {
    const r = radius(basisA, axis) + radius(basisB, axis);
    const position = dot(d0, axis), delta = dot(travel, axis);
    const depth = r - Math.abs(position);
    if (depth < leastDepth) { leastDepth = depth; overlapAxis = axis; }
    if (Math.abs(delta) < 1e-9) { if (Math.abs(position) > r) return null; continue; }
    const t1 = (-r - position) / delta, t2 = (r - position) / delta;
    const low = Math.min(t1, t2), high = Math.max(t1, t2);
    if (low > enter) { enter = low; entryAxis = axis; }
    exit = Math.min(exit, high);
    if (enter > exit) return null;
  }
  if (enter > 1 || exit < 0) return null;
  // Sender pose Y is the kart model's ground origin; avoid collisions while jumping above another kart.
  if (Math.abs(a.sample.pose.y - b.sample.pose.y) > VERTICAL_EXTENT) return null;
  const t = clamp(enter, 0, 1);
  const displacement = add(d0, mul(travel, t));
  const axis = entryAxis ?? overlapAxis;
  const normal = dot(displacement, axis) < 0 ? mul(axis, -1) : axis;
  const closing = -dot(sub(b.velocity, a.velocity), normal);
  if (closing < 0.5) return null;
  const tangent = { x: -normal.z, z: normal.x };
  const offset = dot(displacement, tangent) / 2;
  const pointA = add(mul(normal, radius(basisA, normal)), mul(tangent, clamp(offset, -radius(basisA, tangent), radius(basisA, tangent))));
  const pointB = add(mul(normal, -radius(basisB, normal)), mul(tangent, clamp(-offset, -radius(basisB, tangent), radius(basisB, tangent))));
  // Resolve the end position on the original contact side, including a swept-through hit.
  const endDepth = radius(basisA, normal) + radius(basisB, normal) - dot(d1, normal);
  return { normal, depth: Math.max(0, endDepth), pointA, pointB, closing };
}

function resolve(slotA: PlayerSlot, slotB: PlayerSlot, a: Motion, b: Motion, hit: NonNullable<ReturnType<typeof impact>>): KartContact {
  const n = hit.normal, t = { x: -n.z, z: n.x };
  const crossA = yawCross(hit.pointA, n), crossB = yawCross(hit.pointB, n);
  const impulse = Math.min(MAX_IMPULSE, (1 + RESTITUTION) * hit.closing / (2 + INV_INERTIA * (crossA ** 2 + crossB ** 2)));
  const relative = sub(b.velocity, a.velocity);
  const tangentA = yawCross(hit.pointA, t), tangentB = yawCross(hit.pointB, t);
  const friction = clamp(-dot(relative, t) / (2 + INV_INERTIA * (tangentA ** 2 + tangentB ** 2)), -FRICTION * impulse, FRICTION * impulse);
  const j = add(mul(n, impulse), mul(t, friction));
  const separation = Math.min(4, Math.max(0.03, hit.depth / 2 + 0.02));
  const effect = (slot: PlayerSlot, sign: number, point: Vec): KartContactEffect & { slot: PlayerSlot } => ({
    slot, deltaVx: j.x * sign, deltaVz: j.z * sign,
    yawImpulse: clamp(yawCross(point, j) * sign * INV_INERTIA, -3, 3),
    separationX: n.x * sign * separation, separationZ: n.z * sign * separation,
  });
  return { a: effect(slotA, -1, hit.pointA), b: effect(slotB, 1, hit.pointB), impactSpeed: hit.closing };
}

/** One instance per room; accepted poses and receipt times must be monotonic per slot. */
export class KartContacts {
  private readonly samples = new Map<PlayerSlot, Sample>();
  private readonly motions = new Map<PlayerSlot, Motion>();
  private readonly pairs = new Map<string, Pair>();

  update(slot: PlayerSlot, pose: KartPose, receivedAtMs: number): KartContact[] {
    if (!Number.isFinite(receivedAtMs) || ![pose.x, pose.y, pose.z, pose.yaw, pose.sampleTime].every(Number.isFinite)) return [];
    const previous = this.samples.get(slot);
    if (previous && (pose.sampleTime <= previous.pose.sampleTime || receivedAtMs < previous.receivedAt)) return [];
    const sample = { pose, receivedAt: receivedAtMs };
    this.samples.set(slot, sample);
    if (!previous) return [];
    const dtMs = pose.sampleTime - previous.pose.sampleTime;
    const dx = pose.x - previous.pose.x, dz = pose.z - previous.pose.z;
    const distance = Math.hypot(dx, pose.y - previous.pose.y, dz);
    if (dtMs > MAX_SAMPLE_GAP_MS || distance > Math.max(8, dtMs / 1000 * MAX_SPEED + 4)) {
      this.motions.delete(slot); this.forgetPairs(slot); return [];
    }
    const motion: Motion = { sample, previous, velocity: { x: dx * 1000 / dtMs, z: dz * 1000 / dtMs } };
    if (Math.hypot(motion.velocity.x, motion.velocity.z) > MAX_SPEED) { this.motions.delete(slot); this.forgetPairs(slot); return []; }
    this.motions.set(slot, motion);
    const hits: KartContact[] = [];
    for (const otherSlot of PLAYER_SLOTS) {
      if (otherSlot === slot) continue;
      const other = this.motions.get(otherSlot);
      if (!other || receivedAtMs - other.sample.receivedAt > MAX_OTHER_AGE_MS) continue;
      const key = this.pairKey(slot, otherSlot);
      const state = this.pairs.get(key) ?? { active: false };
      const distanceNow = Math.hypot(pose.x - other.sample.pose.x, pose.z - other.sample.pose.z);
      if (state.active) {
        // Hysteresis prevents repeated impulses while boxes remain together.
        if (distanceNow > 2 * Math.hypot(HALF_WIDTH, HALF_LENGTH) + REARM_GAP) state.active = false;
        this.pairs.set(key, state); continue;
      }
      const start = Math.max(previous.receivedAt, other.previous.receivedAt, receivedAtMs - MAX_SAMPLE_GAP_MS);
      const end = Math.min(receivedAtMs, other.sample.receivedAt + MAX_PREDICTION_MS);
      if (end < start) continue;
      const hit = impact(motion, other, start, end);
      if (hit) { state.active = true; this.pairs.set(key, state); hits.push(resolve(slot, otherSlot, motion, other, hit)); }
    }
    return hits;
  }

  remove(slot: PlayerSlot): void { this.samples.delete(slot); this.motions.delete(slot); this.forgetPairs(slot); }
  clear(): void { this.samples.clear(); this.motions.clear(); this.pairs.clear(); }
  private pairKey(a: PlayerSlot, b: PlayerSlot): string { return [a, b].sort().join(':'); }
  private forgetPairs(slot: PlayerSlot): void { for (const key of this.pairs.keys()) if (key.split(':').includes(slot)) this.pairs.delete(key); }
}
