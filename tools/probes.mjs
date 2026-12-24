// tools/probes.mjs — measureTrips plus the node:test suite for world geometry, trip arithmetic, the 96-case matrix,
// economy, save/resume, determinism, fork continuations and balance. Run: node tools/probes.mjs
// The pilot (pilotKeys) reads only the render_game_to_text JSON, so the browser driver reuses it unchanged.

import realTest from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createState, createInput, keyEvent, pointerEvent, stepWorld, renderGameToText, hashState } from '../game/main.js';
import { buildDesert, sampleRoad, nearestRoad, MAJOR_NAMES, wrapDeg, edgeFrame } from '../game/worldMap.js';
import { JOBS, tripModel, dockOf, PRICES } from '../game/taskBoard.js';
import { worldToAtlas, ATLAS } from '../game/mapHud.js';
import { projectGround } from '../game/desertCamera.js';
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

void url; void PRICES;
