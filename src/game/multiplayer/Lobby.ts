import { KART_ROSTER, type KartId } from '../racing/KartRoster';
import { parseServerMessage, ROOM_CODE_PATTERN, type ClientMessage, type CourseId, type KartPose, type PlayerSlot, type RoomSnapshot, type ServerMessage } from './protocol';

interface RaceControls {
  app: HTMLElement;
  course: CourseId;
  customMap: boolean;
  getKart(): KartId;
  begin(options: { slot: 0 | 1; opponentKart: KartId; startsAt: number }): void;
  remotePose(pose: KartPose): void;
  rivalFinished(): void;
  stopRace(): void;
  returnToGarage(): void;
}

type InitialMessage = Extract<ClientMessage, { type: 'create' | 'join' }>;
type Connection = { send(message: ClientMessage): void; close(): void };

function connectSocket(endpoint: string, initial: InitialMessage, receive: (message: ServerMessage) => void, lost: (reason: string) => void): Connection {
  const url = new URL(endpoint, location.href);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol === 'http:') url.protocol = 'ws:';
  const socket = new WebSocket(url);
  socket.onopen = () => socket.send(JSON.stringify(initial));
  socket.onmessage = ({ data }) => {
    const message = typeof data === 'string' ? parseServerMessage(data) : null;
    if (message) receive(message);
    else lost('The race server sent an unreadable update.');
  };
  socket.onclose = () => lost('Connection to the race server was lost.');
  socket.onerror = () => lost('Could not reach the race server.');
  return {
    send(message) {
      if (socket.readyState === WebSocket.OPEN && (message.type !== 'pose' || socket.bufferedAmount < 8192)) socket.send(JSON.stringify(message));
    },
    close() {
      socket.onclose = socket.onmessage = socket.onerror = socket.onopen = null;
      socket.close();
    },
  };
}

export function mountRaceLobby(controls: RaceControls) {
  const shell = controls.app.querySelector<HTMLElement>('.game-shell')!;
  const garage = shell.querySelector<HTMLElement>('#overlay')!;
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'garage-action race-friend';
  garage.querySelector('.overlay-actions')!.append(entry);

  const panel = document.createElement('section');
  panel.className = 'overlay race-lobby';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'room-title');
  panel.innerHTML = `
    <div class="overlay-card">
      <p class="eyebrow">PRIVATE RACE · ONE LAP</p>
      <h2 id="room-title" tabindex="-1">Starting grid</h2>
      <p class="room-status" role="status"></p>
      <ol class="room-drivers" aria-label="Racers"></ol>
      <div class="room-invite" hidden>
        <label for="room-link">Invite link</label>
        <div><input id="room-link" readonly spellcheck="false"><button class="garage-action" type="button" data-room="copy">Copy link</button></div>
      </div>
      <div class="overlay-actions">
        <button type="button" class="primary-action" data-room="ready" hidden>Ready up</button>
        <button type="button" class="primary-action" data-room="start" hidden>Start race</button>
        <button type="button" class="garage-action" data-room="back">Leave room</button>
      </div>
    </div>`;
  shell.append(panel);
  const title = panel.querySelector<HTMLElement>('h2')!;
  const status = panel.querySelector<HTMLElement>('.room-status')!;
  const drivers = panel.querySelector<HTMLOListElement>('ol')!;
  const invite = panel.querySelector<HTMLElement>('.room-invite')!;
  const link = panel.querySelector<HTMLInputElement>('input')!;
  const button = (name: string) => panel.querySelector<HTMLButtonElement>(`[data-room="${name}"]`)!;
  const copy = button('copy'), ready = button('ready'), start = button('start'), back = button('back');
  let invitation = new URL(location.href).searchParams.get('room');
  let available = false, inGarage = true, joinedRace = false, active = false;
  let generation = 0, seq = 0;
  let transport: Connection | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pingInterval: ReturnType<typeof setInterval> | undefined;
  let slot: PlayerSlot | undefined;
  let room: RoomSnapshot | undefined;
  let clockOffset: number | undefined, bestRtt = Infinity;

  function updateEntry() {
    entry.hidden = !inGarage || controls.customMap;
    entry.disabled = !available;
    entry.textContent = invitation !== null ? 'Join private race' : 'Race a friend';
    entry.classList.toggle('invited', invitation !== null);
    garage.classList.toggle('has-invitation', invitation !== null && !controls.customMap && inGarage);
  }
  function showPanel() {
    if (panel.hidden) {
      panel.hidden = false;
      garage.inert = true;
      garage.hidden = true;
      title.focus({ preventScroll: true });
    }
  }
  function closeConnection() {
    generation++;
    clearTimeout(timeout);
    clearInterval(pingInterval);
    transport?.close();
    transport = undefined;
    active = false;
  }
  function showEnd(heading: string, message: string, keepDrivers = false) {
    // Keep the host connection alive until its final standings reach the guest.
    if (keepDrivers) clearInterval(pingInterval);
    else closeConnection();
    if (joinedRace) controls.stopRace();
    showPanel();
    title.textContent = heading;
    status.textContent = message;
    ready.hidden = start.hidden = invite.hidden = true;
    if (!keepDrivers) drivers.replaceChildren();
    back.textContent = 'Back to garage';
    back.focus({ preventScroll: true });
  }
  function leave() {
    transport?.send({ type: 'leave' });
    closeConnection();
    room = undefined; slot = undefined; joinedRace = false;
    panel.hidden = true; garage.inert = false;
    if (invitation !== null) {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      history.replaceState(history.state, '', url);
      invitation = null;
    }
    controls.returnToGarage();
    updateEntry();
  }
  function drawDrivers(snapshot: RoomSnapshot) {
    const rows = (['host', 'guest'] as const).map((seat) => {
      const player = snapshot.players.find(p => p.slot === seat);
      const result = snapshot.results.find(r => r.slot === seat);
      const li = document.createElement('li');
      const name = document.createElement('strong');
      const state = document.createElement('span');
      name.textContent = player ? (seat === slot ? 'You' : 'Rival') + ' · ' + KART_ROSTER.find(k => k.id === player.kart)?.name : 'Open grid spot';
      state.textContent = result ? `#${result.place} · ${(result.timeMs / 1000).toFixed(2)} s` : player ? (player.ready ? 'Ready' : 'In lobby') : 'Waiting';
      li.classList.toggle('driver-ready', Boolean(result || player?.ready));
      li.append(name, state);
      return li;
    });
    if (snapshot.phase === 'finished' && snapshot.results[0]?.slot === 'guest') rows.reverse();
    drivers.replaceChildren(...rows);
  }
  function render(snapshot: RoomSnapshot) {
    const rivalJustFinished = snapshot.results.some(r => r.slot !== slot) && !room?.results.some(r => r.slot !== slot);
    room = snapshot;
    if (snapshot.course !== controls.course) {
      showEnd('Different circuit', 'Ask the host to copy a fresh invite link for this circuit.');
      return;
    }
    if (snapshot.phase === 'finished') {
      drawDrivers(snapshot);
      showEnd(snapshot.results[0]?.slot === slot ? 'You won!' : 'Race results', 'One lap complete.', true);
      return;
    }
    if (snapshot.phase !== 'lobby') {
      if (joinedRace && rivalJustFinished) controls.rivalFinished();
      const other = snapshot.players.find(p => p.slot !== slot);
      if (!joinedRace && other && snapshot.startAt !== null) {
        const offset = clockOffset ?? (snapshot.serverNow - performance.now());
        joinedRace = true;
        panel.hidden = true;
        garage.inert = false;
        controls.begin({ slot: slot === 'host' ? 0 : 1, opponentKart: other.kart, startsAt: snapshot.startAt - offset });
      }
      return;
    }
    drawDrivers(snapshot);
    const me = snapshot.players.find(p => p.slot === slot);
    const bothReady = snapshot.players.length === 2 && snapshot.players.every(p => p.ready);
    title.textContent = 'Starting grid';
    status.textContent = snapshot.players.length < 2 ? 'Share the link with your friend to fill the second grid spot.' :
      bothReady ? (slot === 'host' ? 'Both racers are ready. Start when you’re set.' : 'Both racers are ready. Waiting for the host to start.') :
      'Both racers must be ready before the host can start.';
    ready.hidden = false;
    ready.disabled = false;
    ready.textContent = me?.ready ? 'Cancel ready' : 'Ready up';
    start.hidden = slot !== 'host' || !bothReady;
    start.disabled = false;
    invite.hidden = slot !== 'host';
    const share = new URL(location.href);
    share.searchParams.set('room', snapshot.code);
    link.value = share.href;
  }
  function receive(msg: ServerMessage) {
    if (msg.type === 'joined') {
      clearTimeout(timeout);
      slot = msg.slot;
      render(msg.room);
      if (!active) return;
      sendPing();
      pingInterval = setInterval(sendPing, 3000);
    } else if (msg.type === 'room' && slot) {
      render(msg.room);
    } else if (msg.type === 'pose' && joinedRace && msg.slot !== slot) {
      controls.remotePose(msg.pose);
    } else if (msg.type === 'pong') {
      const now = performance.now(), rtt = now - msg.sentAt;
      if (rtt >= 0 && rtt < bestRtt) { bestRtt = rtt; clockOffset = msg.serverNow - (msg.sentAt + now) / 2; }
    } else if (msg.type === 'closed') {
      if (room?.phase === 'finished') return;
      showEnd('Room closed', msg.reason === 'expired' ? 'This invite has expired.' : 'Your rival left the room.');
    } else if (msg.type === 'error') {
      if (!slot) showEnd('Couldn’t join the race', msg.message);
      else if (room && !joinedRace) { render(room); status.textContent = msg.message; }
    }
  }
  function sendPing() { transport?.send({ type: 'ping', sentAt: performance.now() }); }
  async function enter() {
    if (!available || active) return;
    active = true;
    const token = ++generation;
    seq = 0; bestRtt = Infinity; clockOffset = undefined;
    showPanel();
    title.textContent = invitation === null ? 'Creating room' : 'Joining race';
    status.textContent = 'Connecting to the starting grid…';
    invite.hidden = ready.hidden = start.hidden = true;
    back.textContent = 'Leave room';
    copy.textContent = 'Copy link';
    drivers.replaceChildren();
    if (invitation !== null && !ROOM_CODE_PATTERN.test(invitation)) {
      showEnd('Invalid invite', 'Ask your friend to copy the full invite link.');
      return;
    }
    const initial: InitialMessage = invitation === null ? { type: 'create', course: controls.course, kart: controls.getKart() } :
      { type: 'join', roomCode: invitation, kart: controls.getKart() };
    const handle = (msg: ServerMessage) => { if (token === generation) receive(msg); };
    const lost = (reason: string) => { if (token === generation && room?.phase !== 'finished') showEnd('Connection closed', reason); };
    timeout = setTimeout(() => lost('The room did not answer. Check your connection and ask the host for a fresh invite.'), 25000);
    try {
      const endpoint = process.env.NEXT_PUBLIC_RACE_SERVER;
      if (endpoint) transport = connectSocket(endpoint, initial, handle, lost);
      else {
        const { openPeerTransport } = await import('./PeerTransport');
        if (token !== generation) return;
        const connection = openPeerTransport(initial, handle, lost);
        if (token === generation) transport = connection;
        else connection.close();
      }
    } catch { lost('Could not open the multiplayer connection.'); }
  }

  entry.onclick = () => void enter();
  ready.onclick = () => {
    ready.disabled = true;
    transport?.send({ type: 'ready', ready: !room?.players.find(p => p.slot === slot)?.ready });
  };
  start.onclick = () => { start.disabled = true; transport?.send({ type: 'start' }); };
  back.onclick = leave;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(link.value); copy.textContent = 'Copied'; }
    catch { link.focus(); link.select(); status.textContent = 'Copy the selected link and send it to your friend.'; }
  };
  updateEntry();
  return {
    sendPose(pose: KartPose) { if (joinedRace) transport?.send({ type: 'pose', seq: seq++, pose }); },
    complete() { if (joinedRace) transport?.send({ type: 'finish' }); },
    leave,
    setAvailable(value: boolean) { available = value; updateEntry(); },
    setGarage(value: boolean) { inGarage = value; updateEntry(); },
    dispose() { closeConnection(); entry.remove(); panel.remove(); },
  };
}
