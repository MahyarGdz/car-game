import * as THREE from 'three';
import type { Vehicle } from './Vehicle';
import { DEFAULT_TRACK_ID } from './Track';

type Trail = { previous: THREE.Vector3; active: boolean; geometry: THREE.BufferGeometry; positions: Float32Array; count: number };
const capacity = 2048;
const floatsPerSegment = 18;
const current = new THREE.Vector3();
const direction = new THREE.Vector3();
const side = new THREE.Vector3();
const previousLeft = new THREE.Vector3();
const previousRight = new THREE.Vector3();
const currentLeft = new THREE.Vector3();
const currentRight = new THREE.Vector3();

export class DriftMarks {
  private readonly trails: Trail[];
  private readonly material: THREE.MeshBasicMaterial;
  private readonly storageKey: string;
  private dirty = false;
  private readonly saveOnHide = () => this.save();

  constructor(scene: THREE.Scene, trackId: string | null) {
    this.material = new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.trails = [this.createTrail(scene), this.createTrail(scene)];
    this.storageKey = `brickline.driftMarks.${trackId ?? DEFAULT_TRACK_ID}`;
    this.load();
    window.addEventListener('pagehide', this.saveOnHide);
  }

  private createTrail(scene: THREE.Scene): Trail {
    const positions = new Float32Array(capacity * 6 * 3);
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage)); geometry.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(geometry, this.material); mesh.frustumCulled = false; mesh.renderOrder = -1; scene.add(mesh);
    return { previous: new THREE.Vector3(), active: false, geometry, positions, count: 0 };
  }

  update(_delta: number, vehicle: Vehicle): void {
    const emit = vehicle.driftIntensity > 0.5 && Math.abs(vehicle.linearSpeed) > 0.15;
    this.track(this.trails[0], vehicle.wheelBL, vehicle, emit);
    this.track(this.trails[1], vehicle.wheelBR, vehicle, emit);
  }

  private track(trail: Trail, wheel: THREE.Object3D | null, vehicle: Vehicle, emit: boolean): void {
    if (!wheel) return;
    wheel.getWorldPosition(current); current.y = vehicle.container.position.y + 0.05;
    if (emit && trail.active) this.addSegment(trail, trail.previous, current);
    trail.previous.copy(current); trail.active = emit;
  }

  private addSegment(trail: Trail, previous: THREE.Vector3, position: THREE.Vector3): void {
    const distanceSquared = previous.distanceToSquared(position);
    if (distanceSquared < 0.0004 || distanceSquared > 4) return;
    direction.subVectors(position, previous).setY(0).normalize();
    side.set(direction.z, 0, -direction.x).multiplyScalar(0.08);
    previousLeft.copy(previous).add(side); previousRight.copy(previous).sub(side);
    currentLeft.copy(position).add(side); currentRight.copy(position).sub(side);
    const offset = (trail.count % capacity) * floatsPerSegment;
    previousLeft.toArray(trail.positions, offset); previousRight.toArray(trail.positions, offset + 3);
    currentLeft.toArray(trail.positions, offset + 6); previousRight.toArray(trail.positions, offset + 9);
    currentRight.toArray(trail.positions, offset + 12); currentLeft.toArray(trail.positions, offset + 15);
    trail.count += 1;
    trail.geometry.setDrawRange(0, Math.min(trail.count, capacity) * 6);
    const attribute = trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    attribute.addUpdateRange(offset, floatsPerSegment); attribute.needsUpdate = true;
    this.dirty = true;
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw || raw.length > 2_000_000) return;
      const stored: unknown = JSON.parse(raw);
      if (!stored || typeof stored !== 'object' || !('v' in stored) || stored.v !== 1 || !('trails' in stored) || !Array.isArray(stored.trails)) return;
      for (let index = 0; index < this.trails.length; index += 1) {
        const positions: unknown = stored.trails[index];
        if (!Array.isArray(positions) || positions.length > capacity * floatsPerSegment || positions.length % floatsPerSegment !== 0 || !positions.every((value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 5000)) continue;
        const trail = this.trails[index];
        trail.positions.set(positions); trail.count = positions.length / floatsPerSegment;
        trail.geometry.setDrawRange(0, trail.count * 6); trail.geometry.attributes.position.needsUpdate = true;
      }
    } catch { /* Storage is optional, including malformed or unavailable saved marks. */ }
  }

  private save(): void {
    if (!this.dirty) return;
    try {
      const trails = this.trails.map((trail) => Array.from(trail.positions.subarray(0, Math.min(trail.count, capacity) * floatsPerSegment), (value) => Math.round(value * 1000) / 1000));
      localStorage.setItem(this.storageKey, JSON.stringify({ v: 1, trails }));
      this.dirty = false;
    } catch { /* Private browsing and full storage must not interrupt the race. */ }
  }

  dispose(): void {
    this.save(); window.removeEventListener('pagehide', this.saveOnHide);
    this.trails.forEach((trail) => trail.geometry.dispose()); this.material.dispose();
  }
}
