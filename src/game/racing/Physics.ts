import { MotionQuality, MotionType, box, rigidBody, sphere, type World } from 'crashcat';
import { CELL_RAW, GRID_SCALE, ORIENT_DEG, TRACK_CELLS, getSlalomPylons, type TrackCell } from './Track';

type PhysicsWorld = World & { _OL_MOVING: number; _OL_STATIC: number };
type Vector3Tuple = [number, number, number];
type QuaternionTuple = [number, number, number, number];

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
        position, quaternion, friction: 0, restitution: 0.1,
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
          objectLayer: world._OL_STATIC, position, quaternion, friction: 0, restitution: 0.1,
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

  for (const pylon of getSlalomPylons(customCells)) {
    rigidBody.create(world, {
      shape: box.create({ halfExtents: [pylon.radius, pylon.height / 2, pylon.radius] }),
      motionType: MotionType.STATIC, objectLayer: world._OL_STATIC,
      position: [pylon.x, -0.1 + pylon.height / 2, pylon.z], friction: 0.6, restitution: 0.1,
    });
  }
}

export function createSphereBody(world: PhysicsWorld, position: Vector3Tuple) {
  return rigidBody.create(world, {
    shape: sphere.create({ radius: 0.5 }), motionType: MotionType.DYNAMIC, objectLayer: world._OL_MOVING, position,
    mass: 1000, friction: 5, restitution: 0.1, linearDamping: 0.1, angularDamping: 4, gravityFactor: 1.5,
    motionQuality: MotionQuality.LINEAR_CAST,
  });
}
