import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createKartModel } from './racing/KartModel';
import { KART_ROSTER } from './racing/KartRoster';
import { Vehicle } from './racing/Vehicle';

test('all garage karts share a low stance, grounded tires and separated axles', () => {
  for (const { id } of KART_ROSTER) {
    const model = createKartModel(undefined, id);
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    assert.ok(size.x > 1.3 && size.x < 1.55, id);
    assert.ok(size.z > 1.75 && size.z < 2, id);
    assert.ok(size.y < size.x * 0.6, id);
    for (const axle of ['front', 'back']) {
      for (const side of ['left', 'right']) {
        const wheel = model.getObjectByName(`wheel-${axle}-${side}`);
        assert.ok(wheel);
        const center = wheel.getWorldPosition(new THREE.Vector3());
        assert.ok(center.x * (side === 'left' ? 1 : -1) > 0.5, id);
        assert.ok(center.z * (axle === 'front' ? 1 : -1) > 0.5, id);
        assert.ok(Math.abs(new THREE.Box3().setFromObject(wheel).min.y) < 1e-6, id);
      }
    }
  }
});

test('Ember has broader bodywork and taller painted fins than Glacier', () => {
  const ember = createKartModel(undefined, 'ember');
  const glacier = createKartModel(undefined, 'glacier');
  const paintedBounds = (kart: THREE.Group): THREE.Box3 => {
    const paintedBody = kart.getObjectByName('body')?.getObjectByName('painted-bodywork');
    assert.ok(paintedBody);
    return new THREE.Box3().setFromObject(paintedBody);
  };
  const emberBody = paintedBounds(ember);
  const glacierBody = paintedBounds(glacier);
  assert.ok(emberBody.max.y - glacierBody.max.y > 0.14);
  assert.ok(emberBody.getSize(new THREE.Vector3()).x - glacierBody.getSize(new THREE.Vector3()).x > 0.1);
});

test('paint override still leaves the selected body geometry in place', () => {
  const custom = createKartModel(0x7f44be, 'glacier');
  const paintedBody = custom.getObjectByName('body')?.getObjectByName('painted-bodywork');
  assert.ok(paintedBody instanceof THREE.Mesh);
  assert.equal(paintedBody.material.color.getHex(), 0x7f44be);
  assert.ok(custom.getObjectByName('glacier-navy-trim'));
});

test('integrated kart bodywork retains steering and wheel rotation without truck add-ons', () => {
  for (const { id } of KART_ROSTER) {
    const vehicle = new Vehicle();
    vehicle.init(createKartModel(undefined, id));
    assert.ok(vehicle.bodyNode?.getObjectByName('rear-lamps'), id);
    assert.ok(!vehicle.bodyNode?.getObjectByName('rear-wing'), 'Kart must not inherit the truck wing');
    assert.equal(vehicle.wheels.length, 4);
    assert.ok(vehicle.wheels.every((wheel) => !wheel.getObjectByName('tire')));
    const front = vehicle.wheelFL!;
    const rear = vehicle.wheelBL!;
    const axlePosition = vehicle.visual.worldToLocal(front.getWorldPosition(new THREE.Vector3()));
    vehicle.update(1 / 60, { x: 1, z: 0, touchActive: false });
    assert.ok(front.parent!.rotation.y < 0, id);
    assert.equal(rear.rotation.y, 0, id);
    const steeredPosition = vehicle.visual.worldToLocal(front.getWorldPosition(new THREE.Vector3()));
    assert.ok(steeredPosition.distanceTo(axlePosition) < 1e-6, id);

    const straight = new Vehicle();
    straight.init(createKartModel(undefined, id));
    straight.spherePos.z += 0.58 * 0.355;
    straight.update(1 / 60, { x: 0, z: 0, touchActive: false });
    assert.ok(Math.abs(straight.wheelBL!.rotation.x - 1) < 1e-6, id);
  }
});
