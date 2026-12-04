import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MotionType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings,
  enableCollision, registerAll, rigidBody, updateWorld,
} from 'crashcat';
import { createSphereBody } from './racing/Physics';
import { Vehicle, type DriveInput } from './racing/Vehicle';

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
  assert.ok(kart.sphereVel.z > 3.8 && kart.sphereVel.z < 4.6);
  drive(540, throttle);
  assert.ok(kart.sphereVel.z > 18 && kart.sphereVel.z < 19.5);
  const brake = { ...throttle, z: -1 };
  drive(30, brake);
  assert.ok(kart.sphereVel.z > 10 && kart.sphereVel.z < 13);
  drive(90, brake);
  assert.ok(kart.sphereVel.z < -1);
});

test('regular steering changes the heading before momentum follows', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(135, throttle);
  drive(30, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < -1 && kart.container.rotation.y > -1.4);
  assert.ok(kart.sphereVel.z > 10 && kart.sphereVel.z < 13);
  assert.ok(kart.sphereVel.x < -2.7 && kart.sphereVel.x > -3.8);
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

test('nitro spools, drains its reserve, then tapers into the normal pace', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(600, throttle);
  drive(9, { ...throttle, nitro: true });
  assert.ok(kart.nitroThrust > 0.9 && kart.nitroThrust < 1);
  drive(85, { ...throttle, nitro: true });
  assert.ok(kart.sphereVel.z > 23 && kart.sphereVel.z < 25);
  drive(6, { ...throttle, nitro: true });
  assert.ok(kart.nitro < 1e-8);
  drive(1, throttle);
  assert.ok(kart.nitroThrust > 0);
  drive(18, throttle);
  assert.equal(kart.nitroThrust, 0);
  drive(72, throttle);
  assert.ok(kart.sphereVel.z < 20.5 && kart.sphereVel.z > 18);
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
