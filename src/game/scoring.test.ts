import assert from 'node:assert/strict';
import test from 'node:test';
import { RaceScorer } from './racing/Scoring';
import { CELL_RAW, DEFAULT_TRACK_ID, GRID_SCALE, TRACK_CELLS, type TrackCell } from './racing/Track';

const unit = CELL_RAW * GRID_SCALE;
const at = ([x, z]: TrackCell) => ({ x: (x + 0.5) * unit, z: (z + 0.5) * unit });
const velocity = (from: TrackCell, to: TrackCell) => ({ x: (to[0] - from[0]) * unit, z: (to[1] - from[1]) * unit });
const advance = (scorer: RaceScorer, cells: TrackCell[], index: number) => scorer.update(1, at(cells[index]), velocity(cells[index - 1], cells[index]));

test('scores ordered physical progress once and grows a bounded clean-driving combo', () => {
  const scorer = new RaceScorer(null, null);
  scorer.update(1 / 60, at(TRACK_CELLS[0]), { x: 0, z: 0 });
  for (let index = 1; index <= 5; index += 1) advance(scorer, TRACK_CELLS, index);
  assert.equal(scorer.score, 120);
  assert.equal(scorer.combo, 2);
  for (let index = 6; index < TRACK_CELLS.length; index += 1) advance(scorer, TRACK_CELLS, index);
  assert.equal(scorer.combo, 4);
  assert.ok(scorer.score <= (TRACK_CELLS.length - 1) * 20 * 4);
});

test('ordinary frame-sized movement across a tile boundary earns progress', () => {
  const scorer = new RaceScorer(null, null);
  const x = at(TRACK_CELLS[0]).x;
  scorer.update(1 / 60, { x, z: unit - 0.1 }, { x: 0, z: 10 });
  assert.equal(scorer.update(1 / 60, { x, z: unit + 0.1 }, { x: 0, z: 10 }), true);
  assert.equal(scorer.update(1 / 60, { x, z: unit + 0.2 }, { x: 0, z: 10 }), false);
  assert.equal(scorer.score, 20);
});

test('only the high-speed course credits a fast boundary crossing, with no repeat reward', () => {
  const forest = new RaceScorer(null, null);
  const speedway = new RaceScorer(null, 'test-speedway', 94);
  const x = at(TRACK_CELLS[0]).x;
  for (const scorer of [forest, speedway]) scorer.update(1 / 60, { x, z: unit - 0.65 }, { x: 0, z: 84 });
  assert.equal(forest.update(1 / 60, { x, z: unit + 0.75 }, { x: 0, z: 84 }), false);
  assert.equal(speedway.update(1 / 60, { x, z: unit + 0.75 }, { x: 0, z: 84 }), true);
  assert.equal(speedway.update(1 / 60, { x, z: unit - 0.1 }, { x: 0, z: -50 }), false);
  assert.equal(speedway.update(1 / 60, { x, z: unit + 0.5 }, { x: 0, z: 36 }), false);
});

test('wheel spin, reverse, wall contact, off-road driving, teleporting, and retracing do not score', () => {
  const scorer = new RaceScorer(null, null);
  scorer.update(1 / 60, at(TRACK_CELLS[0]), { x: 0, z: 0 });
  scorer.update(1, at(TRACK_CELLS[0]), { x: 0, z: 20 });
  assert.equal(scorer.score, 0);
  advance(scorer, TRACK_CELLS, 1);
  assert.equal(scorer.score, 20);
  scorer.update(1, at(TRACK_CELLS[0]), { x: 0, z: -8 });
  advance(scorer, TRACK_CELLS, 1);
  assert.equal(scorer.score, 20, 'Revisiting a scored tile cannot farm points');
  scorer.update(1, at(TRACK_CELLS[1]), { x: 0, z: 0 });
  assert.equal(scorer.combo, 1);
  scorer.update(1, { x: 2 * unit, z: 2 * unit }, { x: 10, z: 0 });
  advance(scorer, TRACK_CELLS, 2);
  assert.equal(scorer.score, 20, 'Re-entry from off-road does not credit the next tile');
  scorer.update(1, at(TRACK_CELLS[1]), { x: 0, z: -8 });
  scorer.update(1 / 60, at(TRACK_CELLS[2]), { x: 0, z: 500 });
  assert.equal(scorer.score, 20, 'A one-frame jump across a tile is not driving progress');
  scorer.update(1, at(TRACK_CELLS[2]), { x: 0, z: 0 });
  assert.equal(scorer.score, 20);
});

test('custom ordered maps rotate around their finish and isolate score records', () => {
  const cells: TrackCell[] = [
    [0, 1, 'track-straight', 0], [0, 2, 'track-straight', 0],
    [1, 2, 'track-corner', 0], [1, 1, 'track-finish', 0],
  ];
  const scorer = new RaceScorer(cells, 'custom');
  scorer.update(1, at(cells[3]), { x: 0, z: 0 });
  scorer.update(1, at(cells[0]), { x: -unit, z: 0 });
  assert.equal(scorer.score, 20);
  scorer.update(1, at(cells[1]), { x: 0, z: unit });
  assert.equal(scorer.score, 40);
});

test('a validated lap adds a bounded time and personal-best bonus, then permits another lap', () => {
  const cells: TrackCell[] = [
    [0, 0, 'track-finish', 0], [0, 1, 'track-straight', 0],
    [1, 1, 'track-corner', 0], [1, 0, 'track-straight', 0],
  ];
  const scorer = new RaceScorer(cells, 'lap-test');
  scorer.update(1, at(cells[0]), { x: 0, z: 0 });
  advance(scorer, cells, 1);
  const bonus = scorer.completeLap(60, true);
  assert.equal(bonus, 930);
  assert.equal(scorer.score, 950);
  scorer.update(1, at(cells[0]), { x: -unit, z: 0 });
  advance(scorer, cells, 1);
  assert.equal(scorer.score, 970);
  assert.equal(scorer.completeLap(Number.NaN, false), 500);
});

test('best score persists per map, while old timing records and broken storage are ignored', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map<string, string>([['brickline.bestLap.default', '10']]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  } });
  try {
    const scorer = new RaceScorer(null, null);
    assert.equal(scorer.bestScore, 0);
    scorer.update(1, at(TRACK_CELLS[0]), { x: 0, z: 0 });
    advance(scorer, TRACK_CELLS, 1);
    assert.equal(saved.get(`brickline.bestScore.${DEFAULT_TRACK_ID}`), '20');
    assert.equal(new RaceScorer(null, null).bestScore, 20);
    assert.equal(new RaceScorer(null, 'other').bestScore, 0);
    assert.equal(saved.get('brickline.bestLap.default'), '10');
    saved.set('brickline.bestScore.bad', 'Infinity');
    assert.equal(new RaceScorer(null, 'bad').bestScore, 0);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
    assert.equal(new RaceScorer(null, 'blocked').bestScore, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
