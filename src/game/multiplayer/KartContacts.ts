import { PLAYER_SLOTS, type KartPose, type PlayerSlot } from './protocol.ts';
import { DEFAULT_KART_ID, type KartId } from '../racing/KartRoster.ts';

/** Velocity deltas are m/s, yaw impulse is rad/s and separation is metres. */
export type KartContactEffect = { deltaVx: number; deltaVz: number; yawImpulse: number; separationX: number; separationZ: number };
export type KartContact = { a: KartContactEffect & { slot: PlayerSlot }; b: KartContactEffect & { slot: PlayerSlot }; impactSpeed: number };

type Vec = { x: number; z: number };
type ContactBody = { mass: number; yawInertia: number };
type Sample = { pose: KartPose; receivedAt: number };
type Track = { kart: KartId; samples: Sample[]; offsets: { at: number; value: number }[]; offset: number };
type Motion = { start: number; end: number; from: KartPose; to: KartPose; velocity: Vec; receivedAt: number; timingJitter: number; body: ContactBody };
type Pair = { active: boolean; processedThrough: number };

// A slightly conservative chassis footprint avoids treating protruding tires as solid bumpers.
const HALF_WIDTH = 0.62, HALF_LENGTH = 0.85, VERTICAL_EXTENT = 0.8;
const HALF_EXTENTS = [HALF_WIDTH, HALF_LENGTH] as const;
const MAX_SAMPLE_GAP_MS = 250, MAX_OTHER_AGE_MS = 250, OFFSET_WINDOW_MS = 3_000, MAX_SAMPLES = 16;
const MAX_SPEED = 115, REARM_GAP = 0.25, CONTACT_MARGIN = 0.025;
const SIDE_SPEED_LIMIT = 4, HEAD_ON_SPEED_LIMIT = 115, SEPARATION_LIMIT = 0.12;
// Mass is relative to Pine. Effective yaw inertia includes the resistance of grounded tires.
const CONTACT_BODIES: Record<KartId, ContactBody> = {
  pine: { mass: 1, yawInertia: 2.94 },
  glacier: { mass: 0.86, yawInertia: 2.4 },
  ember: { mass: 1.16, yawInertia: 3.64 },
};
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const smooth = (value: number, low: number, high: number) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
const dot = (a: Vec, b: Vec) => a.x * b.x + a.z * b.z;
const yawCross = (r: Vec, v: Vec) => r.z * v.x - r.x * v.z;
const axes = (yaw: number): [Vec, Vec] => [{ x: Math.cos(yaw), z: -Math.sin(yaw) }, { x: Math.sin(yaw), z: Math.cos(yaw) }];
const radius = (basis: [Vec, Vec], axis: Vec) => HALF_WIDTH * Math.abs(dot(basis[0], axis)) + HALF_LENGTH * Math.abs(dot(basis[1], axis));
const add = (a: Vec, b: Vec) => ({ x: a.x + b.x, z: a.z + b.z });
const sub = (a: Vec, b: Vec) => ({ x: a.x - b.x, z: a.z - b.z });
const mul = (a: Vec, n: number) => ({ x: a.x * n, z: a.z * n });
const perpendicular = (n: Vec) => ({ x: -n.z, z: n.x });
const yawChange = ({ from, to }: Motion) => Math.abs(Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw)));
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

/** Clip the incident edge to the reference face and use one shared world contact point. */
function faceContact(reference: [Vec, Vec], incident: [Vec, Vec], normal: Vec, displacement: Vec): Vec {
  const tangent = perpendicular(normal);
  const width = radius(reference, tangent);
  const depth = radius(reference, normal);
  const face = Math.abs(dot(incident[0], normal)) > Math.abs(dot(incident[1], normal)) ? 0 : 1;
  const faceOffset = -Math.sign(dot(incident[face], normal)) * HALF_EXTENTS[face];
  const center = add(displacement, mul(incident[face], faceOffset));
  const edge = mul(incident[1 - face], HALF_EXTENTS[1 - face]);
  const tangentCenter = dot(center, tangent);
  const tangentEdge = dot(edge, tangent);
  let low = -1, high = 1;
  if (Math.abs(tangentEdge) > 1e-8) {
    const first = (-width - tangentCenter) / tangentEdge;
    const second = (width - tangentCenter) / tangentEdge;
    low = Math.max(low, Math.min(first, second));
    high = Math.min(high, Math.max(first, second));
  }
  const normalEdge = dot(edge, normal);
  const normalLimit = depth + CONTACT_MARGIN - dot(center, normal);
  if (normalEdge > 1e-8) high = Math.min(high, normalLimit / normalEdge);
  if (normalEdge < -1e-8) low = Math.max(low, normalLimit / normalEdge);
  const alongEdge = low <= high ? (low + high) / 2 : clamp(normalLimit / (normalEdge || 1), -1, 1);
  return add(mul(normal, depth), mul(tangent, clamp(tangentCenter + tangentEdge * alongEdge, -width, width)));
}

/** Swept SAT between two observed segments. It never predicts a future position. */
function impact(a: Motion, b: Motion, start: number, end: number) {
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
  const relative = sub(b.velocity, a.velocity);
  const closing = -dot(relative, normal);
  if (closing < 0.5) return null;
  const tangent = perpendicular(normal);
  const alignment = Math.min(Math.abs(dot(normal, basisA[1])), Math.abs(dot(normal, basisB[1])));
  const headOn = alignment > 0.94 && Math.abs(dot(displacement, tangent)) < 0.25
    && dot(a.velocity, normal) > 5 && dot(b.velocity, normal) < -5
    && Math.abs(dot(relative, tangent)) < Math.max(3, closing * 0.075);
  if (sweptOnly) {
    const credible = headOn && exit < 1 && end - start <= 80 && a.end - a.start <= 80 && b.end - b.start <= 80
      && Math.abs(a.receivedAt - b.receivedAt) <= 35 && a.timingJitter <= 15 && b.timingJitter <= 15
      && dot(basisA[1], basisB[1]) < -0.98
      && Math.abs(dot(normal, basisA[1])) > 0.96 && Math.abs(dot(normal, basisB[1])) > 0.96
      && Math.abs(dot(d0, tangent)) < 0.2 && Math.abs(dot(d1, tangent)) < 0.2
      && Math.abs(dot(relative, tangent)) < 2
      && yawChange(a) < 0.06 && yawChange(b) < 0.06
      && Math.abs(verticalAt(a, start) - verticalAt(b, start)) <= 0.5
      && Math.abs(verticalAt(a, end) - verticalAt(b, end)) <= 0.5;
    if (!credible) return null;
  }
  const pointA = basisA.includes(axis)
    ? faceContact(basisA, basisB, normal, displacement)
    : add(displacement, faceContact(basisB, basisA, mul(normal, -1), mul(displacement, -1)));
  const pointB = sub(pointA, displacement);
  const confirmed = !sweptOnly && a.end - a.start <= 100 && b.end - b.start <= 100
    && Math.abs(a.receivedAt - b.receivedAt) <= 70 && a.timingJitter <= 24 && b.timingJitter <= 24
    && yawChange(a) <= 0.2 && yawChange(b) <= 0.2;
  const bumper = smooth(alignment, 0.55, 0.89);
  const strength = confirmed ? bumper * smooth(depth, CONTACT_MARGIN, 0.12) * smooth(closing, 8, 24) : 0;
  return { normal, depth: sweptOnly ? 0 : depth, pointA, pointB, closing, bumper, strength, headOn, sideA: basisA[0], sideB: basisB[0] };
}

function resolve(slotA: PlayerSlot, slotB: PlayerSlot, a: Motion, b: Motion, hit: NonNullable<ReturnType<typeof impact>>): KartContact {
  const n = hit.normal, t = perpendicular(n);
  const invMassA = 1 / a.body.mass, invMassB = 1 / b.body.mass;
  const invYawA = 1 / a.body.yawInertia, invYawB = 1 / b.body.yawInertia;
  const invMass = invMassA + invMassB, maxInvMass = Math.max(invMassA, invMassB);
  const normalA = yawCross(hit.pointA, n), normalB = yawCross(hit.pointB, n);
  const tangentA = yawCross(hit.pointA, t), tangentB = yawCross(hit.pointB, t);
  const restitution = hit.headOn ? 0 : 0.08 * hit.strength;
  const normalMass = invMass + normalA ** 2 * invYawA + normalB ** 2 * invYawB;
  const impulse = (1 + restitution) * hit.closing / normalMass;
  const relative = sub(b.velocity, a.velocity);
  const tangentMass = invMass + tangentA ** 2 * invYawA + tangentB ** 2 * invYawB;
  const coupledSlip = (normalA * tangentA * invYawA + normalB * tangentB * invYawB) * impulse;
  const frictionLimit = (0.08 + 0.04 * hit.strength) * impulse;
  const friction = clamp(-(dot(relative, t) + coupledSlip) / tangentMass, -frictionLimit, frictionLimit);
  const desired = add(mul(n, impulse), mul(t, friction));

  // Cap the shared impulse before applying it so a lighter kart takes more speed change without adding momentum.
  const speedLimit = hit.headOn ? HEAD_ON_SPEED_LIMIT : SIDE_SPEED_LIMIT + 14 * hit.bumper + 23 * hit.strength;
  const sideLimit = hit.headOn ? 14 : SIDE_SPEED_LIMIT + 10 * hit.strength;
  const sideSpeed = Math.max(Math.abs(dot(desired, hit.sideA)) * invMassA, Math.abs(dot(desired, hit.sideB)) * invMassB);
  const scale = Math.min(1, speedLimit / (Math.hypot(desired.x, desired.z) * maxInvMass), sideLimit / sideSpeed);
  const j = mul(desired, scale);
  const separationLimit = hit.headOn ? SEPARATION_LIMIT : 0.065 + 0.055 * hit.strength;
  const separation = Math.min(separationLimit / maxInvMass, Math.max(0, hit.depth / invMass));
  const yawLimit = hit.headOn ? 0.7 : 0.35 + 0.75 * hit.strength;
  const effect = (slot: PlayerSlot, sign: number, point: Vec, inverseMass: number, inverseInertia: number): KartContactEffect & { slot: PlayerSlot } => ({
    slot, deltaVx: j.x * sign * inverseMass, deltaVz: j.z * sign * inverseMass,
    yawImpulse: clamp(yawCross(point, j) * sign * inverseInertia, -yawLimit, yawLimit),
    separationX: n.x * sign * separation * inverseMass, separationZ: n.z * sign * separation * inverseMass,
  });
  return { a: effect(slotA, -1, hit.pointA, invMassA, invYawA), b: effect(slotB, 1, hit.pointB, invMassB, invYawB), impactSpeed: hit.closing };
}

/** One per room. Receipt time uses the authority clock; sample time uses each sender's clock. */
export class KartContacts {
  private readonly tracks = new Map<PlayerSlot, Track>();
  private readonly pairs = new Map<string, Pair>();

  update(slot: PlayerSlot, pose: KartPose, receivedAtMs: number, kart: KartId = DEFAULT_KART_ID): KartContact[] {
    if (!Number.isFinite(receivedAtMs) || ![pose.x, pose.y, pose.z, pose.yaw, pose.sampleTime].every(Number.isFinite)) return [];
    let track = this.tracks.get(slot);
    if (track && track.kart !== kart) {
      this.remove(slot); track = undefined;
    }
    const previous = track?.samples.at(-1);
    if (previous && (pose.sampleTime <= previous.pose.sampleTime || receivedAtMs < previous.receivedAt)) return [];
    if (previous) {
      const dt = (pose.sampleTime - previous.pose.sampleTime) / 1000;
      const distance = Math.hypot(pose.x - previous.pose.x, pose.y - previous.pose.y, pose.z - previous.pose.z);
      if (dt * 1000 > MAX_SAMPLE_GAP_MS || distance / dt > MAX_SPEED) {
        this.remove(slot); track = undefined;
      }
    }
    if (!track) { track = { kart, samples: [], offsets: [], offset: receivedAtMs - pose.sampleTime }; this.tracks.set(slot, track); }
    track.offsets.push({ at: receivedAtMs, value: receivedAtMs - pose.sampleTime });
    track.offsets = track.offsets.filter(({ at }) => receivedAtMs - at <= OFFSET_WINDOW_MS).slice(-MAX_SAMPLES);
    track.offset = Math.min(...track.offsets.map(({ value }) => value));
    track.samples.push({ pose, receivedAt: receivedAtMs });
    if (track.samples.length > MAX_SAMPLES) track.samples.shift();
    if (track.samples.length < 2) return [];
    const hits: KartContact[] = [];
    const segments = this.segments(track);
    for (const otherSlot of PLAYER_SLOTS) {
      if (otherSlot === slot) continue;
      const other = this.tracks.get(otherSlot);
      if (!other || other.samples.length < 2 || receivedAtMs - other.samples.at(-1)!.receivedAt > MAX_OTHER_AGE_MS) continue;
      const key = this.pairKey(slot, otherSlot);
      const state = this.pairs.get(key) ?? { active: false, processedThrough: -Infinity };
      const rivalSegments = this.segments(other);
      let next = 0, rivalNext = 0;
      // Tracks are time ordered. Advance whichever segment ends first and never revisit a processed window.
      while (next < segments.length && rivalNext < rivalSegments.length) {
        const a = segments[next], b = rivalSegments[rivalNext];
        if (a.end <= b.end) next++;
        if (b.end <= a.end) rivalNext++;
        const start = Math.max(a.start, b.start, state.processedThrough), end = Math.min(a.end, b.end);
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
        velocity: { x: (to.x - from.x) / dt, z: (to.z - from.z) / dt }, body: CONTACT_BODIES[track.kart] });
    }
    return result;
  }
  private pairKey(a: PlayerSlot, b: PlayerSlot): string { return [a, b].sort().join(':'); }
  private forgetPairs(slot: PlayerSlot): void { for (const key of this.pairs.keys()) if (key.split(':').includes(slot)) this.pairs.delete(key); }
}
