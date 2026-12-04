import { MotionQuality, MotionType, box, rigidBody, sphere, type ContactManifold, type RigidBody, type World } from 'crashcat';
import * as THREE from 'three';
import { CELL_RAW, GRID_SCALE, ORIENT_DEG, TRACK_CELLS, type TrackCell } from './Track';
import { GROUND_Y, type TrackPath } from './TrackPath';

type PhysicsWorld = World & { _OL_MOVING: number; _OL_STATIC: number };
type Vector3Tuple = [number, number, number];
type QuaternionTuple = [number, number, number, number];

/** Pre-solve closing speed into a wall or another kart, in scene metres per second. */
export function raceImpactSpeed(bodyA: RigidBody, bodyB: RigidBody, manifold: ContactManifold): number {
  const [nx, ny, nz] = manifold.worldSpaceNormal;
  if (Math.abs(ny) > 0.6) return 0;
  // Crashcat 0.0.5 can swap the CCD callback bodies without flipping the normal.
  const [ax, ay, az] = bodyA.position;
  const [bx, by, bz] = bodyB.position;
  const direction = nx * (bx - ax) + ny * (by - ay) + nz * (bz - az) < 0 ? -1 : 1;
  const velocityA = bodyA.motionProperties.linearVelocity;
  const velocityB = bodyB.motionProperties.linearVelocity;
  const closingSpeed = (velocityA[0] - velocityB[0]) * nx + (velocityA[2] - velocityB[2]) * nz;
  return Math.max(0, direction * closingSpeed);
}

/** Builds the same continuous curb walls as the imported Kenney circuit. */
export function buildWallColliders(world: PhysicsWorld, customCells: TrackCell[] | null): void {
  const cellHalf = CELL_RAW / 2;
  const wallHalfThickness = 0.25;
  const wallX = 4.75;
  const wallHalfHeight = 1.5;
  const wallY = (0.5 + wallHalfHeight) * GRID_SCALE - 0.5;
  const halfThickness = wallHalfThickness * GRID_SCALE;
  const halfHeight = wallHalfHeight * GRID_SCALE;
  const halfLength = cellHalf * GRID_SCALE;
  const arcSpan = -Math.PI / 2;
  const arcCenterX = -cellHalf;
  const arcCenterZ = cellHalf;
  const outerRadius = 2 * cellHalf - wallHalfThickness;
  const outerSegments = 8;
  const outerSegmentHalfLength = (outerRadius * (Math.PI / 2) / outerSegments / 2) * GRID_SCALE;
  const innerRadius = wallHalfThickness;
  const innerSegments = 3;
  const innerSegmentHalfLength = (innerRadius * (Math.PI / 2) / innerSegments / 2) * GRID_SCALE;

  const addArcWall = (centerX: number, centerZ: number, start: number, radius: number, segments: number, segmentHalfLength: number): void => {
    for (let index = 0; index < segments; index += 1) {
      const midpoint = start + ((index + 0.5) / segments) * arcSpan;
      const halfExtents: Vector3Tuple = [halfThickness, halfHeight, segmentHalfLength];
      const position: Vector3Tuple = [
        centerX + radius * Math.cos(midpoint) * GRID_SCALE,
        wallY,
        centerZ + radius * Math.sin(midpoint) * GRID_SCALE,
      ];
      const quaternion: QuaternionTuple = [0, Math.sin(-midpoint / 2), 0, Math.cos(-midpoint / 2)];
      rigidBody.create(world, {
        shape: box.create({ halfExtents }), motionType: MotionType.STATIC, objectLayer: world._OL_STATIC,
        position, quaternion, friction: 0, restitution: 0,
      });
    }
  };

  for (const [gridX, gridZ, kind, orientation] of customCells ?? TRACK_CELLS) {
    if (kind === 'track-bump') continue;
    const centerX = (gridX + 0.5) * CELL_RAW * GRID_SCALE;
    const centerZ = (gridZ + 0.5) * CELL_RAW * GRID_SCALE;
    const radians = (ORIENT_DEG[orientation] ?? 0) * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);

    if (kind === 'track-straight' || kind === 'track-finish') {
      for (const side of [-1, 1]) {
        const localX = side * wallX;
        const position: Vector3Tuple = [centerX + localX * cosine * GRID_SCALE, wallY, centerZ - localX * sine * GRID_SCALE];
        const quaternion: QuaternionTuple = [0, Math.sin(radians / 2), 0, Math.cos(radians / 2)];
        rigidBody.create(world, {
          shape: box.create({ halfExtents: [halfThickness, halfHeight, halfLength] }), motionType: MotionType.STATIC,
          objectLayer: world._OL_STATIC, position, quaternion, friction: 0, restitution: 0,
        });
      }
      continue;
    }

    if (kind === 'track-corner') {
      const wallCenterX = centerX + (arcCenterX * cosine + arcCenterZ * sine) * GRID_SCALE;
      const wallCenterZ = centerZ + (-arcCenterX * sine + arcCenterZ * cosine) * GRID_SCALE;
      const arcStart = -radians;
      addArcWall(wallCenterX, wallCenterZ, arcStart, outerRadius, outerSegments, outerSegmentHalfLength);
      addArcWall(wallCenterX, wallCenterZ, arcStart, innerRadius, innerSegments, innerSegmentHalfLength);
    }
  }

}

const RAMP_THICKNESS = 0.4;
const yaw = new THREE.Quaternion();
const pitch = new THREE.Quaternion();

/** Ramps are thin tilted slabs whose top face rises from the road to the lip. */
export function buildRampColliders(world: PhysicsWorld, path: TrackPath): void {
  for (const ramp of path.ramps) {
    const angle = Math.atan2(ramp.height, ramp.length);
    const slope = Math.hypot(ramp.height, ramp.length);
    yaw.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ramp.heading);
    pitch.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -angle);
    const rotation = yaw.clone().multiply(pitch);
    const offset = new THREE.Vector3(0, -RAMP_THICKNESS / 2, 0).applyQuaternion(rotation);
    rigidBody.create(world, {
      shape: box.create({ halfExtents: [ramp.width / 2, RAMP_THICKNESS / 2, slope / 2] }), motionType: MotionType.STATIC,
      objectLayer: world._OL_STATIC, position: [ramp.x + offset.x, GROUND_Y + ramp.height / 2 + offset.y, ramp.z + offset.z],
      quaternion: [rotation.x, rotation.y, rotation.z, rotation.w], friction: 5, restitution: 0,
    });
  }
}

export function createSphereBody(world: PhysicsWorld, position: Vector3Tuple) {
  return rigidBody.create(world, {
    shape: sphere.create({ radius: 0.5 }), motionType: MotionType.DYNAMIC, objectLayer: world._OL_MOVING, position,
    // The kart motor handles tire grip. The sphere handles impacts and ramp normals.
    mass: 1000, friction: 0, restitution: 0, linearDamping: 0.015, angularDamping: 4, gravityFactor: 1.65,
    motionQuality: MotionQuality.LINEAR_CAST,
  });
}
