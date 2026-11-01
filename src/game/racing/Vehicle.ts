import * as THREE from 'three';
import { rigidBody, type RigidBody, type World } from 'crashcat';
import { automaticGear, engineRpm, RPM_IDLE, type Gear } from './Transmission';

export const MAX_SPEED = 1.5;
const SHIFT_DWELL = 0.7;
const TIRE_RADIUS = 0.355;
export type DriveInput = { x: number; z: number; touchActive: boolean };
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
  private shiftCooldown = 0;
  private wheelRadiusWorld = TIRE_RADIUS;
  private readonly forward = new THREE.Vector3();
  private readonly steeringPivots: THREE.Group[] = [];

  constructor(private readonly spawn: [number, number, number] = [3.5, 0.5, 5], private readonly spawnAngle = 0) {
    this.spherePos.set(...spawn);
    this.prevModelPos.set(spawn[0], spawn[1] - 0.5, spawn[2]);
    this.container.rotation.y = spawnAngle;
  }

  init(model: THREE.Object3D): THREE.Group {
    const vehicleModel = model.clone(true);
    this.container.add(vehicleModel);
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
    for (const wheel of [this.wheelFL, this.wheelFR]) {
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

  update(delta: number, input: DriveInput): void {
    this.inputX = input.x; this.inputZ = input.z;
    const direction = Math.sign(this.linearSpeed) || Math.sign(input.z) || 1;
    const grip = THREE.MathUtils.clamp(Math.abs(this.linearSpeed), 0.2, 1);
    this.angularSpeed = THREE.MathUtils.lerp(this.angularSpeed, -input.x * grip * 4 * direction, delta * 4);
    this.container.rotateY(this.angularSpeed * delta);
    if (input.z < 0 && this.linearSpeed > 0.01) this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, 0, delta * 8);
    else this.linearSpeed = THREE.MathUtils.lerp(this.linearSpeed, input.z < 0 ? input.z / 2 : input.z * MAX_SPEED, delta * (input.z < 0 ? 2 : 0.5));
    this.linearSpeed *= Math.max(0, 1 - delta * 0.03);
    if (this.rigidBody && this.physicsWorld) {
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.container.quaternion).setY(0).normalize();
      const angular = this.rigidBody.motionProperties.angularVelocity;
      const drive = this.linearSpeed * 100 * delta;
      rigidBody.setAngularVelocity(this.physicsWorld, this.rigidBody, [angular[0] + right.x * drive, angular[1], angular[2] + right.z * drive]);
      this.spherePos.set(...this.rigidBody.position);
      this.sphereVel.set(...this.rigidBody.motionProperties.linearVelocity);
      if (this.spherePos.y < -10) this.reset();
    }
    this.acceleration = THREE.MathUtils.lerp(this.acceleration, this.linearSpeed + 0.25 * this.linearSpeed * Math.abs(this.linearSpeed), delta);
    this.container.position.set(this.spherePos.x, this.spherePos.y - 0.5, this.spherePos.z);
    this.modelVelocity.subVectors(this.container.position, this.prevModelPos).divideScalar(Math.max(delta, 0.001)); this.prevModelPos.copy(this.container.position);
    this.updateVisuals(delta);
    // Use road speed for shifts; cap free revs when the car is held against an obstacle.
    const wheelSpeed = this.linearSpeed * 8.85;
    const roadSpeed = this.rigidBody && this.physicsWorld ? this.sphereVel.dot(this.forward) : wheelSpeed;
    const revSpeed = THREE.MathUtils.clamp(wheelSpeed, roadSpeed - 1.2, roadSpeed + 1.2);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - delta);
    if (this.shiftCooldown === 0 || Math.abs(roadSpeed) < 0.25) {
      const nextGear = automaticGear(this.gear, roadSpeed, input.z);
      if (nextGear !== this.gear) { this.gear = nextGear; this.shiftCooldown = SHIFT_DWELL; }
    }
    this.rpm = engineRpm(this.gear, revSpeed, input.z);
    this.engineLoad = Math.max(0, this.gear === -1 ? -input.z : input.z) * (this.shiftCooldown > SHIFT_DWELL - 0.18 ? 0.2 : 1);
  }

  private reset(): void {
    if (!this.rigidBody || !this.physicsWorld) return;
    rigidBody.setPosition(this.physicsWorld, this.rigidBody, this.spawn, false);
    rigidBody.setLinearVelocity(this.physicsWorld, this.rigidBody, [0, 0, 0]); rigidBody.setAngularVelocity(this.physicsWorld, this.rigidBody, [0, 0, 0]);
    this.spherePos.set(...this.spawn); this.sphereVel.set(0, 0, 0); this.linearSpeed = 0; this.angularSpeed = 0; this.acceleration = 0; this.container.rotation.set(0, this.spawnAngle, 0);
    this.prevModelPos.set(this.spawn[0], this.spawn[1] - 0.5, this.spawn[2]);
    this.modelVelocity.set(0, 0, 0);
    this.wheels.forEach((wheel) => { wheel.rotation.x = 0; });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = 0; });
    this.gear = 1; this.rpm = RPM_IDLE; this.engineLoad = 0; this.shiftCooldown = 0;
  }

  private updateVisuals(delta: number): void {
    if (this.bodyNode) {
      this.bodyNode.rotation.x = lerpAngle(this.bodyNode.rotation.x, -(this.linearSpeed - this.acceleration) / 6, delta * 10);
      this.bodyNode.rotation.z = lerpAngle(this.bodyNode.rotation.z, -(this.inputX / 5) * this.linearSpeed, delta * 5);
      this.bodyNode.position.y = THREE.MathUtils.lerp(this.bodyNode.position.y, 0.3, delta * 5);
    }
    this.forward.set(0, 0, 1).applyQuaternion(this.container.quaternion);
    const spin = this.modelVelocity.dot(this.forward) * delta / this.wheelRadiusWorld;
    this.wheels.forEach((wheel) => { wheel.rotation.x = (wheel.rotation.x + spin) % (Math.PI * 2); });
    this.steeringPivots.forEach((pivot) => { pivot.rotation.y = lerpAngle(pivot.rotation.y, -this.inputX / 1.5, delta * 10); });
    const speed = this.modelVelocity.length();
    const sidewaysSpeed = Math.abs(this.modelVelocity.x * this.forward.z - this.modelVelocity.z * this.forward.x);
    this.driftIntensity = speed > 2 ? Math.min(2, sidewaysSpeed / speed * 2) : 0;
  }
}
