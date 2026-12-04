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

type EngineVoice = { process: (buffer: Float32Array, length: number, rpm: number, load: number, nitro?: number) => void };
const SAMPLE_RATE = 48_000;
const BLOCK_SIZE = 128;
const engineModule = new URL('../../public/worklets/EngineWorklet.js', import.meta.url).href;

function render(core: EngineVoice, rpm: number, load: number, nitro: number, blocks: number): Float32Array {
  const samples = new Float32Array(blocks * BLOCK_SIZE);
  for (let offset = 0; offset < samples.length; offset += BLOCK_SIZE) {
    core.process(samples.subarray(offset, offset + BLOCK_SIZE), BLOCK_SIZE, rpm, load, nitro);
  }
  return samples;
}

function rms(samples: Float32Array): number {
  return Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
}

function correlation(samples: Float32Array, delay: number): number {
  let energy = 0;
  let repeated = 0;
  for (let index = delay; index < samples.length; index += 1) {
    energy += samples[index] ** 2;
    repeated += samples[index] * samples[index - delay];
  }
  return repeated / energy;
}

test('kart exhaust has one firing per four-stroke cycle and quiets when coasting', async () => {
  const { EngineCore } = await import(engineModule) as { EngineCore: new (sampleRate: number) => EngineVoice };
  const steady = (rpm: number, load: number) => render(new EngineCore(SAMPLE_RATE), rpm, load, 0, 400).subarray(12800);
  const idle = steady(1200, 0);
  const full = steady(6000, 1);
  const coast = steady(6000, 0);
  const idleFiringPeriod = SAMPLE_RATE * 120 / 1200;
  const fullFiringPeriod = SAMPLE_RATE * 120 / 6000;
  assert.ok(correlation(idle, idleFiringPeriod) > 0.9);
  assert.ok(correlation(idle, idleFiringPeriod / 2) < 0.25);
  assert.ok(correlation(full, fullFiringPeriod) > 0.9);
  assert.ok(rms(idle) > 0.02 && rms(idle) < rms(full) * 0.35);
  assert.ok(rms(coast) < rms(full) * 0.4);
  assert.ok(full.every((value) => Math.abs(value) < 0.85));
  assert.ok(rms(full.map((value, index) => value - (full[index - 1] ?? value))) < 0.02);
});

test('nitro adds bounded airflow and fades back to the same exhaust after release', async () => {
  const { EngineCore } = await import(engineModule) as { EngineCore: new (sampleRate: number) => EngineVoice };
  const boosted = new EngineCore(SAMPLE_RATE);
  const bare = new EngineCore(SAMPLE_RATE);
  const nitro = render(boosted, 6000, 1, 1, 350).subarray(12800);
  const normal = render(bare, 6000, 1, 0, 350).subarray(12800);
  const air = nitro.map((value, index) => value - normal[index]);
  assert.ok(rms(air) > 0.02 && rms(air) < rms(normal) * 0.25);
  assert.ok(nitro.every((value) => Math.abs(value) < 0.85));
  assert.ok(rms(air.map((value, index) => value - (air[index - 1] ?? value))) < 0.025);

  const letGo = render(boosted, 6000, 1, 0, 270).subarray(25000);
  const stillBare = render(bare, 6000, 1, 0, 270).subarray(25000);
  assert.ok(rms(letGo.map((value, index) => value - stillBare[index])) < 0.0001);
});
