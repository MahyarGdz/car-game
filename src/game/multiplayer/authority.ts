import { KartContacts } from './KartContacts.ts';
import type { KartId } from '../racing/KartRoster.ts';
import {
  MAX_ROOM_DEPARTURES,
  MAX_ROOM_MESSAGE_SIZE,
  PLAYER_SLOTS,
  PRIVATE_RACE_LAPS,
  RACE_PLACES,
  ROOM_CODE_PATTERN,
  parseClientMessage,
  type CourseId,
  type PlayerSlot,
  type RaceResult,
  type RoomCloseReason,
  type RoomErrorCode,
  type RoomIdentity,
  type RoomPlayer,
  type RoomSnapshot,
  type ServerMessage,
} from './protocol.ts';

export const MAX_ROOM_CONNECTIONS = 256;
const MAX_MESSAGES_PER_SECOND = 100;
const LOBBY_TIMEOUT_MS = 20 * 60_000;
const RACE_TIMEOUT_MS = 30 * 60_000;
const FINISHED_TIMEOUT_MS = 2 * 60_000;

type RoomTransport = { send(message: ServerMessage): void; close(): void };

export type RoomConnection = {
  receive(raw: unknown): void;
  disconnect(): void;
};

export type RoomAuthority = {
  connect(transport: RoomTransport): RoomConnection | null;
  dispose(): void;
};

type Peer = {
  transport: RoomTransport;
  member: { room: Room; player: Player } | null;
  rateWindowStart: number;
  messagesInWindow: number;
};

type Player = RoomPlayer & { peer: Peer; lastPoseSequence: number; completedLaps: number };

type Room = {
  code: string;
  course: CourseId;
  round: number;
  grid: PlayerSlot[];
  phase: RoomSnapshot['phase'];
  players: Player[];
  departures: RoomIdentity[];
  startAt: number | null;
  results: RaceResult[];
  timer: ReturnType<typeof setTimeout> | null;
  updateRevision: number;
  contacts: KartContacts;
};

type RoomAuthorityOptions = {
  countdownMs?: number;
  createRoomCode?: () => string;
  maxRooms?: number;
  maxConnections?: number;
  randomGridIndex?: (limit: number) => number;
};

export function generateRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

function randomIndex(limit: number): number {
  const range = 2 ** 32;
  const unbiasedRange = range - range % limit;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= unbiasedRange);
  return value[0] % limit;
}

function now(): number {
  return Math.floor(performance.timeOrigin + performance.now());
}

function identity({ slot, kart, name }: RoomIdentity): RoomIdentity {
  return name === undefined ? { slot, kart } : { slot, kart, name };
}

export function createRoomAuthority({
  countdownMs = 3_000,
  createRoomCode = generateRoomCode,
  maxRooms = 128,
  maxConnections = MAX_ROOM_CONNECTIONS,
  randomGridIndex = randomIndex,
}: RoomAuthorityOptions = {}): RoomAuthority {
  const rooms = new Map<string, Room>();
  const peers = new Set<Peer>();
  let disposed = false;

  function send(peer: Peer, message: ServerMessage): void {
    if (!peers.has(peer)) return;
    try {
      peer.transport.send(message);
    } catch {
      disconnect(peer);
      peer.transport.close();
    }
  }

  function error(peer: Peer, code: RoomErrorCode, message: string): void {
    send(peer, { type: 'error', code, message });
  }

  function snapshot(room: Room): RoomSnapshot {
    return {
      code: room.code,
      course: room.course,
      laps: PRIVATE_RACE_LAPS,
      randomizedGrid: true,
      grid: room.grid.slice(),
      round: room.round,
      phase: room.phase,
      players: room.players.map((player) => ({ ...identity(player), ready: player.ready, completedLaps: player.completedLaps })),
      departures: room.departures.slice(),
      startAt: room.startAt,
      serverNow: now(),
      results: room.results.slice(),
    };
  }

  function update(room: Room, except?: Peer): void {
    const revision = ++room.updateRevision;
    const message = { type: 'room', room: snapshot(room) } as const;
    for (const { peer } of room.players) {
      // Local transports can send a new command while handling a snapshot.
      if (revision !== room.updateRevision) return;
      if (peer !== except && peer.member?.room === room) send(peer, message);
    }
  }

  function closeRoom(room: Room, reason?: RoomCloseReason): void {
    rooms.delete(room.code);
    if (room.timer !== null) clearTimeout(room.timer);
    const connectedPeers = room.players.map(({ peer }) => peer).filter((peer) => peer.member?.room === room);
    for (const peer of connectedPeers) peer.member = null;
    if (reason) {
      for (const peer of connectedPeers) send(peer, { type: 'closed', reason });
    }
  }

  function setRoomTimer(room: Room, delay: number, callback: () => void): void {
    if (room.timer !== null) clearTimeout(room.timer);
    room.timer = setTimeout(callback, delay);
  }

  function expireAfter(room: Room, delay: number): void {
    setRoomTimer(room, delay, () => closeRoom(room, 'expired'));
  }

  function hasFinished(room: Room, slot: PlayerSlot): boolean {
    return room.results.some((result) => result.slot === slot);
  }

  function updateStandings(room: Room): void {
    if (room.phase === 'racing' && room.players.every(({ slot }) => hasFinished(room, slot))) {
      room.phase = 'finished';
      expireAfter(room, FINISHED_TIMEOUT_MS);
    }
    update(room);
  }

  function leave(peer: Peer): void {
    const membership = peer.member;
    if (!membership) return;
    const { room, player } = membership;
    peer.member = null;
    room.contacts.remove(player.slot);

    if (player.slot === 'host') {
      closeRoom(room, 'host-left');
    } else {
      room.players = room.players.filter((current) => current !== player);
      room.departures.push(identity(player));
      if (room.departures.length > MAX_ROOM_DEPARTURES) room.departures.shift();
      if (room.phase === 'finished') {
        update(room);
      } else if (room.phase === 'lobby') {
        room.players[0].ready = false;
        update(room);
      } else if (room.players.length < 2) {
        closeRoom(room, 'opponent-left');
      } else {
        updateStandings(room);
      }
    }
  }

  function disconnect(peer: Peer): void {
    peers.delete(peer);
    leave(peer);
  }

  function join(peer: Peer, room: Room, slot: PlayerSlot, kart: KartId, name?: string): void {
    const player: Player = { peer, slot, kart, name, ready: false, lastPoseSequence: -1, completedLaps: 0 };
    peer.member = { room, player };
    room.players.push(player);
    room.players.sort((a, b) => PLAYER_SLOTS.indexOf(a.slot) - PLAYER_SLOTS.indexOf(b.slot));
    send(peer, { type: 'joined', slot, room: snapshot(room) });
    if (slot !== 'host' && peer.member?.room === room) update(room, peer);
  }

  function create(peer: Peer, course: CourseId, kart: KartId, name?: string): void {
    if (rooms.size < maxRooms) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const code = createRoomCode();
        if (!ROOM_CODE_PATTERN.test(code) || rooms.has(code)) continue;
        const room: Room = {
          code, course, round: 1, grid: [], phase: 'lobby', players: [], departures: [], startAt: null, results: [], timer: null, updateRevision: 0, contacts: new KartContacts(),
        };
        rooms.set(code, room);
        expireAfter(room, LOBBY_TIMEOUT_MS);
        join(peer, room, 'host', kart, name);
        return;
      }
    }
    error(peer, 'server-full', 'A new room is unavailable. Try again shortly.');
  }

  function beginRace(room: Room): void {
    room.phase = 'racing';
    expireAfter(room, RACE_TIMEOUT_MS);
    update(room);
  }

  function start(peer: Peer, room: Room, player: Player): void {
    if (player.slot !== 'host') return error(peer, 'not-host', 'The host starts the race.');
    if (room.phase !== 'lobby') return error(peer, 'wrong-phase', 'The race has already started.');
    if (room.players.length < 2 || room.players.some(({ ready }) => !ready)) {
      return error(peer, 'not-ready', 'At least two drivers must join, and everyone must be ready.');
    }

    const grid = room.players.map(({ slot }) => slot);
    for (let index = grid.length - 1; index > 0; index--) {
      const other = randomGridIndex(index + 1);
      [grid[index], grid[other]] = [grid[other], grid[index]];
    }
    room.grid = grid;
    room.contacts.clear();
    room.phase = 'countdown';
    room.startAt = now() + countdownMs;
    setRoomTimer(room, countdownMs, () => beginRace(room));
    update(room);
  }

  function rematch(peer: Peer, room: Room, player: Player): void {
    if (player.slot !== 'host') return error(peer, 'not-host', 'The host can restart the race.');
    if (room.phase === 'lobby') return error(peer, 'wrong-phase', 'The starting grid is already open.');

    room.round++;
    room.phase = 'lobby';
    room.grid = [];
    room.startAt = null;
    room.results = [];
    room.contacts.clear();
    for (const driver of room.players) {
      driver.ready = false;
      driver.lastPoseSequence = -1;
      driver.completedLaps = 0;
    }
    expireAfter(room, LOBBY_TIMEOUT_MS);
    update(room);
  }

  function receive(peer: Peer, raw: unknown): void {
    if (!peers.has(peer)) return;
    const time = now();
    if (time - peer.rateWindowStart >= 1_000) {
      peer.rateWindowStart = time;
      peer.messagesInWindow = 0;
    }
    if (++peer.messagesInWindow > MAX_MESSAGES_PER_SECOND || (typeof raw === 'string' && raw.length > MAX_ROOM_MESSAGE_SIZE)) {
      disconnect(peer);
      peer.transport.close();
      return;
    }

    const message = typeof raw === 'string' ? parseClientMessage(raw) : null;
    if (!message) return error(peer, 'bad-message', 'The room message was invalid.');
    if (message.type === 'ping') return send(peer, { type: 'pong', sentAt: message.sentAt, serverNow: time });
    if (message.type === 'leave') {
      leave(peer);
      return send(peer, { type: 'left' });
    }
    if (message.type === 'create' || message.type === 'join') {
      if (peer.member) return error(peer, 'already-joined', 'Leave your current room first.');
      if (message.laps !== PRIVATE_RACE_LAPS || message.randomizedGrid !== true) {
        return error(peer, 'room-unavailable', 'Refresh the game to use the current private race rules.');
      }
      if (message.type === 'create') return create(peer, message.course, message.kart, message.name);
      const room = rooms.get(message.roomCode);
      if (!room) return error(peer, 'room-not-found', 'This room no longer exists.');
      if (room.phase !== 'lobby') return error(peer, 'room-unavailable', 'This race has already started.');
      const slot = PLAYER_SLOTS.find((candidate) => room.players.every((player) => player.slot !== candidate));
      if (!slot) return error(peer, 'room-full', 'All seats are taken.');
      return join(peer, room, slot, message.kart, message.name);
    }

    if (!peer.member) return error(peer, 'not-in-room', 'Join a room first.');
    const { room, player } = peer.member;
    const round = message.round ?? 1;
    if (round !== room.round) return;
    if (room.phase === 'countdown' && room.startAt !== null && time >= room.startAt) {
      beginRace(room);
      if (peer.member?.room !== room || round !== room.round) return;
    }
    switch (message.type) {
      case 'ready':
      case 'kart':
        if (room.phase !== 'lobby') return error(peer, 'wrong-phase', 'The race has already started.');
        if (message.type === 'ready') {
          if (player.ready === message.ready) return;
          player.ready = message.ready;
        } else {
          if (player.kart === message.kart) return;
          player.kart = message.kart;
          player.ready = false;
        }
        return update(room);
      case 'start':
        return start(peer, room, player);
      case 'rematch':
        return rematch(peer, room, player);
      case 'pose': {
        if (room.phase !== 'countdown' && room.phase !== 'racing') return;
        if (message.seq <= player.lastPoseSequence) return;
        player.lastPoseSequence = message.seq;
        if (room.phase === 'racing' && message.round !== undefined && !hasFinished(room, player.slot)) {
          for (const hit of room.contacts.update(player.slot, message.pose, time, player.kart)) {
            for (const { slot, ...effect } of [hit.a, hit.b]) {
              const recipient = room.players.find((driver) => driver.slot === slot);
              if (round === room.round && recipient?.peer.member?.room === room) {
                send(recipient.peer, { type: 'contact', round, effect, impactSpeed: hit.impactSpeed });
              }
            }
          }
        }
        const pose = { type: 'pose', slot: player.slot, seq: message.seq, pose: message.pose, round } as const;
        for (const opponent of room.players) {
          if (round !== room.round) return;
          if (opponent !== player && opponent.peer.member?.room === room) send(opponent.peer, pose);
        }
        return;
      }
      case 'finish': // Older clients reported the first lap as a race finish.
        return;
      case 'lap':
        if (room.phase !== 'racing' || room.startAt === null) return;
        if (message.completedLaps !== player.completedLaps + 1) return;
        player.completedLaps = message.completedLaps;
        if (player.completedLaps < PRIVATE_RACE_LAPS) return update(room);
        room.contacts.remove(player.slot);
        room.results.push({ slot: player.slot, place: RACE_PLACES[room.results.length], timeMs: Math.max(0, time - room.startAt) });
        return updateStandings(room);
    }
  }

  return {
    connect(transport) {
      if (disposed || peers.size >= maxConnections) return null;
      const peer: Peer = { transport, member: null, rateWindowStart: now(), messagesInWindow: 0 };
      peers.add(peer);
      return { receive: (raw) => receive(peer, raw), disconnect: () => disconnect(peer) };
    },
    dispose() {
      disposed = true;
      for (const room of rooms.values()) closeRoom(room);
      peers.clear();
    },
  };
}
