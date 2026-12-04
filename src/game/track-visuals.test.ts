import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { addBroadphaseLayer, addObjectLayer, createWorld, createWorldSettings, enableCollision, registerAll, type World } from 'crashcat';
import { buildRampColliders, buildWallColliders } from './racing/Physics';
import { GROUND_Y, ROAD_HALF_WIDTH, TrackPath, UNIT } from './racing/TrackPath';
import { buildTrack, CELL_RAW, GRID_SCALE, ORIENT_DEG, TRACK_CELLS } from './racing/Track';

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

test('the default route places ramps, boost pads and item rows on straights, with matching ramp colliders', () => {
  const path = new TrackPath(null);
  assert.equal(path.length, TRACK_CELLS.length);
  assert.ok(path.ramps.length >= 2 && path.pads.length >= 4 && path.boxRows.length >= 6);
  for (const feature of [...path.ramps, ...path.pads]) {
    const index = path.indexAt(feature.x, feature.z);
    assert.ok(index !== null && !path.nodes[index].corner, 'Features sit on straight road');
  }
  for (const row of path.boxRows) row.points.forEach((point) => assert.ok(path.indexAt(point.x, point.z) !== null));
  const ramp = path.ramps[0];
  assert.equal(path.groundHeight(ramp.x, ramp.z), GROUND_Y + ramp.height / 2);
  assert.equal(path.groundHeight(ramp.x + ramp.width, ramp.z), GROUND_Y);

  registerAll();
  const settings = createWorldSettings();
  const moving = addBroadphaseLayer(settings); const statics = addBroadphaseLayer(settings);
  const movingLayer = addObjectLayer(settings, moving); const staticLayer = addObjectLayer(settings, statics);
  enableCollision(settings, movingLayer, staticLayer);
  const world = createWorld(settings) as World & { _OL_MOVING: number; _OL_STATIC: number };
  world._OL_MOVING = movingLayer; world._OL_STATIC = staticLayer;
  buildWallColliders(world, null);
  const walls = world.bodies.pool.length;
  buildRampColliders(world, path);
  assert.equal(world.bodies.pool.length, walls + path.ramps.length);
});

test('grip follows the painted surface through bends and excludes shoulders within a tile', () => {
  const path = new TrackPath(null);
  assert.equal(path.isOnRoad(path.nodes[0].center.x + ROAD_HALF_WIDTH + 0.3, path.nodes[0].center.z), false);
  assert.equal(path.isOnRoad(10_000, 10_000), false);
  for (const node of path.nodes) {
    assert.ok(path.isOnRoad(node.waypoint.x, node.waypoint.z), 'The racing line stays on asphalt');
    if (!node.corner) continue;

    const yaw = THREE.MathUtils.degToRad(ORIENT_DEG[node.cell[3]]);
    const toWorld = (x: number, z: number) => ({
      x: node.center.x + x * Math.cos(yaw) + z * Math.sin(yaw),
      z: node.center.z - x * Math.sin(yaw) + z * Math.cos(yaw),
    });
    const seam = toWorld(0, UNIT / 2 - 0.01);
    const outerApron = toWorld(UNIT / 2 - 0.05, -UNIT / 2 + 0.05);
    const innerApron = toWorld(-UNIT / 2 + 0.05, UNIT / 2 - 0.05);
    assert.ok(path.isOnRoad(seam.x, seam.z), 'The bend joins the adjacent straight in the center of the port');
    assert.equal(path.isOnRoad(outerApron.x, outerApron.z), false);
    assert.equal(path.isOnRoad(innerApron.x, innerApron.z), false);
  }
});
