import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_ROOM_MESSAGE_SIZE,
  PLAYER_SLOTS,
  RACE_PLACES,
  parseClientMessage,
  parseServerMessage,
  type ServerMessage,
} from './multiplayer/protocol.ts';

const joined = {
  type: 'joined',
  slot: 'guest',
  room: {
    code: 'abc-__DEF123',
    course: 'forest',
    round: 1,
    phase: 'lobby',
    startAt: null,
    serverNow: 1_700_000_000_000,
    players: [{ slot: 'host', kart: 'pine', ready: false }, { slot: 'guest', kart: 'glacier', ready: false }],
    departures: [],
    results: [],
  },
} satisfies ServerMessage;

test('parses a room update and a terminal error from multiplayer transports', () => {
  assert.deepEqual(parseServerMessage(JSON.stringify(joined)), joined);
  const full = { type: 'error', code: 'room-full', message: 'All seats are taken.' };
  assert.deepEqual(parseServerMessage(JSON.stringify(full)), full);
});

test('parses four slots, fourth place, departures, and timestamped poses', () => {
  const finished = { type: 'room', room: {
    ...joined.room,
    phase: 'finished',
    startAt: 1_699_999_999_000,
    players: PLAYER_SLOTS.map((slot) => ({ slot, kart: 'pine', ready: true })),
    departures: [{ slot: 'guest', kart: 'glacier', name: 'Ari' }],
    results: PLAYER_SLOTS.map((slot, index) => ({ slot, place: RACE_PLACES[index], timeMs: 100 + index * 6 })),
  } } satisfies ServerMessage;
  assert.deepEqual(parseServerMessage(JSON.stringify(finished)), finished);

  const pose = { x: 0, y: 1, z: 2, yaw: 0, steer: 0, sampleTime: 123.45 };
  assert.deepEqual(parseServerMessage(JSON.stringify({ type: 'pose', slot: 'guest3', seq: 1, pose, round: 2 })), { type: 'pose', slot: 'guest3', seq: 1, pose, round: 2 });
  assert.equal(parseClientMessage(JSON.stringify({ type: 'pose', seq: 1, pose: { ...pose, sampleTime: -1 } })), null);
});

test('validates rematch round identifiers and reads older roundless room messages', () => {
  assert.deepEqual(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, round: undefined } })), joined);
  assert.deepEqual(parseClientMessage('{"type":"ready","ready":true}'), { type: 'ready', ready: true });
  assert.deepEqual(parseClientMessage('{"type":"rematch","round":2}'), { type: 'rematch', round: 2 });
  assert.equal(parseClientMessage('{"type":"rematch"}'), null);
  assert.equal(parseClientMessage('{"type":"finish","round":0}'), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, round: 1.5 } })), null);
});

test('accepts Coast rooms and constrains lap reports to the current race length', () => {
  const create = { type: 'create', course: 'coast', kart: 'pine' };
  assert.deepEqual(parseClientMessage(JSON.stringify(create)), create);
  const coast = { ...joined, room: { ...joined.room, course: 'coast' } };
  assert.deepEqual(parseServerMessage(JSON.stringify(coast)), coast);
  const lap = { type: 'lap', completedLaps: 3, round: 2 };
  assert.deepEqual(parseClientMessage(JSON.stringify(lap)), lap);
  assert.equal(parseClientMessage(JSON.stringify({ ...lap, completedLaps: 4 })), null);
  assert.equal(parseClientMessage(JSON.stringify({ ...lap, round: undefined })), null);
});

test('parses a unique starting order with empty positions retained after a driver leaves', () => {
  const create = { type: 'create', course: 'forest', kart: 'pine', laps: 3, randomizedGrid: true };
  assert.deepEqual(parseClientMessage(JSON.stringify(create)), create);
  assert.equal(parseClientMessage(JSON.stringify({ ...create, randomizedGrid: 'yes' })), null);
  const lobby = { ...joined.room, randomizedGrid: true, grid: [] };
  assert.deepEqual(parseServerMessage(JSON.stringify({ type: 'room', room: lobby })), { type: 'room', room: lobby });
  const room = { ...lobby, phase: 'racing', startAt: 1_699_999_999_000, grid: ['guest', 'guest3', 'host'] };
  assert.deepEqual(parseServerMessage(JSON.stringify({ type: 'room', room })), { type: 'room', room });
  for (const grid of [undefined, [], ['guest', 'guest'], ['guest', 'guest3'], ['guest', 'other', 'host']]) {
    assert.equal(parseServerMessage(JSON.stringify({ type: 'room', room: { ...room, grid } })), null);
  }
});

test('normalizes optional names from clients', () => {
  const create = { type: 'create', course: 'forest', kart: 'pine' };
  assert.deepEqual(parseClientMessage(JSON.stringify({ ...create, name: '  Ari  ' })), { ...create, name: 'Ari' });
  assert.deepEqual(parseClientMessage(JSON.stringify({ ...create, name: '   ' })), create);
  assert.deepEqual(parseClientMessage(JSON.stringify({ ...create, name: '🌲'.repeat(21) })), { ...create, name: '🌲'.repeat(20) });
  assert.equal(parseClientMessage(JSON.stringify({ ...create, name: 7 })), null);
});

test('rejects malformed or oversized room and pose updates', () => {
  assert.equal(parseServerMessage('{'), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, players: [null] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, players: [joined.room.players[1], joined.room.players[1]] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, departures: [{ slot: 'guest', kart: 'pine', name: true }] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, results: [{ place: 1, slot: 'guest', timeMs: -1 }] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ type: 'pose', slot: 'host', seq: 1, pose: { x: 0, y: 1, z: 2, yaw: 0, steer: 2, sampleTime: 123 } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ type: 'error', code: 'room-full', message: 'a'.repeat(MAX_ROOM_MESSAGE_SIZE) })), null);
});

test('only the room authority can issue finite, round-scoped collision effects', () => {
  const effect = { deltaVx: -30, deltaVz: 2, yawImpulse: -0.5, separationX: -0.2, separationZ: 0 };
  const contact = { type: 'contact', round: 2, effect, impactSpeed: 43 };
  assert.deepEqual(parseServerMessage(JSON.stringify(contact)), contact);
  assert.equal(parseClientMessage(JSON.stringify(contact)), null);
  for (const invalid of [{ round: 0 }, { impactSpeed: -1 }, { effect: { ...effect, separationZ: 500 } }]) {
    assert.equal(parseServerMessage(JSON.stringify({ ...contact, ...invalid })), null);
  }
});
