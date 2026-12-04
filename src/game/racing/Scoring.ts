import { CELL_RAW, DEFAULT_TRACK_ID, GRID_SCALE, TRACK_CELLS, type TrackCell } from './Track';
import { MAX_PLAYER_SPEED } from './Vehicle';

type Point = { x: number; z: number };
const CELL_POINTS = 20;
const MAX_COMBO = 4;
const MIN_SPEED = 0.5;

export class RaceScorer {
  private readonly cells: TrackCell[];
  private readonly indices: Map<string, number>;
  private readonly storageKey: string;
  private previous: Point | null = null;
  private previousIndex: number | null = null;
  private highestIndex = 0;
  private streak = 0;
  private stoppedFor = 0;
  score = 0;
  combo = 1;
  bestScore: number;

  constructor(cells: TrackCell[] | null, trackId: string | null, private readonly maxSpeed = MAX_PLAYER_SPEED, private readonly persistRecords = true, private readonly scale = 1) {
    const route = cells ?? TRACK_CELLS;
    const finishIndex = Math.max(0, route.findIndex((cell) => cell[2] === 'track-finish'));
    this.cells = [...route.slice(finishIndex), ...route.slice(0, finishIndex)];
    this.indices = new Map(this.cells.map(([x, z], index) => [`${x},${z}`, index]));
    this.storageKey = `brickline.bestScore.${trackId ?? DEFAULT_TRACK_ID}`;
    this.bestScore = this.loadBest();
  }

  /** Returns true when the driver first earns progress in the next road section. */
  update(delta: number, position: Point, velocity: Point): boolean {
    const unit = CELL_RAW * GRID_SCALE * this.scale;
    const index = this.indices.get(`${Math.floor(position.x / unit)},${Math.floor(position.z / unit)}`) ?? null;
    if (!Number.isFinite(delta) || delta <= 0 || !Number.isFinite(position.x) || !Number.isFinite(position.z) || !Number.isFinite(velocity.x) || !Number.isFinite(velocity.z)) {
      this.breakCombo(); this.previous = null; this.previousIndex = null; return false;
    }
    if (index === null) this.breakCombo();
    const speed = Math.hypot(velocity.x, velocity.z);
    this.stoppedFor = speed < MIN_SPEED ? this.stoppedFor + delta : 0;
    if (this.stoppedFor >= 0.6) this.breakCombo();

    let progressed = false;
    if (this.previous && this.previousIndex !== null && index !== null) {
      const dx = position.x - this.previous.x;
      const dz = position.z - this.previous.z;
      const distance = Math.hypot(dx, dz);
      const next = this.cells[(this.previousIndex + 1) % this.cells.length];
      const current = this.cells[this.previousIndex];
      const forwardX = next[0] - current[0];
      const forwardZ = next[1] - current[1];
      const travel = dx * forwardX + dz * forwardZ;
      const forwardSpeed = velocity.x * forwardX + velocity.z * forwardZ;
      if (index === this.previousIndex && travel < -0.02 && forwardSpeed <= -MIN_SPEED) this.breakCombo();
      if (index === this.previousIndex + 1 && index === this.highestIndex + 1 && distance <= Math.max(0.25, this.maxSpeed * 1.1 * delta) && travel > 0 && forwardSpeed >= MIN_SPEED) {
        this.highestIndex = index;
        this.streak += 1;
        this.combo = Math.min(MAX_COMBO, 1 + Math.floor((this.streak - 1) / 4));
        this.add(CELL_POINTS * this.combo);
        progressed = true;
      } else if (index < this.previousIndex && !(this.previousIndex === this.cells.length - 1 && index === 0)) {
        this.breakCombo();
      } else if (index !== this.previousIndex && index !== 0 && index !== this.previousIndex + 1) {
        this.breakCombo();
      }
    }
    this.previous = { x: position.x, z: position.z };
    this.previousIndex = index;
    return progressed;
  }

  completeLap(lapTime: number, isBestLap: boolean): number {
    const timeBonus = Number.isFinite(lapTime) && lapTime > 0 ? Math.max(0, 300 - Math.round(lapTime * 2)) : 0;
    const bonus = 500 + timeBonus + (isBestLap ? 250 : 0);
    this.add(bonus);
    this.highestIndex = 0;
    this.previous = null;
    this.previousIndex = null;
    return bonus;
  }

  private breakCombo(): void { this.streak = 0; this.combo = 1; }
  private add(points: number): void {
    this.score = Math.min(Number.MAX_SAFE_INTEGER, this.score + points);
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      try { if (this.persistRecords) localStorage.setItem(this.storageKey, String(this.bestScore)); } catch { /* storage is optional */ }
    }
  }
  private loadBest(): number {
    try {
      const value = Number(localStorage.getItem(this.storageKey));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return 0; }
  }
}
