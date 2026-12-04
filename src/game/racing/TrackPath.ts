import * as THREE from 'three';
import { CELL_RAW, GRID_SCALE, ROAD_HALF_WIDTH, ROAD_Y, TRACK_CELLS, isOnAsphalt, type TrackCell } from './Track';

type Point = { x: number; z: number };
const DIRS: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const dirIndex = (dx: number, dz: number): number => DIRS.findIndex(([x, z]) => x === dx && z === dz);
export const GROUND_Y = ROAD_Y;
export const UNIT = CELL_RAW * GRID_SCALE;
export { ROAD_HALF_WIDTH };
const CORNER_LINE_RADIUS = (CELL_RAW / 2) * GRID_SCALE;

export type PathNode = {
  cell: TrackCell; center: Point; entry: Point; exit: Point; waypoint: Point;
  inDir: number; outDir: number; corner: boolean; heading: number;
};
export type Ramp = { x: number; z: number; heading: number; length: number; width: number; height: number };
export type BoostPad = { x: number; z: number; heading: number; index: number };
export type BoxRow = { index: number; points: Point[] };

/** Ordered centerline of a closed cell route, starting at the finish line. Everything derives from cells so custom maps work. */
export class TrackPath {
  readonly nodes: PathNode[];
  readonly ramps: Ramp[] = [];
  readonly pads: BoostPad[] = [];
  readonly boxRows: BoxRow[] = [];
  private readonly lookup = new Map<string, number>();

  constructor(cells: TrackCell[] | null, private readonly roadHalfWidth = ROAD_HALF_WIDTH) {
    const route = cells?.length ? cells : TRACK_CELLS;
    const finish = Math.max(0, route.findIndex((cell) => cell[2] === 'track-finish'));
    const ordered = [...route.slice(finish), ...route.slice(0, finish)];
    const count = ordered.length;
    this.nodes = ordered.map((cell, index) => {
      const previous = ordered[(index + count - 1) % count];
      const next = ordered[(index + 1) % count];
      const inDir = Math.max(0, dirIndex(cell[0] - previous[0], cell[1] - previous[1]));
      const outDir = Math.max(0, dirIndex(next[0] - cell[0], next[1] - cell[1]));
      const center = { x: (cell[0] + 0.5) * UNIT, z: (cell[1] + 0.5) * UNIT };
      const half = UNIT / 2;
      const entry = { x: center.x - DIRS[inDir][0] * half, z: center.z - DIRS[inDir][1] * half };
      const exit = { x: center.x + DIRS[outDir][0] * half, z: center.z + DIRS[outDir][1] * half };
      const corner = inDir !== outDir;
      let waypoint = center;
      if (corner) {
        const inner = { x: center.x + (DIRS[outDir][0] - DIRS[inDir][0]) * half, z: center.z + (DIRS[outDir][1] - DIRS[inDir][1]) * half };
        const length = Math.hypot(center.x - inner.x, center.z - inner.z);
        waypoint = { x: inner.x + (center.x - inner.x) / length * CORNER_LINE_RADIUS, z: inner.z + (center.z - inner.z) / length * CORNER_LINE_RADIUS };
      }
      this.lookup.set(`${cell[0]},${cell[1]}`, index);
      return { cell, center, entry, exit, waypoint, inDir, outDir, corner, heading: Math.atan2(DIRS[outDir][0], DIRS[outDir][1]) };
    });
    this.placeFeatures();
  }

  get length(): number { return this.nodes.length; }

  indexAt(x: number, z: number): number | null {
    return this.lookup.get(`${Math.floor(x / UNIT)},${Math.floor(z / UNIT)}`) ?? null;
  }

  /** Includes asphalt but excludes the shoulder inside a road tile's grid footprint. */
  isOnRoad(x: number, z: number): boolean {
    const index = this.indexAt(x, z);
    return index !== null && isOnAsphalt(this.nodes[index].cell, x, z, this.roadHalfWidth);
  }

  /** Continuous progress inside one lap: node index plus fraction from entry to exit edge. */
  progressAt(x: number, z: number, index: number): number {
    const { entry, exit } = this.nodes[index];
    const dx = exit.x - entry.x; const dz = exit.z - entry.z;
    const t = ((x - entry.x) * dx + (z - entry.z) * dz) / (dx * dx + dz * dz);
    return index + THREE.MathUtils.clamp(t, 0, 0.999);
  }

  /** Racing-line point for an index with a sideways lane offset in metres. */
  waypoint(index: number, lane = 0, target = { x: 0, z: 0 }): Point {
    const node = this.nodes[((index % this.length) + this.length) % this.length];
    const [dx, dz] = DIRS[node.outDir];
    target.x = node.waypoint.x + dz * lane;
    target.z = node.waypoint.z - dx * lane;
    return target;
  }

  /** Surface height under a point: flat ground plus ramps. */
  groundHeight(x: number, z: number): number {
    for (const ramp of this.ramps) {
      const along = (x - ramp.x) * Math.sin(ramp.heading) + (z - ramp.z) * Math.cos(ramp.heading) + ramp.length / 2;
      const side = (x - ramp.x) * Math.cos(ramp.heading) - (z - ramp.z) * Math.sin(ramp.heading);
      if (along >= 0 && along <= ramp.length && Math.abs(side) <= ramp.width / 2) return GROUND_Y + ramp.height * along / ramp.length;
    }
    return GROUND_Y;
  }

  private placeFeatures(): void {
    const count = this.length;
    let index = 1;
    let lastRampIndex = -Infinity;
    while (index < count) {
      if (this.nodes[index].corner || this.nodes[index].cell[2] !== 'track-straight') { index += 1; continue; }
      const start = index;
      while (index < count && !this.nodes[index].corner && this.nodes[index].cell[2] === 'track-straight') index += 1;
      const length = index - start;
      const nearGrid = (at: number) => at >= count - 3;
      const heading = this.nodes[start].heading;
      let rampAt = -1;
      const midpoint = start + Math.floor(length / 2);
      if (length >= 7 && midpoint - lastRampIndex >= 16 && !nearGrid(midpoint)) {
        rampAt = midpoint;
        lastRampIndex = rampAt;
        const { center } = this.nodes[rampAt];
        this.ramps.push({ x: center.x, z: center.z, heading, length: UNIT * 0.7, width: this.roadHalfWidth * 2, height: 1.5 });
      }
      if (length >= 5 && start + 2 !== rampAt && !nearGrid(start + 2)) {
        const side = this.pads.length % 2 === 0 ? 1 : -1;
        const point = this.waypoint(start + 2, side * this.roadHalfWidth * 0.4);
        this.pads.push({ ...point, heading, index: start + 2 });
      }
      if (length >= 3 && !nearGrid(start + 1)) {
        this.boxRows.push({ index: start + 1, points: [-1.5, -0.5, 0.5, 1.5].map((lane) => this.waypoint(start + 1, lane * this.roadHalfWidth * 0.42)) });
      }
    }
  }
}

/** Ramp slabs and glowing boost-pad chevrons; returns a per-frame animator. */
export function buildFeatureMeshes(scene: THREE.Scene, path: TrackPath): (elapsed: number, reducedMotion: boolean) => void {
  const group = new THREE.Group(); group.name = 'track-features';
  const rampTop = new THREE.MeshStandardMaterial({ color: 0xf2a33a, roughness: 0.6 });
  const rampSide = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.8 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xfff4d6, roughness: 0.6 });
  for (const ramp of path.ramps) {
    const holder = new THREE.Group(); holder.name = 'ramp';
    holder.position.set(ramp.x, GROUND_Y, ramp.z); holder.rotation.y = ramp.heading;
    const angle = Math.atan2(ramp.height, ramp.length); const slope = Math.hypot(ramp.height, ramp.length);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(ramp.width, 0.4, slope), [rampSide, rampSide, rampTop, rampSide, rampSide, rampSide]);
    slab.position.set(0, ramp.height / 2 - 0.2 * Math.cos(angle), 0); slab.rotation.x = -angle; slab.castShadow = slab.receiveShadow = true;
    holder.add(slab);
    for (let index = 0; index < 4; index += 1) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(ramp.width * 0.9, 0.02, 0.35), stripe);
      const along = -slope / 2 + (index + 0.6) * slope / 4.4;
      bar.position.set(0, 0.01, along); slab.add(bar); bar.position.y = 0.21;
    }
    const lip = new THREE.Mesh(new THREE.BoxGeometry(ramp.width, ramp.height, 0.3), rampSide);
    lip.position.set(0, ramp.height / 2, ramp.length / 2 - 0.15); lip.castShadow = true; holder.add(lip);
    group.add(holder);
  }
  const chevron = new THREE.Shape();
  chevron.moveTo(-1.3, -0.5); chevron.lineTo(0, 0.55); chevron.lineTo(1.3, -0.5); chevron.lineTo(1.3, 0.05); chevron.lineTo(0, 1.1); chevron.lineTo(-1.3, 0.05); chevron.closePath();
  const chevronGeometry = new THREE.ShapeGeometry(chevron);
  const base = new THREE.MeshStandardMaterial({ color: 0x173a52, emissive: 0x0b4a7a, emissiveIntensity: 0.6, roughness: 0.4 });
  const glows = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: 0x5fe8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  for (const pad of path.pads) {
    const holder = new THREE.Group(); holder.name = 'boost-pad';
    holder.position.set(pad.x, GROUND_Y + 0.015, pad.z); holder.rotation.y = pad.heading;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.4), base); plate.rotation.x = -Math.PI / 2; plate.receiveShadow = true; holder.add(plate);
    glows.forEach((material, index) => {
      const arrow = new THREE.Mesh(chevronGeometry, material);
      arrow.rotation.x = -Math.PI / 2; arrow.position.set(0, 0.01, -1.2 + index * 1.05); holder.add(arrow);
    });
    group.add(holder);
  }
  scene.add(group);
  return (elapsed, reducedMotion) => {
    glows.forEach((material, index) => { material.opacity = reducedMotion ? 0.8 : 0.35 + 0.65 * Math.max(0, Math.sin(elapsed * 9 - index * 1.1)); });
  };
}
