import assert from 'node:assert/strict';
import test from 'node:test';
import { addBroadphaseLayer, addObjectLayer, createWorld, createWorldSettings, registerAll, type World } from 'crashcat';
import { createSphereBody } from './racing/Physics';
import { Vehicle } from './racing/Vehicle';

test('upshifts dip engine load briefly and then recover at lower revs', () => {
  const vehicle = new Vehicle();
  const input = { x: 0, z: 1, touchActive: false };
  let beforeShiftRpm = 0;
  for (let frame = 0; frame < 120; frame += 1) {
    beforeShiftRpm = vehicle.rpm;
    vehicle.update(1 / 60, input);
    if (vehicle.gear === 2) break;
  }
  assert.equal(vehicle.gear, 2);
  assert.ok(vehicle.rpm < beforeShiftRpm - 500);
  assert.equal(vehicle.engineLoad, 0.2);
  for (let frame = 0; frame < 12; frame += 1) vehicle.update(1 / 60, input);
  assert.equal(vehicle.gear, 2);
  assert.equal(vehicle.engineLoad, 1);
});

test('tire slip depends on actual sideways travel, not steering alone', () => {
  const vehicle = new Vehicle();
  vehicle.update(1 / 60, { x: 1, z: 1, touchActive: false });
  assert.equal(vehicle.driftIntensity, 0);
  vehicle.spherePos.x += 0.1;
  vehicle.update(1 / 60, { x: 0, z: 1, touchActive: false });
  assert.ok(vehicle.driftIntensity > 0.5);
  vehicle.spherePos.z += 0.1;
  vehicle.update(1 / 60, { x: 0, z: 1, touchActive: false });
  assert.ok(vehicle.driftIntensity < 0.5);
});

test('a car held against a barrier revs but cannot shift through the gears', () => {
  registerAll();
  const settings = createWorldSettings();
  const moving = addBroadphaseLayer(settings);
  const layer = addObjectLayer(settings, moving);
  const world = createWorld(settings) as World & { _OL_MOVING: number; _OL_STATIC: number };
  world._OL_MOVING = layer;
  const vehicle = new Vehicle();
  vehicle.rigidBody = createSphereBody(world, [3.5, 0.5, 5]);
  vehicle.physicsWorld = world;
  for (let frame = 0; frame < 600; frame += 1) vehicle.update(1 / 60, { x: 0, z: 1, touchActive: false });
  assert.equal(vehicle.gear, 1);
  assert.ok(vehicle.rpm > 1500 && vehicle.rpm < 4500);
});

test('engine waveform remains bounded and avoids sharp high-frequency crackle', async () => {
  const { EngineCore } = await import(new URL('../../public/worklets/EngineWorklet.js', import.meta.url).href) as {
    EngineCore: new (sampleRate: number) => { process: (buffer: Float32Array, length: number, rpm: number, load: number) => void };
  };
  const render = (rpm: number, load: number) => {
    const core = new EngineCore(48_000);
    const buffer = new Float32Array(128);
    let peak = 0; let sum = 0; let difference = 0; let previous = 0; let samples = 0;
    for (let block = 0; block < 400; block += 1) {
      core.process(buffer, buffer.length, rpm, load);
      if (block < 100) continue;
      for (const value of buffer) {
        peak = Math.max(peak, Math.abs(value));
        sum += value * value;
        difference += (value - previous) ** 2;
        previous = value;
        samples += 1;
      }
    }
    return { peak, rms: Math.sqrt(sum / samples), differenceRms: Math.sqrt(difference / samples) };
  };
  const full = render(6000, 1);
  const coast = render(5500, 0);
  assert.ok(full.peak < 0.9);
  assert.ok(full.rms > 0.2 && full.rms < 0.5);
  assert.ok(full.differenceRms < 0.06);
  assert.ok(coast.rms < full.rms * 0.6);
});
