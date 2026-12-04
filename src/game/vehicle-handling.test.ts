import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MotionType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings,
  enableCollision, registerAll, rigidBody, updateWorld,
} from 'crashcat';
import * as THREE from 'three';
import { createSphereBody } from './racing/Physics';
import { Vehicle, type DriveInput } from './racing/Vehicle';
import type { KartId } from './racing/KartRoster';

const step = 1 / 60;
const throttle = { x: 0, z: 1, touchActive: false };
registerAll();

function kartOnFlatRoad() {
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const ground = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, ground);
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: ground });
  const spawn: [number, number, number] = [3.5, 0.5, 5];
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [250, 0.01, 250] }),
    motionType: MotionType.STATIC, objectLayer: ground, position: [0, -0.125, 0], friction: 5, restitution: 0,
  });
  const kart = new Vehicle(spawn);
  kart.rigidBody = createSphereBody(world, spawn);
  kart.physicsWorld = world;
  return {
    kart,
    drive(frames: number, input: DriveInput) {
      for (let frame = 0; frame < frames; frame += 1) {
        updateWorld(world, undefined, step);
        kart.update(step, input);
      }
    },
  };
}

test('ordinary throttle builds pace progressively and brakes before reversing', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(60, throttle);
  assert.ok(kart.sphereVel.z > 4.2 && kart.sphereVel.z < 5);
  drive(540, throttle);
  assert.ok(kart.sphereVel.z > 21 && kart.sphereVel.z < 23);
  const brake = { ...throttle, z: -1 };
  drive(30, brake);
  assert.ok(kart.sphereVel.z > 12 && kart.sphereVel.z < 16);
  drive(90, brake);
  assert.ok(kart.sphereVel.z < -1);
});

test('regular steering changes the heading before momentum follows', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(135, throttle);
  drive(30, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < -1 && kart.container.rotation.y > -1.4);
  assert.ok(kart.sphereVel.z > 12.5 && kart.sphereVel.z < 14);
  assert.ok(kart.sphereVel.x < -2.7 && kart.sphereVel.x > -3.8);
});

test('kart contact separates the bodies and preserves the shove through grounded handling', () => {
  const struck = kartOnFlatRoad();
  const reference = kartOnFlatRoad();
  struck.drive(300, throttle);
  reference.drive(300, throttle);
  const { kart } = struck;
  const position = kart.spherePos.clone();
  const velocity = kart.sphereVel.clone();

  kart.applyKartContact({ deltaVx: 4, deltaVz: -7, yawImpulse: 1.75, separationX: 0.12, separationZ: -0.07 });
  assert.ok(Math.abs(kart.spherePos.x - position.x - 0.12) < 1e-6);
  assert.ok(Math.abs(kart.spherePos.z - position.z + 0.07) < 1e-6);
  assert.ok(Math.abs(kart.sphereVel.x - velocity.x - 4) < 1e-6);
  assert.ok(Math.abs(kart.sphereVel.z - velocity.z + 7) < 1e-6);
  assert.equal(kart.sphereVel.y, velocity.y);

  const steering = { ...throttle, x: 1 };
  struck.drive(1, steering);
  reference.drive(1, steering);
  assert.ok(kart.sphereVel.x - reference.kart.sphereVel.x > 3.7);
  assert.ok(kart.sphereVel.z - reference.kart.sphereVel.z < -6.5);
  assert.ok(kart.container.rotation.y - reference.kart.container.rotation.y > 0.025);
  assert.ok(Math.abs(kart.modelVelocity.x - kart.sphereVel.x) < 0.1);
});

test('a centered rear bump adds forward speed without steering the kart', () => {
  const struck = kartOnFlatRoad();
  const reference = kartOnFlatRoad();
  const coasting = { ...throttle, z: 0 };
  struck.drive(60, coasting);
  reference.drive(60, coasting);

  struck.kart.applyKartContact({ deltaVx: 0, deltaVz: 5, yawImpulse: 0, separationX: 0, separationZ: 0.12 });
  struck.drive(6, coasting);
  reference.drive(6, coasting);
  assert.ok(struck.kart.sphereVel.z - reference.kart.sphereVel.z > 3.5);
  assert.equal(struck.kart.container.rotation.y, 0);
});

test('a head-on Speedway impact can reverse travel and correct a late overlap', () => {
  const { kart, drive } = kartOnFlatRoad();
  kart.setSpeedway(true);
  drive(60, { ...throttle, z: 0 });
  const body = kart.rigidBody!;
  const world = kart.physicsWorld!;
  const start = kart.spherePos.z;
  rigidBody.setLinearVelocity(world, body, [0, 0, 83]);
  rigidBody.setAngularVelocity(world, body, [166, 0, 0]);

  kart.applyKartContact({ deltaVx: 0, deltaVz: -105, yawImpulse: 0, separationX: 0, separationZ: -3.5 });
  assert.ok(Math.abs(kart.spherePos.z - start + 3.5) < 1e-6);
  assert.ok(Math.abs(kart.sphereVel.z + 22) < 1e-6);

  drive(1, throttle);
  assert.ok(kart.sphereVel.z < -20);
  assert.ok(kart.spherePos.z < start - 3.8);
});

test('kart tunes use measured road speed for progressive gear changes and distinct pace', () => {
  const speeds = new Map<KartId, number>();
  for (const id of ['pine', 'ember', 'glacier'] as const) {
    const { kart, drive } = kartOnFlatRoad();
    kart.setKart(id);
    const shifts: Array<{ time: number; speed: number }> = [];
    let gear = kart.gear;
    for (let frame = 1; frame <= 600; frame += 1) {
      drive(1, throttle);
      if (kart.gear !== gear) {
        shifts.push({ time: frame / 60, speed: kart.sphereVel.z });
        gear = kart.gear;
      }
    }
    const pace = kart.sphereVel.z;
    speeds.set(id, pace);
    assert.equal(shifts.length, 4, `${id} reaches fifth without oscillating`);
    assert.ok(shifts[0].time > 1, `${id} holds first through launch`);
    for (let index = 1; index < shifts.length; index += 1) {
      assert.ok(shifts[index].time - shifts[index - 1].time >= 0.8, `${id} shifts remain spaced apart`);
    }
    assert.ok(shifts[3].speed / pace > 0.9 && shifts[3].speed < pace, `${id} selects fifth near cruise`);
    assert.ok(kart.rpm > 4800 && kart.rpm < 6500, `${id} cruise RPM is below the limiter`);
  }
  assert.ok(speeds.get('ember')! > speeds.get('pine')! + 1.5);
  assert.ok(speeds.get('pine')! > speeds.get('glacier')! + 0.5);
  assert.ok(speeds.get('ember')! < 27);
});

test('switching a kart keeps exhaust effects aligned with the model at any track position', () => {
  const model = new THREE.Group();
  model.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.6, 2), new THREE.MeshBasicMaterial()));
  const kart = new Vehicle();
  kart.container.position.set(123, 0, -89);
  kart.container.rotation.y = Math.PI / 3;
  kart.init(model);
  const flame = kart.visual.getObjectByName('boost-flame');
  assert.ok(flame);
  assert.ok(Math.abs(flame.position.x) < 1);
  assert.ok(flame.position.z < -0.5 && flame.position.z > -1.5);
  assert.ok(flame.position.y > 0 && flame.position.y < 1);
});

test('held steering drift charges a tier and pays turbo plus reserve on release', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(145, throttle);
  drive(75, { ...throttle, x: 0.65, drift: true });
  assert.ok(kart.drifting);
  assert.ok(kart.driftTier >= 1);
  const expectedFuel = Math.min(1, kart.nitro + 0.18 * kart.driftTier);
  assert.equal(kart.boostTime, 0);
  drive(1, throttle);
  assert.equal(kart.drifting, false);
  assert.ok(kart.boostTime > 0);
  assert.equal(kart.nitro, expectedFuel);
});

test('a short controlled drift pays the first turbo while remaining near the racing line', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(145, throttle);
  const startX = kart.spherePos.x;
  drive(30, { ...throttle, x: 1, drift: true });
  assert.ok(kart.driftTier >= 1);
  assert.ok(Math.abs(kart.spherePos.x - startX) < 1);
  const reserve = kart.nitro;
  drive(1, throttle);
  assert.ok(kart.boostTime > 0);
  assert.ok(kart.nitro > reserve);
});

test('nitro spools, drains its reserve, then tapers into the normal pace', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(600, throttle);
  drive(9, { ...throttle, nitro: true });
  assert.ok(kart.nitroThrust > 0.9 && kart.nitroThrust < 1);
  drive(85, { ...throttle, nitro: true });
  assert.ok(kart.sphereVel.z > 26 && kart.sphereVel.z < 29);
  drive(6, { ...throttle, nitro: true });
  assert.ok(kart.nitro < 1e-8);
  drive(1, throttle);
  assert.ok(kart.nitroThrust > 0);
  drive(18, throttle);
  assert.equal(kart.nitroThrust, 0);
  drive(72, throttle);
  assert.ok(kart.sphereVel.z < 24 && kart.sphereVel.z > 21);
});

test('nitro needs forward throttle and braking cancels both boost sources', () => {
  const { kart, drive } = kartOnFlatRoad();
  const reserve = kart.nitro;
  drive(60, { ...throttle, nitro: true, z: 0 });
  assert.equal(kart.nitro, reserve);
  assert.equal(kart.nitroThrust, 0);
  drive(60, { ...throttle, nitro: true, z: -1 });
  assert.equal(kart.nitro, reserve);
  assert.equal(kart.nitroThrust, 0);

  drive(300, throttle);
  drive(20, { ...throttle, nitro: true });
  kart.applyBoost(3.1, 1, 'pad');
  drive(1, { ...throttle, nitro: true });
  assert.ok(kart.nitroThrust > 0.9);
  assert.equal(kart.boostIntensity, 1);
  const fuelBeforeBrake = kart.nitro;
  drive(1, { ...throttle, nitro: true, z: -1 });
  assert.equal(kart.nitro, fuelBeforeBrake);
  assert.equal(kart.nitroThrust, 0);
  assert.equal(kart.boostIntensity, 0);
  assert.equal(kart.boostTime, 0);
});
