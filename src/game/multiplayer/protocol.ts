import type { KartContactEffect } from './KartContacts.ts';
import { KART_ROSTER, type KartId } from '../racing/KartRoster.ts';

export const ROOM_CODE_PATTERN = /^[A-Za-z0-9_-]{12}$/;
export const ROOM_SOCKET_PATH = '/ws';
export const MAX_ROOM_MESSAGE_SIZE = 2_048;
export const PLAYER_SLOTS = ['host', 'guest', 'guest2', 'guest3'] as const;
export const MAX_PLAYERS = PLAYER_SLOTS.length;
export const RACE_PLACES = [1, 2, 3, 4] as const;
export const MAX_PLAYER_NAME_LENGTH = 20;
export const MAX_ROOM_DEPARTURES = 4;
export const PRIVATE_RACE_LAPS = 3;

export type CourseId = 'forest' | 'speedway' | 'coast';
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];

export type KartPose = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  steer: number;
  sampleTime: number;
};

export type RoomIdentity = { slot: PlayerSlot; kart: KartId; name?: string };
export type RoomPlayer = RoomIdentity & { ready: boolean; completedLaps?: number };
export type RaceResult = { slot: PlayerSlot; place: (typeof RACE_PLACES)[number]; timeMs: number };

export type RoomSnapshot = {
  code: string;
  course: CourseId;
  laps?: number;
  randomizedGrid?: boolean;
  /** Driver identities in physical starting order, indexed by PLAYER_SLOTS. */
  grid?: PlayerSlot[];
  round: number;
  phase: 'lobby' | 'countdown' | 'racing' | 'finished';
  players: RoomPlayer[];
  departures: RoomIdentity[];
  startAt: number | null;
  serverNow: number;
  results: RaceResult[];
};

export type ClientMessage =
  | { type: 'create'; course: CourseId; kart: KartId; name?: string; laps?: number; randomizedGrid?: boolean }
  | { type: 'join'; roomCode: string; kart: KartId; name?: string; laps?: number; randomizedGrid?: boolean }
  | { type: 'ready'; ready: boolean; round?: number }
  | { type: 'kart'; kart: KartId; round?: number }
  | { type: 'start'; round?: number }
  | { type: 'pose'; seq: number; pose: KartPose; round?: number }
  | { type: 'lap'; completedLaps: number; round: number }
  | { type: 'finish'; round?: number }
  | { type: 'rematch'; round: number }
  | { type: 'leave' }
  | { type: 'ping'; sentAt: number };

export type RoomCloseReason = 'host-left' | 'opponent-left' | 'expired';
const ROOM_ERROR_CODES = [
  'bad-message', 'already-joined', 'room-not-found', 'room-full', 'room-unavailable',
  'not-in-room', 'not-host', 'not-ready', 'wrong-phase', 'server-full',
] as const;
export type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];

export type ServerMessage =
  | { type: 'joined'; slot: PlayerSlot; room: RoomSnapshot }
  | { type: 'room'; room: RoomSnapshot }
  | { type: 'pose'; slot: PlayerSlot; seq: number; pose: KartPose; round: number }
  | { type: 'contact'; round: number; effect: KartContactEffect; impactSpeed: number }
  | { type: 'pong'; sentAt: number; serverNow: number }
  | { type: 'left' }
  | { type: 'closed'; reason: RoomCloseReason }
  | { type: 'error'; code: RoomErrorCode; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isKartId(kart: unknown): kart is KartId {
  return KART_ROSTER.some(({ id }) => id === kart);
}

function isCourse(value: unknown): value is CourseId {
  return value === 'forest' || value === 'speedway' || value === 'coast';
}

function isLapCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= PRIVATE_RACE_LAPS;
}

function within(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Math.abs(value) <= limit;
}

function parsePose(value: unknown): KartPose | null {
  if (!isRecord(value)) return null;
  const { x, y, z, yaw, steer, sampleTime } = value;
  if (!within(x, 10_000) || !within(y, 10_000) || !within(z, 10_000) || !within(yaw, 10_000) || !within(steer, 1) || !isTime(sampleTime)) return null;
  return { x, y, z, yaw, steer, sampleTime };
}

function parseRecord(raw: string): Record<string, unknown> | null {
  if (raw.length > MAX_ROOM_MESSAGE_SIZE) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return isRecord(value) ? value : null;
}

export function normalizePlayerName(name: string): string {
  return Array.from(name.trim()).slice(0, MAX_PLAYER_NAME_LENGTH).join('').trimEnd();
}

export function parseClientMessage(raw: string): ClientMessage | null {
  const value = parseRecord(raw);
  if (!value) return null;

  const { type, kart, course, roomCode, ready, seq, sentAt, name, round, laps, completedLaps, randomizedGrid } = value;
  if (round !== undefined && !isRound(round)) return null;
  const scope = round === undefined ? {} : { round };
  switch (type) {
    case 'create':
    case 'join': {
      if (!isKartId(kart) || (name !== undefined && typeof name !== 'string') || (laps !== undefined && !isRound(laps)) ||
        (randomizedGrid !== undefined && typeof randomizedGrid !== 'boolean')) return null;
      const selectedName = typeof name === 'string' ? normalizePlayerName(name) : '';
      const identity = {
        kart,
        ...(selectedName ? { name: selectedName } : {}),
        ...(laps === undefined ? {} : { laps }),
        ...(randomizedGrid === undefined ? {} : { randomizedGrid }),
      };
      if (type === 'create') return isCourse(course) ? { type, course, ...identity } : null;
      return typeof roomCode === 'string' && ROOM_CODE_PATTERN.test(roomCode) ? { type, roomCode, ...identity } : null;
    }
    case 'ready':
      return typeof ready === 'boolean' ? { type, ready, ...scope } : null;
    case 'kart':
      return isKartId(kart) ? { type, kart, ...scope } : null;
    case 'pose': {
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null;
      const pose = parsePose(value.pose);
      return pose ? { type, seq, pose, ...scope } : null;
    }
    case 'ping':
      return within(sentAt, Number.MAX_SAFE_INTEGER) && sentAt >= 0 ? { type, sentAt } : null;
    case 'lap':
      return round !== undefined && isLapCount(completedLaps) && completedLaps > 0 ? { type, completedLaps, round } : null;
    case 'start':
    case 'finish':
      return { type, ...scope };
    case 'rematch':
      return round === undefined ? null : { type, round };
    case 'leave':
      return { type };
    default:
      return null;
  }
}

function isSlot(value: unknown): value is PlayerSlot {
  return PLAYER_SLOTS.some((slot) => slot === value);
}

function isTime(value: unknown): value is number {
  return within(value, Number.MAX_SAFE_INTEGER) && value >= 0;
}

function isRound(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isRoomIdentity(value: unknown): value is RoomIdentity {
  return isRecord(value) && isSlot(value.slot) && isKartId(value.kart) &&
    (value.name === undefined || (typeof value.name === 'string' && value.name.length > 0 && normalizePlayerName(value.name) === value.name));
}

function isRoomPlayer(value: unknown): value is RoomPlayer {
  return isRecord(value) && typeof value.ready === 'boolean' &&
    (value.completedLaps === undefined || isLapCount(value.completedLaps)) && isRoomIdentity(value);
}

function isGrid(value: unknown, players: RoomPlayer[], phase: RoomSnapshot['phase']): value is PlayerSlot[] {
  if (!Array.isArray(value)) return false;
  if (phase === 'lobby') return value.length === 0;
  return value.length >= 2 && value.length <= MAX_PLAYERS && value.every(isSlot) &&
    new Set(value).size === value.length && players.every(({ slot }) => value.includes(slot));
}

function isRoom(value: unknown): value is RoomSnapshot {
  if (!isRecord(value)) return false;
  const { code, course, round, laps, randomizedGrid, grid, phase, players, departures, startAt, serverNow, results } = value;
  return typeof code === 'string' && ROOM_CODE_PATTERN.test(code) &&
    isCourse(course) &&
    (laps === undefined || isRound(laps)) &&
    isRound(round) &&
    (phase === 'lobby' || phase === 'countdown' || phase === 'racing' || phase === 'finished') &&
    Array.isArray(players) && players.length >= 1 && players.length <= MAX_PLAYERS &&
    players.every(isRoomPlayer) &&
    new Set(players.map(({ slot }) => slot)).size === players.length &&
    (randomizedGrid === undefined || typeof randomizedGrid === 'boolean') &&
    ((randomizedGrid !== true && grid === undefined) || isGrid(grid, players, phase)) &&
    Array.isArray(departures) && departures.length <= MAX_ROOM_DEPARTURES && departures.every(isRoomIdentity) &&
    (startAt === null || isTime(startAt)) && isTime(serverNow) &&
    Array.isArray(results) && results.length <= MAX_PLAYERS &&
    results.every((result, index) => isRecord(result) && isSlot(result.slot) && result.place === RACE_PLACES[index] && isTime(result.timeMs)) &&
    new Set(results.map(({ slot }) => slot)).size === results.length;
}

function parseRoom(value: unknown): RoomSnapshot | null {
  // An older relay sends no round field and only supports the first race.
  const snapshot = isRecord(value) && value.round === undefined ? { ...value, round: 1 } : value;
  return isRoom(snapshot) ? snapshot : null;
}

export function parseServerMessage(raw: string): ServerMessage | null {
  const value = parseRecord(raw);
  if (!value) return null;

  const { type, slot, room, seq, sentAt, serverNow, reason, code, message, round } = value;
  switch (type) {
    case 'joined': {
      const snapshot = parseRoom(room);
      return isSlot(slot) && snapshot?.players.some((player) => player.slot === slot) ? { type, slot, room: snapshot } : null;
    }
    case 'room': {
      const snapshot = parseRoom(room);
      return snapshot ? { type, room: snapshot } : null;
    }
    case 'pose': {
      const pose = parsePose(value.pose);
      const poseRound = round === undefined ? 1 : round;
      return isSlot(slot) && isRound(poseRound) && typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0 && pose
        ? { type, slot, seq, pose, round: poseRound } : null;
    }
    case 'contact': {
      const { effect, impactSpeed } = value;
      if (!isRound(round) || !within(impactSpeed, 300) || impactSpeed < 0 || !isRecord(effect)) return null;
      const { deltaVx, deltaVz, yawImpulse, separationX, separationZ } = effect;
      if (!within(deltaVx, 200) || !within(deltaVz, 200) || !within(yawImpulse, 20) ||
        !within(separationX, 10) || !within(separationZ, 10)) return null;
      return { type, round, impactSpeed, effect: { deltaVx, deltaVz, yawImpulse, separationX, separationZ } };
    }
    case 'pong':
      return isTime(sentAt) && isTime(serverNow) ? { type, sentAt, serverNow } : null;
    case 'left':
      return { type };
    case 'closed':
      return reason === 'host-left' || reason === 'opponent-left' || reason === 'expired' ? { type, reason } : null;
    case 'error': {
      const errorCode = ROOM_ERROR_CODES.find(candidate => candidate === code);
      return errorCode && typeof message === 'string' ? { type, code: errorCode, message } : null;
    }
    default:
      return null;
  }
}
