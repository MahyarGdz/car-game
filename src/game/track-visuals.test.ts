import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { MotionType, ShapeType, addBroadphaseLayer, addObjectLayer, box, createWorld, createWorldSettings, enableCollision, registerAll, rigidBody, updateWorld, type World } from 'crashcat';
import { buildRampColliders, buildWallColliders, createSphereBody } from './racing/Physics';
import { GROUND_Y, ROAD_HALF_WIDTH, TrackPath, UNIT } from './racing/TrackPath';
import { buildTrack, CELL_RAW, FOREST_COURSE_SCALE, FOREST_ROAD_PROFILE, GRID_SCALE, ORIENT_DEG, SPEEDWAY_CELLS, TRACK_CELLS } from './racing/Track';
import { Vehicle } from './racing/Vehicle';

test('off-road details stay outside the circuit and motion can be disabled', () => {
  const scene = new THREE.Scene();
  const animate = buildTrack(scene, {}, null);
  assert.equal(scene.getObjectByName('speedway-braking-boards'), undefined);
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

test('Speedway is a closed course with a long launch and return straight', () => {
  const path = new TrackPath(SPEEDWAY_CELLS);
  const unique = new Set(SPEEDWAY_CELLS.map(([x, z]) => `${x},${z}`));
  assert.equal(unique.size, SPEEDWAY_CELLS.length);
  assert.equal(SPEEDWAY_CELLS.filter((cell) => cell[2] === 'track-finish').length, 1);
  for (const [index, node] of path.nodes.entries()) {
    const next = path.nodes[(index + 1) % path.length];
    assert.ok(Math.hypot(node.exit.x - next.entry.x, node.exit.z - next.entry.z) < 1e-8, 'Each segment joins its successor');
    assert.ok(path.isOnRoad(node.waypoint.x, node.waypoint.z), 'The route stays on asphalt');
  }
  const corners = path.nodes.filter((node) => node.corner);
  assert.equal(corners.length, 4);
  const start = path.nodes[0].center;
  assert.ok(Math.hypot(corners[0].entry.x - start.x, corners[0].entry.z - start.z) >= 700);
  const [beforeReturn, afterReturn] = corners.slice(1, 3);
  assert.ok(Math.hypot(afterReturn.entry.x - beforeReturn.exit.x, afterReturn.entry.z - beforeReturn.exit.z) >= 700);
});

test('Speedway brackets both long braking approaches with correctly placed distance boards', () => {
  const scene = new THREE.Scene();
  buildTrack(scene, {}, SPEEDWAY_CELLS, 'speedway');
  const boards = scene.getObjectByName('speedway-braking-boards');
  assert.ok(boards);
  const path = new TrackPath(SPEEDWAY_CELLS);
  const distancesByCorner = new Map<number, number[]>();
  const worldNormal = new THREE.Vector3();
  for (const sign of boards.children) {
    const cornerIndex: number = sign.userData.cornerIndex;
    const meters: number = sign.userData.distanceMeters;
    const { entry, center, corner } = path.nodes[cornerIndex];
    assert.ok(corner);
    const inX = Math.sign(center.x - entry.x);
    const inZ = Math.sign(center.z - entry.z);
    const x = entry.x - sign.position.x;
    const z = entry.z - sign.position.z;
    assert.ok(Math.abs((x * inX + z * inZ) - meters) < 1e-8, 'The number measures distance to turn entry');
    assert.ok(Math.abs(x * inZ - z * inX) > UNIT / 2 + 2, 'The board is beyond the rail');
    sign.getWorldDirection(worldNormal);
    assert.ok(worldNormal.x * inX + worldNormal.z * inZ < -0.99, 'The text faces approaching drivers');
    const distances = distancesByCorner.get(cornerIndex) ?? [];
    distances.push(meters);
    distancesByCorner.set(cornerIndex, distances);
  }
  const fullApproaches = [...distancesByCorner.values()].filter((distances) => distances.includes(250));
  assert.equal(fullApproaches.length, 2);
  for (const distances of fullApproaches) {
    assert.deepEqual(distances, [250, 250, 200, 200, 150, 150, 100, 100, 50, 50]);
  }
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

test('Forest bends share a 14.8 m paved width and matching visual and physical rails', () => {
  const scale = FOREST_COURSE_SCALE;
  const profile = FOREST_ROAD_PROFILE;
  const path = new TrackPath(null, profile.halfWidth);
  const legacy = new TrackPath(TRACK_CELLS);
  const course = new THREE.Group();
  course.scale.set(scale, 1, scale);
  buildTrack(course, {}, null, 'forest', profile);
  course.updateMatrixWorld(true);

  const straight = path.nodes[0].center;
  const shoulderX = straight.x + (profile.halfWidth + ROAD_HALF_WIDTH) / 2;
  assert.equal(path.isOnRoad(shoulderX, straight.z), false);
  assert.equal(legacy.isOnRoad(shoulderX, straight.z), true);
  const paved = course.getObjectByName('race-surface-markings')?.children.find(mesh =>
    mesh instanceof THREE.InstancedMesh && mesh.geometry instanceof THREE.PlaneGeometry &&
    mesh.material instanceof THREE.MeshStandardMaterial && mesh.material.color.getHex() === 0x344653,
  );
  assert.ok(paved instanceof THREE.InstancedMesh && paved.geometry instanceof THREE.PlaneGeometry);
  assert.ok(Math.abs(paved.geometry.parameters.width * scale - 14.8) < 1e-8);

  registerAll();
  const settings = createWorldSettings();
  const fixed = addObjectLayer(settings, addBroadphaseLayer(settings));
  const world = Object.assign(createWorld(settings), { _OL_MOVING: fixed, _OL_STATIC: fixed });
  buildWallColliders(world, null, scale, profile);
  const target = new THREE.Vector3(straight.x * scale + 9.1, GROUND_Y + 0.45, straight.z * scale);
  const rail = world.bodies.pool.find(body => Math.hypot(body.position[0] - target.x, body.position[2] - target.z) < 1e-8);
  assert.ok(rail?.shape.type === ShapeType.BOX);
  assert.ok(Math.abs(rail.shape.halfExtents[0] * 2 - 0.72) < 1e-8);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  let visibleRail = false;
  course.traverse(mesh => {
    if (!(mesh instanceof THREE.InstancedMesh) || !(mesh.geometry instanceof THREE.BoxGeometry)) return;
    for (let index = 0; index < mesh.count; index += 1) {
      mesh.getMatrixAt(index, matrix);
      position.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
      if (Math.hypot(position.x - target.x, position.z - target.z) < 1e-5) visibleRail = true;
    }
  });
  assert.ok(visibleRail);
});

test('a moving kart can drive the wider Forest turn on asphalt without contacting either rail', () => {
  registerAll();
  const scale = FOREST_COURSE_SCALE;
  const path = new TrackPath(null, FOREST_ROAD_PROFILE.halfWidth);
  const settings = createWorldSettings();
  settings.gravity = [0, -9.81, 0];
  const moving = addObjectLayer(settings, addBroadphaseLayer(settings));
  const fixed = addObjectLayer(settings, addBroadphaseLayer(settings));
  enableCollision(settings, moving, fixed);
  const world = Object.assign(createWorld(settings), { _OL_MOVING: moving, _OL_STATIC: fixed });
  buildWallColliders(world, null, scale, FOREST_ROAD_PROFILE);
  rigidBody.create(world, {
    shape: box.create({ halfExtents: [400, 0.01, 400] }), motionType: MotionType.STATIC,
    objectLayer: fixed, position: [0, GROUND_Y - 0.01, 0], friction: 5, restitution: 0,
  });

  // The first bend enters from the south and exits to the west.
  const bend = path.nodes.find(node => node.corner)!;
  const radius = UNIT * scale / 2;
  const arcX = bend.exit.x * scale;
  const arcZ = bend.entry.z * scale;
  const arcLength = radius * Math.PI / 2;
  const spawn: [number, number, number] = [bend.entry.x * scale, GROUND_Y + 0.5, arcZ - 20];
  const kart = new Vehicle(spawn);
  const body = createSphereBody(world, spawn);
  kart.rigidBody = body;
  kart.physicsWorld = world;
  kart.linearSpeed = 1.16;
  rigidBody.setLinearVelocity(world, body, [0, 0, 10.5]);
  rigidBody.setAngularVelocity(world, body, [21, 0, 0]);

  let railHits = 0;
  const contact: Parameters<typeof updateWorld>[1] = { onContactAdded(_a, _b, manifold) {
    if (Math.abs(manifold.worldSpaceNormal[1]) < 0.5) railHits++;
  } };
  const forward = new THREE.Vector3();
  for (let frame = 0; frame < 320 && kart.spherePos.x > arcX - 10; frame += 1) {
    const x = kart.spherePos.x - arcX;
    const z = kart.spherePos.z - arcZ;
    const progress = z < 0 ? z : x < 0 ? arcLength - x : radius * Math.atan2(z, x);
    const ahead = progress + 6;
    const angle = THREE.MathUtils.clamp(ahead / radius, 0, Math.PI / 2);
    const targetX = radius * Math.cos(angle) - Math.max(0, ahead - arcLength);
    const targetZ = radius * Math.sin(angle) + Math.min(0, ahead);
    const targetHeading = Math.atan2(targetX - x, targetZ - z);
    forward.set(0, 0, 1).applyQuaternion(kart.container.quaternion);
    const difference = targetHeading - Math.atan2(forward.x, forward.z);
    const steer = -Math.atan2(Math.sin(difference), Math.cos(difference)) * 1.6;
    updateWorld(world, contact, 1 / 60);
    kart.offRoad = !path.isOnRoad(body.position[0] / scale, body.position[2] / scale);
    kart.update(1 / 60, { x: THREE.MathUtils.clamp(steer, -1, 1), z: 0.55, touchActive: false });
    assert.equal(kart.offRoad, false);
  }
  assert.equal(railHits, 0);
  assert.ok(kart.spherePos.x <= arcX - 10);
  assert.ok(kart.sphereVel.x < -10);
});
