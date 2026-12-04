import assert from 'node:assert/strict';
import test from 'node:test';
import { KartContacts, type KartContact } from './multiplayer/KartContacts';
import { createRoomAuthority } from './multiplayer/authority';
import { PRIVATE_RACE_LAPS, type ClientMessage, type KartPose, type PlayerSlot, type ServerMessage } from './multiplayer/protocol';
import type { KartId } from './racing/KartRoster';

const pose = (sampleTime: number, x: number, z: number, yaw = 0, y = 0): KartPose => ({ sampleTime, x, y, z, yaw, steer: 0 });
const feed = (contacts: KartContacts, time: number, values: [PlayerSlot, KartPose, KartId?][]): KartContact[] =>
  values.flatMap(([slot, value, kart]) => contacts.update(slot, value, time, kart));

type Approach = { kart: KartId; velocity: [x: number, z: number]; end: [x: number, z: number]; yaw?: number };

function observedContact(a: Approach, b: Approach, arrivalLag = 0) {
  const contacts = new KartContacts();
  const [aX, aZ] = a.end, [bX, bZ] = b.end;
  const [aVx, aVz] = a.velocity, [bVx, bVz] = b.velocity;
  feed(contacts, 0, [
    ['host', pose(0, aX - aVx / 20, aZ - aVz / 20, a.yaw), a.kart],
    ['guest', pose(9000, bX - bVx / 20, bZ - bVz / 20, b.yaw), b.kart],
  ]);
  const hits = [
    ...contacts.update('host', pose(50, aX, aZ, a.yaw), 50, a.kart),
    ...contacts.update('guest', pose(9050, bX, bZ, b.yaw), 50 + arrivalLag, b.kart),
  ];
  assert.equal(hits.length, 1);
  const hit = hits[0];
  return { host: hit.a.slot === 'host' ? hit.a : hit.b, guest: hit.a.slot === 'guest' ? hit.a : hit.b };
}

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

test('a centered Ember and Glacier crash conserves momentum and dissipates the closing energy', () => {
  const emberMass = 1.16, glacierMass = 0.86;
  const { host: ember, guest: glacier } = observedContact(
    { kart: 'ember', velocity: [0, 80], end: [0, 0] },
    { kart: 'glacier', velocity: [0, -80], end: [0, 1], yaw: Math.PI },
  );
  assert.ok(Math.abs(emberMass * ember.deltaVz + glacierMass * glacier.deltaVz) < 1e-8);
  const emberSpeed = 80 + ember.deltaVz, glacierSpeed = -80 + glacier.deltaVz;
  assert.ok(Math.abs(emberSpeed - glacierSpeed) < 0.01);
  assert.ok(Math.abs(emberSpeed - 11.88) < 0.05, 'Both continue at the center-of-mass speed');
  const energyBefore = 0.5 * (emberMass + glacierMass) * 80 ** 2;
  const energyAfter = 0.5 * (emberMass * emberSpeed ** 2 + glacierMass * glacierSpeed ** 2);
  assert.ok(energyAfter < energyBefore * 0.03);
  assert.ok(Math.abs(ember.yawImpulse) < 1e-8 && Math.abs(glacier.yawImpulse) < 1e-8);
  assert.ok(Math.abs(ember.separationZ) < Math.abs(glacier.separationZ));
  assert.ok(Math.abs(glacier.separationZ) <= 0.12);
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

test('a fast offset bumper hit transfers momentum, adds yaw and opposes tangential slip', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, -0.9, -3)], ['guest', pose(0, 0.2, 1)]]);
  const hits = feed(contacts, 50, [['host', pose(50, -0.5, 0)], ['guest', pose(50, 0.2, 1)]]);
  assert.equal(hits.length, 1);
  const hit = hits[0];
  const host = hit.a.slot === 'host' ? hit.a : hit.b;
  assert.ok(Math.abs(hit.a.yawImpulse) > 0.01 || Math.abs(hit.b.yawImpulse) > 0.01);
  assert.ok(Math.abs(hit.a.yawImpulse) <= 1.1 && Math.abs(hit.b.yawImpulse) <= 1.1);
  assert.ok(host.deltaVx < 0);
  assert.ok(Math.hypot(hit.a.deltaVx, hit.a.deltaVz) > 18 && Math.hypot(hit.a.deltaVx, hit.a.deltaVz) <= 41);
  assert.ok(Math.hypot(hit.a.separationX, hit.a.separationZ) <= 0.12);
});

test('a confirmed oblique bumper hit dissipates energy and reverses yaw when mirrored', () => {
  const angle = 0.45, massA = 0.86, massB = 1.16;
  const a: Approach = { kart: 'glacier', velocity: [0, 50], end: [0, 0] };
  const b: Approach = { kart: 'ember', velocity: [-24 * Math.sin(angle), -24 * Math.cos(angle)], end: [0.15, 1.35], yaw: Math.PI + angle };
  const { host, guest } = observedContact(a, b);
  assert.ok(host.deltaVz < -35 && guest.deltaVz > 24);
  assert.ok(host.yawImpulse > 0.7 && guest.yawImpulse < -0.5);
  assert.ok(Math.abs(massA * host.deltaVx + massB * guest.deltaVx) < 1e-8);
  assert.ok(Math.abs(massA * host.deltaVz + massB * guest.deltaVz) < 1e-8);
  const sideDelta = guest.deltaVx * Math.cos(b.yaw!) - guest.deltaVz * Math.sin(b.yaw!);
  assert.ok(Math.abs(sideDelta) < 14);
  assert.ok(Math.abs(host.separationZ) <= 0.12 && Math.abs(guest.separationZ) <= 0.12);
  const energyBefore = 0.5 * (massA * 50 ** 2 + massB * 24 ** 2);
  const energyAfter = 0.5 * (massA * ((50 + host.deltaVz) ** 2 + host.deltaVx ** 2) +
    massB * ((b.velocity[0] + guest.deltaVx) ** 2 + (b.velocity[1] + guest.deltaVz) ** 2) +
    2.4 * host.yawImpulse ** 2 + 3.64 * guest.yawImpulse ** 2);
  assert.ok(energyAfter < energyBefore * 0.3);

  const mirrored = observedContact(a, { ...b, velocity: [-b.velocity[0], b.velocity[1]], end: [-b.end[0], b.end[1]], yaw: Math.PI - angle });
  assert.ok(Math.abs(mirrored.host.yawImpulse + host.yawImpulse) < 1e-8);
  assert.ok(Math.abs(mirrored.guest.yawImpulse + guest.yawImpulse) < 1e-8);
  assert.ok(Math.abs(mirrored.host.deltaVz - host.deltaVz) < 1e-8);
  const delayed = observedContact(a, b, 55);
  assert.ok(Math.hypot(delayed.host.deltaVx, delayed.host.deltaVz) <= 18.01);
  assert.ok(Math.abs(delayed.host.yawImpulse) <= 0.35);
});

test('a shallow nose-to-side strike uses its off-center lever but keeps gentle caps', () => {
  const angle = 1.22;
  const a: Approach = { kart: 'glacier', velocity: [0, 50], end: [0, 0] };
  const b: Approach = { kart: 'ember', velocity: [-24 * Math.sin(angle), -24 * Math.cos(angle)], end: [0.15, 1.35], yaw: Math.PI + angle };
  const { host, guest } = observedContact(a, b);
  assert.ok(host.deltaVz < 0 && guest.deltaVz > 0);
  for (const effect of [host, guest]) {
    assert.ok(Math.hypot(effect.deltaVx, effect.deltaVz) <= 4.000001);
    assert.ok(Math.abs(effect.yawImpulse) > 0.02 && Math.abs(effect.yawImpulse) <= 0.35);
    assert.ok(Math.hypot(effect.separationX, effect.separationZ) <= 0.065);
  }
  const mirrored = observedContact(a, { ...b, velocity: [-b.velocity[0], b.velocity[1]], end: [-b.end[0], b.end[1]], yaw: Math.PI - angle });
  assert.ok(Math.abs(mirrored.guest.yawImpulse + guest.yawImpulse) < 1e-8);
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
  feed(contacts, 0, [
    ['host', pose(0, 0, -3), 'ember'], ['guest', pose(0, 0, 3), 'glacier'],
    ['guest2', pose(0, 20, -3), 'pine'], ['guest3', pose(0, 20, 3), 'pine'],
  ]);
  const hits = feed(contacts, 50, [
    ['host', pose(50, 0, -0.5), 'ember'], ['guest', pose(50, 0, 0.5), 'glacier'],
    ['guest2', pose(50, 20, -0.5), 'pine'], ['guest3', pose(50, 20, 0.5), 'pine'],
  ]);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map(({ a, b }) => [a.slot, b.slot].sort().join(':')).sort(), ['guest2:guest3', 'guest:host']);
  const mixed = hits.find(({ a, b }) => a.slot === 'host' || b.slot === 'host')!;
  const ember = mixed.a.slot === 'host' ? mixed.a : mixed.b;
  const glacier = mixed.a.slot === 'guest' ? mixed.a : mixed.b;
  assert.ok(Math.abs(ember.deltaVz) < Math.abs(glacier.deltaVz));
  const pine = hits.find((hit) => hit !== mixed)!;
  assert.ok(Math.abs(pine.a.deltaVz + pine.b.deltaVz) < 1e-8);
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

test('rear ends transfer more speed to a light leading kart than a heavy one', () => {
  const a: Approach = { kart: 'glacier', velocity: [0, 54], end: [0, 0] };
  const b: Approach = { kart: 'ember', velocity: [0, 25], end: [0, 1.45] };
  const glacierTrailing = observedContact(a, b);
  const emberTrailing = observedContact({ ...a, kart: 'ember' }, { ...b, kart: 'glacier' });
  assert.ok(glacierTrailing.host.deltaVz < emberTrailing.host.deltaVz - 4);
  assert.ok(emberTrailing.guest.deltaVz > glacierTrailing.guest.deltaVz + 4);
  assert.ok(Math.abs(0.86 * glacierTrailing.host.deltaVz + 1.16 * glacierTrailing.guest.deltaVz) < 1e-8);
  for (const { host, guest } of [glacierTrailing, emberTrailing]) {
    assert.ok(54 + host.deltaVz > 25 && 25 + guest.deltaVz < 54);
    assert.ok(Math.abs(host.yawImpulse) < 1e-8 && Math.abs(guest.yawImpulse) < 1e-8);
  }
});

test('perpendicular karts narrowly clearing a crossing do not collide through arrival jitter', () => {
  const contacts = new KartContacts();
  feed(contacts, 0, [['host', pose(0, 0, -1), 'ember'], ['guest', pose(9000, -3.55, 0, Math.PI / 2), 'glacier']]);
  assert.deepEqual(contacts.update('host', pose(50, 0, 2), 50, 'ember'), []);
  assert.deepEqual(contacts.update('guest', pose(9050, -1.05, 0, Math.PI / 2), 77, 'glacier'), []);
  assert.deepEqual(contacts.update('host', pose(100, 0, 5), 102, 'ember'), []);
  assert.deepEqual(contacts.update('guest', pose(9100, 1.45, 0, Math.PI / 2), 119, 'glacier'), []);
});

test('the room resolves contact mass from garage choices without accepting pose-supplied kart data', (t) => {
  const authority = createRoomAuthority({ countdownMs: 0 });
  t.after(authority.dispose);
  const attach = () => {
    const inbox: ServerMessage[] = [];
    const connection = authority.connect({ send: (message) => inbox.push(message), close: () => undefined });
    assert(connection);
    return { inbox, send: (message: ClientMessage & Record<string, unknown>) => connection.receive(JSON.stringify(message)) };
  };
  const host = attach(), guest = attach();
  host.send({ type: 'create', course: 'forest', kart: 'ember', laps: PRIVATE_RACE_LAPS, randomizedGrid: true });
  const joined = host.inbox[0];
  assert(joined.type === 'joined');
  guest.send({ type: 'join', roomCode: joined.room.code, kart: 'glacier', laps: PRIVATE_RACE_LAPS, randomizedGrid: true });
  host.send({ type: 'ready', ready: true, round: 1 });
  guest.send({ type: 'ready', ready: true, round: 1 });
  host.send({ type: 'start', round: 1 });
  host.send({ type: 'pose', round: 1, seq: 0, pose: pose(0, 0, -4), kart: 'glacier' });
  guest.send({ type: 'pose', round: 1, seq: 0, pose: pose(9000, 0, 4, Math.PI), kart: 'ember' });
  host.send({ type: 'pose', round: 1, seq: 1, pose: pose(50, 0, -0.45), kart: 'glacier' });
  guest.send({ type: 'pose', round: 1, seq: 1, pose: pose(9050, 0, 0.45, Math.PI), kart: 'ember' });
  const ember = host.inbox.find((message) => message.type === 'contact');
  const glacier = guest.inbox.find((message) => message.type === 'contact');
  assert(ember?.type === 'contact' && glacier?.type === 'contact');
  assert.ok(ember.effect.deltaVz < 0 && glacier.effect.deltaVz > 0);
  assert.ok(Math.abs(1.16 * ember.effect.deltaVz + 0.86 * glacier.effect.deltaVz) < 1e-8);
  assert.ok(Math.abs(ember.effect.deltaVz) < Math.abs(glacier.effect.deltaVz));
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
