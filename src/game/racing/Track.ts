import * as THREE from 'three';

export const ORIENT_DEG: Record<number, number> = { 0: 0, 10: 180, 16: 90, 22: 270 };
export const CELL_RAW = 9.99;
export const GRID_SCALE = 1.25;
export const TYPE_NAMES = ['track-straight', 'track-corner', 'track-bump', 'track-finish'] as const;
export type TrackPiece = (typeof TYPE_NAMES)[number];
export type Orientation = 0 | 10 | 16 | 22;
export type TrackCell = [x: number, z: number, kind: TrackPiece, orientation: Orientation];
export type ModelMap = Record<string, THREE.Object3D>;
const instanceDummy = new THREE.Object3D();

/** Port indices: 0 = -z, 1 = +x, 2 = +z, 3 = -x. */
const DIRECTION_VECTORS: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const STRAIGHT_ORIENTATION: Orientation[] = [10, 16, 0, 22];
const CORNER_PORTS: Record<Orientation, [number, number]> = { 0: [2, 3], 10: [0, 1], 16: [1, 2], 22: [0, 3] };
const COMPASS: Record<string, number> = { S: 0, E: 1, N: 2, W: 3 };

/** Builds a closed route from compass legs ("N14 W6 ..."); the last cell of a leg that changes direction is a corner. */
export function routeToCells(route: string): TrackCell[] {
  const legs = route.trim().split(/\s+/).map((leg) => [COMPASS[leg[0]], Number(leg.slice(1))] as const);
  const cells: TrackCell[] = [[0, 0, 'track-finish', STRAIGHT_ORIENTATION[legs[0][0]]]];
  let x = 0; let z = 0;
  legs.forEach(([direction, length], legIndex) => {
    const next = legs[(legIndex + 1) % legs.length][0];
    for (let step = 1; step <= length; step += 1) {
      x += DIRECTION_VECTORS[direction][0]; z += DIRECTION_VECTORS[direction][1];
      if (x === 0 && z === 0) return;
      if (step === length && next !== direction) {
        const ports = [(direction + 2) % 4, next].sort().join();
        const orientation = (Object.keys(CORNER_PORTS).map(Number) as Orientation[]).find((value) => [...CORNER_PORTS[value]].sort().join() === ports)!;
        cells.push([x, z, 'track-corner', orientation]);
      } else cells.push([x, z, 'track-straight', STRAIGHT_ORIENTATION[direction]]);
    }
  });
  return cells;
}

export const DEFAULT_ROUTE = 'N8 W4 N3 W6 S4 W5 N3 W4 S13 E4 S5 E5 N4 E4 S3 E6 N7';
export const TRACK_CELLS: TrackCell[] = routeToCells(DEFAULT_ROUTE);

export const FOREST_COURSE_SCALE = 2.2;
export const FOREST_TRACK_ID = 'pine-forest-sweep-v2';
export const DEFAULT_TRACK_ID = 'pine-kart-circuit-v1';
export const SPEEDWAY_TRACK_ID = 'pine-speedway-v1';
export const SPEEDWAY_CELLS: TrackCell[] = routeToCells('N60 W6 S70 E6 N10');

const roadUnit = CELL_RAW * GRID_SCALE;
export const ROAD_HALF_WIDTH = (CELL_RAW / 2 - 1.1) * GRID_SCALE;
export const ROAD_Y = -0.115;
const CURVE_RADIUS = roadUnit / 2;
const RAIL_OFFSET = (CELL_RAW / 2 - 0.25) * GRID_SCALE;
const RAIL_THICKNESS = 0.5 * GRID_SCALE;
const RAIL_HEIGHT = 0.9;

export type RoadProfile = { halfWidth: number; railOffset: number; railThickness: number; innerRailSegments: number; insideShoulder: number };
const DEFAULT_ROAD_PROFILE: RoadProfile = {
  halfWidth: ROAD_HALF_WIDTH, railOffset: RAIL_OFFSET, railThickness: RAIL_THICKNESS, innerRailSegments: 4, insideShoulder: 0,
};
/** Local dimensions for a 14.8 m paved road inside the stretched Forest Circuit. */
export const FOREST_ROAD_PROFILE: RoadProfile = {
  halfWidth: 7.4 / FOREST_COURSE_SCALE,
  railOffset: 9.1 / FOREST_COURSE_SCALE,
  railThickness: 0.72 / FOREST_COURSE_SCALE,
  innerRailSegments: 8,
  insideShoulder: 1.5,
};

const BRAKING_DISTANCES = [250, 200, 150, 100, 50] as const;
const DIGIT_STROKES = ['abcedf', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg', 'abcdfg'];
const STROKE_RECTS = {
  a: [0, 0.64, 0.55, 0.15], b: [0.28, 0.33, 0.15, 0.43],
  c: [0.28, -0.33, 0.15, 0.43], d: [0, -0.64, 0.55, 0.15],
  e: [-0.28, -0.33, 0.15, 0.43], f: [-0.28, 0.33, 0.15, 0.43],
  g: [0, 0, 0.55, 0.15],
} as const;

/** Mesh labels also work in server-side geometry checks without a canvas or font. */
function distanceGlyph(distance: number): THREE.ShapeGeometry {
  const digits = String(distance);
  const rectangles: THREE.Shape[] = [];
  for (const [index, digit] of [...digits].entries()) {
    const center = (index - (digits.length - 1) / 2) * 0.91;
    for (const stroke of DIGIT_STROKES[Number(digit)]) {
      const [x, y, width, height] = STROKE_RECTS[stroke as keyof typeof STROKE_RECTS];
      const left = center + x - width / 2;
      const right = left + width;
      const bottom = y - height / 2;
      const top = bottom + height;
      const rect = new THREE.Shape();
      rect.moveTo(left, bottom);
      rect.lineTo(right, bottom);
      rect.lineTo(right, top);
      rect.lineTo(left, top);
      rect.closePath();
      rectangles.push(rect);
    }
  }
  return new THREE.ShapeGeometry(rectangles);
}

function buildSpeedwayBrakingBoards(scene: THREE.Object3D, cells: TrackCell[]): void {
  const group = new THREE.Group();
  group.name = 'speedway-braking-boards';
  const width = 4.65;
  const sideOffset = RAIL_OFFSET + RAIL_THICKNESS / 2 + width / 2 + 0.45;
  const frame = new THREE.BoxGeometry(width, 2.45, 0.15);
  const face = new THREE.PlaneGeometry(width - 0.26, 2.19);
  const stripe = new THREE.PlaneGeometry(width - 0.26, 0.24);
  const post = new THREE.BoxGeometry(0.13, 1.8, 0.13);
  const dark = new THREE.MeshBasicMaterial({ color: 0x18272d });
  const white = new THREE.MeshBasicMaterial({ color: 0xf3ecd9 });
  const gold = new THREE.MeshBasicMaterial({ color: 0xf9aa37 });
  const glyphs = new Map<number, THREE.ShapeGeometry>();

  for (const [index, [x, z, kind]] of cells.entries()) {
    if (kind !== 'track-corner') continue;
    const previous = cells[(index + cells.length - 1) % cells.length];
    const dx = x - previous[0];
    const dz = z - previous[1];
    if (Math.abs(dx) + Math.abs(dz) !== 1) continue;

    let straightTiles = 0;
    for (let step = 1; step < cells.length; step += 1) {
      const cell = cells[(index + cells.length - step) % cells.length];
      if ((cell[2] !== 'track-straight' && cell[2] !== 'track-finish') || cell[0] !== x - dx * step || cell[1] !== z - dz * step) break;
      straightTiles += 1;
    }
    const entryX = (x + 0.5 - dx / 2) * roadUnit;
    const entryZ = (z + 0.5 - dz / 2) * roadUnit;
    for (const distance of BRAKING_DISTANCES) {
      if (distance + 2 > straightTiles * roadUnit) continue;
      let label = glyphs.get(distance);
      if (!label) {
        label = distanceGlyph(distance);
        glyphs.set(distance, label);
      }
      for (const side of [-1, 1]) {
        const board = new THREE.Group();
        board.name = 'speedway-braking-board';
        board.userData.distanceMeters = distance;
        board.userData.cornerIndex = index;
        board.position.set(entryX - dx * distance + dz * side * sideOffset, ROAD_Y + 2.3, entryZ - dz * distance - dx * side * sideOffset);
        board.rotation.y = Math.atan2(-dx, -dz);
        board.add(new THREE.Mesh(frame, dark));
        const inset = new THREE.Mesh(face, white);
        inset.position.z = 0.078;
        board.add(inset);
        const accent = new THREE.Mesh(stripe, gold);
        accent.position.set(0, 0.975, 0.082);
        board.add(accent);
        const number = new THREE.Mesh(label, dark);
        number.position.set(0, -0.04, 0.085);
        board.add(number);
        for (const offset of [-0.32, 0.32]) {
          const support = new THREE.Mesh(post, dark);
          support.position.set(width * offset, -1.42, 0);
          board.add(support);
        }
        group.add(board);
      }
    }
  }
  scene.add(group);
}

/** Evaluates the same quarter circle or straight surface used to draw the asphalt. */
export function isOnAsphalt([gridX, gridZ, kind, orientation]: TrackCell, x: number, z: number, halfWidth = ROAD_HALF_WIDTH): boolean {
  const radians = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
  const dx = x - (gridX + 0.5) * roadUnit;
  const dz = z - (gridZ + 0.5) * roadUnit;
  const localX = dx * Math.cos(radians) - dz * Math.sin(radians);
  if (kind !== 'track-corner') return Math.abs(localX) <= halfWidth;

  const localZ = dx * Math.sin(radians) + dz * Math.cos(radians);
  const radius = Math.hypot(localX + CURVE_RADIUS, localZ - CURVE_RADIUS);
  return radius >= CURVE_RADIUS - halfWidth && radius <= CURVE_RADIUS + halfWidth;
}

type RoadBarrier = {
  x: number; z: number; yaw: number; length: number; width: number; height: number; corner: boolean; stripe: boolean;
};

/** Every visible barrier has a collider using its dimensions and its orientation. */
export function forEachRoadBarrier(cells: TrackCell[], visit: (barrier: RoadBarrier) => void, profile = DEFAULT_ROAD_PROFILE): void {
  const { railOffset, railThickness, innerRailSegments } = profile;
  for (const [gridX, gridZ, kind, orientation] of cells) {
    if (kind === 'track-bump') continue;
    const yaw = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    const sine = Math.sin(yaw);
    const cosine = Math.cos(yaw);
    const centerX = (gridX + 0.5) * roadUnit;
    const centerZ = (gridZ + 0.5) * roadUnit;
    const add = (localX: number, localZ: number, rotation: number, length: number, stripe: boolean) => {
      visit({
        x: centerX + localX * cosine + localZ * sine,
        z: centerZ - localX * sine + localZ * cosine,
        yaw: yaw + rotation, length, width: railThickness, height: RAIL_HEIGHT,
        corner: kind === 'track-corner', stripe,
      });
    };

    if (kind !== 'track-corner') {
      for (const side of [-1, 1]) add(side * railOffset, 0, 0, roadUnit, false);
      continue;
    }

    for (const side of [-1, 1]) {
      const radius = CURVE_RADIUS + side * railOffset;
      const segments = side > 0 ? 12 : innerRailSegments;
      const step = Math.PI / (segments * 2);
      const length = 2 * (radius + railThickness / 2) * Math.tan(step / 2);
      for (let index = 0; index < segments; index += 1) {
        const angle = (index + 0.5) * step;
        add(-CURVE_RADIUS + Math.cos(angle) * radius, CURVE_RADIUS - Math.sin(angle) * radius, angle, length, index % 2 === 0);
      }
    }
  }
}

export function buildTrack(
  scene: THREE.Object3D, models: ModelMap, customCells: TrackCell[] | null, theme: 'forest' | 'speedway' = 'forest', profile = DEFAULT_ROAD_PROFILE,
): (elapsed: number, reducedMotion: boolean) => void {
  const speedway = theme === 'speedway';
  const trackGroup = new THREE.Group();
  trackGroup.position.y = -0.5;
  const pieces = new THREE.Group();
  const decorations = new THREE.Group();
  const cells = customCells ?? (speedway ? SPEEDWAY_CELLS : TRACK_CELLS);
  const roadCellKeys = new Set(cells.map(([x, z]) => `${x},${z}`));
  const cornerKeys = new Set(cells.filter((cell) => cell[2] === 'track-corner').map(([x, z]) => `${x},${z}`));
  const raceDetails = new THREE.Group();
  raceDetails.name = 'race-surface-markings';
  const paint = new THREE.MeshStandardMaterial({ color: 0xfff5dc, roughness: 0.9 });
  const curbRed = new THREE.MeshStandardMaterial({ color: 0xeb5435, roughness: 0.85 });
  const asphalt = new THREE.MeshStandardMaterial({ color: speedway ? 0x38414e : 0x344653, roughness: 0.93 });
  const apron = new THREE.MeshStandardMaterial({ color: speedway ? 0x6a8297 : 0x657980, roughness: 0.98 });
  const gravel = new THREE.MeshStandardMaterial({ color: 0xa5815f, roughness: 1 });
  const railBase = new THREE.MeshStandardMaterial({ color: 0x26373e, roughness: 0.83 });
  const rails = new THREE.MeshStandardMaterial({ color: speedway ? 0xf1a540 : 0x4d958c, roughness: 0.72 });
  const curbMaterials = [curbRed, paint];
  const surfaceInstances = new Map<THREE.BufferGeometry, Map<THREE.Material, THREE.Matrix4[]>>();
  const addInstance = (geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4) => {
    let byMaterial = surfaceInstances.get(geometry);
    if (!byMaterial) { byMaterial = new Map(); surfaceInstances.set(geometry, byMaterial); }
    let matrices = byMaterial.get(material);
    if (!matrices) { matrices = []; byMaterial.set(material, matrices); }
    matrices.push(matrix);
  };
  const edge = profile.halfWidth;
  const apronHalfWidth = profile.railOffset - profile.railThickness / 2;
  const roadGeometry = new THREE.PlaneGeometry(edge * 2, roadUnit);
  const apronGeometry = new THREE.PlaneGeometry(apronHalfWidth * 2, roadUnit);
  const edgeGeometry = new THREE.PlaneGeometry(0.12, roadUnit);
  const speedwayDash = speedway ? new THREE.PlaneGeometry(0.16, 3.8) : null;
  const curbGeometry = new THREE.PlaneGeometry(0.48, roadUnit / 8);
  const shoulderGeometry = new THREE.PlaneGeometry(2.2, roadUnit);
  const arcInner = CURVE_RADIUS - edge;
  const arcOuter = CURVE_RADIUS + edge;
  const arcRoad = new THREE.RingGeometry(arcInner, arcOuter, 32, 1, 0, Math.PI / 2);
  const arcApron = new THREE.RingGeometry(CURVE_RADIUS - apronHalfWidth, CURVE_RADIUS + apronHalfWidth, 32, 1, 0, Math.PI / 2);
  const arcShoulder = new THREE.RingGeometry(CURVE_RADIUS + apronHalfWidth, CURVE_RADIUS + apronHalfWidth + 2.4, 32, 1, 0, Math.PI / 2);
  const innerShoulder = profile.insideShoulder > 0
    ? new THREE.RingGeometry(Math.max(0, CURVE_RADIUS - apronHalfWidth - profile.insideShoulder), CURVE_RADIUS - apronHalfWidth, 32, 1, 0, Math.PI / 2)
    : null;
  const arcEdges = [arcInner, arcOuter].map((radius) => new THREE.RingGeometry(radius - 0.06, radius + 0.06, 32, 1, 0, Math.PI / 2));
  const arcCurbs = [arcInner - 0.32, arcOuter + 0.32].map((radius) => {
    return [0, 1].map((stripe) => {
      const geometry = new THREE.RingGeometry(radius - 0.24, radius + 0.24, 32, 1, 0, Math.PI / 2);
      // One batch per color avoids issuing a draw call for every painted segment.
      const indices = geometry.index!;
      const bandIndices: number[] = [];
      for (let band = stripe; band < 8; band += 2) {
        for (let index = 0; index < 24; index += 1) bandIndices.push(indices.getX(band * 24 + index));
      }
      geometry.setIndex(bandIndices);
      return geometry;
    });
  });

  for (const [gridX, gridZ, kind, orientation] of cells) {
    if (kind === 'track-bump') {
      const piece = placePiece(models, kind, gridX, gridZ, orientation);
      if (piece) pieces.add(piece);
      continue;
    }
    const surface = new THREE.Group();
    surface.position.set((gridX + 0.5) * roadUnit, ROAD_Y + 0.006, (gridZ + 0.5) * roadUnit);
    surface.rotation.y = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    surface.updateMatrix();
    const addPaint = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): void => {
      instanceDummy.rotation.set(-Math.PI / 2, 0, 0); instanceDummy.position.set(x, y, z); instanceDummy.updateMatrix();
      addInstance(geometry, material, new THREE.Matrix4().multiplyMatrices(surface.matrix, instanceDummy.matrix));
    };
    if (kind === 'track-corner') {
      const arc = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number) => addPaint(geometry, material, -CURVE_RADIUS, y, CURVE_RADIUS);
      arc(arcApron, apron, 0);
      arc(arcRoad, asphalt, 0.009);
      arc(arcShoulder, gravel, 0);
      if (innerShoulder) arc(innerShoulder, gravel, 0);
      for (const geometry of arcEdges) arc(geometry, paint, 0.014);
      for (const row of arcCurbs) row.forEach((geometry, index) => arc(geometry, curbMaterials[index], 0.012));
    } else {
      addPaint(apronGeometry, apron, 0, 0, 0);
      addPaint(roadGeometry, asphalt, 0, 0.009, 0);
      const radians = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
      const forwardX = Math.round(Math.sin(radians));
      const forwardZ = Math.round(Math.cos(radians));
      const nearBend = [-1, 1].some((direction) => cornerKeys.has(`${gridX + direction * forwardX},${gridZ + direction * forwardZ}`));
      if (speedwayDash && kind === 'track-straight' && !nearBend) addPaint(speedwayDash, paint, 0, 0.013, 0);
      for (const side of [-1, 1]) {
        const adjacentX = gridX + Math.round(side * Math.cos(radians));
        const adjacentZ = gridZ - Math.round(side * Math.sin(radians));
        if (!roadCellKeys.has(`${adjacentX},${adjacentZ}`)) addPaint(shoulderGeometry, gravel, side * (apronHalfWidth + 1.1), 0, 0);
        addPaint(edgeGeometry, paint, side * edge, 0.014, 0);
        // Paint the full red/white curb on bends, with a calmer edge down straights.
        if (nearBend) {
          for (let index = 0; index < 8; index += 1) {
            addPaint(curbGeometry, curbMaterials[index % 2], side * (edge + 0.32), 0.012, -roadUnit / 2 + (index + 0.5) * roadUnit / 8);
          }
        }
      }
    }
    if (kind === 'track-finish') {
      const checkerGeometry = new THREE.PlaneGeometry(edge / 8, 0.35);
      for (let column = 0; column < 16; column += 1) {
        for (let row = 0; row < 2; row += 1) addPaint(checkerGeometry, (column + row) % 2 === 0 ? paint : railBase, -edge + (column + 0.5) * edge / 8, 0.02, (row - 0.5) * 0.35);
      }
      const gridCrossbar = new THREE.PlaneGeometry(0.95, 0.075);
      const gridSide = new THREE.PlaneGeometry(0.075, 0.55);
      for (let row = 0; row < 3; row += 1) {
        for (const side of [-1, 1]) {
          const z = -1.2 - row * 0.9 + (side === -1 ? 0 : 0.35);
          addPaint(gridCrossbar, paint, side * 1.35, 0.02, z);
          addPaint(gridSide, paint, side * 1.35 - 0.44, 0.02, z - 0.24);
          addPaint(gridSide, paint, side * 1.35 + 0.44, 0.02, z - 0.24);
        }
      }
    }
  }
  const railGeometry = new THREE.BoxGeometry(1, 1, 1);
  forEachRoadBarrier(cells, ({ x, z, yaw, width, height, length, corner, stripe }) => {
    const block = (material: THREE.Material, y: number, sizeY: number, sizeX: number): void => {
      instanceDummy.position.set(x, y, z);
      instanceDummy.rotation.set(0, yaw, 0);
      instanceDummy.scale.set(sizeX, sizeY, length);
      instanceDummy.updateMatrix();
      addInstance(railGeometry, material, instanceDummy.matrix.clone());
    };
    const capHeight = corner ? 0.21 : 0.12;
    const baseHeight = height - capHeight;
    block(railBase, ROAD_Y + baseHeight / 2, baseHeight, width);
    block(corner ? (stripe ? curbRed : paint) : rails, ROAD_Y + baseHeight + capHeight / 2, capHeight, width);
  }, profile);
  instanceDummy.scale.setScalar(1);
  for (const [geometry, materials] of surfaceInstances) {
    for (const [material, matrices] of materials) {
      const instances = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((matrix, index) => instances.setMatrixAt(index, matrix));
      instances.castShadow = geometry === railGeometry;
      instances.receiveShadow = true;
      raceDetails.add(instances);
    }
  }
  scene.add(raceDetails);
  if (speedway) buildSpeedwayBrakingBoards(scene, cells);

  const guideShape = new THREE.Shape();
  guideShape.moveTo(0, -0.55); guideShape.lineTo(-0.46, 0.12); guideShape.lineTo(-0.18, 0.12);
  guideShape.lineTo(-0.18, 0.45); guideShape.lineTo(0.18, 0.45); guideShape.lineTo(0.18, 0.12);
  guideShape.lineTo(0.46, 0.12); guideShape.closePath();
  const guideGeometry = new THREE.ShapeGeometry(guideShape);
  const guideMaterials = Array.from({ length: 3 }, () => new THREE.MeshBasicMaterial({ color: 0xffc654, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
  const guides = new THREE.Group(); guides.name = 'animated-track-guidance';
  cells.forEach((cell, index) => {
    const isCornerApproach = cell[2] === 'track-corner';
    if (speedway && !isCornerApproach) return;
    if (!isCornerApproach && (index % 8 !== 2 || cell[2] !== 'track-straight')) return;
    const previous = isCornerApproach ? cells[(index + cells.length - 1) % cells.length] : cell;
    const next = isCornerApproach ? cell : cells[(index + 1) % cells.length];
    const dx = next[0] - previous[0]; const dz = next[1] - previous[1];
    if (previous[2] !== 'track-straight' || Math.abs(dx) + Math.abs(dz) !== 1) return;
    const approach = new THREE.Group();
    approach.position.set((previous[0] + 0.5) * roadUnit, -0.065, (previous[1] + 0.5) * roadUnit);
    approach.rotation.y = Math.atan2(dx, dz);
    for (let step = 0; step < 3; step += 1) {
      const arrow = new THREE.Mesh(guideGeometry, guideMaterials[step]);
      arrow.rotation.x = -Math.PI / 2; arrow.position.z = -1.5 + step * 1.5;
      approach.add(arrow);
    }
    guides.add(approach);
  });
  if (guides.children.length) scene.add(guides);
  else { guideGeometry.dispose(); guideMaterials.forEach((material) => material.dispose()); }

  const occupied = new Set<string>();
  let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
  const include = (gridX: number, gridZ: number): void => {
    occupied.add(`${gridX},${gridZ}`);
    minX = Math.min(minX, gridX); maxX = Math.max(maxX, gridX);
    minZ = Math.min(minZ, gridZ); maxZ = Math.max(maxZ, gridZ);
  };
  for (const [gridX, gridZ] of cells) include(gridX, gridZ);

  const emptyPositions: number[] = [];
  const forestPositions: number[] = [];
  const tentPositions: number[] = [];

  const hash = (gridX: number, gridZ: number): number => {
    let value = gridX * 374761393 + gridZ * 668265263;
    value = (value ^ (value >> 13)) * 1274126177;
    return (value ^ (value >> 16)) >>> 0;
  };
  const padding = 3;
  for (let gridZ = minZ - padding; gridZ <= maxZ + padding; gridZ += 1) {
    for (let gridX = minX - padding; gridX <= maxX + padding; gridX += 1) {
      if (occupied.has(`${gridX},${gridZ}`)) continue;
      // Keep the speedway's first row beside the barriers clear of sightline obstructions.
      if (speedway && DIRECTION_VECTORS.some(([dx, dz]) => occupied.has(`${gridX + dx},${gridZ + dz}`))) continue;
      const distanceX = gridX < minX ? minX - gridX : gridX > maxX ? gridX - maxX : 0;
      const distanceZ = gridZ < minZ ? minZ - gridZ : gridZ > maxZ ? gridZ - maxZ : 0;
      const x = (gridX + 0.5) * CELL_RAW;
      const z = (gridZ + 0.5) * CELL_RAW;
      const woodland = hash(gridX, gridZ) % 5 === 0;
      if (Math.max(distanceX, distanceZ) > 1 || woodland) forestPositions.push(x, z, 0);
      else if (hash(gridX, gridZ) % 7 === 0) tentPositions.push(x, z, hash(gridX, gridZ) % 4);
      else emptyPositions.push(x, z, 0);
    }
  }

  const createInstances = (source: THREE.Object3D | undefined, positions: number[]): void => {
    if (!source || positions.length === 0) return;
    const count = positions.length / 3;
    source.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const instance = new THREE.InstancedMesh(object.geometry, object.material, count);
      instance.castShadow = true;
      instance.receiveShadow = true;
      for (let index = 0; index < count; index += 1) {
        instanceDummy.position.set(positions[index * 3], 0.5, positions[index * 3 + 1]);
        instanceDummy.rotation.set(0, positions[index * 3 + 2] * Math.PI / 2, 0);
        instanceDummy.updateMatrix();
        instance.setMatrixAt(index, instanceDummy.matrix);
      }
      decorations.add(instance);
    });
  };
  createInstances(models['decoration-empty'], emptyPositions);
  createInstances(models['decoration-forest'], forestPositions);
  createInstances(models['decoration-tents'], tentPositions);

  const grassPositions: Array<[number, number]> = [];
  const rockPositions: Array<[number, number]> = [];
  cells.forEach(([gridX, gridZ, kind, orientation], index) => {
    if (kind !== 'track-straight' && kind !== 'track-finish') return;
    const angle = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    for (const side of [-1, 1]) {
      const localX = side * (roadUnit / 2 + 0.62);
      const localZ = ((index % 3) - 1) * roadUnit * 0.2;
      const x = (gridX + 0.5) * roadUnit + localX * Math.cos(angle) + localZ * Math.sin(angle);
      const z = (gridZ + 0.5) * roadUnit - localX * Math.sin(angle) + localZ * Math.cos(angle);
      if (occupied.has(`${Math.floor(x / roadUnit)},${Math.floor(z / roadUnit)}`)) continue;
      grassPositions.push([x, z]);
      if (index % 3 === 0) rockPositions.push([x + side * 0.36, z + 0.42]);
    }
  });
  const addGroundProps = (name: string, positions: Array<[number, number]>, geometry: THREE.BufferGeometry, material: THREE.Material, y: number): void => {
    if (!positions.length) { geometry.dispose(); material.dispose(); return; }
    const props = new THREE.InstancedMesh(geometry, material, positions.length);
    props.name = name;
    props.castShadow = true;
    positions.forEach(([x, z], index) => {
      instanceDummy.position.set(x, y, z);
      instanceDummy.rotation.set(0, index * 2.4, 0);
      instanceDummy.scale.setScalar(0.85 + index % 3 * 0.12);
      instanceDummy.updateMatrix(); props.setMatrixAt(index, instanceDummy.matrix);
    });
    instanceDummy.scale.setScalar(1);
    scene.add(props);
  };
  addGroundProps('offroad-grass', grassPositions, new THREE.ConeGeometry(0.2, 0.45, 3), new THREE.MeshStandardMaterial({ color: 0x5e9d63, roughness: 1 }), 0.07);
  addGroundProps('offroad-rocks', rockPositions, new THREE.DodecahedronGeometry(0.26, 0), new THREE.MeshStandardMaterial({ color: 0xb7a488, roughness: 1 }), -0.02);

  const tabletop = new THREE.Mesh(
    new THREE.BoxGeometry((maxX - minX + padding * 2 + 1) * roadUnit + 1, 1.6, (maxZ - minZ + padding * 2 + 1) * roadUnit + 1),
    new THREE.MeshStandardMaterial({ color: 0x355d56, roughness: 0.9 }),
  );
  tabletop.position.set((minX + maxX + 1) * roadUnit / 2, ROAD_Y - 0.82, (minZ + maxZ + 1) * roadUnit / 2);
  tabletop.receiveShadow = true;
  scene.add(tabletop);
  const roomSize = speedway ? Math.max(800, (maxZ - minZ + padding * 2 + 1) * roadUnit + 200) : 800;
  const room = new THREE.Mesh(new THREE.PlaneGeometry(roomSize, roomSize), new THREE.MeshStandardMaterial({ color: 0xd9e5dc, roughness: 1 }));
  room.rotation.x = -Math.PI / 2;
  room.position.set(speedway ? tabletop.position.x : 0, -1.81, speedway ? tabletop.position.z : 0);
  room.receiveShadow = true;
  scene.add(room);

  const markerGeometry = new THREE.BoxGeometry(0.24, 0.8, 0.24);
  const markerMaterial = new THREE.MeshStandardMaterial({ color: 0xf4c546, roughness: 0.6 });
  const markerCap = new THREE.MeshStandardMaterial({ color: 0xfff6db, roughness: 0.7 });
  const capGeometry = new THREE.BoxGeometry(0.28, 0.15, 0.28);
  const flagPoleGeometry = new THREE.CylinderGeometry(0.035, 0.045, 1.35, 6);
  const flagPanelGeometry = new THREE.PlaneGeometry(0.34, 0.35);
  const flagMaterials = [new THREE.MeshStandardMaterial({ color: 0xe7492e, side: THREE.DoubleSide }), new THREE.MeshStandardMaterial({ color: 0xf6cd65, side: THREE.DoubleSide })];
  const flagTips: Array<{ hinge: THREE.Group; phase: number }> = [];
  const checkBoard = new THREE.BoxGeometry(2.8, 0.82, 0.14);
  const turnMark = new THREE.Shape();
  turnMark.moveTo(-0.2, 0.27); turnMark.lineTo(0.19, 0.27); turnMark.lineTo(0.42, 0);
  turnMark.lineTo(0.19, -0.27); turnMark.lineTo(-0.2, -0.27); turnMark.lineTo(0.03, 0); turnMark.closePath();
  const turnMarkGeometry = new THREE.ShapeGeometry(turnMark);
  const turnMarkMaterial = new THREE.MeshBasicMaterial({ color: 0xffdc62, side: THREE.DoubleSide });
  for (const [index, [gridX, gridZ, kind, orientation]] of cells.entries()) {
    if (kind !== 'track-corner') continue;
    const radians = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    const corner = new THREE.Group();
    corner.position.set((gridX + 0.5) * roadUnit, 0, (gridZ + 0.5) * roadUnit);
    corner.rotation.y = radians;
    const sign = new THREE.Group();
    const signRadius = (CURVE_RADIUS + profile.railOffset + 0.5) * Math.SQRT1_2;
    sign.position.set(-CURVE_RADIUS + signRadius, 1.35, CURVE_RADIUS - signRadius);
    const previous = cells[(index + cells.length - 1) % cells.length];
    const next = cells[(index + 1) % cells.length];
    const inX = gridX - previous[0];
    const inZ = gridZ - previous[1];
    const outX = next[0] - gridX;
    const outZ = next[1] - gridZ;
    const turn = inX * outZ - inZ * outX;
    const directionKnown = Math.abs(inX) + Math.abs(inZ) === 1 && Math.abs(outX) + Math.abs(outZ) === 1 && Math.abs(turn) === 1;
    sign.rotation.y = directionKnown ? Math.atan2(-inX, -inZ) - radians : -Math.PI / 4;
    const backing = new THREE.Mesh(checkBoard, railBase);
    sign.add(backing);
    if (directionKnown) {
      for (const x of [-0.95, 0, 0.95]) {
        const arrow = new THREE.Mesh(turnMarkGeometry, turnMarkMaterial);
        arrow.scale.x = turn;
        arrow.position.set(x, 0, 0.075);
        sign.add(arrow);
      }
    }
    for (const x of [-0.99, 0.99]) {
      const marker = new THREE.Mesh(markerGeometry, markerMaterial);
      marker.position.set(x, -0.89, 0);
      const cap = new THREE.Mesh(capGeometry, markerCap);
      cap.position.y = 0.41;
      marker.add(cap);
      sign.add(marker);
    }
    corner.add(sign);
    const pole = new THREE.Mesh(flagPoleGeometry, markerCap);
    pole.position.copy(sign.position).add(new THREE.Vector3(0, 0.36, 0));
    corner.add(pole);
    const flag = new THREE.Group();
    flag.position.copy(sign.position).add(new THREE.Vector3(0, 0.91, 0));
    const fixed = new THREE.Mesh(flagPanelGeometry, flagMaterials[0]); fixed.position.x = 0.17; flag.add(fixed);
    const hinge = new THREE.Group(); hinge.name = 'marshal-flag-tip'; hinge.position.x = 0.34;
    const tip = new THREE.Mesh(flagPanelGeometry, flagMaterials[1]); tip.position.x = 0.17; hinge.add(tip); flag.add(hinge);
    corner.add(flag); flagTips.push({ hinge, phase: flagTips.length * 0.8 });
    scene.add(corner);
  }
  if (!flagTips.length) { flagPoleGeometry.dispose(); flagPanelGeometry.dispose(); flagMaterials.forEach((material) => material.dispose()); }

  const finish = cells.find((cell) => cell[2] === 'track-finish');
  if (finish) {
    const gate = new THREE.Group();
    gate.position.set((finish[0] + 0.5) * roadUnit, 0, (finish[1] + 0.5) * roadUnit);
    gate.rotation.y = THREE.MathUtils.degToRad(ORIENT_DEG[finish[3]]);
    const beamMaterial = new THREE.MeshStandardMaterial({ color: 0x193b43, roughness: 0.65 });
    const postGeometry = new THREE.BoxGeometry(0.3, 3.8, 0.3);
    const span = profile.railOffset + 0.26;
    for (const side of [-1, 1]) { const post = new THREE.Mesh(postGeometry, beamMaterial); post.position.set(side * span, 1.9, 0); gate.add(post); }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.28, 0.76, 0.25), beamMaterial); banner.position.y = 3.45; gate.add(banner);
    const checkerWidth = span / 8;
    const checkerGeometry = new THREE.BoxGeometry(checkerWidth, 0.3, 0.27);
    for (let column = 0; column < 16; column += 1) {
      for (let row = 0; row < 2; row += 1) {
        if ((column + row) % 2 !== 0) continue;
        const checker = new THREE.Mesh(checkerGeometry, markerCap); checker.position.set((column - 7.5) * checkerWidth, 3.3 + row * 0.3, 0); gate.add(checker);
      }
    }
    const arrowGeometry = new THREE.ConeGeometry(0.18, 0.5, 3);
    for (const side of [-1, 1]) {
      const arrow = new THREE.Mesh(arrowGeometry, markerMaterial);
      arrow.rotation.x = Math.PI / 2; arrow.position.set(side * 1.8, 0.035, 1.1); gate.add(arrow);
    }
    gate.traverse((object) => { if (object instanceof THREE.Mesh) object.castShadow = true; });
    scene.add(gate);
  }

  trackGroup.add(pieces, decorations);
  trackGroup.scale.setScalar(GRID_SCALE);
  scene.add(trackGroup);
  trackGroup.updateMatrixWorld(true);
  trackGroup.traverse((object) => {
    if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; }
  });

  return (elapsed, reducedMotion) => {
    flagTips.forEach(({ hinge, phase }) => { hinge.rotation.y = reducedMotion ? 0 : Math.sin(elapsed * 4 + phase) * 0.42; });
    if (guides.children.length) guideMaterials.forEach((material, index) => { material.opacity = reducedMotion ? 0.65 : 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 5 - index * 1.2)); });
  };
}

export function placePiece(models: ModelMap, kind: TrackPiece, gridX: number, gridZ: number, orientation: Orientation): THREE.Object3D | null {
  const source = models[kind];
  if (!source) return null;
  const piece = source.clone();
  piece.position.set((gridX + 0.5) * CELL_RAW, 0.5, (gridZ + 0.5) * CELL_RAW);
  piece.rotation.y = THREE.MathUtils.degToRad(ORIENT_DEG[orientation] ?? 0);
  return piece;
}

const typeIndex: Record<TrackPiece, number> = { 'track-straight': 0, 'track-corner': 1, 'track-bump': 2, 'track-finish': 3 };
const orientToIndex: Record<Orientation, number> = { 0: 0, 16: 1, 10: 2, 22: 3 };
const indexToOrientation: Orientation[] = [0, 16, 10, 22];

export function encodeCells(cells: TrackCell[]): string {
  const bytes = new Uint8Array(cells.length * 3);
  cells.forEach(([x, z, kind, orientation], index) => {
    bytes[index * 3] = x + 128;
    bytes[index * 3 + 1] = z + 128;
    bytes[index * 3 + 2] = (typeIndex[kind] << 2) | orientToIndex[orientation];
  });
  let raw = '';
  bytes.forEach((byte) => { raw += String.fromCharCode(byte); });
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCells(value: string): TrackCell[] {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  if (raw.length === 0 || raw.length % 3 !== 0) throw new Error('Invalid track encoding');
  const cells: TrackCell[] = [];
  for (let index = 0; index < raw.length; index += 3) {
    const packed = raw.charCodeAt(index + 2);
    const kind = TYPE_NAMES[(packed >> 2) & 3];
    const orientation = indexToOrientation[packed & 3];
    if (!kind || orientation === undefined) throw new Error('Invalid track cell');
    cells.push([raw.charCodeAt(index) - 128, raw.charCodeAt(index + 1) - 128, kind, orientation]);
  }
  return cells;
}

export function computeSpawnPosition(cells: TrackCell[] | null, scale = 1): { position: [number, number, number]; angle: number } {
  const finish = (cells ?? TRACK_CELLS).find((cell) => cell[2] === 'track-finish') ?? TRACK_CELLS[0];
  const angle = THREE.MathUtils.degToRad(ORIENT_DEG[finish[3]]);
  return { position: [(finish[0] + 0.5) * CELL_RAW * GRID_SCALE * scale, 0.5, (finish[1] + 0.5) * CELL_RAW * GRID_SCALE * scale], angle };
}

export function computeTrackBounds(cells: TrackCell[] | null, scale = 1): { centerX: number; centerZ: number; halfWidth: number; halfDepth: number } {
  const list = cells?.length ? cells : TRACK_CELLS;
  const xs = list.map((cell) => cell[0]); const zs = list.map((cell) => cell[1]); const unit = CELL_RAW * GRID_SCALE * scale;
  const minX = Math.min(...xs); const maxX = Math.max(...xs); const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
  return { centerX: (minX + maxX + 1) * unit / 2, centerZ: (minZ + maxZ + 1) * unit / 2, halfWidth: (maxX - minX + 3) * unit / 2, halfDepth: (maxZ - minZ + 3) * unit / 2 };
}
