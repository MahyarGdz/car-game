import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { REMOTE_STEER_RANGE, RemoteKarts } from './racing/RemoteKarts';
import { computeSpawnPosition } from './racing/Track';

test('rival poses animate independently and removing or clearing disposes each model once', () => {
  const scene = new THREE.Scene();
  const disposed: THREE.Object3D[] = [];
  const rivals = new RemoteKarts(scene, (object) => disposed.push(object));
  const spawn = computeSpawnPosition(null);
  rivals.add('guest', 'pine', spawn);
  rivals.add('guest2', 'ember', spawn);
  rivals.add('guest3', 'glacier', spawn);
  const [first, second, third] = scene.children;
  const oldFirst = first.position.clone();
  const oldSecond = second.position.clone();
  rivals.setPose('guest', { x: first.position.x + 5, y: first.position.y, z: first.position.z, yaw: Math.PI - 0.1, steer: 0.5, sampleTime: 100 });
  rivals.update();
  assert.ok(first.position.x > oldFirst.x);
  assert.ok(second.position.equals(oldSecond));
  assert.notEqual(first.rotation.y, 0);
  assert.deepEqual(rivals.mapPositions(), [first, second, third].map((group, i) => ({
    slot: ['guest', 'guest2', 'guest3'][i], x: group.position.x, z: group.position.z,
  })));
  rivals.remove('guest2');
  assert.deepEqual(rivals.mapPositions().map(({ slot }) => slot), ['guest', 'guest3']);
  rivals.remove('guest2');
  assert.deepEqual(scene.children, [first, third]);
  assert.deepEqual(disposed, [second]);
  rivals.clear();
  rivals.clear();
  assert.equal(scene.children.length, 0);
  assert.deepEqual(disposed, [second, first, third]);
});

test('remote grid position follows the room draw and map markers keep driver identity', () => {
  const scene = new THREE.Scene();
  const rivals = new RemoteKarts(scene, () => undefined);
  const spawn = computeSpawnPosition(null);
  rivals.add('guest3', 'pine', spawn, 'host', 'Avery');
  rivals.add('host', 'ember', spawn, 'guest', 'Morgan');
  const positions = rivals.mapPositions();
  assert.deepEqual(positions.map(({ slot }) => slot), ['guest3', 'host']);
  assert.ok(positions[0].x < positions[1].x);
  assert.equal(positions[0].z, positions[1].z);
});

function fakeDocument(): Document {
  const context = {
    measureText: (text: string) => ({ width: text.length * 12 }),
    beginPath() {}, roundRect() {}, fill() {}, arc() {}, fillText() {},
  };
  return { createElement: () => ({ width: 0, height: 0, getContext: () => context }) } as unknown as Document;
}

test('remote body leans with interpolated acceleration without moving the driver nameplate', () => {
  const scene = new THREE.Scene();
  const rivals = new RemoteKarts(scene, () => undefined, fakeDocument());
  rivals.add('guest', 'pine', computeSpawnPosition(null), 'guest', 'Rival');
  const group = scene.children[0];
  const body = group.getObjectByName('body')!;
  const nameplate = group.getObjectByName('Rival')!;
  const nameplatePosition = nameplate.position.clone();
  const restY = body.position.y, startX = group.position.x, startZ = group.position.z;
  let nextPacket = 0;
  for (let frame = 0; frame <= 120; frame++) {
    const now = frame * 1000 / 60;
    while (nextPacket <= now + 1e-6) {
      const seconds = nextPacket / 1000;
      rivals.setPose('guest', { x: startX + 3 * seconds ** 2, y: 0, z: startZ + 4 * seconds ** 2, yaw: 0, steer: 0, sampleTime: nextPacket }, nextPacket);
      nextPacket += 50;
    }
    rivals.update(now);
  }
  assert.ok(body.rotation.x < -0.01 && body.rotation.x >= -0.085, `pitch ${body.rotation.x}`);
  assert.ok(body.rotation.z > 0.01 && body.rotation.z <= 0.09, `roll ${body.rotation.z}`);
  assert.ok(body.position.y < restY);
  assert.ok(nameplate.position.equals(nameplatePosition));
  assert.equal(nameplate.parent, group);
  assert.equal(group.rotation.x, 0); assert.equal(group.rotation.z, 0);
});

test('remote pose stalls, stale packets, teleports and tiny frames do not create a jolt', () => {
  const scene = new THREE.Scene();
  const rivals = new RemoteKarts(scene, () => undefined);
  rivals.add('guest', 'ember', computeSpawnPosition(null));
  const group = scene.children[0], body = group.getObjectByName('body')!;
  const x = group.position.x, z = group.position.z, restY = body.position.y;
  for (let i = 0; i <= 30; i++) {
    const t = i * 50, seconds = t / 1000;
    rivals.setPose('guest', { x, y: 0, z: z + 4 * seconds ** 2, yaw: 0, steer: 0, sampleTime: t }, t);
    rivals.update(t); rivals.update(t + 0.001);
    assert.ok(Number.isFinite(body.rotation.x) && Math.abs(body.rotation.x) <= 0.085);
  }
  assert.ok(body.rotation.x < -0.005);
  for (let i = 1; i <= 120; i++) rivals.update(1500 + i * 1000 / 60);
  assert.ok(Math.abs(body.rotation.x) < 0.002, `settled pitch ${body.rotation.x}`);
  // An old sample cannot revive stale motion or change the trajectory.
  const before = group.position.clone();
  rivals.setPose('guest', { x: x + 500, y: 0, z, yaw: 0, steer: 0, sampleTime: 500 }, 3600);
  rivals.update(3600);
  assert.ok(group.position.distanceTo(before) < 1e-8);
  rivals.setPose('guest', { x: x + 100, y: 0, z, yaw: 0, steer: 0, sampleTime: 3600 }, 3600);
  assert.equal(body.rotation.x, 0); assert.equal(body.rotation.z, 0); assert.equal(body.position.y, restY);
  rivals.update(3600); rivals.update(3616);
  assert.equal(body.rotation.x, 0);
});

test('remote wheels turn backwards when the kart reverses', () => {
  const scene = new THREE.Scene(); const rivals = new RemoteKarts(scene, () => undefined);
  rivals.add('guest', 'glacier', computeSpawnPosition(null));
  const group = scene.children[0], wheel = group.getObjectByName('wheel-back-left')!;
  const x = group.position.x, z = group.position.z;
  for (let i = 0; i <= 20; i++) {
    const t = i * 50;
    rivals.setPose('guest', { x, y: 0, z: z - t * 0.005, yaw: 0, steer: 0, sampleTime: t }, t);
    rivals.update(t);
  }
  assert.ok(wheel.rotation.x < -1);
});

test('remote braking is visible and packet jitter at constant speed remains restrained', () => {
  const scene = new THREE.Scene(); const rivals = new RemoteKarts(scene, () => undefined);
  rivals.add('guest', 'pine', computeSpawnPosition(null));
  const group = scene.children[0], body = group.getObjectByName('body')!;
  const x = group.position.x, z = group.position.z;
  const packets = Array.from({ length: 61 }, (_, i) => {
    const t = i * 50, seconds = t / 1000, braking = Math.max(0, seconds - 1);
    const distance = seconds <= 1 ? 12 * seconds : 12 + 12 * braking - 5 * Math.min(1, braking) ** 2 - 10 * Math.max(0, braking - 1);
    return { t, arrival: t + [10, 30, 15, 35][i % 4], distance };
  });
  let next = 0, cruiseMax = 0, brakePeak = 0;
  for (let frame = 0; frame <= 180; frame++) {
    const now = frame * 1000 / 60;
    while (next < packets.length && packets[next].arrival <= now) {
      const p = packets[next++];
      rivals.setPose('guest', { x, y: 0, z: z + p.distance, yaw: 0, steer: 0, sampleTime: p.t }, p.arrival);
    }
    rivals.update(now);
    if (now > 500 && now < 1000) cruiseMax = Math.max(cruiseMax, Math.abs(body.rotation.x));
    if (now > 1200 && now < 2300) brakePeak = Math.max(brakePeak, body.rotation.x);
  }
  assert.ok(cruiseMax < 0.015, `cruise jitter ${cruiseMax}`);
  assert.ok(brakePeak > 0.015 && brakePeak <= 0.085, `brake pitch ${brakePeak}`);
});


test('remote front wheels use the interpolated fraction of the shared steering range', () => {
  const scene = new THREE.Scene(); const rivals = new RemoteKarts(scene, () => undefined);
  rivals.add('guest', 'pine', computeSpawnPosition(null));
  const group = scene.children[0], wheel = group.getObjectByName('wheel-front-left')!;
  const { x, y, z } = group.position;
  rivals.setPose('guest', { x, y, z, yaw: 0, steer: 0, sampleTime: 0 }, 0);
  rivals.setPose('guest', { x, y, z, yaw: 0, steer: 1, sampleTime: 100 }, 100);
  // Far rivals use a 120 ms playback buffer, so 170 ms samples halfway between the two poses.
  rivals.update(170);
  assert.ok(Math.abs(wheel.parent!.rotation.y + REMOTE_STEER_RANGE / 2) < 1e-8);
});
