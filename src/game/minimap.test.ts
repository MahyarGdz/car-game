import assert from 'node:assert/strict';
import test from 'node:test';
import { MiniMap, layoutMiniMapMarkers, miniMapRoads, miniMapTransform } from './racing/MiniMap';
import { CELL_RAW, GRID_SCALE, SPEEDWAY_CELLS, TRACK_CELLS, isOnAsphalt, routeToCells, type TrackCell } from './racing/Track';

const unit = CELL_RAW * GRID_SCALE;

test('projection preserves scale, fits long tracks and supports negative custom coordinates', () => {
  const custom = routeToCells('N3 W4 S3 E4').map(([x, z, kind, orientation]): TrackCell => [x - 11, z - 7, kind, orientation]);
  for (const cells of [TRACK_CELLS, SPEEDWAY_CELLS, custom]) {
    const project = miniMapTransform(cells, 130, 78);
    const [x, z] = cells[0];
    const a = project({ x: (x + 0.5) * unit, z: (z + 0.5) * unit });
    const b = project({ x: (x + 1.5) * unit, z: (z + 1.5) * unit });
    assert.ok(Math.abs((b.x - a.x) - (b.y - a.y)) < 1e-8);
    for (const [gridX, gridZ] of cells) {
      const p = project({ x: (gridX + 0.5) * unit, z: (gridZ + 0.5) * unit });
      assert.ok(p.x >= 12 && p.x <= 118 && p.y >= 12 && p.y <= 66);
    }
  }
});

test('tile centrelines follow the actual road surface including every corner orientation', () => {
  const cells: TrackCell[] = [0, 10, 16, 22].map((orientation, index) => [index - 2, -3, 'track-corner', orientation as 0 | 10 | 16 | 22]);
  const roads = miniMapRoads(cells);
  assert.equal(roads.length, 4);
  roads.forEach((road, index) => {
    assert.equal(road.length, 13);
    for (const point of road) assert.ok(isOnAsphalt(cells[index], point.x, point.z));
  });
  // Individual tile geometry works even when an encoded custom loop is unordered.
  assert.deepEqual(miniMapRoads([...cells].reverse()), [...roads].reverse());
});

test('four overlapping markers fan apart while retaining their shared anchor', () => {
  for (const point of [{ x: 65, y: 39 }, { x: 12, y: 12 }, { x: 118, y: 66 }]) {
    const slots = ['host', 'guest', 'guest2', 'guest3'] as const;
    const markers = layoutMiniMapMarkers(slots.map((slot, index) => ({ point, slot, local: index === 0 })), 130, 78);
    for (let i = 0; i < markers.length; i++) {
      assert.deepEqual(markers[i].anchor, point);
      assert.ok(markers[i].position.x >= 6 && markers[i].position.x <= 124);
      assert.ok(markers[i].position.y >= 6 && markers[i].position.y <= 72);
      for (let j = 0; j < i; j++) assert.ok(Math.hypot(markers[i].position.x - markers[j].position.x, markers[i].position.y - markers[j].position.y) >= 11.9);
    }
  }
});

test('drawing caches the course, uses device pixels, and clears departed markers', () => {
  type Call = { name: string; args: unknown[] };
  const calls: Call[][] = [[], []];
  const context = (index: number) => new Proxy({}, { get(_target, name) {
    if (typeof name !== 'string') return undefined;
    return (...args: unknown[]) => { calls[index].push({ name, args }); };
  }, set() { return true; } });
  const foreground = context(0), background = context(1);
  const base = { width: 0, height: 0, getContext: () => background };
  const document = { createElement: () => base, defaultView: { devicePixelRatio: 2 } };
  const canvas = { width: 0, height: 0, clientWidth: 130, clientHeight: 78, ownerDocument: document, getContext: () => foreground } as unknown as HTMLCanvasElement;
  const map = new MiniMap(canvas, null);
  map.draw({ x: 0, z: 0, yaw: 0 }, 'host', [{ slot: 'guest', x: 0, z: 0 }, { slot: 'guest2', x: 0, z: 0 }]);
  assert.equal(canvas.width, 260); assert.equal(canvas.height, 156);
  assert.deepEqual(calls[0].filter(({ name }) => name === 'fillText').map(({ args }) => args[0]), ['2', '3']);
  const baseStrokes = calls[1].filter(({ name }) => name === 'stroke').length;
  calls[0].length = 0;
  map.draw({ x: 0, z: 0, yaw: Math.PI }, 'host', [{ slot: 'guest2', x: 0, z: 0 }]);
  assert.equal(calls[0].filter(({ name }) => name === 'clearRect').length, 1);
  assert.deepEqual(calls[0].filter(({ name }) => name === 'fillText').map(({ args }) => args[0]), ['3']);
  assert.equal(calls[1].filter(({ name }) => name === 'stroke').length, baseStrokes);
  calls[0].length = 0;
  map.draw({ x: 0, z: 0, yaw: Math.PI / 2 }, null, []);
  const arrowTip = calls[0].find(({ name }) => name === 'moveTo')!.args as number[];
  const arrowRear = calls[0].find(({ name }) => name === 'lineTo')!.args as number[];
  assert.ok(arrowTip[0] > arrowRear[0], 'Heading +x points right');
  document.defaultView.devicePixelRatio = 3;
  map.draw({ x: 0, z: 0, yaw: 0 }, null, []);
  assert.equal(canvas.width, 390);
  assert.equal(calls[1].filter(({ name }) => name === 'stroke').length, baseStrokes * 2);
});
