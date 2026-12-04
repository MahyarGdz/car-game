# Pine Circuit

Pine Circuit is a browser kart racer with solo time trials and private races for two to four drivers. It uses Next.js, Three.js, and crashcat. The default loop has 88 tiles, 16 bends, and a clear launch straight. Paint, curbs, guide signs and visible barriers make the racing line easy to read from the chase camera.

## Play

```bash
npm install
npm run dev
```

Choose Pine Runner for balanced handling, Ember for top speed, or Glacier for quicker steering. Each kart has its own engine note. Use **Sound on** or **Sound off** in the top corner to toggle all game audio. Your choice is saved on this browser. To switch during an attempt, pause and choose **End run and change kart**. Best laps and scores are kept separately for each kart and course.

Choose **Try Speedway** for long straights and speeds above 200 km/h. Ember reaches about 274 km/h on throttle and 328 km/h with nitro on level pavement. Use the distance boards to brake before a bend. Choose **Forest Circuit** for sweeping woodland bends, or **Coastal Pass** for a 3.55 km lap across a sea bridge and up a mountain ridge. On level pavement the three karts reach about 95–110 km/h on Forest and custom tracks, and 125–147 km/h on Coastal Pass. Coastal nitro raises that to about 152–170 km/h. Two Persian roadside signs appear around each circuit, including custom tracks.

| Control | Action |
| --- | --- |
| W or ↑ | Accelerate |
| A / D or ← / → | Steer |
| S or ↓ | Brake, then reverse when nearly stopped |
| Space | Hold while turning to drift. Release a charged drift for a short turbo |
| Shift | Hold while accelerating to use nitro |
| Esc | Pause or resume |

Brake before turning in. As you release the brake, the tires have more grip available for cornering. In a drift, ease off the throttle and steer toward the slide to straighten the kart.

Touch devices have separate steering, throttle, brake, drift and nitro buttons. Every three clean road sections refill part of the nitro reserve. Press Drift while steering to build charge, then release when a tier lights up to collect a turbo and more nitro. Scoring follows your forward progress around the course, and a clean lap adds bonus points. Best lap, best score and tire marks persist when browser storage is available.

## Race with friends

Open the [game](https://car-game.sakooapps.ir/?course=speedway), choose a course and kart, enter an optional multiplayer name, and select **Race with friends**. Copy one invite link and send it to up to three friends. Each opens it, chooses a kart, and selects **Join private race**. With at least two players on the grid, the host can select **Start race** once everyone selects **Ready up**. Each start and rematch shuffles the grid. Small nameplates identify the drivers above their karts. Everyone shares a countdown and races three laps. Each lap requires a full circuit and a forward finish-line crossing. The room panel shows each driver’s lap. The track map shows your heading arrow and the numbered positions of the other drivers. Open **Room** during the race to see who is connected, who finished, and who recently left. The host can select **Restart race** from the room panel during a race, or **Race again** on the results screen. Everyone keeps their seat and readies up for the next start using the same invite. Kart contact transfers momentum between drivers, with off-center impacts turning the karts. Forest Circuit, Pine Speedway, and Coastal Pass support private rooms.

Keep the host tab open throughout the race. Anyone with the invite can occupy an open seat before the countdown. If a guest leaves during a race, the others keep racing while at least two remain. If the host leaves, the room closes. The room resolves contact between karts. Each browser advances its own driving physics and checks its lap progress. Solo records are saved separately.

The SakooCloud deployment serves the game and its WebSocket relay from the same origin. The included Dockerfile runs both on port 80. Rooms live in memory on one replica. Restarting the process closes active rooms.

The standalone static build uses PeerJS public signaling to connect the drivers’ browsers over WebRTC. No account is needed to play. On networks that block peer connections, the game operator can run the included WebSocket relay. With Node.js 24 or newer:

```bash
npm ci
npm run start:rooms
```

The relay listens on port 8080 by default. Use `PORT` to change it and `ROOM_ORIGINS` for a comma-separated list of permitted browser origins. Place the service behind HTTPS with WebSocket upgrades enabled and set `NEXT_PUBLIC_RACE_SERVER=wss://your-host/ws` when building the game. For local testing, use `NEXT_PUBLIC_RACE_SERVER=ws://localhost:8080/ws npm run dev`. For Pages, set the repository Actions variable `RACE_SERVER_URL` to the public WebSocket URL to use the relay on the next build.

## Architecture

- `src/app/page.tsx` mounts the client game. `src/main.ts` owns the WebGL scene, inputs, HUD, chase camera and cleanup. Physics advances in fixed 60 Hz steps. The chase camera follows the interpolated kart and looks slightly toward its direction of travel during a slide.
- `src/game/racing/Vehicle.ts` applies torque to a crashcat sphere. Front and rear tire forces turn and slow the kart using slip angle, available grip and weight transfer. Measured velocity drives the speed display and suspension, and actual sideways slip earns drift charge. `KartModel.ts` builds the original open kart with independent wheel pivots, a driver, and twin exhausts.
- `Track.ts` builds the course surface and barriers with instanced geometry. Collider placement and rendered rail placement share the same dimensions. `TrackPath.ts` uses that asphalt geometry to distinguish the road from the shoulder. Encoded custom maps keep their own record IDs.
- `Transmission.ts`, `Audio.ts`, and `public/worklets/EngineWorklet.js` turn transmission speed, RPM, throttle load and nitro into a live engine sound. Collision audio uses closing speed into the contact rather than the kart's throttle.
- `timing.ts` validates ordered track visits and finish crossings. `Scoring.ts` awards ordered progress and clean driving points. `DriftMarks.ts` persists a bounded number of marks per map.

## Credits and license

This project adapts the MIT licensed [Starter Kit Racing](https://github.com/mrdoob/Starter-Kit-Racing) by Kenney and mrdoob. The complete [MIT license](LICENSE) is preserved. The woodland models and other original Starter Kit assets are by [Kenney](https://kenney.nl/) and are licensed CC0. The physics engine is [crashcat](https://github.com/isaac-mason/crashcat).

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
