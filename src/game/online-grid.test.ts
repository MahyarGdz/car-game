import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { COAST_CELLS } from './racing/CoastCourse';
import { onlineGridPose } from './racing/OnlineGrid';
import { CELL_RAW, GRID_SCALE, SPEEDWAY_CELLS, TRACK_CELLS, computeSpawnPosition } from './racing/Track';
import { LapTracker } from './racing/timing';
import { TrackPath } from './racing/TrackPath';
import { PLAYER_SLOTS, PRIVATE_RACE_LAPS } from './multiplayer/protocol';

test('all four online grid slots start on the road behind the finish and require the complete course', () => {
  for (const cells of [TRACK_CELLS, SPEEDWAY_CELLS, COAST_CELLS]) {
    const spawn = computeSpawnPosition(cells);
    const positions = PLAYER_SLOTS.map((slot) => new THREE.Vector3(...onlineGridPose(spawn, slot)));
    const path = new TrackPath(cells);
    for (let i = 0; i < positions.length; i++) {
      assert.ok(path.isOnRoad(positions[i].x, positions[i].z));
      for (let j = i + 1; j < positions.length; j++) assert.ok(positions[i].distanceTo(positions[j]) >= 2.7 - 1e-9);
    }
    for (const slot of PLAYER_SLOTS) {
      const grid = onlineGridPose(spawn, slot);
      const forward = new THREE.Vector3(Math.sin(spawn.angle), 0, Math.cos(spawn.angle));
      const origin = new THREE.Vector3(...spawn.position);
      const start = new THREE.Vector3(...grid);
      assert.ok(start.clone().sub(origin).dot(forward) < 0);
      const tracker = new LapTracker(cells, null, false);
      assert.equal(tracker.update(1 / 60, start, true), false);
      tracker.update(1 / 60, origin.clone().addScaledVector(forward, -1), true);
      assert.equal(tracker.update(1 / 60, origin.clone().addScaledVector(forward, 1), true), false);
      const unit = CELL_RAW * GRID_SCALE;
      for (const cell of cells.filter((cell) => cell[2] !== 'track-finish')) {
        assert.equal(tracker.update(1 / 60, new THREE.Vector3((cell[0] + 0.5) * unit, 0.5, (cell[1] + 0.5) * unit), true), false);
      }
      tracker.update(1 / 60, origin.clone().addScaledVector(forward, -1), true);
      assert.equal(tracker.update(1 / 60, origin.clone().addScaledVector(forward, 1), true), true);
    }
  }
});

test('three full laps require three complete circuits and a fresh round starts at zero', () => {
  for (const cells of [TRACK_CELLS, SPEEDWAY_CELLS, COAST_CELLS]) {
    const spawn = computeSpawnPosition(cells);
    const forward = new THREE.Vector3(Math.sin(spawn.angle), 0, Math.cos(spawn.angle));
    const origin = new THREE.Vector3(...spawn.position);
    const before = origin.clone().addScaledVector(forward, -1);
    const after = origin.clone().addScaledVector(forward, 1);
    const unit = CELL_RAW * GRID_SCALE;
    const racingLine = cells.filter((cell) => cell[2] !== 'track-finish')
      .map(([x, z]) => new THREE.Vector3((x + 0.5) * unit, 0.5, (z + 0.5) * unit));
    const tracker = new LapTracker(cells, null, false);

    for (let completedLaps = 0; completedLaps < PRIVATE_RACE_LAPS; completedLaps++) {
      tracker.update(1 / 60, before, true);
      assert.equal(tracker.update(1 / 60, after, true), false, 'The gate alone cannot award a lap');
      assert.equal(tracker.completedLaps, completedLaps);

      for (const position of racingLine) assert.equal(tracker.update(1 / 60, position, true), false);
      tracker.update(1 / 60, before, true);
      assert.equal(tracker.update(1 / 60, after, true), true);
      assert.equal(tracker.completedLaps, completedLaps + 1);
      assert.equal(tracker.current, 0);
    }

    const rematch = new LapTracker(cells, null, false);
    assert.equal(rematch.completedLaps, 0);
    assert.equal(rematch.current, 0);
    assert.equal(rematch.best, null);
    rematch.update(1 / 60, before, true);
    assert.equal(rematch.update(1 / 60, after, true), false);
  }
});
