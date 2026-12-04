import * as THREE from 'three';
import type { Race, Racer } from './Race';
import type { TrackPath } from './TrackPath';
import type { ItemKind } from './Vehicle';

export const ITEMS: Record<ItemKind, { icon: string; name: string }> = {
  turbo: { icon: '🔥', name: 'Turbo' },
  shield: { icon: '🛡️', name: 'Shield' },
  oil: { icon: '🛢️', name: 'Oil slick' },
  zap: { icon: '⚡', name: 'Zap' },
};
export type ItemEvent = { racer: Racer; kind: 'pickup' | 'use' | 'hit' | 'blocked'; item?: ItemKind };
type Box = { mesh: THREE.Mesh; x: number; z: number; respawn: number; phase: number };
type Hazard = { mesh: THREE.Mesh; x: number; z: number; life: number; owner: Racer; armed: number };
type Bolt = { mesh: THREE.Mesh; life: number };
const BOX_RESPAWN = 3.5;

function questionTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const gradient = context.createLinearGradient(0, 0, 128, 128);
  gradient.addColorStop(0, '#ffd75e'); gradient.addColorStop(1, '#ff7a3d');
  context.fillStyle = gradient; context.fillRect(0, 0, 128, 128);
  context.strokeStyle = '#fff6d8'; context.lineWidth = 10; context.strokeRect(5, 5, 118, 118);
  context.fillStyle = '#ffffff'; context.font = 'bold 92px system-ui, sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText('?', 64, 70);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Item boxes, held items, dropped oil and zap bolts for every racer. */
export class ItemSystem {
  private readonly boxes: Box[] = [];
  private readonly hazards: Hazard[] = [];
  private readonly bolts: Bolt[] = [];
  private readonly group = new THREE.Group();
  private readonly oilGeometry = new THREE.CircleGeometry(1.4, 24);
  private readonly oilMaterial = new THREE.MeshStandardMaterial({ color: 0x1b1622, roughness: 0.08, metalness: 0.5 });
  private readonly boltGeometry = new THREE.CylinderGeometry(0.09, 0.09, 1, 6);
  private readonly boltMaterial = new THREE.MeshBasicMaterial({ color: 0x8ff3ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  onEvent: ((event: ItemEvent) => void) | null = null;

  constructor(scene: THREE.Scene, path: TrackPath) {
    this.group.name = 'item-system';
    const map = questionTexture();
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, emissive: 0xffa53a, emissiveIntensity: map ? 0.35 : 0.8, roughness: 0.35, transparent: true, opacity: 0.92 });
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    path.boxRows.forEach((row) => row.points.forEach((point, index) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'item-box'; mesh.castShadow = true; mesh.position.set(point.x, 0.75, point.z);
      this.group.add(mesh);
      this.boxes.push({ mesh, x: point.x, z: point.z, respawn: 0, phase: index * 0.7 + row.index });
    }));
    scene.add(this.group);
  }

  get boxCount(): number { return this.boxes.length; }

  reset(): void {
    this.boxes.forEach((box) => { box.respawn = 0; box.mesh.visible = true; box.mesh.scale.setScalar(1); });
    [...this.hazards, ...this.bolts].forEach(({ mesh }) => this.group.remove(mesh));
    this.hazards.length = 0; this.bolts.length = 0;
  }

  update(delta: number, race: Race, elapsed: number): void {
    for (const box of this.boxes) {
      if (box.respawn > 0) {
        box.respawn = Math.max(0, box.respawn - delta);
        box.mesh.visible = box.respawn < 0.4;
        box.mesh.scale.setScalar(1 - box.respawn / 0.4);
      }
      box.mesh.rotation.set(elapsed * 0.9 + box.phase, elapsed * 1.3 + box.phase, 0);
      box.mesh.position.y = 0.75 + Math.sin(elapsed * 2.4 + box.phase) * 0.15;
    }
    for (let index = this.bolts.length - 1; index >= 0; index -= 1) {
      const bolt = this.bolts[index]; bolt.life -= delta;
      (bolt.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, bolt.life / 0.35);
      if (bolt.life <= 0) { this.group.remove(bolt.mesh); this.bolts.splice(index, 1); }
    }
    if (race.state === 'countdown') return;
    const standings = race.standings();
    for (const racer of race.racers) {
      const { x, z, y } = racer.vehicle.spherePos;
      for (const box of this.boxes) {
        if (box.respawn > 0 || y > 3 || (x - box.x) ** 2 + (z - box.z) ** 2 > 2.1 ** 2) continue;
        box.respawn = BOX_RESPAWN; box.mesh.visible = false;
        if (racer.vehicle.item) continue;
        racer.vehicle.item = this.roll(standings.indexOf(racer), standings.length);
        racer.itemHeld = 0;
        this.onEvent?.({ racer, kind: 'pickup', item: racer.vehicle.item });
      }
      if (racer.vehicle.item) {
        racer.itemHeld += delta;
        const autopilot = !racer.isPlayer || racer.finishTime !== null;
        if (autopilot && racer.itemHeld > 1.4 + (racer.name.length % 3) * 0.8) this.use(racer, race);
      }
    }
    for (let index = this.hazards.length - 1; index >= 0; index -= 1) {
      const hazard = this.hazards[index];
      hazard.life -= delta; hazard.armed = Math.max(0, hazard.armed - delta);
      const victim = race.racers.find((racer) => (racer !== hazard.owner || hazard.armed === 0)
        && (racer.vehicle.spherePos.x - hazard.x) ** 2 + (racer.vehicle.spherePos.z - hazard.z) ** 2 < 1.7 ** 2 && racer.vehicle.spherePos.y < 1.5);
      if (victim) this.hit(victim, 1.1);
      if (victim || hazard.life <= 0) { this.group.remove(hazard.mesh); this.hazards.splice(index, 1); }
    }
  }

  /** Fires the racer's held item. Returns what was used, if anything. */
  use(racer: Racer, race: Race): ItemKind | null {
    const item = racer.vehicle.item;
    if (!item || race.state === 'countdown') return null;
    racer.vehicle.item = null;
    const vehicle = racer.vehicle;
    if (item === 'turbo') vehicle.applyBoost(1.6, 1.4, 'item');
    if (item === 'shield') vehicle.shieldTime = 8;
    if (item === 'oil') {
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(vehicle.container.quaternion);
      const x = vehicle.spherePos.x - forward.x * 2.8; const z = vehicle.spherePos.z - forward.z * 2.8;
      const mesh = new THREE.Mesh(this.oilGeometry, this.oilMaterial);
      mesh.name = 'oil-slick'; mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, -0.085, z); mesh.receiveShadow = true;
      this.group.add(mesh);
      this.hazards.push({ mesh, x, z, life: 30, owner: racer, armed: 1.2 });
    }
    if (item === 'zap') {
      const standings = race.standings();
      const rank = standings.indexOf(racer);
      const target = standings[rank > 0 ? rank - 1 : rank + 1];
      if (target) {
        const from = vehicle.container.position; const to = target.vehicle.container.position;
        const mesh = new THREE.Mesh(this.boltGeometry, this.boltMaterial.clone());
        mesh.position.copy(from).add(to).multiplyScalar(0.5).setY(1.2);
        mesh.scale.set(1, Math.max(0.1, from.distanceTo(to)), 1);
        mesh.lookAt(to.x, 1.2, to.z); mesh.rotateX(Math.PI / 2);
        this.group.add(mesh); this.bolts.push({ mesh, life: 0.35 });
        this.hit(target, 1.3);
      }
    }
    this.onEvent?.({ racer, kind: 'use', item });
    return item;
  }

  private hit(racer: Racer, seconds: number): void {
    this.onEvent?.({ racer, kind: racer.vehicle.spinOut(seconds) ? 'hit' : 'blocked' });
  }

  /** Leaders get defence, the back of the pack gets catch-up items. */
  private roll(rank: number, count: number): ItemKind {
    const behind = count > 1 ? rank / (count - 1) : 0;
    const weights: Array<[ItemKind, number]> = [['turbo', 1 + 2 * behind], ['zap', 0.4 + 2 * behind], ['shield', 1.6 - behind], ['oil', 1.6 - behind]];
    let pick = Math.random() * weights.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [item, weight] of weights) { pick -= weight; if (pick <= 0) return item; }
    return 'turbo';
  }
}
