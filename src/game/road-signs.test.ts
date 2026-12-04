import assert from 'node:assert/strict';
import test from 'node:test';
import { COAST_CELLS } from './racing/CoastCourse';
import { ROAD_SIGN_TEXT, signLocations } from './racing/RoadSigns';
import { FOREST_COURSE_SCALE, SPEEDWAY_CELLS, TRACK_CELLS, routeToCells } from './racing/Track';
import { UNIT } from './racing/TrackPath';

test('both Persian boards sit outside the raceway on every course including a tiny custom loop', () => {
  assert.deepEqual(ROAD_SIGN_TEXT, ['کراش بازی ؟', 'زندگی پرایدی حق تو نیست']);
  for (const [cells, scale] of [[TRACK_CELLS, FOREST_COURSE_SCALE], [SPEEDWAY_CELLS, 1], [COAST_CELLS, 1], [routeToCells('N2 W2 S2 E2'), 1]] as const) {
    const signs = signLocations(cells, scale);
    assert.deepEqual(new Set(signs.map(sign => sign.phrase)), new Set([0, 1]));
    for (const { x, z } of signs) {
      const gx = Math.floor(x / (UNIT * scale)), gz = Math.floor(z / (UNIT * scale));
      assert.ok(!cells.some(([cx, cz]) => cx === gx && cz === gz));
    }
  }
});
