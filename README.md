# Rain on a String — Tow living clouds by sand skiff to water 6 giant flowers on 12 deliveries with 2 rigs

[![make.fun · best-open-world-game-20261224-0000](https://make.fun/badge/best-open-world-game-20261224-0000.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![rank](https://make.fun/badge/best-open-world-game-20261224-0000/TanZhiYu98/best-open-world-game-20261224-0000/rank.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![reward](https://make.fun/badge/best-open-world-game-20261224-0000/TanZhiYu98/best-open-world-game-20261224-0000/reward.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)

A desert disk with a spindle at its centre and six giant flowers around its rim has gone dry. A living raincloud sits on a string at your side. Hook it to a sand skiff, tow it down a road, keep it wet enough to arrive, and pour it into the flower's mouth.

Play it: serve `game/` (`node serve.ts --port 8080`) and open `index.html`. No build step, no network, no assets: everything is drawn on one canvas from code.

## How to play

1. Walk to the dispatch board by the Spindle and press **E**. Pick a flower, a rig (Dart or Tank), a road (Salt cut or Dew arch) and, if you like, the weather you want at the halfway gate. Press **Accept route**.
2. Press **Q** beside the skiff to board, then drive. The gold ribbon on the road is your route; the minimap and compass show where it goes.
3. The cloud leaks 1 rain per 40 m (double on dunes). The halfway gate decides the rest: the Dew arch adds up to 24 rain (capped at the rig's tank), while any other crossing charges 20 (12 with wax). In the dust phase every crossing also pays 12, taken before the Dew arch bonus.
4. Park within 30 m of the flower with **Q**, walk to the gold socket ring on the ground (the prompt gives its distance and direction), press **E**, then hold **E** for two seconds. At least 40 rain (50 on rim jobs) opens the bloom.
5. Each new job pays 2 to 4 pearls: 2 for the bloom, 1 for 70 or more rain left, 1 for hooking within 85 s of accepting. Pearls buy wax (4) and bellows (5).

## Controls

| Input | Action |
| --- | --- |
| W A S D / arrows | Drive the skiff, or walk |
| Space | Brake |
| Shift | Spend wind for a short speed boost (4 s of wind in the tank; windsocks and vanes refill 1 s) |
| Q | Board or park the skiff (within 15 m) |
| E | Open the dispatch board, pump a well on foot (within 10 m), start and hold the pour |
| M | Rain atlas: click a flower or the Spindle, then Dew arch or Salt cut to pin a route (arrows move a dashed focus ring, Enter pins, Tab swaps branch). The branch of the job in progress locks 40 m before the fork mouth |
| J | Job log |
| Esc | Pause |
| F | Fullscreen |
| Mouse | Click any button; the minimap opens the atlas |

## What is actually in the game

These counts are the ones the code builds and the tests assert; nothing is quoted that is not real.

- 7 majors: the Spindle at the centre plus Bell, Fan, Crown, Horn, Cup and Coil on the rim. 6 are flowers.
- 12 roads of 1440 m each: 6 spokes from the Spindle and 6 rim links between neighbouring flowers. Each has two branches, the straight Salt cut and the longer Dew arch (1560 m).
- 156 minor stops: 24 windsocks, 48 wells, 48 vanes, 24 gates and 12 springs.
- 12 deliveries: 6 spoke jobs (40 rain needed) and 6 rim jobs (50 needed), each opened by watering the flower it starts from.
- 12 jobs × 2 branches × 2 rigs × 2 gate weathers = 96 route cases. The simulation matrix drives all 96 with the closed-loop pilot: 78 arrive with enough rain, 18 are predicted short by the trip model and fail for exactly the predicted reason.
- Steering feel, all derived from the simulation state: the rider leans up to about 20° into a turn (the hull rolls half as far), the cloud swings up to about 80 px to the outside of the turn on a taut diagonal rope and surges or drags when you brake or accelerate, and the skiff leaves a pair of dark runner tracks for roughly its last 175 m, with sand spray thrown from both runners (wider on the outside of a turn). The camera sits close behind the skiff, so only the nearest ~25 m of track is on screen. Lean and cloud lag are off with reduced motion.
- Fixed 60 Hz, seed 2412, progress saved to `localStorage` (memory fallback when it is unavailable).

## Tools and tests

- `node tools/probes.mjs` runs 28 tests. The first 14: world geometry, trip arithmetic, determinism, save and resume, the 96-case matrix, the all-12 campaign (with ±6 tick input jitter), economy, fork continuations, the dusty rim rescue, wind, disk-crossing time, first-task pacing, exit discovery and corrupt-save coercion. The next 6 are regressions for review findings: F1 back to roam after a failed pour, F2 the socket ring and prompt, F3 the job log with missing rig metadata, F4 branch lock after the fork and the recorded gate lane, F5 atlas click/Enter/focus ring/Spindle pin, F6 fork-label, crown-flag and skiff-chip overlap at sampled ticks. The next 4 cover movement and lifecycle: L1 progress, purchases and the weather offset survive save, fresh state and Continue (the save stores the effective clock, so a save at tick > 0 resumes in the same phase with the same seconds left); L2 a blur clears held keys, queued taps, queued clicks and the pointer; L3 four matched tapes from one cruising state (straight, steer right, steer left, brake) are asserted apart in bank, cloud lag, trail curvature and speed; L4 the track trail is bounded, survives the snapshot/retry round trip and is deterministic. The last 4 are second-round review regressions: R1 a boot-time reduced-motion preference survives New and Continue (no bank, no cloud lag when steering), R2 dispatch relocating the skiff clears the trail, R3 the track ribbon splits at a rejected projection instead of joining two stretches, R4 a save at tick 5228 in dust resumes in dust with the same seconds left.
- `node tools/browser.mjs chain` drives real Chrome input events through the loop at 1280×720 and 1024×768 (28 checks: menu, board, mouse accept, walking, boarding, driving, a real D key banking the rider and swinging the cloud, parking, blur, atlas branch and flower pins, log, pause, no console errors, no external requests, HUD layout and minimap click at 1024×768). It does not exercise: the hold-release-resume pour, the help screen, Retry, fail then Back to roam, the socket ring in the real canvas (the probes draw it into a recording context), win and reset, page reload, fullscreen, a real dust-phase inspection, or a real window blur.
- `node tools/browser.mjs shots` replays the tapes in `shots.json` and captures `screenshots/`.
- `node main.ts` copies `game/` and `screenshots/` to `$MAKEFUN_OUTPUT_DIR` (default `/output`) and writes `dossier.json`.
- Hooks for automation: `window.render_game_to_text()` and `window.advanceTime(ms)`.

## Known limits

- The cover and bloom screenshots are captured through the same input path as play; frame 3 is captured in the dust phase because a Dew arch Dart trip outlasts the 75 s clear window.
- The pilot that drives the tests steers to a point 70 m down the road rather than to the next road vertex, and brakes 32 m from the flower rather than 10 m, because the park radius is 30 m.
- The atlas numbers are dispatch estimates (a full tank at the start of the road), not a forecast of what is left of a trip under way; the gate lane in the job log is the one the skiff physically crossed.
- "Back to roam" after a failed pour abandons that cloud for good; only Retry keeps the job (on the fail screen, or Esc → Retry job while a job is live).
- No sound.
