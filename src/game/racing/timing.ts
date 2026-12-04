import * as THREE from 'three';
import { CELL_RAW, DEFAULT_TRACK_ID, GRID_SCALE, TRACK_CELLS, type TrackCell } from './Track';

/** Time available for fixed driving steps, bounded to 15 steps after a long foreground stall. */
export function driveFrameSeconds(previousMs: number, nowMs: number, raceStartMs = previousMs): number {
  const activeMs = nowMs - Math.max(previousMs, raceStartMs);
  return THREE.MathUtils.clamp(activeMs, 0, 250) / 1000;
}

export const formatRaceTime = (seconds: number | null): string => {
  if (seconds === null || !Number.isFinite(seconds)) return '0:00.00';
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, '0')}`;
};

export const isForwardFinishCrossing = (wasBehind: boolean, forwardProjection: number, lateralProjection: number, distancePerCell: number, deltaProjection: number): boolean =>
  wasBehind && forwardProjection >= 0 && lateralProjection <= distancePerCell * 0.5 && Math.abs(deltaProjection) < 5;

export const hasVisitedRequiredCells = (visited: ReadonlySet<string>, required: ReadonlySet<string>): boolean =>
  visited.size === required.size && [...required].every((cell) => visited.has(cell));

export class LapTracker {
  private readonly required: Set<string>;
  private readonly visited = new Set<string>();
  private readonly finish: THREE.Vector3;
  private readonly forward: THREE.Vector3;
  private readonly right: THREE.Vector3;
  private previousForward: number | null = null;
  private started = false;
  private elapsed = 0;
  private readonly storageKey: string;
  lap = 1;
  best: number | null;
  last: number | null = null;

  constructor(cells: TrackCell[] | null, trackId: string | null, private readonly persistRecords = true, private readonly scale = 1) {
    const track = cells ?? TRACK_CELLS; const finishCell = track.find((cell) => cell[2] === 'track-finish') ?? track[0];
    this.required = new Set(track.filter((cell) => cell[2] !== 'track-finish').map(([x, z]) => `${x},${z}`));
    const angle = THREE.MathUtils.degToRad({ 0: 0, 10: 180, 16: 90, 22: 270 }[finishCell[3]]);
    this.finish = new THREE.Vector3((finishCell[0] + 0.5) * CELL_RAW * GRID_SCALE * scale, 0, (finishCell[1] + 0.5) * CELL_RAW * GRID_SCALE * scale);
    this.forward = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)); this.right = new THREE.Vector3(this.forward.z, 0, -this.forward.x);
    this.storageKey = `brickline.bestLap.${trackId ?? DEFAULT_TRACK_ID}`; this.best = persistRecords ? this.loadBest() : null;
  }

  update(delta: number, position: THREE.Vector3, hasInput: boolean): boolean {
    if (!this.started && !hasInput) return false;
    this.started = true; this.elapsed += delta;
    const unit = CELL_RAW * GRID_SCALE * this.scale; const cell = `${Math.floor(position.x / unit)},${Math.floor(position.z / unit)}`; if (this.required.has(cell)) this.visited.add(cell);
    const relative = position.clone().sub(this.finish); const forward = relative.dot(this.forward); const lateral = Math.abs(relative.dot(this.right));
    const crossed = this.previousForward !== null && isForwardFinishCrossing(this.previousForward < 0, forward, lateral, unit, forward - this.previousForward);
    this.previousForward = forward;
    if (!crossed) return false;
    if (!hasVisitedRequiredCells(this.visited, this.required)) { this.visited.clear(); return false; }
    this.last = this.elapsed; this.best = this.best === null ? this.elapsed : Math.min(this.best, this.elapsed); this.saveBest(); this.lap += 1; this.elapsed = 0; this.visited.clear(); return true;
  }

  get current(): number { return this.elapsed; }
  get completedLaps(): number { return this.lap - 1; }
  private loadBest(): number | null { try { const value = Number(localStorage.getItem(this.storageKey)); return Number.isFinite(value) && value > 0 ? value : null; } catch { return null; } }
  private saveBest(): void { if (!this.persistRecords) return; try { if (this.best !== null) localStorage.setItem(this.storageKey, String(this.best)); } catch { /* storage is optional */ } }
}
