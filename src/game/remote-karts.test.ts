import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { RemoteKarts } from './racing/RemoteKarts';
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
