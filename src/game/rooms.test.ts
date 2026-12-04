import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import WebSocket from 'ws';
import { createRoomServer } from '../../server/rooms.ts';
import { createRoomAuthority } from './multiplayer/authority.ts';
import {
  MAX_ROOM_MESSAGE_SIZE,
  ROOM_CODE_PATTERN,
  type ClientMessage,
  type ServerMessage,
} from './multiplayer/protocol.ts';

const origin = 'https://game.example';

async function listen(t: TestContext, options: Parameters<typeof createRoomServer>[0] = {}) {
  const { server, close } = createRoomServer({ origins: [origin], countdownMs: 30, ...options });
  t.after(close);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  return `127.0.0.1:${address.port}`;
}

async function connect(address: string, browserOrigin = origin) {
  const socket = new WebSocket(`ws://${address}/ws`, { origin: browserOrigin });
  const messages = on(socket, 'message', { close: ['close'], signal: AbortSignal.timeout(3_000) });
  await once(socket, 'open');

  return {
    socket,
    send(message: ClientMessage) { socket.send(JSON.stringify(message)); },
    async next<Type extends ServerMessage['type']>(type: Type) {
      const event = await messages.next();
      assert(!event.done, `The socket closed while waiting for ${type}`);
      const message: ServerMessage = JSON.parse(event.value[0].toString());
      assert.equal(message.type, type);
      return message as Extract<ServerMessage, { type: Type }>;
    },
  };
}

test('a private room synchronizes two drivers, relays ordered poses and records finish order', async (t) => {
  const address = await listen(t);
  const host = await connect(address);
  const guest = await connect(address);
  const outsider = await connect(address);

  host.send({ type: 'create', course: 'speedway', kart: 'ember' });
  const created = await host.next('joined');
  assert.equal(created.slot, 'host');
  assert.match(created.room.code, ROOM_CODE_PATTERN);
  assert.equal(created.room.course, 'speedway');

  outsider.send({ type: 'create', course: 'forest', kart: 'pine' });
  const separate = await outsider.next('joined');
  assert.notEqual(separate.room.code, created.room.code);

  guest.send({ type: 'join', roomCode: created.room.code, kart: 'glacier' });
  assert.equal((await guest.next('joined')).slot, 'guest');
  assert.deepEqual((await host.next('room')).room.players.map(({ kart }) => kart), ['ember', 'glacier']);

  guest.send({ type: 'start' });
  assert.equal((await guest.next('error')).code, 'not-host');
  host.send({ type: 'start' });
  assert.equal((await host.next('error')).code, 'not-ready');

  host.send({ type: 'ready', ready: true });
  assert.equal((await host.next('room')).room.players[0].ready, true);
  await guest.next('room');
  guest.send({ type: 'ready', ready: true });
  assert.equal((await host.next('room')).room.players[1].ready, true);
  await guest.next('room');

  host.send({ type: 'start' });
  const hostCountdown = (await host.next('room')).room;
  const guestCountdown = (await guest.next('room')).room;
  assert.equal(hostCountdown.phase, 'countdown');
  assert.equal(hostCountdown.startAt, guestCountdown.startAt);
  assert(hostCountdown.startAt !== null && hostCountdown.startAt > hostCountdown.serverNow);
  assert.equal((await host.next('room')).room.phase, 'racing');
  assert.equal((await guest.next('room')).room.phase, 'racing');

  const pose = { x: 10, y: 1, z: 20, yaw: Math.PI, steer: 0.1 };
  host.send({ type: 'pose', seq: 2, pose });
  host.send({ type: 'pose', seq: 2, pose: { ...pose, x: -100 } });
  host.send({ type: 'pose', seq: 1, pose: { ...pose, x: -100 } });
  host.send({ type: 'pose', seq: 3, pose });
  assert.deepEqual(await guest.next('pose'), { type: 'pose', slot: 'host', seq: 2, pose });
  assert.equal((await guest.next('pose')).seq, 3);
  outsider.send({ type: 'ping', sentAt: 123 });
  assert.equal((await outsider.next('pong')).sentAt, 123);

  guest.send({ type: 'finish' });
  guest.send({ type: 'finish' });
  const first = (await host.next('room')).room;
  assert.equal(first.phase, 'racing');
  assert.deepEqual(first.results.map(({ slot, place }) => ({ slot, place })), [{ slot: 'guest', place: 1 }]);
  await guest.next('room');

  host.send({ type: 'finish' });
  const final = (await host.next('room')).room;
  assert.equal(final.phase, 'finished');
  assert.deepEqual(final.results, (await guest.next('room')).room.results);
  assert.deepEqual(final.results.map(({ slot, place }) => ({ slot, place })), [{ slot: 'guest', place: 1 }, { slot: 'host', place: 2 }]);
  assert(final.results[0].timeMs >= 0 && final.results[1].timeMs >= final.results[0].timeMs);
});

test('a lobby guest disconnect frees their seat and an active disconnect closes the room', async (t) => {
  const address = await listen(t);
  const host = await connect(address);
  const guest = await connect(address);
  const replacement = await connect(address);

  host.send({ type: 'create', course: 'forest', kart: 'pine' });
  const { room: { code } } = await host.next('joined');
  host.send({ type: 'ready', ready: true });
  await host.next('room');
  guest.send({ type: 'join', roomCode: code, kart: 'glacier' });
  await guest.next('joined');
  await host.next('room');

  replacement.send({ type: 'join', roomCode: code, kart: 'ember' });
  assert.equal((await replacement.next('error')).code, 'room-full');

  guest.socket.close();
  assert.deepEqual((await host.next('room')).room.players, [{ slot: 'host', kart: 'pine', ready: false }]);
  replacement.send({ type: 'join', roomCode: code, kart: 'ember' });
  await replacement.next('joined');
  await host.next('room');

  replacement.send({ type: 'ready', ready: true });
  await replacement.next('room');
  await host.next('room');
  host.send({ type: 'ready', ready: true });
  await replacement.next('room');
  await host.next('room');
  host.send({ type: 'start' });
  assert.equal((await replacement.next('room')).room.phase, 'countdown');
  await host.next('room');
  await host.next('room');
  await replacement.next('room');
  host.socket.terminate();
  assert.equal((await replacement.next('closed')).reason, 'host-left');

  replacement.send({ type: 'join', roomCode: code, kart: 'ember' });
  assert.equal((await replacement.next('error')).code, 'room-not-found');
});

test('the room server exposes health and limits origins and message size', async (t) => {
  const address = await listen(t);
  const response = await fetch(`http://${address}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });

  const blocked = new WebSocket(`ws://${address}/ws`, { origin: 'https://another.example' });
  await assert.rejects(once(blocked, 'open'), /403/);

  const { socket, next } = await connect(address);
  socket.send('{"type":"pose","seq":2,"pose":{"x":1e100}}');
  assert.equal((await next('error')).code, 'bad-message');
  const closed = once(socket, 'close');
  socket.send('x'.repeat(MAX_ROOM_MESSAGE_SIZE + 1));
  assert.equal((await closed)[0], 1009);
});

test('an invite opens the static game and upgrades a room on the same origin', async (t) => {
  const staticRoot = await mkdtemp(join(tmpdir(), 'pine-game-test-'));
  t.after(() => rm(staticRoot, { recursive: true, force: true }));
  const assets = join(staticRoot, '_next', 'static');
  const models = join(staticRoot, 'models');
  await Promise.all([mkdir(assets, { recursive: true }), mkdir(models)]);
  await Promise.all([
    writeFile(join(staticRoot, 'index.html'), '<!doctype html><title>Pine Circuit</title>'),
    writeFile(join(assets, 'race-hash.js'), 'console.log("Pine Circuit")'),
    writeFile(join(models, 'track.glb'), 'glb test'),
  ]);

  const address = await listen(t, { staticRoot, origins: [] });
  const sameOrigin = `http://${address}`;
  const host = await connect(address, sameOrigin);
  host.send({ type: 'create', course: 'forest', kart: 'pine' });
  const { room } = await host.next('joined');
  const invite = await fetch(`${sameOrigin}/?room=${room.code}`);
  assert.equal(invite.status, 200);
  assert.match(invite.headers.get('content-type') ?? '', /^text\/html/);
  assert.equal(invite.headers.get('cache-control'), 'no-cache');
  assert.match(await invite.text(), /Pine Circuit/);

  const bundle = await fetch(`${sameOrigin}/_next/static/race-hash.js`, { method: 'HEAD' });
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get('content-type') ?? '', /javascript/);
  assert.match(bundle.headers.get('cache-control') ?? '', /max-age=31536000, immutable/);
  const model = await fetch(`${sameOrigin}/models/track.glb`);
  assert.equal(model.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(await model.text(), 'glb test');
  assert.equal((await fetch(`${sameOrigin}/healthz`, { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(`${sameOrigin}/missing.js`)).status, 404);

  const guest = await connect(address, sameOrigin);
  guest.send({ type: 'join', roomCode: room.code, kart: 'ember' });
  assert.equal((await guest.next('joined')).slot, 'guest');
});

test('the portable authority limits clients and safely reuses a browser-hosted room code', (t) => {
  const code = 'AbCdEF123-xy';
  const authority = createRoomAuthority({ createRoomCode: () => code, maxRooms: 1, maxConnections: 2 });
  t.after(authority.dispose);
  const hostMessages: ServerMessage[] = [];
  const host = authority.connect({ send: (message) => hostMessages.push(message), close: () => undefined });
  const guest = authority.connect({ send: () => undefined, close: () => undefined });
  assert(host && guest);
  assert.equal(authority.connect({ send: () => undefined, close: () => undefined }), null);

  const create = JSON.stringify({ type: 'create', course: 'forest', kart: 'pine' });
  host.receive(create);
  guest.receive(JSON.stringify({ type: 'join', roomCode: code, kart: 'ember' }));
  assert.equal(hostMessages[0].type, 'joined');
  assert.equal(hostMessages[0].room.code, code);
  assert.equal(hostMessages[1].type, 'room');
  assert.equal(hostMessages[1].room.players.length, 2);

  guest.disconnect();
  host.receive('{"type":"leave"}');
  host.receive(create);
  const joined = hostMessages.at(-1);
  assert.equal(joined?.type, 'joined');
  assert.equal(joined.room.code, code);
  assert.equal(joined.room.players.length, 1);
});
