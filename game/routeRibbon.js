// routeRibbon.js — exports: pinRoute, paintFork (plus planRoute, paintRibbon, forkLabels)
// The gold ribbon runs from the courier to the nearest road, then the shortest chain over the seven nodes,
// following the pinned branch. Chevrons march forward from the nearest forward point.

import { nearestRoad, branchPolyline, sampleRoad, edgeFrame, EDGE_LEN, FORK_CLOSE_ALONG } from './worldMap.js';
import { projectGround, cameraView, GOLD, INK, CHALK, pxPerM } from './desertCamera.js';
import { JOBS } from './taskBoard.js';
import { socketGuide, SOCKET_RANGE } from './cloudDelivery.js';

// node 0 is the Spindle, node k+1 is flower k; edge i<6 is the spoke Spindle->flower i, edge 6+k joins flower k to k+1
const edgeEnds = (i) => (i < 6 ? [0, i + 1] : [i - 5, ((i - 5) % 6) + 1]);

// Once the skiff is within 40 m of the fork mouth (or past the gate) the active job's branch can no longer change:
// pinning the other branch would draw a ribbon straight across the dunes, past the gate. Returns the lock reason or null.
export function branchLock(state, major = state.pin?.major) {
  const t = state.task;
  if (!t || JOBS[t.job].to !== major) return null;
  if (t.gate.latched) return 'Gate crossed: the lane is recorded';
  if (forkOpenAlong(state) >= FORK_CLOSE_ALONG) return 'Past the fork: the branch is locked';
  return null;
}

export function pinRoute(state, major, branch) {
  const lock = branchLock(state, major);
  if (lock) {
    const wanted = branch;
    branch = state.task.branch;
    if (wanted !== branch) state.toast = { text: lock, ticks: 150 };
  }
  state.pin = { major, branch };
  const t = state.task;
  if (t && JOBS[t.job].to === major && !lock) t.branch = branch;
  return state.pin;
}

export function planRoute(state, x, y, major, branch) {
  const world = state.world, target = major + 1;
  const near = nearestRoad(world, x, y, state.task ? { edge: state.task.job, branch } : null);
  const len = (i) => world.edges[i].branches[branch].length;
  // all-pairs shortest cost over the seven nodes (Floyd–Warshall) with next-hop memory
  const cost = Array.from({ length: 7 }, (_, i) => Array.from({ length: 7 }, (_, j) => (i === j ? 0 : Infinity)));
  const via = Array.from({ length: 7 }, () => Array(7).fill(null));
  for (let i = 0; i < 12; i++) {
    const [a, b] = edgeEnds(i);
    cost[a][b] = cost[b][a] = len(i); via[a][b] = { edge: i, to: b }; via[b][a] = { edge: i, to: a };
  }
  for (let k = 0; k < 7; k++) for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
    if (cost[i][k] + cost[k][j] < cost[i][j]) { cost[i][j] = cost[i][k] + cost[k][j]; via[i][j] = via[i][k]; }
  }
  const [a, b] = edgeEnds(near.edge);
  const toA = (near.along / EDGE_LEN) * len(near.edge), toB = len(near.edge) - toA;
  const viaA = toA + cost[a][target], viaB = toB + cost[b][target];
  const first = viaA <= viaB ? a : b;
  const pts = [{ x, y }, { x: near.px, y: near.py }];
  const stub = branchPolyline(world, near.edge, branch, near.along, first === a ? 0 : EDGE_LEN);
  pts.push(...stub.slice(1));
  let at = first;
  while (at !== target) {
    const hop = via[at][target];
    const [ea] = edgeEnds(hop.edge);
    const poly = branchPolyline(world, hop.edge, branch, ea === at ? 0 : EDGE_LEN, ea === at ? EDGE_LEN : 0);
    pts.push(...poly.slice(1));
    at = hop.to;
  }
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return { points: pts, length };
}

export function routeFor(state) {
  const pin = state.pin;
  if (!pin) return null;
  const c = state.skiff.parked || !state.courier.aboard ? state.courier : state.skiff;
  return planRoute(state, c.x, c.y, pin.major, pin.branch);
}

export function paintRibbon(ctx, state) {
  const route = routeFor(state);
  if (!route) return;
  const cam = cameraView(state);
  const dense = [];
  for (let i = 1; i < route.points.length; i++) {
    const p = route.points[i - 1], q = route.points[i];
    const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    for (let s = 0; s < l; s += 10) dense.push({ x: p.x + ((q.x - p.x) * s) / l, y: p.y + ((q.y - p.y) * s) / l, ux: (q.x - p.x) / l, uy: (q.y - p.y) / l });
  }
  const proj = (p, off) => projectGround(cam, p.x + p.uy * off, p.y - p.ux * off);
  // ink under-stroke first so gold keeps its edge against chalk roads, then the gold ribbon itself
  for (const [half, color] of [[4.4, INK], [3, GOLD]]) {
    let prev = null;
    ctx.fillStyle = ctx.strokeStyle = color;
    for (let i = dense.length - 1; i >= 0; i--) {
      const a = proj(dense[i], half), b = proj(dense[i], -half);
      const cur = a && b && a.d < 2200 ? { a, b } : null;
      if (prev && cur) {
        ctx.beginPath();
        ctx.moveTo(prev.a.sx, prev.a.sy); ctx.lineTo(prev.b.sx, prev.b.sy); ctx.lineTo(cur.b.sx, cur.b.sy); ctx.lineTo(cur.a.sx, cur.a.sy);
        ctx.closePath(); ctx.fill(); ctx.lineWidth = 1; ctx.stroke();
      }
      prev = cur;
    }
  }
  // chevrons marching forward every 36 m
  const phase = (state.tick * 0.45) % 36;
  ctx.strokeStyle = INK; ctx.lineWidth = 2;
  for (let i = Math.floor(phase / 10); i < dense.length; i += 4) {
    const p = dense[i];
    const tip = projectGround(cam, p.x + p.ux * 7, p.y + p.uy * 7);
    // wings sit 3 m behind the point and 5 m to either side of the heading (u = forward, (uy, -ux) = left)
    const l = projectGround(cam, p.x - p.ux * 3 + p.uy * 5, p.y - p.uy * 3 - p.ux * 5);
    const r = projectGround(cam, p.x - p.ux * 3 - p.uy * 5, p.y - p.uy * 3 + p.ux * 5);
    if (!tip || !l || !r || tip.d > 1700) continue;
    ctx.fillStyle = CHALK;
    ctx.beginPath(); ctx.moveTo(tip.sx, tip.sy); ctx.lineTo(l.sx, l.sy); ctx.lineTo(r.sx, r.sy); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

// Gold socket ring on the ground (8 m hook radius) with a pole and diamond so it reads from the parking spot.
export function paintSocketRing(ctx, state) {
  const guide = socketGuide(state);
  if (!guide) return;
  const cam = cameraView(state), pulse = 0.5 + 0.5 * Math.sin(state.tick * 0.12);
  const pts = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push(projectGround(cam, guide.x + Math.cos(a) * SOCKET_RANGE, guide.y + Math.sin(a) * SOCKET_RANGE));
  }
  const trace = () => { ctx.beginPath(); let pen = false; for (const p of pts) { if (!p) { pen = false; continue; } if (pen) ctx.lineTo(p.sx, p.sy); else ctx.moveTo(p.sx, p.sy); pen = true; } };
  ctx.lineJoin = 'round';
  if (pts.every(Boolean)) { trace(); ctx.closePath(); ctx.fillStyle = guide.inRange ? 'rgba(255,227,74,0.42)' : `rgba(255,227,74,${0.12 + 0.12 * pulse})`; ctx.fill(); }
  for (const [w, col] of [[9, INK], [5, GOLD]]) { trace(); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); }
  const c = projectGround(cam, guide.x, guide.y);
  if (c && !guide.inRange) {
    const h = Math.min(240, pxPerM(c.d) * 4);
    ctx.strokeStyle = INK; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(c.sx, c.sy); ctx.lineTo(c.sx, c.sy - h); ctx.stroke();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 3.5; ctx.stroke();
    const d = 11 + 3 * pulse;
    ctx.beginPath(); ctx.moveTo(c.sx, c.sy - h - d); ctx.lineTo(c.sx + d, c.sy - h); ctx.lineTo(c.sx, c.sy - h + d); ctx.lineTo(c.sx - d, c.sy - h); ctx.closePath();
    ctx.fillStyle = GOLD; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
  }
}

// Where along its own edge the task's skiff is, or null when there is no open fork to show.
export function forkOpenAlong(state) {
  const t = state.task;
  if (!t || t.gate.latched) return null;
  const c = state.courier.aboard ? state.skiff : state.courier;
  return edgeFrame(state.world, JOBS[t.job].id, c.x, c.y).along;
}

// Fork labels at the mouths while the branch choice is still open: they retire 40 m before the mouth (FORK_CLOSE_ALONG),
// so they never ride down onto the cloud and the rider, and they are clamped above the cloud's box while open.
export function forkLabels(state) {
  const t = state.task;
  if (!t || t.gate.latched || state.screen !== 'play') return [];
  if (forkOpenAlong(state) >= FORK_CLOSE_ALONG) return [];
  const edge = JOBS[t.job].id;
  const cam = cameraView(state);
  const out = [];
  const spec = [['dew', 'Dew arch +24', -1], ['salt', `Salt cut −${state.progress.wax ? 12 : 20}`, 1]];
  for (const [branch, text, side] of spec) {
    const p = sampleRoad(state.world, edge, branch, 300);
    const g = projectGround(cam, p.x, p.y);
    if (!g || g.d > 1500 || g.d < 40) continue;
    const w = 17 * text.length + 36, h = 46;
    const x = side < 0 ? g.sx - 20 - w : g.sx + 20, y = Math.min(312, Math.max(268, g.sy - 96));
    out.push({ id: 'fork-' + branch, text, x, y, w, h, ax: g.sx, ay: g.sy, branch, active: t.branch === branch });
  }
  return out;
}

export function paintFork(ctx, state) {
  for (const f of forkLabels(state)) {
    ctx.strokeStyle = INK; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(f.x + (f.ax > f.x + f.w / 2 ? f.w : 0), f.y + f.h); ctx.lineTo(f.ax, f.ay); ctx.stroke();
    ctx.strokeStyle = CHALK; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = INK; ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.strokeStyle = f.branch === 'dew' ? '#7FD6EA' : '#E6AD68'; ctx.lineWidth = 3; ctx.strokeRect(f.x + 1.5, f.y + 1.5, f.w - 3, f.h - 3);
    ctx.fillStyle = CHALK; ctx.font = '700 28px "Trebuchet MS", "Segoe UI", sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillText(f.text, f.x + f.w / 2, f.y + f.h / 2 + 1);
  }
}

export const ribbonScale = pxPerM;
