// cloudDelivery.js — exports: towCloud, waterFlower (plus resolveStops, socketOf)
// The cloud trails the skiff and leaks 1 rain per 40 m (double on dunes). One gate per trip.
// At the flower: hook at the socket, hold 120 ticks, commit once.

import { edgeFrame, nearestRoad, GATE_ALONG, bearingOf, wrapDeg } from './worldMap.js';
import { cameraView, projectGround } from './desertCamera.js';
import { JOBS, gateEffect, completeJob, WIND_BASE } from './taskBoard.js';
import { phaseAt, clockSeconds } from './weatherCycle.js';

export const HOLD_TICKS = 120;
export const SOCKET_RANGE = 8;
export const PUMP_RANGE = 10;

export function socketOf(world, job) {
  const f = world.majors[job.to], e = world.edges[job.id];
  return { x: f.x - e.ux * 30, y: f.y - e.uy * 30 };
}

// The socket sits 30 m short of the flower and hooks within 8 m, so it gets its own world marker: a gold ring on the
// ground plus a directional distance prompt. Pure function of state (the drawing and render_game_to_text both read it).
export function socketGuide(state) {
  const t = state.task;
  if (!t || !t.gate.latched || t.hook.on || t.outcome || state.screen !== 'play') return null;
  const c = state.courier, job = JOBS[t.job], f = state.world.majors[job.to], sock = socketOf(state.world, job);
  const dist = Math.hypot(sock.x - c.x, sock.y - c.y);
  const cam = cameraView(state);
  const rel = wrapDeg(bearingOf(sock.x - c.x, sock.y - c.y) - cam.heading);
  const arrow = Math.abs(rel) <= 33 ? '▲' : rel < 0 ? '◀' : '▶';
  const g = projectGround(cam, sock.x, sock.y);
  const inRange = dist <= SOCKET_RANGE;
  let text;
  if (c.aboard) text = Math.hypot(state.skiff.x - f.x, state.skiff.y - f.y) > 30 ? 'Park within 30 m of the flower with Q' : 'Park with Q, then walk to the gold ring';
  else if (Math.hypot(state.skiff.x - f.x, state.skiff.y - f.y) > 30) text = 'Skiff too far: park within 30 m of the flower';
  else text = inRange ? 'In the ring: press E, then hold E' : `Gold ring ${Math.round(dist)} m ${arrow}`;
  return { x: sock.x, y: sock.y, dist: Math.round(dist * 10) / 10, arrow, text, inRange, ring: !!g, sx: g ? Math.round(g.sx) : null, sy: g ? Math.round(g.sy) : null, aboard: c.aboard };
}

const toast = (state, text, ticks = 150) => { state.toast = { text, ticks }; };
const pulse = (state, delta) => { state.cloud.pulse = 70; state.cloud.delta = delta; };

export function towCloud(state, moved, surface) {
  const t = state.task, cl = state.cloud, s = state.skiff;
  if (!t || !cl) return;
  const k = 1 - Math.exp(-6 / 60);
  cl.x += (s.x + Math.sin(s.heading * Math.PI / 180) * 12 - cl.x) * k;
  cl.y += (s.y - Math.cos(s.heading * Math.PI / 180) * 12 - cl.y) * k;
  if (cl.pulse > 0) cl.pulse--;
  if (moved > 0) {
    const loss = (moved / 40) * (surface === 'dunes' ? 2 : 1);
    cl.rain = Math.max(0, cl.rain - loss);
    t.towed += moved;
  }
  const edge = JOBS[t.job].id;
  const { along } = edgeFrame(state.world, edge, s.x, s.y);
  if (t.prevAlong !== null && !t.gate.latched && t.prevAlong < GATE_ALONG && along >= GATE_ALONG) {
    const road = nearestRoad(state.world, s.x, s.y, { edge, branch: t.branch });
    const lane = road.onRoad && road.edge === edge && road.kind === 'dew' ? 'dew' : 'salt';
    const weather = phaseAt(clockSeconds(state)).phase;
    const g = gateEffect(cl.rain, cl.cap, lane, weather, state.progress.wax);
    Object.assign(t.gate, { latched: true, lane, weather, rain: cl.rain, delta: g.delta, clipped: g.clipped, tick: state.tick });
    // the physical crossing is the truth: the task and the pin follow the lane, whatever was pinned before
    t.branch = lane;
    if (state.pin && state.pin.major === JOBS[t.job].to) state.pin = { major: state.pin.major, branch: lane };
    cl.rain = g.after;
    pulse(state, g.delta);
    toast(state, `${lane === 'dew' ? 'Dew lane' : 'Salt gate'} ${g.delta >= 0 ? '+' : '−'}${Math.abs(Math.round(g.delta * 10) / 10)} rain${weather === 'dust' ? ' in dust' : ''}`);
  }
  t.prevAlong = along;
  if (cl.rain <= 0 && !t.outcome) {
    t.outcome = 'dry';
    state.fail = { reason: 'The cloud ran dry before it reached the flower.', need: t.need, rain: 0 };
    state.screen = 'fail';
  }
}

// Wells, windsocks, vanes, springs and the permanent discovery ink. Runs after movement.
export function resolveStops(state) {
  const { world, courier: c, skiff: s, task: t, progress: p } = state;
  const aboard = c.aboard;
  for (const st of world.stops) {
    const d = Math.hypot(st.x - c.x, st.y - c.y);
    if (d < 45 && !p.discovered[st.id]) p.discovered[st.id] = state.tick;
    if (st.kind === 'spring') {
      if (!aboard && d <= 12 && !p.springsTaken[st.id]) {
        p.springsTaken[st.id] = true; p.pearls += 1;
        toast(state, `${st.name}: +1 pearl`);
      }
      continue;
    }
    if (!t || !state.cloud || st.edge !== JOBS[t.job].id) continue;
    // a full tank wastes nothing: the pickup stays for the next time wind is low
    if ((st.kind === 'windsock' || st.kind === 'vane') && d <= 20 && !t.taken.includes(st.id) && s.wind < s.windCap - 0.01) {
      t.taken.push(st.id);
      const before = s.wind;
      s.wind = Math.min(s.windCap, s.wind + 1);
      toast(state, `${st.kind === 'vane' ? 'Vane' : 'Windsock'} +${Math.round((s.wind - before) * 10) / 10} s wind`);
    }
    if (st.kind === 'well' && !aboard && d <= PUMP_RANGE && !t.pumped.includes(st.id)
      && Math.hypot(s.x - c.x, s.y - c.y) <= 30) {
      const gain = Math.min(12, state.cloud.cap - state.cloud.rain);
      if (gain > 0.05) {
        t.pumped.push(st.id);
        state.cloud.rain += gain;
        pulse(state, gain);
        toast(state, `Well pumped +${Math.round(gain * 10) / 10} rain`);
      }
    }
  }
  // restored forks grow blue reeds and give 1 s wind per traversal
  if (t && c.aboard && state.road && state.road.onRoad && p.done[state.road.edge] && state.road.along > 60
    && !t.taken.includes('e' + state.road.edge)) {
    t.taken.push('e' + state.road.edge);
    s.wind = Math.min(s.windCap, s.wind + 1);
    toast(state, 'Blue reeds: +1 s wind');
  }
}

export function waterFlower(state, input) {
  const t = state.task;
  if (!t || t.outcome) return;
  const { world, courier: c, skiff: s } = state;
  const job = JOBS[t.job], f = world.majors[job.to], sock = socketOf(world, job), h = t.hook;
  const dc = Math.hypot(c.x - sock.x, c.y - sock.y);
  const wantsHook = input.taps.includes('KeyE') || input.clicks.length > 0;
  if (!h.on) {
    if (!wantsHook) return;
    if (!t.gate.latched) return toast(state, 'Cross the gate on the road first');
    if (Math.hypot(s.x - f.x, s.y - f.y) > 30) return toast(state, 'Park the skiff within 30 m of the flower');
    if (c.aboard) return toast(state, 'Park with Q, then walk to the socket');
    if (dc > SOCKET_RANGE) return toast(state, `Walk to the socket (${Math.round(dc)} m away)`);
    h.on = true; h.hold = 0; h.tick = state.tick;
    return toast(state, 'Hooked — hold E or the mouse to pour', 70);
  }
  if (c.aboard || dc > 12) {
    h.on = false; h.hold = 0;
    return toast(state, 'You left the socket — the hook let go');
  }
  if (input.keys.KeyE || input.pointer.down) h.hold = Math.min(HOLD_TICKS, h.hold + 1);
  if (h.hold >= HOLD_TICKS) {
    h.on = false;
    if (state.cloud.rain >= t.need) {
      state.progressBefore = state.progress.pearls;
      completeJob(state);
      state.screen = 'reward';
    } else {
      t.outcome = 'short';
      state.fail = { reason: `Only ${Math.round(state.cloud.rain)} rain reached the petals — this flower needs ${t.need}.`, need: t.need, rain: state.cloud.rain };
      state.screen = 'fail';
    }
  }
}

export { WIND_BASE };
