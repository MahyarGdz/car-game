import { MotionQuality, MotionType, box, rigidBody, sphere, type ContactManifold, type RigidBody, type World } from 'crashcat';
import * as THREE from 'three';
import { ROAD_Y, TRACK_CELLS, forEachRoadBarrier, type RoadProfile, type TrackCell } from './Track';
import { GROUND_Y, type TrackPath } from './TrackPath';

type PhysicsWorld = World & { _OL_MOVING: number; _OL_STATIC: number };
type Vector3Tuple = [number, number, number];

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

/** Installs a collision box for every visible crash rail. */
export function buildWallColliders(world: PhysicsWorld, customCells: TrackCell[] | null, scale = 1, profile?: RoadProfile): void {
  forEachRoadBarrier(customCells ?? TRACK_CELLS, ({ x, z, yaw, width, height, length }) => {
    rigidBody.create(world, {
      shape: box.create({ halfExtents: [scale * width / 2, height / 2, scale * length / 2] }),
      motionType: MotionType.STATIC,
      objectLayer: world._OL_STATIC,
      position: [scale * x, ROAD_Y + height / 2, scale * z],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      friction: 0,
      restitution: 0.1,
    });
  }, profile);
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
    mass: 1000, friction: 5, restitution: 0.1, linearDamping: 0.1, angularDamping: 4, gravityFactor: 1.5,
    // Keep the sphere's rotation uncapped at all three karts' boost speeds.
    maxAngularVelocity: 250,
    motionQuality: MotionQuality.LINEAR_CAST,
  });
}
