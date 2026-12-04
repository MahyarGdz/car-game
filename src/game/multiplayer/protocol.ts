import { KART_ROSTER, type KartId } from '../racing/KartRoster.ts';

export const ROOM_CODE_PATTERN = /^[A-Za-z0-9_-]{12}$/;
export const ROOM_SOCKET_PATH = '/ws';
export const MAX_ROOM_MESSAGE_SIZE = 2_048;

export type CourseId = 'forest' | 'speedway';
export type PlayerSlot = 'host' | 'guest';

export type KartPose = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  steer: number;
};

export type RoomPlayer = { slot: PlayerSlot; kart: KartId; ready: boolean };
export type RaceResult = { slot: PlayerSlot; place: 1 | 2; timeMs: number };

export type RoomSnapshot = {
  code: string;
  course: CourseId;
  phase: 'lobby' | 'countdown' | 'racing' | 'finished';
  players: RoomPlayer[];
  startAt: number | null;
  serverNow: number;
  results: RaceResult[];
};

export type ClientMessage =
  | { type: 'create'; course: CourseId; kart: KartId }
  | { type: 'join'; roomCode: string; kart: KartId }
  | { type: 'ready'; ready: boolean }
  | { type: 'kart'; kart: KartId }
  | { type: 'start' }
  | { type: 'pose'; seq: number; pose: KartPose }
  | { type: 'finish' }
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
  | { type: 'pose'; slot: PlayerSlot; seq: number; pose: KartPose }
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

function within(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Math.abs(value) <= limit;
}

function parsePose(value: unknown): KartPose | null {
  if (!isRecord(value)) return null;
  const { x, y, z, yaw, steer } = value;
  if (!within(x, 10_000) || !within(y, 10_000) || !within(z, 10_000) || !within(yaw, 10_000) || !within(steer, 1)) return null;
  return { x, y, z, yaw, steer };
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

export function parseClientMessage(raw: string): ClientMessage | null {
  const value = parseRecord(raw);
  if (!value) return null;

  const { type, kart, course, roomCode, ready, seq, sentAt } = value;
  switch (type) {
    case 'create':
      return (course === 'forest' || course === 'speedway') && isKartId(kart) ? { type, course, kart } : null;
    case 'join':
      return typeof roomCode === 'string' && ROOM_CODE_PATTERN.test(roomCode) && isKartId(kart) ? { type, roomCode, kart } : null;
    case 'ready':
      return typeof ready === 'boolean' ? { type, ready } : null;
    case 'kart':
      return isKartId(kart) ? { type, kart } : null;
    case 'pose': {
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null;
      const pose = parsePose(value.pose);
      return pose ? { type, seq, pose } : null;
    }
    case 'ping':
      return within(sentAt, Number.MAX_SAFE_INTEGER) && sentAt >= 0 ? { type, sentAt } : null;
    case 'start':
    case 'finish':
    case 'leave':
      return { type };
    default:
      return null;
  }
}

function isSlot(value: unknown): value is PlayerSlot {
  return value === 'host' || value === 'guest';
}

function isTime(value: unknown): value is number {
  return within(value, Number.MAX_SAFE_INTEGER) && value >= 0;
}

function isRoom(value: unknown): value is RoomSnapshot {
  if (!isRecord(value)) return false;
  const { code, course, phase, players, startAt, serverNow, results } = value;
  return typeof code === 'string' && ROOM_CODE_PATTERN.test(code) &&
    (course === 'forest' || course === 'speedway') &&
    (phase === 'lobby' || phase === 'countdown' || phase === 'racing' || phase === 'finished') &&
    Array.isArray(players) && players.length <= 2 &&
    players.every(player => isRecord(player) && isSlot(player.slot) && isKartId(player.kart) && typeof player.ready === 'boolean') &&
    (startAt === null || isTime(startAt)) && isTime(serverNow) &&
    Array.isArray(results) && results.length <= 2 &&
    results.every(result => isRecord(result) && isSlot(result.slot) && (result.place === 1 || result.place === 2) && isTime(result.timeMs));
}

export function parseServerMessage(raw: string): ServerMessage | null {
  const value = parseRecord(raw);
  if (!value) return null;

  const { type, slot, room, seq, sentAt, serverNow, reason, code, message } = value;
  switch (type) {
    case 'joined':
      return isSlot(slot) && isRoom(room) ? { type, slot, room } : null;
    case 'room':
      return isRoom(room) ? { type, room } : null;
    case 'pose': {
      const pose = parsePose(value.pose);
      return isSlot(slot) && typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0 && pose ? { type, slot, seq, pose } : null;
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
