# Bastion 70K

3D castle siege game: up to 10,000 soldiers a side. TypeScript, Vite, Three.js for the battlefield, React for the panels,
Cloudflare Workers + D1 for share links.

```bash
npm install
npm run db:migrate:local   # once: makes the local database for share links
npm run dev                # http://localhost:5173
npm run build              # type check + production build
```

Everything runs on this computer. If the database is missing, share links are kept in the browser instead.

## Where things are

- `src/sim/`: the battle, no browser code. `config.ts` has every number (unit stats, prices, costs, caps, limits) and the orders;
  `terrain.ts` the maps and how high the ground is; `presets.ts` the ready-made castles and armies; `missions.ts` the missions.
- `src/worker/`: runs the battle in a Web Worker and sends what changed to the page.
- `src/three/`: the battlefield. `stage.ts` has the camera, the light and the mouse aim, and shows plans and battles; `crowd.ts` moves
  the soldiers, `models.ts` holds their shapes, `castle.ts` and `land.ts` the scenery, `marks.ts` the coloured marks on the ground,
  `weather.ts` the time of day, rain, snow, fog and torches (looks only, they don't change the battle).
- `src/app/`: `game.ts` has the plans, the tools and undo; `App.tsx` the panels; plus sound, saving and loading.
- `worker/index.ts`: the API (`/api/blueprints`, `/api/battles`).

## Adding a map or a mission

- Map: add it to `MAPS` in `config.ts`, its ground in `make()` and its hills in `height()` in `terrain.ts`.
- Mission: add it to the list in `missions.ts`: your side, the limits, the enemy and three star rules.

A squad in a saved plan is one number: the kind of soldier plus 32 for each step of its order (`squadOf` in `config.ts`).

## Changing the balance

Edit `src/sim/config.ts`. Raise `SIM_VERSION` with it, so old replay links warn that they may end differently.

For 70,000 a side: `SOLDIER_LIMIT = 70000`, `SQUAD_SIZE = 100`, then rebalance. Saved plans count in squads, so old ones grow tenfold.

## Before going online

`wrangler d1 create bastion-70k`, put its id in `wrangler.jsonc`, run the migration with `--remote`, and give the Worker an address
(`workers_dev` is off).
