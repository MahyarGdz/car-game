import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { createRoomServer } from '../../server/rooms.ts';
import { createRoomAuthority } from './multiplayer/authority.ts';
import {
  MAX_PLAYERS,
  MAX_ROOM_DEPARTURES,
  MAX_ROOM_MESSAGE_SIZE,
  PLAYER_SLOTS,
  PRIVATE_RACE_LAPS,
  ROOM_CODE_PATTERN,
  type ClientMessage,
  type ServerMessage,
} from './multiplayer/protocol.ts';

const origin = 'https://game.example';
const raceRules = { laps: PRIVATE_RACE_LAPS, randomizedGrid: true } as const;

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
    send(message: ClientMessage) {
      const packet = message.type === 'create' || message.type === 'join' ? { ...raceRules, ...message } : message;
      socket.send(JSON.stringify(packet));
    },
    async next<Type extends ServerMessage['type']>(type: Type) {
      const event = await messages.next();
      assert(!event.done, `The socket closed while waiting for ${type}`);
      const message: ServerMessage = JSON.parse(event.value[0].toString());
      assert.equal(message.type, type);
      return message as Extract<ServerMessage, { type: Type }>;
    },
  };
}

type Driver = Awaited<ReturnType<typeof connect>>;

async function roomUpdates(drivers: Driver[]) {
  return Promise.all(drivers.map(async (driver) => (await driver.next('room')).room));
}

async function addDriver(drivers: Driver[], guest: Driver, code: string, name: string) {
  guest.send({ type: 'join', roomCode: code, kart: 'ember', name });
  const { slot } = await guest.next('joined');
  await roomUpdates(drivers);
  drivers.push(guest);
  return slot;
}

async function markReady(drivers: Driver[], driver: Driver, round?: number) {
  driver.send({ type: 'ready', ready: true, round });
  await roomUpdates(drivers);
}

async function finishDriver(drivers: Driver[], driver: Driver, round = 1) {
  for (let completedLaps = 1; completedLaps < PRIVATE_RACE_LAPS; completedLaps++) {
    driver.send({ type: 'lap', completedLaps, round });
    await roomUpdates(drivers);
  }
  driver.send({ type: 'lap', completedLaps: PRIVATE_RACE_LAPS, round });
  return roomUpdates(drivers);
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
  assert.deepEqual(hostCountdown.grid, guestCountdown.grid);
  assert.deepEqual(new Set(hostCountdown.grid), new Set(['host', 'guest']));
  assert(hostCountdown.startAt !== null && hostCountdown.startAt > hostCountdown.serverNow);
  assert.equal((await host.next('room')).room.phase, 'racing');
  assert.equal((await guest.next('room')).room.phase, 'racing');

  const pose = { x: 10, y: 1, z: 20, yaw: Math.PI, steer: 0.1, sampleTime: 123.45 };
  host.send({ type: 'pose', seq: 2, pose });
  host.send({ type: 'pose', seq: 2, pose: { ...pose, x: -100 } });
  host.send({ type: 'pose', seq: 1, pose: { ...pose, x: -100 } });
  host.send({ type: 'pose', seq: 3, pose });
  assert.deepEqual(await guest.next('pose'), { type: 'pose', slot: 'host', seq: 2, pose, round: 1 });
  assert.equal((await guest.next('pose')).seq, 3);
  outsider.send({ type: 'ping', sentAt: 123 });
  assert.equal((await outsider.next('pong')).sentAt, 123);

  const drivers = [host, guest];
  guest.send({ type: 'finish' });
  guest.send({ type: 'lap', completedLaps: 3, round: 1 });
  guest.send({ type: 'ping', sentAt: 124 });
  assert.equal((await guest.next('pong')).sentAt, 124);
  for (const completedLaps of [1, 2]) {
    guest.send({ type: 'lap', completedLaps, round: 1 });
    guest.send({ type: 'lap', completedLaps, round: 1 });
    const [progress] = await roomUpdates(drivers);
    assert.equal(progress.players[1].completedLaps, completedLaps);
    assert.deepEqual(progress.results, []);
  }
  guest.send({ type: 'lap', completedLaps: 3, round: 1 });
  const [first] = await roomUpdates(drivers);
  assert.equal(first.phase, 'racing');
  assert.deepEqual(first.results.map(({ slot, place }) => ({ slot, place })), [{ slot: 'guest', place: 1 }]);

  const [final, guestFinal] = await finishDriver(drivers, host);
  assert.equal(final.phase, 'finished');
  assert.deepEqual(final.results, guestFinal.results);
  assert.deepEqual(final.results.map(({ slot, place }) => ({ slot, place })), [{ slot: 'guest', place: 1 }, { slot: 'host', place: 2 }]);
  assert(final.results[0].timeMs >= 0 && final.results[1].timeMs >= final.results[0].timeMs);
});

test('older clients get a refresh message before entering a private room', async (t) => {
  const address = await listen(t);
  const host = await connect(address);
  const guest = await connect(address);
  host.socket.send('{"type":"create","course":"forest","kart":"pine"}');
  assert.match((await host.next('error')).message, /refresh/i);
  host.send({ type: 'create', course: 'coast', kart: 'pine' });
  const { room } = await host.next('joined');
  assert.equal(room.laps, PRIVATE_RACE_LAPS);
  assert.equal(room.randomizedGrid, true);
  guest.socket.send(JSON.stringify({ type: 'join', roomCode: room.code, kart: 'ember', laps: PRIVATE_RACE_LAPS }));
  assert.equal((await guest.next('error')).code, 'room-unavailable');
  guest.send({ type: 'join', roomCode: room.code, kart: 'ember' });
  assert.equal((await guest.next('joined')).slot, 'guest');
});

test('four drivers share readiness, a countdown, pose updates and all four places', async (t) => {
  const address = await listen(t);
  const [host, firstGuest, secondGuest, thirdGuest, outsider] = await Promise.all(Array.from({ length: MAX_PLAYERS + 1 }, () => connect(address)));
  const drivers = [host];
  host.send({ type: 'create', course: 'speedway', kart: 'pine' });
  const { room: { code } } = await host.next('joined');
  assert.equal(await addDriver(drivers, firstGuest, code, 'Nico'), 'guest');
  assert.equal(await addDriver(drivers, secondGuest, code, 'Ada'), 'guest2');
  assert.equal(await addDriver(drivers, thirdGuest, code, 'Sofia'), 'guest3');

  outsider.send({ type: 'join', roomCode: code, kart: 'ember' });
  assert.equal((await outsider.next('error')).code, 'room-full');
  for (const driver of [host, firstGuest, secondGuest]) await markReady(drivers, driver);
  host.send({ type: 'start' });
  assert.equal((await host.next('error')).code, 'not-ready');
  await markReady(drivers, thirdGuest);

  host.send({ type: 'start' });
  const countdowns = await roomUpdates(drivers);
  assert(countdowns.every((room) => room.phase === 'countdown' && room.startAt === countdowns[0].startAt));
  assert((await roomUpdates(drivers)).every((room) => room.phase === 'racing'));

  const pose = { x: 10, y: 1, z: 20, yaw: Math.PI, steer: 0.1, sampleTime: 123.45 };
  thirdGuest.send({ type: 'pose', seq: 1, pose });
  for (const driver of [host, firstGuest, secondGuest]) {
    assert.deepEqual(await driver.next('pose'), { type: 'pose', slot: 'guest3', seq: 1, pose, round: 1 });
  }
  thirdGuest.send({ type: 'ping', sentAt: 123 });
  assert.equal((await thirdGuest.next('pong')).sentAt, 123);

  const finishOrder = [thirdGuest, host, secondGuest, firstGuest];
  const resultSlots = ['guest3', 'host', 'guest2', 'guest'];
  for (const [index, driver] of finishOrder.entries()) {
    const standings = await finishDriver(drivers, driver);
    for (const room of standings) {
      assert.equal(room.phase, index === 3 ? 'finished' : 'racing');
      assert.deepEqual(room.results, standings[0].results);
      assert.deepEqual(room.results.map(({ slot, place }) => ({ slot, place })),
        resultSlots.slice(0, index + 1).map((slot, position) => ({ slot, place: position + 1 })));
    }
  }
});

test('a finished race rematches with its invite and connected seats while discarding prior-round commands', async (t) => {
  const address = await listen(t);
  const [host, guest, departed, replacement] = await Promise.all(PLAYER_SLOTS.map(() => connect(address)));
  host.send({ type: 'create', course: 'forest', kart: 'pine', name: 'Ari' });
  const { room: { code } } = await host.next('joined');
  const drivers = [host];
  await addDriver(drivers, guest, code, 'Nico');
  await addDriver(drivers, departed, code, 'Ada');
  for (const driver of drivers) await markReady(drivers, driver);
  host.send({ type: 'start' });
  await roomUpdates(drivers);
  await roomUpdates(drivers);

  guest.send({ type: 'rematch', round: 1 });
  assert.equal((await guest.next('error')).code, 'not-host');
  const pose = { x: 10, y: 1, z: 20, yaw: Math.PI, steer: 0.1, sampleTime: 123.45 };
  host.send({ type: 'pose', seq: 100, pose, round: 1 });
  assert.equal((await guest.next('pose')).seq, 100);
  await departed.next('pose');
  for (const driver of drivers) {
    await finishDriver(drivers, driver);
  }

  departed.send({ type: 'leave' });
  await departed.next('left');
  const connected = [host, guest];
  const [results] = await roomUpdates(connected);
  assert.equal(results.phase, 'finished');
  assert.equal(results.results.length, 3);
  assert.deepEqual(results.departures.at(-1), { slot: 'guest2', kart: 'ember', name: 'Ada' });

  host.send({ type: 'rematch', round: 1 });
  const grids = await roomUpdates(connected);
  assert.deepEqual(grids[0], grids[1]);
  assert.equal(grids[0].code, code);
  assert.equal(grids[0].phase, 'lobby');
  assert.equal(grids[0].round, 2);
  assert.equal(grids[0].startAt, null);
  assert.deepEqual(grids[0].results, []);
  assert.deepEqual(grids[0].players, results.players.map((player) => ({ ...player, ready: false, completedLaps: 0 })));

  host.send({ type: 'rematch', round: 1 });
  host.send({ type: 'start', round: 1 });
  host.send({ type: 'ready', ready: true, round: 1 });
  host.send({ type: 'ping', sentAt: 123 });
  assert.equal((await host.next('pong')).sentAt, 123);
  guest.send({ type: 'ready', ready: true });
  guest.send({ type: 'ping', sentAt: 124 });
  assert.equal((await guest.next('pong')).sentAt, 124);

  assert.equal(await addDriver(connected, replacement, code, 'Sofia'), 'guest2');
  for (const driver of connected) await markReady(connected, driver, 2);
  host.send({ type: 'start', round: 2 });
  assert((await roomUpdates(connected)).every((room) => room.round === 2 && room.phase === 'countdown'));
  await roomUpdates(connected);

  host.send({ type: 'pose', seq: 999, pose, round: 1 });
  host.send({ type: 'finish', round: 1 });
  host.send({ type: 'finish' });
  host.send({ type: 'lap', completedLaps: 1, round: 1 });
  host.send({ type: 'pose', seq: 0, pose, round: 2 });
  assert.deepEqual(await guest.next('pose'), { type: 'pose', slot: 'host', seq: 0, pose, round: 2 });
  await replacement.next('pose');

  for (const driver of [guest, host, replacement]) {
    const [standings] = await finishDriver(connected, driver, 2);
    assert.equal(standings.results[0].slot, 'guest');
    if (driver === replacement) assert.equal(standings.phase, 'finished');
  }

  host.socket.terminate();
  assert.equal((await guest.next('closed')).reason, 'host-left');
  assert.equal((await replacement.next('closed')).reason, 'host-left');
  departed.send({ type: 'join', roomCode: code, kart: 'pine' });
  assert.equal((await departed.next('error')).code, 'room-not-found');
});

test('host restart cancels an unfinished countdown and can restart again while racing', async (t) => {
  const countdownMs = 100;
  const address = await listen(t, { countdownMs });
  const host = await connect(address);
  const guest = await connect(address);
  host.send({ type: 'create', course: 'forest', kart: 'pine' });
  const { room: { code } } = await host.next('joined');
  const drivers = [host];
  await addDriver(drivers, guest, code, 'Nico');
  for (const driver of drivers) await markReady(drivers, driver, 1);
  host.send({ type: 'start', round: 1 });
  assert((await roomUpdates(drivers)).every((room) => room.phase === 'countdown'));
  host.send({ type: 'rematch', round: 1 });
  assert((await roomUpdates(drivers)).every((room) => room.round === 2 && room.phase === 'lobby'));
  await delay(countdownMs + 10);
  host.send({ type: 'ping', sentAt: 321 });
  assert.equal((await host.next('pong')).sentAt, 321);

  for (const driver of drivers) await markReady(drivers, driver, 2);
  host.send({ type: 'start', round: 2 });
  await roomUpdates(drivers);
  assert((await roomUpdates(drivers)).every((room) => room.phase === 'racing'));
  assert((await finishDriver(drivers, guest, 2)).every((room) => room.results.length === 1));
  host.send({ type: 'rematch', round: 2 });
  assert((await roomUpdates(drivers)).every((room) => room.round === 3 && room.phase === 'lobby' && room.results.length === 0));
});

test('a three-driver race survives a guest departure and keeps completed results and names', async (t) => {
  const address = await listen(t);
  const [host, firstGuest, secondGuest, replacement] = await Promise.all(PLAYER_SLOTS.map(() => connect(address)));
  host.send({ type: 'create', course: 'forest', kart: 'pine', name: '  Ari  ' });
  const { room: { code, players } } = await host.next('joined');
  assert.equal(players[0].name, 'Ari');
  const drivers = [host];
  await addDriver(drivers, firstGuest, code, 'Nico');
  await addDriver(drivers, secondGuest, code, 'Ada');

  firstGuest.send({ type: 'leave' });
  assert.equal((await firstGuest.next('left')).type, 'left');
  const survivors = [host, secondGuest];
  const [lobby] = await roomUpdates(survivors);
  assert.deepEqual(lobby.players.map(({ slot }) => slot), ['host', 'guest2']);
  assert.deepEqual(lobby.departures, [{ slot: 'guest', kart: 'ember', name: 'Nico' }]);
  assert.equal(await addDriver(survivors, replacement, code, 'Sofia'), 'guest');

  for (const driver of survivors) await markReady(survivors, driver);
  host.send({ type: 'start' });
  assert((await roomUpdates(survivors)).every((room) => room.phase === 'countdown'));
  assert((await roomUpdates(survivors)).every((room) => room.phase === 'racing'));

  const [firstResult] = await finishDriver(survivors, secondGuest);
  secondGuest.socket.terminate();
  const finalists = [host, replacement];
  const [afterDisconnect] = await roomUpdates(finalists);
  assert.equal(afterDisconnect.phase, 'racing');
  assert.deepEqual(afterDisconnect.players.map(({ slot }) => slot), ['host', 'guest']);
  assert.deepEqual(afterDisconnect.departures.at(-1), { slot: 'guest2', kart: 'ember', name: 'Ada' });
  assert.deepEqual(afterDisconnect.results, firstResult.results);

  await finishDriver(finalists, host);
  const finalRooms = await finishDriver(finalists, replacement);
  assert(finalRooms.every((room) => room.phase === 'finished'));
  assert.deepEqual(finalRooms[0].results, finalRooms[1].results);
  assert.deepEqual(finalRooms[0].results.map(({ slot, place }) => ({ slot, place })), [
    { slot: 'guest2', place: 1 }, { slot: 'host', place: 2 }, { slot: 'guest', place: 3 },
  ]);
});

test('an unfinished guest leaving settles the race when the two remaining drivers have finished', async (t) => {
  const address = await listen(t);
  const [host, firstGuest, secondGuest] = await Promise.all(Array.from({ length: 3 }, () => connect(address)));
  host.send({ type: 'create', course: 'forest', kart: 'pine' });
  const { room: { code } } = await host.next('joined');
  const drivers = [host];
  await addDriver(drivers, firstGuest, code, 'Nico');
  await addDriver(drivers, secondGuest, code, 'Ada');
  for (const driver of drivers) await markReady(drivers, driver);
  host.send({ type: 'start' });
  await roomUpdates(drivers);
  await roomUpdates(drivers);

  await finishDriver(drivers, host);
  const [waiting] = await finishDriver(drivers, secondGuest);
  assert.equal(waiting.phase, 'racing');

  firstGuest.socket.terminate();
  const finished = await roomUpdates([host, secondGuest]);
  assert(finished.every((room) => room.phase === 'finished'));
  assert.deepEqual(finished[0].results.map(({ slot, place }) => ({ slot, place })), [
    { slot: 'host', place: 1 }, { slot: 'guest2', place: 2 },
  ]);
  assert.deepEqual(finished[0].departures, [{ slot: 'guest', kart: 'ember', name: 'Nico' }]);
});

test('a lobby guest disconnect frees their seat and a two-driver race closes when alone', async (t) => {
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

  guest.socket.close();
  assert.deepEqual((await host.next('room')).room.players, [{ slot: 'host', kart: 'pine', ready: false, completedLaps: 0 }]);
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
  replacement.socket.terminate();
  assert.equal((await host.next('closed')).reason, 'opponent-left');

  host.send({ type: 'join', roomCode: code, kart: 'ember' });
  assert.equal((await host.next('error')).code, 'room-not-found');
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

  const create = JSON.stringify({ type: 'create', course: 'forest', kart: 'pine', ...raceRules });
  host.receive(create);
  guest.receive(JSON.stringify({ type: 'join', roomCode: code, kart: 'ember', ...raceRules }));
  assert.equal(hostMessages[0].type, 'joined');
  assert.equal(hostMessages[0].room.code, code);
  assert.equal(hostMessages[1].type, 'room');
  assert.equal(hostMessages[1].room.players.length, 2);

  guest.receive('{"type":"leave"}');
  for (let index = 0; index <= MAX_ROOM_DEPARTURES; index++) {
    guest.receive(JSON.stringify({ type: 'join', roomCode: code, kart: 'ember', name: `Visitor ${index}`, ...raceRules }));
    guest.receive('{"type":"leave"}');
  }
  const latest = hostMessages.at(-1);
  assert.equal(latest?.type, 'room');
  assert.deepEqual(latest.room.departures.map(({ name }) => name), ['Visitor 1', 'Visitor 2', 'Visitor 3', 'Visitor 4']);

  guest.disconnect();
  host.receive('{"type":"leave"}');
  host.receive(create);
  const joined = hostMessages.at(-1);
  assert.equal(joined?.type, 'joined');
  assert.equal(joined.room.code, code);
  assert.equal(joined.room.players.length, 1);
});

test('a disconnect during a browser-hosted room broadcast cannot overwrite the new roster', (t) => {
  const code = 'AbCdEF123-xy';
  const authority = createRoomAuthority({ createRoomCode: () => code });
  t.after(authority.dispose);
  let disconnectOnUpdate = false;
  const observerMessages: ServerMessage[] = [];
  const host = authority.connect({ send: () => undefined, close: () => undefined });
  const departing = authority.connect({
    send(message) {
      if (disconnectOnUpdate && message.type === 'room') departing?.disconnect();
    },
    close: () => undefined,
  });
  const observer = authority.connect({ send: (message) => observerMessages.push(message), close: () => undefined });
  assert(host && departing && observer);
  host.receive(JSON.stringify({ type: 'create', course: 'forest', kart: 'pine', ...raceRules }));
  const joinRoom = JSON.stringify({ type: 'join', roomCode: code, kart: 'ember', ...raceRules });
  departing.receive(joinRoom);
  observer.receive(joinRoom);

  disconnectOnUpdate = true;
  host.receive('{"type":"ready","ready":true}');
  const latest = observerMessages.at(-1);
  assert.equal(latest?.type, 'room');
  assert.deepEqual(latest.room.players.map(({ slot, ready }) => ({ slot, ready })), [
    { slot: 'host', ready: false }, { slot: 'guest2', ready: false },
  ]);
});

test('one grid shuffle stays fixed during a race and rematches fill the front spots around empty seats', (t) => {
  const code = 'AbCdEF123-xy';
  const choices = [[4, 0], [3, 0], [2, 0], [3, 1], [2, 0], [3, 2], [2, 1]];
  const authority = createRoomAuthority({
    createRoomCode: () => code,
    countdownMs: 0,
    randomGridIndex(limit) {
      const choice = choices.shift();
      assert(choice);
      assert.equal(limit, choice[0]);
      return choice[1];
    },
  });
  t.after(authority.dispose);

  const participants = PLAYER_SLOTS.map((slot) => {
    const inbox: ServerMessage[] = [];
    const connection = authority.connect({ send: (message) => inbox.push(message), close: () => undefined });
    assert(connection);
    return {
      slot,
      send: (message: ClientMessage) => connection.receive(JSON.stringify(message)),
      disconnect: connection.disconnect,
      room() {
        const latest = inbox.findLast((message) => message.type === 'room');
        assert(latest?.type === 'room');
        return latest.room;
      },
    };
  });
  const [host, guest, guest2, guest3] = participants;
  host.send({ type: 'create', course: 'forest', kart: 'pine', name: 'Ari', ...raceRules });
  for (const driver of [guest, guest2, guest3]) {
    driver.send({ type: 'join', roomCode: code, kart: 'ember', name: driver.slot, ...raceRules });
  }

  for (const driver of participants) driver.send({ type: 'ready', ready: true, round: 1 });
  host.send({ type: 'start', round: 1 });
  const firstGrid = ['guest', 'guest2', 'guest3', 'host'];
  for (const driver of participants) {
    assert.equal(driver.room().phase, 'countdown');
    assert.deepEqual(driver.room().grid, firstGrid);
    assert.deepEqual(driver.room().players.map(({ slot }) => slot), PLAYER_SLOTS);
  }

  host.send({ type: 'lap', completedLaps: 1, round: 1 });
  assert.equal(host.room().phase, 'racing');
  guest.disconnect();
  const remaining = [host, guest2, guest3];
  for (const driver of remaining) {
    assert.deepEqual(driver.room().players.map(({ slot }) => slot), ['host', 'guest2', 'guest3']);
    assert.deepEqual(driver.room().grid, firstGrid);
  }
  host.send({ type: 'lap', completedLaps: 2, round: 1 });
  host.send({ type: 'lap', completedLaps: 3, round: 1 });
  assert.deepEqual(host.room().grid, firstGrid);
  assert.deepEqual(host.room().results.map(({ slot, place }) => ({ slot, place })), [{ slot: 'host', place: 1 }]);

  for (const [round, expected] of [[2, ['guest3', 'host', 'guest2']], [3, ['host', 'guest2', 'guest3']]] as const) {
    host.send({ type: 'rematch', round: round - 1 });
    assert.deepEqual(host.room().grid, []);
    for (const driver of remaining) driver.send({ type: 'ready', ready: true, round });
    host.send({ type: 'start', round });
    for (const driver of remaining) {
      const { players, grid } = driver.room();
      assert.deepEqual(grid, expected);
      assert.deepEqual(players.map(({ slot, name }) => ({ slot, name })), [
        { slot: 'host', name: 'Ari' }, { slot: 'guest2', name: 'guest2' }, { slot: 'guest3', name: 'guest3' },
      ]);
    }
  }
  assert.equal(choices.length, 0);
});
