import assert from 'node:assert/strict';
import test from 'node:test';
import type { KartPose } from './multiplayer/protocol';
import { PoseTimeline } from './racing/PoseTimeline';

const pose = (time: number, x: number, yaw = 0): KartPose => ({ sampleTime: time, x, y: 0, z: 0, yaw, steer: 0 });

for (const fps of [30, 60, 120]) {
  test(`buffered 300 km/h movement stays smooth through packet jitter at ${fps} fps`, () => {
    const timeline = new PoseTimeline();
    const frame = 1000 / fps;
    const jitter = [20, 65, 30, 75, 25, 55];
    const packets = Array.from({ length: 81 }, (_, i) => ({ p: pose(i * 50, i * 50 / 1000 * (300 / 3.6)), arrival: i * 50 + jitter[i % jitter.length] }));
    let next = 0; let previous: number | null = null; const speeds: number[] = [];
    let oldPosition = 0, oldTarget = 0; const oldSpeeds: number[] = [];
    for (let now = 0; now < 4_000; now += frame) {
      while (next < packets.length && packets[next].arrival <= now) {
        timeline.push(packets[next].p, packets[next].arrival); oldTarget = packets[next].p.x; next++;
      }
      const oldPrevious = oldPosition;
      oldPosition += (oldTarget - oldPosition) * (1 - Math.exp(-frame / 1000 * 12));
      if (now > 500 && now < 3_900) oldSpeeds.push((oldPosition - oldPrevious) / (frame / 1000));
      const sample = timeline.sample(now);
      if (sample && previous !== null && now > 500 && now < 3_900) speeds.push((sample.x - previous) / (frame / 1000));
      if (sample) previous = sample.x;
    }
    assert.ok(speeds.length > 10);
    const maxError = Math.max(...speeds.map((speed) => Math.abs(speed - 300 / 3.6)));
    const oldRmsError = Math.sqrt(oldSpeeds.reduce((sum, speed) => sum + (speed - 300 / 3.6) ** 2, 0) / oldSpeeds.length);
    assert.ok(maxError < 0.01, `speed range ${Math.min(...speeds)}–${Math.max(...speeds)}`);
    assert.ok(oldRmsError > 10, `old chasing model RMS speed error: ${oldRmsError}`);
  });
}

test('short gaps extrapolate at bounded speed then hold; stale samples are ignored', () => {
  const timeline = new PoseTimeline();
  timeline.push(pose(1000, 0), 2000);
  timeline.push(pose(1050, 5), 2050);
  assert.equal(timeline.sample(2200)?.x, 8);
  assert.equal(timeline.sample(2800)?.x, 20);
  timeline.push(pose(1030, -50), 2801);
  assert.equal(timeline.sample(2900)?.x, 20);
});

test('respawns and long gaps snap without interpolating across the track', () => {
  const timeline = new PoseTimeline();
  timeline.push(pose(1000, 0), 2000);
  timeline.push(pose(1050, 4), 2050);
  timeline.push(pose(1100, 100), 2100);
  assert.equal(timeline.sample(2100)?.x, 100);
  timeline.push(pose(2200, 200), 3200);
  assert.equal(timeline.sample(3200)?.x, 200);
});

test('interpolates yaw through the shortest arc across ±π', () => {
  const timeline = new PoseTimeline();
  timeline.push(pose(1000, 0, Math.PI - 0.1), 2000);
  timeline.push(pose(1100, 1, -Math.PI + 0.1), 2100);
  const value = timeline.sample(2170)!;
  assert.ok(Math.abs(value.yaw - Math.PI) < 0.001);
});

test('sender clock reflects real elapsed time when a browser throttles physics', () => {
  const timeline = new PoseTimeline();
  timeline.push(pose(1000, 0), 2000);
  // One second passes, but the game caps that frame to 0.1 s of simulated travel.
  timeline.push(pose(2000, 300 / 3.6 * 0.1), 3000);
  const afterGap = timeline.sample(3270)!;
  assert.ok(afterGap.x < 10, 'Extrapolation uses the slower observed real-time speed');
});

test('nearby rivals track observed movement with less delay and transition without jumping', () => {
  const close = new PoseTimeline(), far = new PoseTimeline();
  for (let t = 0; t <= 300; t += 50) {
    close.push(pose(t, t * 0.05), t);
    far.push(pose(t, t * 0.05), t);
  }
  const nearPosition = close.sample(300, 3)!.x;
  const farPosition = far.sample(300, 80)!.x;
  assert.ok(nearPosition > farPosition + 3);
  assert.ok(nearPosition < 15);
  const leaving = close.sample(316, 80)!.x;
  const approaching = far.sample(316, 3)!.x;
  assert.ok(leaving >= nearPosition && leaving - nearPosition <= 1);
  assert.ok(approaching - farPosition <= 1.01);
});

test('timeline exposes only accepted packet times and reports actual discontinuities', () => {
  const timeline = new PoseTimeline();
  assert.equal(timeline.push(pose(100, 0), 200), true);
  assert.equal(timeline.lastReceivedAt, 200);
  assert.equal(timeline.revision, 0);
  assert.equal(timeline.push(pose(90, 50), 250), false);
  assert.equal(timeline.lastReceivedAt, 200);
  assert.equal(timeline.revision, 0);
  assert.equal(timeline.push(pose(150, 100), 250), true);
  assert.equal(timeline.revision, 1);
  assert.equal(timeline.lastReceivedAt, 250);
});
