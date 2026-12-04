import { KART_ROSTER, type KartId } from '../racing/KartRoster';
import type { KartContactEffect } from './KartContacts';
import { MAX_PLAYERS, MAX_PLAYER_NAME_LENGTH, PLAYER_SLOTS, PRIVATE_RACE_LAPS, parseServerMessage, ROOM_CODE_PATTERN, type ClientMessage, type CourseId, type KartPose, type PlayerSlot, type RoomIdentity, type RoomSnapshot, type ServerMessage } from './protocol';

export type OnlineRaceStart = {
  slot: PlayerSlot;
  name?: string;
  gridSlot: PlayerSlot;
  opponents: (RoomIdentity & { gridSlot: PlayerSlot })[];
  startsAt: number;
};

interface RaceControls {
  app: HTMLElement;
  course: CourseId;
  customMap: boolean;
  getKart(): KartId;
  begin(options: OnlineRaceStart): void;
  kartContact(effect: KartContactEffect, impactSpeed: number): void;
  remotePose(slot: PlayerSlot, pose: KartPose): void;
  removeRival(slot: PlayerSlot): void;
  rivalFinished(slot: PlayerSlot): void;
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
  const actions = garage.querySelector('.overlay-actions')!;
  const rejoin = document.createElement('a');
  rejoin.className = 'garage-action';
  rejoin.textContent = 'Rejoin previous room';
  rejoin.hidden = true;
  actions.append(entry, rejoin);
  const nameLabel = document.createElement('label');
  nameLabel.className = 'driver-name';
  nameLabel.textContent = 'Multiplayer name';
  const nameInput = document.createElement('input');
  nameInput.maxLength = MAX_PLAYER_NAME_LENGTH;
  nameInput.placeholder = 'Optional';
  nameInput.setAttribute('autocomplete', 'nickname');
  const nameKey = 'pine-circuit.driverName';
  try { nameInput.value = localStorage.getItem(nameKey) ?? ''; } catch { /* Optional preference. */ }
  nameLabel.append(nameInput);
  actions.before(nameLabel);
  const monitor = document.createElement('aside');
  monitor.className = 'room-monitor';
  monitor.hidden = true;
  monitor.innerHTML = `<button class="garage-action" type="button" aria-expanded="false" aria-controls="race-room-members">Room</button>
    <div id="race-room-members" hidden><h3>Current room</h3><ol class="room-drivers" aria-label="Connected drivers"></ol><p class="room-history"></p>
      <button class="garage-action" type="button" data-room="restart" hidden>Restart race</button><p class="room-history" data-restart-status role="status"></p>
    </div>`;
  shell.append(monitor);
  const monitorButton = monitor.querySelector('button')!;
  const monitorBody = monitor.querySelector('div')!;
  const restart = monitor.querySelector<HTMLButtonElement>('[data-room="restart"]')!;
  const restartStatus = monitor.querySelector<HTMLElement>('[data-restart-status]')!;
  monitorButton.onclick = () => {
    monitorBody.hidden = !monitorBody.hidden;
    monitorButton.setAttribute('aria-expanded', String(!monitorBody.hidden));
    if (monitorBody.hidden) shell.querySelector<HTMLElement>('#scene')?.focus({ preventScroll: true });
  };

  const panel = document.createElement('section');
  panel.className = 'overlay race-lobby';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'room-title');
  panel.innerHTML = `
    <div class="overlay-card">
      <p class="eyebrow">PRIVATE RACE · ${PRIVATE_RACE_LAPS} LAPS</p>
      <h2 id="room-title" tabindex="-1">Starting grid</h2>
      <p class="room-status" role="status"></p>
      <ol class="room-drivers" aria-label="Racers"></ol>
      <p class="room-history" role="status"></p>
      <div class="room-invite" hidden>
        <label for="room-link">Invite link</label>
        <div><input id="room-link" readonly spellcheck="false"><button class="garage-action" type="button" data-room="copy">Copy link</button></div>
      </div>
      <div class="overlay-actions">
        <button type="button" class="primary-action" data-room="ready" hidden>Ready up</button>
        <button type="button" class="primary-action" data-room="start" hidden>Start race</button>
        <button type="button" class="primary-action" data-room="again" hidden>Race again</button>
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
  const copy = button('copy'), ready = button('ready'), start = button('start'), again = button('again'), back = button('back');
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
    entry.hidden = nameLabel.hidden = !inGarage || controls.customMap;
    rejoin.hidden = entry.hidden || !rejoin.hasAttribute('href') || invitation !== null;
    entry.disabled = !available;
    entry.textContent = invitation !== null ? 'Join private race' : 'Race with friends';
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
  function hideMonitor() {
    monitor.hidden = monitorBody.hidden = true;
    monitorButton.setAttribute('aria-expanded', 'false');
  }
  function closeConnection() {
    generation++;
    clearTimeout(timeout);
    clearInterval(pingInterval);
    transport?.close();
    transport = undefined;
    active = false;
    hideMonitor();
  }
  function showEnd(heading: string, message: string, keepDrivers = false) {
    if (keepDrivers) hideMonitor();
    else closeConnection();
    if (joinedRace) controls.stopRace();
    joinedRace = false;
    showPanel();
    title.textContent = heading;
    status.textContent = message;
    ready.hidden = start.hidden = invite.hidden = true;
    again.hidden = !keepDrivers || !active || slot !== 'host';
    if (!keepDrivers) {
      drivers.replaceChildren();
      panel.querySelector<HTMLElement>('.room-history')!.textContent = '';
    }
    back.textContent = 'Back to garage';
    (again.hidden ? back : again).focus({ preventScroll: true });
  }
  function showClosed(heading: string, message: string) {
    if (room?.phase === 'finished') {
      closeConnection();
      again.hidden = true;
      status.textContent = message;
      back.focus({ preventScroll: true });
    } else {
      showEnd(heading, message);
    }
  }
  function leave() {
    if (active && slot && slot !== 'host' && room?.phase === 'lobby') rejoin.href = location.href;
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
  function driverName(driver: RoomIdentity) {
    return driver.name || `Driver ${PLAYER_SLOTS.indexOf(driver.slot) + 1}`;
  }
  function drawDrivers(snapshot: RoomSnapshot, list = drivers) {
    const finished = snapshot.phase === 'finished';
    const seats = finished ? snapshot.results.map(r => r.slot) : snapshot.players.map(p => p.slot);
    const rows = seats.flatMap(seat => {
      const current = snapshot.players.find(p => p.slot === seat);
      const driver = current ?? snapshot.departures.slice().reverse().find(p => p.slot === seat);
      if (!driver) return [];
      const result = snapshot.results.find(r => r.slot === seat);
      const li = document.createElement('li');
      const name = document.createElement('strong');
      const state = document.createElement('span');
      const label = seat === slot ? (driver.name ? driver.name + ' (you)' : 'You') : driverName(driver);
      name.textContent = label + ' · ' + KART_ROSTER.find(k => k.id === driver.kart)?.name;
      state.textContent = result ? `#${result.place} · ${(result.timeMs / 1000).toFixed(2)} s` :
        snapshot.phase !== 'lobby' ? `Lap ${Math.min((current?.completedLaps ?? 0) + 1, PRIVATE_RACE_LAPS)} / ${PRIVATE_RACE_LAPS}` : current?.ready ? 'Ready' : 'In lobby';
      li.classList.toggle('driver-ready', Boolean(result || current?.ready));
      li.append(name, state);
      return [li];
    });
    list.replaceChildren(...rows);
    const history = list.parentElement!.querySelector<HTMLElement>('.room-history')!;
    history.textContent = snapshot.departures.length ? 'Recently left · ' + snapshot.departures.map(driverName).join(', ') : '';
  }
  function render(snapshot: RoomSnapshot) {
    const previous = room;
    if (previous && snapshot.round < previous.round) return;
    const newRound = snapshot.round !== previous?.round;
    room = snapshot;
    const grid = snapshot.grid;
    if (snapshot.laps !== PRIVATE_RACE_LAPS || snapshot.randomizedGrid !== true || !grid) {
      showEnd('Different race version', 'Refresh the game and ask the host to refresh before sharing a new invite.');
      return;
    }
    if (snapshot.course !== controls.course) {
      showEnd('Different circuit', 'Ask the host to copy a fresh invite link for this circuit.');
      return;
    }
    if (newRound) {
      if (joinedRace) controls.stopRace();
      joinedRace = false;
      seq = 0;
      again.disabled = restart.disabled = false;
      restartStatus.textContent = '';
    }
    if (snapshot.phase === 'finished') {
      drawDrivers(snapshot);
      if (newRound || previous?.phase !== 'finished') {
        showEnd(snapshot.results[0]?.slot === slot ? 'You won!' : 'Race results', `${PRIVATE_RACE_LAPS} laps complete.`, true);
      }
      return;
    }
    if (snapshot.phase !== 'lobby') {
      if (joinedRace && previous) {
        for (const former of previous.players) {
          if (former.slot !== slot && !snapshot.players.some(p => p.slot === former.slot)) controls.removeRival(former.slot);
        }
        for (const result of snapshot.results) {
          if (result.slot !== slot && !previous.results.some(r => r.slot === result.slot)) controls.rivalFinished(result.slot);
        }
      }
      if (!joinedRace && slot && snapshot.startAt !== null) {
        const lineup = snapshot.players.map((player) => ({ ...player, gridSlot: PLAYER_SLOTS[grid.indexOf(player.slot)] }));
        const local = lineup.find((player) => player.slot === slot);
        if (!local || lineup.some((player) => !player.gridSlot)) {
          showEnd('Starting grid unavailable', 'Ask the host to start a new round.');
          return;
        }
        const offset = clockOffset ?? (snapshot.serverNow - performance.now());
        joinedRace = true;
        panel.hidden = true;
        garage.inert = false;
        controls.begin({ slot, name: local.name, gridSlot: local.gridSlot, opponents: lineup.filter((player) => player !== local), startsAt: snapshot.startAt - offset });
      }
      monitor.hidden = false;
      restart.hidden = slot !== 'host';
      monitorButton.textContent = `Room · ${snapshot.players.length}/${MAX_PLAYERS}`;
      drawDrivers(snapshot, monitor.querySelector('ol')!);
      return;
    }
    hideMonitor();
    showPanel();
    again.hidden = true;
    back.textContent = 'Leave room';
    drawDrivers(snapshot);
    const me = snapshot.players.find(p => p.slot === slot);
    const allReady = snapshot.players.length >= 2 && snapshot.players.every(p => p.ready);
    title.textContent = `Starting grid · ${snapshot.players.length}/${MAX_PLAYERS}`;
    status.textContent = snapshot.players.length < 2 ? 'Share this link with up to three friends.' :
      allReady ? (slot === 'host' ? 'Everyone is ready. Start when you’re set.' : 'Everyone is ready. Waiting for the host to start.') :
      'Ready up when you’re set. The host can start once everyone is ready.';
    ready.hidden = false;
    ready.disabled = false;
    ready.textContent = me?.ready ? 'Cancel ready' : 'Ready up';
    start.hidden = slot !== 'host' || !allReady;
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
    } else if (msg.type === 'pose' && joinedRace && msg.round === room?.round && msg.slot !== slot) {
      controls.remotePose(msg.slot, msg.pose);
    } else if (msg.type === 'contact' && joinedRace && msg.round === room?.round) {
      controls.kartContact(msg.effect, msg.impactSpeed);
    } else if (msg.type === 'pong') {
      const now = performance.now(), rtt = now - msg.sentAt;
      if (rtt >= 0 && rtt < bestRtt) { bestRtt = rtt; clockOffset = msg.serverNow - (msg.sentAt + now) / 2; }
    } else if (msg.type === 'closed') {
      const departed = msg.reason === 'host-left' ? room?.players.find(p => p.slot === 'host') : room?.players.find(p => p.slot !== slot);
      const reason = msg.reason === 'expired' ? 'This invite has expired.' : departed ? driverName(departed) + ' left the room.' : 'The room is empty.';
      showClosed('Room closed', reason);
    } else if (msg.type === 'error') {
      if (!slot) showEnd('Couldn’t join the race', msg.message);
      else if (room?.phase === 'lobby' || room?.phase === 'finished') {
        again.disabled = false;
        render(room);
        status.textContent = msg.message;
      } else {
        restart.disabled = false;
        restartStatus.textContent = msg.message;
      }
    }
  }
  function sendPing() { transport?.send({ type: 'ping', sentAt: performance.now() }); }
  async function enter() {
    if (!available || active) return;
    active = true;
    rejoin.removeAttribute('href'); rejoin.hidden = true;
    const token = ++generation;
    seq = 0; bestRtt = Infinity; clockOffset = undefined;
    showPanel();
    title.textContent = invitation === null ? 'Creating room' : 'Joining race';
    status.textContent = 'Connecting to the starting grid…';
    invite.hidden = ready.hidden = start.hidden = again.hidden = true;
    back.textContent = 'Leave room';
    copy.textContent = 'Copy link';
    drivers.replaceChildren();
    panel.querySelector<HTMLElement>('.room-history')!.textContent = '';
    if (invitation !== null && !ROOM_CODE_PATTERN.test(invitation)) {
      showEnd('Invalid invite', 'Ask your friend to copy the full invite link.');
      return;
    }
    const name = nameInput.value.trim();
    try { localStorage.setItem(nameKey, name); } catch { /* Play without browser storage. */ }
    const identity = { ...(name ? { name } : {}), laps: PRIVATE_RACE_LAPS, randomizedGrid: true };
    const initial: InitialMessage = invitation === null ? { type: 'create', course: controls.course, kart: controls.getKart(), ...identity } :
      { type: 'join', roomCode: invitation, kart: controls.getKart(), ...identity };
    const handle = (msg: ServerMessage) => { if (token === generation) receive(msg); };
    const lost = (reason: string) => { if (token === generation) showClosed('Connection closed', reason); };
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
    if (!room) return;
    ready.disabled = true;
    transport?.send({ type: 'ready', ready: !room.players.find(p => p.slot === slot)?.ready, round: room.round });
  };
  start.onclick = () => {
    if (!room) return;
    start.disabled = true;
    transport?.send({ type: 'start', round: room.round });
  };
  const requestRematch = () => {
    if (!active || !room || slot !== 'host' || room.phase === 'lobby') return;
    again.disabled = restart.disabled = true;
    restartStatus.textContent = '';
    transport?.send({ type: 'rematch', round: room.round });
  };
  again.onclick = restart.onclick = requestRematch;
  back.onclick = leave;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(link.value); copy.textContent = 'Copied'; }
    catch { link.focus(); link.select(); status.textContent = 'Copy the selected link and send it to your friend.'; }
  };
  updateEntry();
  return {
    sendPose(pose: KartPose) { if (joinedRace && room) transport?.send({ type: 'pose', seq: seq++, pose, round: room.round }); },
    reportLap(completedLaps: number) { if (joinedRace && room) transport?.send({ type: 'lap', completedLaps, round: room.round }); },
    leave,
    setAvailable(value: boolean) { available = value; updateEntry(); },
    setGarage(value: boolean) { inGarage = value; updateEntry(); },
    dispose() { closeConnection(); entry.remove(); rejoin.remove(); nameLabel.remove(); panel.remove(); monitor.remove(); },
  };
}
