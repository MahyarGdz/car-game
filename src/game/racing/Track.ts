import * as THREE from 'three';

export const ORIENT_DEG: Record<number, number> = { 0: 0, 10: 180, 16: 90, 22: 270 };
export const CELL_RAW = 9.99;
export const GRID_SCALE = 0.75;
export const TYPE_NAMES = ['track-straight', 'track-corner', 'track-bump', 'track-finish'] as const;
export type TrackPiece = (typeof TYPE_NAMES)[number];
export type Orientation = 0 | 10 | 16 | 22;
export type TrackCell = [x: number, z: number, kind: TrackPiece, orientation: Orientation];
export type ModelMap = Record<string, THREE.Object3D>;
type DecorationKind = 'decoration-empty' | 'decoration-forest' | 'decoration-tents';
type DecorationCell = [x: number, z: number, kind: DecorationKind, orientation: Orientation];
const instanceDummy = new THREE.Object3D();

export const TRACK_CELLS: TrackCell[] = [
  [0, 0, 'track-finish', 0],
  [0, 1, 'track-straight', 0], [0, 2, 'track-straight', 0], [0, 3, 'track-straight', 0],
  [0, 4, 'track-straight', 0], [0, 5, 'track-straight', 0], [0, 6, 'track-straight', 0],
  [0, 7, 'track-straight', 0], [0, 8, 'track-straight', 0], [0, 9, 'track-straight', 0],
  [0, 10, 'track-straight', 0], [0, 11, 'track-straight', 0], [0, 12, 'track-corner', 22],
  [-1, 12, 'track-straight', 22], [-2, 12, 'track-straight', 22], [-3, 12, 'track-straight', 22],
  [-4, 12, 'track-straight', 22], [-5, 12, 'track-straight', 22], [-6, 12, 'track-straight', 22],
  [-7, 12, 'track-straight', 22], [-8, 12, 'track-straight', 22], [-9, 12, 'track-straight', 22],
  [-10, 12, 'track-corner', 10],
  [-10, 11, 'track-straight', 10], [-10, 10, 'track-straight', 10], [-10, 9, 'track-straight', 10],
  [-10, 8, 'track-corner', 0],
  [-11, 8, 'track-straight', 22], [-12, 8, 'track-straight', 22], [-13, 8, 'track-straight', 22],
  [-14, 8, 'track-straight', 22], [-15, 8, 'track-straight', 22], [-16, 8, 'track-corner', 16],
  [-16, 9, 'track-straight', 0], [-16, 10, 'track-straight', 0], [-16, 11, 'track-straight', 0],
  [-16, 12, 'track-straight', 0], [-16, 13, 'track-straight', 0], [-16, 14, 'track-straight', 0],
  [-16, 15, 'track-straight', 0], [-16, 16, 'track-straight', 0], [-16, 17, 'track-corner', 22],
  [-17, 17, 'track-straight', 22], [-18, 17, 'track-straight', 22], [-19, 17, 'track-straight', 22],
  [-20, 17, 'track-straight', 22], [-21, 17, 'track-straight', 22], [-22, 17, 'track-straight', 22],
  [-23, 17, 'track-straight', 22], [-24, 17, 'track-corner', 10],
  [-24, 16, 'track-straight', 10], [-24, 15, 'track-straight', 10], [-24, 14, 'track-straight', 10],
  [-24, 13, 'track-straight', 10], [-24, 12, 'track-straight', 10], [-24, 11, 'track-straight', 10],
  [-24, 10, 'track-straight', 10], [-24, 9, 'track-straight', 10], [-24, 8, 'track-straight', 10],
  [-24, 7, 'track-straight', 10], [-24, 6, 'track-straight', 10], [-24, 5, 'track-straight', 10],
  [-24, 4, 'track-straight', 10], [-24, 3, 'track-straight', 10], [-24, 2, 'track-straight', 10],
  [-24, 1, 'track-straight', 10], [-24, 0, 'track-straight', 10], [-24, -1, 'track-straight', 10],
  [-24, -2, 'track-straight', 10], [-24, -3, 'track-straight', 10], [-24, -4, 'track-straight', 10],
  [-24, -5, 'track-straight', 10], [-24, -6, 'track-straight', 10], [-24, -7, 'track-straight', 10],
  [-24, -8, 'track-straight', 10], [-24, -9, 'track-straight', 10], [-24, -10, 'track-straight', 10],
  [-24, -11, 'track-straight', 10], [-24, -12, 'track-straight', 10], [-24, -13, 'track-corner', 16],
  [-23, -13, 'track-straight', 16], [-22, -13, 'track-straight', 16], [-21, -13, 'track-straight', 16],
  [-20, -13, 'track-straight', 16], [-19, -13, 'track-straight', 16], [-18, -13, 'track-straight', 16],
  [-17, -13, 'track-straight', 16], [-16, -13, 'track-straight', 16], [-15, -13, 'track-straight', 16],
  [-14, -13, 'track-corner', 0],
  [-14, -12, 'track-straight', 0], [-14, -11, 'track-straight', 0], [-14, -10, 'track-straight', 0],
  [-14, -9, 'track-straight', 0], [-14, -8, 'track-straight', 0], [-14, -7, 'track-straight', 0],
  [-14, -6, 'track-corner', 10],
  [-13, -6, 'track-straight', 16], [-12, -6, 'track-straight', 16], [-11, -6, 'track-straight', 16],
  [-10, -6, 'track-straight', 16], [-9, -6, 'track-straight', 16], [-8, -6, 'track-corner', 22],
  [-8, -7, 'track-straight', 10], [-8, -8, 'track-straight', 10], [-8, -9, 'track-straight', 10],
  [-8, -10, 'track-corner', 16],
  [-7, -10, 'track-straight', 16], [-6, -10, 'track-straight', 16], [-5, -10, 'track-straight', 16],
  [-4, -10, 'track-straight', 16], [-3, -10, 'track-straight', 16], [-2, -10, 'track-straight', 16],
  [-1, -10, 'track-straight', 16], [0, -10, 'track-corner', 0],
  [0, -9, 'track-straight', 0], [0, -8, 'track-straight', 0], [0, -7, 'track-straight', 0],
  [0, -6, 'track-straight', 0], [0, -5, 'track-straight', 0], [0, -4, 'track-straight', 0],
  [0, -3, 'track-straight', 0], [0, -2, 'track-straight', 0], [0, -1, 'track-straight', 0],
];

export const DEFAULT_TRACK_ID = 'woodland-long-v4';

export type SlalomPylon = { x: number; z: number; radius: number; height: number };
const roadUnit = CELL_RAW * GRID_SCALE;
const defaultSlalomPylons: readonly SlalomPylon[] = [3, 4, 5].flatMap((gridZ, gate) =>
  [-1, 1].map((side) => ({
    x: roadUnit / 2 + (gate % 2 === 0 ? 0.9 : -0.9) + side * 1.54,
    z: (gridZ + 0.5) * roadUnit,
    radius: 0.42,
    height: 0.94,
  })),
);

export function getSlalomPylons(customCells: TrackCell[] | null): readonly SlalomPylon[] {
  return customCells ? [] : defaultSlalomPylons;
}

/** Campsites and paddock clearings beside the long circuit. */
const DECO_CELLS: DecorationCell[] = [
  [1, -1, 'decoration-tents', 22], [1, 2, 'decoration-tents', 22], [1, 5, 'decoration-tents', 22],
  [-3, 4, 'decoration-tents', 0], [-4, 4, 'decoration-tents', 10],
  [-7, 0, 'decoration-tents', 16], [-7, -1, 'decoration-tents', 16],
  [1, 0, 'decoration-empty', 0], [1, 3, 'decoration-empty', 0], [1, 6, 'decoration-empty', 0],
];

const NPCS: Array<[string, number, number, number]> = [
  ['vehicle-truck-green', 1, 0, 0], ['vehicle-truck-purple', 1, 3, 15], ['vehicle-truck-red', 1, 6, -15],
];

export function buildTrack(scene: THREE.Scene, models: ModelMap, customCells: TrackCell[] | null): (elapsed: number, reducedMotion: boolean) => void {
  const trackGroup = new THREE.Group();
  trackGroup.position.y = -0.5;
  const pieces = new THREE.Group();
  const decorations = new THREE.Group();
  const cells = customCells ?? TRACK_CELLS;
  const roadCellKeys = new Set(cells.map(([x, z]) => `${x},${z}`));
  const raceDetails = new THREE.Group();
  raceDetails.name = 'race-surface-markings';
  const paint = new THREE.MeshStandardMaterial({ color: 0xfff8e7, roughness: 0.9 });
  const curbRed = new THREE.MeshStandardMaterial({ color: 0xd64137, roughness: 0.85 });
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x303b43, roughness: 0.98 });
  const gravel = new THREE.MeshStandardMaterial({ color: 0x9c7853, roughness: 1 });
  const curbMaterials = [curbRed, paint];
  const surfaceInstances = new Map<THREE.BufferGeometry, Map<THREE.Material | THREE.Material[], THREE.Matrix4[]>>();
  const edge = (CELL_RAW / 2 - 1.1) * GRID_SCALE;
  const roadGeometry = new THREE.PlaneGeometry(edge * 2, roadUnit);
  const edgeGeometry = new THREE.PlaneGeometry(0.09, roadUnit);
  const curbGeometry = new THREE.PlaneGeometry(0.34, roadUnit / 8);
  const shoulderGeometry = new THREE.PlaneGeometry(2.35, roadUnit);
  const arcInner = 1.1 * GRID_SCALE;
  const arcOuter = (CELL_RAW - 1.1) * GRID_SCALE;
  const arcRoad = new THREE.RingGeometry(arcInner, arcOuter, 32, 1, 0, Math.PI / 2);
  const arcShoulder = new THREE.RingGeometry(arcOuter + 1.05, arcOuter + 3.4, 32, 1, 0, Math.PI / 2);
  const arcEdges = [arcInner, arcOuter].map((radius) => new THREE.RingGeometry(radius - 0.045, radius + 0.045, 32, 1, 0, Math.PI / 2));
  const arcCurbs = [arcInner - 0.32, arcOuter + 0.32].map((radius) => {
    const geometry = new THREE.RingGeometry(Math.max(0.02, radius - 0.17), radius + 0.17, 32, 1, 0, Math.PI / 2);
    geometry.clearGroups();
    for (let index = 0; index < 8; index += 1) geometry.addGroup(index * 24, 24, index % 2);
    return geometry;
  });

  for (const [gridX, gridZ, kind, orientation] of cells) {
    const piece = placePiece(models, kind, gridX, gridZ, orientation);
    if (piece) pieces.add(piece);
    if (kind === 'track-bump') continue;
    const surface = new THREE.Group();
    surface.position.set((gridX + 0.5) * roadUnit, -0.112, (gridZ + 0.5) * roadUnit);
    surface.rotation.y = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    surface.updateMatrix();
    const addPaint = (geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x: number, y: number, z: number): void => {
      instanceDummy.rotation.set(-Math.PI / 2, 0, 0); instanceDummy.position.set(x, y, z); instanceDummy.updateMatrix();
      let byMaterial = surfaceInstances.get(geometry);
      if (!byMaterial) { byMaterial = new Map(); surfaceInstances.set(geometry, byMaterial); }
      let matrices = byMaterial.get(material);
      if (!matrices) { matrices = []; byMaterial.set(material, matrices); }
      matrices.push(new THREE.Matrix4().multiplyMatrices(surface.matrix, instanceDummy.matrix));
    };
    if (kind === 'track-corner') {
      addPaint(arcRoad, asphalt, -roadUnit / 2, -0.008, roadUnit / 2);
      addPaint(arcShoulder, gravel, -roadUnit / 2, 0.012, roadUnit / 2);
      for (const geometry of arcEdges) addPaint(geometry, paint, -roadUnit / 2, 0, roadUnit / 2);
      for (const geometry of arcCurbs) addPaint(geometry, curbMaterials, -roadUnit / 2, 0.006, roadUnit / 2);
    } else {
      addPaint(roadGeometry, asphalt, 0, -0.008, 0);
      for (const side of [-1, 1]) {
        const radians = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
        const adjacentX = gridX + Math.round(side * Math.cos(radians));
        const adjacentZ = gridZ - Math.round(side * Math.sin(radians));
        if (!roadCellKeys.has(`${adjacentX},${adjacentZ}`)) addPaint(shoulderGeometry, gravel, side * (edge + 2.05), 0.012, 0);
        addPaint(edgeGeometry, paint, side * edge, 0, 0);
        for (let index = 0; index < 8; index += 1) addPaint(curbGeometry, index % 2 === 0 ? curbRed : paint, side * (edge + 0.32), 0.006, -roadUnit / 2 + (index + 0.5) * roadUnit / 8);
      }
    }
    if (kind === 'track-finish') {
      const checkerGeometry = new THREE.PlaneGeometry(edge / 8, 0.35);
      for (let column = 0; column < 16; column += 1) {
        for (let row = 0; row < 2; row += 1) addPaint(checkerGeometry, (column + row) % 2 === 0 ? paint : asphalt, -edge + (column + 0.5) * edge / 8, 0.012, (row - 0.5) * 0.35);
      }
      const gridCrossbar = new THREE.PlaneGeometry(0.95, 0.075);
      const gridSide = new THREE.PlaneGeometry(0.075, 0.55);
      for (let row = 0; row < 3; row += 1) {
        for (const side of [-1, 1]) {
          const z = -1.2 - row * 0.9 + (side === -1 ? 0 : 0.35);
          addPaint(gridCrossbar, paint, side * 1.35, 0.012, z);
          addPaint(gridSide, paint, side * 1.35 - 0.44, 0.012, z - 0.24);
          addPaint(gridSide, paint, side * 1.35 + 0.44, 0.012, z - 0.24);
        }
      }
    }
  }
  for (const [geometry, materials] of surfaceInstances) {
    for (const [material, matrices] of materials) {
      const instances = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((matrix, index) => instances.setMatrixAt(index, matrix));
      instances.receiveShadow = true; raceDetails.add(instances);
    }
  }
  scene.add(raceDetails);

  const guideShape = new THREE.Shape();
  guideShape.moveTo(0, -0.55); guideShape.lineTo(-0.46, 0.12); guideShape.lineTo(-0.18, 0.12);
  guideShape.lineTo(-0.18, 0.45); guideShape.lineTo(0.18, 0.45); guideShape.lineTo(0.18, 0.12);
  guideShape.lineTo(0.46, 0.12); guideShape.closePath();
  const guideGeometry = new THREE.ShapeGeometry(guideShape);
  const guideMaterials = Array.from({ length: 3 }, () => new THREE.MeshBasicMaterial({ color: 0xf6cd65, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }));
  const guides = new THREE.Group(); guides.name = 'animated-track-guidance';
  cells.forEach((cell, index) => {
    const isCornerApproach = cell[2] === 'track-corner';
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
  const buckets: Record<DecorationKind, number[]> = {
    'decoration-empty': emptyPositions, 'decoration-forest': forestPositions, 'decoration-tents': tentPositions,
  };

  if (!customCells) {
    for (const [gridX, gridZ, kind, orientation] of DECO_CELLS) {
      if (occupied.has(`${gridX},${gridZ}`)) continue;
      occupied.add(`${gridX},${gridZ}`);
      buckets[kind].push((gridX + 0.5) * CELL_RAW, (gridZ + 0.5) * CELL_RAW, ((ORIENT_DEG[orientation] ?? 0) / 90) | 0);
    }
  }

  const hash = (gridX: number, gridZ: number): number => {
    let value = gridX * 374761393 + gridZ * 668265263;
    value = (value ^ (value >> 13)) * 1274126177;
    return (value ^ (value >> 16)) >>> 0;
  };
  const padding = 3;
  for (let gridZ = minZ - padding; gridZ <= maxZ + padding; gridZ += 1) {
    for (let gridX = minX - padding; gridX <= maxX + padding; gridX += 1) {
      if (occupied.has(`${gridX},${gridZ}`)) continue;
      const distanceX = gridX < minX ? minX - gridX : gridX > maxX ? gridX - maxX : 0;
      const distanceZ = gridZ < minZ ? minZ - gridZ : gridZ > maxZ ? gridZ - maxZ : 0;
      const x = (gridX + 0.5) * CELL_RAW;
      const z = (gridZ + 0.5) * CELL_RAW;
      const woodland = !customCells && (gridZ <= -4 || (gridX <= -6 && gridZ <= 1));
      if (Math.max(distanceX, distanceZ) > 1 || woodland) forestPositions.push(x, z, 0);
      else if (customCells && hash(gridX, gridZ) % 7 === 0) tentPositions.push(x, z, hash(gridX, gridZ) % 4);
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
    new THREE.MeshStandardMaterial({ color: 0x254b52, roughness: 0.72 }),
  );
  tabletop.position.set((minX + maxX + 1) * roadUnit / 2, -1, (minZ + maxZ + 1) * roadUnit / 2);
  tabletop.receiveShadow = true;
  scene.add(tabletop);
  const room = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: 0xd9e5dc, roughness: 1 }));
  room.rotation.x = -Math.PI / 2; room.position.y = -1.81; room.receiveShadow = true; scene.add(room);

  const markerGeometry = new THREE.BoxGeometry(0.24, 0.8, 0.24);
  const markerMaterial = new THREE.MeshStandardMaterial({ color: 0xf4c546, roughness: 0.6 });
  const markerCap = new THREE.MeshStandardMaterial({ color: 0xfff6db, roughness: 0.7 });
  const capGeometry = new THREE.BoxGeometry(0.28, 0.15, 0.28);
  const flagPoleGeometry = new THREE.CylinderGeometry(0.035, 0.045, 1.35, 6);
  const flagPanelGeometry = new THREE.PlaneGeometry(0.34, 0.35);
  const flagMaterials = [new THREE.MeshStandardMaterial({ color: 0xe7492e, side: THREE.DoubleSide }), new THREE.MeshStandardMaterial({ color: 0xf6cd65, side: THREE.DoubleSide })];
  const flagTips: Array<{ hinge: THREE.Group; phase: number }> = [];
  for (const [gridX, gridZ, kind, orientation] of cells) {
    if (kind !== 'track-corner') continue;
    const radians = THREE.MathUtils.degToRad(ORIENT_DEG[orientation]);
    const corner = new THREE.Group();
    corner.position.set((gridX + 0.5) * roadUnit, 0, (gridZ + 0.5) * roadUnit);
    corner.rotation.y = radians;
    for (let index = 0; index <= 4; index += 1) {
      const angle = -index * Math.PI / 8;
      const marker = new THREE.Mesh(markerGeometry, markerMaterial);
      marker.position.set((-CELL_RAW / 2 + Math.cos(angle) * (CELL_RAW - 0.65)) * GRID_SCALE, 0.4, (CELL_RAW / 2 + Math.sin(angle) * (CELL_RAW - 0.65)) * GRID_SCALE);
      const cap = new THREE.Mesh(capGeometry, markerCap); cap.position.y = 0.4; marker.add(cap); corner.add(marker);
      if (index === 2) {
        const pole = new THREE.Mesh(flagPoleGeometry, markerCap);
        pole.position.set(marker.position.x, 1.35, marker.position.z); corner.add(pole);
        const flag = new THREE.Group(); flag.position.set(marker.position.x, 1.82, marker.position.z);
        const fixed = new THREE.Mesh(flagPanelGeometry, flagMaterials[0]); fixed.position.x = 0.17; flag.add(fixed);
        const hinge = new THREE.Group(); hinge.name = 'marshal-flag-tip'; hinge.position.x = 0.34;
        const tip = new THREE.Mesh(flagPanelGeometry, flagMaterials[1]); tip.position.x = 0.17; hinge.add(tip); flag.add(hinge);
        corner.add(flag); flagTips.push({ hinge, phase: flagTips.length * 0.8 });
      }
    }
    scene.add(corner);
  }
  if (!flagTips.length) { flagPoleGeometry.dispose(); flagPanelGeometry.dispose(); flagMaterials.forEach((material) => material.dispose()); }

  const slalomPylons = getSlalomPylons(customCells);
  if (slalomPylons.length) {
    const slalom = new THREE.Group(); slalom.name = 'slalom-obstacles';
    const { radius, height } = slalomPylons[0];
    const orange = new THREE.MeshStandardMaterial({ color: 0xee6833, roughness: 0.68 });
    const white = new THREE.MeshStandardMaterial({ color: 0xfff7df, roughness: 0.7 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x263b40, roughness: 0.88 });
    const body = new THREE.CylinderGeometry(radius * 0.7, radius * 0.81, height - 0.16, 8);
    const base = new THREE.CylinderGeometry(radius, radius, 0.14, 8);
    const stripe = new THREE.CylinderGeometry(radius * 0.74, radius * 0.78, 0.12, 8);
    const cap = new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, 0.1, 8);
    const part = (parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, y: number): void => {
      const mesh = new THREE.Mesh(geometry, material); mesh.position.y = y; mesh.castShadow = true; parent.add(mesh);
    };
    slalomPylons.forEach((pylon) => {
      const marker = new THREE.Group(); marker.name = 'slalom-pylon'; marker.position.set(pylon.x, -0.1, pylon.z);
      part(marker, base, dark, 0.07); part(marker, body, orange, 0.48);
      part(marker, stripe, white, 0.37); part(marker, stripe, white, 0.64); part(marker, cap, dark, 0.89);
      slalom.add(marker);
    });
    const cueMaterial = new THREE.MeshBasicMaterial({ color: 0xf6cd65, side: THREE.DoubleSide });
    const cueGeometry = new THREE.PlaneGeometry(0.25, 0.9);
    for (const side of [-1, 1]) {
      for (let index = 0; index < 3; index += 1) {
        const cue = new THREE.Mesh(cueGeometry, cueMaterial);
        cue.name = 'slalom-entry-cue'; cue.rotation.x = -Math.PI / 2;
        cue.position.set(roadUnit / 2 + side * (1.05 + index * 0.32), -0.065, slalomPylons[0].z - roadUnit * 0.68);
        slalom.add(cue);
      }
    }
    scene.add(slalom);
  }

  const finish = cells.find((cell) => cell[2] === 'track-finish');
  if (finish) {
    const gate = new THREE.Group();
    gate.position.set((finish[0] + 0.5) * roadUnit, 0, (finish[1] + 0.5) * roadUnit);
    gate.rotation.y = THREE.MathUtils.degToRad(ORIENT_DEG[finish[3]]);
    const beamMaterial = new THREE.MeshStandardMaterial({ color: 0x193b43, roughness: 0.65 });
    const postGeometry = new THREE.BoxGeometry(0.22, 3.8, 0.22);
    for (const side of [-1, 1]) { const post = new THREE.Mesh(postGeometry, beamMaterial); post.position.set(side * 3.2, 1.9, 0); gate.add(post); }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.7, 0.24), beamMaterial); banner.position.y = 3.45; gate.add(banner);
    const checkerGeometry = new THREE.BoxGeometry(0.4, 0.3, 0.27);
    for (let column = 0; column < 16; column += 1) {
      for (let row = 0; row < 2; row += 1) {
        if ((column + row) % 2 !== 0) continue;
        const checker = new THREE.Mesh(checkerGeometry, markerCap); checker.position.set((column - 7.5) * 0.4, 3.3 + row * 0.3, 0); gate.add(checker);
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

  if (!customCells) {
    for (const [name, gridX, gridZ, rotation] of NPCS) {
      const source = models[name];
      if (!source) continue;
      const npc = source.clone();
      npc.position.set((gridX + 0.5) * roadUnit, -0.1, (gridZ + 0.5) * roadUnit);
      npc.rotation.y = THREE.MathUtils.degToRad(rotation + 180);
      npc.traverse((object) => {
        if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; }
      });
      scene.add(npc);
    }
  }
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

export function computeSpawnPosition(cells: TrackCell[] | null): { position: [number, number, number]; angle: number } {
  const finish = (cells ?? TRACK_CELLS).find((cell) => cell[2] === 'track-finish') ?? TRACK_CELLS[0];
  const angle = THREE.MathUtils.degToRad(ORIENT_DEG[finish[3]]);
  return { position: [(finish[0] + 0.5) * CELL_RAW * GRID_SCALE, 0.5, (finish[1] + 0.5) * CELL_RAW * GRID_SCALE], angle };
}

export function computeTrackBounds(cells: TrackCell[] | null): { centerX: number; centerZ: number; halfWidth: number; halfDepth: number } {
  const list = cells?.length ? cells : TRACK_CELLS;
  const xs = list.map((cell) => cell[0]); const zs = list.map((cell) => cell[1]); const unit = CELL_RAW * GRID_SCALE;
  const minX = Math.min(...xs); const maxX = Math.max(...xs); const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
  return { centerX: (minX + maxX + 1) * unit / 2, centerZ: (minZ + maxZ + 1) * unit / 2, halfWidth: (maxX - minX + 3) * unit / 2, halfDepth: (maxZ - minZ + 3) * unit / 2 };
}
