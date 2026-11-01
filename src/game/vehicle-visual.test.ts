import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Vehicle } from './racing/Vehicle';

function model(): THREE.Group {
  const root = new THREE.Group();
  root.scale.setScalar(0.5);
  const body = new THREE.Object3D(); body.name = 'body'; body.position.y = 0.4; root.add(body);
  for (const [name, x, z] of [
    ['wheel-back-left', 0.55, -0.657], ['wheel-back-right', -0.55, -0.657],
    ['wheel-front-left', 0.55, 0.857], ['wheel-front-right', -0.55, 0.857],
  ] as const) {
    const wheel = new THREE.Object3D(); wheel.name = name; wheel.position.set(x, 0.3, z); root.add(wheel);
  }
  return root;
}

test('car details stay on the original body and wheel pivots keep their world positions', () => {
  const vehicle = new Vehicle();
  vehicle.init(model());
  assert.ok(vehicle.bodyNode?.getObjectByName('rear-wing'));
  assert.ok(vehicle.bodyNode?.getObjectByName('tail-lamp-1'));
  assert.equal(vehicle.wheels.length, 4);
  for (const wheel of vehicle.wheels) {
    assert.ok(wheel.getObjectByName('tire'));
    assert.ok(wheel.getObjectByName('hub'));
    const expectedX = wheel.name.includes('left') ? 0.275 : -0.275;
    const expectedZ = wheel.name.includes('front') ? 0.4285 : -0.3285;
    const position = wheel.getWorldPosition(new THREE.Vector3());
    assert.ok(Math.abs(position.x - expectedX) < 1e-6);
    assert.ok(Math.abs(position.z - expectedZ) < 1e-6);
  }
});

test('wheels roll by traveled distance at either frame rate and front pivots steer independently', () => {
  const drive = (frames: number): Vehicle => {
    const vehicle = new Vehicle(); vehicle.init(model());
    for (let frame = 0; frame < frames; frame += 1) {
      vehicle.spherePos.z += 2 / frames;
      vehicle.update(1 / frames, { x: 0, z: 0, touchActive: false });
    }
    return vehicle;
  };
  const fast = drive(60); const slow = drive(30);
  assert.ok(Math.abs(fast.wheelBL!.rotation.x - slow.wheelBL!.rotation.x) < 1e-6);
  assert.ok(Math.abs(fast.wheelBL!.rotation.x) > 1);
  const stationary = new Vehicle(); stationary.init(model());
  for (let frame = 0; frame < 20; frame += 1) stationary.update(1 / 60, { x: 1, z: 0, touchActive: false });
  assert.ok(stationary.wheelFL!.parent!.rotation.y < -0.5);
  assert.equal(stationary.wheelFL!.rotation.x, 0);
  for (let frame = 0; frame < 80; frame += 1) stationary.update(1 / 60, { x: 0, z: 0, touchActive: false });
  assert.ok(Math.abs(stationary.wheelFL!.parent!.rotation.y) < 0.001);
});
