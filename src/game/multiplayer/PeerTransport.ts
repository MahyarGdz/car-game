import { Peer, SerializationType, type DataConnection } from 'peerjs';
import { createRoomAuthority, generateRoomCode, type RoomAuthority, type RoomConnection } from './authority';
import { MAX_PLAYERS, parseClientMessage, parseServerMessage, type ClientMessage, type ServerMessage } from './protocol';

const CHANNEL_LABEL = 'pine-circuit-room-v2';
const CONNECT_TIMEOUT_MS = 18_000;
const HANDSHAKE_TIMEOUT_MS = 12_000;
const CLOSE_TIMEOUT_MS = 1_000;
const MAX_REJECTED_CHANNELS = 2;
const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function peerId(role: 'host' | 'guest', code: string): string {
  // Encode the whole code so consecutive URL-safe punctuation is legal in a PeerJS ID.
  const key = Array.from(code, char => char.charCodeAt(0).toString(16)).join('');
  return `${CHANNEL_LABEL}-${role}-${key}`;
}

function closeAfterSending(channel: DataConnection, done: () => void): void {
  if (!channel.open) {
    channel.close();
    done();
    return;
  }
  const timeout = setTimeout(() => {
    channel.off('close', finish);
    channel.close();
    finish();
  }, CLOSE_TIMEOUT_MS);
  function finish() {
    clearTimeout(timeout);
    done();
  }
  channel.once('close', finish);
  // Give the ordered WebRTC stream a chance to deliver room results and leave messages.
  channel.dataChannel.close();
}

type InitialMessage = Extract<ClientMessage, { type: 'create' | 'join' }>;

export function openPeerTransport(
  initial: InitialMessage,
  receive: (message: ServerMessage) => void,
  lost: (reason: string) => void,
): { send(message: ClientMessage): void; close(): void } {
  const hosting = initial.type === 'create';
  const roomCode = hosting ? generateRoomCode() : initial.roomCode;
  const peer = new Peer(hosting ? peerId('host', roomCode) : peerId('guest', generateRoomCode()), {
    config: { iceServers: STUN_SERVERS },
  });
  const rejected = new Map<DataConnection, () => void>();
  let closed = false;
  let joined = false;
  let channel: DataConnection | undefined;
  const guests = new Map<DataConnection, ReturnType<typeof setTimeout>>();
  let authority: RoomAuthority | undefined;
  let host: RoomConnection | null | undefined;
  const timeout = setTimeout(() => fail('The room did not answer. Check your connection and ask the host for a fresh invite.'), CONNECT_TIMEOUT_MS);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    host?.disconnect();
    authority?.dispose();
    for (const release of rejected.values()) release();
    const active = channel ? [channel] : [...guests.keys()];
    for (const expiry of guests.values()) clearTimeout(expiry);
    guests.clear();
    channel = undefined;
    let pending = active.length;
    if (pending === 0) peer.destroy();
    for (const connection of active) {
      closeAfterSending(connection, () => { if (--pending === 0) peer.destroy(); });
    }
  }

  function fail(reason: string) {
    if (closed) return;
    close();
    lost(reason);
  }

  function deliver(message: ServerMessage) {
    if (closed) return;
    if (message.type === 'joined') {
      clearTimeout(timeout);
      joined = true;
    }
    receive(message);
  }

  function rejectGuest(extra: DataConnection) {
    if (rejected.size >= MAX_REJECTED_CHANNELS) {
      extra.close();
      return;
    }
    const expiry = setTimeout(release, HANDSHAKE_TIMEOUT_MS);
    function release() {
      if (!rejected.delete(extra)) return;
      clearTimeout(expiry);
      extra.close();
    }
    rejected.set(extra, release);
    extra.on('open', () => {
      clearTimeout(expiry);
      extra.send(JSON.stringify({ type: 'error', code: 'room-full', message: 'The starting grid is full.' } satisfies ServerMessage));
      closeAfterSending(extra, release);
    });
    extra.on('close', release);
    extra.on('error', release);
  }

  function acceptGuest(guest: DataConnection) {
    if (!authority || closed || guest.label !== CHANNEL_LABEL || guest.serialization !== SerializationType.None || !guest.reliable) {
      guest.close();
      return;
    }
    if (guests.size >= MAX_PLAYERS - 1) {
      rejectGuest(guest);
      return;
    }

    const roomAuthority = authority;
    let remote: RoomConnection | null = null;
    function release() {
      if (!guests.delete(guest)) return;
      clearTimeout(expiry);
      remote?.disconnect();
      remote = null;
      guest.close();
      if (peer.disconnected && !guests.size) fail('The room lost its connection to the matchmaking service.');
    }
    const expiry = setTimeout(release, HANDSHAKE_TIMEOUT_MS);
    guests.set(guest, expiry);
    guest.on('close', release);
    guest.on('error', release);
    guest.on('data', (data: unknown) => {
      if (closed || !guests.has(guest)) return;
      if (!remote) {
        const request = typeof data === 'string' ? parseClientMessage(data) : null;
        if (request?.type !== 'join' || request.roomCode !== roomCode) {
          release();
          return;
        }
        clearTimeout(expiry);
        remote = roomAuthority.connect({
          send(message) {
            if (guest.open && (message.type !== 'pose' || guest.dataChannel.bufferedAmount < 8192)) guest.send(JSON.stringify(message));
          },
          close: release,
        });
        if (!remote) {
          release();
          return;
        }
      }
      remote.receive(data);
    });
  }

  function joinHost(request: Extract<InitialMessage, { type: 'join' }>) {
    const remote = peer.connect(peerId('host', roomCode), { label: CHANNEL_LABEL, serialization: SerializationType.None, reliable: true });
    if (!remote) return;
    channel = remote;
    remote.on('open', () => remote.send(JSON.stringify(request)));
    remote.on('data', (data: unknown) => {
      const message = typeof data === 'string' ? parseServerMessage(data) : null;
      if (message) deliver(message);
      else fail('The host sent an unreadable room update.');
    });
    remote.on('close', () => fail(joined ? 'Connection to the host was lost.' : 'The host ended the connection before you joined.'));
    remote.on('error', () => fail('Could not establish a connection to the host.'));
  }

  peer.on('connection', acceptGuest);
  peer.on('call', call => call.close());
  peer.on('open', () => {
    if (closed) return;
    if (initial.type === 'join') {
      joinHost(initial);
      return;
    }
    authority = createRoomAuthority({ createRoomCode: () => roomCode, maxRooms: 1, maxConnections: MAX_PLAYERS });
    host = authority.connect({
      // Let the authority finish sending to both players before the host UI can close the room.
      send: message => queueMicrotask(() => deliver(message)),
      close: () => fail('The host room closed unexpectedly.'),
    });
    host?.receive(JSON.stringify(initial));
  });
  peer.on('error', ({ type }) => {
    if (closed) return;
    if (!hosting && type === 'peer-unavailable') {
      close();
      receive({ type: 'error', code: 'room-not-found', message: 'This room no longer exists.' });
    } else if (type === 'browser-incompatible') {
      fail('This browser does not support a direct multiplayer connection.');
    } else if (hosting && (type === 'webrtc' || type === 'peer-unavailable')) {
      // Incoming offers can fail independently of the host's room.
      return;
    } else if (type !== 'network' || (!channel?.open && ![...guests.keys()].some(connection => connection.open))) {
      fail('Could not reach the multiplayer matchmaking service.');
    }
  });
  peer.on('close', () => fail('Connection to the multiplayer matchmaking service was lost.'));

  return {
    send(message) {
      if (closed || !joined) return;
      if (host) host.receive(JSON.stringify(message));
      else if (channel?.open && (message.type !== 'pose' || channel.dataChannel.bufferedAmount < 8192)) channel.send(JSON.stringify(message));
    },
    close,
  };
}
