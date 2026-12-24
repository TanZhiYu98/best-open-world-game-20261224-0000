// mapHud.js — exports: drawAtlas, drawMinimap (plus atlasBoxes, minimapBox, worldToAtlas)
// North-up atlas and circular minimap share one drawing of sectors, roads, gates, discoveries, skiff and route.

import { R_DISK, MAJOR_NAMES, SECTORS, DEG, branchPolyline, sampleRoad } from './worldMap.js';
import { INK, CHALK, SAND, GOLD } from './desertCamera.js';
import { routeFor, branchLock } from './routeRibbon.js';
import { JOBS, previewJob } from './taskBoard.js';

const FONT = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';
export const ATLAS = { cx: 360, cy: 372, sc: 0.165 };
export const MINI = { x: 1152, y: 592, r: 104 };

export const worldToAtlas = (x, y) => ({ x: ATLAS.cx + x * ATLAS.sc, y: ATLAS.cy + y * ATLAS.sc });
export const minimapBox = () => ({ id: 'minimap', x: MINI.x - MINI.r, y: MINI.y - MINI.r, w: MINI.r * 2, h: MINI.r * 2 });

// Atlas pins: -1 is the Spindle (home), 0..5 the flowers. 'major-s' and 'major-0'..'major-5' are the box ids.
export const pinBoxId = (k) => (k < 0 ? 'major-s' : 'major-' + k);
export const pinFromBoxId = (id) => (id === 'major-s' ? -1 : /^major-[0-5]$/.test(id) ? +id.slice(6) : null);

export function atlasBoxes(state) {
  const lock = branchLock(state), want = state.task?.branch;
  const boxes = [
    { id: 'branch-dew', x: 756, y: 372, w: 230, h: 60, label: 'Dew arch', disabled: !!lock && want !== 'dew' },
    { id: 'branch-salt', x: 1000, y: 372, w: 230, h: 60, label: 'Salt cut', disabled: !!lock && want !== 'salt' },
    { id: 'atlas-close', x: 1130, y: 20, w: 120, h: 52, label: 'Close' },
  ];
  const sp = worldToAtlas(0, 0);
  boxes.push({ id: 'major-s', x: sp.x - 30, y: sp.y - 30, w: 60, h: 60, label: 'Spindle' });
  state.world.majors.forEach((m, k) => {
    const p = worldToAtlas(m.x, m.y);
    boxes.push({ id: 'major-' + k, x: p.x - 30, y: p.y - 30, w: 60, h: 60, label: m.name });
  });
  return boxes;
}

function drawPath(ctx, pts, map) {
  ctx.beginPath();
  pts.forEach((p, i) => { const q = map(p.x, p.y); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
}

function drawNetwork(ctx, state, map, k) {
  const world = state.world;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const e of world.edges) {
    const done = state.progress.done[e.id];
    for (const branch of ['dew', 'salt']) {
      drawPath(ctx, e.branches[branch].verts, map);
      ctx.strokeStyle = INK; ctx.lineWidth = (branch === 'salt' ? 6 : 5) * k + 2; ctx.stroke();
      ctx.strokeStyle = done ? '#38C6D9' : branch === 'dew' ? '#A9DCEB' : CHALK; ctx.lineWidth = (branch === 'salt' ? 6 : 5) * k; ctx.stroke();
    }
  }
  for (const s of world.stops) {
    if (!state.progress.discovered[s.id]) continue;
    const q = map(s.x, s.y);
    ctx.fillStyle = s.kind === 'spring' ? '#38C6D9' : s.kind === 'gate' ? (state.progress.discovered[s.id] ? SAND : CHALK) : CHALK;
    ctx.beginPath(); ctx.arc(q.x, q.y, 3.2 * k + 1, 0, 7); ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.stroke();
  }
}

function majorIcon(ctx, x, y, r, k, bloomed) {
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.42, r * 0.26, a, 0, 7);
    ctx.fillStyle = bloomed ? SECTORS[k].accent : '#C9BFA6'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(x, y, r * 0.3, 0, 7); ctx.fillStyle = CHALK; ctx.fill(); ctx.stroke();
}

function spoolIcon(ctx, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = CHALK; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); ctx.stroke(); }
}

function arrow(ctx, x, y, heading, size) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(heading * DEG);
  ctx.beginPath(); ctx.moveTo(0, -size); ctx.lineTo(size * 0.75, size * 0.8); ctx.lineTo(0, size * 0.4); ctx.lineTo(-size * 0.75, size * 0.8); ctx.closePath();
  ctx.fillStyle = '#E8462E'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
  ctx.restore();
}

const text = (ctx, s, x, y, px, color = INK, align = 'left', weight = 700, halo = null) => {
  ctx.font = `${weight} ${px}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (halo) { ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(5, px / 5); ctx.strokeStyle = halo; ctx.strokeText(s, x, y); }
  ctx.fillStyle = color; ctx.fillText(s, x, y);
};

export function atlasLabels(state) {
  const p = state.pin ?? { major: 0, branch: 'salt' };
  const job = state.task ? JOBS[state.task.job] : null;
  const fromName = job ? (job.from < 0 ? 'Spindle' : MAJOR_NAMES[job.from]) : (state.progress.dockAt < 0 ? 'Spindle' : MAJOR_NAMES[state.progress.dockAt]);
  return {
    title: 'Rain atlas', route: p.major < 0 ? 'Home → Spindle' : `${fromName} → ${MAJOR_NAMES[p.major]}`,
    branch: p.branch === 'dew' ? 'Dew arch' : 'Salt cut', restored: `${state.progress.done.filter(Boolean).length}/12 restored`,
  };
}

export function drawAtlas(ctx, state) {
  const world = state.world, p = state.pin ?? { major: 0, branch: 'salt' };
  ctx.fillStyle = '#EFE0B8'; ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#1B3557'; ctx.fillRect(730, 0, 550, 720);
  const map = worldToAtlas;
  ctx.beginPath(); ctx.arc(ATLAS.cx, ATLAS.cy, R_DISK * ATLAS.sc, 0, 7); ctx.fillStyle = '#F6E7BF'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.arc(ATLAS.cx, ATLAS.cy, R_DISK * ATLAS.sc - 4, 0, 7); ctx.clip();
  SECTORS.forEach((sec, k) => {
    ctx.beginPath(); ctx.moveTo(ATLAS.cx, ATLAS.cy);
    ctx.arc(ATLAS.cx, ATLAS.cy, R_DISK * ATLAS.sc, (k * 60 - 120) * DEG, (k * 60 - 60) * DEG); ctx.closePath();
    ctx.fillStyle = sec.ground; ctx.globalAlpha = 0.75; ctx.fill(); ctx.globalAlpha = 1;
  });
  ctx.restore();
  drawNetwork(ctx, state, map, 1.4);
  // current plan (thick gold) and next leg (dashed)
  const route = routeFor(state);
  if (route) {
    drawPath(ctx, route.points, map); ctx.strokeStyle = INK; ctx.lineWidth = 24; ctx.stroke();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 16; ctx.stroke();
  }
  if (route && p.major >= 0) {
    const next = JOBS[6 + p.major];
    const leg = branchPolyline(world, next.id, p.branch, 0, 1440);
    drawPath(ctx, leg, map); ctx.setLineDash([16, 14]); ctx.strokeStyle = INK; ctx.lineWidth = 12; ctx.stroke();
    ctx.strokeStyle = '#FFF2A0'; ctx.lineWidth = 7; ctx.stroke(); ctx.setLineDash([]);
    const mid = map((leg[0].x + leg[leg.length - 1].x) / 2 * 1.05, (leg[0].y + leg[leg.length - 1].y) / 2 * 1.05);
    text(ctx, 'Next', mid.x, mid.y, 34, INK, 'center');
  }
  const sp = map(0, 0); spoolIcon(ctx, sp.x, sp.y, 18); text(ctx, 'Spindle', sp.x + 24, sp.y + 30, 26);
  if (p.major < 0) { ctx.strokeStyle = GOLD; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(sp.x, sp.y, 32, 0, 7); ctx.stroke(); }
  // keyboard focus: a dashed white-and-ink ring on the flower the arrow keys are on (the gold ring marks the pinned one)
  const focusRing = (x, y, r) => {
    ctx.setLineDash([9, 7]); ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    ctx.strokeStyle = CHALK; ctx.lineWidth = 4; ctx.stroke(); ctx.setLineDash([]);
  };
  if (state.mapSel < 0) focusRing(sp.x, sp.y, 44);
  world.majors.forEach((m, k) => {
    const q = map(m.x, m.y);
    majorIcon(ctx, q.x, q.y, 27, k, state.progress.bloomed[k]);
    if (p.major === k) { ctx.strokeStyle = GOLD; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(q.x, q.y, 40, 0, 7); ctx.stroke(); }
    if (state.mapSel === k) focusRing(q.x, q.y, 50);
    const big = k < 2, px = big ? 52 : 28;
    const lx = q.x, ly = k === 0 ? q.y - 62 : k === 3 ? q.y + 54 : q.y + (big ? 58 : 44);
    text(ctx, m.name, lx, ly, px, INK, 'center', 700, CHALK);
  });
  const c = state.courier;
  const pp = map(c.x, c.y); arrow(ctx, pp.x, pp.y, c.heading, 20);
  // right panel
  const L = atlasLabels(state);
  text(ctx, L.title, 760, 70, 56, CHALK);
  text(ctx, L.route, 760, 150, 50, GOLD);
  text(ctx, L.branch, 760, 220, 46, CHALK);
  const job = p.major < 0 ? null : JOBS.find((j) => j.to === p.major && (state.task ? j.id === state.task.job : j.from < 0 || j.from === state.progress.dockAt)) ?? JOBS[p.major];
  if (job) {
    // previewJob is a dispatch forecast (a full tank at the start of the road), not what is left of a trip under way
    const m = previewJob(state, job.id, state.task?.rig ?? state.skiff.rig, p.branch);
    text(ctx, `Dispatch estimate • ${Math.round(m.length).toLocaleString('en-US')} m • needs ${job.need}`, 760, 270, 26, '#CFE3F2');
    text(ctx, `Full tank at the start arrives with ${Math.round(m.arrival)} rain`, 760, 304, 24, '#CFE3F2');
    text(ctx, `Gate at dispatch: ${m.weather === 'dust' ? 'dust' : 'clear'} • ${p.branch === 'dew' ? '+24 capped' : '−' + (state.progress.wax ? 12 : 20)}`, 760, 338, 24, '#CFE3F2');
  } else {
    text(ctx, 'Home: the gold ribbon follows the road back', 760, 276, 24, '#CFE3F2');
  }
  const lock = branchLock(state);
  if (lock) text(ctx, lock, 760, 458, 24, '#FFB3A0');
  text(ctx, L.restored, 760, 500, 44, CHALK);
  for (const b of atlasBoxes(state).slice(0, 3)) {
    const on = b.id === 'branch-' + p.branch;
    ctx.globalAlpha = b.disabled ? 0.45 : 1;
    ctx.fillStyle = on ? GOLD : '#2E4D78'; ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = CHALK; ctx.lineWidth = state.focusId === b.id ? 6 : 2; ctx.strokeRect(b.x, b.y, b.w, b.h);
    text(ctx, b.label, b.x + b.w / 2, b.y + b.h / 2, 30, on ? INK : CHALK, 'center');
    ctx.globalAlpha = 1;
  }
  text(ctx, 'M closes • Tab switches branch', 760, 640, 24, '#CFE3F2');
  text(ctx, '← → pick a flower • Enter pins it', 760, 672, 24, '#CFE3F2');
  text(ctx, `Pearls ${state.progress.pearls}`, 760, 570, 32, CHALK);
}

export function drawMinimap(ctx, state) {
  const c = state.courier, world = state.world, p = state.pin;
  const pts = [{ x: c.x, y: c.y }, { x: 0, y: 0 }];
  const goal = p ? (p.major < 0 ? world.spindle : world.majors[p.major]) : null;
  if (goal) pts.push(goal);
  const bx = (Math.min(...pts.map((q) => q.x)) + Math.max(...pts.map((q) => q.x))) / 2;
  const by = (Math.min(...pts.map((q) => q.y)) + Math.max(...pts.map((q) => q.y))) / 2;
  const rad = Math.max(300, ...pts.map((q) => Math.hypot(q.x - bx, q.y - by)));
  const sc = Math.min(0.3, 70 / rad);
  const map = (x, y) => ({ x: MINI.x + (x - bx) * sc, y: MINI.y + (y - by) * sc });
  ctx.save();
  ctx.beginPath(); ctx.arc(MINI.x, MINI.y, MINI.r, 0, 7); ctx.fillStyle = '#EFE0B8'; ctx.fill(); ctx.clip();
  SECTORS.forEach((sec, k) => {
    const o = map(0, 0);
    ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.arc(o.x, o.y, R_DISK * sc, (k * 60 - 120) * DEG, (k * 60 - 60) * DEG); ctx.closePath();
    ctx.fillStyle = sec.ground; ctx.globalAlpha = 0.8; ctx.fill(); ctx.globalAlpha = 1;
  });
  drawNetwork(ctx, state, map, 0.8);
  const route = routeFor(state);
  if (route) { drawPath(ctx, route.points, map); ctx.strokeStyle = INK; ctx.lineWidth = 9; ctx.lineJoin = 'round'; ctx.stroke(); ctx.strokeStyle = GOLD; ctx.lineWidth = 5; ctx.stroke(); }
  const t = state.task;
  if (t && !t.gate.latched) {
    const f = JOBS[t.job];
    for (const b of ['dew', 'salt']) { const s = sampleRoad(world, f.id, b, 300); const q = map(s.x, s.y); ctx.beginPath(); ctx.arc(q.x, q.y, 3.5, 0, 7); ctx.fillStyle = b === 'dew' ? '#7FD6EA' : SAND; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  const sp = map(0, 0); spoolIcon(ctx, sp.x, sp.y, 8);
  text(ctx, 'Spindle', sp.x - 12, sp.y + 2, 18, INK, 'right');
  world.majors.forEach((m) => { const q = map(m.x, m.y); majorIcon(ctx, q.x, q.y, p && p.major === m.k ? 14 : 9, m.k, state.progress.bloomed[m.k]); });
  if (goal) { const g = map(goal.x, goal.y); ctx.strokeStyle = GOLD; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(g.x, g.y, 19, 0, 7); ctx.stroke(); }
  const pp = map(c.x, c.y); arrow(ctx, pp.x, pp.y, c.heading, 11);
  ctx.restore();
  ctx.beginPath(); ctx.arc(MINI.x, MINI.y, MINI.r, 0, 7); ctx.strokeStyle = INK; ctx.lineWidth = 7; ctx.stroke();
  ctx.strokeStyle = CHALK; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(MINI.x, MINI.y - MINI.r + 1, 15, 0, 7); ctx.fill();
  text(ctx, 'N', MINI.x, MINI.y - MINI.r + 2, 20, CHALK, 'center');
}
