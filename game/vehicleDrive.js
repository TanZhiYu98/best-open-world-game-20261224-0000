// vehicleDrive.js — exports: driveSkiff, walkCourier (plus RIGS, boardOrPark, slideMove)
// Skiff: speed eases to the surface cap over 1.2 s, coasts down in 2 s, brakes in 0.4 s.
// Yaw 110 deg/s at rest, 65 deg/s at speed. Foot: 8 m/s, stops in 0.12 s.

import { DEG, R_DISK } from './worldMap.js';

export const RIGS = {
  dart: { id: 'dart', name: 'Dart', salt: 22, dew: 17, dunes: 12, cap: 100 },
  tank: { id: 'tank', name: 'Tank', salt: 19, dew: 15, dunes: 11, cap: 120 },
};
export const SKIFF_R = 5;
export const FOOT_SPEED = 8;
export const BOARD_RANGE = 15;
export const PARK_SPEED = 3;
const DT = 1 / 60;
const ACCEL_S = 1.2;      // seconds from rest to the surface cap
const COAST_S = 2;        // seconds from the cap to rest with no key held
const BRAKE_S = 0.4;      // seconds from the cap to rest on Space
const REVERSE_CAP = -6;   // m/s
const BOOST = 1.2;        // Shift multiplies the cap while wind lasts
const YAW_REST = 110, YAW_LOSS = 45; // deg/s: full at rest, 65 at the surface cap
const FOOT_STOP_S = 0.12;
const FOOT_R = 1.5;

const STEER_EASE = 1 - Math.exp(-9 * DT);   // smoothed steering reaches ~90% in 0.26 s and fades the same way
const ACCEL_EASE = 1 - Math.exp(-7 * DT);   // smoothed acceleration, so a brake stamp reads as a surge, not a spike
const TRAIL_STEP = 2;                       // metres between recorded skiff positions
const TRAIL_MAX = 80;                       // 80 points at 2-2.4 m (a point is dropped on the first tick past 2 m): about the last 175 m
const TRAIL_BREAK = 12;                     // a jump this big (dock teleport, hop-off and walk) starts a fresh trail
export const MAX_BANK_DEG = 20;           // rider lean at full steer and full speed; the hull rolls about half of it
export const ACCEL_REF = 18;                // m/s^2 that counts as "full" acceleration for the tether

const approach = (v, target, step) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));
const held = (keys, ...codes) => codes.some((c) => keys[c]);
const axis = (keys, plus, minus) => (held(keys, ...plus) ? 1 : 0) - (held(keys, ...minus) ? 1 : 0);
const RIGHT = ['KeyD', 'ArrowRight'], LEFT = ['KeyA', 'ArrowLeft'], UP = ['KeyW', 'ArrowUp'], DOWN = ['KeyS', 'ArrowDown'];

export const surfaceOf = (kind) => (kind === 'dunes' || kind === 'dew' ? kind : 'salt');

// Move a circular body, sliding along solid trunks and the cliff edge.
export function slideMove(world, p, nx, ny, radius) {
  let x = nx, y = ny;
  for (const t of world.solids) {
    const dx = x - t.x;
    if (dx > 12 || dx < -12) continue;
    const dy = y - t.y, d = Math.hypot(dx, dy), min = t.r + radius;
    if (d < min && d > 1e-6) { x = t.x + (dx / d) * min; y = t.y + (dy / d) * min; }
  }
  const r = Math.hypot(x, y), lim = R_DISK - radius;
  if (r > lim) { x *= lim / r; y *= lim / r; }
  const moved = Math.hypot(x - p.x, y - p.y);
  p.x = x; p.y = y;
  return moved;
}

// Returns metres travelled this tick.
export function driveSkiff(state, keys, surface) {
  const s = state.skiff, r = RIGS[s.rig];
  const cap0 = r[surface], v0 = s.v;
  const fwd = held(keys, ...UP), back = held(keys, ...DOWN);
  const boost = held(keys, 'ShiftLeft', 'ShiftRight') && fwd && s.wind > 0 && !keys.Space;
  const cap = cap0 * (boost ? BOOST : 1);
  if (boost) s.wind = Math.max(0, s.wind - DT);
  if (keys.Space) s.v = approach(s.v, 0, (cap0 / BRAKE_S) * DT);
  else if (fwd) s.v = approach(s.v, cap, (cap0 / ACCEL_S) * DT);
  else if (back) s.v = approach(s.v, REVERSE_CAP, (cap0 / ACCEL_S) * DT);
  else s.v = approach(s.v, 0, (cap0 / COAST_S) * DT);
  const rate = YAW_REST - YAW_LOSS * Math.min(1, Math.abs(s.v) / cap0);
  s.heading = (s.heading + axis(keys, RIGHT, LEFT) * rate * DT + 360) % 360;
  s.boosting = boost;
  const moved = slideMove(state.world, s, s.x + Math.sin(s.heading * DEG) * s.v * DT, s.y - Math.cos(s.heading * DEG) * s.v * DT, SKIFF_R);
  if (moved < Math.abs(s.v) * DT * 0.5) s.v *= 0.9;
  state.courier.x = s.x; state.courier.y = s.y; state.courier.heading = s.heading;
  // movement feel: smoothed steer (+1 right) and smoothed acceleration; the pose they drive is a pure function of these
  s.steer += (axis(keys, RIGHT, LEFT) - s.steer) * STEER_EASE;
  s.accel += ((s.v - v0) / DT - s.accel) * ACCEL_EASE;
  recordTrail(state);
  return moved;
}

// Off the skiff (on foot, parked) the lean and the tether surge die away; the trail stays where it was left.
export function settleSkiff(s) {
  s.steer += (0 - s.steer) * STEER_EASE;
  s.accel += (0 - s.accel) * ACCEL_EASE;
  if (Math.abs(s.steer) < 1e-4) s.steer = 0;
  if (Math.abs(s.accel) < 1e-3) s.accel = 0;
}

function recordTrail(state) {
  const s = state.skiff, tr = state.trail;
  if (Math.abs(s.v) < 1) return;
  const last = tr[tr.length - 1], r2 = (n) => Math.round(n * 100) / 100;
  if (last) {
    const d = Math.hypot(s.x - last.x, s.y - last.y);
    if (d < TRAIL_STEP) return;
    if (d > TRAIL_BREAK) tr.length = 0;
  }
  tr.push({ x: r2(s.x), y: r2(s.y), h: r2(s.heading) });
  if (tr.length > TRAIL_MAX) tr.splice(0, tr.length - TRAIL_MAX);
}

// Pose numbers for drawing and for tests. Bank is degrees, + leans right; zero when straight, stopped or reduced motion.
export function movementOf(state) {
  const s = state.skiff, ref = RIGS[s.rig].salt;
  const speedFrac = Math.min(1, Math.abs(s.v) / ref);
  const calm = !!state.reduced;
  const steerEff = calm ? 0 : s.steer * speedFrac;
  const r1 = (n) => Math.round(n * 1000) / 1000;
  return {
    steer: r1(s.steer), steerEff: r1(steerEff), speedFrac: r1(speedFrac),
    bankDeg: r1(steerEff * MAX_BANK_DEG), accel: r1(s.accel),
    accelUnit: r1(calm ? 0 : Math.max(-1, Math.min(1, s.accel / ACCEL_REF))),
  };
}

// Trail summary: recorded metres and the heading change across the last 40 m, the curve a turn leaves behind.
export function trailStats(state) {
  const tr = state.trail;
  if (!tr.length) return { points: 0, metres: 0, turnDeg: 0 };
  let metres = 0;
  for (let i = 1; i < tr.length; i++) metres += Math.hypot(tr[i].x - tr[i - 1].x, tr[i].y - tr[i - 1].y);
  const a = tr[Math.max(0, tr.length - 21)], b = tr[tr.length - 1];
  const turn = ((b.h - a.h + 540) % 360) - 180;
  return { points: tr.length, metres: Math.round(metres * 10) / 10, turnDeg: Math.round(turn * 10) / 10 };
}

export function walkCourier(state, keys) {
  const c = state.courier;
  c.heading = (c.heading + axis(keys, RIGHT, LEFT) * YAW_REST * DT + 360) % 360;
  c.v = approach(c.v || 0, axis(keys, UP, DOWN) * FOOT_SPEED, (FOOT_SPEED / FOOT_STOP_S) * DT);
  slideMove(state.world, c, c.x + Math.sin(c.heading * DEG) * c.v * DT, c.y - Math.cos(c.heading * DEG) * c.v * DT, FOOT_R);
  c.walking = Math.abs(c.v) > 0.5;
}

// Q: park below 3 m/s, or board within 15 m. Returns a toast string.
export function boardOrPark(state) {
  const c = state.courier, s = state.skiff;
  if (c.aboard) {
    if (Math.abs(s.v) >= PARK_SPEED) return 'Slow below 3 m/s to park';
    s.v = 0; s.parked = true; c.aboard = false;
    const side = (s.heading + 90) * DEG;
    c.x = s.x + Math.sin(side) * 5; c.y = s.y - Math.cos(side) * 5; c.v = 0;
    return 'Skiff parked';
  }
  const d = Math.hypot(c.x - s.x, c.y - s.y);
  if (d > BOARD_RANGE) return `Skiff is ${Math.round(d)} m away — come within 15 m to board`;
  c.aboard = true; s.parked = false; c.x = s.x; c.y = s.y; c.heading = s.heading; c.v = 0;
  return 'Aboard';
}
