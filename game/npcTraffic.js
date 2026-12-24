// npcTraffic.js — exports: moveMail, circleSprings (plus makeMail, rimPoint)
// Three mail skiffs trace the rim clockwise at 15 m/s and ease to a stop within 30 m of the player's courier or skiff,
// so the rim never feels like a scripted obstacle. Flocks of birds circle the 12 springs and point the way to a free pearl.

import { bearingOf } from './worldMap.js';

const MAIL_SPEED = 15;     // m/s along the rim
const YIELD_RANGE = 30;    // m: closer than this and the mail skiff halts
const MAIL_ACCEL = 20;     // m/s^2 both ways
const LAP = 6 * 1440;      // the six rim roads close a hexagon, 8640 m
const WAKE_POINTS = 8;     // dust trail samples kept for drawing

export const makeMail = () => [0, 1, 2].map((n) => ({ s: n * (LAP / 3), v: MAIL_SPEED, x: 0, y: 0, heading: 0, wake: [] }));

// Position along the closed hexagon of rim roads; s in metres.
export function rimPoint(world, s) {
  const m = ((s % LAP) + LAP) % LAP;
  const i = Math.floor(m / 1440), t = (m - i * 1440) / 1440;
  const a = world.majors[i], b = world.majors[(i + 1) % 6];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, heading: (bearingOf(b.x - a.x, b.y - a.y) + 360) % 360 };
}

export function moveMail(state) {
  const { courier, skiff } = state;
  for (const m of state.mail) {
    const gap = Math.min(Math.hypot(m.x - courier.x, m.y - courier.y), Math.hypot(m.x - skiff.x, m.y - skiff.y));
    const want = gap < YIELD_RANGE ? 0 : MAIL_SPEED;
    const dv = Math.max(-1, Math.min(1, want - m.v)) * MAIL_ACCEL / 60;
    m.v = Math.max(0, Math.min(MAIL_SPEED, m.v + dv));
    m.s += m.v / 60;
    const p = rimPoint(state.world, m.s);
    m.x = p.x; m.y = p.y; m.heading = p.heading;
    if (state.tick % 6 === 0) { m.wake.unshift({ x: m.x, y: m.y }); m.wake.length = Math.min(m.wake.length, WAKE_POINTS); }
  }
}

// Birds circle each spring on a fixed orbit; a pure function of time so drawing never mutates state.
export function circleSprings(world, tick) {
  const flocks = [];
  for (const sp of world.springs) {
    for (let b = 0; b < 4; b++) {
      const spin = b % 2 ? 1 : -1, a = tick * 0.02 * spin + b * 1.7 + sp.id, r = 18 + b * 4;
      flocks.push({ x: sp.x + Math.cos(a) * r, y: sp.y + Math.sin(a) * r, alt: 14 + b * 2 });
    }
  }
  return flocks;
}
