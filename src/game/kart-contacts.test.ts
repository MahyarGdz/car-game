import assert from 'node:assert/strict';
import test from 'node:test';
import { KartContacts, type KartContact } from './multiplayer/KartContacts';
import type { KartPose, PlayerSlot } from './multiplayer/protocol';

const pose = (sampleTime: number, x: number, z: number, yaw = 0, y = 0): KartPose => ({ sampleTime, x, y, z, yaw, steer: 0 });
const feed = (contacts: KartContacts, time: number, values: [PlayerSlot, KartPose][]): KartContact[] =>
  values.flatMap(([slot, value]) => contacts.update(slot, value, time));

test('head-on impact exchanges equal opposite velocity and applies only once per contact', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -3)], ['guest', pose(9000, 0, 3)]]);
  const hits = feed(contacts, 50, [['host', pose(50, 0, -0.5)], ['guest', pose(9050, 0, 0.5)]]);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  const bySlot = (slot: PlayerSlot) => hit.a.slot === slot ? hit.a : hit.b;
  assert.ok(bySlot('host').deltaVz < 0 && bySlot('guest').deltaVz > 0);
  assert.ok(Math.abs(hit.a.deltaVx + hit.b.deltaVx) < 1e-8);
  assert.ok(Math.abs(hit.a.deltaVz + hit.b.deltaVz) < 1e-8);
  assert.ok(hit.impactSpeed > 50);
  assert.equal(feed(contacts, 100, [['host', pose(100, 0, -0.45)], ['guest', pose(9100, 0, 0.45)]]).length, 0);
});

test('a centered observed head-on crash stops opposed high-speed karts without a position snap', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -6)], ['guest', pose(0, 0, 6)]]);
  feed(contacts, 50, [['host', pose(50, 0, -2)], ['guest', pose(50, 0, 2)]]);
  const hits = feed(contacts, 69, [['host', pose(69, 0, -0.48)], ['guest', pose(69, 0, 0.48)]]);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].impactSpeed > 150);
  const host = hits[0].a.slot === 'host' ? hits[0].a : hits[0].b;
  const guest = hits[0].a.slot === 'guest' ? hits[0].a : hits[0].b;
  assert.ok(Math.abs(80 + host.deltaVz) < 1);
  assert.ok(Math.abs(-80 + guest.deltaVz) < 1);
  assert.ok(Math.abs((-80 + guest.deltaVz) - (80 + host.deltaVz)) < 1);
  assert.ok(Math.hypot(host.separationX, host.separationZ) <= 0.12);
});

test('fresh directly opposing karts brake after sweeping through each other between snapshots', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -6)], ['guest', pose(0, 0, 6, Math.PI)]]);
  feed(contacts, 50, [['host', pose(50, 0, -2)], ['guest', pose(50, 0, 2, Math.PI)]]);
  const hits = feed(contacts, 100, [['host', pose(100, 0, 2)], ['guest', pose(100, 0, -2, Math.PI)]]);
  assert.equal(hits.length, 1);
  const host = hits[0].a.slot === 'host' ? hits[0].a : hits[0].b;
  const guest = hits[0].a.slot === 'guest' ? hits[0].a : hits[0].b;
  assert.ok(Math.abs(80 + host.deltaVz) < 1 && Math.abs(-80 + guest.deltaVz) < 1);
  assert.equal(Math.hypot(host.separationX, host.separationZ), 0);
  assert.equal(Math.hypot(guest.separationX, guest.separationZ), 0);
});

test('ambiguous swept-only crossings, high jitter and unstable headings are ignored', () => {
  const cross = new KartContacts();
  feed(cross, 0, [['host', pose(0, -2, 0, Math.PI / 2)], ['guest', pose(0, 0, -2, 0)]]);
  assert.equal(feed(cross, 50, [['host', pose(50, 2, 0, Math.PI / 2)], ['guest', pose(50, 0, 2, 0)]]).length, 0);
  const jitter = new KartContacts();
  feed(jitter, 0, [['host', pose(0, 0, -6)], ['guest', pose(0, 0, 6, Math.PI)]]);
  feed(jitter, 50, [['host', pose(50, 0, -2)], ['guest', pose(50, 0, 2, Math.PI)]]);
  assert.equal(jitter.update('host', pose(100, 0, 2), 100).length, 0);
  assert.equal(jitter.update('guest', pose(100, 0, -2, Math.PI), 130).length, 0);
  const turning = new KartContacts();
  feed(turning, 0, [['host', pose(0, 0, -6)], ['guest', pose(0, 0, 6, Math.PI)]]);
  feed(turning, 50, [['host', pose(50, 0, -2)], ['guest', pose(50, 0, 2, Math.PI)]]);
  assert.equal(feed(turning, 100, [['host', pose(100, 0, 2, 0.2)], ['guest', pose(100, 0, -2, Math.PI)]]).length, 0);
});

test('offset contact adds yaw and sideswipe friction, with bounded impulses', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -0.9, -3)], ['guest', pose(0, 0.2, 1)]]);
  const hits = feed(contacts, 50, [['host', pose(50, -0.5, 0)], ['guest', pose(50, 0.2, 1)]]);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.ok(Math.abs(hit.a.yawImpulse) > 0.01 || Math.abs(hit.b.yawImpulse) > 0.01);
  assert.ok(Math.abs(hit.a.yawImpulse) <= 0.5 && Math.abs(hit.b.yawImpulse) <= 0.5);
  assert.ok(Math.hypot(hit.a.deltaVx, hit.a.deltaVz) <= 18.1);
  assert.ok(Math.hypot(hit.a.separationX, hit.a.separationZ) <= 0.12);
});

test('separated, same-speed parallel, elevated, stale and teleported vehicles do not collide', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, 0)], ['guest', pose(0, 3, 0)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0, 1)], ['guest', pose(50, 3, 1)]]).length, 0);
  contacts.clear();
  feed(contacts, 0, [['host', pose(0, 0, 0)], ['guest', pose(0, 1, 0)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0, 1)], ['guest', pose(50, 1, 1)]]).length, 0);
  contacts.clear();
  feed(contacts, 0, [['host', pose(0, 0, -3, 0, 2)], ['guest', pose(0, 0, 3)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0, 0, 0, 2)], ['guest', pose(50, 0, 0)]]).length, 0);
  contacts.clear();
  feed(contacts, 0, [['host', pose(0, 0, 0)], ['guest', pose(0, 0, 5)]]);
  feed(contacts, 50, [['guest', pose(50, 0, 4)]]);
  assert.equal(feed(contacts, 350, [['host', pose(350, 0, 4)]]).length, 0);
  contacts.clear();
  feed(contacts, 0, [['host', pose(0, 0, 0)], ['guest', pose(0, 0, 15)]]);
  feed(contacts, 50, [['guest', pose(50, 0, 15)]]);
  assert.equal(feed(contacts, 100, [['host', pose(100, 0, 15)]]).length, 0);
});

test('pair latch rearms after separation and player removal clears state', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -3)], ['guest', pose(0, 0, 3)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0, -0.5)], ['guest', pose(50, 0, 0.5)]]).length, 1);
  feed(contacts, 100, [['host', pose(100, 0, -3)], ['guest', pose(100, 0, 3)]]);
  assert.equal(feed(contacts, 150, [['host', pose(150, 0, -0.5)], ['guest', pose(150, 0, 0.5)]]).length, 1);
  contacts.remove('guest');
  feed(contacts, 200, [['host', pose(200, 0, -3)], ['guest', pose(200, 0, 3)]]);
  assert.equal(feed(contacts, 250, [['host', pose(250, 0, -0.5)], ['guest', pose(250, 0, 0.5)]]).length, 1);
});

test('asymmetric stale arrivals do not cause repeated or speculative impacts', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -3)], ['guest', pose(0, 0, 3)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0, -0.5)], ['guest', pose(50, 0, 0.5)]]).length, 1);
  assert.equal(feed(contacts, 200, [['host', pose(200, 0, 2)]]).length, 0);
  assert.equal(feed(contacts, 210, [['host', pose(210, 0, 2.1)]]).length, 0);
});

test('four-player contact state tracks each pair independently', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -3)], ['guest', pose(0, 0, 3)], ['guest2', pose(0, 20, -3)], ['guest3', pose(0, 20, 3)]]);
  const hits = feed(contacts, 50, [['host', pose(50, 0, -0.5)], ['guest', pose(50, 0, 0.5)], ['guest2', pose(50, 20, -0.5)], ['guest3', pose(50, 20, 0.5)]]);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map(({ a, b }) => [a.slot, b.slot].sort().join(':')).sort(), ['guest2:guest3', 'guest:host']);
});

test('oriented footprints detect rotated head-on impacts along the x axis', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -3, 0, Math.PI / 2)], ['guest', pose(0, 3, 0, Math.PI / 2)]]);
  const hits = feed(contacts, 50, [['host', pose(50, -0.5, 0, Math.PI / 2)], ['guest', pose(50, 0.5, 0, Math.PI / 2)]]);
  assert.equal(hits.length, 1);
  const host = hits[0].a.slot === 'host' ? hits[0].a : hits[0].b;
  assert.ok(host.deltaVx < 0);
});

test('gentle side rub has a small lateral response and no exaggerated spin or separation', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -1.6, 0)], ['guest', pose(0, 0, 0)]]);
  const hits = feed(contacts, 100, [['host', pose(100, -1.15, 0)], ['guest', pose(100, 0, 0)]]);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.ok(Math.hypot(hit.a.deltaVx, hit.a.deltaVz) < 3);
  assert.ok(Math.abs(hit.a.yawImpulse) <= 0.5 && Math.abs(hit.b.yawImpulse) <= 0.5);
  assert.ok(Math.hypot(hit.a.separationX, hit.a.separationZ) <= 0.12);
});

test('rear bumper contact slows the faster kart without reversing its forward motion', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -2.2)], ['guest', pose(0, 0, 0)]]);
  const hits = feed(contacts, 100, [['host', pose(100, 0, -1.3)], ['guest', pose(100, 0, 0.2)]]);
  assert.equal(hits.length, 1);
  const host = hits[0].a.slot === 'host' ? hits[0].a : hits[0].b;
  const guest = hits[0].a.slot === 'guest' ? hits[0].a : hits[0].b;
  assert.ok(host.deltaVz < 0 && host.deltaVz + 9 > 0);
  assert.ok(guest.deltaVz > 0);
  assert.ok(Math.abs(host.deltaVx) < 1e-8 && Math.abs(host.yawImpulse) < 1e-8);
});

test('close passes in separate lanes stay contact-free through jitter and unequal sender clocks', () => {
  const contacts = new KartContacts();
  const events: { at: number; slot: PlayerSlot; value: KartPose }[] = [];
  for (let i = 0; i <= 30; i++) {
    const t = i * 50;
    events.push({ at: t + [35, 60, 42, 68][i % 4], slot: 'host', value: pose(100_000 + t, 0, t * 0.04, 0.06) });
    events.push({ at: t + [120, 144, 128, 150][i % 4], slot: 'guest', value: pose(9_000 + t, 1.34, 10 + t * 0.026, -0.06) });
  }
  events.sort((a, b) => a.at - b.at);
  for (const event of events) assert.equal(contacts.update(event.slot, event.value, event.at).length, 0);
});

test('starting overlapped never produces an impulse until a new contact after separation', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, 0)], ['guest', pose(0, 1, 0)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, 0.1, 1)], ['guest', pose(50, 1, 1)]]).length, 0);
  assert.equal(feed(contacts, 100, [['host', pose(100, 0.2, 2)], ['guest', pose(100, 1, 2)]]).length, 0);
});

test('a rival is not hit merely because its future path is predicted to cross', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(10_000, 0, 0)], ['guest', pose(20_000, 0, -5)]]);
  feed(contacts, 50, [['host', pose(10_050, 0, 0)], ['guest', pose(20_050, 0, -3)]]);
  assert.equal(contacts.update('host', pose(10_100, 0, 0), 100).length, 0);
});

test('a shallow graze that grows across two samples produces one gentle contact', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -1.5, 0)], ['guest', pose(0, 0, 0)]]);
  assert.equal(feed(contacts, 50, [['host', pose(50, -1.23, 0)], ['guest', pose(50, 0, 0)]]).length, 0);
  const hits = feed(contacts, 100, [['host', pose(100, -1.19, 0)], ['guest', pose(100, 0, 0)]]);
  assert.equal(hits.length, 1);
  assert.ok(Math.hypot(hits[0].a.deltaVx, hits[0].a.deltaVz) < 1);
});
