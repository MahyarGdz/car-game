import * as THREE from 'three';
import type { KartPose, PlayerSlot } from '../multiplayer/protocol';
import { createDriverNameplate, removeDriverNameplate } from './DriverNameplate';
import { createKartModel } from './KartModel';
import type { KartId } from './KartRoster';
import { onlineGridPose } from './OnlineGrid';
import { PoseTimeline } from './PoseTimeline';
import { VehicleSuspension } from './VehicleSuspension';

export const REMOTE_STEER_RANGE = 0.75;

type RemoteKart = {
  nameplate: THREE.Sprite | null; group: THREE.Group; timeline: PoseTimeline; steer: number;
  wheels: THREE.Object3D[]; pivots: THREE.Group[]; body: THREE.Object3D | undefined; restY: number;
  suspension: VehicleSuspension; motionPosition: THREE.Vector3; motionTime: number | null;
  vx: number; vz: number; hasVelocity: boolean; lastTargetTime: number | null;
};

/** Owns visual-only opponent models; physics remains local to each player. */
export class RemoteKarts {
  private readonly rivals = new Map<PlayerSlot, RemoteKart>();
  private readonly targetPosition = new THREE.Vector3();
  private readonly previousPosition = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene, private readonly dispose: (object: THREE.Object3D) => void, private readonly document?: Document) {}

  add(slot: PlayerSlot, kart: KartId, spawn: { position: [number, number, number]; angle: number }, gridSlot: PlayerSlot = slot, name?: string): void {
    this.remove(slot);
    const group = new THREE.Group();
    const model = createKartModel(undefined, kart);
    const wheels: THREE.Object3D[] = [];
    const body = model.getObjectByName('body');
    const restY = body?.position.y ?? 0;
    const pivots: THREE.Group[] = [];
    group.add(model);
    model.traverse((object) => { if (object.name.startsWith('wheel-')) wheels.push(object); });
    for (const wheel of wheels.filter((object) => object.name.includes('front'))) {
      if (!wheel.parent) continue;
      const pivot = new THREE.Group(); pivot.position.copy(wheel.position); wheel.parent.add(pivot);
      wheel.position.set(0, 0, 0); pivot.add(wheel); pivots.push(pivot);
    }
    const nameplate = this.document ? createDriverNameplate(this.document, slot, name) : null;
    if (nameplate) group.add(nameplate);
    const grid = onlineGridPose(spawn, gridSlot);
    group.position.set(grid[0], grid[1] - 0.5, grid[2]);
    group.rotation.y = spawn.angle; this.scene.add(group);
    this.rivals.set(slot, { group, nameplate, timeline: new PoseTimeline(), steer: 0, wheels, pivots,
      body, restY, suspension: new VehicleSuspension(), motionPosition: group.position.clone(), motionTime: null,
      vx: 0, vz: 0, hasVelocity: false, lastTargetTime: null });
  }

  mapPositions() {
    return Array.from(this.rivals, ([slot, { group }]) => ({ slot, x: group.position.x, z: group.position.z }));
  }

  setPose(slot: PlayerSlot, pose: KartPose, receivedAt = performance.now()): void {
    const rival = this.rivals.get(slot);
    if (!rival) return;
    const revision = rival.timeline.revision;
    const lastReceivedAt = rival.timeline.lastReceivedAt;
    if (!rival.timeline.push(pose, receivedAt)) return;
    if (rival.timeline.revision !== revision || (lastReceivedAt !== null && receivedAt - lastReceivedAt > 300)) {
      this.resetSuspension(rival);
    }
  }

  private resetSuspension(rival: RemoteKart): void {
    rival.suspension.reset(); rival.motionTime = null; rival.hasVelocity = false;
    rival.vx = 0; rival.vz = 0; rival.lastTargetTime = null;
    if (rival.body) { rival.body.rotation.x = 0; rival.body.rotation.z = 0; rival.body.position.y = rival.restY; }
  }

  remove(slot: PlayerSlot): void {
    const rival = this.rivals.get(slot);
    if (!rival) return;
    removeDriverNameplate(rival.nameplate);
    this.scene.remove(rival.group); this.dispose(rival.group); this.rivals.delete(slot);
  }

  clear(): void { for (const slot of this.rivals.keys()) this.remove(slot); }

  private updateSuspension(rival: RemoteKart, sampleTime: number, now: number, distance: number): boolean {
    // A single held snapshot cannot establish velocity; prime only once playback advances.
    const advances = rival.lastTargetTime !== null && sampleTime > rival.lastTargetTime + 0.001;
    rival.lastTargetTime = sampleTime;
    if (!rival.hasVelocity && !advances) rival.motionTime = null;
    if (rival.motionTime === null) {
      if (advances) { rival.motionTime = now; rival.motionPosition.copy(rival.group.position); }
      return false;
    }
    const dt = (now - rival.motionTime) / 1000;
    if (dt > 0.25 || (dt > 0 && distance > Math.max(3, dt * 120 + 1))) {
      this.resetSuspension(rival); return false;
    }
    if (dt < 1 / 240) return true;
    const receivedAt = rival.timeline.lastReceivedAt;
    const stale = receivedAt !== null && now - receivedAt > 150;
    const vx = (rival.group.position.x - rival.motionPosition.x) / dt;
    const vz = (rival.group.position.z - rival.motionPosition.z) / dt;
    if (!stale) {
      if (!rival.hasVelocity) { rival.vx = vx; rival.vz = vz; rival.hasVelocity = true; }
      else {
        const blend = 1 - Math.exp(-dt * 10);
        rival.vx += (vx - rival.vx) * blend; rival.vz += (vz - rival.vz) * blend;
      }
    }
    const yaw = rival.group.rotation.y;
    const pose = rival.suspension.update(dt, rival.vx, rival.vz, Math.sin(yaw), Math.cos(yaw), false);
    if (rival.body) {
      rival.body.rotation.x = pose.pitch; rival.body.rotation.z = pose.roll;
      rival.body.position.y = rival.restY + pose.heave;
    }
    rival.motionTime = now; rival.motionPosition.copy(rival.group.position);
    return true;
  }

  update(now = performance.now(), localPosition?: THREE.Vector3): void {
    for (const rival of this.rivals.values()) {
      const distanceToPlayer = localPosition ? rival.group.position.distanceTo(localPosition) : Infinity;
      const target = rival.timeline.sample(now, distanceToPlayer);
      if (!target) continue;
      const { group } = rival;
      this.targetPosition.set(target.x, target.y, target.z);
      this.previousPosition.copy(group.position);
      group.position.copy(this.targetPosition);
      const distance = group.position.distanceTo(this.previousPosition);
      const angle = Math.atan2(Math.sin(target.yaw - group.rotation.y), Math.cos(target.yaw - group.rotation.y));
      group.rotation.y += angle;
      rival.steer = target.steer;
      rival.pivots.forEach((pivot) => { pivot.rotation.y = -rival.steer * REMOTE_STEER_RANGE; });
      const smoothTravel = this.updateSuspension(rival, target.sampleTime, now, distance);
      // Signed travel keeps wheel rotation correct when a kart reverses.
      if (smoothTravel && distance <= 5) {
        const travel = (group.position.x - this.previousPosition.x) * Math.sin(group.rotation.y)
          + (group.position.z - this.previousPosition.z) * Math.cos(group.rotation.y);
        rival.wheels.forEach((wheel) => { wheel.rotation.x += travel / 0.21; });
      }
    }
  }
}
