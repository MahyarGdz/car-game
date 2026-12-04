import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { DriftMarks } from './racing/DriftMarks';
import { Vehicle } from './racing/Vehicle';
import { CELL_RAW, DEFAULT_TRACK_ID, GRID_SCALE, buildTrack, computeSpawnPosition, decodeCells, encodeCells, TRACK_CELLS, type Orientation } from './racing/Track';
import { automaticGear, engineRpm, RPM_IDLE, RPM_MAX, type Gear } from './racing/Transmission';
import { LapTracker, driveFrameSeconds, formatRaceTime, hasVisitedRequiredCells, isForwardFinishCrossing } from './racing/timing';

test('driving keeps real time at eight fps and only advances after the starting signal', () => {
  let elapsed = 0;
  for (let frame = 0; frame < 8; frame++) elapsed += driveFrameSeconds(frame * 125, (frame + 1) * 125);
  assert.equal(elapsed, 1);
  assert.equal(driveFrameSeconds(100, 225, 200), 0.025);
  assert.equal(driveFrameSeconds(100, 225, 300), 0);
  assert.equal(driveFrameSeconds(100, 3100), 0.25);
});

test('formats lap times with minutes and hundredths', () => {
  assert.equal(formatRaceTime(65.2), '1:05.20');
  assert.equal(formatRaceTime(null), '0:00.00');
});

test('counts only a forward, on-track, non-teleporting finish crossing', () => {
  assert.equal(isForwardFinishCrossing(true, 0.1, 2, 8, 0.2), true);
  assert.equal(isForwardFinishCrossing(false, 0.1, 2, 8, 0.2), false);
  assert.equal(isForwardFinishCrossing(true, 0.1, 4.1, 8, 0.2), false);
  assert.equal(isForwardFinishCrossing(true, 0.1, 2, 8, 6), false);
});

test('a lap cannot complete until every required track cell is visited', () => {
  const required = new Set(['0,0', '0,1', '1,1']);
  assert.equal(hasVisitedRequiredCells(new Set(['0,0', '0,1']), required), false);
  assert.equal(hasVisitedRequiredCells(new Set(['0,0', '0,1', '1,1']), required), true);
});

test('custom track codec preserves the circuit and rejects empty or truncated maps', () => {
  assert.deepEqual(decodeCells(encodeCells(TRACK_CELLS)), TRACK_CELLS);
  assert.throws(() => decodeCells(''));
  assert.throws(() => decodeCells(btoa('ab')));
});

test('the default kart circuit is one closed loop with connected ports and an open launch straight', () => {
  const directions: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const cornerPorts: Record<Orientation, number[]> = { 0: [2, 3], 10: [0, 1], 16: [1, 2], 22: [0, 3] };
  const cells = new Map(TRACK_CELLS.map((cell) => [`${cell[0]},${cell[1]}`, cell]));
  const ports = (cell: (typeof TRACK_CELLS)[number]): number[] => cell[2] === 'track-corner' ? cornerPorts[cell[3]] : cell[3] === 0 || cell[3] === 10 ? [0, 2] : [1, 3];
  assert.equal(cells.size, TRACK_CELLS.length, 'No overlapping road tiles');
  assert.ok(TRACK_CELLS.length * CELL_RAW * GRID_SCALE > 900, 'The course has room for varied sections');
  assert.ok(TRACK_CELLS.length * CELL_RAW * GRID_SCALE < 1_180, 'The course keeps lap length in check');
  assert.equal(TRACK_CELLS.filter((cell) => cell[2] === 'track-finish').length, 1);
  const visited = new Set<string>();
  const queue = [TRACK_CELLS[0]];
  while (queue.length) {
    const cell = queue.pop()!;
    const key = `${cell[0]},${cell[1]}`;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const direction of ports(cell)) {
      const [dx, dz] = directions[direction];
      const neighbor = cells.get(`${cell[0] + dx},${cell[1] + dz}`);
      assert.ok(neighbor, `Road port at ${key} must connect to a neighbor`);
      assert.ok(ports(neighbor).includes((direction + 2) % 4), `Neighbor at ${neighbor[0]},${neighbor[1]} must connect back to ${key}`);
      queue.push(neighbor);
    }
  }
  assert.equal(visited.size, cells.size, 'Every degree-two tile belongs to the same closed loop');
  let leftTurns = 0; let rightTurns = 0;
  TRACK_CELLS.forEach((cell, index) => {
    const previous = TRACK_CELLS[(index + TRACK_CELLS.length - 1) % TRACK_CELLS.length];
    const next = TRACK_CELLS[(index + 1) % TRACK_CELLS.length];
    assert.equal(Math.abs(next[0] - cell[0]) + Math.abs(next[1] - cell[1]), 1, 'The driving order has no jumps');
    const turn = (cell[0] - previous[0]) * (next[1] - cell[1]) - (cell[1] - previous[1]) * (next[0] - cell[0]);
    if (turn < 0) leftTurns += 1;
    if (turn > 0) rightTurns += 1;
  });
  assert.ok(leftTurns >= 2 && rightTurns >= 2, 'The offset section introduces turns in both directions');
  assert.ok(Math.max(...TRACK_CELLS.map(([x]) => x)) - Math.min(...TRACK_CELLS.map(([x]) => x)) >= 16);
  assert.ok(Math.max(...TRACK_CELLS.map(([, z]) => z)) - Math.min(...TRACK_CELLS.map(([, z]) => z)) >= 16);
  const spawn = computeSpawnPosition(null);
  const unit = CELL_RAW * GRID_SCALE;
  assert.deepEqual(spawn, { position: [unit / 2, 0.5, unit / 2], angle: 0 });
  for (let z = 1; z <= 6; z += 1) assert.deepEqual(cells.get(`0,${z}`), [0, z, 'track-straight', 0]);
});

test('default scenery leaves every road tile clear', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial();
  const models: Record<string, THREE.Object3D> = {};
  for (const name of ['decoration-empty', 'decoration-forest', 'decoration-tents', 'vehicle-truck-green', 'vehicle-truck-purple', 'vehicle-truck-red']) {
    models[name] = new THREE.Mesh(geometry, material); models[name].name = name;
  }
  buildTrack(scene, models, null);
  const road = new Set(TRACK_CELLS.map(([x, z]) => `${x},${z}`));
  const matrix = new THREE.Matrix4(); const position = new THREE.Vector3();
  let decorationCount = 0;
  scene.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.geometry === geometry) {
      for (let index = 0; index < object.count; index += 1) {
        object.getMatrixAt(index, matrix); position.setFromMatrixPosition(matrix);
        assert.equal(road.has(`${Math.floor(position.x / CELL_RAW)},${Math.floor(position.z / CELL_RAW)}`), false);
        decorationCount += 1;
      }
    }
  });
  assert.ok(decorationCount > 100);
  scene.traverse((object) => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach((value) => value.dispose()); } });
});

test('the new default circuit ignores old records and only records a lap after the whole long route', () => {
  const saved = new Map<string, string>([
    ['brickline.bestLap.default', '1'],
    ['brickline.driftMarks.default', JSON.stringify({ v: 1, trails: [Array(18).fill(1), []] })],
  ]);
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const events = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  const scene = new THREE.Scene();
  const marks = new DriftMarks(scene, null);
  try {
    assert.equal((scene.children[0] as THREE.Mesh<THREE.BufferGeometry>).geometry.drawRange.count, 0);
    const lap = new LapTracker(null, null);
    assert.equal(lap.best, null);
    const [x, , z] = computeSpawnPosition(null).position;
    const position = new THREE.Vector3(x, 0.5, z - 0.1);
    lap.update(1, position, true);
    assert.equal(lap.update(1, position.setZ(z + 0.1), true), false, 'Crossing the gate alone cannot bank a lap');
    for (const [gridX, gridZ] of TRACK_CELLS.slice(1)) {
      position.set((gridX + 0.5) * CELL_RAW * GRID_SCALE, 0.5, (gridZ + 0.5) * CELL_RAW * GRID_SCALE);
      assert.equal(lap.update(1, position, true), false);
    }
    lap.update(1, position.set(x, 0.5, z - 0.1), true);
    assert.equal(lap.update(1, position.setZ(z + 0.1), true), true);
    assert.equal(lap.lap, 2);
    assert.equal(saved.get(`brickline.bestLap.${DEFAULT_TRACK_ID}`), String(lap.best));
    assert.equal(saved.get('brickline.bestLap.default'), '1');
    const vehicle = new Vehicle();
    vehicle.wheelBL = new THREE.Object3D(); vehicle.wheelBR = new THREE.Object3D();
    vehicle.linearSpeed = 1; vehicle.driftIntensity = 1;
    marks.update(1 / 60, vehicle);
    vehicle.wheelBL.position.z = 0.1; vehicle.wheelBR.position.z = 0.1;
    marks.update(1 / 60, vehicle);
    events.dispatchEvent(new Event('pagehide'));
    assert.ok(saved.has(`brickline.driftMarks.${DEFAULT_TRACK_ID}`));
  } finally {
    marks.dispose();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('automatic gears climb, hold with hysteresis, and downshift as speed falls', () => {
  assert.equal(automaticGear(1, 7.5, 1), 2);
  assert.equal(automaticGear(2, 7.5, 1), 2);
  assert.equal(automaticGear(2, 4, 1), 1);
  assert.equal(automaticGear(1, 6, 0.3), 2);
  assert.equal(automaticGear(1, 6, 1), 1);
  assert.equal(automaticGear(5, 30, 1), 5);
  assert.equal(automaticGear(3, 2, -1), 2);
  assert.equal(automaticGear(1, 1, -1), 1);
  assert.equal(automaticGear(1, 0, -1), -1);
  assert.equal(automaticGear(-1, -2, 0), -1);
  assert.equal(automaticGear(-1, 0, 1), 1);
});

test('RPM rises with wheel speed, falls on upshift, and stays bounded at idle/reverse/redline', () => {
  assert.equal(engineRpm(1, 0, 0), RPM_IDLE);
  assert.ok(engineRpm(1, 0, 1) > RPM_IDLE);
  assert.ok(engineRpm(1, 3.3, 1) > engineRpm(1, 1, 1));
  assert.ok(engineRpm(2, 3.3, 1) < engineRpm(1, 3.3, 1) - 900);
  assert.ok(engineRpm(2, 2.2, -1) < engineRpm(1, 2.2, -1));
  assert.equal(engineRpm(-1, 0, 1), RPM_IDLE);
  assert.ok(engineRpm(-1, -2, -1) > RPM_IDLE);
  assert.equal(engineRpm(5, 200, 1), RPM_MAX);
});

test('automatic launch holds each gear and reaches fifth near top speed', () => {
  const vehicle = new Vehicle();
  let previousGear: Gear = 1;
  const shiftTimes: number[] = [];
  for (let frame = 1; frame <= 600; frame += 1) {
    vehicle.update(1 / 60, { x: 0, z: 1, touchActive: false });
    if (vehicle.gear !== previousGear) { shiftTimes.push(frame / 60); previousGear = vehicle.gear; }
  }
  assert.equal(vehicle.gear, 5);
  assert.equal(shiftTimes.length, 4);
  assert.ok(shiftTimes[0] >= 0.55, 'First gear should last through launch');
  for (let index = 1; index < shiftTimes.length; index += 1) assert.ok(shiftTimes[index] - shiftTimes[index - 1] >= 0.69);
  assert.ok(shiftTimes[3] >= 4 && shiftTimes[3] <= 7);
  assert.ok(vehicle.rpm > 4500);
  assert.equal(vehicle.sphereVel.length(), 0, 'This idealized launch does not attach a physics body');
});

test('drift marks persist per map without drawing across inactive driving or resets', () => {
  const saved = new Map<string, string>();
  const events = new EventTarget();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  const marks: DriftMarks[] = [];
  try {
    const scene = new THREE.Scene();
    const drift = new DriftMarks(scene, 'test-circuit'); marks.push(drift);
    const vehicle = new Vehicle();
    vehicle.wheelBL = new THREE.Object3D(); vehicle.wheelBR = new THREE.Object3D();
    vehicle.linearSpeed = 1; vehicle.driftIntensity = 1;
    drift.update(1 / 60, vehicle);
    vehicle.wheelBL.position.z = 0.1; vehicle.wheelBR.position.z = 0.1;
    drift.update(1 / 60, vehicle);
    const trail = scene.children[0] as THREE.Mesh<THREE.BufferGeometry>;
    assert.equal(trail.geometry.drawRange.count, 6);
    vehicle.driftIntensity = 0; drift.update(1 / 60, vehicle);
    vehicle.wheelBL.position.z = 1; vehicle.wheelBR.position.z = 1;
    vehicle.driftIntensity = 1; drift.update(1 / 60, vehicle);
    assert.equal(trail.geometry.drawRange.count, 6);
    vehicle.wheelBL.position.z = 20; vehicle.wheelBR.position.z = 20;
    drift.update(1 / 60, vehicle);
    assert.equal(trail.geometry.drawRange.count, 6);
    events.dispatchEvent(new Event('pagehide'));
    assert.equal(saved.size, 1);
    const restoredScene = new THREE.Scene();
    marks.push(new DriftMarks(restoredScene, 'test-circuit'));
    const restored = restoredScene.children[0] as THREE.Mesh<THREE.BufferGeometry>;
    assert.equal(restored.geometry.drawRange.count, 6);
    assert.ok(Math.abs(restored.geometry.attributes.position.getZ(2) - 0.1) < 0.001);
    const otherScene = new THREE.Scene(); marks.push(new DriftMarks(otherScene, 'other-circuit'));
    assert.equal((otherScene.children[0] as THREE.Mesh<THREE.BufferGeometry>).geometry.drawRange.count, 0);
    saved.set('brickline.driftMarks.corrupted', '{"v":1,"trails":[["bad"]]}');
    const corruptedScene = new THREE.Scene(); marks.push(new DriftMarks(corruptedScene, 'corrupted'));
    assert.equal((corruptedScene.children[0] as THREE.Mesh<THREE.BufferGeometry>).geometry.drawRange.count, 0);
  } finally {
    marks.forEach((mark) => mark.dispose());
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
