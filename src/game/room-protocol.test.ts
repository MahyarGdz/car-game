import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ROOM_MESSAGE_SIZE, parseServerMessage, type ServerMessage } from './multiplayer/protocol.ts';

const joined = {
  type: 'joined',
  slot: 'guest',
  room: {
    code: 'abc-__DEF123',
    course: 'forest',
    phase: 'lobby',
    startAt: null,
    serverNow: 1_700_000_000_000,
    players: [{ slot: 'host', kart: 'pine', ready: false }, { slot: 'guest', kart: 'glacier', ready: false }],
    results: [],
  },
} satisfies ServerMessage;

test('parses a room update and a terminal error from multiplayer transports', () => {
  assert.deepEqual(parseServerMessage(JSON.stringify(joined)), joined);
  const full = { type: 'error', code: 'room-full', message: 'Both seats are taken.' };
  assert.deepEqual(parseServerMessage(JSON.stringify(full)), full);
});

test('rejects malformed or oversized room and pose updates', () => {
  assert.equal(parseServerMessage('{'), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, players: [null] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ ...joined, room: { ...joined.room, results: [{ place: 1, slot: 'guest', timeMs: -1 }] } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ type: 'pose', slot: 'host', seq: 1, pose: { x: 0, y: 1, z: 2, yaw: 0, steer: 2 } })), null);
  assert.equal(parseServerMessage(JSON.stringify({ type: 'error', code: 'room-full', message: 'a'.repeat(MAX_ROOM_MESSAGE_SIZE) })), null);
});
