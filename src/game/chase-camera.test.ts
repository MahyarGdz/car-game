import assert from 'node:assert/strict';
import test from 'node:test';
import { chaseHeading } from './racing/ChaseCamera';

test('a forward slide shifts the view toward travel within a bounded angle', () => {
  const right = chaseHeading(0, 0, 80, 18, 1, false);
  assert.ok(right > 0.25 && right <= 0.28);
  assert.equal(chaseHeading(0, 0, -80, 18, 1, false), -right);
  for (const forward of [-12, 0, 2]) assert.equal(chaseHeading(0, 0, 18, forward, 1, false), 0);
  assert.equal(chaseHeading(0, 0, 18, 20, 1, true), 0);
});

test('the view crosses the heading seam by the short arc and responds consistently across refresh rates', () => {
  const previous = Math.PI - 0.01;
  const next = chaseHeading(previous, -Math.PI + 0.02, 0, 0, 1 / 60, false);
  assert.ok(next > previous && next - previous < 0.01);
  function sample(hz: number) {
    let heading = 0;
    for (let frame = 0; frame < hz / 6; frame++) heading = chaseHeading(heading, 0.6, 8, 15, 1 / hz, false);
    return heading;
  }
  assert.ok(Math.abs(sample(30) - sample(120)) < 1e-8);
});
