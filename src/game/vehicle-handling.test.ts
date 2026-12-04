import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MotionType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings,
  enableCollision, registerAll, rigidBody, updateWorld,
} from 'crashcat';
import * as THREE from 'three';
import { buildWallColliders, createSphereBody } from './racing/Physics';
import { GROUND_Y, TrackPath } from './racing/TrackPath';
import { Vehicle, type DriveInput } from './racing/Vehicle';
import type { KartId } from './racing/KartRoster';

const step = 1 / 60;
const throttle = { x: 0, z: 1, touchActive: false };
registerAll();

function kartOnFlatRoad(halfLength = 250) {
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const ground = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, ground);
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: ground });
  const spawn: [number, number, number] = [3.5, 0.5, 5];
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [250, 0.01, halfLength] }),
    motionType: MotionType.STATIC, objectLayer: ground, position: [0, -0.125, 0], friction: 5, restitution: 0,
  });
  const kart = new Vehicle(spawn);
  kart.rigidBody = createSphereBody(world, spawn);
  kart.physicsWorld = world;
  return {
    kart,
    world,
    drive(frames: number, input: DriveInput) {
      for (let frame = 0; frame < frames; frame += 1) {
        updateWorld(world, undefined, step);
        kart.update(step, input);
      }
    },
  };
}

function slipAngle(kart: Vehicle): number {
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(kart.container.quaternion);
  const difference = Math.atan2(forward.x, forward.z) - Math.atan2(kart.sphereVel.x, kart.sphereVel.z);
  return Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)));
}

/** Use the same physical entry speed even if the launch tune changes. */
function reachEntrySpeed({ kart, drive }: ReturnType<typeof kartOnFlatRoad>, speed: number): void {
  for (let frame = 0; frame < 300 && kart.sphereVel.z < speed; frame += 1) drive(1, throttle);
  assert.ok(kart.sphereVel.z >= speed && kart.sphereVel.z < speed + 0.15);
}

test('ordinary throttle builds pace progressively and brakes before reversing', () => {
  const { kart, drive } = kartOnFlatRoad();
  drive(60, throttle);
  assert.ok(kart.sphereVel.z > 6.3 && kart.sphereVel.z < 7.3);
  drive(540, throttle);
  assert.ok(kart.sphereVel.z > 26.5 && kart.sphereVel.z < 28.5);
  const brake = { ...throttle, z: -1 };
  const brakeStart = kart.spherePos.z;
  drive(6, brake);
  const initialLoad = kart.longitudinalLoad;
  assert.ok(initialLoad > 0.25 && initialLoad < 0.75, 'Front loading builds progressively on brake application');
  drive(24, brake);
  assert.ok(kart.sphereVel.z > 10 && kart.sphereVel.z < 14);
  assert.ok(kart.longitudinalLoad > initialLoad + 0.15);
  for (let frame = 0; frame < 60 && kart.sphereVel.z > 0.55; frame++) drive(1, brake);
  assert.ok(kart.sphereVel.z >= 0 && kart.sphereVel.z <= 0.55);
  assert.ok(kart.spherePos.z - brakeStart > 11 && kart.spherePos.z - brakeStart < 16);
  drive(60, brake);
  assert.ok(kart.sphereVel.z < -1);
});

test('regular steering changes the heading while progressively redirecting momentum', () => {
  const fixture = kartOnFlatRoad();
  const { kart, drive } = fixture;
  reachEntrySpeed(fixture, 12.35);
  drive(1, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < 0 && kart.container.rotation.y > -0.015);
  drive(30, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < -0.38 && kart.container.rotation.y > -0.70);
  assert.ok(kart.sphereVel.x < -4);
  assert.ok(slipAngle(kart) < 0.11, 'Normal steering redirects the vehicle with limited slip');
  drive(36, throttle);
  assert.ok(slipAngle(kart) < 0.14);
});

test('high-speed steering builds and returns without throwing the kart across the lane', () => {
  const { kart, world, drive } = kartOnFlatRoad();
  kart.setCoursePace('speedway');
  const body = kart.rigidBody!;
  rigidBody.setLinearVelocity(world, body, [0, 0, 70]);
  rigidBody.setAngularVelocity(world, body, [140, 0, 0]);
  kart.linearSpeed = 70 / 10.45;
  drive(4, throttle);
  drive(6, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < 0 && kart.container.rotation.y > -0.01);
  drive(24, { ...throttle, x: 1 });
  assert.ok(kart.container.rotation.y < -0.035 && kart.container.rotation.y > -0.11);
  assert.ok(kart.sphereVel.length() > 68 && slipAngle(kart) < 0.065);
  drive(36, throttle);
  assert.ok(Math.abs(kart.angularSpeed) < 0.10 && slipAngle(kart) < 0.06);
});

test('service braking and steering take the first Forest bends without leaving the asphalt', () => {
  const path = new TrackPath(null);
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
  const corners = path.nodes.flatMap((node, index) => node.corner ? [index] : []).slice(0, 2);
  assert.equal(corners.length, 2);

  for (const index of corners) {
    const { kart, world, drive } = kartOnFlatRoad();
    const body = kart.rigidBody!;
    buildWallColliders(world, null);
    const corner = path.nodes[index];
    const [dx, dz] = directions[corner.inDir];
    const [outX, outZ] = directions[corner.outDir];
    const entrySpeed = 13.75;
    kart.respawnAt([corner.entry.x - dx * 7, 0.5, corner.entry.z - dz * 7], Math.atan2(dx, dz));
    drive(20, { ...throttle, z: 0 });
    rigidBody.setLinearVelocity(world, body, [dx * entrySpeed, 0, dz * entrySpeed]);
    rigidBody.setAngularVelocity(world, body, [dz * entrySpeed / 0.5, 0, -dx * entrySpeed / 0.5]);
    kart.linearSpeed = entrySpeed / 10.45;

    let passedApex = false;
    let reachedExit = false;
    for (let frame = 0; frame < 145; frame++) {
      const { x, z } = kart.spherePos;
      const speed = frame === 0 ? entrySpeed : Math.hypot(kart.sphereVel.x, kart.sphereVel.z);
      const toApexX = corner.waypoint.x - x;
      const toApexZ = corner.waypoint.z - z;
      passedApex ||= Math.hypot(toApexX, toApexZ) < 2.7 || toApexX * outX + toApexZ * outZ <= 0;
      const target = passedApex ? path.nodes[index + 1].exit : corner.waypoint;
      const error = Math.atan2(target.x - x, target.z - z) - kart.container.rotation.y;
      const steer = THREE.MathUtils.clamp(-1.7 * Math.atan2(Math.sin(error), Math.cos(error)), -1, 1);
      drive(1, { ...throttle, x: steer, z: passedApex ? 0.75 : speed > 11 ? -0.55 : 0.38 });
      assert(path.isOnRoad(kart.spherePos.x, kart.spherePos.z));
      assert.ok(Math.hypot(kart.sphereVel.x, kart.sphereVel.z) > 4.5, 'The kart carries speed through the bend');
      reachedExit = path.indexAt(kart.spherePos.x, kart.spherePos.z) === index + 1;
      if (reachedExit) break;
    }
    assert(reachedExit, `The kart reaches the exit of bend ${index}`);
  }
});

test('a medium kart contact ramps the shove over several grounded steps', () => {
  const struck = kartOnFlatRoad();
  const reference = kartOnFlatRoad();
  struck.drive(300, throttle);
  reference.drive(300, throttle);
  const { kart } = struck;
  const before = kart.spherePos.clone();

  kart.applyKartContact({ deltaVx: 4, deltaVz: -7, yawImpulse: 0.5, separationX: 0.12, separationZ: -0.07 }, 18);
  assert.deepEqual(kart.spherePos.toArray(), before.toArray());

  let correctionX = 0;
  for (let frame = 0; frame < 8; frame += 1) {
    const previousX = kart.spherePos.x;
    struck.drive(1, throttle);
    reference.drive(1, throttle);
    correctionX += kart.spherePos.x - previousX - kart.modelVelocity.x * step;
    if (frame === 0) {
      assert.ok(kart.sphereVel.x > 0.5 && kart.sphereVel.x < 1.1);
      assert.ok(kart.sphereVel.z > reference.kart.sphereVel.z - 1.8);
      assert.ok(kart.spherePos.x - previousX < 0.035);
    }
  }
  assert.ok(kart.sphereVel.x > 1.6);
  assert.ok(kart.sphereVel.z - reference.kart.sphereVel.z < -5.8);
  assert.ok(kart.container.rotation.y > 0.02 && kart.container.rotation.y < 0.08);
  assert.ok(Math.abs(correctionX - 0.12) < 1e-6, 'The overlap correction does not inflate wheel travel');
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
  assert.ok(Math.abs(struck.kart.container.rotation.y) < 0.0001);
});

test('a hard head-on Speedway impact changes speed before the next physics step', () => {
  const { kart, drive } = kartOnFlatRoad();
  kart.setSpeedway(true);
  drive(60, { ...throttle, z: 0 });
  const body = kart.rigidBody!;
  const world = kart.physicsWorld!;
  const start = kart.spherePos.z;
  rigidBody.setLinearVelocity(world, body, [0, 0, 83]);
  rigidBody.setAngularVelocity(world, body, [166, 0, 0]);

  kart.applyKartContact({ deltaVx: 0, deltaVz: -81, yawImpulse: 0, separationX: 0, separationZ: -0.12 }, 160);
  assert.equal(kart.spherePos.z, start);
  assert.ok(Math.abs(kart.sphereVel.z - 2) < 1e-6);

  drive(6, throttle);
  assert.ok(kart.sphereVel.z > 0 && kart.sphereVel.z < 5);
  assert.ok(Math.abs(kart.spherePos.z - start) < 0.3);
});

test('a light side rub near rest cannot launch the kart or push its correction through a rail', () => {
  const { kart, world, drive } = kartOnFlatRoad();
  const idle = { ...throttle, z: 0 };
  drive(60, idle);
  const x = kart.spherePos.x;
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [0.1, 0.6, 8] }), motionType: MotionType.STATIC,
    objectLayer: world._OL_STATIC, position: [x + 0.63, GROUND_Y + 0.6, kart.spherePos.z], friction: 0, restitution: 0,
  });
  kart.applyKartContact({ deltaVx: 4, deltaVz: -2, yawImpulse: 0.45, separationX: 0.12, separationZ: 0 }, 5);
  for (let frame = 0; frame < 18; frame += 1) {
    drive(1, idle);
    assert.ok(kart.spherePos.x < x + 0.045);
    assert.ok(kart.sphereVel.length() < 1.5);
    assert.ok(kart.sphereVel.z > -0.4);
  }
  assert.ok(Math.abs(kart.container.rotation.y) < 0.1);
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
      assert.ok(shifts[index].time - shifts[index - 1].time >= 0.8 - 1e-8, `${id} shifts remain spaced apart`);
    }
    assert.ok(shifts[3].speed / pace > 0.9 && shifts[3].speed < pace, `${id} selects fifth near cruise`);
    assert.ok(kart.rpm > 4800 && kart.rpm < 6500, `${id} cruise RPM is below the limiter`);
  }
  assert.ok(speeds.get('ember')! > speeds.get('pine')! + 1.5);
  assert.ok(speeds.get('pine')! > speeds.get('glacier')! + 0.5);
  assert.ok(speeds.get('glacier')! > 25 && speeds.get('ember')! < 32);
});

test('Coastal Pass keeps different kart and boost paces at lower road speeds than Speedway', () => {
  const normalSpeeds = new Map<KartId, number>();
  const nitroSpeeds = new Map<KartId, number>();
  for (const id of ['pine', 'ember', 'glacier'] as const) {
    const { kart, drive } = kartOnFlatRoad(800);
    kart.setKart(id);
    kart.setCoursePace('coast');
    kart.respawnAt([3.5, GROUND_Y + 0.5, -205], 0);
    drive(720, throttle);
    const normal = kart.sphereVel.z * 3.6;
    kart.nitro = 1;
    drive(180, { ...throttle, nitro: true });
    const nitro = kart.sphereVel.z * 3.6;
    assert.ok(normal > 122 && normal < 150, `${id} stock coast pace: ${normal.toFixed(1)} km/h`);
    assert.ok(nitro > 148 && nitro < 171, `${id} nitro coast pace: ${nitro.toFixed(1)} km/h`);
    normalSpeeds.set(id, normal);
    nitroSpeeds.set(id, nitro);
  }
  for (const speeds of [normalSpeeds, nitroSpeeds]) {
    assert.ok(speeds.get('ember')! > speeds.get('pine')! + 8);
    assert.ok(speeds.get('pine')! > speeds.get('glacier')! + 3);
  }
});

test('all karts pull harder from launch and after a bend on every course while gravel limits pace', () => {
  for (const [course, entrySpeed, launchFloor, exitGain] of [
    ['forest', 10, 6.3, 4.1], ['coast', 15, 8.3, 5.1], ['speedway', 30, 15.8, 9.3],
  ] as const) {
    for (const kartId of ['pine', 'ember', 'glacier'] as const) {
      const straight = kartOnFlatRoad(1_200);
      const exit = kartOnFlatRoad(1_200);
      const gravel = kartOnFlatRoad(1_200);
      for (const { kart } of [straight, exit, gravel]) {
        kart.setKart(kartId);
        kart.setCoursePace(course);
      }

      straight.drive(60, throttle);
      assert.ok(straight.kart.sphereVel.z > launchFloor, `${course} / ${kartId} launch`);
      const body = exit.kart.rigidBody!;
      rigidBody.setLinearVelocity(exit.world, body, [0, 0, entrySpeed]);
      rigidBody.setAngularVelocity(exit.world, body, [entrySpeed * 2, 0, 0]);
      exit.kart.linearSpeed = entrySpeed / 10.45;
      exit.drive(60, throttle);
      assert.ok(exit.kart.sphereVel.z > entrySpeed + exitGain, `${course} / ${kartId} bend exit`);

      straight.drive(540, throttle);
      gravel.kart.offRoad = true;
      gravel.drive(600, throttle);
      const roughRatio = gravel.kart.sphereVel.z / straight.kart.sphereVel.z;
      assert.ok(roughRatio > 0.55 && roughRatio < 0.67, `${course} / ${kartId} gravel pace`);
    }
  }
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
  const fixture = kartOnFlatRoad();
  const { kart, drive } = fixture;
  reachEntrySpeed(fixture, 13.17);
  const startX = kart.spherePos.x;
  drive(30, { ...throttle, x: 1, drift: true });
  assert.ok(kart.driftTier >= 1);
  assert.ok(Math.abs(kart.spherePos.x - startX) < 1.6);
  const reserve = kart.nitro;
  drive(1, throttle);
  assert.ok(kart.boostTime > 0);
  assert.ok(kart.nitro > reserve);
});

test('a trail-braked drift retains slip, allows countersteer and regains grip on release', () => {
  const normal = kartOnFlatRoad();
  const drifting = kartOnFlatRoad();
  const unbraked = kartOnFlatRoad();
  for (const fixture of [normal, drifting, unbraked]) reachEntrySpeed(fixture, 13.56);
  normal.drive(30, { ...throttle, x: 1 });
  for (const fixture of [drifting, unbraked]) {
    for (let frame = 0; frame < 30; frame += 1) {
      fixture.drive(1, { ...throttle, x: 1, drift: true });
      assert.equal(fixture.kart.airborne, false);
    }
  }
  assert.ok(slipAngle(drifting.kart) > slipAngle(normal.kart) + 0.2);

  drifting.drive(18, { ...throttle, x: -1, z: -0.45, drift: true });
  unbraked.drive(18, { ...throttle, x: -1, drift: true });
  assert(drifting.kart.drifting);
  assert.ok(drifting.kart.angularSpeed > 0.5, 'Countersteer reverses the yaw response');
  assert.ok(slipAngle(drifting.kart) > 0.4, 'Braking does not abruptly eliminate the slide');
  assert.ok(drifting.kart.sphereVel.length() < unbraked.kart.sphereVel.length() - 2);

  drifting.drive(36, throttle);
  assert.equal(drifting.kart.drifting, false);
  assert.ok(slipAngle(drifting.kart) < 0.15);
});

test('power adds rear slip during a drift and lifting recovers some grip', () => {
  const powered = kartOnFlatRoad();
  const lifted = kartOnFlatRoad();
  for (const fixture of [powered, lifted]) {
    reachEntrySpeed(fixture, 13.56);
    fixture.drive(24, { ...throttle, x: 1, drift: true });
  }
  const steadySteer = { ...throttle, x: 0.55, drift: true };
  powered.drive(12, steadySteer);
  lifted.drive(12, { ...steadySteer, z: 0 });
  assert.ok(powered.kart.drifting && lifted.kart.drifting);
  assert.ok(slipAngle(powered.kart) > slipAngle(lifted.kart) + 0.007);
  assert.ok(powered.kart.angularSpeed < lifted.kart.angularSpeed - 0.03);
  assert.ok(Math.abs(powered.kart.sphereVel.length() - lifted.kart.sphereVel.length()) < 0.6);
});

test('nitro spools, drains its reserve, then tapers into the normal pace', () => {
  const { kart, drive } = kartOnFlatRoad(500);
  drive(600, throttle);
  const cruise = kart.sphereVel.z;
  drive(9, { ...throttle, nitro: true });
  assert.ok(kart.nitroThrust > 0.9 && kart.nitroThrust < 1);
  drive(85, { ...throttle, nitro: true });
  assert.ok(kart.sphereVel.z > cruise + 4.5 && kart.sphereVel.z < cruise + 7);
  drive(6, { ...throttle, nitro: true });
  assert.ok(kart.nitro < 1e-8);
  drive(1, throttle);
  assert.ok(kart.nitroThrust > 0);
  drive(18, throttle);
  assert.equal(kart.nitroThrust, 0);
  drive(72, throttle);
  assert.ok(Math.abs(kart.sphereVel.z - cruise) < 1.5);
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
