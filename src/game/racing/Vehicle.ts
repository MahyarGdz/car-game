import * as THREE from 'three';
import { rigidBody, type RigidBody, type World } from 'crashcat';
import { automaticGear, engineRpm, RPM_IDLE, type Gear } from './Transmission';
import { GROUND_Y } from './TrackPath';

/** Drive units; roughly 12 m/s each on the sphere body. Boosts push past this. */
export const BASE_TOP_SPEED = 3;
export const MAX_BOOST = 2.6;
const TURN_RATE = 3.4;
const SHIFT_DWELL = 0.7;
const TIRE_RADIUS = 0.355;
const AUDIO_SPEED_SCALE = 0.5;
/** Seconds of drift charge needed for each mini-turbo tier, and the boost it pays [power, seconds]. */
export const DRIFT_TIERS = [0.55, 1.2, 2] as const;
const DRIFT_BOOSTS: ReadonlyArray<readonly [number, number]> = [[0.9, 0.7], [1.3, 1], [1.8, 1.4]];
export const TIER_COLORS = [0x4fc3ff, 0xffa23a, 0xd66bff] as const;
export type DriveInput = { x: number; z: number; touchActive: boolean; drift?: boolean; nitro?: boolean };
export type ItemKind = 'turbo' | 'shield' | 'oil' | 'zap';
export type BoostKind = 'drift1' | 'drift2' | 'drift3' | 'pad' | 'land' | 'item' | 'start';
type PhysicsWorld = World;
const lerpAngle = (from: number, to: number, amount: number): number => {
  let difference = to - from;
  while (difference > Math.PI) difference -= Math.PI * 2;
  while (difference < -Math.PI) difference += Math.PI * 2;
  return from + difference * amount;
};

export class Vehicle {
  linearSpeed = 0;
  angularSpeed = 0;
  acceleration = 0;
  spherePos = new THREE.Vector3(3.5, 0.5, 5);
  sphereVel = new THREE.Vector3();
  modelVelocity = new THREE.Vector3();
  prevModelPos = new THREE.Vector3(3.5, 0, 5);
  container = new THREE.Group();
  /** Holds the model so drift yaw, spin-outs and air pitch never fight the physics heading. */
  readonly visual = new THREE.Group();
  rigidBody: RigidBody | null = null;
  physicsWorld: PhysicsWorld | null = null;
  bodyNode: THREE.Object3D | null = null;
  wheels: THREE.Object3D[] = [];
  wheelFL: THREE.Object3D | null = null;
  wheelFR: THREE.Object3D | null = null;
  wheelBL: THREE.Object3D | null = null;
  wheelBR: THREE.Object3D | null = null;
  inputX = 0;
  inputZ = 0;
  driftIntensity = 0;
  gear: Gear = 1;
  rpm = RPM_IDLE;
  engineLoad = 0;
  /** AI difficulty and rubber-banding multiplier on top speed. */
  speedScale = 1;
  offRoad = false;
  ground: (x: number, z: number) => number = () => GROUND_Y;
  onBoost: ((kind: BoostKind) => void) | null = null;
  respawnPoint: { position: [number, number, number]; heading: number };
  boost = 0;
  boostTime = 0;
  nitro = 0.4;
  nitroActive = false;
  drifting = false;
  driftDir = 0;
  driftCharge = 0;
  driftTier = 0;
  airborne = false;
  airTime = 0;
  spinTime = 0;
  shieldTime = 0;
  item: ItemKind | null = null;
  private shiftCooldown = 0;
  private wheelRadiusWorld = TIRE_RADIUS;
  private readonly forward = new THREE.Vector3();
  private readonly steeringPivots: THREE.Group[] = [];
  private flames: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>[] = [];
  private sparks: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  private shield: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> | null = null;
  private pulse = 0;

  constructor(spawn: [number, number, number] = [3.5, 0.5, 5], spawnAngle = 0) {
    this.respawnPoint = { position: [...spawn], heading: spawnAngle };
    this.spherePos.set(...spawn);
    this.prevModelPos.set(spawn[0], spawn[1] - 0.5, spawn[2]);
    this.container.rotation.y = spawnAngle;
    this.container.add(this.visual);
  }

  /** Attaches a model; calling again swaps the kart's look. */
  init(model: THREE.Object3D): THREE.Group {
    this.visual.clear();
    this.wheels = []; this.steeringPivots.length = 0; this.bodyNode = null;
    this.wheelFL = this.wheelFR = this.wheelBL = this.wheelBR = null;
    const vehicleModel = model.clone(true);
    this.visual.add(vehicleModel);
    vehicleModel.traverse((child) => {
      const name = child.name.toLowerCase();
      if (name === 'body') this.bodyNode = child;
      if (name.includes('wheel')) {
        this.wheels.push(child);
        if (name.includes('front') && name.includes('left')) this.wheelFL = child;
        if (name.includes('front') && name.includes('right')) this.wheelFR = child;
        if (name.includes('back') && name.includes('left')) this.wheelBL = child;
        if (name.includes('back') && name.includes('right')) this.wheelBR = child;
      }
      if (child instanceof THREE.Mesh) { child.castShadow = true; child.receiveShadow = true; }
    });
    this.wheelRadiusWorld = TIRE_RADIUS * vehicleModel.scale.y;
    for (const wheel of [this.wheelFL, this.wheelFR] as Array<THREE.Object3D | null>) {
      if (!wheel?.parent) continue;
      const pivot = new THREE.Group();
      pivot.name = `${wheel.name}-steering`;
      pivot.position.copy(wheel.position);
      wheel.parent.add(pivot);
      pivot.add(wheel);
      wheel.position.set(0, 0, 0);
      this.steeringPivots.push(pivot);
    }
    this.addDetails();
    this.addEffects(vehicleModel);
    return this.container;
  }

  private addDetails(): void {
    if (!this.bodyNode || this.wheels.length !== 4) return;
    const dark = new THREE.MeshStandardMaterial({ color: 0x202631, roughness: 0.75 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x11151b, roughness: 0.95 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xe9e4d5, metalness: 0.25, roughness: 0.5 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xffc63c, roughness: 0.55 });
    const red = new THREE.MeshStandardMaterial({ color: 0xe52d34, emissive: 0x9b0710, emissiveIntensity: 0.5, roughness: 0.4 });
    const part = (parent: THREE.Object3D, name: string, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name; mesh.position.set(x, y, z); mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    part(this.bodyNode, 'rear-bumper', new THREE.BoxGeometry(1.48, 0.2, 0.18), dark, 0, 0.25, -1.43);
    part(this.bodyNode, 'rear-wing', new THREE.BoxGeometry(1.56, 0.15, 0.38), dark, 0, 1.33, -1.34);
    const support = new THREE.BoxGeometry(0.1, 0.44, 0.12);
    const lamp = new THREE.BoxGeometry(0.3, 0.17, 0.06);
    for (const side of [-1, 1]) {
      part(this.bodyNode, `wing-support-${side}`, support, dark, side * 0.52, 1.04, -1.3);
      part(this.bodyNode, `tail-lamp-${side}`, lamp, red, side * 0.57, 0.61, -1.43);
      part(this.bodyNode, `wing-tip-${side}`, new THREE.BoxGeometry(0.1, 0.26, 0.42), yellow, side * 0.76, 1.34, -1.34);
    }
    const tire = new THREE.CylinderGeometry(TIRE_RADIUS, TIRE_RADIUS, 0.45, 12);
    const hub = new THREE.CylinderGeometry(0.17, 0.17, 0.025, 12);
    const cap = new THREE.CylinderGeometry(0.075, 0.075, 0.03, 12);
    for (const wheel of this.wheels) {
      const side = wheel.name.includes('left') ? 1 : -1;
      part(wheel, 'tire', tire, rubber, side * 0.16, 0, 0).rotation.z = Math.PI / 2;
      part(wheel, 'hub', hub, rim, side * 0.4, 0, 0).rotation.z = Math.PI / 2;
      part(wheel, 'hub-cap', cap, yellow, side * 0.43, 0, 0).rotation.z = Math.PI / 2;
    }
  }

  /** Exhaust flames, drift-charge sparks and the shield bubble; all additive so bloom makes them glow. */
  private addEffects(model: THREE.Object3D): void {
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.isEmpty() ? new THREE.Vector3(0.8, 0.6, 1.4) : bounds.getSize(new THREE.Vector3());
    const back = bounds.isEmpty() ? -0.7 : bounds.min.z;
    const glow = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const flame = new THREE.ConeGeometry(0.11, 0.7, 10, 1, true);
    flame.translate(0, -0.35, 0);
    this.flames = [-1, 1].map((side) => {
      const mesh = new THREE.Mesh(flame, glow(0xff8a2a));
      mesh.name = 'boost-flame'; mesh.rotation.x = Math.PI / 2; mesh.position.set(side * size.x * 0.22, size.y * 0.32, back);
      this.visual.add(mesh);
      return mesh;
    });
    const spark = new THREE.SphereGeometry(0.16, 10, 8);
    this.sparks = [-1, 1].map((side) => {
      const mesh = new THREE.Mesh(spark, glow(TIER_COLORS[0]));
      mesh.name = 'drift-spark'; mesh.position.set(side * size.x * 0.48, 0.12, back + size.z * 0.15);
      this.visual.add(mesh);
      return mesh;
    });
    this.shield = new THREE.Mesh(new THREE.SphereGeometry(Math.max(size.x, size.z) * 0.7, 20, 14), glow(0x7fe6ff));
    this.shield.name = 'shield-bubble'; this.shield.position.y = size.y * 0.45; this.shield.visible = false;
    this.visual.add(this.shield);
  }

  applyBoost(power: number, duration: number, kind: BoostKind): void {
    // Chained boosts stack past the previous one, so skilled driving keeps climbing.
    this.boost = this.boostTime > 0 ? Math.min(MAX_BOOST, Math.max(this.boost, power) + 0.35) : power;
    this.boostTime = Math.max(this.boostTime, duration);
    this.linearSpeed = Math.max(this.linearSpeed, BASE_TOP_SPEED * this.speedScale * 0.9);
    if (this.rigidBody && this.physicsWorld) {
      const velocity = this.rigidBody.motionProperties.linearVelocity;
      this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
      rigidBody.setLinearVelocity(this.physicsWorld, this.rigidBody, [velocity[0] + this.forward.x * power * 3, velocity[1], velocity[2] + this.forward.z * power * 3]);
    }
    this.onBoost?.(kind);
  }

  spinOut(duration: number): boolean {
    if (this.shieldTime > 0) { this.shieldTime = 0; return false; }
    this.spinTime = duration; this.drifting = false; this.driftCharge = 0; this.driftTier = 0; this.boost = 0; this.boostTime = 0;
    return true;
  }

  update(delta: number, input: DriveInput): void {
    const stunned = this.spinTime > 0;
    const steerInput = stunned ? 0 : input.x;
    const throttle = stunned ? 0 : input.z;
    this.inputX = steerInput; this.inputZ = throttle;
    this.spinTime = Math.max(0, this.spinTime - delta);
    this.shieldTime = Math.max(0, this.shieldTime - delta);
    this.updateAir(delta);
    this.updateDrift(delta, steerInput, input.drift === true);

    this.boostTime = Math.max(0, this.boostTime - delta);
    if (this.boostTime === 0) this.boost = 0;
    this.nitroActive = input.nitro === true && this.nitro > 0 && !stunned;
    if (this.nitroActive) {
      this.nitro = Math.max(0, this.nitro - delta * 0.33);
      this.boost = Math.max(this.boost, 1.1); this.boostTime = Math.max(this.boostTime, 0.08);
    }

    const top = BASE_TOP_SPEED * this.speedScale * (this.offRoad && this.boost === 0 ? 0.55 : 1) * (this.drifting ? 0.97 : 1);
    if (this.boost > 0) this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, top + this.boost, delta * 4);
    else if (throttle < 0 && this.linearSpeed > 0.01) this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, 0, delta * 5);
    else if (throttle === 0) this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, 0, delta * (stunned ? 4 : 0.6));
    else {
      const target = throttle > 0 ? throttle * top : throttle * top * 0.35;
      this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, target, delta * (this.linearSpeed > target ? 1.2 : 1.1));
    }

    const steer = this.drifting ? this.driftDir * (0.5 + 0.45 * THREE.MathUtils.clamp(steerInput * this.driftDir, -1, 1)) : steerInput;
    const direction = Math.sign(this.linearSpeed) || Math.sign(throttle) || 1;
    const grip = THREE.MathUtils.clamp(Math.abs(this.linearSpeed) / (BASE_TOP_SPEED * 0.25), 0.15, 1);
    const highSpeed = 1 - 0.18 * THREE.MathUtils.clamp((this.linearSpeed - BASE_TOP_SPEED) / BASE_TOP_SPEED, 0, 1);
    const turnRate = TURN_RATE * (this.drifting ? 1.25 : 1) * (this.airborne ? 0.4 : 1) * highSpeed;
    this.angularSpeed = THREE.MathUtils.lerp(this.angularSpeed, -steer * grip * turnRate * direction, delta * (this.drifting ? 5 : 6));
    this.container.rotateY(this.angularSpeed * delta);

    if (this.rigidBody && this.physicsWorld) {
      if (!this.airborne) {
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.container.quaternion).setY(0).normalize();
        const angular = this.rigidBody.motionProperties.angularVelocity;
        const drive = this.linearSpeed * 100 * delta;
        rigidBody.setAngularVelocity(this.physicsWorld, this.rigidBody, [angular[0] + right.x * drive, angular[1], angular[2] + right.z * drive]);
      }
      this.spherePos.set(...this.rigidBody.position);
      this.sphereVel.set(...this.rigidBody.motionProperties.linearVelocity);
      if (this.spherePos.y < -10) this.reset();
    }
    this.acceleration = THREE.MathUtils.lerp(this.acceleration, this.linearSpeed + 0.25 * this.linearSpeed * Math.abs(this.linearSpeed), delta);
    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);
    this.modelVelocity.subVectors(this.container.position, this.prevModelPos).divideScalar(Math.max(delta, 0.001)); this.prevModelPos.copy(this.container.position);
    this.updateVisuals(delta);
    // Use road speed for shifts; cap free revs when the car is held against an obstacle.
    const wheelSpeed = this.linearSpeed * 8.85 * AUDIO_SPEED_SCALE;
    const roadSpeed = this.rigidBody && this.physicsWorld ? this.sphereVel.dot(this.forward) * AUDIO_SPEED_SCALE : wheelSpeed;
    const revSpeed = THREE.MathUtils.clamp(wheelSpeed, roadSpeed - 1.2, roadSpeed + 1.2);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - delta);
    if (this.shiftCooldown === 0 || Math.abs(roadSpeed) < 0.25) {
      const nextGear = automaticGear(this.gear, roadSpeed, throttle);
      if (nextGear !== this.gear) { this.gear = nextGear; this.shiftCooldown = SHIFT_DWELL; }
    }
    this.rpm = engineRpm(this.gear, revSpeed, throttle);
    this.engineLoad = Math.max(0, this.gear === -1 ? -throttle : throttle) * (this.shiftCooldown > SHIFT_DWELL - 0.18 ? 0.2 : 1);
  }

  private updateAir(delta: number): void {
    if (!this.rigidBody) { this.airborne = false; return; }
    const airborne = this.spherePos.y - 0.5 - this.ground(this.spherePos.x, this.spherePos.z) > 0.3;
    if (!airborne && this.airborne && this.airTime > 0.45 && this.spinTime === 0) {
      this.nitro = Math.min(1, this.nitro + 0.1);
      this.applyBoost(1, 0.6, 'land');
    }
    this.airTime = airborne ? this.airTime + delta : 0;
    this.airborne = airborne;
  }

  private updateDrift(delta: number, steer: number, held: boolean): void {
    if (!this.drifting) {
      if (!held || Math.abs(steer) < 0.3 || this.linearSpeed < BASE_TOP_SPEED * 0.3 || this.airborne || this.spinTime > 0) return;
      this.drifting = true; this.driftDir = Math.sign(steer); this.driftCharge = 0; this.driftTier = 0;
      if (this.rigidBody && this.physicsWorld) {
        const velocity = this.rigidBody.motionProperties.linearVelocity;
        rigidBody.setLinearVelocity(this.physicsWorld, this.rigidBody, [velocity[0], velocity[1] + 2.6, velocity[2]]);
      }
      return;
    }
    if (held && this.linearSpeed >= BASE_TOP_SPEED * 0.2 && this.spinTime === 0) {
      this.driftCharge += delta * (0.55 + 0.6 * THREE.MathUtils.clamp(steer * this.driftDir, 0, 1));
      this.driftTier = DRIFT_TIERS.filter((seconds) => this.driftCharge >= seconds).length;
      return;
    }
    const tier = this.spinTime === 0 ? this.driftTier : 0;
    this.drifting = false; this.driftCharge = 0; this.driftTier = 0;
    if (tier > 0) {
      this.nitro = Math.min(1, this.nitro + 0.12 * tier);
      const [power, seconds] = DRIFT_BOOSTS[tier - 1];
      this.applyBoost(power, seconds, `drift${tier}` as BoostKind);
    }
  }

  respawnAt(position: [number, number, number], heading: number): void {
    if (this.rigidBody && this.physicsWorld) {
      rigidBody.setPosition(this.physicsWorld, this.rigidBody, position, false);
      rigidBody.setLinearVelocity(this.physicsWorld, this.rigidBody, [0, 0, 0]); rigidBody.setAngularVelocity(this.physicsWorld, this.rigidBody, [0, 0, 0]);
    }
    this.spherePos.set(...position); this.sphereVel.set(0, 0, 0); this.linearSpeed = 0; this.angularSpeed = 0; this.acceleration = 0;
    this.container.rotation.set(0, heading, 0); this.visual.rotation.set(0, 0, 0);
    this.container.position.set(position[0], position[1] - 0.5, position[2]);
    this.prevModelPos.copy(this.container.position);
    this.modelVelocity.set(0, 0, 0);
    this.wheels.forEach((wheel) => { wheel.rotation.x = 0; });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = 0; });
    this.gear = 1; this.rpm = RPM_IDLE; this.engineLoad = 0; this.shiftCooldown = 0;
    this.drifting = false; this.driftCharge = 0; this.driftTier = 0; this.boost = 0; this.boostTime = 0;
    this.spinTime = 0; this.airborne = false; this.airTime = 0;
  }

  reset(): void { this.respawnAt(this.respawnPoint.position, this.respawnPoint.heading); }

  private updateVisuals(delta: number): void {
    if (this.bodyNode) {
      this.bodyNode.rotation.x = lerpAngle(this.bodyNode.rotation.x, -(this.linearSpeed - this.acceleration) / 10, delta * 10);
      this.bodyNode.rotation.z = lerpAngle(this.bodyNode.rotation.z, -(this.inputX / 8) * Math.min(this.linearSpeed, BASE_TOP_SPEED) / 1.5, delta * 5);
      this.bodyNode.position.y = THREE.MathUtils.lerp(this.bodyNode.position.y, 0.3, delta * 5);
    }
    if (this.spinTime > 0) this.visual.rotation.y += delta * 13;
    else this.visual.rotation.y = lerpAngle(this.visual.rotation.y, this.drifting ? -this.driftDir * 0.38 : 0, delta * 8);
    const horizontal = Math.max(Math.hypot(this.sphereVel.x, this.sphereVel.z), 1);
    this.visual.rotation.x = lerpAngle(this.visual.rotation.x, THREE.MathUtils.clamp(-Math.atan2(this.sphereVel.y, horizontal) * 0.8, -0.5, 0.5), delta * 8);
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
    const spin = this.modelVelocity.dot(this.forward) * delta / this.wheelRadiusWorld;
    this.wheels.forEach((wheel) => { wheel.rotation.x = (wheel.rotation.x + spin) % (Math.PI * 2); });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = lerpAngle(pivot.rotation.y, -this.inputX / 1.5, delta * 10); });
    const speed = this.modelVelocity.length();
    const sidewaysSpeed = Math.abs(this.modelVelocity.x * this.forward.z - this.modelVelocity.z * this.forward.x);
    this.driftIntensity = this.drifting ? 1.4 : speed > 2 ? Math.min(2, sidewaysSpeed / speed * 2) : 0;

    this.pulse += delta;
    const flicker = 0.85 + Math.sin(this.pulse * 60) * 0.15;
    const flameSize = this.boost > 0 ? 0.6 + this.boost * 0.45 : 0;
    for (const flame of this.flames) {
      flame.material.opacity = THREE.MathUtils.lerp(flame.material.opacity, this.boost > 0 ? 0.95 : 0, delta * 12);
      flame.scale.set(1, Math.max(0.01, flameSize * flicker), 1);
      flame.material.color.setHex(this.nitroActive ? 0x5fd7ff : 0xff8a2a);
    }
    for (const spark of this.sparks) {
      const active = this.drifting && this.driftTier > 0;
      spark.material.opacity = active ? 0.65 + Math.sin(this.pulse * 30) * 0.3 : 0;
      if (active) spark.material.color.setHex(TIER_COLORS[this.driftTier - 1]);
      spark.scale.setScalar(0.7 + this.driftTier * 0.3);
    }
    if (this.shield) {
      this.shield.visible = this.shieldTime > 0;
      this.shield.material.opacity = 0.22 + Math.sin(this.pulse * 6) * 0.06 * (this.shieldTime < 1.5 ? 3 : 1);
    }
  }
}
