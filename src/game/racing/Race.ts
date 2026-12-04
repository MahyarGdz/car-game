import * as THREE from 'three';
import { BASE_TOP_SPEED, type DriveInput, type Vehicle } from './Vehicle';
import { ROAD_HALF_WIDTH, UNIT, type TrackPath } from './TrackPath';

export type Difficulty = 'easy' | 'normal' | 'hard';
const AI_PACE: Record<Difficulty, number> = { easy: 0.84, normal: 0.94, hard: 1.02 };
export const COUNTDOWN_SECONDS = 3;
const IDLE: DriveInput = { x: 0, z: 0, touchActive: false };

export type Racer = {
  vehicle: Vehicle; name: string; isPlayer: boolean; lane: number;
  index: number; wrapped: boolean; lapsDone: number; distance: number;
  lapStart: number; bestLap: number | null; finishTime: number | null;
  offTrackFor: number; stuckFor: number; padCooldown: number; itemHeld: number;
};

/** Owns race rules for every kart: grid, countdown, AI driving, laps, positions, pads and respawns. */
export class Race {
  readonly racers: Racer[] = [];
  state: 'countdown' | 'racing' | 'finished' = 'countdown';
  clock = -COUNTDOWN_SECONDS;
  difficulty: Difficulty = 'normal';
  private startBoostArmed = false;
  private startBoostSpoiled = false;
  private readonly target = { x: 0, z: 0 };
  private readonly forward = new THREE.Vector3();

  constructor(readonly path: TrackPath, public laps = 3) {}

  add(vehicle: Vehicle, name: string, isPlayer: boolean): Racer {
    const racer: Racer = {
      vehicle, name, isPlayer, lane: 0, index: 0, wrapped: false, lapsDone: -1, distance: 0,
      lapStart: 0, bestLap: null, finishTime: null, offTrackFor: 0, stuckFor: 0, padCooldown: 0, itemHeld: 0,
    };
    vehicle.ground = (x, z) => this.path.groundHeight(x, z);
    this.racers.push(racer);
    return racer;
  }

  /** Grid slots two abreast behind the finish line, in add() order. */
  gridPose(slot: number): { position: [number, number, number]; heading: number } {
    const finish = this.path.nodes[0];
    const heading = finish.heading;
    const fx = Math.sin(heading); const fz = Math.cos(heading);
    const back = 3 + Math.floor(slot / 2) * 4.2 + (slot % 2) * 1.4;
    const side = (slot % 2 === 0 ? -1 : 1) * ROAD_HALF_WIDTH * 0.42;
    return { position: [finish.center.x - fx * back + fz * side, 0.5, finish.center.z - fz * back - fx * side], heading };
  }

  reset(difficulty: Difficulty, laps: number): void {
    this.difficulty = difficulty; this.laps = laps;
    this.state = 'countdown'; this.clock = -COUNTDOWN_SECONDS;
    this.startBoostArmed = false; this.startBoostSpoiled = false;
    this.racers.forEach((racer, slot) => {
      const pose = this.gridPose(slot);
      racer.vehicle.respawnPoint = pose;
      racer.vehicle.respawnAt(pose.position, pose.heading);
      racer.vehicle.nitro = 0.4; racer.vehicle.item = null; racer.vehicle.shieldTime = 0;
      racer.vehicle.speedScale = racer.isPlayer ? 1 : AI_PACE[difficulty];
      racer.lane = racer.isPlayer ? 0 : ((slot % 3) - 1) * ROAD_HALF_WIDTH * 0.35;
      racer.index = this.path.indexAt(pose.position[0], pose.position[2]) ?? this.path.length - 1;
      racer.wrapped = racer.index === 0; racer.lapsDone = -1;
      racer.lapStart = 0; racer.bestLap = null; racer.finishTime = null;
      racer.offTrackFor = 0; racer.stuckFor = 0; racer.padCooldown = 0; racer.itemHeld = 0;
      this.measure(racer);
    });
  }

  get player(): Racer | undefined { return this.racers.find((racer) => racer.isPlayer); }

  /** Finished racers by time, then everyone else by distance covered. */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => {
      if (a.finishTime !== null || b.finishTime !== null) return (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity);
      return b.distance - a.distance;
    });
  }

  lapOf(racer: Racer): number { return THREE.MathUtils.clamp(racer.lapsDone + 1, 1, this.laps); }

  /** Steps one frame. Returns racers that completed a lap this frame. */
  update(delta: number, playerInput: DriveInput): Racer[] {
    const lapped: Racer[] = [];
    this.clock += delta;
    if (this.state === 'countdown') {
      const remaining = -this.clock;
      if (playerInput.z > 0) {
        if (remaining > 0.6) this.startBoostSpoiled = true;
        else if (!this.startBoostSpoiled) this.startBoostArmed = true;
      }
      if (this.clock >= 0) {
        this.state = 'racing';
        this.racers.forEach((racer) => { racer.lapStart = 0; });
        const player = this.player;
        if (player && this.startBoostArmed && playerInput.z > 0) player.vehicle.applyBoost(1.2, 0.9, 'start');
      }
    }
    const standings = this.standings();
    const leaderDistance = this.player?.distance ?? 0;
    for (const racer of this.racers) {
      const vehicle = racer.vehicle;
      let input = IDLE;
      // A finished player hands the wheel to the autopilot for the cool-down lap.
      if (this.state !== 'countdown') input = racer.isPlayer && racer.finishTime === null ? playerInput : this.aiInput(racer, standings);
      if (!racer.isPlayer) {
        const gap = leaderDistance - racer.distance;
        vehicle.speedScale = AI_PACE[this.difficulty] * (1 + THREE.MathUtils.clamp(gap * 0.012, -0.08, 0.12));
      }
      vehicle.update(delta, input);
      if (this.state === 'countdown') continue;
      if (this.measure(racer)) {
        lapped.push(racer);
        const lapTime = this.clock - racer.lapStart;
        racer.bestLap = racer.bestLap === null ? lapTime : Math.min(racer.bestLap, lapTime);
        racer.lapStart = this.clock;
        if (racer.lapsDone >= this.laps && racer.finishTime === null) {
          racer.finishTime = this.clock;
          if (racer.isPlayer) this.state = 'finished';
        }
      }
      this.checkPads(racer, delta);
      this.checkRespawn(racer, delta, input);
    }
    return lapped;
  }

  /** Advances the sequential cell index and race distance; returns true when the finish line is crossed. */
  private measure(racer: Racer): boolean {
    const { x, z } = racer.vehicle.spherePos;
    const count = this.path.length;
    const index = this.path.indexAt(x, z);
    racer.vehicle.offRoad = index === null;
    if (index !== null) {
      const step = (index - racer.index + count) % count;
      if (step >= 1 && step <= 3) {
        if (index < racer.index) racer.wrapped = true;
        racer.index = index;
      }
    }
    const raw = index === racer.index ? this.path.progressAt(x, z, racer.index) : racer.index;
    let crossed = false;
    if (racer.wrapped && (racer.index > 0 || raw >= 0.5)) { racer.wrapped = false; racer.lapsDone += 1; crossed = racer.lapsDone > 0; }
    // Continuous across the line: entering the finish cell (wrapped) already counts as the next lap's distance.
    racer.distance = (racer.lapsDone + 1) * count + raw - 0.5 + (racer.wrapped ? count : 0);
    return crossed;
  }

  private aiInput(racer: Racer, standings: Racer[]): DriveInput {
    const vehicle = racer.vehicle;
    const node = this.path.nodes[racer.index];
    const t = this.path.progressAt(vehicle.spherePos.x, vehicle.spherePos.z, racer.index) - racer.index;
    const speed = Math.hypot(vehicle.sphereVel.x, vehicle.sphereVel.z);
    const ahead = 1 + (t > 0.35 ? 1 : 0) + (speed > 30 ? 1 : 0);
    const lane = this.path.nodes[(racer.index + ahead) % this.path.length].corner ? racer.lane * 0.4 : racer.lane;
    this.path.waypoint(racer.index + ahead, lane, this.target);
    this.forward.set(0, 0, 1).applyQuaternion(vehicle.container.quaternion);
    const yaw = Math.atan2(this.forward.x, this.forward.z);
    let diff = Math.atan2(this.target.x - vehicle.spherePos.x, this.target.z - vehicle.spherePos.z) - yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const cornerAhead = node.corner || this.path.nodes[(racer.index + 1) % this.path.length].corner;
    const straightAhead = [1, 2, 3].every((offset) => !this.path.nodes[(racer.index + offset) % this.path.length].corner);
    const drift = cornerAhead && Math.abs(diff) > 0.3 && vehicle.linearSpeed > BASE_TOP_SPEED * 0.5 && standings.indexOf(racer) !== 0;
    return {
      x: THREE.MathUtils.clamp(-diff * 2.6, -1, 1),
      z: Math.abs(diff) > 1.1 && speed > 18 ? 0.2 : 1,
      touchActive: false,
      drift: drift || (vehicle.drifting && Math.abs(diff) > 0.12),
      nitro: straightAhead && vehicle.nitro > 0.35 && Math.abs(diff) < 0.2,
    };
  }

  private checkPads(racer: Racer, delta: number): void {
    racer.padCooldown = Math.max(0, racer.padCooldown - delta);
    if (racer.padCooldown > 0) return;
    const { x, z } = racer.vehicle.spherePos;
    for (const pad of this.path.pads) {
      const along = (x - pad.x) * Math.sin(pad.heading) + (z - pad.z) * Math.cos(pad.heading);
      const side = (x - pad.x) * Math.cos(pad.heading) - (z - pad.z) * Math.sin(pad.heading);
      if (Math.abs(along) < 1.8 && Math.abs(side) < 1.9) {
        racer.vehicle.applyBoost(1.4, 0.9, 'pad'); racer.padCooldown = 0.6; return;
      }
    }
  }

  private checkRespawn(racer: Racer, delta: number, input: DriveInput): void {
    const vehicle = racer.vehicle;
    const node = this.path.nodes[racer.index];
    const onRoad = !vehicle.offRoad && !vehicle.airborne;
    if (onRoad) {
      const point = node.corner ? node.waypoint : node.center;
      vehicle.respawnPoint = { position: [point.x, 0.6, point.z], heading: node.heading };
    }
    racer.offTrackFor = vehicle.offRoad ? racer.offTrackFor + delta : 0;
    const speed = Math.hypot(vehicle.sphereVel.x, vehicle.sphereVel.z);
    racer.stuckFor = input.z > 0 && speed < 1.5 && vehicle.spinTime === 0 ? racer.stuckFor + delta : 0;
    const distanceFromRoad = Math.hypot(vehicle.spherePos.x - node.center.x, vehicle.spherePos.z - node.center.z);
    if (vehicle.spherePos.y < -3 || racer.offTrackFor > 1.6 || racer.stuckFor > 2.5 || distanceFromRoad > UNIT * 2) {
      const point = node.corner ? node.waypoint : node.center;
      vehicle.respawnAt([point.x, 0.6, point.z], node.heading);
      racer.offTrackFor = 0; racer.stuckFor = 0;
    }
  }
}
