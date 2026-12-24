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
  const cap0 = r[surface];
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
  return moved;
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
