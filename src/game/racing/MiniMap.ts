import { PLAYER_SLOTS, type PlayerSlot } from '../multiplayer/protocol';
import { SLOT_COLORS } from './GridColors';
import { CELL_RAW, GRID_SCALE, ORIENT_DEG, ROAD_HALF_WIDTH, TRACK_CELLS, type TrackCell } from './Track';

const UNIT = CELL_RAW * GRID_SCALE;
const PADDING = 12;
const MARKER_RADIUS = 5;
type Point = { x: number; z: number };
type Pixel = { x: number; y: number };
type Marker = { anchor: Pixel; position: Pixel; slot: PlayerSlot | null; local: boolean };

/** A uniform world-to-canvas projection; negative coordinates and narrow tracks are supported. */
export function miniMapTransform(cells: TrackCell[] | null, width: number, height: number, worldScale = 1): (point: Point) => Pixel {
  const track = cells?.length ? cells : TRACK_CELLS;
  const xs = track.map(([x]) => x); const zs = track.map(([, z]) => z);
  const minX = Math.min(...xs) * UNIT, maxX = (Math.max(...xs) + 1) * UNIT;
  const minZ = Math.min(...zs) * UNIT, maxZ = (Math.max(...zs) + 1) * UNIT;
  const scale = Math.min(Math.max(1, width - PADDING * 2) / (maxX - minX), Math.max(1, height - PADDING * 2) / (maxZ - minZ));
  const offsetX = (width - (maxX - minX) * scale) / 2;
  const offsetY = (height - (maxZ - minZ) * scale) / 2;
  return ({ x, z }) => ({ x: offsetX + (x / worldScale - minX) * scale, y: offsetY + (z / worldScale - minZ) * scale });
}

/** Road centreline per tile, derived from the same straight and quarter-circle geometry as Track. */
export function miniMapRoads(cells: TrackCell[] | null): Point[][] {
  const track = cells?.length ? cells : TRACK_CELLS;
  const radius = UNIT / 2;
  return track.map(([gridX, gridZ, kind, orientation]) => {
    const angle = ORIENT_DEG[orientation] * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const point = (x: number, z: number): Point => ({ x: (gridX + 0.5) * UNIT + x * cos + z * sin, z: (gridZ + 0.5) * UNIT - x * sin + z * cos });
    if (kind !== 'track-corner') return [point(0, -radius), point(0, radius)];
    return Array.from({ length: 13 }, (_, index) => {
      const a = index * Math.PI / 24;
      return point(-radius + radius * Math.cos(a), radius - radius * Math.sin(a));
    });
  });
}

/** Fan close markers apart without losing the world-position anchor. */
export function layoutMiniMapMarkers(anchors: { point: Pixel; slot: PlayerSlot | null; local: boolean }[], width: number, height: number): Marker[] {
  const result: Marker[] = [];
  const clamp = (value: number, max: number) => Math.min(Math.max(MARKER_RADIUS + 1, max - MARKER_RADIUS - 1), Math.max(MARKER_RADIUS + 1, value));
  for (const { point, slot, local } of anchors) {
    const anchor = { x: clamp(point.x, width), y: clamp(point.y, height) };
    let best = anchor, bestDistance = -1;
    outer: for (const radius of [0, 12, 24, 36]) {
      for (let i = 0; i < (radius ? 8 : 1); i++) {
        const angle = i * Math.PI / 4;
        const candidate = { x: clamp(anchor.x + Math.cos(angle) * radius, width), y: clamp(anchor.y + Math.sin(angle) * radius, height) };
        const distance = result.length ? Math.min(...result.map(({ position }) => Math.hypot(candidate.x - position.x, candidate.y - position.y))) : Infinity;
        if (distance > bestDistance) { best = candidate; bestDistance = distance; }
        if (distance >= 12) break outer;
      }
    }
    result.push({ anchor, position: best, slot, local });
  }
  return result;
}

export class MiniMap {
  private readonly base: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly baseContext: CanvasRenderingContext2D;
  private readonly roads: Point[][];
  private width = 0;
  private height = 0;
  private ratio = 0;
  private projectKart: (point: Point) => Pixel = () => ({ x: 0, y: 0 });
  private project: (point: Point) => Pixel = () => ({ x: 0, y: 0 });

  constructor(private readonly canvas: HTMLCanvasElement, private readonly cells: TrackCell[] | null, private readonly worldScale = 1, private readonly roadHalfWidth = ROAD_HALF_WIDTH) {
    const context = canvas.getContext('2d');
    this.base = canvas.ownerDocument.createElement('canvas');
    const baseContext = this.base.getContext('2d');
    if (!context || !baseContext) throw new Error('Canvas 2D context is unavailable');
    this.context = context; this.baseContext = baseContext;
    this.roads = miniMapRoads(cells);
  }

  private resize(): boolean {
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) return false;
    const ratio = Math.min(3, Math.max(1, this.canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1));
    if (width === this.width && height === this.height && ratio === this.ratio) return true;
    this.width = width; this.height = height; this.ratio = ratio;
    this.canvas.width = this.base.width = Math.round(width * ratio);
    this.canvas.height = this.base.height = Math.round(height * ratio);
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.baseContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.project = miniMapTransform(this.cells, width, height);
    this.projectKart = miniMapTransform(this.cells, width, height, this.worldScale);
    const context = this.baseContext;
    context.clearRect(0, 0, width, height);
    context.lineCap = 'round'; context.lineJoin = 'round';
    const origin = this.project({ x: 0, z: 0 }), unit = this.project({ x: UNIT, z: 0 });
    const roadWidth = Math.max(2, Math.abs(unit.x - origin.x) * (this.roadHalfWidth * 2 / UNIT));
    context.beginPath();
    for (const road of this.roads) {
      const first = this.project(road[0]); context.moveTo(first.x, first.y);
      for (const point of road.slice(1)) { const p = this.project(point); context.lineTo(p.x, p.y); }
    }
    context.strokeStyle = '#294c49'; context.lineWidth = roadWidth + 2; context.stroke();
    context.strokeStyle = '#a6bbb0'; context.lineWidth = roadWidth; context.stroke();
    const finish = (this.cells ?? TRACK_CELLS).find((cell) => cell[2] === 'track-finish');
    if (finish) {
      const center = this.project({ x: (finish[0] + 0.5) * UNIT, z: (finish[1] + 0.5) * UNIT });
      const angle = ORIENT_DEG[finish[3]] * Math.PI / 180;
      const half = roadWidth / 2 + 2;
      const dx = half * Math.cos(angle), dy = -half * Math.sin(angle);
      context.beginPath();
      context.moveTo(center.x - dx, center.y - dy);
      context.lineTo(center.x + dx, center.y + dy);
      context.strokeStyle = '#fff8dc';
      context.lineWidth = 2;
      context.stroke();
    }
    return true;
  }

  draw(local: { x: number; z: number; yaw: number }, localSlot: PlayerSlot | null, rivals: readonly { slot: PlayerSlot; x: number; z: number }[]): void {
    if (!this.resize()) return;
    const context = this.context;
    context.clearRect(0, 0, this.width, this.height);
    context.drawImage(this.base, 0, 0, this.width, this.height);
    const anchors = [{ point: this.projectKart(local), slot: localSlot, local: true },
      ...rivals.filter((rival) => rival.slot !== localSlot).map((rival) => ({ point: this.projectKart(rival), slot: rival.slot, local: false }))];
    const markers = layoutMiniMapMarkers(anchors, this.width, this.height);
    for (const marker of markers) {
      const { anchor, position, slot } = marker;
      if (Math.hypot(position.x - anchor.x, position.y - anchor.y) > 2) {
        context.beginPath(); context.moveTo(anchor.x, anchor.y); context.lineTo(position.x, position.y);
        context.strokeStyle = 'rgba(255,255,255,.7)'; context.lineWidth = 1; context.stroke();
      }
      if (marker.local) {
        const dx = Math.sin(local.yaw), dy = Math.cos(local.yaw);
        context.beginPath();
        context.moveTo(position.x + dx * 7, position.y + dy * 7);
        context.lineTo(position.x - dx * 5 - dy * 4.5, position.y - dy * 5 + dx * 4.5);
        context.lineTo(position.x - dx * 5 + dy * 4.5, position.y - dy * 5 - dx * 4.5);
        context.closePath(); context.fillStyle = '#fff8dc'; context.strokeStyle = '#142f2d'; context.lineWidth = 2;
        context.stroke(); context.fill();
      } else if (slot) {
        context.beginPath(); context.arc(position.x, position.y, MARKER_RADIUS, 0, Math.PI * 2);
        context.fillStyle = SLOT_COLORS[slot]; context.fill(); context.strokeStyle = '#142f2d'; context.lineWidth = 1.5; context.stroke();
        context.fillStyle = '#142f2d'; context.font = 'bold 7px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
        context.fillText(String(PLAYER_SLOTS.indexOf(slot) + 1), position.x, position.y + 0.25);
      }
    }
  }
}
