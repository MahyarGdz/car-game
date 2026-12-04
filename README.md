# Pine Circuit

Pine Circuit is a browser kart racer with solo time trials and private two-player races. It uses Next.js, Three.js, and crashcat. The default loop has 88 tiles, 16 bends, and a clear launch straight. Paint, curbs, guide signs and visible barriers make the racing line easy to read from the chase camera.

## Play

```bash
npm install
npm run dev
```

Choose Pine Runner for balanced handling, Ember for top speed, or Glacier for quicker steering. Each kart has its own engine note. To switch during an attempt, pause and choose **End run and change kart**. Best laps and scores are kept separately for each kart and course.

Choose **Try Speedway** for long straights and speeds above 200 km/h. Ember can reach about 300 km/h with nitro. Use the distance boards to brake before a bend. Return to **Forest Circuit** for the tighter woodland course.

| Control | Action |
| --- | --- |
| W or ↑ | Accelerate |
| A / D or ← / → | Steer |
| S or ↓ | Brake, then reverse when nearly stopped |
| Space | Hold while turning to drift. Release a charged drift for a short turbo |
| Shift | Hold while accelerating to use nitro |
| Esc | Pause or resume |

Touch devices have separate steering, throttle, brake, drift and nitro buttons. Every three clean road sections refill part of the nitro reserve. Press Drift while steering to build charge, then release when a tier lights up to collect a turbo and more nitro. Scoring follows your forward progress around the course, and a clean lap adds bonus points. Best lap, best score and tire marks persist when browser storage is available.

## Race a friend

Open the [game](https://car-game.sakooapps.ir/?course=speedway), choose a course and kart, and select **Race a friend**. Copy the invite link and send it to the other player. They open it, choose their kart, and select **Join private race**. Once both players select **Ready up**, the host can select **Start race**. Both players get the same countdown, see each other on track, and race one lap. Forest Circuit and Pine Speedway support private rooms.

Keep the host tab open throughout the race. Anyone who has the link can occupy the second seat. Leaving during an active race ends the match. The online karts pass through each other, and each browser handles its own driving physics and lap validation. Solo records are saved separately.

The SakooCloud deployment serves the game and its WebSocket relay from the same origin. The included Dockerfile runs both on port 80. Rooms live in memory on one replica. Restarting the process closes active rooms.

The standalone static build uses PeerJS public signaling to connect the two browsers over WebRTC. No account is needed to play. On networks that block peer connections, the game operator can run the included WebSocket relay. With Node.js 24 or newer:

```bash
npm ci
npm run start:rooms
```

The relay listens on port 8080 by default. Use `PORT` to change it and `ROOM_ORIGINS` for a comma-separated list of permitted browser origins. Place the service behind HTTPS with WebSocket upgrades enabled and set `NEXT_PUBLIC_RACE_SERVER=wss://your-host/ws` when building the game. For local testing, use `NEXT_PUBLIC_RACE_SERVER=ws://localhost:8080/ws npm run dev`. For Pages, set the repository Actions variable `RACE_SERVER_URL` to the public WebSocket URL to use the relay on the next build.

## Architecture

- `src/app/page.tsx` mounts the client game. `src/main.ts` owns the WebGL scene, inputs, HUD, chase camera and cleanup. Physics advances in fixed 60 Hz steps. The chase camera renders an interpolated kart pose between steps.
- `src/game/racing/Vehicle.ts` applies torque to a crashcat sphere. Actual velocity and sideways slip drive the speed display, engine load, skids and drift charge. `KartModel.ts` builds the original open kart with independent wheel pivots, a driver, and twin exhausts.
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
