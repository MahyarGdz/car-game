import { Euler, Quaternion, MathUtils } from 'three';
import { MotionType, box, rigidBody, triangleMesh, updateWorld, type Listener, type World } from 'crashcat';
import { CELL_RAW, GRID_SCALE, ROAD_Y, forEachRoadBarrier, routeToCells } from './Track';
import { TrackPath, UNIT } from './TrackPath';

export const COAST_TRACK_ID = 'pine-coastal-pass-v1';
export const COAST_CELLS = routeToCells('N20 W6 N20 E9 N26 E12 S10 E12 N10 E9 S37 W8 S10 E5 S26 W16 N9 W13 S14 W4 N12');
export const COAST_DECK_HALF_WIDTH = (CELL_RAW / 2 - 0.25) * GRID_SCALE;
export const COAST_BRIDGE = { x: UNIT / 2, startZ: 2.5 * UNIT, endZ: 7.5 * UNIT, deckY: ROAD_Y + 1.5 };

const coastPath = new TrackPath(COAST_CELLS);

/** A level harbor and bridge lead into two smooth, overlapping mountain grades. */
export function coastHeight(x: number, z: number): number {
  const foothills = MathUtils.smoothstep(z, 115, 410) * 26;
  const mountain = MathUtils.smoothstep(z, 350, 700) * 33;
  const ridge = MathUtils.smoothstep(z, 200, 690) * (
    8 * Math.sin((x + 120) / 190) + 5 * Math.cos((z - 250) / 120 + x / 300)
  );
  return COAST_BRIDGE.deckY + foothills + mountain + ridge;
}

type RoadPoint = [number, number, number];
type RoadSection = { left: RoadPoint; right: RoadPoint };
type CoastRoadSegment = { index: number; paintBand: number; leftStart: RoadPoint; rightStart: RoadPoint; leftEnd: RoadPoint; rightEnd: RoadPoint };

function roadSection(x: number, z: number, dx: number, dz: number): RoadSection {
  const offsetX = dz * COAST_DECK_HALF_WIDTH;
  const offsetZ = -dx * COAST_DECK_HALF_WIDTH;
  return {
    left: [x - offsetX, coastHeight(x - offsetX, z - offsetZ), z - offsetZ],
    right: [x + offsetX, coastHeight(x + offsetX, z + offsetZ), z + offsetZ],
  };
}

/** Samples the same sloped strip for the rendered pavement and collision surface. */
export function forEachCoastRoadSegment(visit: (segment: CoastRoadSegment) => void): void {
  for (const [index, node] of coastPath.nodes.entries()) {
    const { center, entry, exit } = node;
    const half = UNIT / 2;
    const startX = (center.x - entry.x) / half;
    const startZ = (center.z - entry.z) / half;
    const endX = (exit.x - center.x) / half;
    const endZ = (exit.z - center.z) / half;
    const arcX = entry.x + exit.x - center.x;
    const arcZ = entry.z + exit.z - center.z;
    // Short, shared road faces keep the rolling chassis in contact as a grade changes.
    const segments = 16;

    let start = roadSection(entry.x, entry.z, startX, startZ);
    for (let section = 1; section <= segments; section += 1) {
      const progress = section / segments;
      let end: RoadSection;
      if (section === segments) end = roadSection(exit.x, exit.z, endX, endZ);
      else if (node.corner) {
        const angle = progress * Math.PI / 2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        end = roadSection(
          arcX + half * (startX * sin - endX * cos),
          arcZ + half * (startZ * sin - endZ * cos),
          startX * cos + endX * sin,
          startZ * cos + endZ * sin,
        );
      } else {
        end = roadSection(MathUtils.lerp(entry.x, exit.x, progress), MathUtils.lerp(entry.z, exit.z, progress), startX, startZ);
      }
      const paintBand = node.corner ? section - 1 : Math.floor((section - 1) / 4);
      visit({ index, paintBand, leftStart: start.left, rightStart: start.right, leftEnd: end.left, rightEnd: end.right });
      start = end;
    }
  }
}

type CoastBarrier = Parameters<Parameters<typeof forEachRoadBarrier>[1]>[0] & { y: number; pitch: number };

/** Follows the slope from one end of each crash rail to the other. */
export function forEachCoastBarrier(visit: (barrier: CoastBarrier) => void): void {
  forEachRoadBarrier(COAST_CELLS, barrier => {
    const { x, z, yaw, length, height } = barrier;
    const halfX = Math.sin(yaw) * length / 2;
    const halfZ = Math.cos(yaw) * length / 2;
    const startY = coastHeight(x - halfX, z - halfZ);
    const endY = coastHeight(x + halfX, z + halfZ);
    const rise = endY - startY;
    const pitch = -Math.atan2(rise, length);
    visit({ ...barrier, length: Math.hypot(length, rise), y: (startY + endY + height * Math.cos(pitch)) / 2, pitch });
  });
}

/** Use short steps to resolve guardrails without casting against road seams at normal pace. */
export function updateCoastWorld(world: World, listener: Listener | undefined, delta: number): void {
  updateWorld(world, listener, delta / 2);
  updateWorld(world, listener, delta / 2);
}

export function buildCoastColliders(world: World & { _OL_STATIC: number }): void {
  // With two half-steps, retain swept collision for unusual overspeed beyond the governed pace.
  world.settings.ccd.linearCastThreshold = 1.1;
  const positions: number[] = [];
  const indices: number[] = [];
  forEachCoastRoadSegment(({ leftStart, rightStart }) => {
    const first = positions.length / 3;
    positions.push(...leftStart, ...rightStart);
    indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
  });
  // Share each pair of vertices across its seam, including the closing edge at the finish.
  const vertexCount = positions.length / 3;
  for (let index = indices.length - 6; index < indices.length; index += 1) indices[index] %= vertexCount;
  rigidBody.create(world, {
    shape: triangleMesh.create({ positions, indices }), motionType: MotionType.STATIC,
    objectLayer: world._OL_STATIC, friction: 5, restitution: 0,
    // Keep rolling spheres from catching on the surface's internal triangle edges.
    enhancedInternalEdgeRemoval: true,
  });

  const rotation = new Quaternion();
  const euler = new Euler(0, 0, 0, 'YXZ');
  forEachCoastBarrier(({ x, y, z, yaw, pitch, width, height, length }) => {
    rotation.setFromEuler(euler.set(pitch, yaw, 0));
    rigidBody.create(world, {
      shape: box.create({ halfExtents: [width / 2, height / 2, length / 2] }), motionType: MotionType.STATIC,
      objectLayer: world._OL_STATIC, position: [x, y, z], quaternion: rotation.toArray(), friction: 0, restitution: 0.1,
    });
  });
}
