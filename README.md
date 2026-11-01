# پیست کاج (Pist-e Kaj)

Pist-e Kaj (پیست کاج) is a polished, original presentation layer for a university Three.js racing exam. It adopts the real vehicle feel, modular circuit, smoke, skid marks, procedural engine/impact audio, and lap loop from [mrdoob/Starter-Kit-Racing](https://github.com/mrdoob/Starter-Kit-Racing), while keeping the project on the current Next.js App Router stack.

The visual framing is an unbranded tabletop toy-racing study: a close third-person chase view of the yellow truck, a woodland circuit on a deep teal tabletop, slate asphalt, dirt/gravel runoff, continuous white edges, alternating red-and-white curbs, a staggered start grid, yellow corner bollards, animated guide arrows and marshal flags, and a checkered finish gantry. Three alternating pairs of striped, collidable pylons form a slalom on the opening straight; driving directly down the center hits them, while each gate leaves a truck-width path between its pylons. The truck keeps the Kenney body but gains a rear wing, tail lamps, bumper, and larger outboard tires with visible hubs. The default 124-tile circuit is about 929 scene meters around, 2.7 times the preceding loop: a long slalom straight leads into linked northern bends, a western forest run, and a long southern return with several more corner approaches for drifting. Campsites, parked trucks, rocks, grass, and a wooded infield distinguish the different sections. A compact instrument strip keeps the road visible. It does not use LEGO logos, copied branding, minifigures, or third-party set designs.

## Play

```bash
npm install
npm run dev
```

Drive with `WASD` or arrow keys: left/right steer, up accelerates, and down brakes before reversing. Touch buttons appear for touch-capable devices. `Esc` pauses the race. The camera follows from behind and above, keeping the full truck visible and looking ahead into the road. Steer between the three slalom gates on the opening straight, follow the yellow corner markers, and complete the whole circuit before crossing the checkered gate in the forward direction. Timing begins with your first driving input; best laps and tire marks persist per map when browser storage is available. Speed is the rigid body's actual horizontal velocity in scene meters per second.

The race score awards points once per road section when you drive forward through the circuit in order, including the slalom section; the pylons do not add a separate bonus. Keep moving cleanly to raise the multiplier (up to 4×); stopping, reversing, or leaving the road breaks the streak. A validated full lap adds a bonus, with extra points for a new best lap. The score card shows your current run and per-map personal best; local storage is optional, so racing still works if it is unavailable. The updated default circuit uses a new record ID so old obstacle-free lap and score records remain saved but do not compete with slalom runs.

The five-speed automatic gearbox shifts for you. The HUD shows the current gear (`R` in reverse), engine RPM, and a rev bar. Revs build within each gear and drop when it shifts up; a brief engine-load dip makes the change audible without a separate shift sample. An unobstructed full-throttle launch reaches fifth near top speed, around 6.5 seconds rather than immediately. Actual forward speed controls shifts, so a barrier cannot send a stationary car through all five gears; stalled revs are capped. The engine and skid sounds are deliberately softer, and smoke/tire marks follow actual sideways travel. This is an arcade sound/gear model, not a drivetrain or traction simulation.

## Architecture

- `src/app/page.tsx` is a server App Router page with a single small client boundary in `src/components/PistKajGame.tsx`.
- `src/main.ts` is strict TypeScript orchestration: it creates the scoped UI, loads public assets, configures current Three.js WebGL lighting, owns cleanup, and connects controls, vehicle physics, camera, timing, and telemetry.
- The third-person camera follows the vehicle's true `+Z` heading from local `(0, 2.45, -3.5)` and looks toward `(0, 0.5, 1.3)`. Frame-rate-independent position and look smoothing settle quickly without inheriting impact velocity or body roll; large discontinuities snap to the vehicle. The 58-degree field of view widens by up to 4 degrees with actual speed; that effect is disabled for `prefers-reduced-motion`.
- `src/game/racing/` is strict TypeScript: typed vehicle/physics, track codec, GLTF loader, smoke, skid marks, audio orchestration, and anti-cheat lap tracking. The procedural AudioWorklet remains a standalone JavaScript file at `public/worklets/EngineWorklet.js`, because the browser loads it directly through `AudioWorklet.addModule`.
- `public/models`, `public/audio`, and `public/sprites` contain the original runtime assets, served beneath the configured base path.
- `src/game/racing/timing.ts` requires every non-finish track cell before a bounded, forward finish-line crossing can complete a lap. It stores the best lap under a per-map localStorage key, with focused tests in `src/game/rules.test.ts`.
- `src/game/racing/Scoring.ts` consumes actual position and velocity for one-time, in-order road progress points and a clean-driving multiplier. Only a lap accepted by `LapTracker` pays the completion bonus. Best score uses a separate per-map storage key; scoring edge cases have focused tests in `src/game/scoring.test.ts`.
- `Track.ts` defines the connected 124-tile default loop, instances the original forest and campsite tiles around its footprint, and adds a tabletop, corner guidance, finish gantry, and default-only slalom. A single pylon layout descriptor places both the visible markers and the static crashcat colliders in `Physics.ts`; URL-selected custom maps remain obstacle-free. Asphalt, paint, and gravel runoffs follow the same straight and quarter-circle geometry. Off-road grass/rocks are instanced beyond the road; guide arrows pulse and marshal flags flutter while racing, with motion disabled for `prefers-reduced-motion`. These off-road details are visual, not new collision surfaces. `Physics.ts` retains the upstream segmented inner/outer corner walls. A topology regression checks each model's reciprocal road ports, one closed loop, both turn directions, and the long launch straight. The default circuit's versioned storage ID keeps previous lap, score, and tire-mark records separate; custom-map records retain their own IDs. Vehicle recovery returns to the loaded map's spawn and heading.
- `Transmission.ts` contains pure gear-selection/RPM logic, with ratios `3.3 / 2.45 / 1.8 / 1.26 / 1` and reverse `3.2`. Full throttle shifts up at 6200 RPM and down below 3000; lighter throttle uses 5000/2300 RPM. `Vehicle.ts` applies a 0.7-second shift dwell and a 180 ms load cut. Actual forward travel selects gears; modeled wheel speed gives responsive revs but is capped near road speed on impact. RPM stays between 1000 and 6700. Wheel spin follows actual forward distance traveled rather than frame count or throttle; front steering pivots keep wheel-world anchors stable for smoke and skid marks. `Audio.ts` feeds RPM/load into the engine worklet, whose treble/rasp and random overrun pops were reduced or removed. Acceleration is less abrupt; the collision shape is unchanged. Drift effects reflect lateral travel, not steering angle alone.
- `DriftMarks.ts` uses bounded geometry rings without per-frame vector allocation, breaks strokes when grip returns or the vehicle resets, and saves per-map marks on page hide and cleanup. `Particles.ts` passes each smoke particle's size and opacity into the points shader so inactive pool slots remain invisible.

The default map uses crashcat `0.0.5` rather than the upstream `0.0.3` browser import. The runtime uses `LightProbeGridWebGL`, the current Three.js WebGL counterpart, rather than the WebGPU-only `LightProbeGrid` upstream import.

## Exam talking points

1. A real rigid-body driving loop runs in `requestAnimationFrame`, with crashcat straight and curved collision walls rather than position-only movement.
2. A third-person chase camera uses the vehicle quaternion and smooth follow targets to keep the toy truck visible through steering and collisions. A small automatic gearbox provides hysteresis and shift dwell; its RPM/load controls the procedural engine's firing rate and timbre rather than playing a fixed audio sample.
3. Score follows actual ordered road progress, not throttle or wheel spin. A bounded clean-driving combo and validated lap bonuses give the long circuit an arcade objective without a server or account.
4. A connected GLB modular track and instanced scenery are loaded rather than procedurally faked; primitive trackside geometry makes bends and the finish readable while driving. Three alternating slalom gates on the default straight share one layout for visual pylons and collision boxes, requiring an actual weave instead of a straight centerline drive. The same codec permits URL-selected custom maps without those default-only obstacles.
5. The UI is scoped to the React host—no body/head injection—and cleanup cancels animation, input/touch listeners, audio, textures, materials, geometries, and the WebGL context for React Strict Mode.
6. The project uses the latest installed Next.js `16.4.2`, React `19.3.0`, Three.js `0.186.1`, and crashcat `0.0.5`.

## Credits and license

This project includes and adapts the MIT-licensed [Starter Kit Racing](https://github.com/mrdoob/Starter-Kit-Racing) source by Kenney (2023) and mrdoob (2026). The complete upstream [MIT license](LICENSE) is preserved at the repository root.

Game models, textures, and related assets are by [Kenney](https://kenney.nl/) and are licensed CC0. The physics engine is [crashcat](https://github.com/isaac-mason/crashcat). `starter-kit-racing-source/` is temporary source-reference staging only and is not part of the shipped app; its standalone editor is deliberately not exposed because it has not been integrated into Next.

## Verification

```bash
npm run test
npm run typecheck
npm run lint
npm run build
```

## Netlify deployment

This client-side game builds to static files in `out/`, so it needs no serverless function or Git repository. After `npm run build`, deploy the folder with the Netlify CLI:

```bash
npx netlify-cli@latest login
npx netlify-cli@latest deploy --dir out --no-build
npx netlify-cli@latest deploy --dir out --no-build --prod
```

The first deploy creates or links a site and gives a preview URL; `--prod` publishes it at the site's main URL. An anonymous preview is also possible with `npx netlify-cli@latest deploy --dir out --no-build --allow-anonymous`, but Netlify requires you to claim that temporary site within one hour.

For a GitHub Pages project site at `/car-game/`, build with `NEXT_PUBLIC_BASE_PATH=/car-game npm run build` and publish `out/`. The base path is baked into the export, so rebuild without that variable for a root-hosted Netlify deployment.

The [GitHub Pages workflow](.github/workflows/pages.yml) builds and deploys the game automatically on pushes to `main`. In the repository's **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**. The project-site address is `https://mahyargdz.github.io/car-game/` once its first deployment succeeds. The two current Persian PDFs are in `output/pdf/`.
