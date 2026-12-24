// taskBoard.js — exports: acceptRoute, buyUpgrade (plus JOBS, tripModel, gateEffect, completeJob, retryJob)
// 12 directed jobs: six spokes (Spindle -> flower, 40 rain) and six clockwise rim edges (flower -> next, 50 rain).

import { MAJOR_NAMES, bearingOf, GATE_ALONG } from './worldMap.js';
import { RIGS } from './vehicleDrive.js';
import { clockSeconds, forecastGate } from './weatherCycle.js';

export const JOBS = Array.from({ length: 12 }, (_, id) => (id < 6
  ? { id, from: -1, to: id, need: 40, name: `Spindle → ${MAJOR_NAMES[id]}` }
  : { id, from: id - 6, to: (id - 5) % 6, need: 50, name: `${MAJOR_NAMES[id - 6]} → ${MAJOR_NAMES[(id - 5) % 6]}` }));

export const PRICES = { wax: 4, bellows: 5 };
export const WIND_BASE = 4;
export const WIND_BELLOWS = 7;

export const dockOf = (world, at) => {
  const m = at < 0 ? world.spindle : world.majors[at];
  return at < 0
    ? { board: { x: -22, y: 10 }, slot: { x: 10, y: 12 } }
    : { board: { x: m.x - 22, y: m.y + 12 }, slot: { x: m.x + 10, y: m.y + 30 } };
};

export const isAvailable = (progress, job) => job.from < 0 || progress.bloomed[job.from];

export const pathStats = (branch, rigId) => {
  const rig = RIGS[rigId];
  return branch === 'dew'
    ? { length: 1560, gatePd: 780, eta: 480 / rig.salt + 1080 / rig.dew, etaGate: 240 / rig.salt + 540 / rig.dew }
    : { length: 1440, gatePd: 720, eta: 1440 / rig.salt, etaGate: 720 / rig.salt };
};

// Gate toll: dew lane adds 24 capped (dust takes 12 first); every other crossing costs 20 (12 with wax; dust adds 12).
export function gateEffect(rain, cap, lane, weather, wax) {
  const dust = weather === 'dust';
  let after;
  if (lane === 'dew') after = Math.min(cap, rain - (dust ? 12 : 0) + 24);
  else after = Math.max(0, rain - (wax ? 12 : 20) - (dust ? 12 : 0));
  return { after, delta: after - rain, clipped: lane === 'dew' ? Math.max(0, rain - (dust ? 12 : 0) + 24 - cap) : 0 };
}

export function tripModel(job, rigId, branch, weather, wax = false) {
  const rig = RIGS[rigId], st = pathStats(branch, rigId);
  const atGate = rig.cap - st.gatePd / 40;
  const g = gateEffect(atGate, rig.cap, branch === 'dew' ? 'dew' : 'salt', weather, wax);
  const arrival = Math.max(0, g.after - (st.length - st.gatePd) / 40);
  return { start: rig.cap, atGate, afterGate: g.after, delta: g.delta, clipped: g.clipped, arrival,
    eta: st.eta, etaGate: st.etaGate, length: st.length, enough: arrival >= job.need };
}

export function jobBearing(world, job) {
  const a = job.from < 0 ? world.spindle : world.majors[job.from], b = world.majors[job.to];
  return (bearingOf(b.x - a.x, b.y - a.y) + 360) % 360;
}

export const plainState = (state) => JSON.parse(JSON.stringify(state, (k, v) => (k === 'world' || k === 'snapshot' ? undefined : v)));

// Accept one destination, rig and branch: fit the parked skiff, hang the cloud, align bow and camera. No auto drive.
export function acceptRoute(state, jobId, rigId, branch) {
  const job = JOBS[jobId], p = state.progress;
  const dock = dockOf(state.world, job.from);
  const dispatcher = dock.board;
  if (!isAvailable(p, job)) return 'Water that flower first';
  if (Math.hypot(state.courier.x - dispatcher.x, state.courier.y - dispatcher.y) > 30) return 'Stand within 30 m of the dispatcher';
  if (Math.hypot(state.skiff.x - dock.slot.x, state.skiff.y - dock.slot.y) > 70) return 'Bring the skiff within 70 m of the dock';
  const s = state.skiff, c = state.courier;
  s.rig = rigId; s.x = dock.slot.x; s.y = dock.slot.y; s.v = 0; s.parked = true;
  state.trail = []; // the skiff just jumped to the dock slot: old tracks must not connect to untravelled ground
  s.windCap = p.bellows ? WIND_BELLOWS : WIND_BASE; s.wind = s.windCap;
  s.heading = jobBearing(state.world, job);
  c.aboard = false;
  const cap = RIGS[rigId].cap;
  state.cloud = { x: s.x, y: s.y, rain: cap, cap, pulse: 0, delta: 0 };
  state.task = {
    job: jobId, rig: rigId, branch, need: job.need, startTick: state.tick, startElapsed: p.elapsedTicks,
    gate: { latched: false, lane: null, weather: null, delta: 0, clipped: 0, rain: null, tick: null },
    pumped: [], taken: [], towed: 0, prevAlong: null, hook: { on: false, hold: 0, tick: null }, outcome: null,
  };
  state.pin = { major: job.to, branch };
  state.camera.heading = s.heading;
  state.snapshot = plainState(state);
  state.screen = 'play';
  return null;
}

export function retryJob(state) {
  if (!state.snapshot) return 'No job to retry';
  const snap = JSON.parse(JSON.stringify(state.snapshot));
  for (const k of Object.keys(state)) if (k !== 'world') delete state[k];
  Object.assign(state, snap, { snapshot: JSON.parse(JSON.stringify(snap)), screen: 'play' });
  state.toast = { text: 'Retry from the dock', ticks: 150 };
  return null;
}

// "Back to roam" after a failed pour: the spent cloud and the failed task are dropped so the courier can water, dispatch
// and accept a new job at once. Progress, wax and bellows are untouched; Retry is only offered while the snapshot lives.
export function abandonJob(state) {
  state.task = null; state.cloud = null; state.snapshot = null; state.fail = null;
  state.skiff.windCap = state.progress.bellows ? WIND_BELLOWS : WIND_BASE;
  state.skiff.wind = Math.min(state.skiff.wind, state.skiff.windCap);
  state.screen = 'play'; state.focusId = 'roam';
  state.toast = { text: 'Back to roam — walk to a board to start a new job', ticks: 150 };
}

export function buyUpgrade(state, which) {
  const p = state.progress, price = PRICES[which];
  if (!price || p[which]) return 'Already owned';
  if (p.pearls < price) return `Needs ${price} pearls (you have ${p.pearls})`;
  p.pearls -= price; p[which] = true;
  if (which === 'bellows') state.skiff.windCap = WIND_BELLOWS;
  return null;
}

// Pays once per job: 2 base, +1 for >= 70 rain, +1 for hooking within 85 s of dispatch.
export function completeJob(state) {
  const t = state.task, p = state.progress, job = JOBS[t.job];
  const first = !p.done[t.job];
  const hookSeconds = (t.hook.tick - t.startTick) / 60;
  const rain = state.cloud.rain;
  const parts = first ? [['Delivered', 2], ...(rain >= 70 ? [['Rain ≥ 70', 1]] : []), ...(hookSeconds <= 85 ? [['Hooked in 85 s', 1]] : [])] : [];
  const pearls = parts.reduce((n, q) => n + q[1], 0);
  const bloomedNow = !p.bloomed[job.to];
  // the log records the lane the skiff physically crossed the gate on, not the branch that was pinned
  const lane = t.gate.lane ?? t.branch;
  p.done[t.job] = true; p.doneBranch[t.job] = lane; p.doneRig[t.job] = t.rig;
  p.bloomed[job.to] = true; p.pearls += pearls; p.dockAt = job.to;
  const reward = {
    job: t.job, flower: MAJOR_NAMES[job.to], flowerIndex: job.to, first, pearls, parts, rain: Math.round(rain), hookSeconds,
    bloomed: bloomedNow, restored: p.done.filter(Boolean).length, rig: t.rig, branch: lane,
    next: nextLabel(state, job), ticks: 0, gate: { ...t.gate },
  };
  state.reward = reward;
  state.task = null; state.snapshot = null;
  state.cloud = null;
  return reward;
}

export function nextLabel(state, job) {
  const p = state.progress;
  const rim = JOBS[6 + job.to];
  if (p.done.every(Boolean)) return 'All twelve restored';
  if (!p.done[rim.id]) return MAJOR_NAMES[rim.to];
  const open = JOBS.find((j) => !p.done[j.id] && isAvailable(p, j));
  return open ? MAJOR_NAMES[open.to] : 'Roam';
}

// What the board shows for the chosen route, using the live weather clock.
export function previewJob(state, jobId, rigId, branch) {
  const st = pathStats(branch, rigId);
  const weather = forecastGate(state, st.etaGate);
  const m = tripModel(JOBS[jobId], rigId, branch, weather, state.progress.wax);
  return { ...m, weather, clock: clockSeconds(state) };
}

export const GATE_AT = GATE_ALONG;
