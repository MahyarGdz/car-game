import * as THREE from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import {
  MotionType,
  addBroadphaseLayer,
  addObjectLayer,
  box,
  createWorld,
  createWorldSettings,
  enableCollision,
  registerAll,
  rigidBody,
  updateWorld,
  type Listener,
  type World,
} from 'crashcat';
import { GameAudio } from './game/racing/Audio';
import { assetPath } from './game/racing/assetPath';
import { chaseFieldOfView, chaseHeading } from './game/racing/ChaseCamera';
import { DriftMarks } from './game/racing/DriftMarks';
import { createKartModel } from './game/racing/KartModel';
import { DEFAULT_KART_ID, KART_ROSTER, type KartId } from './game/racing/KartRoster';
import { ColorMapGLTFLoader } from './game/racing/Loader';
import { onlineGridPose } from './game/racing/OnlineGrid';
import { createDriverNameplate, driverLabel, removeDriverNameplate } from './game/racing/DriverNameplate';
import { SLOT_COLORS } from './game/racing/GridColors';
import { COAST_CELLS, COAST_TRACK_ID, buildCoastColliders, coastHeight, updateCoastWorld } from './game/racing/CoastCourse';
import { buildCoastScenery } from './game/racing/CoastScenery';
import { buildRoadSigns } from './game/racing/RoadSigns';
import { MiniMap } from './game/racing/MiniMap';
import { REMOTE_STEER_RANGE, RemoteKarts } from './game/racing/RemoteKarts';
import { SmokeTrails } from './game/racing/Particles';
import { buildWallColliders, createSphereBody, raceImpactSpeed } from './game/racing/Physics';
import { buildTrack, computeSpawnPosition, computeTrackBounds, decodeCells, FOREST_COURSE_SCALE, FOREST_ROAD_PROFILE, FOREST_TRACK_ID, ROAD_Y, TRACK_CELLS, SPEEDWAY_CELLS, SPEEDWAY_TRACK_ID, type TrackCell } from './game/racing/Track';
import { TrackPath } from './game/racing/TrackPath';
import { RaceScorer } from './game/racing/Scoring';
import { COAST_MAX_PLAYER_SPEED, DRIFT_TIERS, MAX_PLAYER_SPEED, SPEEDWAY_MAX_PLAYER_SPEED, Vehicle, type DriveInput } from './game/racing/Vehicle';
import { LapTracker, driveFrameSeconds, formatRaceTime } from './game/racing/timing';
import type { KartContactEffect } from './game/multiplayer/KartContacts';
import { mountRaceLobby, type OnlineRaceStart } from './game/multiplayer/Lobby';
import { PLAYER_SLOTS, PRIVATE_RACE_LAPS, type RoomIdentity, type KartPose, type PlayerSlot } from './game/multiplayer/protocol';

type PhysicsWorld = World & { _OL_MOVING: number; _OL_STATIC: number };
type ModelMap = Record<string, THREE.Object3D>;

const modelNames = [
  'track-bump',
  'decoration-empty', 'decoration-forest', 'decoration-tents',
];

const IMPACT_MIN_SPEED = 2.5;
const IMPACT_FULL_SPEED = 24;
const IMPACT_CUE_THRESHOLD = 0.3;
const DRIVE_STEP = 1 / 60;
const SKY_COLOR = 0xa2c8bc;
const KART_STORAGE_KEY = 'pine-circuit.selectedKart';
const SECTIONS_PER_REFILL = 3;
const REFILL_PER_STREAK = 0.12;
const DRIVING_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight']);

function disposeObject(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const renderable = object as THREE.Mesh;
    if (renderable.geometry) geometries.add(renderable.geometry);
    const value = renderable.material;
    const visitMaterial = (material: THREE.Material) => {
      materials.add(material);
      Object.values(material).forEach((property) => { if (property instanceof THREE.Texture) textures.add(property); });
    };
    if (Array.isArray(value)) value.forEach(visitMaterial);
    else if (value) visitMaterial(value);
  });
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

function preferredKart(): KartId {
  try {
    const stored = localStorage.getItem(KART_STORAGE_KEY);
    return KART_ROSTER.find(({ id }) => id === stored)?.id ?? DEFAULT_KART_ID;
  } catch {
    return DEFAULT_KART_ID;
  }
}

export function startPistKajGame(app: HTMLDivElement): () => void {
  let selectedKart = preferredKart();
  const params = new URLSearchParams(location.search);
  const encodedMap = params.get('map');
  const speedway = !encodedMap && params.get('course') === 'speedway';
  const coast = !encodedMap && params.get('course') === 'coast';
  const course = coast ? 'coast' : speedway ? 'speedway' : 'forest';
  const courseTitle = coast ? 'Coastal Pass' : speedway ? 'Pine Speedway' : 'Pine Circuit';
  const courseKicker = coast ? 'COASTAL TIME TRIAL' : speedway ? 'SPEEDWAY TIME TRIAL' : 'FOREST TIME TRIAL';
  app.innerHTML = `
    <main class="game-shell">
      <div id="scene" role="img" tabindex="-1" aria-label="Chase camera following your kart on ${courseTitle}"></div>
      <div class="impact-cue" aria-hidden="true"></div>
      <button id="sound-toggle" type="button" class="sound-toggle garage-action" aria-label="Mute game audio" aria-pressed="false">Sound on</button>
      <header class="hud">
        <div class="race-mark"><strong>${courseTitle}</strong><span>${courseKicker}</span></div>
        <div class="readouts"><div class="readout"><span>LAP</span><strong id="lap">1</strong></div><div class="readout"><span>TIME</span><strong id="race-time">0:00.00</strong></div><div class="readout best-readout"><span>BEST</span><strong id="best-time">0:00.00</strong></div></div>
        <button id="pause" class="icon-button" type="button" aria-label="Pause race">Ⅱ</button>
      </header>
      <aside class="score-card" aria-label="Race score"><span class="score-label">RUN SCORE</span><strong id="score">000000</strong><div class="score-streak" id="score-combo">×1 CLEAN RUN</div><p>PERSONAL BEST <b id="best-score">000000</b></p></aside>
      <p id="race-feedback" class="race-feedback" hidden></p>
      <aside class="track-map" aria-label="Track map" hidden>
        <h2>Track map</h2>
        <canvas id="map-canvas" role="img" aria-label="Course outline and live racer positions"></canvas>
        <div class="map-key"><span class="map-self"><b aria-hidden="true">▲</b> You</span></div>
      </aside>
      <p id="online-countdown" class="online-countdown" role="status" hidden></p>
      <aside class="driver-instruments" aria-label="Vehicle instruments"><div class="speed-readout"><strong id="speed">0</strong><span>km/h</span><div class="gear-readout"><span>GEAR</span><strong id="gear">1</strong></div></div><div class="rev-readout"><span id="rpm">1000</span> RPM <meter id="rev-meter" min="1000" max="6700" value="1000" aria-label="Engine revolutions per minute"></meter></div></aside>
      <aside class="boost-instruments" aria-label="Boost instruments">
        <label for="nitro-meter">NITRO</label><meter id="nitro-meter" min="0" max="1" value="0"></meter>
        <label for="drift-meter" id="drift-status">DRIFT</label><meter id="drift-meter" min="0" max="${DRIFT_TIERS[2]}" value="0" aria-labelledby="drift-status"></meter>
        <p id="boost-feedback" class="boost-feedback" role="status" hidden></p>
      </aside>
      <div id="touch-controls" class="touch-controls" aria-label="Touch driving controls">
        <button type="button" class="boost-control" data-control="drift" aria-label="Hold to drift, release for turbo">DRIFT</button>
        <button type="button" data-control="left" aria-label="Steer left">◀</button>
        <button type="button" data-control="right" aria-label="Steer right">▶</button>
        <button type="button" class="boost-control" data-control="nitro" aria-label="Hold to accelerate with nitro">NITRO</button>
        <button type="button" data-control="brake" aria-label="Brake or reverse">▼</button>
        <button type="button" data-control="accelerate" aria-label="Accelerate">▲</button>
      </div>
      <section id="overlay" class="overlay" data-course="${course}" role="dialog" aria-modal="true" aria-labelledby="overlay-title">
        <div class="overlay-card">
          <p class="eyebrow" id="overlay-kicker">FOREST TIME TRIAL</p>
          <h1 id="overlay-title">Pine <em>Circuit</em></h1>
          <p id="overlay-copy">Find your line through the pines and beat your best lap.</p>
          <fieldset id="kart-picker" class="kart-picker" disabled>
            <legend>Choose a kart</legend>
            <div class="kart-choices">
              ${KART_ROSTER.map(({ id, name, trait }) => `
                <label class="kart-choice" data-kart="${id}">
                  <input type="radio" name="kart" value="${id}" ${id === selectedKart ? 'checked' : ''}>
                  <span class="kart-card"><strong>${name}</strong><span>${trait}</span></span>
                </label>`).join('')}
            </div>
          </fieldset>
          <div class="overlay-actions">
            <button id="primary-action" class="primary-action" type="button" disabled>Loading circuit <span aria-hidden="true">→</span></button>
            <button id="garage-action" class="garage-action" type="button" hidden>End run and change kart</button>
            <nav id="course-links" aria-label="Other circuits"><a id="course-switch" class="garage-action" href="${speedway ? '?' : '?course=speedway'}">${speedway ? 'Forest Circuit' : 'Try Speedway'}</a>
              <a class="garage-action" href="${coast ? '?' : '?course=coast'}">${coast ? 'Forest Circuit' : 'Coastal Pass'}</a></nav>
          </div>
          <p class="controls"><span><kbd>WASD</kbd> / <kbd>↑↓←→</kbd> Drive</span><span><kbd>SPACE</kbd> Drift</span><span><kbd>SHIFT</kbd> Nitro</span><span><kbd>ESC</kbd> Pause</span></p>
          <p id="driving-tip" class="driving-tip">Clean sections refill nitro. Hold Drift while turning, then release when charged to earn a turbo and nitro.</p>
        </div>
      </section>
      <p id="announcer" class="sr-only" role="status" aria-live="polite"></p>
    </main>`;

  const get = <T extends Element>(selector: string): T => {
    const element = app.querySelector<T>(selector);
    if (!element) throw new Error(`Missing game UI element: ${selector}`);
    return element;
  };
  const sceneHost = get<HTMLDivElement>('#scene');
  const impactCue = get<HTMLDivElement>('.impact-cue');
  const overlay = get<HTMLElement>('#overlay');
  const title = get<HTMLElement>('#overlay-title');
  const kicker = get<HTMLElement>('#overlay-kicker');
  const copy = get<HTMLElement>('#overlay-copy');
  const action = get<HTMLButtonElement>('#primary-action');
  const garageAction = get<HTMLButtonElement>('#garage-action');
  const courseSwitch = get<HTMLElement>('#course-links');
  const drivingTip = get<HTMLParagraphElement>('#driving-tip');
  const kartPicker = get<HTMLFieldSetElement>('#kart-picker');
  const pause = get<HTMLButtonElement>('#pause');
  const lap = get<HTMLElement>('#lap');
  const time = get<HTMLElement>('#race-time');
  const best = get<HTMLElement>('#best-time');
  const score = get<HTMLElement>('#score');
  const scoreCombo = get<HTMLElement>('#score-combo');
  const bestScore = get<HTMLElement>('#best-score');
  const feedback = get<HTMLElement>('#race-feedback');
  const onlineCountdown = get<HTMLElement>('#online-countdown');
  const speed = get<HTMLElement>('#speed');
  const gear = get<HTMLElement>('#gear');
  const rpm = get<HTMLElement>('#rpm');
  const revMeter = get<HTMLMeterElement>('#rev-meter');
  const nitroMeter = get<HTMLMeterElement>('#nitro-meter');
  const boostInstruments = get<HTMLElement>('.boost-instruments');
  const boostFeedback = get<HTMLParagraphElement>('#boost-feedback');
  const driftMeter = get<HTMLMeterElement>('#drift-meter');
  const driftStatus = get<HTMLLabelElement>('#drift-status');
  const announcer = get<HTMLElement>('#announcer');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const input = new Set<string>();
  const touchPointers = new Map<number, string>();
  const touchControls = new Set<string>();
  let paused = true;
  let inGarage = true;
  let ready = false;
  let disposed = false;
  let animationFrame = 0;
  let disposeRuntime: (() => void) | null = null;
  let gameAudio: GameAudio | null = null;
  const soundToggle = get<HTMLButtonElement>('#sound-toggle');
  const soundKey = 'pine-circuit.muted';
  let muted = false;
  try { muted = localStorage.getItem(soundKey) === 'true'; } catch { /* Storage is optional. */ }
  const updateSound = () => {
    soundToggle.textContent = muted ? 'Sound off' : 'Sound on';
    soundToggle.setAttribute('aria-pressed', String(muted));
    gameAudio?.setMuted(muted);
  };
  updateSound();
  soundToggle.addEventListener('click', event => {
    muted = !muted;
    try { localStorage.setItem(soundKey, String(muted)); } catch { /* Keep the choice for this session. */ }
    updateSound();
    if (event.detail && !paused) sceneHost.focus({ preventScroll: true });
  }, options);
  let lastFrame: number | null = null;
  document.addEventListener('visibilitychange', () => { lastFrame = null; }, options);
  let resetRun: (() => void) | null = null;
  let updateKart: ((id: KartId) => void) | null = null;
  let probeGrid: LightProbeGridWebGL | null = null;
  let online = false;
  const finishedRivals = new Set<PlayerSlot>();
  let beginOnline: ((race: OnlineRaceStart) => void) | null = null;
  let applyKartContact: ((effect: KartContactEffect, impactSpeed: number) => void) | null = null;
  let applyRemotePose: ((slot: PlayerSlot, pose: KartPose) => void) | null = null;
  let removeRival: ((slot: PlayerSlot) => void) | null = null;
  let clearOnline: (() => void) | null = null;
  const lobby = mountRaceLobby({
    app, course, customMap: Boolean(encodedMap),
    getKart: () => selectedKart,
    begin: race => beginOnline?.(race),
    kartContact: (effect, speed) => applyKartContact?.(effect, speed),
    remotePose: (slot, pose) => applyRemotePose?.(slot, pose),
    removeRival: (slot) => removeRival?.(slot),
    rivalFinished: (slot) => {
      finishedRivals.add(slot);
      if (!paused) {
        const count = finishedRivals.size;
        onlineCountdown.textContent = `${count} RIVAL${count === 1 ? '' : 'S'} FINISHED · COMPLETE YOUR LAP`;
        onlineCountdown.hidden = false;
      }
    },
    stopRace: () => { paused = true; gameAudio?.setPaused(true); onlineCountdown.hidden = true; },
    returnToGarage: () => {
      online = false; paused = true; inGarage = true;
      clearOnline?.(); resetRun?.(); gameAudio?.setPaused(true);
      pause.textContent = 'Ⅱ'; pause.setAttribute('aria-label', 'Pause race');
      setOverlay('intro'); lobby.setGarage(true);
    },
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(coast ? 0xb7e1ef : SKY_COLOR);
  scene.fog = new THREE.Fog(coast ? 0xb7e1ef : SKY_COLOR, coast ? 180 : speedway ? 95 : 65, coast ? 780 : speedway ? 230 : 170);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  sceneHost.append(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(57, 1, 0.1, coast ? 1050 : speedway ? 260 : 185);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const light = new THREE.DirectionalLight(0xffe6bd, 2.8);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.camera.left = -23;
  light.shadow.camera.right = 23;
  light.shadow.camera.top = 23;
  light.shadow.camera.bottom = -23;
  light.shadow.camera.far = 85;
  light.shadow.normalBias = 0.045;
  light.shadow.camera.updateProjectionMatrix();
  scene.add(light, light.target, new THREE.HemisphereLight(0xcbe5ff, 0x617141, 2.1));

  const aimSun = (x: number, z: number, y = 0) => {
    // Snap the shadow window to its texel grid so shadows stay steady in motion.
    const texel = 46 / light.shadow.mapSize.x;
    const anchorX = Math.round(x / texel) * texel;
    const anchorZ = Math.round(z / texel) * texel;
    light.target.position.set(anchorX, y, anchorZ);
    light.position.set(anchorX - 18, y + 30, anchorZ + 12);
  };

  const resize = () => {
    const { clientWidth, clientHeight } = sceneHost;
    if (!clientWidth || !clientHeight) return;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
  };
  window.addEventListener('resize', resize, options);
  resize();

  const setOverlay = (mode: 'intro' | 'paused') => {
    overlay.hidden = false;
    kartPicker.hidden = mode !== 'intro';
    garageAction.hidden = mode !== 'paused';
    courseSwitch.hidden = mode !== 'intro';
    drivingTip.hidden = mode !== 'intro';
    kicker.textContent = courseKicker;
    if (mode === 'intro') {
      title.innerHTML = coast ? 'Coastal <em>Pass</em>' : speedway ? 'Pine <em>Speedway</em>' : 'Pine <em>Circuit</em>';
      copy.textContent = coast ? 'Build speed across the sea bridge, then brake for the mountain bends.' : speedway
        ? 'Build speed on the straights. Watch the distance boards and brake before the bends.'
        : 'Find your line through the pines and beat your best lap.';
      if (!encodedMap && new URLSearchParams(location.search).has('room')) {
        kicker.textContent = 'PRIVATE RACE INVITATION';
        copy.textContent = 'Choose your kart and join your friend on the starting grid.';
        courseSwitch.hidden = true;
      }
      action.innerHTML = ready ? 'Start time trial <span aria-hidden="true">→</span>' : 'Loading circuit';
    } else {
      title.textContent = 'Paused';
      copy.textContent = '';
      action.innerHTML = 'Resume race <span aria-hidden="true">→</span>';
    }
    const focusTarget = mode === 'intro' && ready ? kartPicker.querySelector<HTMLInputElement>('input:checked') : action;
    focusTarget?.focus({ preventScroll: true });
  };
  const resume = () => {
    if (!ready) return;
    lastFrame = performance.now();
    paused = false;
    inGarage = false;
    gameAudio?.setPaused(false);
    overlay.hidden = true;
    sceneHost.focus({ preventScroll: true });
    pause.textContent = 'Ⅱ';
    pause.setAttribute('aria-label', 'Pause race');
    lobby.setGarage(false);
    announcer.textContent = 'Race resumed.';
  };
  const togglePause = () => {
    if (!ready || inGarage) return;
    if (online) { lobby.leave(); return; }
    paused = !paused;
    if (paused) {
      input.clear();
      touchPointers.clear();
      touchControls.clear();
      gameAudio?.setPaused(true);
      pause.textContent = '▶';
      pause.setAttribute('aria-label', 'Resume race');
      setOverlay('paused');
    }
    else resume();
  };
  action.addEventListener('click', resume, options);
  garageAction.addEventListener('click', () => {
    if (!paused || inGarage) return;
    inGarage = true;
    resetRun?.();
    setOverlay('intro');
    lobby.setGarage(true);
  }, options);
  kartPicker.addEventListener('change', ({ target }) => {
    if (!inGarage || !(target instanceof HTMLInputElement)) return;
    const choice = KART_ROSTER.find(({ id }) => id === target.value);
    if (!choice || choice.id === selectedKart) return;
    selectedKart = choice.id;
    try { localStorage.setItem(KART_STORAGE_KEY, selectedKart); } catch { /* selection works without storage */ }
    updateKart?.(selectedKart);
    announcer.textContent = `${choice.name} selected.`;
  }, options);
  pause.addEventListener('click', togglePause, options);
  window.addEventListener('keydown', (event) => {
    if (event.code === 'Escape') {
      event.preventDefault();
      if (!event.repeat) togglePause();
      return;
    }
    if (paused || !DRIVING_KEYS.has(event.code) || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    input.add(event.code);
  }, options);
  window.addEventListener('keyup', (event) => input.delete(event.code), options);
  window.addEventListener('blur', () => {
    if (online) { input.clear(); touchPointers.clear(); touchControls.clear(); }
    else if (!paused) togglePause();
  }, options);
  app.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((button) => {
    const control = button.dataset.control;
    if (!control) return;
    const down = (event: PointerEvent) => {
      if (paused) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touchPointers.set(event.pointerId, control);
      touchControls.add(control);
    };
    const up = (event: PointerEvent) => {
      touchPointers.delete(event.pointerId);
      if (![...touchPointers.values()].includes(control)) touchControls.delete(control);
    };
    button.addEventListener('pointerdown', down, options); button.addEventListener('pointerup', up, options); button.addEventListener('pointercancel', up, options); button.addEventListener('lostpointercapture', up, options);
  });

  const cameraLook = new THREE.Vector3();
  const cameraGoal = new THREE.Vector3();
  const cameraLookGoal = new THREE.Vector3();
  const cameraOffset = new THREE.Vector3(0, 2.25, -3.65);
  const cameraLookOffset = new THREE.Vector3(0, 0.54, 1.75);
  const garageCameraOffset = new THREE.Vector3(2.5, 1.55, 3.4);
  const garageLookOffset = new THREE.Vector3(-0.2, 0.5, 0.18);
  const start = async () => {
    registerAll();
    const loader = new ColorMapGLTFLoader();
    const models: ModelMap = {};
    await Promise.all((coast ? [] : modelNames).map((name) => new Promise<void>((resolve, reject) => {
      loader.load(assetPath(`/models/${name}.glb`), (gltf: { scene: THREE.Group }) => {
        const model = gltf.scene;
        if (disposed) { disposeObject(model); resolve(); return; }
        model.traverse((child) => { if (child instanceof THREE.Mesh) { child.castShadow = true; child.receiveShadow = true; } });
        models[name] = model;
        resolve();
      }, undefined, reject);
    })));
    if (disposed) { Object.values(models).forEach(disposeObject); return; }
    let cells: TrackCell[] | null = coast ? COAST_CELLS : speedway ? SPEEDWAY_CELLS : null;
    if (encodedMap) { try { cells = decodeCells(encodedMap); } catch { announcer.textContent = 'Invalid custom track. Loaded the default circuit.'; } }
    const scale = cells ? 1 : FOREST_COURSE_SCALE;
    const roadProfile = cells ? undefined : FOREST_ROAD_PROFILE;
    const bounds = computeTrackBounds(cells, scale);
    const groundSize = Math.max(bounds.halfWidth, bounds.halfDepth) * 2 + 20;
    const spawn = computeSpawnPosition(cells, scale);
    const heightAt = coast ? coastHeight : () => ROAD_Y;
    if (coast) spawn.position[1] = coastHeight(spawn.position[0], spawn.position[2]) + 0.5;
    aimSun(spawn.position[0], spawn.position[2]);
    const trackGroup = new THREE.Group();
    trackGroup.scale.set(scale, 1, scale);
    scene.add(trackGroup);
    const animateTrack = coast ? buildCoastScenery(scene) : buildTrack(trackGroup, models, cells, speedway ? 'speedway' : undefined, roadProfile);
    buildRoadSigns(scene, cells ?? TRACK_CELLS, scale, heightAt, app.ownerDocument);
    if (!coast) {
      const probes = new LightProbeGridWebGL(bounds.halfWidth * 2, 6, bounds.halfDepth * 2, 4, 2, 4);
      probeGrid = probes;
      probes.position.set(bounds.centerX, 3, bounds.centerZ);
      probes.bake(renderer, scene, { cubemapSize: 16, near: 0.1, far: groundSize });
      scene.add(probes);
    }

    const settings = createWorldSettings();
    settings.gravity = [0, -9.81, 0];
    const moving = addBroadphaseLayer(settings);
    const statics = addBroadphaseLayer(settings);
    const movingLayer = addObjectLayer(settings, moving);
    const staticLayer = addObjectLayer(settings, statics);
    enableCollision(settings, movingLayer, staticLayer);
    enableCollision(settings, movingLayer, movingLayer);
    const world = createWorld(settings) as PhysicsWorld;
    world._OL_MOVING = movingLayer; world._OL_STATIC = staticLayer;
    if (coast) buildCoastColliders(world);
    else {
      buildWallColliders(world, cells, scale, roadProfile);
      rigidBody.create(world, { shape: box.create({ halfExtents: [groundSize / 2, 0.01, groundSize / 2] }), motionType: MotionType.STATIC, objectLayer: staticLayer, position: [bounds.centerX, ROAD_Y - 0.01, bounds.centerZ], friction: 5, restitution: 0 });
    }
    const body = createSphereBody(world, spawn.position);
    const vehicle = new Vehicle(spawn.position, spawn.angle);
    vehicle.rigidBody = body; vehicle.physicsWorld = world;
    vehicle.setKart(selectedKart);
    vehicle.setCoursePace(course);
    vehicle.ground = heightAt;
    const vehicleGroup = vehicle.init(createKartModel(undefined, selectedKart));
    vehicleGroup.position.set(spawn.position[0], spawn.position[1] - 0.5, spawn.position[2]);
    camera.position.copy(garageCameraOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
    cameraLook.copy(garageLookOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
    camera.lookAt(cameraLook);
    scene.add(vehicleGroup);
    const particles = new SmokeTrails(scene);
    const trackId = coast ? COAST_TRACK_ID : speedway ? SPEEDWAY_TRACK_ID : cells && encodedMap ? encodedMap : FOREST_TRACK_ID;
    const recordId = () => selectedKart === DEFAULT_KART_ID ? trackId : `${trackId}.${selectedKart}`;
    const driftMarks = new DriftMarks(scene, trackId);
    let lapTracker = new LapTracker(cells, recordId(), true, scale);
    const maxTrackSpeed = coast ? COAST_MAX_PLAYER_SPEED : speedway ? SPEEDWAY_MAX_PLAYER_SPEED : MAX_PLAYER_SPEED;
    let scorer = new RaceScorer(cells, recordId(), maxTrackSpeed, true, scale);
    const trackPath = new TrackPath(cells, roadProfile?.halfWidth);
    const formatScore = (value: number) => Math.floor(value).toString().padStart(6, '0');
    bestScore.textContent = formatScore(scorer.bestScore);
    let feedbackUntil = 0;
    let boostFeedbackUntil = 0;
    let cleanSections = 0;
    let driftReward = false;
    const showBoostFeedback = (message: string) => {
      boostFeedback.textContent = message;
      boostFeedback.hidden = false;
      boostFeedbackUntil = performance.now() + 2100;
    };
    vehicle.onBoost = (kind) => {
      if (kind === 'drift1' || kind === 'drift2' || kind === 'drift3') {
        driftReward = true;
        showBoostFeedback(`DRIFT TURBO · TIER ${kind.slice(-1)}`);
      }
    };
    const audio = new GameAudio();
    audio.setMuted(muted);
    audio.init(camera, vehicleGroup);
    audio.setPaused(true);
    audio.setKart(selectedKart);
    gameAudio = audio;
    let impactAnimation: Animation | null = null;
    disposeRuntime = () => { impactAnimation?.cancel(); particles.dispose(); driftMarks.dispose(); audio.dispose(); };
    let visualTime = 0;
    let accumulator = 0;
    let impactSpeed = 0;
    let pendingKartImpactSpeed = 0;
    let garageCamera = true;
    let cameraYaw = spawn.angle;
    const up = new THREE.Vector3(0, 1, 0);
    const previousPosition = vehicleGroup.position.clone();
    const previousHeading = vehicleGroup.quaternion.clone();
    const simulatedPosition = new THREE.Vector3();
    const simulatedHeading = new THREE.Quaternion();
    const cameraAnchor = vehicleGroup.position.clone();
    const cameraTravel = new THREE.Vector3();
    const startingNitro = vehicle.nitro;
    const soloSpawn = { position: [...vehicle.respawnPoint.position] as [number, number, number], heading: vehicle.respawnPoint.heading };
    let onlineStart = 0;
    let onlineFinished = false;
    let onlineFinishElapsed = 0;
    let lastPoseSent = 0;
    const rivals = new RemoteKarts(scene, disposeObject, app.ownerDocument);
    let selfNameplate: THREE.Sprite | null = null;
    const mapPanel = get<HTMLElement>('.track-map');
    const mapKey = get<HTMLElement>('.map-key');
    const mapCanvas = get<HTMLCanvasElement>('#map-canvas');
    const miniMap = new MiniMap(mapCanvas, cells, scale, roadProfile?.halfWidth);
    const roomPanel = get<HTMLElement>('.race-lobby');
    let mapSlot: PlayerSlot | null = null;
    let lastMapDraw = -Infinity;
    const setMapNames = (drivers: RoomIdentity[]) => {
      mapKey.querySelectorAll('[data-driver]').forEach(label => label.remove());
      for (const driver of drivers) {
        const number = PLAYER_SLOTS.indexOf(driver.slot) + 1;
        const label = document.createElement('span');
        label.dataset.driver = driver.slot;
        const badge = document.createElement('b');
        badge.textContent = String(number);
        badge.style.color = SLOT_COLORS[driver.slot];
        const name = driverLabel(driver.slot, driver.name);
        label.title = name;
        label.append(badge, document.createTextNode(' ' + name));
        mapKey.append(label);
      }
    };
    removeRival = slot => {
      rivals.remove(slot);
      mapKey.querySelector(`[data-driver="${slot}"]`)?.remove();
    };
    const courseMode = get<HTMLElement>('.race-mark span');
    const networkHeading = new THREE.Vector3();
    clearOnline = () => {
      removeDriverNameplate(selfNameplate);
      selfNameplate = null;
      mapSlot = null;
      setMapNames([]);
      onlineFinished = false;
      finishedRivals.clear();
      courseMode.textContent = courseKicker;
      rivals.clear(); onlineCountdown.hidden = true;
      vehicle.respawnPoint = soloSpawn;
    };
    beginOnline = ({ slot, gridSlot, name, opponents, startsAt }) => {
      removeDriverNameplate(selfNameplate);
      selfNameplate = createDriverNameplate(app.ownerDocument, slot, name);
      vehicleGroup.add(selfNameplate);
      mapSlot = slot;
      setMapNames(opponents);
      rivals.clear();
      finishedRivals.clear();
      online = true; onlineFinished = false; onlineStart = startsAt; lastPoseSent = 0;
      onlineCountdown.textContent = '';
      vehicle.respawnPoint = { position: onlineGridPose(spawn, gridSlot), heading: spawn.angle };
      restartAtGrid();
      courseMode.textContent = `ONLINE RACE · ${PRIVATE_RACE_LAPS} LAPS`;
      for (const opponent of opponents) rivals.add(opponent.slot, opponent.kart, spawn, opponent.gridSlot, opponent.name);
      input.clear(); touchControls.clear(); touchPointers.clear();
      paused = false; inGarage = false; overlay.hidden = true; gameAudio?.setPaused(false);
      pause.textContent = '×'; pause.setAttribute('aria-label', 'Leave online race');
      lobby.setGarage(false); sceneHost.focus({ preventScroll: true });
    };
    applyKartContact = (effect, speed) => {
      if (!online || onlineFinished || paused) return;
      vehicle.applyKartContact(effect, speed);
      pendingKartImpactSpeed = Math.max(pendingKartImpactSpeed, speed);
    };
    applyRemotePose = (slot, pose) => rivals.setPose(slot, pose);

    const restartAtGrid = () => {
      vehicle.reset();
      vehicle.nitro = startingNitro;
      vehicle.offRoad = false;
      previousPosition.copy(vehicleGroup.position);
      previousHeading.copy(vehicleGroup.quaternion);
      garageCamera = true;
      cameraAnchor.copy(vehicleGroup.position);
      camera.position.copy(garageCameraOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
      cameraLook.copy(garageLookOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
      accumulator = 0;
      lapTracker = new LapTracker(cells, recordId(), !online, scale);
      scorer = new RaceScorer(cells, recordId(), maxTrackSpeed, !online, scale);
      pendingKartImpactSpeed = 0;
      impactAnimation?.cancel();
      feedback.hidden = true;
      boostFeedback.hidden = true;
      cleanSections = 0;
      driftReward = false;
    };
    resetRun = restartAtGrid;
    updateKart = (id) => {
      vehicle.setKart(id);
      disposeObject(vehicle.visual);
      vehicle.init(createKartModel(undefined, id));
      audio.setKart(id);
      restartAtGrid();
    };
    const contactListener: Listener = {
      onContactAdded(bodyA, bodyB, manifold) {
        if (bodyA !== body && bodyB !== body) return;
        impactSpeed = Math.max(impactSpeed, raceImpactSpeed(bodyA, bodyB, manifold));
      },
    };
    const tick = (now: number) => {
      if (disposed) return;
      const frameStart = lastFrame ?? now;
      lastFrame = now;
      const elapsed = Math.max(0, (now - frameStart) / 1000);
      const delta = Math.min(elapsed, 0.1);
      const waitingForStart = online && now < onlineStart;
      if (online && !onlineFinished && !paused) {
        const remaining = Math.ceil((onlineStart - now) / 1000);
        if (remaining > 0) {
          onlineCountdown.hidden = false;
          onlineCountdown.textContent = String(remaining);
        } else if (finishedRivals.size === 0) onlineCountdown.hidden = true;
      }
      rivals.update(now, vehicleGroup.position);
      if (!paused && !waitingForStart && !document.hidden) {
        const touchNitro = touchControls.has('nitro');
        const braking = touchControls.has('brake') || input.has('KeyS') || input.has('ArrowDown');
        const accelerating = touchNitro || touchControls.has('accelerate') || input.has('KeyW') || input.has('ArrowUp');
        const controls: DriveInput = {
          x: Number(touchControls.has('right') || input.has('KeyD') || input.has('ArrowRight'))
            - Number(touchControls.has('left') || input.has('KeyA') || input.has('ArrowLeft')),
          z: braking ? -1 : Number(accelerating),
          touchActive: touchControls.size > 0,
          drift: touchControls.has('drift') || input.has('Space'),
          nitro: touchNitro || input.has('ShiftLeft') || input.has('ShiftRight'),
        };
        impactSpeed = pendingKartImpactSpeed;
        pendingKartImpactSpeed = 0;
        accumulator += driveFrameSeconds(frameStart, now, online ? onlineStart : undefined);
        const driving = controls.touchActive || controls.x !== 0 || controls.z !== 0 || controls.nitro === true;
        while (accumulator >= DRIVE_STEP) {
          previousPosition.copy(vehicleGroup.position);
          previousHeading.copy(vehicleGroup.quaternion);
          if (coast) updateCoastWorld(world, contactListener, DRIVE_STEP);
          else updateWorld(world, contactListener, DRIVE_STEP);
          const [x, , z] = body.position;
          vehicle.offRoad = !trackPath.isOnRoad(x / scale, z / scale);
          vehicle.update(DRIVE_STEP, controls);
          particles.update(DRIVE_STEP, vehicle);
          driftMarks.update(DRIVE_STEP, vehicle);
          const progress = scorer.update(DRIVE_STEP, vehicle.spherePos, vehicle.sphereVel);
          if (vehicle.offRoad || impactSpeed >= 9) cleanSections = 0;
          else if (progress && !vehicle.nitroActive && ++cleanSections === SECTIONS_PER_REFILL) {
            cleanSections = 0;
            const earned = Math.min(1 - vehicle.nitro, REFILL_PER_STREAK);
            vehicle.nitro += earned;
            if (!driftReward && Math.round(earned * 100) > 0) showBoostFeedback(`CLEAN DRIVING · +${Math.round(earned * 100)}% NITRO`);
          }
          driftReward = false;
          accumulator -= DRIVE_STEP;
          visualTime += DRIVE_STEP;
          const previousBest = lapTracker.best;
          if (lapTracker.update(DRIVE_STEP, vehicle.spherePos, online || driving)) {
            const completedLaps = lapTracker.completedLaps;
            if (online && completedLaps === PRIVATE_RACE_LAPS) {
              onlineFinishElapsed = Math.max(0, (now - onlineStart) / 1000);
              onlineFinished = true; paused = true; audio.setPaused(true);
              onlineCountdown.textContent = 'FINISHED · WAITING FOR OTHER RACERS'; onlineCountdown.hidden = false;
            }
            if (online) lobby.reportLap(completedLaps);
            const lapTime = lapTracker.last!;
            const bonus = scorer.completeLap(lapTime, previousBest === null || lapTime < previousBest);
            feedback.textContent = `LAP ${completedLaps} COMPLETE  +${bonus.toLocaleString()} POINTS`;
            feedback.hidden = false;
            feedbackUntil = now + 3000;
            bestScore.textContent = formatScore(scorer.bestScore);
            announcer.textContent = `Lap ${completedLaps} complete. ${bonus} bonus points. Total score ${scorer.score}. Best lap ${formatRaceTime(lapTracker.best)}.`;
          }
          if (onlineFinished) { accumulator = 0; break; }
        }
        if (online && now - lastPoseSent >= 1000 / 20) {
          lastPoseSent = now;
          vehicleGroup.getWorldDirection(networkHeading);
          lobby.sendPose({
            x: vehicleGroup.position.x, y: vehicleGroup.position.y, z: vehicleGroup.position.z,
            yaw: Math.atan2(networkHeading.x, networkHeading.z),
            steer: THREE.MathUtils.clamp(-vehicle.steeringAngle / REMOTE_STEER_RANGE, -1, 1),
            sampleTime: now,
          });
        }
        const strength = THREE.MathUtils.clamp((impactSpeed - IMPACT_MIN_SPEED) / (IMPACT_FULL_SPEED - IMPACT_MIN_SPEED), 0, 1);
        if (strength > 0) audio.playImpact(strength);
        if (strength >= IMPACT_CUE_THRESHOLD && !reducedMotion.matches && impactAnimation?.playState !== 'running') {
          impactAnimation = impactCue.animate([{ opacity: 0.2 + strength * 0.55 }, { opacity: 0 }], { duration: 280, easing: 'ease-out' });
        }
        audio.update(delta, vehicle.rpm, vehicle.engineLoad, vehicle.driftIntensity, vehicle.nitroThrust);
      }
      if (!feedback.hidden && now > feedbackUntil) feedback.hidden = true;
      if (!boostFeedback.hidden && now > boostFeedbackUntil) boostFeedback.hidden = true;
      const onlineElapsed = onlineFinished ? onlineFinishElapsed : Math.max(0, (now - onlineStart) / 1000);
      time.textContent = formatRaceTime(online ? onlineElapsed : lapTracker.current);
      lap.textContent = online ? `${Math.min(lapTracker.lap, PRIVATE_RACE_LAPS)} / ${PRIVATE_RACE_LAPS}` : String(lapTracker.lap);
      best.textContent = formatRaceTime(lapTracker.best);
      const scoreValue = formatScore(scorer.score);
      if (score.textContent !== scoreValue) score.textContent = scoreValue;
      const bestScoreValue = formatScore(scorer.bestScore);
      if (bestScore.textContent !== bestScoreValue) bestScore.textContent = bestScoreValue;
      const comboValue = `×${scorer.combo} CLEAN RUN`;
      if (scoreCombo.textContent !== comboValue) scoreCombo.textContent = comboValue;
      const roadSpeed = Math.hypot(vehicle.sphereVel.x, vehicle.sphereVel.z);
      speed.textContent = String(Math.round(roadSpeed * 3.6));
      gear.textContent = vehicle.gear === -1 ? 'R' : String(vehicle.gear);
      rpm.textContent = String(Math.round(vehicle.rpm / 50) * 50); revMeter.value = vehicle.rpm;
      nitroMeter.value = vehicle.nitro;
      boostInstruments.toggleAttribute('data-firing', !paused && vehicle.nitroActive);
      boostInstruments.toggleAttribute('data-drift-ready', !paused && vehicle.driftTier > 0);
      driftMeter.value = vehicle.driftCharge;
      const driftLabel = vehicle.drifting ? `DRIFT ${vehicle.driftTier}/3` : vehicle.boostTime > 0 ? 'TURBO' : 'DRIFT';
      if (driftStatus.textContent !== driftLabel) driftStatus.textContent = driftLabel;
      simulatedPosition.copy(vehicleGroup.position);
      simulatedHeading.copy(vehicleGroup.quaternion);
      if (previousPosition.distanceToSquared(simulatedPosition) < 16) {
        const blend = accumulator / DRIVE_STEP;
        vehicleGroup.position.lerpVectors(previousPosition, simulatedPosition, blend);
        vehicleGroup.quaternion.slerpQuaternions(previousHeading, simulatedHeading, blend);
      }
      const showMap = !inGarage && overlay.hidden && roomPanel.hidden;
      if (mapPanel.hidden === showMap) mapPanel.hidden = !showMap;
      if (showMap && now - lastMapDraw >= 1000 / 30) {
        lastMapDraw = now;
        vehicleGroup.getWorldDirection(networkHeading);
        miniMap.draw({ x: vehicleGroup.position.x, z: vehicleGroup.position.z, yaw: Math.atan2(networkHeading.x, networkHeading.z) }, mapSlot, rivals.mapPositions());
      }
      aimSun(vehicleGroup.position.x, vehicleGroup.position.z, vehicleGroup.position.y);
      cameraTravel.subVectors(vehicleGroup.position, cameraAnchor);
      const resetView = garageCamera !== inGarage || cameraTravel.lengthSq() > 144;
      if (inGarage) {
        cameraGoal.copy(garageCameraOffset).applyQuaternion(vehicleGroup.quaternion);
        cameraLookGoal.copy(garageLookOffset).applyQuaternion(vehicleGroup.quaternion);
      } else {
        vehicleGroup.getWorldDirection(networkHeading);
        const nose = Math.atan2(networkHeading.x, networkHeading.z);
        cameraYaw = resetView ? nose : chaseHeading(cameraYaw, nose, vehicle.sphereVel.x, vehicle.sphereVel.z, delta, reducedMotion.matches);
        cameraGoal.copy(cameraOffset).applyAxisAngle(up, cameraYaw);
        cameraLookGoal.copy(cameraLookOffset).applyAxisAngle(up, cameraYaw);
      }
      cameraGoal.add(vehicleGroup.position);
      cameraLookGoal.add(vehicleGroup.position);
      if (resetView) {
        camera.position.copy(cameraGoal);
        cameraLook.copy(cameraLookGoal);
        garageCamera = inGarage;
      } else {
        camera.position.add(cameraTravel);
        cameraLook.add(cameraTravel);
        camera.position.lerp(cameraGoal, 1 - Math.exp(-delta * 12));
        cameraLook.lerp(cameraLookGoal, 1 - Math.exp(-delta * 18));
      }
      cameraAnchor.copy(vehicleGroup.position);
      camera.lookAt(cameraLook);
      const targetFov = chaseFieldOfView(roadSpeed, paused ? 0 : vehicle.nitroThrust, reducedMotion.matches);
      if (Math.abs(camera.fov - targetFov) > 0.01) { camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-delta * 3)); camera.updateProjectionMatrix(); }
      animateTrack(visualTime, reducedMotion.matches);
      renderer.render(scene, camera);
      vehicleGroup.position.copy(simulatedPosition);
      vehicleGroup.quaternion.copy(simulatedHeading);
      animationFrame = requestAnimationFrame(tick);
    };
    ready = true;
    lobby.setAvailable(true);
    action.disabled = false;
    kartPicker.disabled = false;
    setOverlay('intro');
    animationFrame = requestAnimationFrame(tick);
  };
  start().catch((error: unknown) => { console.error(error); copy.textContent = 'The circuit could not load. Reload the page to try again.'; action.hidden = true; overlay.hidden = false; });
  setOverlay('intro');
  return () => { disposed = true; cancelAnimationFrame(animationFrame); controller.abort(); lobby.dispose(); clearOnline?.(); disposeRuntime?.(); probeGrid?.dispose(); disposeObject(scene); renderer.dispose(); renderer.forceContextLoss(); sceneHost.replaceChildren(); app.replaceChildren(); };
}
