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

test('swept detection catches a high-speed crossing between snapshots', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -6)], ['guest', pose(0, 0, 6)]]);
  feed(contacts, 50, [['host', pose(50, 0, -2)], ['guest', pose(50, 0, 2)]]);
  const hits = feed(contacts, 100, [['host', pose(100, 0, 2)], ['guest', pose(100, 0, -2)]]);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].impactSpeed > 100);
  const host = hits[0].a.slot === 'host' ? hits[0].a : hits[0].b;
  const guest = hits[0].a.slot === 'guest' ? hits[0].a : hits[0].b;
  assert.ok((-80 + guest.deltaVz) - (80 + host.deltaVz) > 0, 'Normal velocities separate after impact');
  // At detection the incoming host is at z=2 and the projected guest is at z=-2.
  assert.ok((2 + host.separationZ) < (-2 + guest.separationZ), 'Swept-through karts return to their contact sides');
});

test('offset contact adds yaw and sideswipe friction, with bounded impulses', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -0.9, -3)], ['guest', pose(0, 0.2, 1)]]);
  const hits = feed(contacts, 50, [['host', pose(50, -0.5, 0)], ['guest', pose(50, 0.2, 1)]]);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  assert.ok(Math.abs(hit.a.yawImpulse) > 0.01 || Math.abs(hit.b.yawImpulse) > 0.01);
  assert.ok(Math.abs(hit.a.yawImpulse) <= 3 && Math.abs(hit.b.yawImpulse) <= 3);
  assert.ok(Math.hypot(hit.a.deltaVx, hit.a.deltaVz) <= 145);
  assert.ok(Math.hypot(hit.a.separationX, hit.a.separationZ) <= 4);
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
