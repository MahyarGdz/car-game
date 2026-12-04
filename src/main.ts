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
import { DriftMarks } from './game/racing/DriftMarks';
import { ColorMapGLTFLoader } from './game/racing/Loader';
import { SmokeTrails } from './game/racing/Particles';
import { buildWallColliders, createSphereBody, raceImpactSpeed } from './game/racing/Physics';
import { buildTrack, CELL_RAW, computeSpawnPosition, computeTrackBounds, decodeCells, GRID_SCALE, TRACK_CELLS, type TrackCell } from './game/racing/Track';
import { RaceScorer } from './game/racing/Scoring';
import { DRIFT_TIERS, Vehicle, type DriveInput } from './game/racing/Vehicle';
import { LapTracker, formatRaceTime } from './game/racing/timing';

type PhysicsWorld = World & { _OL_MOVING: number; _OL_STATIC: number };
type ModelMap = Record<string, THREE.Object3D>;

const modelNames = [
  'vehicle-truck-yellow', 'vehicle-truck-green', 'vehicle-truck-purple', 'vehicle-truck-red',
  'track-straight', 'track-corner', 'track-bump', 'track-finish',
  'decoration-empty', 'decoration-forest', 'decoration-tents',
];

const IMPACT_MIN_SPEED = 2.5;
const IMPACT_FULL_SPEED = 24;
const IMPACT_CUE_THRESHOLD = 0.3;
const DRIVING_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight']);

function disposeScene(scene: THREE.Scene): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  scene.traverse((object) => {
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

function disposeObject(root: THREE.Object3D): void {
  const scratch = new THREE.Scene();
  scratch.add(root);
  disposeScene(scratch);
  scratch.remove(root);
}

export function startPistKajGame(app: HTMLDivElement): () => void {
  app.innerHTML = `
    <main class="game-shell">
      <div id="scene" role="img" tabindex="-1" aria-label="Third person chase view following a toy truck through a woodland circuit and slalom gates"></div>
      <div class="impact-cue" aria-hidden="true"></div>
      <header class="hud">
        <div class="race-mark"><span>ARCADE TIME TRIAL / FOREST CIRCUIT</span><strong class="persian-title" lang="fa" dir="rtl">پیست کاج</strong></div>
        <div class="readouts"><div class="readout"><span>LAP</span><strong id="lap">1</strong></div><div class="readout"><span>TIME</span><strong id="race-time">0:00.00</strong></div><div class="readout best-readout"><span>BEST</span><strong id="best-time">0:00.00</strong></div></div>
        <button id="pause" class="icon-button" type="button" aria-label="Pause race">Ⅱ</button>
      </header>
      <aside class="score-card" aria-label="Race score"><span class="score-label">RUN SCORE</span><strong id="score">000000</strong><div class="score-streak" id="score-combo">×1 CLEAN RUN</div><p>PERSONAL BEST <b id="best-score">000000</b></p></aside>
      <p id="race-feedback" class="race-feedback" hidden></p>
      <aside class="driver-instruments" aria-label="Vehicle instruments"><div class="speed-readout"><strong id="speed">0.0</strong><span>m/s</span><div class="gear-readout"><span>AUTO</span><strong id="gear">1</strong></div></div><div class="rev-readout"><span id="rpm">1000</span> RPM <meter id="rev-meter" min="1000" max="6700" value="1000" aria-label="Engine revolutions per minute"></meter></div><p>CHASE CAM <span>•</span> <kbd>ESC</kbd> PAUSE</p></aside>
      <aside class="boost-instruments" aria-label="Boost instruments">
        <label for="nitro-meter">NITRO</label><meter id="nitro-meter" min="0" max="1" value=".4"></meter>
        <label for="drift-meter" id="drift-status">DRIFT</label><meter id="drift-meter" min="0" max="${DRIFT_TIERS[2]}" value="0" aria-labelledby="drift-status"></meter>
      </aside>
      <div id="touch-controls" class="touch-controls" aria-label="Touch driving controls">
        <button type="button" class="boost-control" data-control="drift" aria-label="Hold to drift, release for turbo">DRIFT</button>
        <button type="button" data-control="left" aria-label="Steer left">◀</button>
        <button type="button" data-control="right" aria-label="Steer right">▶</button>
        <button type="button" class="boost-control" data-control="nitro" aria-label="Hold to use nitro">NITRO</button>
        <button type="button" data-control="brake" aria-label="Brake or reverse">▼</button>
        <button type="button" data-control="accelerate" aria-label="Accelerate">▲</button>
      </div>
      <section id="overlay" class="overlay" role="dialog" aria-modal="true" aria-labelledby="overlay-title">
        <div class="overlay-card"><p class="eyebrow" id="overlay-kicker">FOREST CIRCUIT. SLALOM GATES.</p><h1 id="overlay-title" class="persian-title" lang="fa" dir="rtl">پیست<br /><em>کاج</em></h1><p id="overlay-copy">Thread the slalom gates, drive the whole woodland circuit, and keep a clean run to build your score. A completed lap pays a bonus.</p><div class="brief-grid"><div><span>01</span><p>Steer between the obstacles.</p></div><div><span>02</span><p>Hold Drift while turning, then release for turbo.</p></div><div><span>03</span><p>Use Nitro on the straight.</p></div></div><p class="controls"><kbd>WASD</kbd> or <kbd>ARROWS</kbd> drive <b>·</b> <kbd>SPACE</kbd> drift <b>·</b> <kbd>SHIFT</kbd> nitro <b>·</b> <kbd>ESC</kbd> pause</p><button id="primary-action" class="primary-action" type="button">Start engine <span>→</span></button></div>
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
  const pause = get<HTMLButtonElement>('#pause');
  const lap = get<HTMLElement>('#lap');
  const time = get<HTMLElement>('#race-time');
  const best = get<HTMLElement>('#best-time');
  const score = get<HTMLElement>('#score');
  const scoreCombo = get<HTMLElement>('#score-combo');
  const bestScore = get<HTMLElement>('#best-score');
  const feedback = get<HTMLElement>('#race-feedback');
  const speed = get<HTMLElement>('#speed');
  const gear = get<HTMLElement>('#gear');
  const rpm = get<HTMLElement>('#rpm');
  const revMeter = get<HTMLMeterElement>('#rev-meter');
  const nitroMeter = get<HTMLMeterElement>('#nitro-meter');
  const driftMeter = get<HTMLMeterElement>('#drift-meter');
  const driftStatus = get<HTMLLabelElement>('#drift-status');
  const announcer = get<HTMLElement>('#announcer');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const input = new Set<string>();
  const touchPointers = new Map<number, string>();
  const touchControls = new Set<string>();
  let paused = true;
  let disposed = false;
  let animationFrame = 0;
  let disposeRuntime: (() => void) | null = null;
  let probeGrid: LightProbeGridWebGL | null = null;
  let lastFrame = performance.now();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd9e5dc);
  const fog = new THREE.Fog(0xd9e5dc, 30, 62);
  scene.fog = fog;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  sceneHost.append(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 160);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const light = new THREE.DirectionalLight(0xfff3d7, 3);
  light.position.set(11.4, 15, -5.3);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  scene.add(light, new THREE.HemisphereLight(0xc8d8e8, 0x7a8a5a, 2));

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
    title.classList.toggle('persian-title', mode === 'intro');
    title.lang = mode === 'intro' ? 'fa' : 'en';
    title.dir = mode === 'intro' ? 'rtl' : 'ltr';
    if (mode === 'intro') {
      kicker.textContent = 'FOREST CIRCUIT. SLALOM GATES.';
      title.innerHTML = 'پیست<br /><em>کاج</em>';
      copy.textContent = 'Thread the slalom gates, drive the whole woodland circuit, and keep a clean run to build your score. A completed lap pays a bonus.';
      action.innerHTML = 'Start engine <span>→</span>';
    } else {
      kicker.textContent = 'MARSHAL HOLD';
      title.innerHTML = 'Race<br /><em>paused.</em>';
      copy.textContent = 'The timing sheet is held. Resume when you are ready.';
      action.innerHTML = 'Resume race <span>→</span>';
    }
    action.focus();
  };
  const resume = () => {
    paused = false;
    overlay.hidden = true;
    sceneHost.focus({ preventScroll: true });
    pause.textContent = 'Ⅱ';
    pause.setAttribute('aria-label', 'Pause race');
    announcer.textContent = 'Race resumed.';
  };
  const togglePause = () => {
    paused = !paused;
    if (paused) {
      input.clear();
      touchPointers.clear();
      touchControls.clear();
      pause.textContent = '▶';
      pause.setAttribute('aria-label', 'Resume race');
      setOverlay('paused');
    }
    else resume();
  };
  action.addEventListener('click', resume, options);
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
  window.addEventListener('blur', () => { if (!paused) togglePause(); }, options);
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
  const cameraOffset = new THREE.Vector3(0, 2.45, -3.5);
  const cameraLookOffset = new THREE.Vector3(0, 0.5, 1.3);
  const start = async () => {
    registerAll();
    const loader = new ColorMapGLTFLoader();
    const models: ModelMap = {};
    await Promise.all(modelNames.map((name) => new Promise<void>((resolve, reject) => {
      loader.load(assetPath(`/models/${name}.glb`), (gltf: { scene: THREE.Group }) => {
        const model = gltf.scene;
        if (disposed) { disposeObject(model); resolve(); return; }
        if (name.startsWith('vehicle-')) model.scale.setScalar(0.5);
        model.traverse((child) => { if (child instanceof THREE.Mesh) { child.castShadow = true; child.receiveShadow = true; } });
        models[name] = model;
        resolve();
      }, undefined, reject);
    })));
    if (disposed) { Object.values(models).forEach(disposeObject); return; }
    let cells: TrackCell[] | null = null;
    const encodedMap = new URLSearchParams(window.location.search).get('map');
    if (encodedMap) { try { cells = decodeCells(encodedMap); } catch { announcer.textContent = 'Invalid custom track. Loaded the default circuit.'; } }
    const bounds = computeTrackBounds(cells);
    const groundSize = Math.max(bounds.halfWidth, bounds.halfDepth) * 2 + 20;
    light.position.set(bounds.centerX + 11.4, 15, bounds.centerZ - 5.3);
    light.target.position.set(bounds.centerX, 0, bounds.centerZ);
    scene.add(light.target);
    light.shadow.camera.left = -Math.max(bounds.halfWidth, bounds.halfDepth) - 10;
    light.shadow.camera.right = -light.shadow.camera.left;
    light.shadow.camera.top = -light.shadow.camera.left;
    light.shadow.camera.bottom = light.shadow.camera.left;
    light.shadow.camera.updateProjectionMatrix();
    fog.near = groundSize * 0.65;
    fog.far = groundSize * 1.8;
    const animateTrack = buildTrack(scene, models, cells);
    const probes = new LightProbeGridWebGL(bounds.halfWidth * 2, 6, bounds.halfDepth * 2, 4, 2, 4);
    probeGrid = probes;
    probes.position.set(bounds.centerX, 3, bounds.centerZ);
    probes.bake(renderer, scene, { cubemapSize: 16, near: 0.1, far: groundSize });
    scene.add(probes);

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
    buildWallColliders(world, cells);
    rigidBody.create(world, { shape: box.create({ halfExtents: [groundSize / 2, 0.01, groundSize / 2] }), motionType: MotionType.STATIC, objectLayer: staticLayer, position: [bounds.centerX, -0.125, bounds.centerZ], friction: 5, restitution: 0 });
    const spawn = computeSpawnPosition(cells);
    const body = createSphereBody(world, spawn.position);
    const vehicle = new Vehicle(spawn.position, spawn.angle);
    vehicle.rigidBody = body; vehicle.physicsWorld = world;
    const vehicleGroup = vehicle.init(models['vehicle-truck-yellow']);
    vehicleGroup.position.set(spawn.position[0], spawn.position[1] - 0.5, spawn.position[2]);
    camera.position.copy(cameraOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
    cameraLook.copy(cameraLookOffset).applyQuaternion(vehicleGroup.quaternion).add(vehicleGroup.position);
    camera.lookAt(cameraLook);
    scene.add(vehicleGroup);
    const particles = new SmokeTrails(scene);
    const trackId = cells ? encodedMap : null;
    const driftMarks = new DriftMarks(scene, trackId);
    const lapTracker = new LapTracker(cells, trackId);
    const scorer = new RaceScorer(cells, trackId);
    const trackTiles = new Set((cells ?? TRACK_CELLS).map(([x, z]) => `${x},${z}`));
    const tileSize = CELL_RAW * GRID_SCALE;
    const formatScore = (value: number) => Math.floor(value).toString().padStart(6, '0');
    bestScore.textContent = formatScore(scorer.bestScore);
    let feedbackUntil = 0;
    const audio = new GameAudio();
    audio.init(camera, vehicleGroup);
    let impactAnimation: Animation | null = null;
    disposeRuntime = () => { impactAnimation?.cancel(); particles.dispose(); driftMarks.dispose(); audio.dispose(); };
    let visualTime = 0;
    let impactSpeed = 0;
    const contactListener: Listener = {
      onContactAdded(bodyA, bodyB, manifold) {
        if (bodyA !== body && bodyB !== body) return;
        impactSpeed = Math.max(impactSpeed, raceImpactSpeed(bodyA, bodyB, manifold));
      },
    };
    const tick = (now: number) => {
      if (disposed) return;
      const delta = Math.min((now - lastFrame) / 1000, 1 / 30); lastFrame = now;
      if (!paused) {
        visualTime += delta;
        const controls: DriveInput = {
          x: Number(touchControls.has('right') || input.has('KeyD') || input.has('ArrowRight'))
            - Number(touchControls.has('left') || input.has('KeyA') || input.has('ArrowLeft')),
          z: Number(touchControls.has('accelerate') || input.has('KeyW') || input.has('ArrowUp'))
            - Number(touchControls.has('brake') || input.has('KeyS') || input.has('ArrowDown')),
          touchActive: touchControls.size > 0,
          drift: touchControls.has('drift') || input.has('Space'),
          nitro: touchControls.has('nitro') || input.has('ShiftLeft') || input.has('ShiftRight'),
        };
        impactSpeed = 0;
        updateWorld(world, contactListener, delta);
        const strength = THREE.MathUtils.clamp((impactSpeed - IMPACT_MIN_SPEED) / (IMPACT_FULL_SPEED - IMPACT_MIN_SPEED), 0, 1);
        if (strength > 0) audio.playImpact(strength);
        if (strength >= IMPACT_CUE_THRESHOLD && !reducedMotion.matches && impactAnimation?.playState !== 'running') {
          impactAnimation = impactCue.animate([{ opacity: 0.2 + strength * 0.55 }, { opacity: 0 }], { duration: 280, easing: 'ease-out' });
        }
        const [x, , z] = body.position;
        vehicle.offRoad = !trackTiles.has(`${Math.floor(x / tileSize)},${Math.floor(z / tileSize)}`);
        vehicle.update(delta, controls);
        particles.update(delta, vehicle);
        driftMarks.update(delta, vehicle);
        audio.update(delta, vehicle.rpm, vehicle.engineLoad, vehicle.driftIntensity);
        scorer.update(delta, vehicle.spherePos, vehicle.sphereVel);
        const previousBest = lapTracker.best;
        if (lapTracker.update(delta, vehicle.spherePos, controls.touchActive || controls.x !== 0 || controls.z !== 0 || controls.nitro === true)) {
          const lapTime = lapTracker.last!;
          const bonus = scorer.completeLap(lapTime, previousBest === null || lapTime < previousBest);
          feedback.textContent = `LAP ${lapTracker.lap - 1} COMPLETE  +${bonus.toLocaleString()} POINTS`;
          feedback.hidden = false;
          feedbackUntil = now + 3000;
          bestScore.textContent = formatScore(scorer.bestScore);
          announcer.textContent = `Lap ${lapTracker.lap - 1} complete. ${bonus} bonus points. Total score ${scorer.score}. Best lap ${formatRaceTime(lapTracker.best)}.`;
        }
      }
      if (!feedback.hidden && now > feedbackUntil) feedback.hidden = true;
      time.textContent = formatRaceTime(lapTracker.current); lap.textContent = String(lapTracker.lap); best.textContent = formatRaceTime(lapTracker.best);
      const scoreValue = formatScore(scorer.score);
      if (score.textContent !== scoreValue) score.textContent = scoreValue;
      const bestScoreValue = formatScore(scorer.bestScore);
      if (bestScore.textContent !== bestScoreValue) bestScore.textContent = bestScoreValue;
      const comboValue = `×${scorer.combo} CLEAN RUN`;
      if (scoreCombo.textContent !== comboValue) scoreCombo.textContent = comboValue;
      speed.textContent = Math.hypot(vehicle.sphereVel.x, vehicle.sphereVel.z).toFixed(1);
      gear.textContent = vehicle.gear === -1 ? 'R' : String(vehicle.gear);
      rpm.textContent = String(Math.round(vehicle.rpm / 50) * 50); revMeter.value = vehicle.rpm;
      nitroMeter.value = vehicle.nitro;
      driftMeter.value = vehicle.driftCharge;
      const driftLabel = vehicle.driftTier > 0 ? `DRIFT ${vehicle.driftTier}/3` : vehicle.boostTime > 0 ? 'TURBO' : 'DRIFT';
      if (driftStatus.textContent !== driftLabel) driftStatus.textContent = driftLabel;
      cameraGoal.copy(cameraOffset).applyQuaternion(vehicle.container.quaternion).add(vehicle.container.position);
      cameraLookGoal.copy(cameraLookOffset).applyQuaternion(vehicle.container.quaternion).add(vehicle.container.position);
      // Follow the heading, not impact velocity or suspension roll; reset without a fly-through.
      if (camera.position.distanceToSquared(cameraGoal) > 144) { camera.position.copy(cameraGoal); cameraLook.copy(cameraLookGoal); }
      else { camera.position.lerp(cameraGoal, 1 - Math.exp(-delta * 12)); cameraLook.lerp(cameraLookGoal, 1 - Math.exp(-delta * 18)); }
      camera.lookAt(cameraLook);
      const targetFov = 58 + (reducedMotion.matches ? 0 : Math.min(4, Math.hypot(vehicle.sphereVel.x, vehicle.sphereVel.z) * 0.3));
      if (Math.abs(camera.fov - targetFov) > 0.01) { camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-delta * 3)); camera.updateProjectionMatrix(); }
      animateTrack(visualTime, reducedMotion.matches);
      renderer.render(scene, camera); animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
  };
  start().catch((error: unknown) => { console.error(error); copy.textContent = 'The track assets could not be loaded. Reload the page to try again.'; overlay.hidden = false; });
  setOverlay('intro');
  return () => { disposed = true; cancelAnimationFrame(animationFrame); controller.abort(); disposeRuntime?.(); probeGrid?.dispose(); disposeScene(scene); renderer.dispose(); renderer.forceContextLoss(); sceneHost.replaceChildren(); app.replaceChildren(); };
}
