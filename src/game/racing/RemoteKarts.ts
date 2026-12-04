import * as THREE from 'three';
import type { KartPose, PlayerSlot } from '../multiplayer/protocol';
import { createDriverNameplate, removeDriverNameplate } from './DriverNameplate';
import { createKartModel } from './KartModel';
import type { KartId } from './KartRoster';
import { onlineGridPose } from './OnlineGrid';
import { PoseTimeline } from './PoseTimeline';

type RemoteKart = { nameplate: THREE.Sprite | null; group: THREE.Group; timeline: PoseTimeline; steer: number; wheels: THREE.Object3D[]; pivots: THREE.Group[] };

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
    this.rivals.set(slot, { group, nameplate, timeline: new PoseTimeline(), steer: 0, wheels, pivots });
  }

  mapPositions() {
    return Array.from(this.rivals, ([slot, { group }]) => ({ slot, x: group.position.x, z: group.position.z }));
  }

  setPose(slot: PlayerSlot, pose: KartPose, receivedAt = performance.now()): void {
    const rival = this.rivals.get(slot);
    if (rival) rival.timeline.push(pose, receivedAt);
  }

  remove(slot: PlayerSlot): void {
    const rival = this.rivals.get(slot);
    if (!rival) return;
    removeDriverNameplate(rival.nameplate);
    this.scene.remove(rival.group); this.dispose(rival.group); this.rivals.delete(slot);
  }

  clear(): void { for (const slot of this.rivals.keys()) this.remove(slot); }

  update(now = performance.now(), localPosition?: THREE.Vector3): void {
    for (const rival of this.rivals.values()) {
      const distanceToPlayer = localPosition ? rival.group.position.distanceTo(localPosition) : Infinity;
      const target = rival.timeline.sample(now, distanceToPlayer);
      if (!target) continue;
      const { group } = rival;
      this.targetPosition.set(target.x, target.y, target.z);
      this.previousPosition.copy(group.position);
      group.position.copy(this.targetPosition);
      const distance = Math.min(5, group.position.distanceTo(this.previousPosition));
      const angle = Math.atan2(Math.sin(target.yaw - group.rotation.y), Math.cos(target.yaw - group.rotation.y));
      group.rotation.y += angle;
      rival.steer = target.steer;
      rival.pivots.forEach((pivot) => { pivot.rotation.y = -rival.steer * 0.45; });
      rival.wheels.forEach((wheel) => { wheel.rotation.x += distance / 0.21; });
    }
  }
}
