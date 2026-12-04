import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addBroadphaseLayer, addObjectLayer, createWorld, createWorldSettings, enableCollision, registerAll, rigidBody,
} from 'crashcat';
import { COAST_BRIDGE, COAST_CELLS, COAST_DECK_HALF_WIDTH, buildCoastColliders, coastHeight, forEachCoastRoadSegment, updateCoastWorld } from './racing/CoastCourse';
import { createSphereBody } from './racing/Physics';
import { TrackPath } from './racing/TrackPath';
import { Vehicle, type DriveInput } from './racing/Vehicle';

const step = 1 / 60;
const throttle = { x: 0, z: 1, touchActive: false };
registerAll();

function coastalKart(z: number, heading = 0, x = COAST_BRIDGE.x) {
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const fixed = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, fixed);
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: fixed });
  buildCoastColliders(world);

  const spawn: [number, number, number] = [x, coastHeight(x, z) + 0.5, z];
  const kart = new Vehicle(spawn, heading);
  kart.setCoursePace('coast');
  const body = createSphereBody(world, spawn);
  kart.rigidBody = body;
  kart.physicsWorld = world;
  kart.ground = coastHeight;
  return {
    body, world, kart,
    drive(input: DriveInput) {
      updateCoastWorld(world, undefined, step);
      const [vx, , vz] = body.motionProperties.linearVelocity;
      kart.update(step, input);
      return Math.hypot(vx, vz);
    },
  };
}

test('coastal course closes a 3.5 km mountain loop with continuous road geometry', () => {
  assert.equal(new Set(COAST_CELLS.map(([x, z]) => `${x},${z}`)).size, COAST_CELLS.length);
  assert.ok(COAST_CELLS.filter(([, , kind]) => kind === 'track-corner').length >= 16);
  const path = new TrackPath(COAST_CELLS);
  assert.ok(path.isOnRoad(COAST_BRIDGE.x, (COAST_BRIDGE.startZ + COAST_BRIDGE.endZ) / 2));
  assert.ok(COAST_BRIDGE.startZ > 0 && COAST_BRIDGE.endZ < 100);

  let first: [number, number, number] | undefined;
  let last: [number, number, number] | undefined;
  let length = 0;
  let summit = 0;
  forEachCoastRoadSegment(({ leftStart, rightStart, leftEnd, rightEnd }) => {
    first ??= leftStart;
    if (last) assert.ok(Math.hypot(last[0] - leftStart[0], last[1] - leftStart[1], last[2] - leftStart[2]) < 1e-8);
    last = leftEnd;
    const dx = (leftEnd[0] + rightEnd[0] - leftStart[0] - rightStart[0]) / 2;
    const dy = (leftEnd[1] + rightEnd[1] - leftStart[1] - rightStart[1]) / 2;
    const dz = (leftEnd[2] + rightEnd[2] - leftStart[2] - rightStart[2]) / 2;
    assert.ok(Math.abs(dy) / Math.hypot(dx, dz) < 0.23);
    length += Math.hypot(dx, dy, dz);
    summit = Math.max(summit, leftEnd[1], rightEnd[1]);
  });
  assert.ok(first && last);
  assert.ok(Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2]) < 1e-8);
  assert.ok(length >= 3500 && length <= 4500);
  assert.ok(summit > 60);
});

test('a vehicle crosses both bridge joints at speed and climbs the coast with traction', () => {
  const { kart, drive } = coastalKart(0);
  let bridgeFrames = 0;
  let bridgeTopSpeed = 0;
  for (let frame = 0; frame < 950 && kart.spherePos.z < 200; frame += 1) {
    drive(throttle);
    if (kart.spherePos.z >= COAST_BRIDGE.startZ - 1 && kart.spherePos.z <= COAST_BRIDGE.endZ + 1) {
      bridgeFrames++;
      bridgeTopSpeed = Math.max(bridgeTopSpeed, kart.sphereVel.z);
      assert.ok(Math.abs(kart.spherePos.y - 0.5 - COAST_BRIDGE.deckY) < 0.045, `body y=${kart.spherePos.y} at bridge z=${kart.spherePos.z}`);
      assert.equal(kart.airborne, false);
      assert.ok(kart.sphereVel.z > 10);
    }
  }
  assert.ok(bridgeFrames > 60 && bridgeTopSpeed > 16);
  assert.ok(kart.spherePos.z >= 200);
  assert.ok(kart.spherePos.y > COAST_BRIDGE.deckY + 4);
  assert.ok(Math.abs(kart.spherePos.y - 0.5 - coastHeight(kart.spherePos.x, kart.spherePos.z)) < 0.06);
  assert.equal(kart.airborne, false);
});

test('downhill braking and bridge rails still constrain the rolling body', () => {
  const descent = coastalKart(223, Math.PI);
  for (let frame = 0; frame < 125; frame += 1) descent.drive(throttle);
  const downhillSpeed = -descent.kart.sphereVel.z;
  assert.ok(downhillSpeed > 8);
  for (let frame = 0; frame < 60; frame += 1) descent.drive({ ...throttle, z: -1 });
  assert.ok(-descent.kart.sphereVel.z < downhillSpeed * 0.65);
  assert.equal(descent.kart.airborne, false);

  const bridge = coastalKart((COAST_BRIDGE.startZ + COAST_BRIDGE.endZ) / 2);
  rigidBody.setLinearVelocity(bridge.world, bridge.body, [18, 0, 0]);
  rigidBody.setAngularVelocity(bridge.world, bridge.body, [0, 0, -36]);
  for (let frame = 0; frame < 30; frame += 1) bridge.drive({ ...throttle, z: 0 });
  assert.ok(bridge.kart.spherePos.x < COAST_BRIDGE.x + COAST_DECK_HALF_WIDTH);
  assert.ok(bridge.kart.sphereVel.x < 4);
  assert.ok(bridge.kart.spherePos.y - 0.5 > COAST_BRIDGE.deckY - 0.04);
});

test('the fastest Coastal kart stays near 170 km/h on a downhill with stacked boost', () => {
  const start = 222;
  const { kart, world, body, drive } = coastalKart(start, Math.PI);
  kart.setKart('ember');
  for (let frame = 0; frame < 60; frame += 1) drive({ ...throttle, z: 0 });

  const slope = (coastHeight(COAST_BRIDGE.x, start + 0.05) - coastHeight(COAST_BRIDGE.x, start - 0.05)) / 0.1;
  rigidBody.setLinearVelocity(world, body, [0, -40 * slope, -40]);
  rigidBody.setAngularVelocity(world, body, [-80, 0, 0]);
  kart.linearSpeed = 40 / 10.45;
  kart.nitro = 1;
  kart.applyBoost(3.1, 5, 'pad');

  let speed = 40;
  let peak = speed;
  for (let frame = 0; frame < 160; frame += 1) {
    const speedBeforeControls = drive({ ...throttle, nitro: true });
    const nextSpeed = Math.hypot(kart.sphereVel.x, kart.sphereVel.z);
    assert.ok(Math.abs(nextSpeed - speedBeforeControls) < 0.4, 'The governor eases momentum after the contact solver');
    assert.ok(Math.abs(nextSpeed - speed) < 0.95, 'The downhill surface and governor keep adjacent speed changes smooth');
    assert.equal(kart.airborne, false);
    speed = nextSpeed;
    peak = Math.max(peak, nextSpeed);
  }
  assert.ok(kart.spherePos.z < start - 105);
  assert.ok(peak * 3.6 > 165 && peak * 3.6 < 172, `Downhill peak: ${(peak * 3.6).toFixed(1)} km/h`);
});

test('both Coastal bridge rails contain perpendicular and glancing impacts at boost speed', () => {
  const centerZ = (COAST_BRIDGE.startZ + COAST_BRIDGE.endZ) / 2;
  for (const side of [-1, 1]) {
    for (const angle of [0, 0.72]) {
      for (const clearance of [0.05, 0.14, 0.31, 0.72]) {
        const x = COAST_BRIDGE.x + side * (COAST_DECK_HALF_WIDTH - 0.3125 - 0.5 - clearance);
        const vx = side * Math.cos(angle) * 47;
        const vz = Math.sin(angle) * 47;
        const { body, world, kart, drive } = coastalKart(centerZ, Math.atan2(vx, vz), x);
        kart.setKart('ember');
        rigidBody.setLinearVelocity(world, body, [vx, 0, vz]);
        rigidBody.setAngularVelocity(world, body, [vz * 2, 0, -vx * 2]);
        for (let frame = 0; frame < 12; frame += 1) {
          drive({ ...throttle, z: 0 });
          assert.ok(Math.abs(kart.spherePos.x - COAST_BRIDGE.x) < COAST_DECK_HALF_WIDTH);
          assert.equal(kart.airborne, false);
        }
        assert.ok(kart.sphereVel.x * side < 1, 'The rail arrests outward momentum');
        if (angle > 0) assert.ok(kart.sphereVel.z > 20, 'A glancing strike retains travel along the bridge');
      }
    }
  }
});
