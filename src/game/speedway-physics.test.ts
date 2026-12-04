import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MotionType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings,
  enableCollision, registerAll, rigidBody, updateWorld,
} from 'crashcat';
import { createKartModel } from './racing/KartModel';
import { createSphereBody } from './racing/Physics';
import { SPEEDWAY_MAX_PLAYER_SPEED, Vehicle, type DriveInput } from './racing/Vehicle';
import type { KartId } from './racing/KartRoster';

registerAll();
const throttle: DriveInput = { x: 0, z: 1, touchActive: false };
const tick = 1 / 60;

function speedwayKart(id: KartId) {
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const fixed = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, fixed);
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: fixed });
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [3000, 0.01, 3000] }),
    motionType: MotionType.STATIC, objectLayer: fixed, position: [0, -0.125, 0], friction: 5, restitution: 0,
  });
  const kart = new Vehicle([0, 0.5, 0]);
  kart.setKart(id);
  kart.setSpeedway(true);
  kart.rigidBody = createSphereBody(world, [0, 0.5, 0]);
  kart.physicsWorld = world;
  return {
    kart, world, fixed,
    drive(frames: number, input: DriveInput) {
      for (let frame = 0; frame < frames; frame += 1) {
        updateWorld(world, undefined, tick);
        kart.update(tick, input);
      }
    },
  };
}

test('speedway tunes reach high speed with progressive road-based shifts', () => {
  for (const [id, min, max] of [
    ['pine', 240, 252], ['ember', 268, 282], ['glacier', 229, 244],
  ] as const) {
    const { kart, drive } = speedwayKart(id);
    const shifts: Array<{ time: number; speed: number }> = [];
    let lastGear = kart.gear;
    for (let frame = 1; frame <= 600; frame += 1) {
      drive(1, throttle);
      if (kart.gear !== lastGear) {
        shifts.push({ time: frame / 60, speed: kart.sphereVel.z * 3.6 });
        lastGear = kart.gear;
      }
    }
    const cruise = kart.sphereVel.z * 3.6;
    assert.ok(cruise > min && cruise < max, `${id} cruise ${cruise.toFixed(1)} km/h`);
    assert.equal(shifts.length, 4);
    assert.ok(shifts[0].time > 1, 'launch holds first gear');
    for (let index = 1; index < shifts.length; index += 1) {
      assert.ok(shifts[index].time - shifts[index - 1].time >= 0.8 - 1e-8, 'Upshifts remain spaced apart');
    }
    assert.ok(shifts[3].speed > cruise * 0.9 && shifts[3].speed < cruise, 'fifth begins near cruise');
    assert.ok(kart.rpm > 4800 && kart.rpm < 6500, 'cruise RPM remains below redline');
  }
});

test('Ember tops 320 km/h under Speedway boost and still brakes before a turn', () => {
  const { kart, drive } = speedwayKart('ember');
  kart.init(createKartModel(undefined, 'ember'));
  drive(600, throttle);
  kart.nitro = 1;
  drive(150, { ...throttle, nitro: true });
  assert.ok(kart.sphereVel.z * 3.6 >= 320);
  assert.ok(kart.sphereVel.z < SPEEDWAY_MAX_PLAYER_SPEED - 5);
  assert.ok(kart.bodyNode && Math.abs(kart.bodyNode.rotation.x) <= 0.3, 'body remains grounded visually at full boost');
  const before = kart.spherePos.z;
  drive(1, { ...throttle, nitro: true, z: -1 });
  assert.equal(kart.nitroThrust, 0);
  drive(105, { ...throttle, z: -1 });
  assert.ok(kart.sphereVel.z * 3.6 < 40);
  assert.ok(kart.spherePos.z - before < 62, 'service brakes leave room to turn after slowing from full boost');
});

test('continuous collision detects a narrow barrier at full Speedway boost', () => {
  const { kart, world, fixed, drive } = speedwayKart('ember');
  drive(600, throttle);
  kart.nitro = 1;
  drive(150, { ...throttle, nitro: true });
  const wallZ = kart.spherePos.z + 8;
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [100, 2, 0.2] }),
    motionType: MotionType.STATIC, objectLayer: fixed,
    position: [0, 1, wallZ], friction: 0, restitution: 0.1,
  });
  drive(60, throttle);
  assert.ok(kart.spherePos.z < wallZ - 0.5, 'the kart remains on the approaching side of the wall');
  assert.ok(Math.abs(kart.sphereVel.z) < 1, 'the barrier stops forward momentum');
});
