// main.js — exports: stepWorld, createState, createInput, renderGameToText (plus input handlers and hooks)
// Fixed 60 Hz. Menus consume input before movement; then stops, gate, delivery and rewards resolve before camera and HUD.
// Draw never mutates the simulation.

import { SEED, buildDesert, nearestRoad, edgeFrame, bearingOf, MAJOR_NAMES, sampleRoad } from './worldMap.js';
import { driveSkiff, walkCourier, boardOrPark, surfaceOf, settleSkiff, movementOf, trailStats, RIGS } from './vehicleDrive.js';
import { towCloud, resolveStops, waterFlower, socketOf, socketGuide } from './cloudDelivery.js';
import { JOBS, dockOf, isAvailable, abandonJob } from './taskBoard.js';
import { pinRoute, paintRibbon, paintFork, paintSocketRing, routeFor, forkLabels } from './routeRibbon.js';
import { stepCamera, drawTerrain, drawRoads, cameraView } from './desertCamera.js';
import { drawWorld, crownFlags } from './landmarks.js';
import { drawRider, drawTether, drawTracks, tetherPose, worldActors, boardSprites, drawWorkScene } from './courier.js';
import { phaseAt, clockSeconds, drawDust } from './weatherCycle.js';
import { moveMail, makeMail } from './npcTraffic.js';
import { drawAtlas, drawMinimap, pinBoxId } from './mapHud.js';
import { drawMission, drawMenus, uiLayout, activateUi, moveFocus, hudBoxes, nearDispatcher, visibleCrownFlags } from './screens.js';
import { saveDock, resumeDock, readSaved, freshProgress, saveConfig } from './saveProgress.js';

const RESERVED_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyQ', 'KeyM', 'KeyJ', 'Escape', 'Enter', 'Tab', 'KeyF']);

export function createState(seed = SEED) {
  return {
    seed, world: buildDesert(seed), tick: 0, frame: 0, screen: 'menu', prevScreen: 'menu', weatherOffset: 0,
    courier: { x: 2, y: 8, heading: 30, v: 0, aboard: false, walking: false },
    skiff: { x: 10, y: 12, heading: 0, v: 0, wind: 4, windCap: 4, rig: 'dart', parked: true, boosting: false, steer: 0, accel: 0 },
    trail: [], cloud: null, task: null, pin: { major: 0, branch: 'salt' }, progress: freshProgress(),
    camera: { heading: 30, mode: 'menu', still: 0 }, mail: makeMail(), toast: { text: '', ticks: 0 },
    board: { at: -1, job: 0, rig: 'dart', branch: 'salt' }, focusId: 'new', canContinue: false,
    reward: null, fail: null, snapshot: null, road: null, reduced: false, mapSel: 0, confirmReset: false, manual: false,
  };
}

export const createInput = () => ({ keys: {}, taps: [], clicks: [], pointer: { x: 0, y: 0, down: false } });

export function keyEvent(input, type, code) {
  if (type === 'down') { if (!input.keys[code]) input.taps.push(code); input.keys[code] = true; } else delete input.keys[code];
}
export function pointerEvent(input, type, x, y) {
  input.pointer.x = x; input.pointer.y = y;
  if (type === 'down') { input.pointer.down = true; input.clicks.push({ x, y }); } else if (type === 'up') input.pointer.down = false;
}
// A lost focus drops everything queued: held keys, taps and clicks that would otherwise fire after the window returns.
export const blurInput = (input) => { input.keys = {}; input.taps.length = 0; input.clicks.length = 0; input.pointer.down = false; };

function startJourney(state, resume) {
  const fresh = createState(state.seed);
  const { reduced, manual } = state; // boot-time preferences survive a new or continued journey
  for (const k of Object.keys(fresh)) if (k !== 'world') state[k] = fresh[k];
  state.reduced = reduced; state.manual = manual;
  if (resume && resumeDock(state)) {
    const at = state.progress.dockAt, d = dockOf(state.world, at);
    state.skiff.x = d.slot.x; state.skiff.y = d.slot.y;
    state.courier.x = d.slot.x - 8; state.courier.y = d.slot.y + 12;
    state.board.at = at;
  }
  state.screen = 'play'; state.canContinue = false;
  state.toast = { text: 'Walk to the board and press E', ticks: 240 };
}

const hit = (boxes, p) => boxes.find((b) => !b.disabled && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);

function uiInput(state, input) {
  const taps = input.taps, s = state.screen;
  const boxes = uiLayout(state);
  const act = (id) => {
    const r = activateUi(state, id);
    if (r.start) startJourney(state, r.start === 'continue');
    if (r.reset) startJourney(state, false);
  };
  for (const c of input.clicks) { const b = hit(boxes, c); if (b) { state.focusId = b.id; act(b.id); } }
  for (const k of taps) {
    if (k === 'Escape') {
      if (s === 'pause' || s === 'board' || s === 'map' || s === 'log') state.screen = 'play';
      else if (s === 'help') state.screen = state.prevScreen === 'help' ? 'menu' : state.prevScreen;
      else if (s === 'fail') abandonJob(state);
    } else if (s === 'map' && (k === 'KeyM' || k === 'KeyJ')) state.screen = 'play';
    else if (s === 'log' && k === 'KeyJ') state.screen = 'play';
    else if (s === 'map' && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      // seven pins in a ring: Spindle (-1), then the six flowers
      state.mapSel = ((state.mapSel + 1 + (k === 'ArrowRight' ? 1 : 6)) % 7) - 1; state.focusId = pinBoxId(state.mapSel);
    } else if (s === 'map' && k === 'Tab') pinRoute(state, state.pin.major, state.pin.branch === 'dew' ? 'salt' : 'dew');
    else if (s === 'map' && k === 'Enter') pinRoute(state, state.mapSel, state.pin.branch);
    else if (k === 'ArrowDown' || k === 'ArrowRight' || k === 'Tab') moveFocus(state, 1);
    else if (k === 'ArrowUp' || k === 'ArrowLeft') moveFocus(state, -1);
    else if (k === 'Enter' || k === 'Space') { if (state.focusId && boxes.some((b) => b.id === state.focusId && !b.disabled)) act(state.focusId); }
  }
  if (s === 'board' && !boxes.some((b) => b.id === state.focusId)) state.focusId = 'accept';
}

function playInput(state, input) {
  const taps = input.taps;
  for (const k of taps) {
    if (k === 'Escape') { state.screen = 'pause'; state.focusId = 'resume'; }
    else if (k === 'KeyM') { state.screen = 'map'; state.mapSel = state.pin.major; state.focusId = 'branch-' + state.pin.branch; }
    else if (k === 'KeyJ') { state.screen = 'log'; state.focusId = 'back'; state.prevScreen = 'play'; }
    else if (k === 'KeyQ') state.toast = { text: boardOrPark(state), ticks: 120 };
    else if (k === 'KeyE') {
      const at = nearDispatcher(state);
      if (state.task?.hook.on || (state.task && state.task.gate.latched)) continue;
      if (at !== null && !state.task) {
        state.board.at = at;
        const first = JOBS.find((j) => j.from === at && isAvailable(state.progress, j));
        if (first && JOBS[state.board.job].from !== at) state.board.job = first.id;
        if (!first) { state.toast = { text: 'Water the flower first — nothing to dispatch here', ticks: 150 }; continue; }
        state.screen = 'board'; state.focusId = 'accept';
      } else if (at !== null && state.task) state.toast = { text: 'Finish this job first, or Esc → Retry', ticks: 150 };
    }
  }
  if (state.screen === 'play' && input.clicks.length) {
    const c = input.clicks[0];
    if (c.x >= 1048 && c.x <= 1256 && c.y >= 488 && c.y <= 696) { state.screen = 'map'; state.mapSel = state.pin.major; state.focusId = 'branch-' + state.pin.branch; }
  }
}

export function stepWorld(state, input) {
  state.frame++;
  const s = state.screen;
  if (s !== 'play' && s !== 'reward') {
    uiInput(state, input);
    input.taps.length = 0; input.clicks.length = 0;
    if (state.screen === 'menu') { state.canContinue = !!readSaved(); state.camera.heading = (state.camera.heading + 0.1) % 360; }
    if (state.screen === 'play') stepCamera(state, input);
    return;
  }
  if (s === 'play') playInput(state, input);
  if (state.screen !== 'play' && state.screen !== 'reward') { input.taps.length = 0; input.clicks.length = 0; return; }
  state.tick++;
  const c = state.courier, sk = state.skiff, keys = input.keys;
  if (state.screen === 'reward') {
    const r = state.reward;
    r.ticks++;
    if ((r.ticks > 45 && (input.taps.includes('Enter') || input.taps.includes('Space') || input.clicks.length)) || r.ticks >= 240) {
      state.screen = state.progress.done.every(Boolean) ? 'win' : 'play'; state.focusId = 'roam';
      if (state.screen === 'win') state.focusId = 'roam';
      state.camera.still = 0;
    }
  } else {
    state.progress.elapsedTicks++;
    const t = state.task;
    const road = nearestRoad(state.world, c.x, c.y, t ? { edge: t.job, branch: t.branch } : null);
    state.road = road;
    const surface = road.onRoad ? surfaceOf(road.kind) : 'dunes';
    let moved = 0;
    if (c.aboard) moved = driveSkiff(state, keys, surface);
    else { walkCourier(state, keys); sk.v = 0; settleSkiff(sk); }
    towCloud(state, moved, surface);
    resolveStops(state);
    waterFlower(state, input);
    if (state.reward && state.screen === 'reward') saveDock(state);
  }
  moveMail(state);
  if (state.toast.ticks > 0) state.toast.ticks--;
  stepCamera(state, input);
  input.taps.length = 0; input.clicks.length = 0;
}

// ---------- text state for tests and the browser driver ----------
export function renderGameToText(state) {
  const c = state.courier, sk = state.skiff, t = state.task, w = phaseAt(clockSeconds(state));
  const r2 = (n) => Math.round(n * 100) / 100;
  let vertex = null;
  if (t) {
    const e = JOBS[t.job].id, { along } = edgeFrame(state.world, e, c.x, c.y);
    const v = state.world.edges[e].branches[t.branch].verts.find((q) => q.along > Math.max(along + 1, 1)) ?? null;
    if (v) vertex = { x: r2(v.x), y: r2(v.y), along: v.along, bearing: r2((bearingOf(v.x - c.x, v.y - c.y) + 360) % 360), dist: r2(Math.hypot(v.x - c.x, v.y - c.y)), index: state.world.edges[e].branches[t.branch].verts.indexOf(v) };
  }
  let socket = null, targetDist = null, lookahead = null;
  if (t) {
    // a carrot 70 m down the chosen branch from the courier's projection: steering to it re-joins the road from the dock
    const e = JOBS[t.job].id, { along } = edgeFrame(state.world, e, c.x, c.y), p = sampleRoad(state.world, e, t.branch, Math.min(1440, Math.max(0, along) + 70));
    lookahead = { x: r2(p.x), y: r2(p.y), bearing: r2((bearingOf(p.x - c.x, p.y - c.y) + 360) % 360), dist: r2(Math.hypot(p.x - c.x, p.y - c.y)) };
    const job = JOBS[t.job], f = state.world.majors[job.to], sk2 = socketOf(state.world, job);
    socket = { x: r2(sk2.x), y: r2(sk2.y), bearing: r2((bearingOf(sk2.x - c.x, sk2.y - c.y) + 360) % 360), dist: r2(Math.hypot(sk2.x - c.x, sk2.y - c.y)) };
    targetDist = r2(Math.hypot(f.x - sk.x, f.y - sk.y));
  }
  const near = state.world.stops.map((q) => ({ q, d: Math.hypot(q.x - c.x, q.y - c.y) })).filter((o) => o.d < 90).sort((a, b) => a.d - b.d).slice(0, 5)
    .map((o) => ({ id: o.q.id, kind: o.q.kind, name: o.q.name, dist: r2(o.d), bearing: r2((bearingOf(o.q.x - c.x, o.q.y - c.y) + 360) % 360) }));
  const route = state.screen === 'play' || state.screen === 'map' ? routeFor(state) : null;
  const dock = nearDispatcher(state);
  const mv = movementOf(state), tp = state.cloud ? tetherPose(state) : null;
  return {
    tick: state.tick, frame: state.frame, screen: state.screen, mode: state.camera.mode,
    pose: { x: r2(c.x), y: r2(c.y), heading: r2(c.heading), aboard: c.aboard, walking: c.walking, metresNorth: r2(-c.y) },
    skiff: { steer: mv.steer, bank: mv.bankDeg, accel: mv.accel, x: r2(sk.x), y: r2(sk.y), heading: r2(sk.heading), speed: r2(sk.v), rig: sk.rig, wind: r2(sk.wind), windCap: sk.windCap, parked: sk.parked, distToCourier: r2(Math.hypot(sk.x - c.x, sk.y - c.y)), bearing: r2((bearingOf(sk.x - c.x, sk.y - c.y) + 360) % 360) },
    tether: tp ? { lagX: tp.lagX, lagY: tp.lagY, sag: tp.sag, taut: tp.taut } : null,
    trail: trailStats(state),
    rain: state.cloud ? { value: r2(state.cloud.rain), cap: state.cloud.cap, delta: r2(state.cloud.delta) } : null,
    task: t ? {
      job: t.job, name: JOBS[t.job].name, rig: t.rig, branch: t.branch, need: t.need, startTick: t.startTick,
      gate: { ...t.gate, rain: t.gate.rain === null ? null : r2(t.gate.rain), delta: r2(t.gate.delta), clipped: r2(t.gate.clipped) },
      hook: { ...t.hook }, pumped: t.pumped.length, pumpedIds: t.pumped, taken: t.taken.length, towed: r2(t.towed), vertex, lookahead, socket, targetDist, outcome: t.outcome,
    } : null,
    weather: { phase: w.phase, left: r2(w.left), clock: r2(clockSeconds(state)) },
    stops: { total: state.world.stops.length, discovered: Object.keys(state.progress.discovered).length, springs: Object.keys(state.progress.springsTaken).length, near },
    bearings: Object.fromEntries(state.world.majors.map((m) => [m.name, r2((bearingOf(m.x - c.x, m.y - c.y) + 360) % 360)])),
    route: route ? { length: Math.round(route.length), pin: state.pin } : null,
    socketGuide: socketGuide(state),
    mapSel: state.mapSel,
    dispatcher: dock,
    uiBoxes: [...hudBoxes(state), ...uiLayout(state)].map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), ...(b.disabled ? { disabled: true } : {}) })),
    toast: state.toast.ticks > 0 ? state.toast.text : '',
    rewards: { pearls: state.progress.pearls, restored: state.progress.done.filter(Boolean).length, done: state.progress.done.map((d) => (d ? 1 : 0)).join(''), wax: state.progress.wax, bellows: state.progress.bellows, last: state.reward ? { flower: state.reward.flower, pearls: state.reward.pearls, parts: state.reward.parts, rain: state.reward.rain, hookSeconds: Math.round(state.reward.hookSeconds * 10) / 10, next: state.reward.next } : null },
    elapsed: r2(state.progress.elapsedTicks / 60),
    hash: hashState(state),
  };
}

// Compact FNV-1a over the fields that define a run.
export function hashState(state) {
  const s = JSON.stringify([state.tick, state.screen, state.courier, state.skiff, state.trail, state.cloud, state.task, state.progress, state.weatherOffset, state.mail.map((m) => Math.round(m.s))]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

// ---------- drawing ----------
export function drawFrame(ctx, state) {
  if (state.screen === 'map') { drawAtlas(ctx, state); drawMenus(ctx, state); return; }
  const cam = cameraView(state);
  drawTerrain(ctx, state);
  const work = cam.mode === 'work' && state.task && state.screen !== 'menu';
  if (!work) drawRoads(ctx, state, state.world);
  if (work) drawWorkScene(ctx, state);
  else {
    if (state.task || state.screen === 'play') paintRibbon(ctx, state);
    paintSocketRing(ctx, state);
    if (state.screen !== 'menu') drawTracks(ctx, state);
    const flags = state.screen === 'play' ? new Set(visibleCrownFlags(state).map((b) => b.id)) : null;
    drawWorld(ctx, state, [...worldActors(state, cam, ctx), ...boardSprites(state, cam, ctx)], flags);
    if (state.screen !== 'menu') { drawRider(ctx, state); drawTether(ctx, state); }
  }
  drawDust(ctx, state);
  if (state.screen === 'play' || state.screen === 'board' || state.screen === 'pause') { paintFork(ctx, state); drawMission(ctx, state); drawMinimap(ctx, state); }
  if (state.screen === 'reward') drawMinimap(ctx, state);
  drawMenus(ctx, state);
}

// ---------- browser glue ----------
function boot() {
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  const manual = shot !== null;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const state = createState(SEED), input = createInput();
  state.manual = manual; state.shot = shot; saveConfig.enabled = !manual;
  state.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  state.canContinue = !!readSaved();
  let acc = 0;

  const toLogical = (e) => {
    const r = canvas.getBoundingClientRect(), sc = Math.min(r.width / 1280, r.height / 720);
    return { x: (e.clientX - r.left - (r.width - 1280 * sc) / 2) / sc, y: (e.clientY - r.top - (r.height - 720 * sc) / 2) / sc };
  };
  window.addEventListener('keydown', (e) => {
    if (RESERVED_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyF' && state.screen !== 'menu') { toggleFullscreen(); return; }
    keyEvent(input, 'down', e.code);
  });
  window.addEventListener('keyup', (e) => keyEvent(input, 'up', e.code));
  window.addEventListener('blur', () => blurInput(input));
  canvas.addEventListener('pointerdown', (e) => { const p = toLogical(e); pointerEvent(input, 'down', p.x, p.y); });
  window.addEventListener('pointerup', (e) => { const p = toLogical(e); pointerEvent(input, 'up', p.x, p.y); });
  canvas.addEventListener('pointermove', (e) => { const p = toLogical(e); input.pointer.x = p.x; input.pointer.y = p.y; });
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {});
  }
  const advance = (ms) => {
    acc += ms / (1000 / 60);
    let n = Math.floor(acc + 1e-9);
    acc -= n;
    while (n-- > 0) stepWorld(state, input);
    drawFrame(ctx, state);
  };
  window.advanceTime = (ms) => advance(ms);
  window.render_game_to_text = () => JSON.stringify(renderGameToText(state));
  let last = performance.now();
  if (!manual) {
    const loop = (now) => { advance(Math.min(100, now - last)); last = now; requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  } else drawFrame(ctx, state);
}

if (typeof document !== 'undefined' && document.getElementById('game')) boot();

export { pinRoute, forkLabels, crownFlags, abandonJob, MAJOR_NAMES, sampleRoad, RIGS };
