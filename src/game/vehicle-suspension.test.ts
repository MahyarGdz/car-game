import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { addBroadphaseLayer, addObjectLayer, createWorld, createWorldSettings, registerAll, rigidBody } from 'crashcat';
import { createSphereBody } from './racing/Physics';
import { VehicleSuspension } from './racing/VehicleSuspension';
import { createKartModel } from './racing/KartModel';
import { Vehicle } from './racing/Vehicle';

const dt = 1 / 60;

test('measured acceleration and braking produce opposite progressive pitch and settle at constant speed', () => {
  const suspension = new VehicleSuspension();
  suspension.update(dt, 0, 0, 0, 1, false);
  let pose = suspension.update(dt, 0, 8 * dt, 0, 1, false);
  assert.ok(pose.pitch < 0 && pose.pitch > -0.02, 'Response grows rather than jumps');
  for (let i = 2; i <= 60; i++) pose = suspension.update(dt, 0, 8 * i * dt, 0, 1, false);
  assert.ok(pose.pitch < -0.025 && pose.pitch >= -0.085);
  for (let i = 1; i <= 90; i++) pose = suspension.update(dt, 0, 8, 0, 1, false);
  assert.ok(Math.abs(pose.pitch) < 0.001 && Math.abs(pose.heave) < 0.001);
  for (let i = 1; i <= 30; i++) pose = suspension.update(dt, 0, 8 - 12 * i * dt, 0, 1, false);
  assert.ok(pose.pitch > 0.03 && pose.pitch <= 0.085, 'Braking loads the nose');
});

test('lateral load follows actual velocity change, settles smoothly, and is reduced in the air', () => {
  const ground = new VehicleSuspension(), air = new VehicleSuspension();
  ground.update(dt, 0, 15, 0, 1, false); air.update(dt, 0, 15, 0, 1, true);
  let g = ground.update(dt, 0, 15, 0, 1, false), a = air.update(dt, 0, 15, 0, 1, true);
  for (let i = 1; i <= 45; i++) {
    g = ground.update(dt, i * dt * 10, 15, 0, 1, false);
    a = air.update(dt, i * dt * 10, 15, 0, 1, true);
  }
  assert.ok(g.roll > 0.03 && g.roll <= 0.09);
  assert.ok(a.roll > 0 && a.roll < g.roll * 0.4);
  for (let i = 0; i < 100; i++) g = ground.update(dt, 7.5, 15, 0, 1, false);
  assert.ok(Math.abs(g.roll) < 0.001);
});

test('hard velocity impacts create bounded recoil that decays and resets without a respawn jolt', () => {
  const suspension = new VehicleSuspension();
  suspension.update(dt, 0, 30, 0, 1, false);
  let peak = 0, pose = suspension.update(dt, 0, 0, 0, 1, false);
  for (let i = 0; i < 120; i++) {
    pose = suspension.update(dt, 0, 0, 0, 1, false);
    peak = Math.max(peak, pose.pitch);
    assert.ok(Math.abs(pose.pitch) <= 0.085 && Math.abs(pose.roll) <= 0.09 && Math.abs(pose.heave) <= 0.024);
  }
  assert.ok(peak > 0.01, `impact peak ${peak}`);
  assert.ok(Math.abs(pose.pitch) < 0.001);
  suspension.reset();
  pose = suspension.update(dt, 0, 30, 0, 1, false);
  assert.deepEqual(pose, { pitch: 0, roll: 0, heave: 0 });
});

test('response remains close across fixed step rates', () => {
  const drive = (fps: number) => {
    const suspension = new VehicleSuspension();
    suspension.update(1 / fps, 0, 0, 0, 1, false);
    let pose = { pitch: 0, roll: 0, heave: 0 };
    for (let i = 1; i <= fps; i++) pose = suspension.update(1 / fps, 5 * i / fps, 8 * i / fps, 0, 1, false);
    return pose;
  };
  const reference = drive(60);
  for (const fps of [30, 120]) {
    const other = drive(fps);
    assert.ok(Math.abs(reference.pitch - other.pitch) < 0.002);
    assert.ok(Math.abs(reference.roll - other.roll) < 0.002);
  }
});

test('visual body resets without altering wheel steering pivots or rigid heading', () => {
  const kart = new Vehicle(); kart.init(createKartModel());
  const forward = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 60; i++) {
    kart.spherePos.z += i * 0.001;
    kart.update(dt, { x: 0.4, z: 1, touchActive: false });
  }
  assert.ok(Math.abs(kart.bodyNode!.rotation.x) > 0.001);
  kart.respawnAt([3, 0.5, 7], Math.PI / 2);
  assert.equal(kart.bodyNode!.rotation.x, 0);
  assert.equal(kart.bodyNode!.rotation.z, 0);
  assert.equal(kart.bodyNode!.position.y, 0.3);
  assert.equal(kart.wheelFL!.parent!.rotation.y, 0);
  assert.ok(forward.applyQuaternion(kart.container.quaternion).distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-8);
});

test('a real kart-contact velocity impulse drives visible body recoil', () => {
  registerAll();
  const settings = createWorldSettings();
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: moving });
  const kart = new Vehicle(); kart.init(createKartModel());
  kart.rigidBody = createSphereBody(world, [3.5, 0.5, 5]); kart.physicsWorld = world;
  rigidBody.setLinearVelocity(world, kart.rigidBody, [0, 0, 20]);
  kart.update(dt, { x: 0, z: 0, touchActive: false });
  kart.applyKartContact({ deltaVx: 0, deltaVz: -15, yawImpulse: 0, separationX: 0, separationZ: 0 }, 30);
  let peak = 0;
  for (let i = 0; i < 30; i++) {
    kart.update(dt, { x: 0, z: 0, touchActive: false });
    peak = Math.max(peak, kart.bodyNode!.rotation.x);
  }
  assert.ok(peak > 0.01 && peak <= 0.085, `visual recoil ${peak}`);
});

test('changing heading without a velocity change does not invent suspension load', () => {
  const suspension = new VehicleSuspension();
  suspension.update(dt, 0, 20, 0, 1, false);
  let pose = { pitch: 0, roll: 0, heave: 0 };
  for (let i = 1; i <= 60; i++) {
    const angle = i * 0.02;
    pose = suspension.update(dt, 0, 20, Math.sin(angle), Math.cos(angle), false);
  }
  assert.deepEqual(pose, { pitch: 0, roll: 0, heave: 0 });
});
