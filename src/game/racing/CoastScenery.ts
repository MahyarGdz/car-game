import * as THREE from 'three';
import { CELL_RAW, GRID_SCALE, ROAD_HALF_WIDTH } from './Track';
import { COAST_BRIDGE, COAST_CELLS, COAST_DECK_HALF_WIDTH, coastHeight, forEachCoastBarrier, forEachCoastRoadSegment } from './CoastCourse';

const UNIT = CELL_RAW * GRID_SCALE;
const SEA_Y = -17;
const dummy = new THREE.Object3D();
const palette = {
  sea: 0x3bafc3, deepSea: 0x248da7, foam: 0xd8fff0,
  grass: 0x7f9e66, grassLight: 0xa2b77b, cliff: 0xb69b77,
  cliffShade: 0x8c806f, mountain: 0x72918a, mountainLight: 0xa1b7a4,
  pine: 0x276d60, pineLight: 0x55977c, trunk: 0x8c684b,
  asphalt: 0x435361, shoulder: 0xb2b3a5, ivory: 0xfff1d0,
  red: 0xd95c48, steel: 0xd77255, bridge: 0xd6c2a0, trim: 0x53787c,
};

function material(color: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...extra });
}

function instanced(group: THREE.Group, name: string, geometry: THREE.BufferGeometry, mat: THREE.Material,
  entries: readonly { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry?: number; rx?: number; rz?: number }[]): THREE.InstancedMesh | null {
  if (!entries.length) { geometry.dispose(); mat.dispose(); return null; }
  const mesh = new THREE.InstancedMesh(geometry, mat, entries.length);
  mesh.name = name; mesh.castShadow = true; mesh.receiveShadow = true;
  entries.forEach((entry, index) => {
    dummy.position.set(entry.x, entry.y, entry.z); dummy.rotation.set(entry.rx ?? 0, entry.ry ?? 0, entry.rz ?? 0, 'YXZ');
    dummy.scale.set(entry.sx, entry.sy, entry.sz); dummy.updateMatrix(); mesh.setMatrixAt(index, dummy.matrix);
  });
  group.add(mesh); return mesh;
}

function mesh(group: THREE.Group, name: string, geometry: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const result = new THREE.Mesh(geometry, mat); result.name = name; result.position.set(x, y, z);
  result.castShadow = true; result.receiveShadow = true; group.add(result); return result;
}

const hash = (x: number, z: number): number => {
  let value = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 0xffffffff;
};

/** An island shelf follows the road cut, with a genuine open-water gap beneath the bridge. */
function buildLand(group: THREE.Group): void {
  const occupied = new Set(COAST_CELLS.map(([x, z]) => `${x},${z}`));
  const xs = COAST_CELLS.map(([x]) => x), zs = COAST_CELLS.map(([, z]) => z);
  const minX = Math.min(...xs) - 3, maxX = Math.max(...xs) + 3;
  const minZ = Math.min(...zs) - 3, maxZ = Math.max(...zs) + 3;
  const land = new Set<string>();
  for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
    const nearRoad = [-2, -1, 0, 1, 2].some((dz) => [-2, -1, 0, 1, 2].some((dx) => occupied.has(`${x + dx},${z + dz}`)));
    const centerX = (x + 0.5) * UNIT, centerZ = (z + 0.5) * UNIT;
    const underBridge = centerZ > COAST_BRIDGE.startZ - UNIT * 0.35 && centerZ < COAST_BRIDGE.endZ + UNIT * 0.35 && Math.abs(centerX - COAST_BRIDGE.x) < UNIT * 4;
    if (nearRoad && !underBridge) land.add(`${x},${z}`);
  }
  const top: number[] = [], colors: number[] = [], cliff: number[] = [], shore: number[] = [], shallows: number[] = [];
  const foamEdges: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [];
  const colorA = new THREE.Color(palette.grass), colorB = new THREE.Color(palette.grassLight);
  const corner = (x: number, z: number): [number, number, number] => {
    const adjacent = [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]];
    const onRoad = adjacent.some(([gx, gz]) => occupied.has(`${gx},${gz}`));
    const onEdge = adjacent.some(([gx, gz]) => !land.has(`${gx},${gz}`));
    // Shared coastline vertices break up the tile grid; the road's own corners stay fixed.
    const offsetX = onEdge && !onRoad ? (hash(x + 201, z) - 0.5) * UNIT * 0.7 : 0;
    const offsetZ = onEdge && !onRoad ? (hash(x, z + 401) - 0.5) * UNIT * 0.7 : 0;
    const px = x * UNIT + offsetX, pz = z * UNIT + offsetZ;
    return [px, coastHeight(px, pz) - 0.7, pz];
  };
  const addTop = (p: number[], a: [number, number, number], b: [number, number, number], c: [number, number, number]) => { p.push(...a, ...b, ...c); };
  for (const key of land) {
    const [x, z] = key.split(',').map(Number);
    const a = corner(x, z), b = corner(x + 1, z), c = corner(x + 1, z + 1), d = corner(x, z + 1);
    addTop(top, a, d, b); addTop(top, b, d, c);
    const shade = colorA.clone().lerp(colorB, hash(x, z) * 0.35);
    for (let i = 0; i < 6; i++) colors.push(shade.r, shade.g, shade.b);
    const edge = (p: [number, number, number], q: [number, number, number], outX: number, outZ: number) => {
      const pOffset = 4 + hash(p[0], p[2]) * 3, qOffset = 4 + hash(q[0], q[2]) * 3;
      const pm: [number, number, number] = [p[0] + outX * pOffset * 0.45, Math.max(SEA_Y + 2.5, (p[1] + SEA_Y) / 2), p[2] + outZ * pOffset * 0.45];
      const qm: [number, number, number] = [q[0] + outX * qOffset * 0.45, Math.max(SEA_Y + 2.5, (q[1] + SEA_Y) / 2), q[2] + outZ * qOffset * 0.45];
      const p0: [number, number, number] = [p[0] + outX * pOffset, SEA_Y + 0.12, p[2] + outZ * pOffset];
      const q0: [number, number, number] = [q[0] + outX * qOffset, SEA_Y + 0.12, q[2] + outZ * qOffset];
      const topMid: [number, number, number] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
      const rough = hash(p[0] + q[0], p[2] + q[2]);
      const middle: [number, number, number] = [(pm[0] + qm[0]) / 2 + outX * rough * 2,
        Math.max(SEA_Y + 2, (pm[1] + qm[1]) / 2 + (rough - 0.5) * 3), (pm[2] + qm[2]) / 2 + outZ * rough * 2];
      addTop(cliff, p, topMid, pm); addTop(cliff, topMid, middle, pm);
      addTop(cliff, topMid, q, middle); addTop(cliff, q, qm, middle);
      addTop(shore, pm, middle, p0); addTop(shore, middle, q0, p0); addTop(shore, middle, qm, q0);
      const po: [number, number, number] = [p0[0] + outX * 5, SEA_Y + 0.03, p0[2] + outZ * 5];
      const qo: [number, number, number] = [q0[0] + outX * 5, SEA_Y + 0.03, q0[2] + outZ * 5];
      addTop(shallows, p0, q0, po); addTop(shallows, q0, qo, po);
      const dx = q0[0] - p0[0], dz = q0[2] - p0[2];
      foamEdges.push({ x: (p0[0] + q0[0]) / 2, y: SEA_Y + 0.15, z: (p0[2] + q0[2]) / 2,
        sx: Math.hypot(dx, dz) * 0.78, sy: 0.025, sz: 0.3, ry: -Math.atan2(dz, dx) });
    };
    if (!land.has(`${x},${z - 1}`)) edge(a, b, 0, -1);
    if (!land.has(`${x + 1},${z}`)) edge(b, c, 1, 0);
    if (!land.has(`${x},${z + 1}`)) edge(c, d, 0, 1);
    if (!land.has(`${x - 1},${z}`)) edge(d, a, -1, 0);
  }
  const groundGeometry = new THREE.BufferGeometry();
  groundGeometry.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
  groundGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); groundGeometry.computeVertexNormals();
  mesh(group, 'coast-island-top', groundGeometry, material(0xffffff, { vertexColors: true, side: THREE.DoubleSide }), 0, 0, 0);
  const cliffGeometry = new THREE.BufferGeometry(); cliffGeometry.setAttribute('position', new THREE.Float32BufferAttribute(cliff, 3)); cliffGeometry.computeVertexNormals();
  mesh(group, 'coast-cliff-faces', cliffGeometry, material(palette.cliff, { side: THREE.DoubleSide }), 0, 0, 0);
  const shoreGeometry = new THREE.BufferGeometry(); shoreGeometry.setAttribute('position', new THREE.Float32BufferAttribute(shore, 3)); shoreGeometry.computeVertexNormals();
  mesh(group, 'coast-rocky-shore', shoreGeometry, material(0xcbb99a, { side: THREE.DoubleSide }), 0, 0, 0);
  const shallowsGeometry = new THREE.BufferGeometry(); shallowsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(shallows, 3)); shallowsGeometry.computeVertexNormals();
  mesh(group, 'coast-shallows', shallowsGeometry, material(0x82d9c6, { side: THREE.DoubleSide }), 0, 0, 0);
  const shoreFoam = instanced(group, 'coast-shore-foam', new THREE.BoxGeometry(1, 1, 1), material(palette.foam), foamEdges);
  if (shoreFoam) shoreFoam.castShadow = false;
}

function buildBridge(group: THREE.Group): void {
  const { x, startZ, endZ, deckY } = COAST_BRIDGE;
  const length = endZ - startZ, centerZ = (startZ + endZ) / 2;
  const width = ROAD_HALF_WIDTH * 2 + 3.8;
  mesh(group, 'coast-bridge-deck', new THREE.BoxGeometry(width, 1.15, length + 10), material(palette.bridge), x, deckY - 0.65, centerZ);
  const uprights: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
  const hangers: typeof uprights = [], beams: typeof uprights = [], supports: typeof uprights = [];
  const towerZ = [startZ + 7, endZ - 7], sideX = ROAD_HALF_WIDTH + 1.6;
  const towerHeight = 24, cableBottom = deckY + 6;
  for (const z of towerZ) {
    for (const side of [-1, 1]) {
      uprights.push({ x: x + side * sideX, y: deckY + towerHeight / 2, z, sx: 1.15, sy: towerHeight, sz: 1.4 });
      supports.push({ x: x + side * sideX, y: (deckY + SEA_Y) / 2, z, sx: 1.65, sy: deckY - SEA_Y, sz: 2 });
    }
    beams.push({ x, y: deckY + towerHeight - 1.4, z, sx: sideX * 2 + 1.3, sy: 1.1, sz: 1.2 });
    beams.push({ x, y: deckY + 8.5, z, sx: sideX * 2 + 1.3, sy: 0.65, sz: 0.75 });
  }
  const braces: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rz: number }> = [];
  for (const z of towerZ) for (let i = 0; i < 10; i++) braces.push({
    x: x - sideX + (i + 0.5) * sideX * 2 / 10, y: deckY + towerHeight - 2.6, z: z - 0.7,
    sx: sideX * 2 / 10 + 0.2, sy: 0.13, sz: 0.18, rz: (i % 2 ? -1 : 1) * 0.65,
  });
  instanced(group, 'coast-bridge-truss', new THREE.BoxGeometry(1, 1, 1), material(0xf2bc91), braces);
  instanced(group, 'coast-bridge-towers', new THREE.BoxGeometry(1, 1, 1), material(palette.steel), uprights);
  instanced(group, 'coast-bridge-crossbeams', new THREE.BoxGeometry(1, 1, 1), material(palette.steel), beams);
  instanced(group, 'coast-bridge-piers', new THREE.BoxGeometry(1, 1, 1), material(palette.cliffShade), supports);
  for (const side of [-1, 1]) {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, z = towerZ[0] + (towerZ[1] - towerZ[0]) * t;
      const y = cableBottom + (towerHeight - 1 - (cableBottom - deckY)) * (2 * t - 1) ** 2;
      points.push(new THREE.Vector3(x + side * sideX, y, z));
      if (i > 0 && i < 24 && i % 2 === 0) hangers.push({ x: x + side * sideX, y: (y + deckY + 0.7) / 2, z, sx: 0.11, sy: y - deckY - 0.7, sz: 0.11 });
    }
    mesh(group, `coast-bridge-cable-${side}`, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 64, 0.12, 5, false), material(palette.steel), 0, 0, 0);
  }
  instanced(group, 'coast-bridge-hangers', new THREE.BoxGeometry(1, 1, 1), material(palette.steel), hangers);
}

type Point3 = [number, number, number];
function buildRoad(group: THREE.Group): void {
  const base: number[] = [], asphalt: number[] = [], curbsRed: number[] = [], curbsWhite: number[] = [], lines: number[] = [];
  const blend = (left: Point3, right: Point3, t: number, height: number): Point3 => [
    THREE.MathUtils.lerp(left[0], right[0], t), THREE.MathUtils.lerp(left[1], right[1], t) + height, THREE.MathUtils.lerp(left[2], right[2], t),
  ];
  const strip = (target: number[], ls: Point3, rs: Point3, le: Point3, re: Point3, start: number, end: number, height: number) => {
    const a = blend(ls, rs, start, height), b = blend(ls, rs, end, height);
    const c = blend(le, re, start, height), d = blend(le, re, end, height);
    target.push(...a, ...c, ...b, ...b, ...c, ...d);
  };
  const edge = (1 - ROAD_HALF_WIDTH / COAST_DECK_HALF_WIDTH) / 2;
  let segment = 0;
  forEachCoastRoadSegment(({ leftStart: ls, rightStart: rs, leftEnd: le, rightEnd: re, index }) => {
    strip(base, ls, rs, le, re, 0, 1, 0.005);
    strip(asphalt, ls, rs, le, re, edge, 1 - edge, 0.015);
    const curb = (index + segment) % 2 ? curbsRed : curbsWhite;
    strip(curb, ls, rs, le, re, edge * 0.15, edge * 0.8, 0.025);
    strip(curb, ls, rs, le, re, 1 - edge * 0.8, 1 - edge * 0.15, 0.025);
    if (segment % 2 === 0 && COAST_CELLS[index][2] !== 'track-corner') strip(lines, ls, rs, le, re, 0.496, 0.504, 0.026);
    segment++;
  });
  const surface = (name: string, values: number[], color: number) => {
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3)); geometry.computeVertexNormals();
    mesh(group, name, geometry, material(color, { side: THREE.DoubleSide }), 0, 0, 0);
  };
  surface('coast-road-deck', base, palette.shoulder);
  surface('coast-asphalt', asphalt, palette.asphalt);
  surface('coast-curbs-red', curbsRed, palette.red);
  surface('coast-curbs-white', curbsWhite, palette.ivory);
  surface('coast-road-centreline', lines, palette.ivory);
  const bases: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; rx: number }> = [];
  const caps: typeof bases = [];
  forEachCoastBarrier(({ x, y, z, width, height, length, yaw, pitch }) => {
    bases.push({ x, y, z, sx: width, sy: height, sz: length, ry: yaw, rx: pitch });
    caps.push({ x, y: y + height * 0.38, z, sx: width + 0.08, sy: Math.max(0.12, height * 0.22), sz: length, ry: yaw, rx: pitch });
  });
  instanced(group, 'coast-crash-barriers', new THREE.BoxGeometry(1, 1, 1), material(palette.trim), bases);
  instanced(group, 'coast-barrier-highlights', new THREE.BoxGeometry(1, 1, 1), material(palette.ivory), caps);
}

function buildStart(group: THREE.Group): void {
  const [gridX, gridZ] = COAST_CELLS[0], x = (gridX + 0.5) * UNIT, z = (gridZ + 0.5) * UNIT;
  const y = coastHeight(x, z), side = ROAD_HALF_WIDTH + 1.15;
  const structure = [
    { x: x - side, y: y + 2.6, z, sx: 0.48, sy: 5.2, sz: 0.6 },
    { x: x + side, y: y + 2.6, z, sx: 0.48, sy: 5.2, sz: 0.6 },
    { x, y: y + 4.8, z, sx: side * 2 + 0.5, sy: 1.05, sz: 0.55 },
  ];
  instanced(group, 'coast-start-gate', new THREE.BoxGeometry(1, 1, 1), material(palette.trim), structure);
  const checkers: typeof structure = [];
  for (let i = 0; i < 16; i++) for (let row = 0; row < 2; row++) if ((i + row) % 2 === 0) {
    checkers.push({ x: x - side + (i + 0.5) * side / 8, y: y + 4.54 + row * 0.46, z: z - 0.285, sx: side / 8, sy: 0.46, sz: 0.04 });
  }
  instanced(group, 'coast-start-checkers', new THREE.BoxGeometry(1, 1, 1), material(palette.ivory), checkers);
  // A subtle white stripe spans the actual elevated finish plane.
  const stripe = mesh(group, 'coast-start-line', new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 0.22), material(palette.ivory, { side: THREE.DoubleSide }), x, y + 0.04, z);
  stripe.rotation.x = -Math.PI / 2;
}

function buildVegetation(group: THREE.Group): void {
  const occupied = new Set(COAST_CELLS.map(([x, z]) => `${x},${z}`));
  const trees: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];
  const trunks: typeof trees = [], crowns: typeof trees = [], rocks: typeof trees = [];
  const candidate = new Set<string>();
  for (const [gridX, gridZ] of COAST_CELLS) for (const dx of [-2, -1, 0, 1, 2]) for (const dz of [-2, -1, 0, 1, 2]) candidate.add(`${gridX + dx},${gridZ + dz}`);
  for (const key of candidate) {
    if (occupied.has(key)) continue;
    const [gx, gz] = key.split(',').map(Number);
    const n = hash(gx, gz);
    if (n > 0.31) continue;
    const x = (gx + 0.5 + (hash(gz, gx) - 0.5) * 0.2) * UNIT;
    const z = (gz + 0.5 + (hash(gx + 31, gz) - 0.5) * 0.2) * UNIT;
    if (z > COAST_BRIDGE.startZ - UNIT && z < COAST_BRIDGE.endZ + UNIT && Math.abs(x - COAST_BRIDGE.x) < UNIT * 4.2) continue;
    const ground = coastHeight(x, z) - 0.6;
    if (n < 0.23) {
      const height = 4 + hash(gx + 7, gz + 2) * 4;
      trunks.push({ x, y: ground + height * 0.16, z, sx: 0.42, sy: height * 0.32, sz: 0.42 });
      trees.push({ x, y: ground + height * 0.57, z, sx: height * 0.30, sy: height * 0.85, sz: height * 0.30 });
      crowns.push({ x, y: ground + height * 0.81, z, sx: height * 0.20, sy: height * 0.48, sz: height * 0.20 });
    } else rocks.push({ x, y: ground + 0.5, z, sx: 1.1 + n * 2, sy: 0.7 + n * 2, sz: 1.4 + n * 2 });
  }
  instanced(group, 'coast-pine-trunks', new THREE.CylinderGeometry(0.5, 0.65, 1, 5), material(palette.trunk), trunks);
  instanced(group, 'coast-pine-canopies', new THREE.ConeGeometry(0.5, 1, 6), material(palette.pine), trees);
  instanced(group, 'coast-pine-tips', new THREE.ConeGeometry(0.5, 1, 6), material(palette.pineLight), crowns);
  instanced(group, 'coast-rocks', new THREE.DodecahedronGeometry(0.5, 0), material(palette.cliff), rocks);
}

function buildMountains(group: THREE.Group): void {
  // Long faceted ridges, kept well outside the road corridors, leave the bay open.
  const ridges = [
    { x: -225, z: 205, width: 240, depth: 86, height: 67, phase: 0.3 },
    { x: 225, z: 210, width: 184, depth: 70, height: 52, phase: 1.8 },
    { x: -245, z: 435, width: 260, depth: 110, height: 94, phase: 2.8 },
    { x: -230, z: 690, width: 255, depth: 105, height: 112, phase: 0.9 },
    { x: 625, z: 460, width: 205, depth: 100, height: 95, phase: 2.2 },
    { x: 625, z: 710, width: 225, depth: 95, height: 106, phase: 3.8 },
    { x: 190, z: 1000, width: 500, depth: 140, height: 100, phase: 1.4 },
  ];
  const positions: number[] = [], colors: number[] = [];
  const slope = new THREE.Color(0x77998e), shadow = new THREE.Color(0x587e78);
  const rock = new THREE.Color(0xb5b8a6), snow = new THREE.Color(0xe4e6d6);
  type Vertex = { point: [number, number, number]; color: THREE.Color };
  for (const ridge of ridges) {
    const columns = 30, bands = [-1, -0.65, -0.3, 0, 0.3, 0.65, 1];
    const ridgeHeight = ridge.height + Math.max(0, coastHeight(ridge.x, ridge.z) - 20);
    const rows: Vertex[][] = [];
    for (let i = 0; i <= columns; i++) {
      const t = i / columns;
      const taper = Math.sin(Math.PI * t) ** 0.5;
      const crest = taper * (0.66 + 0.19 * Math.sin(t * Math.PI * 4 + ridge.phase) + 0.12 * Math.sin(t * Math.PI * 10 + ridge.phase * 2));
      rows.push(bands.map((band) => {
        const normalized = crest * (1 - Math.abs(band) ** 1.3);
        const shade = (band < 0 ? shadow : slope).clone();
        if (normalized > 0.67) shade.lerp(rock, Math.min(1, (normalized - 0.67) * 5));
        if (normalized > 0.82) shade.lerp(snow, Math.min(1, (normalized - 0.82) * 6));
        return { point: [ridge.x + (t - 0.5) * ridge.width, SEA_Y + normalized * ridgeHeight,
          ridge.z + band * ridge.depth / 2], color: shade };
      }));
    }
    const vertex = (value: Vertex) => { positions.push(...value.point); colors.push(value.color.r, value.color.g, value.color.b); };
    for (let i = 0; i < columns; i++) for (let j = 0; j < bands.length - 1; j++) {
      vertex(rows[i][j]); vertex(rows[i + 1][j]); vertex(rows[i][j + 1]);
      vertex(rows[i + 1][j]); vertex(rows[i + 1][j + 1]); vertex(rows[i][j + 1]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); geometry.computeVertexNormals();
  mesh(group, 'coast-mountain-ridges', geometry, material(0xffffff, { vertexColors: true, side: THREE.DoubleSide }), 0, 0, 0);
}

/** Original coastal scenery and the road surface matching the coast physics geometry. */
export function buildCoastScenery(scene: THREE.Scene): (elapsed: number, reducedMotion: boolean) => void {
  const group = new THREE.Group(); group.name = 'coast-course'; scene.add(group);
  const sea = mesh(group, 'coast-ocean', new THREE.PlaneGeometry(2200, 2200), material(palette.sea, { metalness: 0.05, roughness: 0.55 }), 180, SEA_Y, 360);
  sea.rotation.x = -Math.PI / 2; sea.receiveShadow = true;
  const foam: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [];
  for (let i = 0; i < 100; i++) {
    const x = -300 + hash(i, 2) * 1000, z = -200 + hash(i, 9) * 1250;
    foam.push({ x, y: SEA_Y + 0.03, z, sx: 4 + hash(i, 8) * 12, sy: 0.025, sz: 0.18 + hash(i, 3) * 0.25, ry: (hash(i, 7) - 0.5) * 0.2 });
  }
  // More visible wavelets frame the opening crossing without entering the road surface.
  for (let i = 0; i < 36; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    foam.push({ x: COAST_BRIDGE.x + side * (11 + hash(i, 41) * 35), y: SEA_Y + 0.04,
      z: COAST_BRIDGE.startZ - 8 + hash(i, 44) * (COAST_BRIDGE.endZ - COAST_BRIDGE.startZ + 16),
      sx: 2 + hash(i, 46) * 6, sy: 0.025, sz: 0.13 + hash(i, 42) * 0.2, ry: 0 });
  }
  const foamMaterial = material(palette.foam, { transparent: true, opacity: 0.55, depthWrite: false });
  const waveFoam = instanced(group, 'coast-wave-foam', new THREE.BoxGeometry(1, 1, 1), foamMaterial, foam);
  if (waveFoam) waveFoam.castShadow = false;
  buildLand(group); buildMountains(group); buildBridge(group); buildRoad(group); buildStart(group); buildVegetation(group);
  return (elapsed, reducedMotion) => { foamMaterial.opacity = reducedMotion ? 0.55 : 0.48 + 0.12 * (0.5 + 0.5 * Math.sin(elapsed * 1.6)); };
}
