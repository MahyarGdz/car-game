import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createKartModel } from './racing/KartModel';
import { Vehicle } from './racing/Vehicle';

test('kart has a low stance, grounded tires and separated front and rear axles', () => {
  const model = createKartModel();
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  assert.ok(size.x > 1.3 && size.x < 1.55);
  assert.ok(size.z > 1.75 && size.z < 2);
  assert.ok(size.y < size.x * 0.6);
  for (const axle of ['front', 'back']) {
    for (const side of ['left', 'right']) {
      const wheel = model.getObjectByName(`wheel-${axle}-${side}`);
      assert.ok(wheel);
      const center = wheel.getWorldPosition(new THREE.Vector3());
      assert.ok(center.x * (side === 'left' ? 1 : -1) > 0.5);
      assert.ok(center.z * (axle === 'front' ? 1 : -1) > 0.5);
      assert.ok(Math.abs(new THREE.Box3().setFromObject(wheel).min.y) < 1e-6);
    }
  }
});

test('integrated kart bodywork retains steering and wheel rotation without truck add-ons', () => {
  const vehicle = new Vehicle();
  vehicle.init(createKartModel());
  assert.ok(vehicle.bodyNode?.getObjectByName('rear-lamps'));
  assert.ok(!vehicle.bodyNode?.getObjectByName('rear-wing'), 'Kart must not inherit the truck wing');
  assert.equal(vehicle.wheels.length, 4);
  assert.ok(vehicle.wheels.every((wheel) => !wheel.getObjectByName('tire')));
  const front = vehicle.wheelFL!;
  const rear = vehicle.wheelBL!;
  const axlePosition = vehicle.visual.worldToLocal(front.getWorldPosition(new THREE.Vector3()));
  vehicle.update(1 / 60, { x: 1, z: 0, touchActive: false });
  assert.ok(front.parent!.rotation.y < 0);
  assert.equal(rear.rotation.y, 0);
  const steeredPosition = vehicle.visual.worldToLocal(front.getWorldPosition(new THREE.Vector3()));
  assert.ok(steeredPosition.distanceTo(axlePosition) < 1e-6);

  const straight = new Vehicle();
  straight.init(createKartModel());
  straight.spherePos.z += 0.58 * 0.355;
  straight.update(1 / 60, { x: 0, z: 0, touchActive: false });
  assert.ok(Math.abs(straight.wheelBL!.rotation.x - 1) < 1e-6);
});
