import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { addBroadphaseLayer, addObjectLayer, createWorld, createWorldSettings, enableCollision, registerAll, type World } from 'crashcat';
import { buildWallColliders } from './racing/Physics';
import { buildTrack, CELL_RAW, getSlalomPylons, GRID_SCALE, TRACK_CELLS } from './racing/Track';

test('off-road details stay outside the circuit and motion can be disabled', () => {
  const scene = new THREE.Scene();
  const animate = buildTrack(scene, {}, null);
  const road = new Set(TRACK_CELLS.map(([x, z]) => `${x},${z}`));
  const unit = CELL_RAW * GRID_SCALE;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  for (const name of ['offroad-grass', 'offroad-rocks']) {
    const props = scene.getObjectByName(name);
    assert.ok(props instanceof THREE.InstancedMesh && props.count > 0);
    for (let index = 0; index < props.count; index += 1) {
      props.getMatrixAt(index, matrix); position.setFromMatrixPosition(matrix);
      assert.equal(road.has(`${Math.floor(position.x / unit)},${Math.floor(position.z / unit)}`), false);
    }
  }
  const guides = scene.getObjectByName('animated-track-guidance') as THREE.Group;
  assert.ok(guides.children.length > 0);
  const flagTip = scene.getObjectByName('marshal-flag-tip') as THREE.Group;
  assert.ok(flagTip);
  animate(0.1, false);
  const flutter = flagTip.rotation.y;
  animate(0.7, false);
  assert.notEqual(flagTip.rotation.y, flutter);
  animate(0.7, true);
  assert.equal(flagTip.rotation.y, 0);
  const guide = guides.children[0].children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  assert.equal(guide.material.opacity, 0.65);
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => material.dispose());
  });
});

test('default slalom has alternating clear gates, matching visuals and physical obstacles', () => {
  const pylons = getSlalomPylons(null);
  const unit = CELL_RAW * GRID_SCALE;
  assert.equal(pylons.length, 6);
  assert.equal(getSlalomPylons(TRACK_CELLS).length, 0, 'URL-selected maps have no default obstacles');
  const centers: number[] = [];
  for (let index = 0; index < pylons.length; index += 2) {
    const [left, right] = [pylons[index], pylons[index + 1]];
    assert.equal(left.z, right.z);
    assert.equal(left.z, (index / 2 + 3.5) * unit, 'Gates sit on the opening straight, away from the finish');
    assert.ok(right.x - left.x - left.radius - right.radius > 2.2, 'A truck-width opening remains between pylons');
    assert.ok(left.x - left.radius > unit / 2 - 2.9 && right.x + right.radius < unit / 2 + 2.9, 'Pylons stay inside road edges');
    const gateCenter = (left.x + right.x) / 2;
    assert.ok(Math.min(Math.abs(left.x - unit / 2), Math.abs(right.x - unit / 2)) < left.radius + 0.5, 'Driving straight would strike a pylon');
    assert.ok(gateCenter - left.x > left.radius + 0.5 && right.x - gateCenter > right.radius + 0.5, 'The physical vehicle sphere fits between pylons');
    centers.push(gateCenter);
  }
  assert.ok(centers[0] > centers[1] && centers[2] > centers[1], 'Openings alternate laterally');

  const scene = new THREE.Scene();
  buildTrack(scene, {}, null);
  const markers = scene.getObjectByName('slalom-obstacles')!.children.filter((child) => child.name === 'slalom-pylon');
  assert.equal(markers.length, pylons.length);
  markers.forEach((marker, index) => {
    assert.equal(marker.position.x, pylons[index].x);
    assert.equal(marker.position.z, pylons[index].z);
  });
  const customScene = new THREE.Scene();
  buildTrack(customScene, {}, TRACK_CELLS);
  assert.equal(customScene.getObjectByName('slalom-obstacles'), undefined);

  registerAll();
  const createTestWorld = (): World & { _OL_MOVING: number; _OL_STATIC: number } => {
    const settings = createWorldSettings();
    const moving = addBroadphaseLayer(settings); const statics = addBroadphaseLayer(settings);
    const movingLayer = addObjectLayer(settings, moving); const staticLayer = addObjectLayer(settings, statics);
    enableCollision(settings, movingLayer, staticLayer);
    const world = createWorld(settings) as World & { _OL_MOVING: number; _OL_STATIC: number };
    world._OL_MOVING = movingLayer; world._OL_STATIC = staticLayer;
    return world;
  };
  const customWorld = createTestWorld();
  const defaultWorld = createTestWorld();
  buildWallColliders(customWorld, TRACK_CELLS);
  buildWallColliders(defaultWorld, null);
  assert.equal(defaultWorld.bodies.pool.length, customWorld.bodies.pool.length + pylons.length);
  pylons.forEach((pylon) => {
    assert.ok(defaultWorld.bodies.pool.some((body) => body.position[0] === pylon.x && body.position[2] === pylon.z));
  });
});
