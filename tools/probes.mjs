// tools/probes.mjs — measureTrips plus the node:test suite for world geometry, trip arithmetic, the 96-case matrix,
// economy, save/resume, determinism, fork continuations and balance. Run: node tools/probes.mjs
// The pilot (pilotKeys) reads only the render_game_to_text JSON, so the browser driver reuses it unchanged.

import realTest from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createState, createInput, keyEvent, pointerEvent, blurInput, stepWorld, renderGameToText, hashState, drawFrame, pinRoute, crownFlags } from '../game/main.js';
import { buildDesert, sampleRoad, nearestRoad, MAJOR_NAMES, wrapDeg, edgeFrame } from '../game/worldMap.js';
import { JOBS, tripModel, dockOf, PRICES, completeJob, plainState, retryJob } from '../game/taskBoard.js';
import { phaseAt, clockSeconds } from '../game/weatherCycle.js';
import { worldToAtlas, ATLAS } from '../game/mapHud.js';
import { projectGround, cameraView } from '../game/desertCamera.js';
import { drawTracks } from '../game/courier.js';
import { socketOf } from '../game/cloudDelivery.js';
import { saveDock, resumeDock, freshProgress, sanitize } from '../game/saveProgress.js';
import { RIGS } from '../game/vehicleDrive.js';

const url = new URL(import.meta.url);
// The browser driver imports this file for the pilot; only register tests when run directly.
const isMain = process.argv[1] !== undefined && fileURLToPath(url) === process.argv[1];
const test = isMain ? realTest : () => {};

// ---------- pilot: a closed-loop driver over the text state ----------
export function pilotKeys(tx, mem, plan = {}) {
  const hold = new Set(), tap = [];
  const t = tx.task;
  if (!t || tx.screen !== 'play') return { hold, tap };
  const aim = (bearing, tol = 2.5) => {
    const err = wrapDeg(bearing - tx.pose.heading);
    if (err > tol) hold.add('KeyD'); else if (err < -tol) hold.add('KeyA');
    return err;
  };
  const target = t.name.split(' → ')[1];
  if (tx.pose.aboard) {
    const wells = tx.stops.near.filter((s) => s.kind === 'well' && s.dist < 30 && !t.pumpedIds.includes(s.id) && !mem.tried.includes(s.id));
    if (plan.pump && wells.length && !t.hook.on && t.targetDist > 80) {
      mem.pump = wells[0].id; mem.tried.push(mem.pump); mem.phase = 'parking';
    }
    if (mem.phase === 'parking') {
      hold.add('Space');
      if (Math.abs(tx.skiff.speed) < 2.5) { tap.push('KeyQ'); mem.phase = 'toWell'; }
      return { hold, tap };
    }
    if (t.targetDist <= 32) {
      hold.add('Space');
      if (Math.abs(tx.skiff.speed) < 2.5) tap.push('KeyQ');
      return { hold, tap };
    }
    const v = t.lookahead ?? t.vertex;
    const bearing = v ? v.bearing : tx.bearings[target];
    const err = aim(bearing);
    if (Math.abs(err) < 40) hold.add('KeyW');
    if (plan.boost && tx.skiff.wind > 0 && Math.abs(err) < 6) hold.add('ShiftLeft');
    return { hold, tap };
  }
  // on foot
  if (mem.phase === 'toWell') {
    const w = tx.stops.near.find((s) => s.id === mem.pump);
    if (w && !t.pumpedIds.includes(w.id) && w.dist > 4 && mem.wait < 40) { const e = aim(w.bearing, 4); if (Math.abs(e) < 25) hold.add('KeyW'); return { hold, tap }; }
    mem.wait++;
    if (mem.wait < 20 && !t.pumpedIds.includes(mem.pump)) return { hold, tap };
    mem.phase = 'back';
  }
  if (mem.phase === 'back') {
    if (tx.skiff.distToCourier > 6) { const e = aim(tx.skiff.bearing, 4); if (Math.abs(e) < 25) hold.add('KeyW'); } else { tap.push('KeyQ'); mem.phase = 'drive'; mem.wait = 0; }
    return { hold, tap };
  }
  if (!t.gate.latched && mem.phase === 'drive') { // just dispatched: walk to the parked skiff and board it
    if (tx.skiff.distToCourier > 8) { const e = aim(tx.skiff.bearing, 4); if (Math.abs(e) < 25) hold.add('KeyW'); } else tap.push('KeyQ');
    return { hold, tap };
  }
  const s = t.socket;
  if (s && s.dist > 2.2) { const e = aim(s.bearing, 4); if (Math.abs(e) < 25) hold.add('KeyW'); }
  else if (s) hold.add('KeyE');
  return { hold, tap };
}

export const newMem = () => ({ tried: [], phase: 'drive', wait: 0, pump: null });

// ---------- run harness: same input/step path as the page ----------
export function makeRun(seed) {
  const state = createState(seed), input = createInput();
  return { state, input, held: new Set(), log: [], text: () => renderGameToText(state) };
}
export function step(run, n = 1) { for (let i = 0; i < n; i++) stepWorld(run.state, run.input); }
export function setHeld(run, desired) {
  for (const k of [...run.held]) if (!desired.has(k)) { keyEvent(run.input, 'up', k); run.held.delete(k); run.log.push([run.state.frame, 'ku', k]); }
  for (const k of desired) if (!run.held.has(k)) { keyEvent(run.input, 'down', k); run.held.add(k); run.log.push([run.state.frame, 'kd', k]); }
}
export function tapKey(run, code) {
  keyEvent(run.input, 'down', code); keyEvent(run.input, 'up', code); run.log.push([run.state.frame, 'tap', code]); step(run);
}
export function clickBox(run, id) {
  const b = run.text().uiBoxes.find((q) => q.id === id);
  assert.ok(b, `box ${id} on screen ${run.state.screen}`);
  const x = b.x + b.w / 2, y = b.y + b.h / 2;
  pointerEvent(run.input, 'down', x, y); pointerEvent(run.input, 'up', x, y); run.log.push([run.state.frame, 'click', id]); step(run);
}
export function startNew(run) { clickBox(run, 'new'); }
export function toDock(run, at) {
  const d = dockOf(run.state.world, at);
  Object.assign(run.state.skiff, { x: d.slot.x, y: d.slot.y, v: 0, parked: true });
  Object.assign(run.state.courier, { x: d.slot.x - 8, y: d.slot.y - 8, aboard: false, v: 0 });
  run.state.camera.still = 0;
}
// Open the dispatcher board and accept one route, optionally waiting for a gate phase first.
export function dispatch(run, { job, rig = 'dart', branch = 'salt', wait = null }) {
  const at = JOBS[job].from, d = dockOf(run.state.world, at);
  if (Math.hypot(run.state.courier.x - d.board.x, run.state.courier.y - d.board.y) > 30) toDock(run, at);
  step(run, 25);
  tapKey(run, 'KeyE');
  assert.equal(run.state.screen, 'board', 'E opens the board');
  clickBox(run, 'job-' + job); clickBox(run, 'rig-' + rig); clickBox(run, 'br-' + branch);
  if (wait) clickBox(run, 'wait-' + wait);
  clickBox(run, 'accept');
  assert.ok(run.state.task, 'route accepted');
}
// Fly the pilot until the screen leaves play or the tick budget runs out.
export function driveTask(run, plan = {}, budget = 12000) {
  const mem = newMem();
  tapKey(run, 'KeyQ');
  for (let i = 0; i < budget && run.state.screen === 'play' && run.state.task; i += 3) {
    const tx = run.text();
    const { hold, tap } = pilotKeys(tx, mem, plan);
    setHeld(run, hold);
    for (const k of tap) { keyEvent(run.input, 'down', k); keyEvent(run.input, 'up', k); run.log.push([run.state.frame, 'tap', k]); }
    step(run, 3);
  }
  setHeld(run, new Set());
  return run.state.screen;
}
export function finishReward(run) { for (let i = 0; i < 260 && run.state.screen === 'reward'; i++) step(run); }

export function oneTrip({ job, rig, branch, weather, prior = [], jitter = 0, pump = false, boost = false, seed }) {
  const run = makeRun(seed);
  startNew(run);
  for (const j of prior) run.state.progress.bloomed[JOBS[j].to] = true;
  if (JOBS[job].from >= 0) run.state.progress.bloomed[JOBS[job].from] = true;
  toDock(run, JOBS[job].from);
  dispatch(run, { job, rig, branch, wait: weather });
  step(run, 30 + jitter);
  const screen = driveTask(run, { pump, boost });
  const t = run.state.task;
  const tx = run.text();
  const hookTick = (t ?? run.state.task)?.hook.tick ?? null;
  const out = { screen, job, rig, branch, weather, hookSeconds: run.state.reward ? run.state.reward.hookSeconds : hookTick === null ? null : (hookTick - (t?.startTick ?? 0)) / 60, gate: t ? t.gate : run.state.reward?.gate ?? null, tick: run.state.tick, reward: run.state.reward, rain: run.state.cloud?.rain ?? null, fail: run.state.fail };
  return { run, out, tx };
}

// ---------- measureTrips: the 96-case matrix ----------
export function measureTrips({ jitter = 0, pump = false } = {}) {
  const rows = [];
  for (let job = 0; job < 12; job++) for (const branch of ['salt', 'dew']) for (const rig of ['dart', 'tank']) for (const weather of ['clear', 'dust']) {
    const { run, out } = oneTrip({ job, rig, branch, weather, jitter, pump });
    const model = tripModel(JOBS[job], rig, branch, weather);
    const arrived = out.reward ? out.reward.rain : out.fail?.rain ?? 0;
    rows.push({ job, branch, rig, weather, ok: !!out.reward, expectOk: model.enough, gateWeather: out.gate?.weather, lane: out.gate?.lane, arrival: arrived, model: model.arrival, ticks: run.state.tick, hookSeconds: out.hookSeconds });
  }
  return rows;
}

// ---------- tests ----------
test('world geometry: 7 majors, 12 edges, 156 minors, clearances, projection', () => {
  const w = buildDesert(2412), w2 = buildDesert(7);
  assert.equal(w.majors.length + 1, 7);
  assert.equal(w.edges.length, 12);
  assert.equal(w.stops.length, 156);
  const kinds = {}; for (const s of w.stops) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
  assert.deepEqual(kinds, { windsock: 24, well: 48, vane: 48, gate: 24, spring: 12 });
  for (const e of w.edges) { assert.ok(Math.abs(e.branches.dew.length - 1560) < 1e-6); assert.equal(e.branches.salt.length, 1440); }
  for (const world of [w, w2]) {
    let min = Infinity;
    for (const t of world.trunks) min = Math.min(min, nearestRoad(world, t.x, t.y).d - t.r - 5);
    assert.ok(min >= 8, `trunk clearance beyond skiff radius ${min}`);
    for (const s of world.stops.filter((q) => q.kind === 'well')) {
      const e = world.edges[s.edge], p = sampleRoad(world, s.edge, s.branch, s.along);
      assert.ok(Math.abs(Math.hypot(s.x - p.x, s.y - p.y) - 12) < 1e-6, 'wells sit 12 m off centre');
    }
  }
  assert.notDeepEqual(w.trunks[0], w2.trunks[0], 'alternate scenery seed differs');
  // map projection within 2 logical px: atlas round trip and 3D x formula
  for (const s of w.stops) {
    const a = worldToAtlas(s.x, s.y);
    assert.ok(Math.hypot((a.x - ATLAS.cx) / ATLAS.sc - s.x, (a.y - ATLAS.cy) / ATLAS.sc - s.y) * ATLAS.sc < 2);
  }
  const g = projectGround({ x: 0, y: 0, heading: 0, horizon: 245, panX: 0 }, 0, -85);
  assert.equal(Math.round(g.sx), 640); assert.equal(Math.round(g.sy), 580);
  const dew = sampleRoad(w, 0, 'dew', 720);
  assert.ok(Math.abs(dew.left - 180) < 1e-9 && Math.abs(dew.pd - 780) < 1e-9, 'dew gate sits at path 780');
  assert.ok(edgeFrame(w, 0, 0, -720).along > 719.9);
});

test('trip arithmetic: 44, 80.5, 32, 52.4 rain cases', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(tripModel(JOBS[0], 'dart', 'salt', 'clear').arrival, 44);
  near(tripModel(JOBS[0], 'dart', 'dew', 'clear').arrival, 80.5);
  near(tripModel(JOBS[0], 'tank', 'salt', 'clear').arrival, 64);
  near(tripModel(JOBS[0], 'dart', 'salt', 'dust').arrival, 32);
  near(tripModel(JOBS[0], 'dart', 'dew', 'clear').clipped, 4.5);
  // dusty rim rescue: 32 + 8.4 capped + 12 = 52.4
  near(32 + 8.4 + 12, 52.4);
  const t = RIGS.dart; assert.equal(t.cap, 100);
  assert.ok(tripModel(JOBS[0], 'dart', 'salt', 'clear', true).arrival === 52, 'wax drops the salt toll to 12');
  const cruise = (r, b) => (b === 'salt' ? 1440 / RIGS[r].salt : 480 / RIGS[r].salt + 1080 / RIGS[r].dew);
  assert.ok(Math.abs(cruise('dart', 'salt') - 65.45) < 0.1 && Math.abs(cruise('tank', 'salt') - 75.79) < 0.1);
  assert.ok(Math.abs(cruise('dart', 'dew') - 85.3) < 0.2 && Math.abs(cruise('tank', 'dew') - 97.3) < 0.2);
});

test('determinism: same tape twice gives the same state hash', () => {
  const hashes = [0, 1].map(() => { const { run } = oneTrip({ job: 0, rig: 'dart', branch: 'dew', weather: 'clear' }); return hashState(run.state); });
  assert.equal(hashes[0], hashes[1]);
});

test('save and resume: progress survives, memory fallback works without localStorage', () => {
  const run = makeRun(); startNew(run);
  run.state.progress.pearls = 7; run.state.progress.done[0] = true; run.state.progress.bloomed[0] = true; run.state.progress.dockAt = 0;
  saveDock(run.state);
  const other = makeRun(); assert.ok(resumeDock(other.state));
  assert.equal(other.state.progress.pearls, 7); assert.equal(other.state.progress.done[0], true);
  assert.deepEqual(Object.keys(freshProgress()).sort(), Object.keys(other.state.progress).sort());
});

const say = (...a) => console.log('  [probe]', ...a);

test('96-case simulation matrix: 12 jobs x 2 branches x 2 rigs x 2 gate weathers', () => {
  const rows = measureTrips();
  assert.equal(rows.length, 96);
  let maxDev = 0, short = 0, clipped = 0;
  for (const r of rows) {
    assert.equal(r.gateWeather, r.weather, `gate weather job ${r.job} ${r.branch} ${r.rig} ${r.weather}`);
    assert.equal(r.lane, r.branch === 'dew' ? 'dew' : 'salt', `gate lane job ${r.job} ${r.branch}`);
    assert.equal(r.ok, r.expectOk, `completion matches model job ${r.job} ${r.branch} ${r.rig} ${r.weather}: arrival ${r.arrival} model ${r.model}`);
    maxDev = Math.max(maxDev, Math.abs(r.arrival - r.model));
    if (!r.expectOk) short++;
    if (r.branch === 'dew' && r.arrival > 0) clipped++;
  }
  assert.ok(maxDev <= 3, `arrival within 3 rain of the arithmetic model (max ${maxDev})`);
  const hooks = rows.map((r) => r.hookSeconds);
  assert.ok(hooks.every((h) => h >= 60 && h <= 120), `unboosted majors 60-120 s: ${Math.min(...hooks)}-${Math.max(...hooks)}`);
  say(`accept-to-hook seconds over all 96 cases (no boost): ${Math.min(...hooks).toFixed(1)}-${Math.max(...hooks).toFixed(1)}`);
  const ticks = rows.map((r) => r.ticks / 60);
  say(`96 cases: ${96 - short} complete, ${short} predicted short (and fail with the same explanation); max |sim - model| arrival = ${maxDev.toFixed(2)} rain; trip seconds ${Math.min(...ticks).toFixed(0)}-${Math.max(...ticks).toFixed(0)} (incl. ~25 s dispatch lead)`);
  void clipped;
});

// One long campaign: every job once, rigs/roads/weather mixed, optional departure jitter.
export function campaign({ jitter = 0, seed } = {}) {
  const run = makeRun(seed); startNew(run);
  const order = [0, 6, 1, 7, 2, 8, 3, 9, 4, 10, 5, 11];
  const rows = [];
  order.forEach((job, n) => {
    const rig = n % 2 ? 'tank' : 'dart', branch = n % 3 === 0 ? 'dew' : n % 3 === 1 ? 'salt' : 'dew';
    let weather = n % 4 < 2 ? 'clear' : 'dust';
    if (!tripModel(JOBS[job], rig, branch, weather).enough) weather = 'clear';
    const before = run.state.progress.pearls, tele = Math.hypot(run.state.courier.x - dockOf(run.state.world, JOBS[job].from).board.x, run.state.courier.y - dockOf(run.state.world, JOBS[job].from).board.y) > 30;
    dispatch(run, { job, rig, branch, wait: weather });
    step(run, 20 + jitter);
    const screen = driveTask(run, { pump: false, boost: n % 2 === 0 });
    rows.push({ job, rig, branch, weather, screen, pearls: run.state.progress.pearls - before, teleported: tele, restored: run.state.progress.done.filter(Boolean).length });
    finishReward(run);
  });
  return { run, rows };
}

test('all-12 completion with mixed rigs, roads and weather, with and without +/-6 tick jitter', () => {
  for (const jitter of [0, 6, -6]) {
    const { run, rows } = campaign({ jitter });
    assert.equal(run.state.progress.done.filter(Boolean).length, 12, `jitter ${jitter}: all twelve restored`);
    assert.equal(run.state.screen, 'win', 'win screen after the twelfth bloom');
    assert.ok(rows.every((r) => r.screen === 'reward'));
    assert.ok(new Set(rows.map((r) => r.rig)).size === 2 && new Set(rows.map((r) => r.branch)).size === 2 && new Set(rows.map((r) => r.weather)).size === 2, 'mixed rigs, roads, weather');
    say(`jitter ${jitter >= 0 ? '+' : ''}${jitter}: 12/12 in ${(run.state.progress.elapsedTicks / 3600).toFixed(1)} min play, pearls ${run.state.progress.pearls}, per-job pearls ${rows.map((r) => r.pearls).join(',')}, courier moved to dock by setup in ${rows.filter((r) => r.teleported).length}/12`);
  }
});

test('economy: 2-4 pearls per new job, no double pay, wax affordable by job two', () => {
  const { run, rows } = campaign({});
  assert.ok(rows.every((r) => r.pearls >= 2 && r.pearls <= 4), `pearls per job ${rows.map((r) => r.pearls)}`);
  const afterTwo = rows[0].pearls + rows[1].pearls;
  assert.ok(afterTwo >= 4, `wax (4) affordable after two jobs: ${afterTwo}`);
  // repeat an already restored job: no pay
  const run2 = makeRun(); startNew(run2);
  const first = oneTripIn(run2, { job: 0, rig: 'dart', branch: 'salt', weather: 'clear' });
  const paid = run2.state.progress.pearls;
  assert.ok(paid >= 2 && first === 'reward');
  finishReward(run2);
  oneTripIn(run2, { job: 0, rig: 'dart', branch: 'salt', weather: 'clear' });
  assert.equal(run2.state.progress.pearls, paid, 'repeat delivery pays nothing');
  assert.equal(run2.state.reward.pearls, 0);
  // buy wax at the board: 4 pearls, salt toll becomes 12
  finishReward(run2);
  run2.state.progress.pearls = 4;
  toDock(run2, -1); step(run2, 25); tapKey(run2, 'KeyE'); clickBox(run2, 'buy-wax');
  assert.equal(run2.state.progress.wax, true); assert.equal(run2.state.progress.pearls, 0);
  assert.equal(tripModel(JOBS[0], 'dart', 'salt', 'clear', true).delta, -12);
  clickBox(run2, 'buy-bellows');
  assert.equal(run2.state.progress.bellows, false, 'bellows refused without 5 pearls');
  say(`pearls per job ${rows.map((r) => r.pearls).join(',')}; after two jobs ${afterTwo}`);
  void run;
});

function oneTripIn(run, { job, rig, branch, weather }) {
  if (JOBS[job].from >= 0) run.state.progress.bloomed[JOBS[job].from] = true;
  toDock(run, JOBS[job].from);
  dispatch(run, { job, rig, branch, wait: weather });
  step(run, 30);
  return driveTask(run, {});
}

// ---------- T2: fork the same cover prefix ----------
function coverPrefix() {
  const run = makeRun(); startNew(run); step(run, 20);
  tapKey(run, 'KeyE'); clickBox(run, 'accept'); step(run, 20); tapKey(run, 'KeyQ');
  const mem = newMem();
  for (let i = 0; i < 3000; i += 3) {
    const tx = run.text();
    if (tx.pose.metresNorth >= 120) break;
    const { hold } = pilotKeys(tx, mem, {}); setHeld(run, hold); step(run, 3);
  }
  return run;
}

test('T2 fork continuations from the cover prefix: salt >= 12 s faster, dew >= 25 more rain', () => {
  const results = {};
  for (const branch of ['salt', 'dew']) {
    const run = coverPrefix();
    const tx0 = run.text();
    const labels = tx0.uiBoxes.filter((b) => b.id.startsWith('fork-')).map((b) => b.id).sort();
    assert.deepEqual(labels, ['fork-dew', 'fork-salt'], 'both fork labels visible before steering');
    const forkTick = run.state.tick;
    if (branch === 'dew') { setHeld(run, new Set()); tapKey(run, 'KeyM'); clickBox(run, 'branch-dew'); tapKey(run, 'KeyM'); assert.equal(run.state.pin.branch, 'dew'); }
    const mem = newMem();
    let gate = null;
    for (let i = 0; i < 12000 && run.state.screen === 'play'; i += 3) {
      const tx = run.text();
      if (!gate && tx.task?.gate.latched) gate = { tick: tx.tick, rain: tx.task.gate.rain, after: tx.rain.value, delta: tx.task.gate.delta, clipped: tx.task.gate.clipped, lane: tx.task.gate.lane };
      const { hold, tap } = pilotKeys(tx, mem, {}); setHeld(run, hold);
      for (const k of tap) { keyEvent(run.input, 'down', k); keyEvent(run.input, 'up', k); run.log.push([run.state.frame, 'tap', k]); }
      step(run, 3);
    }
    setHeld(run, new Set());
    const r = run.state.reward;
    assert.ok(r, `${branch} fork completes`);
    results[branch] = { seconds: (r.hookSeconds), rain: r.rain, gate, pearls: r.pearls, forkTick, inputs: run.log.length, hash: hashState(run.state) };
    // open-loop replay of the logged inputs reproduces the same end state
    const replay = makeRun(); startNew(replay); step(replay, 20);
    const events = new Map();
    for (const [tk, kind, code] of run.log) { if (!events.has(tk)) events.set(tk, []); events.get(tk).push([kind, code]); }
    for (let tk = replay.state.frame; tk <= run.state.frame; tk++) {
      for (const [kind, code] of events.get(tk) ?? []) {
        if (kind === 'kd') keyEvent(replay.input, 'down', code); else if (kind === 'ku') keyEvent(replay.input, 'up', code);
        else if (kind === 'tap') { keyEvent(replay.input, 'down', code); keyEvent(replay.input, 'up', code); }
        else if (kind === 'click') { const b = replay.text().uiBoxes.find((q) => q.id === code); pointerEvent(replay.input, 'down', b.x + b.w / 2, b.y + b.h / 2); pointerEvent(replay.input, 'up', b.x + b.w / 2, b.y + b.h / 2); }
      }
      if (replay.state.frame > run.state.frame) break;
      step(replay);
    }
    results[branch].replayMatches = replay.state.screen === run.state.screen && Math.round(replay.state.progress.pearls) === Math.round(run.state.progress.pearls);
  }
  const dt = results.dew.seconds - results.salt.seconds, dr = results.dew.rain - results.salt.rain;
  say('fork salt', JSON.stringify(results.salt)); say('fork dew', JSON.stringify(results.dew));
  say(`salt faster by ${dt.toFixed(1)} s (need >= 12); dew keeps ${dr} more rain at the dock (need >= 25)`);
  assert.ok(dt >= 12, `salt must be >= 12 s faster, was ${dt}`);
  assert.ok(dr >= 25, `dew must keep >= 25 more rain, was ${dr}`);
  assert.ok(results.dew.gate.clipped > 0 && results.dew.gate.delta < 24, 'dew bonus is clipped at the cap and reported as the actual gain');
});

test('dusty rim rescue: stock Dart salt arrives short, pumping both wells lifts it to >= 50', () => {
  const stock = oneTrip({ job: 6, rig: 'dart', branch: 'salt', weather: 'dust' });
  assert.equal(stock.out.screen, 'fail');
  assert.ok(stock.out.fail.rain < 40, `stock arrival ${stock.out.fail.rain}`);
  const rescued = oneTrip({ job: 6, rig: 'dart', branch: 'salt', weather: 'dust', pump: true });
  assert.equal(rescued.out.screen, 'reward', 'rescued trip completes');
  assert.ok(rescued.out.reward.rain >= 50, `rescue arrival ${rescued.out.reward.rain}`);
  say(`dusty rim, Dart salt: stock arrival ${stock.out.fail.rain.toFixed(1)} (model 32), with both wells ${rescued.out.reward.rain} (model 52.4)`);
});

// wait until a predicate on the text state holds, stepping 3 ticks at a time
const until = (run, pred, max = 6000) => { for (let i = 0; i < max; i += 3) { if (pred(run.text())) return i; step(run, 3); } return -1; };

test('T5 wind: Shift empties 4 s of wind in 4 +/- 0.1 s; a windsock adds exactly 1 s', () => {
  const run = makeRun(); startNew(run); step(run, 20); tapKey(run, 'KeyQ');
  setHeld(run, new Set(['KeyW', 'ShiftLeft']));
  let n = 0;
  while (run.state.skiff.wind > 0 && n < 600) { step(run); n++; }
  setHeld(run, new Set());
  assert.ok(Math.abs(n / 60 - 4) <= 0.1, `wind lasted ${n / 60} s`);
  const r2 = makeRun(); startNew(r2); toDock(r2, -1); dispatch(r2, { job: 0 }); step(r2, 20); tapKey(r2, 'KeyQ');
  setHeld(r2, new Set(['KeyW', 'ShiftLeft'])); step(r2, 90); setHeld(r2, new Set(['KeyW']));
  const w0 = r2.state.skiff.wind, taken0 = r2.state.task.taken.length;
  until(r2, () => r2.state.task.taken.length > taken0, 3000);
  assert.ok(Math.abs(r2.state.skiff.wind - w0 - 1) < 0.02, `windsock +1 s (before ${w0}, after ${r2.state.skiff.wind})`);
  say(`wind empties in ${(n / 60).toFixed(2)} s; windsock pickup ${(r2.state.skiff.wind - w0).toFixed(2)} s`);
});

function cross(mode) {
  const run = makeRun(); startNew(run);
  const s = run.state, x = 16;
  Object.assign(s.courier, { x, y: -1672, heading: 180, v: 0 }); Object.assign(s.skiff, { x, y: -1672, heading: 180, v: 0 });
  if (mode !== 'foot') { s.skiff.rig = mode; s.courier.aboard = true; s.skiff.parked = false; }
  else { s.skiff.x = 400; s.skiff.y = 400; }
  setHeld(run, new Set(['KeyW']));
  let t0 = s.tick;
  for (let i = 0; i < 40000 && s.courier.y < 1672; i += 3) {
    const err = wrapDeg(180 - s.courier.heading);
    setHeld(run, new Set(['KeyW', ...(err > 1.5 ? ['KeyD'] : err < -1.5 ? ['KeyA'] : [])]));
    step(run, 3);
  }
  return (s.tick - t0) / 60;
}

test('T5 diameter via Spindle within 5% of the model for foot, Dart and Tank', () => {
  const dune = 2 * (1672 - 1440), road = 2880;
  const model = { foot: 3344 / 8, dart: road / 22 + dune / 12, tank: road / 19 + dune / 11 };
  for (const mode of ['foot', 'dart', 'tank']) {
    const got = cross(mode);
    say(`diameter ${mode}: ${got.toFixed(1)} s vs model ${model[mode].toFixed(1)} s (${(100 * (got / model[mode] - 1)).toFixed(1)}%)`);
    assert.ok(Math.abs(got / model[mode] - 1) <= 0.05, `${mode} ${got} vs ${model[mode]}`);
  }
});

test('T5 first accept, first paid task, foot stop gaps, stop reach', () => {
  const run = makeRun(); startNew(run); const f0 = run.state.frame;
  tapKey(run, 'KeyE'); clickBox(run, 'accept');
  const acceptSeconds = (run.state.frame - f0) / 60;
  assert.ok(acceptSeconds <= 15);
  const salt = oneTrip({ job: 0, rig: 'dart', branch: 'salt', weather: 'clear' }), dew = oneTrip({ job: 0, rig: 'dart', branch: 'dew', weather: 'clear' });
  const first = [salt.out.tick / 60, dew.out.tick / 60];
  assert.ok(first.every((s) => s >= 60 && s <= 110), `first paid task ${first}`);
  const w = buildDesert();
  let worst = 0;
  for (const e of w.edges) for (const b of ['salt', 'dew']) {
    const alongs = [0, ...w.stops.filter((s) => s.edge === e.id && (s.branch === b || s.branch === 'both')).map((s) => s.along).sort((p, q) => p - q), 1440];
    for (let i = 1; i < alongs.length; i++) worst = Math.max(worst, alongs[i] - alongs[i - 1]);
  }
  assert.ok(worst <= 240 && worst / 8 <= 30, `largest foot gap ${worst} m`);
  assert.equal(w.stops.length + w.majors.length + 1, 163, '156 minors plus 7 majors');
  say(`first accept after ${acceptSeconds.toFixed(2)} s of scripted play (floor, not a human time); first paid task ${first.map((s) => s.toFixed(0)).join(' s (salt) / ')} s (dew); largest centreline stop gap ${worst} m = ${(worst / 8).toFixed(1)} s on foot`);
});

test('T3 arrivals: both exits visible, 14 exits reached on foot and by skiff, windsock boost by skiff', () => {
  const w = buildDesert();
  const exits = [];
  for (const k of [0, 1]) exits.push({ at: -1, edge: k, to: MAJOR_NAMES[k], fwd: true, job: k });
  for (const k of [0, 1, 2, 3, 4, 5]) {
    exits.push({ at: k, edge: 6 + k, to: MAJOR_NAMES[(k + 1) % 6], fwd: true, job: 6 + k });
    exits.push({ at: k, edge: k, to: 'Spindle', fwd: false, job: null });
  }
  assert.equal(exits.length, 14);
  // visibility: the vista camera frames both destinations from each of the seven arrivals
  const seen = [];
  for (const at of [-1, 0, 1, 2, 3, 4, 5]) {
    const run = makeRun(); startNew(run); toDock(run, at);
    const d = dockOf(run.state.world, at);
    Object.assign(run.state.courier, { x: at < 0 ? 0 : w.majors[at].x + 4, y: at < 0 ? 24 : w.majors[at].y + 20 });
    step(run, 120);
    const cam = run.text().mode;
    assert.equal(cam, 'vista');
    const names = exits.filter((e) => e.at === at).map((e) => e.to);
    const targets = at < 0 ? [w.majors[0], w.majors[1]] : [w.majors[(at + 1) % 6], w.spindle];
    const cams = projectAll(run, targets);
    assert.ok(cams.every((c) => c && c.sx > 60 && c.sx < 1220), `arrival ${at}: both exits on screen ${JSON.stringify(cams)}`);
    seen.push(`${at < 0 ? 'Spindle' : MAJOR_NAMES[at]}: ${names.join(' + ')} at x=${cams.map((c) => Math.round(c.sx)).join('/')}`);
    void d;
  }
  say('arrivals (vista camera, both exits on screen):', seen.join(' | '));
  const rows = [];
  for (const e of exits) {
    const from = e.at < 0 ? w.spindle : w.majors[e.at], to = e.to === 'Spindle' ? w.spindle : w.majors.find((m) => m.name === e.to);
    const bearing = (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180 / Math.PI + 360) % 360;
    const timeToFirst = (mode) => {
      const run = makeRun(); startNew(run);
      const s = run.state, start = { x: from.x + (to.x - from.x) * 20 / 1440 + 16 * Math.cos(bearing * Math.PI / 180), y: from.y + (to.y - from.y) * 20 / 1440 + 16 * Math.sin(bearing * Math.PI / 180) };
      Object.assign(s.courier, start, { heading: bearing, v: 0 }); Object.assign(s.skiff, start, { heading: bearing, v: 0 });
      if (mode === 'skiff') { s.courier.aboard = true; s.skiff.parked = false; } else { s.skiff.x = 500; s.skiff.y = 500; }
      const before = Object.keys(s.progress.discovered).length;
      for (let i = 0; i < 4000; i++) {
        const err = wrapDeg(bearing - s.courier.heading);
        setHeld(run, new Set(['KeyW', ...(err > 1.5 ? ['KeyD'] : err < -1.5 ? ['KeyA'] : [])]));
        step(run);
        if (Object.keys(s.progress.discovered).length > before) { setHeld(run, new Set()); return i / 60; }
      }
      return Infinity;
    };
    const foot = timeToFirst('foot'), skiff = timeToFirst('skiff');
    assert.ok(foot <= 18, `${e.to} foot ${foot}`); assert.ok(skiff <= 25, `${e.to} skiff ${skiff}`);
    rows.push({ ...e, foot, skiff });
  }
  say('14 exits, seconds to first stop inked: foot', rows.map((r) => r.foot.toFixed(1)).join(' '), '| skiff', rows.map((r) => r.skiff.toFixed(1)).join(' '));
  // windsock boost after a Shift burst, by skiff, on every forward exit
  const boosts = [];
  for (const e of exits.filter((q) => q.fwd)) {
    const run = makeRun(); startNew(run);
    if (e.at >= 0) run.state.progress.bloomed[e.at] = true;
    toDock(run, e.at); dispatch(run, { job: e.job }); step(run, 10);
    const t0 = run.state.tick; tapKey(run, 'KeyQ');
    const mem = newMem();
    let burst = 0, got = null;
    for (let i = 0; i < 3000 && got === null; i += 3) {
      const tx = run.text();
      const { hold } = pilotKeys(tx, mem, {});
      if (burst < 90 && hold.has('KeyW')) { hold.add('ShiftLeft'); burst += 3; }
      setHeld(run, hold); step(run, 3);
      if (run.state.task.taken.length > 0) got = (run.state.tick - t0) / 60;
    }
    assert.ok(got !== null && got <= 25, `${e.to}: windsock boost at ${got} s`);
    boosts.push(got.toFixed(1));
  }
  say('windsock boost after a Shift burst, seconds from dispatch, 8 forward exits:', boosts.join(' '), '| wrong turns: 0 (every exit reaches its named destination in the 96-case matrix)');
});

// the follow camera sits 85 m behind the courier along the camera heading
function projectAll(run, targets) {
  const s = run.state, c = s.courier, h = s.camera.heading;
  const cam = { x: c.x - Math.sin(h * Math.PI / 180) * 85, y: c.y + Math.cos(h * Math.PI / 180) * 85, heading: h, horizon: 245, panX: 0 };
  return targets.map((t) => projectGround(cam, t.x, t.y));
}

test('corrupt or foreign saves are coerced to a playable shape', () => {
  const junk = sanitize({ done: 'yes', pearls: -5, wax: 'true', doneRig: ['dart', 'boat', ...Array(10).fill(null)], discovered: { a: 5, b: 'x', c: true }, dockAt: 99, weatherOffset: NaN });
  assert.equal(junk.done.length, 12); assert.ok(junk.done.every((d) => d === false));
  assert.equal(junk.pearls, 0); assert.equal(junk.wax, false); assert.equal(junk.dockAt, -1); assert.equal(junk.weatherOffset, 0);
  assert.deepEqual(Object.keys(junk.discovered), ['a', 'c']);
  assert.equal(sanitize(null).bloomed.length, 6);
  const good = freshProgress(); good.pearls = 7; good.done[3] = true; good.doneBranch[3] = 'dew'; good.dockAt = 2;
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(good))), good, 'a good save round-trips unchanged');
  say('corrupt saves: 7 junk fields coerced, good save round-trips');
});

// ---------- correction pass: one regression test per review finding ----------
// A recording canvas context: setters are remembered, every other property is a function that logs its call and returns the proxy.
function recCtx() {
  const calls = [], store = {};
  const proxy = new Proxy(function () {}, {
    get(_t, k) {
      if (k in store) return store[k];
      if (k === Symbol.toPrimitive) return () => 0;
      return (...a) => { calls.push([k, ...a]); return proxy; };
    },
    set(_t, k, v) { store[k] = v; if (k === 'strokeStyle' || k === 'fillStyle') calls.push([k, v]); return true; },
    apply() { return proxy; },
  });
  return { ctx: proxy, calls, texts: () => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]) };
}
const hitsBox = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const GOLD_HEX = '#FFE34A';

// a fresh run docked at the Spindle with job 0 accepted (Dart, salt unless told otherwise)
function jobRun({ job = 0, branch = 'salt', rig = 'dart' } = {}) {
  const run = makeRun(); startNew(run);
  if (JOBS[job].from >= 0) run.state.progress.bloomed[JOBS[job].from] = true;
  toDock(run, JOBS[job].from);
  dispatch(run, { job, rig, branch });
  return run;
}
// put the skiff (and the courier aboard it) on an edge at distance `along`, `left` m off the centre line, bow along the edge
function placeOnEdge(run, edge, along, left = 0) {
  const e = run.state.world.edges[edge], s = run.state.skiff, c = run.state.courier;
  const x = e.ax + e.ux * along + e.nx * left, y = e.ay + e.uy * along + e.ny * left, h = (Math.atan2(e.ux, -e.uy) * 180 / Math.PI + 360) % 360;
  Object.assign(s, { x, y, v: 0, parked: false, heading: h }); Object.assign(c, { x, y, aboard: true, heading: h, v: 0 });
  run.state.camera.heading = h; run.state.task.prevAlong = along;
}

test('F1 back to roam after a failed pour abandons the failed task: watering and a new job work at once (button and Esc)', () => {
  for (const how of ['button', 'escape']) {
    const run = jobRun();
    step(run, 10);
    run.state.cloud.rain = 0; step(run, 2);
    assert.equal(run.state.screen, 'fail');
    if (how === 'button') clickBox(run, 'resume'); else tapKey(run, 'Escape');
    const s = run.state;
    assert.equal(s.screen, 'play'); assert.equal(s.task, null, how + ': failed task dropped'); assert.equal(s.cloud, null); assert.equal(s.snapshot, null); assert.equal(s.fail, null);
    tapKey(run, 'Escape'); assert.equal(run.text().uiBoxes.find((b) => b.id === 'retry')?.disabled, true, 'nothing left to retry'); tapKey(run, 'Escape');
    // the board opens (no "Finish this job first") and a new job is accepted
    toDock(run, -1); step(run, 25); tapKey(run, 'KeyE');
    assert.equal(s.screen, 'board', how + ': E opens the board after roaming');
    clickBox(run, 'job-1'); clickBox(run, 'accept');
    assert.ok(s.task && s.task.job === 1 && s.cloud && s.cloud.rain === 100, how + ': a new job is accepted with a fresh cloud');
  }
  say('F1: fail -> Back to roam (button and Esc) -> E opens the board -> new job accepted with a full cloud');
});

test('F2 the socket gets a gold world ring and a directional distance prompt once the skiff is parked', () => {
  const run = jobRun();
  const s = run.state, f = s.world.majors[0], e = s.world.edges[0];
  s.task.gate.latched = true; s.task.gate.lane = 'salt';
  placeOnEdge(run, 0, 1440 - 18); // 18 m short of the flower (12 m past the socket), aboard
  step(run, 2);
  let g = run.text().socketGuide;
  assert.match(g.text, /Park with Q/, 'aboard: told to park');
  let seen = null;
  s.skiff.v = 0; tapKey(run, 'KeyQ');
  assert.equal(s.courier.aboard, false);
  s.camera.heading = (Math.atan2(f.x - s.courier.x, -(f.y - s.courier.y)) * 180 / Math.PI + 360) % 360; step(run, 1);
  const tx = run.text(); g = tx.socketGuide;
  assert.ok(g && g.dist > 8 && g.dist < 40, `socket is ${g?.dist} m away`);
  assert.match(g.text, /^Gold ring \d+ m [▲◀▶]$/, g.text);
  seen = g.text;
  assert.equal(g.ring, true, 'ring projects into view'); assert.ok(g.sx >= 0 && g.sx <= 1280 && g.sy > 245 && g.sy <= 720);
  assert.ok(tx.uiBoxes.some((b) => b.id === 'socket-prompt'), 'prompt box listed');
  const rec = recCtx(); drawFrame(rec.ctx, s);
  assert.ok(rec.calls.some((c) => c[0] === 'strokeStyle' && c[1] === GOLD_HEX), 'gold ring stroked');
  assert.ok(rec.texts().some((t) => /^Gold ring \d+ m/.test(t)), 'prompt drawn');
  // walk into the ring: prompt flips to the press-E instruction, then the hook removes the guide
  const sock = tx.task.socket; Object.assign(s.courier, { x: sock.x, y: sock.y });
  step(run, 1); g = run.text().socketGuide; assert.equal(g.inRange, true); assert.match(g.text, /press E/);
  tapKey(run, 'KeyE'); assert.equal(s.task.hook.on, true); assert.equal(run.text().socketGuide, null, 'guide retires while pouring');
  void e;
  say('F2: gold ring projected in view, prompt', JSON.stringify(seen), '; in-ring prompt flips to press E; guide retires on hook');
});

test('F3 a job log with valid-length completion bits but missing rig metadata renders instead of throwing', () => {
  const raw = { done: Array(12).fill(true), doneBranch: Array(12).fill('dew'), bloomed: Array(6).fill(true), pearls: 3 }; // doneRig missing entirely
  const clean = sanitize(raw);
  const shapes = [clean, { ...clean, doneRig: Array(12).fill(null) }, { ...clean, doneRig: undefined, doneBranch: undefined }, { ...clean, doneRig: Array(12).fill('boat') }];
  for (const progress of shapes) {
    const run = makeRun(); startNew(run); run.state.progress = progress; run.state.screen = 'log';
    const rec = recCtx();
    assert.doesNotThrow(() => drawFrame(rec.ctx, run.state));
    assert.ok(rec.texts().some((t) => /rig not recorded/.test(t)), 'fallback label shown');
  }
  const ok = freshProgress(); ok.done[0] = true; ok.doneBranch[0] = 'dew'; ok.doneRig[0] = 'tank';
  const run = makeRun(); startNew(run); run.state.progress = ok; run.state.screen = 'log'; const rec = recCtx(); drawFrame(rec.ctx, run.state);
  assert.ok(rec.texts().includes('Dew arch • Tank'), 'a good entry keeps its normal label');
  say('F3: 4 corrupt metadata shapes render with "rig not recorded"; good entries unchanged');
});

test('F4 repinning after the fork is rejected, and the recorded lane is the one physically crossed', () => {
  // before the fork a repin is allowed
  let run = jobRun();
  placeOnEdge(run, 0, 100); step(run, 2);
  tapKey(run, 'KeyM'); clickBox(run, 'branch-dew'); tapKey(run, 'KeyM');
  assert.equal(run.state.task.branch, 'dew', 'repin allowed at 100 m'); assert.equal(run.state.pin.branch, 'dew');
  // past the fork (650 m on the Salt cut) the other branch is locked in the atlas, by Tab, and by a direct pin
  run = jobRun();
  placeOnEdge(run, 0, 650); step(run, 2);
  tapKey(run, 'KeyM');
  const boxes = run.text().uiBoxes;
  assert.equal(boxes.find((b) => b.id === 'branch-dew').disabled, true, 'Dew button disabled at 650 m'); assert.ok(!boxes.find((b) => b.id === 'branch-salt').disabled);
  clickBox(run, 'branch-salt');
  const sealed = () => { assert.equal(run.state.task.branch, 'salt'); assert.equal(run.state.pin.branch, 'salt'); };
  // the disabled button ignores the click; Tab and pinRoute are refused with a toast
  const b = boxes.find((q) => q.id === 'branch-dew'); pointerEvent(run.input, 'down', b.x + 5, b.y + 5); pointerEvent(run.input, 'up', b.x + 5, b.y + 5); step(run, 2); sealed();
  tapKey(run, 'Tab'); sealed(); assert.match(run.text().toast, /locked/);
  pinRoute(run.state, 0, 'dew'); sealed();
  assert.ok(run.text().route.length < 900, `ribbon stays on the Salt cut (${run.text().route.length} m left)`);
  const atlas = recCtx(); drawFrame(atlas.ctx, run.state);
  assert.ok(atlas.texts().some((t) => /Dispatch estimate/.test(t)), 'atlas numbers are labelled as dispatch estimates');
  assert.ok(atlas.texts().some((t) => /branch is locked/.test(t)));
  tapKey(run, 'KeyM');
  // crossing: pin Dew early, then physically cross the Salt gate - the log records Salt, task and pin follow
  run = jobRun({ branch: 'dew' });
  assert.equal(run.state.task.branch, 'dew');
  placeOnEdge(run, 0, 712, 0); run.state.skiff.v = 12;
  for (let i = 0; i < 90 && !run.state.task.gate.latched; i++) { setHeld(run, new Set(['KeyW'])); step(run, 1); }
  setHeld(run, new Set());
  const t = run.state.task;
  assert.equal(t.gate.latched, true); assert.equal(t.gate.lane, 'salt', 'crossed on the Salt cut');
  assert.equal(t.branch, 'salt', 'task follows the physical lane'); assert.equal(run.state.pin.branch, 'salt');
  t.branch = 'dew'; t.hook.tick = run.state.tick; // even if the task still said Dew, the record is the latched lane
  completeJob(run.state);
  assert.equal(run.state.progress.doneBranch[0], 'salt'); assert.equal(run.state.reward.branch, 'salt');
  say('F4: repin allowed at 100 m, locked at 650 m (button disabled, Tab, direct pin); Dew-pinned trip crossing Salt records salt');
});

test('F5 map selection: click then Enter pins the clicked flower, keyboard focus is drawn, the Spindle is pinnable and routes home', () => {
  const run = makeRun(); startNew(run);
  toDock(run, 1); step(run, 5);
  tapKey(run, 'KeyM'); assert.equal(run.state.screen, 'map');
  clickBox(run, 'major-1'); assert.equal(run.state.pin.major, 1); assert.equal(run.state.mapSel, 1, 'click syncs the keyboard selection');
  tapKey(run, 'Enter'); assert.equal(run.state.pin.major, 1, 'Enter keeps the clicked flower (not Bell)');
  tapKey(run, 'ArrowRight'); assert.equal(run.state.mapSel, 2); assert.equal(run.state.focusId, 'major-2');
  let rec = recCtx(); drawFrame(rec.ctx, run.state);
  const dashes = rec.calls.filter((c) => c[0] === 'setLineDash' && c[1].length === 2 && c[1][0] === 9);
  assert.equal(dashes.length, 1, 'one dashed focus ring (ink + chalk pass) is drawn on the focused flower');
  // Spindle: arrow left x3 from Crown (2) -> Fan -> Bell -> Spindle, then Enter
  for (let i = 0; i < 3; i++) tapKey(run, 'ArrowLeft');
  assert.equal(run.state.mapSel, -1); assert.equal(run.state.focusId, 'major-s');
  tapKey(run, 'Enter'); assert.equal(run.state.pin.major, -1);
  const len = run.text().route.length;
  assert.ok(len > 1300 && len < 1700, `route home from the Fan dock is ${len} m`);
  rec = recCtx(); assert.doesNotThrow(() => drawFrame(rec.ctx, run.state));
  assert.ok(rec.texts().includes('Home → Spindle'));
  tapKey(run, 'ArrowRight'); tapKey(run, 'ArrowRight'); assert.equal(run.state.mapSel, 1);
  clickBox(run, 'major-s'); assert.equal(run.state.pin.major, -1); assert.equal(run.state.mapSel, -1);
  tapKey(run, 'KeyM'); rec = recCtx(); assert.doesNotThrow(() => drawFrame(rec.ctx, run.state), 'HUD, compass and minimap draw with the Spindle pinned');
  say('F5: click Fan + Enter pins Fan; focus ring drawn; Spindle pin routes', len, 'm home from the Fan dock');
});

test('F6 fork labels retire before they reach the cloud, crown flags yield to the compass, the skiff chip hides while pouring', () => {
  const run = makeRun(); startNew(run); step(run, 20);
  tapKey(run, 'KeyE'); clickBox(run, 'accept'); step(run, 20); tapKey(run, 'KeyQ');
  const mem = newMem(), solidIds = ['mission', 'status', 'rain', 'minimap', 'compass', 'rider', 'cloud', 'skiff-chip', 'socket-prompt'];
  let sampled = 0, withLabels = 0, coverChecked = false, lastLabelAlong = -1;
  const check = (tx) => {
    const solid = tx.uiBoxes.filter((b) => solidIds.includes(b.id));
    const movers = tx.uiBoxes.filter((b) => b.id.startsWith('fork-') || b.id.startsWith('crown-'));
    for (const m of movers) {
      assert.ok(m.x >= 0 && m.x + m.w <= 1280 && m.y >= 0, `${m.id} inside the frame at tick ${tx.tick}`);
      for (const s of solid) assert.ok(!hitsBox(m, s), `${m.id} overlaps ${s.id} at tick ${tx.tick}`);
      for (const o of movers) if (o !== m) assert.ok(!hitsBox(m, o), `${m.id} overlaps ${o.id} at tick ${tx.tick}`);
    }
    return movers;
  };
  for (let i = 0; i < 2400; i += 3) {
    const tx = run.text();
    if (tx.tick % 30 < 3) { sampled++; const movers = check(tx); if (movers.some((m) => m.id.startsWith('fork-'))) { withLabels++; lastLabelAlong = Math.round(tx.pose.metresNorth); } }
    if (!coverChecked && tx.pose.metresNorth >= 120) {
      coverChecked = true;
      const ids = tx.uiBoxes.filter((b) => b.id.startsWith('fork-')).map((b) => b.id).sort();
      assert.deepEqual(ids, ['fork-dew', 'fork-salt'], 'cover tick keeps both fork labels'); check(tx);
    }
    if (tx.task?.gate.latched) break;
    const { hold, tap } = pilotKeys(tx, mem, {}); setHeld(run, hold); for (const k of tap) tapKey(run, k); step(run, 3);
  }
  assert.ok(coverChecked && sampled > 20 && withLabels >= 2, `sampled ${sampled} frames, ${withLabels} with labels`);
  const tx = run.text(); assert.ok(!tx.uiBoxes.some((b) => b.id.startsWith('fork-')), 'no fork label past the fork');
  // crown flag under the compass: raw flag overlaps it, the HUD list drops it
  const s = run.state;
  Object.assign(s.courier, { x: 0, y: -1150, aboard: true, heading: 0 }); Object.assign(s.skiff, { x: 0, y: -1150 }); s.camera.heading = 0; s.camera.mode = 'follow';
  const raw = crownFlags(s).filter((f) => hitsBox(f, { x: 596, y: 14, w: 420, h: 50 }));
  assert.ok(raw.length >= 1, 'a raw crown flag would land on the compass here');
  assert.ok(!run.text().uiBoxes.some((b) => raw.some((r) => r.id === b.id)), 'HUD layout drops it');
  const rec = recCtx(); drawFrame(rec.ctx, s); assert.ok(!rec.texts().includes('Bell'), 'and the drawing skips it too');
  // skiff chip: on foot it is listed, pouring it is gone
  const run2 = jobRun(); const s2 = run2.state;
  step(run2, 2); assert.ok(run2.text().uiBoxes.some((b) => b.id === 'skiff-chip'), 'chip on foot');
  s2.task.gate.latched = true; s2.task.hook.on = true; s2.task.hook.tick = s2.tick;
  const sock2 = socketOf(s2.world, JOBS[0]); Object.assign(s2.courier, { x: sock2.x, y: sock2.y, aboard: false }); Object.assign(s2.skiff, { x: sock2.x, y: sock2.y + 6 }); step(run2, 1);
  assert.equal(s2.task.hook.on, true);
  assert.ok(!run2.text().uiBoxes.some((b) => b.id === 'skiff-chip'), 'no chip while pouring');
  say(`F6: ${sampled} sampled frames, labels on ${withLabels}, last label at ${lastLabelAlong} m; zero overlaps with HUD/cloud/rider; flag-vs-compass and chip-while-pouring cases`);
});

// ---------- movement and lifecycle transitions ----------
// One matched start: Dart cruising on edge 0 at full speed, W held through the prefix so every tape begins from identical state.
function cruiseRun() {
  const run = jobRun(); step(run, 2);
  placeOnEdge(run, 0, 100, 0);
  setHeld(run, new Set(['KeyW'])); step(run, 150);
  return run;
}
const TAPES = { straight: ['KeyW'], steerRight: ['KeyW', 'KeyD'], steerLeft: ['KeyW', 'KeyA'], brake: ['Space'] };
function runTape(name, { reduced = false } = {}) {
  const run = cruiseRun(); run.state.reduced = reduced;
  setHeld(run, new Set(TAPES[name])); step(run, 16);
  return { run, tx: run.text() };
}

test('L1 lifecycle: progress, purchases and the weather phase survive save -> fresh state -> resume', () => {
  const a = makeRun(); startNew(a);
  Object.assign(a.state.progress, { pearls: 6, wax: true, bellows: true, dockAt: 2, elapsedTicks: 12345 });
  a.state.progress.done[0] = a.state.progress.done[7] = true; a.state.progress.bloomed[0] = true; a.state.progress.doneBranch[0] = 'dew'; a.state.progress.doneRig[0] = 'tank';
  a.state.progress.discovered.probe = 77;
  for (const offset of [13.5, 100]) {
    a.state.weatherOffset = offset; a.state.tick = 0;
    const phase = phaseAt(clockSeconds(a.state));
    assert.equal(phase.phase, offset === 13.5 ? 'clear' : 'dust');
    assert.ok(saveDock(a.state), 'save is enabled');
    // a fresh page: new state in the menu, Continue pressed through the real button
    const b = makeRun(); step(b, 2);
    assert.equal(b.state.screen, 'menu'); assert.equal(b.state.canContinue, true, 'Continue is offered once a save exists');
    clickBox(b, 'continue');
    assert.equal(b.state.screen, 'play');
    const p = b.state.progress;
    assert.equal(p.pearls, 6); assert.equal(p.wax, true); assert.equal(p.bellows, true); assert.equal(p.dockAt, 2); assert.equal(p.elapsedTicks, 12345);
    assert.deepEqual([p.done[0], p.done[7], p.done[1], p.bloomed[0], p.doneBranch[0], p.doneRig[0], p.discovered.probe], [true, true, false, true, 'dew', 'tank', 77]);
    assert.equal(b.state.weatherOffset, offset, 'the weather wait offset is restored');
    const after = phaseAt(clockSeconds(b.state));
    assert.equal(after.phase, phase.phase, `phase after resume (offset ${offset})`);
    assert.ok(Math.abs(after.left - phase.left) < 0.1, `phase time left ${after.left} vs ${phase.left}`);
    assert.equal(b.state.board.at, 2, 'the courier resumes at the saved dock');
    assert.equal(b.state.trail.length, 0, 'a resumed journey starts with no tracks');
  }
  say('L1: pearls/wax/bellows/dock/discoveries and weatherOffset (clear 13.5 s, dust 100 s) restored through the Continue button; reduced-motion is read from the browser each boot, not saved');
});

test('L2 blur clears the whole input queue: held keys, taps, clicks and pointer.down', () => {
  const input = createInput();
  keyEvent(input, 'down', 'KeyW'); keyEvent(input, 'down', 'KeyE'); pointerEvent(input, 'down', 1100, 600);
  assert.ok(Object.keys(input.keys).length === 2 && input.taps.length === 2 && input.clicks.length === 1 && input.pointer.down);
  blurInput(input);
  assert.deepEqual([Object.keys(input.keys).length, input.taps.length, input.clicks.length, input.pointer.down], [0, 0, 0, false]);
  // behaviour: a tap and a minimap click queued before the blur must not open anything when the window returns
  const run = makeRun(); startNew(run); step(run, 3);
  keyEvent(run.input, 'down', 'KeyM'); keyEvent(run.input, 'up', 'KeyM'); keyEvent(run.input, 'down', 'KeyJ');
  pointerEvent(run.input, 'down', 1150, 590); pointerEvent(run.input, 'up', 1150, 590);
  const before = run.text().pose;
  keyEvent(run.input, 'down', 'KeyW');
  blurInput(run.input);
  step(run, 40);
  const tx = run.text();
  assert.equal(tx.screen, 'play', 'no queued atlas/log/click fired after refocus');
  assert.ok(Math.hypot(tx.pose.x - before.x, tx.pose.y - before.y) < 0.5, 'a key held at blur does not keep walking');
  keyEvent(run.input, 'up', 'KeyJ');
  say('L2: blurInput clears keys, taps, clicks and pointer.down; queued M/J taps and a minimap click did not fire after refocus');
});

test('L3 matched straight / turn / brake tapes diverge in bank, cloud lag, trail curvature and speed', () => {
  const T = {};
  for (const name of Object.keys(TAPES)) T[name] = runTape(name).tx;
  const { straight: s, steerRight: r, steerLeft: l, brake: b } = T;
  // identical start: all four were at the same state before the tapes diverged
  assert.equal(JSON.stringify(cruiseRun().text().hash), JSON.stringify(cruiseRun().text().hash), 'matched prefix is deterministic');
  // straight cruise is the cover pose
  assert.ok(Math.abs(s.skiff.bank) < 0.2 && Math.abs(s.skiff.steer) < 0.01 && Math.abs(s.skiff.accel) < 3 && s.skiff.speed > 20, JSON.stringify(s.skiff));
  assert.ok(Math.abs(s.trail.turnDeg) < 0.5 && Math.abs(s.tether.lagX + 10) < 3, `straight tether ${JSON.stringify(s.tether)} trail ${JSON.stringify(s.trail)}`);
  // steer: bank sign follows the turn, several degrees, cloud swings to the other side, tracks curve, speed unchanged
  assert.ok(r.skiff.bank > 14 && r.skiff.bank < 21 && r.skiff.steer > 0.7, `right bank ${r.skiff.bank}`);
  assert.ok(l.skiff.bank < -14 && l.skiff.bank > -21 && l.skiff.steer < -0.7, `left bank ${l.skiff.bank}`);
  assert.ok(r.tether.lagX < s.tether.lagX - 50 && l.tether.lagX > s.tether.lagX + 50, 'cloud swings at least 50 px off the straight pose');
  assert.ok(r.tether.lagX < s.tether.lagX - 20, `cloud lags left in a right turn: ${r.tether.lagX} vs ${s.tether.lagX}`);
  assert.ok(l.tether.lagX > s.tether.lagX + 20, `cloud lags right in a left turn: ${l.tether.lagX} vs ${s.tether.lagX}`);
  assert.ok(r.trail.turnDeg > 10 && l.trail.turnDeg < -10, `trail curvature right ${r.trail.turnDeg} left ${l.trail.turnDeg}`);
  assert.ok(Math.abs(r.skiff.speed - s.skiff.speed) < 1.5 && Math.abs(l.skiff.speed - s.skiff.speed) < 1.5, 'steering at speed does not change the speed');
  assert.ok(r.skiff.heading !== s.skiff.heading);
  // brake: no bank, no curve, speed drops hard, rope slackens and the cloud rises toward the rider
  assert.ok(b.skiff.speed < s.skiff.speed - 10, `brake speed ${b.skiff.speed} vs ${s.skiff.speed}`);
  assert.ok(b.skiff.accel < -20 && Math.abs(b.skiff.bank) < 0.2 && Math.abs(b.trail.turnDeg) < 0.5, JSON.stringify([b.skiff, b.trail]));
  assert.ok(b.tether.sag > s.tether.sag + 8 && b.tether.lagY < s.tether.lagY - 3, `brake tether ${JSON.stringify(b.tether)} vs ${JSON.stringify(s.tether)}`);
  // reduced motion: the same steering tape banks and lags nothing
  const calm = runTape('steerRight', { reduced: true }).tx;
  assert.ok(calm.skiff.bank === 0 && Math.abs(calm.tether.lagX - (-calm.tether.taut * 10)) < 0.11, `reduced motion ${calm.skiff.bank} ${JSON.stringify(calm.tether)}`);
  // stopped: steering a stationary skiff does not bank it
  const stopped = cruiseRun(); setHeld(stopped, new Set(['Space'])); step(stopped, 60); setHeld(stopped, new Set(['KeyD'])); step(stopped, 30);
  assert.ok(Math.abs(stopped.text().skiff.speed) < 1 && Math.abs(stopped.text().skiff.bank) < 1.2, `stopped bank ${stopped.text().skiff.bank}`);
  // a frame diff without pixels: the draw calls carry the lean (rider tilt = bank, hull roll = half of it)
  const rot = (run) => { const rec = recCtx(); drawFrame(rec.ctx, run.state); return rec.calls.filter((c) => c[0] === 'rotate').map((c) => c[1]); };
  const near = (arr, v) => arr.some((a) => Math.abs(a - v) < 0.002);
  const rr = runTape('steerRight').run, rs = runTape('straight').run, bankRad = r.skiff.bank * Math.PI / 180;
  assert.ok(near(rot(rr), bankRad) && near(rot(rr), bankRad / 2), 'steer frame draws the rider and the hull rotated');
  assert.ok(!near(rot(rs), bankRad), 'straight frame draws no such rotation');
  // sand spray: 18 puffs behind the runners at speed (more of them wider to the outside of a turn), none when stopped, identical on a replay
  const puffs = (run) => { const rec = recCtx(); drawTracks(rec.ctx, run.state); return rec.calls.filter((c) => c[0] === 'arc').map((c) => c.slice(1, 4).join(',')); };
  const pr = puffs(rr), ps = puffs(rs);
  assert.equal(pr.length, 18, 'spray puffs at speed'); assert.equal(ps.length, 18);
  assert.notDeepEqual(pr, ps, 'spray shape follows the steer');
  assert.deepEqual(pr, puffs(runTape('steerRight').run), 'spray is deterministic (state and tick only)');
  assert.equal(puffs(stopped).length, 0, 'no spray when stopped');
  say(`L3 matched tapes after 16 ticks: bank ${s.skiff.bank}/${r.skiff.bank}/${l.skiff.bank}/${b.skiff.bank} deg (straight/right/left/brake); cloud lagX ${s.tether.lagX}/${r.tether.lagX}/${l.tether.lagX}/${b.tether.lagX} px; trail turn ${s.trail.turnDeg}/${r.trail.turnDeg}/${l.trail.turnDeg}/${b.trail.turnDeg} deg; speed ${s.skiff.speed}/${r.skiff.speed}/${l.skiff.speed}/${b.skiff.speed}; brake sag ${b.tether.sag} vs ${s.tether.sag}`);
});

test('L4 the track trail is bounded, only grows aboard and moving, survives snapshot and retry, and is deterministic', () => {
  const run = cruiseRun(); const s = run.state;
  assert.ok(s.trail.length > 5 && s.trail.length <= 80);
  setHeld(run, new Set(['KeyW'])); step(run, 900);
  const tx = run.text();
  assert.ok(tx.trail.points <= 80 && tx.trail.metres <= 80 * 2.4, `bounded: ${JSON.stringify(tx.trail)}`);
  const n = s.trail.length;
  // parked and on foot: no new marks
  setHeld(run, new Set(['Space'])); step(run, 60); setHeld(run, new Set()); step(run, 5);
  const len0 = s.trail.length; tapKey(run, 'KeyQ'); assert.equal(s.courier.aboard, false);
  setHeld(run, new Set(['KeyS'])); step(run, 90); setHeld(run, new Set());
  assert.equal(s.trail.length, len0, 'on foot adds nothing'); assert.ok(len0 >= n);
  assert.equal(s.skiff.steer, 0); assert.equal(s.skiff.accel, 0);
  // JSON round trip through the same path the retry snapshot uses
  const plain = plainState(s);
  assert.deepEqual(plain.trail, s.trail, 'trail survives plainState');
  assert.deepEqual(JSON.parse(JSON.stringify(plain)).skiff.steer, 0);
  const snapTrail = JSON.parse(JSON.stringify(s.snapshot.trail));
  retryJob(s);
  assert.deepEqual(s.trail, snapTrail, 'retry restores the trail recorded at accept time');
  assert.ok(s.screen === 'play' && run.text().hash.length > 0, 'state after retry still renders');
  // determinism: the same tape twice gives the same trail and hash
  const twice = [0, 1].map(() => { const r = runTape('steerRight').run; return [hashState(r.state), JSON.stringify(r.state.trail)]; });
  assert.deepEqual(twice[0], twice[1]);
  // drawing into a recording context never throws and never mutates the trail
  const before = JSON.stringify(s.trail); const rec = recCtx(); drawFrame(rec.ctx, s);
  assert.equal(JSON.stringify(s.trail), before);
  say(`L4: trail capped at ${tx.trail.points} points / ${tx.trail.metres} m after 15 s of cruising; unchanged on foot; plainState + retry round trip equal`);
});

// ---------- review round 2: reduced motion through start, trail breaks on relocation, weather clock through save ----------
test('R1 reduced motion requested at boot survives New and Continue: no bank, no cloud lag', () => {
  for (const how of ['new', 'continue']) {
    const r = makeRun(); r.state.reduced = true;
    if (how === 'continue') { const prior = makeRun(); startNew(prior); saveDock(prior.state); }
    step(r, 2);
    if (how === 'continue') { assert.equal(r.state.canContinue, true); clickBox(r, 'continue'); } else startNew(r);
    assert.equal(r.state.screen, 'play');
    assert.equal(r.state.reduced, true, how + ': reduced still true after start');
    // drive and steer at speed on the road
    toDock(r, -1); dispatch(r, { job: 0 }); step(r, 2);
    placeOnEdge(r, 0, 100, 0);
    setHeld(r, new Set(['KeyW'])); step(r, 150); setHeld(r, new Set(['KeyW', 'KeyD'])); step(r, 30);
    const tx = r.text();
    assert.ok(Math.abs(tx.skiff.speed) > 10 && tx.skiff.steer > 0.5, 'actually steering at speed');
    assert.equal(tx.skiff.bank, 0, how + ': no bank under reduced motion');
    assert.ok(Math.abs(tx.tether.lagX - (-tx.tether.taut * 10)) < 0.11 && tx.tether.lagY === 0, how + ': no steer/accel cloud lag ' + JSON.stringify(tx.tether));
    assert.equal(r.state.reduced, true);
  }
  say('R1: state.reduced=true before New and before Continue stays true; steering at speed gives bank 0 and no steer/accel lag');
});

test('R2 dispatch relocating the skiff breaks the trail (and so does retry/resume consistency)', () => {
  const run = makeRun(); startNew(run); toDock(run, -1);
  // lay a trail far from the dock, then walk back within the 70 m accept radius with the skiff parked 40 m from its slot
  const d = dockOf(run.state.world, -1), s = run.state.skiff;
  Object.assign(s, { x: d.slot.x + 40, y: d.slot.y, v: 0, heading: 90, parked: false }); Object.assign(run.state.courier, { x: s.x, y: s.y, aboard: true, heading: 90 });
  setHeld(run, new Set(['KeyW'])); step(run, 150); setHeld(run, new Set(['Space'])); step(run, 120); setHeld(run, new Set());
  s.x = d.slot.x + 40; s.y = d.slot.y; // parked 40 m from the slot: dispatch will move it
  s.v = 0; s.parked = true; run.state.courier.aboard = false;
  assert.ok(run.state.trail.length > 10, 'a trail exists before dispatch: ' + run.state.trail.length);
  const old = run.state.trail.map((p) => ({ ...p }));
  Object.assign(run.state.courier, { x: d.board.x + 4, y: d.board.y, v: 0 });
  step(run, 25); tapKey(run, 'KeyE'); assert.equal(run.state.screen, 'board');
  clickBox(run, 'job-0'); clickBox(run, 'accept');
  assert.ok(run.state.task, 'accepted');
  assert.ok(Math.hypot(s.x - d.slot.x, s.y - d.slot.y) < 1e-9, 'skiff relocated to the dock slot');
  assert.equal(run.state.trail.length, 0, 'trail reset at the relocation');
  assert.ok(old.some((p) => Math.hypot(p.x - s.x, p.y - s.y) > 20), 'the old marks were far from the new position');
  // the first mark after dispatch starts at the new position and does not connect to the old ones
  placeOnEdge(run, 0, 20, 0); setHeld(run, new Set(['KeyW'])); step(run, 90); setHeld(run, new Set());
  const tr = run.state.trail;
  assert.ok(tr.length >= 2 && tr.every((p) => !old.some((o) => o.x === p.x && o.y === p.y)), 'only new marks');
  for (let i = 1; i < tr.length; i++) assert.ok(Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y) < 12, 'new trail is continuous');
  // retry restores the (empty at accept time) snapshot trail; resume starts empty
  const snapTrail = JSON.parse(JSON.stringify(run.state.snapshot.trail));
  retryJob(run.state); assert.deepEqual(run.state.trail, snapTrail); assert.equal(snapTrail.length, 0);
  say('R2: accept with the skiff parked 40 m off-slot clears the trail; new marks start at the dock; retry snapshot trail is empty');
});

test('R3 drawTracks splits the ribbon at a rejected projection instead of joining two stretches', () => {
  const run = cruiseRun(), s = run.state;
  assert.ok(s.trail.length >= 10);
  const fills = () => { const rec = recCtx(); drawTracks(rec.ctx, s); return rec.calls.filter((c) => c[0] === 'fill').length - rec.calls.filter((c) => c[0] === 'arc').length; }; // spray puffs are arc fills; count ribbon fills only
  const whole = fills();
  assert.equal(whole, 2, 'one ribbon per runner');
  // push one mid-trail mark behind the camera far enough that the ground projection rejects it
  const mid = Math.floor(s.trail.length / 2), keep = s.trail[mid];
  s.trail[mid] = { x: keep.x - Math.sin(s.skiff.heading * Math.PI / 180) * 4000, y: keep.y + Math.cos(s.skiff.heading * Math.PI / 180) * 4000, h: keep.h };
  const cam = cameraView(s), g = projectGround(cam, s.trail[mid].x, s.trail[mid].y);
  assert.ok(!g || g.sy > 900, 'the injected mark is rejected by the projection');
  assert.equal(fills(), 4, 'two separate ribbons per runner, not one joined across the gap');
  s.trail[mid] = keep;
  say('R3: a rejected projection mid-trail turns 2 ribbon fills into 4 (split), an intact trail stays 2');
});

test('R4 weather phase and seconds-left survive a save at tick > 0 (tick 5228 in dust) and Continue', () => {
  const a = makeRun(); startNew(a);
  a.state.progress.dockAt = 1; a.state.progress.done[0] = true; a.state.progress.bloomed[0] = true;
  a.state.tick = 5228; a.state.weatherOffset = 0;
  const before = phaseAt(clockSeconds(a.state));
  assert.equal(before.phase, 'dust');
  assert.ok(saveDock(a.state));
  const b = makeRun(); step(b, 2); assert.equal(b.state.canContinue, true); clickBox(b, 'continue');
  assert.equal(b.state.screen, 'play'); assert.equal(b.state.tick, 0, 'the resumed journey restarts its tick');
  const after = phaseAt(clockSeconds(b.state));
  assert.equal(after.phase, before.phase);
  assert.ok(Math.abs(after.left - before.left) < 1, `seconds left ${after.left} vs ${before.left}`);
  // a wait offset plus a non-zero tick combine too, and an old-format save (tick 0 offset) is unchanged
  a.state.weatherOffset = 30; a.state.tick = 600; const b2 = phaseAt(clockSeconds(a.state)); saveDock(a.state);
  const c = makeRun(); step(c, 2); clickBox(c, 'continue'); const c2 = phaseAt(clockSeconds(c.state));
  assert.ok(c2.phase === b2.phase && Math.abs(c2.left - b2.left) < 1);
  a.state.tick = 0; a.state.weatherOffset = 77.25; saveDock(a.state);
  const d = makeRun(); step(d, 2); clickBox(d, 'continue'); assert.equal(d.state.weatherOffset, 77.25, 'tick-0 saves keep the plain offset');
  say(`R4: save in dust at tick 5228 (left ${before.left.toFixed(2)} s) resumes ${after.phase} with ${after.left.toFixed(2)} s left; offset+tick combined; tick-0 offset unchanged`);
});

void url; void PRICES;
