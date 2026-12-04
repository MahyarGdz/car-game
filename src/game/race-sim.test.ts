import assert from 'node:assert/strict';
import test from 'node:test';
import { MotionType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings, enableCollision, registerAll, rigidBody, updateWorld, type RigidBody, type World } from 'crashcat';
import { buildRampColliders, buildWallColliders, createSphereBody } from './racing/Physics';
import * as THREE from 'three';
import { ItemSystem } from './racing/Items';
import { COUNTDOWN_SECONDS, Race } from './racing/Race';
import { GROUND_Y, TrackPath, UNIT } from './racing/TrackPath';
import { MAX_PLAYER_SPEED, Vehicle } from './racing/Vehicle';

test('AI karts drive the real colliders: laps complete, few respawns, fast but bounded speed', () => {
  registerAll();
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addBroadphaseLayer(settings); const statics = addBroadphaseLayer(settings);
  const movingLayer = addObjectLayer(settings, moving); const staticLayer = addObjectLayer(settings, statics);
  enableCollision(settings, movingLayer, staticLayer); enableCollision(settings, movingLayer, movingLayer);
  const world = createWorld(settings) as World & { _OL_MOVING: number; _OL_STATIC: number };
  world._OL_MOVING = movingLayer; world._OL_STATIC = staticLayer;
  const path = new TrackPath(null);
  buildWallColliders(world, null);
  buildRampColliders(world, path);
  rigidBody.create(world, { shape: box.create({ halfExtents: [400, 0.01, 400] }), motionType: MotionType.STATIC, objectLayer: staticLayer, position: [0, GROUND_Y - 0.01, 0], friction: 5, restitution: 0 });

  const race = new Race(path, 2);
  let respawns = 0;
  for (let slot = 0; slot < 4; slot += 1) {
    const pose = race.gridPose(slot);
    const vehicle = new Vehicle(pose.position, pose.heading);
    vehicle.rigidBody = createSphereBody(world, pose.position) as RigidBody; vehicle.physicsWorld = world;
    race.add(vehicle, `ai-${slot}`, false);
  }
  race.reset('hard', 2);
  race.racers.forEach((racer) => {
    const original = racer.vehicle.respawnAt.bind(racer.vehicle);
    racer.vehicle.respawnAt = (position, heading) => { if (race.state !== 'countdown') respawns += 1; original(position, heading); };
  });
  let topSpeed = 0; let airborne = 0; let boosts = 0;
  race.racers.forEach((racer) => { racer.vehicle.onBoost = () => { boosts += 1; }; });
  const items = new ItemSystem(new THREE.Scene(), path);
  let pickups = 0; let uses = 0;
  items.onEvent = (event) => { if (event.kind === 'pickup') pickups += 1; if (event.kind === 'use') uses += 1; };
  const listener = { onContactAdded() {} };
  const lapBudget = COUNTDOWN_SECONDS + path.length * UNIT / 8;
  for (let frame = 0; frame < 60 * lapBudget; frame += 1) {
    updateWorld(world, listener, 1 / 60);
    race.update(1 / 60, { x: 0, z: 0, touchActive: false });
    items.update(1 / 60, race, frame / 60);
    for (const racer of race.racers) {
      topSpeed = Math.max(topSpeed, Math.hypot(racer.vehicle.sphereVel.x, racer.vehicle.sphereVel.z));
      if (racer.vehicle.airborne) airborne += 1;
    }
  }
  const laps = race.racers.map((racer) => racer.lapsDone);
  assert.ok(laps.every((done) => done >= 1), `every kart completes a lap: ${laps}`);
  assert.ok(respawns <= 8, `respawns stay rare: ${respawns}`);
  assert.ok(topSpeed > 16 && topSpeed < MAX_PLAYER_SPEED, `top speed ${topSpeed.toFixed(1)} m/s reflects a bounded arcade boost`);
  assert.ok(airborne > 0, 'ramps launch karts');
  assert.ok(boosts > 0, 'pads, drifts or landings pay boosts');
  assert.ok(pickups > 4 && uses > 2, `AI collects and fires items: ${pickups}/${uses}`);
  const order = race.standings();
  for (let index = 1; index < order.length; index += 1) {
    const previous = order[index - 1];
    const current = order[index];
    if (previous.finishTime !== null && current.finishTime !== null) assert.ok(previous.finishTime <= current.finishTime);
    else if (previous.finishTime === null && current.finishTime === null) assert.ok(previous.distance >= current.distance);
    else assert.notEqual(previous.finishTime, null, 'Finished racers rank ahead of unfinished racers');
  }
});
