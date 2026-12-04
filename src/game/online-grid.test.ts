import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { onlineGridPose } from './racing/OnlineGrid';
import { CELL_RAW, GRID_SCALE, SPEEDWAY_CELLS, TRACK_CELLS, computeSpawnPosition } from './racing/Track';
import { LapTracker } from './racing/timing';

test('both online grid slots start behind the finish and require the complete course', () => {
  for (const cells of [TRACK_CELLS, SPEEDWAY_CELLS]) {
    const spawn = computeSpawnPosition(cells);
    for (const slot of [0, 1] as const) {
      const grid = onlineGridPose(spawn, slot);
      const forward = new THREE.Vector3(Math.sin(spawn.angle), 0, Math.cos(spawn.angle));
      const origin = new THREE.Vector3(...spawn.position);
      const start = new THREE.Vector3(...grid);
      assert.ok(start.clone().sub(origin).dot(forward) < 0);
      const tracker = new LapTracker(cells, null, false);
      assert.equal(tracker.update(1 / 60, start, true), false);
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
