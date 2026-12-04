import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildCoastScenery } from './racing/CoastScenery';
import { COAST_BRIDGE, COAST_CELLS, COAST_DECK_HALF_WIDTH, coastHeight, forEachCoastBarrier, forEachCoastRoadSegment } from './racing/CoastCourse';
import { ROAD_HALF_WIDTH } from './racing/Track';
import { UNIT } from './racing/TrackPath';

test('coastal scenery follows shared road and barrier geometry while the bridge spans open water', () => {
  const scene = new THREE.Scene();
  const animate = buildCoastScenery(scene);
  const ocean = scene.getObjectByName('coast-ocean');
  assert.ok(ocean instanceof THREE.Mesh && ocean.position.y < COAST_BRIDGE.deckY - 10);
  const deck = scene.getObjectByName('coast-bridge-deck');
  assert.ok(deck instanceof THREE.Mesh);
  const box = new THREE.Box3().setFromObject(deck);
  assert.ok(box.min.z < COAST_BRIDGE.startZ && box.max.z > COAST_BRIDGE.endZ);
  assert.ok(box.max.y < COAST_BRIDGE.deckY);
  const towers = scene.getObjectByName('coast-bridge-towers');
  assert.ok(towers instanceof THREE.InstancedMesh && towers.count === 4);
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3();
  for (let i = 0; i < towers.count; i++) {
    towers.getMatrixAt(i, matrix); position.setFromMatrixPosition(matrix);
    assert.ok(Math.abs(position.x - COAST_BRIDGE.x) - 0.575 > ROAD_HALF_WIDTH);
    assert.ok(position.z >= COAST_BRIDGE.startZ && position.z <= COAST_BRIDGE.endZ);
  }
  assert.ok(scene.getObjectByName('coast-bridge-cable--1'));
  assert.ok(scene.getObjectByName('coast-bridge-cable-1'));
  const truss = scene.getObjectByName('coast-bridge-truss');
  assert.ok(truss instanceof THREE.InstancedMesh && truss.count === 20);
  assert.ok(scene.getObjectByName('coast-rocky-shore'));
  assert.ok(scene.getObjectByName('coast-shallows'));
  assert.ok(scene.getObjectByName('coast-shore-foam'));
  const road = scene.getObjectByName('coast-asphalt');
  assert.ok(road instanceof THREE.Mesh);
  const attr = road.geometry.getAttribute('position');
  let first: [number, number, number] | null = null, segments = 0;
  forEachCoastRoadSegment(({ leftStart, rightStart }) => {
    if (!first) {
      const edge = (1 - ROAD_HALF_WIDTH / COAST_DECK_HALF_WIDTH) / 2;
      first = [THREE.MathUtils.lerp(leftStart[0], rightStart[0], edge), THREE.MathUtils.lerp(leftStart[1], rightStart[1], edge) + 0.015, THREE.MathUtils.lerp(leftStart[2], rightStart[2], edge)];
    }
    segments++;
  });
  assert.equal(attr.count, segments * 6);
  assert.ok(first);
  assert.ok(Math.abs(attr.getX(0) - first[0]) < 1e-4 && Math.abs(attr.getY(0) - first[1]) < 1e-4 && Math.abs(attr.getZ(0) - first[2]) < 1e-4);
  const barriers = scene.getObjectByName('coast-crash-barriers');
  assert.ok(barriers instanceof THREE.InstancedMesh);
  let count = 0;
  forEachCoastBarrier((barrier) => {
    barriers.getMatrixAt(count, matrix); position.setFromMatrixPosition(matrix);
    assert.ok(position.distanceTo(new THREE.Vector3(barrier.x, barrier.y, barrier.z)) < 1e-3);
    count++;
  });
  assert.equal(barriers.count, count);
  const foam = scene.getObjectByName('coast-wave-foam');
  assert.ok(foam instanceof THREE.InstancedMesh && foam.material instanceof THREE.MeshStandardMaterial);
  animate(1, false); const moving = foam.material.opacity;
  animate(1, true); assert.equal(foam.material.opacity, 0.55); assert.notEqual(moving, 0.55);
});

test('coastal vegetation stays outside every road tile', () => {
  const scene = new THREE.Scene(); buildCoastScenery(scene);
  const roadCells = new Set(COAST_CELLS.map(([x, z]) => `${x},${z}`));
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3();
  for (const name of ['coast-pine-trunks', 'coast-pine-canopies', 'coast-rocks']) {
    const object = scene.getObjectByName(name);
    assert.ok(object instanceof THREE.InstancedMesh && object.count > 0);
    for (let i = 0; i < object.count; i++) {
      object.getMatrixAt(i, matrix); position.setFromMatrixPosition(matrix);
      assert.equal(roadCells.has(`${Math.floor(position.x / UNIT)},${Math.floor(position.z / UNIT)}`), false);
      assert.ok(position.y >= coastHeight(position.x, position.z) - 0.7);
    }
  }
});

test('broad mountain ridges stay outside the driveable course corridor', () => {
  const scene = new THREE.Scene(); buildCoastScenery(scene);
  const ridge = scene.getObjectByName('coast-mountain-ridges');
  assert.ok(ridge instanceof THREE.Mesh);
  const vertices = ridge.geometry.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), z = vertices.getZ(i);
    const closest = Math.min(...COAST_CELLS.map(([gx, gz]) => Math.hypot((gx + 0.5) * UNIT - x, (gz + 0.5) * UNIT - z)));
    assert.ok(closest > UNIT, 'Ridge geometry stays beyond the road tiles');
  }
});
