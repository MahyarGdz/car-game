import * as THREE from 'three';
import {
  castShape, createAllCastShapeCollector, createDefaultCastShapeSettings, filter, MotionType, rigidBody, ShapeType,
  type RigidBody, type World,
} from 'crashcat';
import { automaticGear, engineRpm, RPM_IDLE, type Gear } from './Transmission';
import { GROUND_Y } from './TrackPath';
import { DEFAULT_KART_ID, type KartId } from './KartRoster';
import { VehicleSuspension } from './VehicleSuspension';

/** Pace is expressed in drive units; the rigid body travels in metres per second. */
export const BASE_TOP_SPEED = 2.12;
export const MAX_BOOST = 3.1;
const BOOST_DRIVE_SCALE = 0.26;
const MAX_BOOST_DRIVE = 0.65;
const NITRO_BOOST_DRIVE = 0.57;
const ROAD_SPEED_PER_DRIVE_UNIT = 10.45;
/** Includes headroom above the flat-road boost pace for scoring checks. */
export const MAX_PLAYER_SPEED = 42;
export const SPEEDWAY_MAX_PLAYER_SPEED = 100;
/** Includes scoring headroom above the Coastal Pass speed governor. */
export const COAST_MAX_PLAYER_SPEED = 50;
const FOREST_PACE = 1.24;
const SPEEDWAY_PACE = 3.08;
const SPEEDWAY_BOOST = 2.2;
const COAST_PACE = 1.635;
const COAST_BOOST = 1.22;
const COAST_PACE_LIMIT = 45.9;
const LOW_GEAR_PULL = 0.22;
const NITRO_DRAIN = 0.24;
const NITRO_MIN_FORWARD_SPEED = 1.25;
const DRIFT_ENTRY_SPEED = 6;
const DRIFT_EXIT_SPEED = 3;
const GROUND_CLEARANCE = 0.15;
const SHIFT_DWELL = 0.8;
const TIRE_RADIUS = 0.355;
const WHEEL_SPEED_PER_DRIVE_UNIT = ROAD_SPEED_PER_DRIVE_UNIT;
const REVERSE_ENTRY_SPEED = 0.55;
const BRAKE_DECELERATION = 14;
const FRONT_AXLE_DISTANCE = 1.05;
const REAR_AXLE_DISTANCE = 0.93;
const WHEELBASE = FRONT_AXLE_DISTANCE + REAR_AXLE_DISTANCE;
const YAW_INERTIA_PER_MASS = 1.02;
const STATIC_FRONT_LOAD = 0.48;
const MAX_LOAD_SHIFT = 0.14;
const BODY_CENTER_HEIGHT = 0.22;
const MAX_TIRE_LATERAL_ACCELERATION = 20;
const CONTACT_BLEND_TIME = 0.08;
const CONTACT_CORRECTION_TIME = 0.1;
const MAX_CONTACT_CORRECTION = 0.18;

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
type CoursePace = 'forest' | 'coast' | 'speedway';
type KartContact = { deltaVx: number; deltaVz: number; yawImpulse: number; separationX: number; separationZ: number };
type PhysicsWorld = World;
const contactCast = createAllCastShapeCollector();
const contactCastSettings = createDefaultCastShapeSettings();
const contactFilter = filter.createEmpty();
contactFilter.bodyFilter = body => body.motionType === MotionType.STATIC && !body.sensor;
const lerpAngle = (from: number, to: number, amount: number): number => {
  let difference = to - from;
  while (difference > Math.PI) difference -= Math.PI * 2;
  while (difference < -Math.PI) difference += Math.PI * 2;
  return from + difference * amount;
};

export class Vehicle {
  linearSpeed = 0;
  angularSpeed = 0;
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
  /** Steered wheel heading in radians, positive toward the vehicle's local +x. */
  get steeringAngle(): number { return this.wheelAngle; }
  /** Normalized shift in tire load, positive under braking. */
  get longitudinalLoad(): number { return this.loadShift / MAX_LOAD_SHIFT; }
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
  private coursePace: CoursePace = 'forest';
  private nitroPressure = 0;
  private driveBonus = 0;
  private recoveringFromBoost = false;
  private driftBlend = 0;
  private brakePressure = 0;
  private surfaceGrip = 1;
  private wheelAngle = 0;
  private loadShift = 0;
  private readonly previousPlanarVelocity = new THREE.Vector2();
  private hasVelocitySample = false;
  private readonly contactVelocity = new THREE.Vector2();
  private readonly contactCorrection = new THREE.Vector2();
  private contactYaw = 0;
  private contactTime = 0;
  private correctionTime = 0;
  private wheelRadiusWorld = TIRE_RADIUS;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly steeringPivots: THREE.Group[] = [];
  private flames: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>[] = [];
  private sparks: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  private shield: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> | null = null;
  private pulse = 0;
  private readonly suspension = new VehicleSuspension();
  private bodyRestHeight = 0.3;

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
    this.setCoursePace(enabled ? 'speedway' : 'forest');
  }

  setCoursePace(course: CoursePace): void {
    this.coursePace = course;
  }

  private get speedway(): boolean {
    return this.coursePace === 'speedway';
  }

  private get paceMultiplier(): number {
    return this.coursePace === 'coast' ? COAST_PACE : this.speedway ? SPEEDWAY_PACE : FOREST_PACE;
  }

  private get boostMultiplier(): number {
    return this.coursePace === 'coast' ? COAST_BOOST : this.speedway ? SPEEDWAY_BOOST : 1;
  }

  private get topSpeed(): number {
    return KART_TUNING[this.kartId].topSpeed * this.paceMultiplier;
  }

  private get boostLimit(): number {
    return MAX_BOOST_DRIVE * this.boostMultiplier;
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
    this.bodyRestHeight = this.bodyNode ? (this.bodyNode as THREE.Object3D).position.y : 0.3;
    this.suspension.reset();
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

  applyKartContact({ deltaVx, deltaVz, yawImpulse, separationX, separationZ }: KartContact, impactSpeed = Math.hypot(deltaVx, deltaVz) * 2): void {
    const body = this.rigidBody;
    const world = this.physicsWorld;
    if (!body || !world) return;

    const weight = THREE.MathUtils.smoothstep(impactSpeed, 5, 16);
    if (weight < 1) {
      const { x, z } = this.forward;
      const [vx, , vz] = body.motionProperties.linearVelocity;
      const roadSpeed = vx * x + vz * z;
      const sideLimit = THREE.MathUtils.lerp(1.35, 4, weight);
      const sideways = THREE.MathUtils.clamp(deltaVx * z - deltaVz * x, -sideLimit, sideLimit);
      const forward = Math.max(deltaVx * x + deltaVz * z, -Math.max(0, roadSpeed) - 0.35 - weight * 1.25);
      deltaVx = forward * x + sideways * z;
      deltaVz = forward * z - sideways * x;
      yawImpulse *= THREE.MathUtils.lerp(0.65, 1, weight);
    }

    if (impactSpeed >= 22 && Math.hypot(deltaVx, deltaVz) >= 10) {
      // A hard bumper hit must change momentum before the next physics step.
      this.addRollingVelocity(world, body, deltaVx, deltaVz);
      this.angularSpeed += yawImpulse;
    } else {
      this.contactVelocity.x += deltaVx;
      this.contactVelocity.y += deltaVz;
      this.contactYaw = THREE.MathUtils.clamp(this.contactYaw + yawImpulse, -0.75, 0.75);
      if (this.contactTime === 0) this.contactTime = CONTACT_BLEND_TIME;
    }
    if (separationX !== 0 || separationZ !== 0) {
      this.contactCorrection.x += separationX;
      this.contactCorrection.y += separationZ;
      this.contactCorrection.clampLength(0, MAX_CONTACT_CORRECTION);
      if (this.correctionTime === 0) this.correctionTime = CONTACT_CORRECTION_TIME;
    }
  }

  private updateKartContact(world: PhysicsWorld, body: RigidBody, delta: number): void {
    const impulsePart = this.contactTime > delta ? delta / this.contactTime : 1;
    this.addRollingVelocity(world, body, this.contactVelocity.x * impulsePart, this.contactVelocity.y * impulsePart);
    this.angularSpeed += this.contactYaw * impulsePart;
    this.contactVelocity.multiplyScalar(1 - impulsePart);
    this.contactYaw *= 1 - impulsePart;
    this.contactTime = Math.max(0, this.contactTime - delta);

    if (this.contactCorrection.lengthSq() === 0) { this.correctionTime = 0; return; }
    const correctionPart = this.correctionTime > delta ? delta / this.correctionTime : 1;
    const dx = this.contactCorrection.x * correctionPart;
    const dz = this.contactCorrection.y * correctionPart;
    this.contactCorrection.multiplyScalar(1 - correctionPart);
    this.correctionTime = Math.max(0, this.correctionTime - delta);

    const [x, y, z] = body.position;
    const distance = Math.hypot(dx, dz);
    const dy = this.airborne ? 0 : this.ground(x + dx, z + dz) - this.ground(x, z);
    if (Math.abs(dy) > distance * 0.34 + 0.025) return;
    filter.setFromBody(contactFilter, world.settings.layers, body);
    contactCast.reset();
    castShape(world, contactCast, contactCastSettings, body.shape, [x, y + 0.015, z], body.quaternion, [1, 1, 1], [dx, dy, dz], contactFilter);
    let fraction = 1;
    for (const hit of contactCast.hits) {
      const [nx, ny, nz] = hit.normal;
      if (Math.abs(ny) > 0.55 || nx * dx + nz * dz >= -0.0001) continue;
      fraction = Math.min(fraction, Math.max(0, hit.fraction - 0.008 / distance));
    }
    if (fraction === 0) return;

    rigidBody.setPosition(world, body, [x + dx * fraction, y + dy * fraction, z + dz * fraction], true);
    // This small overlapping-body correction is not tire slip or actual wheel travel.
    this.prevModelPos.x += dx * fraction;
    this.prevModelPos.y += dy * fraction;
    this.prevModelPos.z += dz * fraction;
  }

  spinOut(duration: number): boolean {
    if (this.shieldTime > 0) { this.shieldTime = 0; return false; }
    this.spinTime = duration; this.drifting = false; this.driftDir = 0; this.driftCharge = 0; this.driftTier = 0;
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
    if (body && world) this.updateKartContact(world, body, delta);
    if (body) this.spherePos.set(...body.position);
    this.updateAir(delta);
    if (body) this.sphereVel.set(...body.motionProperties.linearVelocity);
    const roadSpeed = body ? this.sphereVel.dot(this.forward) : this.linearSpeed * WHEEL_SPEED_PER_DRIVE_UNIT;
    const planarSpeed = body ? Math.hypot(this.sphereVel.x, this.sphereVel.z) : Math.abs(roadSpeed);
    const braking = this.inputZ < 0 && roadSpeed > REVERSE_ENTRY_SPEED;
    this.updateDrift(delta, roadSpeed, planarSpeed, input.drift === true);
    this.driftBlend = THREE.MathUtils.damp(this.driftBlend, this.drifting ? 1 : 0, this.drifting ? 13 : 11, delta);
    this.brakePressure = THREE.MathUtils.damp(this.brakePressure, braking ? Math.min(-this.inputZ, 1) : 0, 20, delta);
    this.surfaceGrip = THREE.MathUtils.damp(this.surfaceGrip, this.offRoad ? 0.6 : 1, 14, delta);
    this.sampleAxleLoad(delta, body !== null && !this.airborne);
    this.updateSteering(delta, roadSpeed, planarSpeed);
    if (stunned || this.inputZ < 0) this.cancelBoost();
    else this.updateNitro(delta, input.nitro === true, roadSpeed);
    this.updateMotor(delta, stunned, braking, roadSpeed);

    if (body && world) {
      if (!this.airborne && !stunned) this.applyAxleForces(world, body, delta, roadSpeed, planarSpeed);
      else {
        this.angularSpeed = THREE.MathUtils.damp(this.angularSpeed, 0, this.airborne ? 1.5 : 6, delta);
      }
    } else {
      this.angularSpeed = THREE.MathUtils.damp(this.angularSpeed, roadSpeed * Math.tan(this.wheelAngle) / WHEELBASE, 6, delta);
    }
    this.container.rotateY(this.angularSpeed * delta);
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);

    if (body && world) {
      // Drive the sphere through torque so surface contact and momentum determine its actual travel.
      this.right.set(this.forward.z, 0, -this.forward.x);
      if (this.coursePace === 'coast') this.limitCoastSpeed(world, body, delta);
      const angular = body.motionProperties.angularVelocity;
      const drive = (this.linearSpeed - this.boostDrag(roadSpeed)) * 100 * delta;
      rigidBody.setAngularVelocity(world, body, [angular[0] + this.right.x * drive, angular[1], angular[2] + this.right.z * drive]);
      if (this.spherePos.y < -10) { this.reset(); return; }
    }
    this.spinTime = Math.max(0, this.spinTime - delta);
    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);
    this.modelVelocity.subVectors(this.container.position, this.prevModelPos).divideScalar(Math.max(delta, 0.001)); this.prevModelPos.copy(this.container.position);
    this.updateVisuals(delta);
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
    const turning = THREE.MathUtils.lerp(1 - 0.35 * Math.abs(this.inputX), 0.52, this.driftBlend);
    const targetPressure = cost > 0 ? spent / cost * turning : 0;
    this.nitroPressure = THREE.MathUtils.damp(this.nitroPressure, targetPressure, this.nitroActive ? 17 : 14, delta);
    if (!this.nitroActive && this.nitroPressure < 0.02) this.nitroPressure = 0;
    this.driveBonus = Math.min(this.boostLimit, (this.boost * BOOST_DRIVE_SCALE + this.nitroPressure * NITRO_BOOST_DRIVE) * this.boostMultiplier);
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

  private sampleAxleLoad(delta: number, grounded: boolean): void {
    const longitudinal = this.hasVelocitySample && grounded
      ? ((this.sphereVel.x - this.previousPlanarVelocity.x) * this.forward.x
        + (this.sphereVel.z - this.previousPlanarVelocity.y) * this.forward.z) / Math.max(delta, 0.001)
      : 0;
    const transfer = -longitudinal * BODY_CENTER_HEIGHT / (WHEELBASE * 9.81);
    this.loadShift = THREE.MathUtils.damp(this.loadShift, THREE.MathUtils.clamp(transfer, -MAX_LOAD_SHIFT, MAX_LOAD_SHIFT), 9, delta);
    this.previousPlanarVelocity.set(this.sphereVel.x, this.sphereVel.z);
    this.hasVelocitySample = grounded;
  }

  private updateSteering(delta: number, roadSpeed: number, planarSpeed: number): void {
    const corneringAcceleration = 28 + 29 * this.driftBlend;
    const baseLimit = Math.min(0.58, Math.atan(WHEELBASE * corneringAcceleration / Math.max(4, planarSpeed ** 2)));
    const lateralSpeed = this.sphereVel.x * this.forward.z - this.sphereVel.z * this.forward.x;
    const slideAngle = Math.atan2(lateralSpeed, Math.max(3, Math.abs(roadSpeed)));
    const counterWeight = this.inputX * slideAngle < 0 ? this.driftBlend : 0;
    const counterLimit = Math.min(0.68, Math.max(baseLimit, Math.abs(slideAngle) + 0.21));
    const limit = THREE.MathUtils.lerp(baseLimit, counterLimit, counterWeight);
    const driftSteer = this.inputX + (this.driftDir - this.inputX) * this.driftBlend * (1 - counterWeight) * 0.13;
    const heading = -driftSteer * limit * KART_TUNING[this.kartId].steering;
    const response = Math.abs(this.inputX) > 0.01 ? 15 + 8 * counterWeight : 10;
    this.wheelAngle = THREE.MathUtils.damp(this.wheelAngle, heading, response, delta);
  }

  private applyAxleForces(world: PhysicsWorld, body: RigidBody, delta: number, roadSpeed: number, planarSpeed: number): void {
    const { x, z } = this.forward;
    const lateralSpeed = this.sphereVel.x * z - this.sphereVel.z * x;
    const speed = Math.max(3, Math.abs(roadSpeed));
    const direction = Math.abs(roadSpeed) > REVERSE_ENTRY_SPEED ? Math.sign(roadSpeed) : Math.sign(this.inputZ) || 1;
    const tireMotion = THREE.MathUtils.smoothstep(planarSpeed, 0.12, 2.6);
    const frontLoad = STATIC_FRONT_LOAD + this.loadShift;
    const rearLoad = 1 - frontLoad;
    const highSpeedBrake = this.speedway ? THREE.MathUtils.smoothstep(roadSpeed, 18, 60) * 12
      : this.coursePace === 'coast' ? THREE.MathUtils.smoothstep(roadSpeed, 13, 38) * 8
        : THREE.MathUtils.smoothstep(roadSpeed, 17, 29) * 4;
    const brakeCapacity = (BRAKE_DECELERATION + highSpeedBrake) * this.surfaceGrip;
    const demand = Math.min(Math.max(0, roadSpeed) / Math.max(delta, 0.001), this.brakePressure * brakeCapacity * (1 - 0.35 * this.driftBlend));
    const brakeBias = THREE.MathUtils.lerp(frontLoad, 0.63 + this.loadShift * 0.65, 0.65);
    const frontBrake = Math.min(demand * brakeBias, brakeCapacity * frontLoad * 1.24);
    const rearBrake = Math.min(demand - frontBrake, brakeCapacity * rearLoad);
    const frontBrakeUse = Math.min(0.95, 0.7 * frontBrake / (frontLoad * brakeCapacity));
    const rearBrakeUse = Math.min(0.95, 0.7 * rearBrake / (rearLoad * brakeCapacity));

    // The rear loses grip progressively on power, with a larger effect during intentional drifts.
    const throttle = Math.max(0, Math.min(1, this.inputZ));
    const rearDriveUse = throttle * (0.23 + 0.47 * this.driftBlend + 0.10 * this.nitroPressure);
    const frontCapacity = Math.sqrt(1 - frontBrakeUse ** 2);
    const rearCapacity = Math.sqrt(Math.max(0.12, 1 - rearBrakeUse ** 2 - rearDriveUse ** 2));
    const slideAngle = Math.abs(Math.atan2(lateralSpeed, speed));
    const antiSpin = THREE.MathUtils.smoothstep(slideAngle, 0.6, 1.04);
    const counterSteer = THREE.MathUtils.smoothstep(this.wheelAngle * Math.sign(lateralSpeed), 0, 0.35);
    const rearGrip = 1 - 0.76 * this.driftBlend * (1 - 0.8 * antiSpin) * (1 - 0.72 * counterSteer);
    const tireLimit = MAX_TIRE_LATERAL_ACCELERATION * this.surfaceGrip * tireMotion;

    const frontSlip = Math.atan2(lateralSpeed + this.angularSpeed * FRONT_AXLE_DISTANCE, speed) - this.wheelAngle * direction;
    const rearSlip = Math.atan2(lateralSpeed - this.angularSpeed * REAR_AXLE_DISTANCE, speed);
    const frontTireForce = -Math.tanh(frontSlip * 8.2) * tireLimit * frontLoad * frontCapacity;
    const rearSideForce = -Math.tanh(rearSlip * 9.8) * tireLimit * rearLoad * rearCapacity * rearGrip;
    const sinSteer = Math.sin(this.wheelAngle);
    const cosSteer = Math.cos(this.wheelAngle);
    const frontSideForce = frontTireForce * cosSteer - frontBrake * sinSteer;
    const forwardForce = -frontTireForce * sinSteer - frontBrake * cosSteer - rearBrake;
    const lateralForce = frontSideForce + rearSideForce;

    // Axle lever arms generate yaw. The bounded tire forces add to existing momentum and impact yaw.
    const yawAcceleration = (frontSideForce * FRONT_AXLE_DISTANCE - rearSideForce * REAR_AXLE_DISTANCE) / YAW_INERTIA_PER_MASS;
    this.angularSpeed = (this.angularSpeed + yawAcceleration * delta) * Math.exp(-(0.85 + 7 * (1 - tireMotion)) * delta);
    this.addRollingVelocity(world, body, (x * forwardForce + z * lateralForce) * delta, (z * forwardForce - x * lateralForce) * delta);
  }

  private limitCoastSpeed(world: PhysicsWorld, body: RigidBody, delta: number): void {
    const speed = Math.hypot(this.sphereVel.x, this.sphereVel.z);
    const gearedPace = (this.topSpeed * this.speedScale + this.driveBonus) * ROAD_SPEED_PER_DRIVE_UNIT;
    const limit = Math.min(COAST_PACE_LIMIT, gearedPace);
    if (speed <= limit) return;
    // Ease downhill overspeed along the travel direction without resetting or redirecting momentum.
    const deceleration = Math.min(20, (speed - limit) * 4);
    const drag = Math.min(1, deceleration * delta / speed);
    this.addRollingVelocity(world, body, -this.sphereVel.x * drag, -this.sphereVel.z * drag);
  }

  private updateMotor(delta: number, stunned: boolean, braking: boolean, roadSpeed: number): void {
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
      // Bring the motor back up sooner after a launch or bend, then taper into its sustained gearing.
      const speedFraction = roadSpeed / Math.max(1, top * ROAD_SPEED_PER_DRIVE_UNIT);
      const pull = 1 + LOW_GEAR_PULL * (1 - THREE.MathUtils.smoothstep(speedFraction, 0.44, 0.84));
      const response = this.offRoad || this.linearSpeed > top ? 1.6 : throttle > 0 ? tune.acceleration * pull : 0.5;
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
    const airborne = this.spherePos.y - 0.5 - this.ground(this.spherePos.x, this.spherePos.z) > GROUND_CLEARANCE;
    if (!airborne && this.airborne && this.airTime > 0.45 && this.spinTime === 0 && !this.offRoad) {
      this.nitro = Math.min(1, this.nitro + 0.1);
      this.applyBoost(1, 0.6, 'land');
    }
    this.airTime = airborne ? this.airTime + delta : 0;
    this.airborne = airborne;
  }

  private updateDrift(delta: number, roadSpeed: number, planarSpeed: number, held: boolean): void {
    const steer = this.inputX;
    if (!this.drifting) {
      if (!held || Math.abs(steer) < 0.3 || roadSpeed < DRIFT_ENTRY_SPEED || this.airborne || this.spinTime > 0 || this.offRoad) return;
      this.drifting = true; this.driftDir = Math.sign(steer); this.driftCharge = 0; this.driftTier = 0;
      return;
    }
    if (held && planarSpeed >= DRIFT_EXIT_SPEED && roadSpeed > -REVERSE_ENTRY_SPEED && this.spinTime === 0 && !this.offRoad) {
      if (!this.airborne && Math.abs(steer) >= 0.18) {
        const lateralSpeed = this.sphereVel.x * this.forward.z - this.sphereVel.z * this.forward.x;
        const rearSlipSpeed = Math.abs(lateralSpeed - this.angularSpeed * REAR_AXLE_DISTANCE);
        this.driftCharge = Math.min(DRIFT_TIERS[2], this.driftCharge + delta * THREE.MathUtils.clamp(rearSlipSpeed / 2.15, 0, 1.25));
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
    this.spherePos.set(...position); this.sphereVel.set(0, 0, 0); this.linearSpeed = 0; this.angularSpeed = 0;
    this.container.rotation.set(0, heading, 0); this.visual.rotation.set(0, 0, 0);
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
    this.container.position.set(position[0], position[1] - 0.5, position[2]);
    this.prevModelPos.copy(this.container.position);
    this.modelVelocity.set(0, 0, 0);
    if (this.bodyNode) {
      this.bodyNode.rotation.x = 0;
      this.bodyNode.rotation.z = 0;
      this.bodyNode.position.y = this.bodyRestHeight;
    }
    this.suspension.reset();
    this.wheels.forEach((wheel) => { wheel.rotation.x = 0; });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = 0; });
    this.gear = 1; this.rpm = RPM_IDLE; this.engineLoad = 0; this.shiftCooldown = 0;
    this.cancelBoost();
    this.drifting = false; this.driftDir = 0; this.driftCharge = 0; this.driftTier = 0;
    this.driftBlend = 0; this.driftIntensity = 0; this.brakePressure = 0; this.surfaceGrip = 1;
    this.contactVelocity.set(0, 0); this.contactCorrection.set(0, 0);
    this.contactYaw = this.contactTime = this.correctionTime = 0;
    this.wheelAngle = this.loadShift = 0;
    this.hasVelocitySample = false;
    this.spinTime = 0; this.airborne = false; this.airTime = 0;
  }

  reset(): void { this.respawnAt(this.respawnPoint.position, this.respawnPoint.heading); }

  private updateVisuals(delta: number): void {
    const velocity = this.rigidBody ? this.sphereVel : this.modelVelocity;
    const suspension = this.suspension.update(delta, velocity.x, velocity.z, this.forward.x, this.forward.z, this.airborne);
    if (this.bodyNode) {
      this.bodyNode.rotation.x = suspension.pitch;
      this.bodyNode.rotation.z = suspension.roll;
      this.bodyNode.position.y = this.bodyRestHeight + suspension.heave;
    }
    if (this.spinTime > 0) this.visual.rotation.y += delta * 13;
    else this.visual.rotation.y = lerpAngle(this.visual.rotation.y, 0, delta * 8);
    const horizontal = Math.max(Math.hypot(this.sphereVel.x, this.sphereVel.z), 1);
    const airPitch = this.airborne ? THREE.MathUtils.clamp(-Math.atan2(this.sphereVel.y, horizontal) * 0.6, -0.4, 0.4) : 0;
    this.visual.rotation.x = lerpAngle(this.visual.rotation.x, airPitch, delta * 6);
    const spin = this.modelVelocity.dot(this.forward) * delta / this.wheelRadiusWorld;
    this.wheels.forEach((wheel) => { wheel.rotation.x = (wheel.rotation.x + spin) % (Math.PI * 2); });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = this.steeringAngle; });
    const speed = this.modelVelocity.length();
    const sidewaysSpeed = Math.abs(this.modelVelocity.x * this.forward.z - this.modelVelocity.z * this.forward.x);
    this.driftIntensity = !this.airborne && speed > 2 ? Math.min(2, sidewaysSpeed / speed * THREE.MathUtils.lerp(2, 3.4, this.driftBlend)) : 0;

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
