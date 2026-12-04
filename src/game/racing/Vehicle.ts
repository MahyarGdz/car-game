import * as THREE from 'three';
import { rigidBody, ShapeType, type RigidBody, type World } from 'crashcat';
import { automaticGear, engineRpm, RPM_IDLE, type Gear } from './Transmission';
import { GROUND_Y } from './TrackPath';
import { DEFAULT_KART_ID, type KartId } from './KartRoster';

/** Pace is expressed in drive units; the rigid body travels in metres per second. */
export const BASE_TOP_SPEED = 2.12;
export const MAX_BOOST = 3.1;
const BOOST_DRIVE_SCALE = 0.26;
const MAX_BOOST_DRIVE = 0.65;
const NITRO_BOOST_DRIVE = 0.57;
const ROAD_SPEED_PER_DRIVE_UNIT = 10.45;
/** Includes headroom above the flat-road boost pace for scoring checks. */
export const MAX_PLAYER_SPEED = 36;
export const SPEEDWAY_MAX_PLAYER_SPEED = 100;
const SPEEDWAY_PACE = 2.8;
const SPEEDWAY_BOOST = 2.2;
const NITRO_DRAIN = 0.24;
const NITRO_MIN_FORWARD_SPEED = 1.25;
const HOP_SPEED = 1.5;
const DRIFT_ENTRY_SPEED = 6;
const DRIFT_EXIT_SPEED = 3;
const GROUND_CLEARANCE = 0.15;
const SHIFT_DWELL = 0.7;
const TIRE_RADIUS = 0.355;
const WHEEL_SPEED_PER_DRIVE_UNIT = ROAD_SPEED_PER_DRIVE_UNIT;
const REVERSE_ENTRY_SPEED = 0.55;
const BRAKE_DECELERATION = 14;
const MAX_LATERAL_ACCELERATION = 18;

const KART_TUNING: Record<KartId, { topSpeed: number; acceleration: number; steering: number }> = {
  pine: { topSpeed: BASE_TOP_SPEED, acceleration: 0.58, steering: 1 },
  ember: { topSpeed: 2.38, acceleration: 0.54, steering: 0.92 },
  glacier: { topSpeed: 2.02, acceleration: 0.67, steering: 1.06 },
};
/** Seconds of drift charge needed for each mini-turbo tier, and the boost it pays [power, seconds]. */
export const DRIFT_TIERS = [0.35, 0.85, 1.5] as const;
const DRIFT_BOOSTS: ReadonlyArray<readonly [number, number]> = [[0.9, 0.7], [1.3, 1], [1.8, 1.4]];
export const TIER_COLORS = [0x4fc3ff, 0xffa23a, 0xd66bff] as const;
export type DriveInput = { x: number; z: number; touchActive: boolean; drift?: boolean; nitro?: boolean };
export type ItemKind = 'turbo' | 'shield' | 'oil' | 'zap';
export type BoostKind = 'drift1' | 'drift2' | 'drift3' | 'pad' | 'land' | 'item' | 'start';
type KartContact = { deltaVx: number; deltaVz: number; yawImpulse: number; separationX: number; separationZ: number };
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
  get nitroThrust(): number { return this.nitroPressure; }
  get boostIntensity(): number { return this.driveBonus / this.boostLimit; }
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
  private kartId: KartId = DEFAULT_KART_ID;
  private speedway = false;
  private nitroPressure = 0;
  private driveBonus = 0;
  private recoveringFromBoost = false;
  private driftHeld = false;
  private hopTime = 0;
  private wheelRadiusWorld = TIRE_RADIUS;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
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
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
    this.container.add(this.visual);
  }

  /** Applies a kart's drive tune. Called before the race starts. */
  setKart(id: KartId): void {
    this.kartId = id;
  }

  /** Enables the high-speed setup for a circuit built for faster driving. */
  setSpeedway(enabled: boolean): void {
    this.speedway = enabled;
  }

  private get topSpeed(): number {
    return KART_TUNING[this.kartId].topSpeed * (this.speedway ? SPEEDWAY_PACE : 1);
  }

  private get boostLimit(): number {
    return MAX_BOOST_DRIVE * (this.speedway ? SPEEDWAY_BOOST : 1);
  }

  /** Attaches a model; calling again swaps the kart's look. */
  init(model: THREE.Object3D): THREE.Group {
    this.visual.clear();
    this.wheels = []; this.steeringPivots.length = 0; this.bodyNode = null;
    this.wheelFL = this.wheelFR = this.wheelBL = this.wheelBR = null;
    const vehicleModel = model.clone(true);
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
    if (vehicleModel.userData.hasIntegratedBodywork !== true) this.addDetails();
    // Sample the model in visual-local coordinates even when the kart is far
    // from spawn or rotated while the player changes their selection.
    this.addEffects(vehicleModel);
    this.visual.add(vehicleModel);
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
    this.boost = Math.min(MAX_BOOST, this.boostTime > 0 ? Math.max(this.boost, power) + 0.55 : power);
    this.boostTime = Math.max(this.boostTime, duration);
    this.onBoost?.(kind);
  }

  applyKartContact({ deltaVx, deltaVz, yawImpulse, separationX, separationZ }: KartContact): void {
    const body = this.rigidBody;
    const world = this.physicsWorld;
    if (!body || !world) return;

    if (separationX !== 0 || separationZ !== 0) {
      const [x, y, z] = body.position;
      rigidBody.setPosition(world, body, [x + separationX, y, z + separationZ], true);
      this.spherePos.set(...body.position);
      this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);
      // Separate overlapping bodies without reading the correction as wheel speed or tire slip.
      this.prevModelPos.x += separationX;
      this.prevModelPos.z += separationZ;
    }
    this.addRollingVelocity(world, body, deltaVx, deltaVz);
    // The rolling body has no steering heading. The normal steering response damps this yaw over time.
    this.angularSpeed += yawImpulse;
  }

  spinOut(duration: number): boolean {
    if (this.shieldTime > 0) { this.shieldTime = 0; return false; }
    this.spinTime = duration; this.drifting = false; this.driftCharge = 0; this.driftTier = 0;
    this.cancelBoost();
    return true;
  }

  update(delta: number, input: DriveInput): void {
    const stunned = this.spinTime > 0;
    this.inputX = stunned ? 0 : input.x;
    this.inputZ = stunned ? 0 : input.z;
    this.shieldTime = Math.max(0, this.shieldTime - delta);
    this.boostTime = Math.max(0, this.boostTime - delta);
    if (this.boostTime === 0) this.boost = 0;

    const body = this.rigidBody;
    const world = this.physicsWorld;
    if (body) this.spherePos.set(...body.position);
    this.updateAir(delta);
    if (body) this.sphereVel.set(...body.motionProperties.linearVelocity);
    const roadSpeed = body ? this.sphereVel.dot(this.forward) : this.linearSpeed * WHEEL_SPEED_PER_DRIVE_UNIT;
    const planarSpeed = body ? Math.hypot(this.sphereVel.x, this.sphereVel.z) : Math.abs(roadSpeed);
    const braking = this.inputZ < 0 && roadSpeed > REVERSE_ENTRY_SPEED;
    const driftHeld = input.drift === true;
    this.updateDrift(delta, roadSpeed, driftHeld);
    const hop = driftHeld && !this.driftHeld && !stunned && !this.airborne && roadSpeed >= DRIFT_ENTRY_SPEED;
    this.driftHeld = driftHeld;
    if (body && world && hop) {
      this.airborne = true;
      this.hopTime = 0.13;
    }
    if (stunned || this.inputZ < 0) this.cancelBoost();
    else this.updateNitro(delta, input.nitro === true, roadSpeed);
    this.updateHeading(delta, roadSpeed, planarSpeed);
    this.updateMotor(delta, stunned, braking);

    if (body && world) {
      // Drive the sphere through torque so surface contact and momentum determine its actual travel.
      this.right.set(1, 0, 0).applyQuaternion(this.container.quaternion).setY(0).normalize();
      if (!this.airborne && !stunned) this.applyTireGrip(world, body, delta, braking);
      const angular = body.motionProperties.angularVelocity;
      const drive = (this.linearSpeed - this.boostDrag(roadSpeed)) * 100 * delta;
      rigidBody.setAngularVelocity(world, body, [angular[0] + this.right.x * drive, angular[1], angular[2] + this.right.z * drive]);
      if (hop) {
        rigidBody.setLinearVelocity(world, body, [this.sphereVel.x, HOP_SPEED, this.sphereVel.z]);
        this.sphereVel.y = HOP_SPEED;
      }
      if (this.spherePos.y < -10) { this.reset(); return; }
    }
    const suspensionSpeed = this.linearSpeed / (this.speedway ? SPEEDWAY_PACE : 1);
    this.acceleration = THREE.MathUtils.lerp(this.acceleration, suspensionSpeed + 0.25 * suspensionSpeed * Math.abs(suspensionSpeed), delta);
    this.spinTime = Math.max(0, this.spinTime - delta);
    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);
    this.modelVelocity.subVectors(this.container.position, this.prevModelPos).divideScalar(Math.max(delta, 0.001)); this.prevModelPos.copy(this.container.position);
    this.updateVisuals(delta, suspensionSpeed);
    this.updateTransmission(delta, this.driveBonus > 0);
  }

  private cancelBoost(): void {
    this.boost = 0;
    this.boostTime = 0;
    this.nitroActive = false;
    this.nitroPressure = 0;
    this.driveBonus = 0;
    this.recoveringFromBoost = false;
  }

  private updateNitro(delta: number, held: boolean, roadSpeed: number): void {
    const cost = delta * NITRO_DRAIN;
    const canFire = held && this.inputZ > 0 && this.linearSpeed > 0 && roadSpeed >= NITRO_MIN_FORWARD_SPEED && !this.offRoad && !this.airborne;
    const spent = canFire ? Math.min(this.nitro, cost) : 0;
    this.nitro -= spent;
    this.nitroActive = spent > 0;
    const turning = this.drifting ? 0.52 : 1 - 0.35 * Math.abs(this.inputX);
    const targetPressure = cost > 0 ? spent / cost * turning : 0;
    this.nitroPressure = THREE.MathUtils.damp(this.nitroPressure, targetPressure, this.nitroActive ? 17 : 14, delta);
    if (!this.nitroActive && this.nitroPressure < 0.02) this.nitroPressure = 0;
    const boostScale = this.speedway ? SPEEDWAY_BOOST : 1;
    this.driveBonus = Math.min(this.boostLimit, (this.boost * BOOST_DRIVE_SCALE + this.nitroPressure * NITRO_BOOST_DRIVE) * boostScale);
    if (this.driveBonus > 0) this.recoveringFromBoost = true;
  }

  private boostDrag(roadSpeed: number): number {
    if (!this.recoveringFromBoost || this.airborne) return 0;
    // Let rolling momentum run down after the burst without carrying its top speed into the next bend.
    const pace = (this.topSpeed * this.speedScale + this.driveBonus) * ROAD_SPEED_PER_DRIVE_UNIT * (this.offRoad ? 0.6 : 1);
    const overspeed = Math.max(0, roadSpeed - pace - 0.35);
    if (this.driveBonus === 0 && overspeed === 0) this.recoveringFromBoost = false;
    return Math.min(this.speedway ? 1.8 : 0.65, overspeed * 0.19);
  }

  private addRollingVelocity(world: PhysicsWorld, body: RigidBody, deltaVx: number, deltaVz: number): void {
    if (deltaVx === 0 && deltaVz === 0) return;
    rigidBody.addLinearVelocity(world, body, [deltaVx, 0, deltaVz]);
    if (body.shape.type === ShapeType.SPHERE) {
      // Match chassis speed and rolling speed so the ground doesn't immediately undo the adjustment.
      rigidBody.addAngularVelocity(world, body, [deltaVz / body.shape.radius, 0, -deltaVx / body.shape.radius]);
    }
    this.sphereVel.set(...body.motionProperties.linearVelocity);
  }

  private applyTireGrip(world: PhysicsWorld, body: RigidBody, delta: number, braking: boolean): void {
    const roadSpeed = this.sphereVel.dot(this.forward);
    const lateralSpeed = this.sphereVel.dot(this.right);
    const surfaceGrip = this.offRoad ? 0.6 : 1;
    const brakePressure = braking ? Math.abs(this.inputZ) : 0;
    const speedwayBrake = this.speedway ? THREE.MathUtils.smoothstep(roadSpeed, 18, 60) * 10 : 0;
    const brakeForce = (BRAKE_DECELERATION + speedwayBrake) * surfaceGrip * (this.drifting ? 0.65 : 1);
    const forwardChange = -Math.min(Math.max(0, roadSpeed), brakePressure * brakeForce * delta);

    const lateralLimit = MAX_LATERAL_ACCELERATION * surfaceGrip * (this.drifting ? 0.25 : 1) * (1 - 0.2 * brakePressure) * delta;
    const lateralRate = this.drifting ? 1.6 : 5;
    const lateralChange = THREE.MathUtils.clamp(-lateralSpeed * (1 - Math.exp(-lateralRate * delta)), -lateralLimit, lateralLimit);
    this.addRollingVelocity(world, body, this.forward.x * forwardChange + this.right.x * lateralChange,
      this.forward.z * forwardChange + this.right.z * lateralChange);
  }

  private updateHeading(delta: number, roadSpeed: number, planarSpeed: number): void {
    const direction = Math.abs(roadSpeed) > REVERSE_ENTRY_SPEED ? Math.sign(roadSpeed) : Math.sign(this.inputZ) || Math.sign(this.linearSpeed) || 1;
    const tune = KART_TUNING[this.kartId];
    const movingGrip = THREE.MathUtils.smoothstep(planarSpeed, 0.15, 8);
    const highSpeedSteer = this.speedway
      ? 1 - 0.8 * THREE.MathUtils.smoothstep(planarSpeed, 15, 62)
      : 1 - 0.34 * THREE.MathUtils.smoothstep(planarSpeed, 10, 26);
    const steer = this.drifting ? this.driftDir * 0.22 + this.inputX * 0.78 : this.inputX;
    let targetYaw = -steer * movingGrip * highSpeedSteer * 3.5 * tune.steering * direction;
    if (this.drifting) {
      targetYaw *= 1.18;
      const lateral = this.sphereVel.x * this.forward.z - this.sphereVel.z * this.forward.x;
      const slipAngle = Math.atan2(lateral, roadSpeed);
      // Limit turning farther away from the kart's movement, while preserving countersteer.
      if (targetYaw * slipAngle < 0) targetYaw *= 1 - THREE.MathUtils.smoothstep(Math.abs(slipAngle), 0.35, 0.9);
    }
    this.angularSpeed = THREE.MathUtils.damp(this.angularSpeed, targetYaw, 4, delta);
    this.container.rotateY(this.angularSpeed * delta);
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
  }

  private updateMotor(delta: number, stunned: boolean, braking: boolean): void {
    const throttle = this.inputZ;
    const surfacePace = this.offRoad ? 0.6 : 1;
    const tune = KART_TUNING[this.kartId];
    const top = this.topSpeed * this.speedScale * surfacePace;
    if (stunned || braking) {
      this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, 0, delta * 8);
    } else if (throttle < 0) {
      this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, throttle / 2, delta * 2);
    } else if (this.driveBonus > 0) {
      this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, top + this.driveBonus * surfacePace, delta * 2.8);
    } else {
      const response = this.offRoad || this.linearSpeed > top ? 1.6 : throttle > 0 ? tune.acceleration : 0.5;
      this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, throttle * top, delta * response);
    }
    this.linearSpeed *= Math.max(0, 1 - delta * 0.03);
  }

  private updateTransmission(delta: number, boosting: boolean): void {
    // Road speed selects gears. Bound free revs even if the kart is held against a wall.
    const wheelSpeed = this.linearSpeed * WHEEL_SPEED_PER_DRIVE_UNIT;
    const roadSpeed = this.rigidBody && this.physicsWorld ? this.sphereVel.dot(this.forward) : wheelSpeed;
    const finalDrive = BASE_TOP_SPEED / this.topSpeed;
    const revSpeed = THREE.MathUtils.clamp(wheelSpeed, roadSpeed - 1.2, roadSpeed + 1.2);
    const throttle = boosting ? Math.max(0.75, this.inputZ) : this.inputZ;
    this.shiftCooldown = Math.max(0, this.shiftCooldown - delta);
    if (this.shiftCooldown === 0 || Math.abs(roadSpeed) < REVERSE_ENTRY_SPEED) {
      const nextGear = automaticGear(this.gear, roadSpeed, throttle, finalDrive);
      if (nextGear !== this.gear) { this.gear = nextGear; this.shiftCooldown = SHIFT_DWELL; }
    }
    this.rpm = engineRpm(this.gear, revSpeed, throttle, finalDrive);
    this.engineLoad = Math.max(0, this.gear === -1 ? -throttle : throttle) * (this.shiftCooldown > SHIFT_DWELL - 0.18 ? 0.2 : 1);
  }

  private updateAir(delta: number): void {
    if (!this.rigidBody) { this.airborne = false; return; }
    this.hopTime = Math.max(0, this.hopTime - delta);
    const airborne = this.hopTime > 0 || this.spherePos.y - 0.5 - this.ground(this.spherePos.x, this.spherePos.z) > GROUND_CLEARANCE;
    if (!airborne && this.airborne && this.airTime > 0.45 && this.spinTime === 0 && !this.offRoad) {
      this.nitro = Math.min(1, this.nitro + 0.1);
      this.applyBoost(1, 0.6, 'land');
    }
    this.airTime = airborne ? this.airTime + delta : 0;
    this.airborne = airborne;
  }

  private updateDrift(delta: number, speed: number, held: boolean): void {
    const steer = this.inputX;
    if (!this.drifting) {
      if (!held || Math.abs(steer) < 0.3 || speed < DRIFT_ENTRY_SPEED || this.airborne || this.spinTime > 0 || this.offRoad) return;
      this.drifting = true; this.driftDir = Math.sign(steer); this.driftCharge = 0; this.driftTier = 0;
      return;
    }
    if (held && speed >= DRIFT_EXIT_SPEED && this.spinTime === 0 && !this.offRoad) {
      if (!this.airborne && Math.abs(steer) >= 0.18) {
        const slip = Math.abs(this.sphereVel.x * this.forward.z - this.sphereVel.z * this.forward.x);
        this.driftCharge = Math.min(DRIFT_TIERS[2], this.driftCharge + delta * THREE.MathUtils.clamp(slip / 2.6, 0, 1.25));
        const nextTier = DRIFT_TIERS[this.driftTier];
        if (nextTier !== undefined && this.driftCharge >= nextTier) this.driftTier += 1;
      }
      return;
    }
    const tier = !held && this.spinTime === 0 && !this.offRoad ? this.driftTier : 0;
    this.drifting = false; this.driftDir = 0; this.driftCharge = 0; this.driftTier = 0;
    if (tier > 0) {
      this.nitro = Math.min(1, this.nitro + 0.18 * tier);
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
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
    this.container.position.set(position[0], position[1] - 0.5, position[2]);
    this.prevModelPos.copy(this.container.position);
    this.modelVelocity.set(0, 0, 0);
    if (this.bodyNode) {
      this.bodyNode.rotation.x = 0;
      this.bodyNode.rotation.z = 0;
    }
    this.wheels.forEach((wheel) => { wheel.rotation.x = 0; });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = 0; });
    this.gear = 1; this.rpm = RPM_IDLE; this.engineLoad = 0; this.shiftCooldown = 0;
    this.cancelBoost();
    this.drifting = false; this.driftDir = 0; this.driftCharge = 0; this.driftTier = 0;
    this.driftHeld = false; this.hopTime = 0; this.driftIntensity = 0;
    this.spinTime = 0; this.airborne = false; this.airTime = 0;
  }

  reset(): void { this.respawnAt(this.respawnPoint.position, this.respawnPoint.heading); }

  private updateVisuals(delta: number, suspensionSpeed: number): void {
    if (this.bodyNode) {
      const pitch = THREE.MathUtils.clamp((this.acceleration - suspensionSpeed) / 6, -0.3, 0.3);
      const roll = THREE.MathUtils.clamp(-(this.inputX / 5) * suspensionSpeed, -0.33, 0.33);
      this.bodyNode.rotation.x = lerpAngle(this.bodyNode.rotation.x, pitch, delta * 10);
      this.bodyNode.rotation.z = lerpAngle(this.bodyNode.rotation.z, roll, delta * 5);
      this.bodyNode.position.y = THREE.MathUtils.lerp(this.bodyNode.position.y, 0.3, delta * 5);
    }
    if (this.spinTime > 0) this.visual.rotation.y += delta * 13;
    else this.visual.rotation.y = lerpAngle(this.visual.rotation.y, this.drifting ? -this.driftDir * 0.38 : 0, delta * 8);
    const horizontal = Math.max(Math.hypot(this.sphereVel.x, this.sphereVel.z), 1);
    const airPitch = this.airborne ? THREE.MathUtils.clamp(-Math.atan2(this.sphereVel.y, horizontal) * 0.6, -0.4, 0.4) : 0;
    this.visual.rotation.x = lerpAngle(this.visual.rotation.x, airPitch, delta * 6);
    const spin = this.modelVelocity.dot(this.forward) * delta / this.wheelRadiusWorld;
    this.wheels.forEach((wheel) => { wheel.rotation.x = (wheel.rotation.x + spin) % (Math.PI * 2); });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = lerpAngle(pivot.rotation.y, -this.inputX / 1.5, delta * 10); });
    const speed = this.modelVelocity.length();
    const sidewaysSpeed = Math.abs(this.modelVelocity.x * this.forward.z - this.modelVelocity.z * this.forward.x);
    this.driftIntensity = !this.airborne && speed > 2 ? Math.min(2, sidewaysSpeed / speed * (this.drifting ? 3.4 : 2)) : 0;

    this.pulse += delta;
    const flicker = 0.85 + Math.sin(this.pulse * 60) * 0.15;
    const intensity = this.boostIntensity;
    const flameSize = intensity > 0 ? 0.58 + intensity * 1.45 : 0;
    for (const flame of this.flames) {
      flame.material.opacity = THREE.MathUtils.lerp(flame.material.opacity, Math.min(0.95, intensity * 1.2), delta * 12);
      flame.scale.set(1, Math.max(0.01, flameSize * flicker), 1);
      flame.material.color.setHex(this.nitroThrust > 0 ? 0x5fd7ff : 0xff8a2a);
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
