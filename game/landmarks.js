// landmarks.js — exports: drawFlower, drawStops (plus drawWorld that depth-sorts every sprite)
// Seven majors, 156 minors, solid trunks, mail skiffs and spring flocks: all far-first, never distance-culling majors.

import { projectGround, cameraView, pxPerM, fogAt, FOCAL, INK, CHALK, DANGER, SAND, CLOUD } from './desertCamera.js';
import { SECTORS, MAJOR_NAMES } from './worldMap.js';
import { circleSprings } from './npcTraffic.js';
import { JOBS } from './taskBoard.js';
import { phaseAt, clockSeconds } from './weatherCycle.js';

const FONT = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';

function mixHex(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

function ink(ctx, fill, w = 3) {
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.stroke();
}

function stalk(ctx, x, y, h, w, color) {
  ctx.beginPath();
  ctx.moveTo(x - w, y); ctx.quadraticCurveTo(x - w * 0.55, y - h * 0.5, x - w * 0.35, y - h); ctx.lineTo(x + w * 0.35, y - h);
  ctx.quadraticCurveTo(x + w * 0.55, y - h * 0.5, x + w, y); ctx.closePath();
  ink(ctx, color, 3);
}

// open: 0 bud .. 1 full bloom. Base at (x, y); H is full pixel height.
export function drawFlower(ctx, k, x, y, H, open, alpha = 1) {
  const col = SECTORS[k].accent, top = y - H * 0.62, u = H / 100;
  let mouthY = top - 14 * u; // where rain lands; the bell moves it to its rim
  ctx.save();
  ctx.globalAlpha = alpha;
  stalk(ctx, x, y, H * 0.66, H * 0.045, k === 3 ? '#3A3F4C' : '#1F3A4A');
  const o = 0.2 + 0.8 * open;
  if (k === 0) { // bell: an upturned indigo cup whose rim opens as the flower is watered
    const bw = (14 + 28 * o) * u, hh = (30 + 14 * o) * u, rimY = top + 14 * u - hh, ry = (3 + 9 * o) * u;
    mouthY = rimY;
    ctx.beginPath(); ctx.moveTo(x - 5 * u, top + 16 * u);
    ctx.bezierCurveTo(x - 12 * u, top + 4 * u, x - bw * 1.05, rimY + hh * 0.35, x - bw, rimY);
    ctx.lineTo(x + bw, rimY);
    ctx.bezierCurveTo(x + bw * 1.05, rimY + hh * 0.35, x + 12 * u, top + 4 * u, x + 5 * u, top + 16 * u);
    ctx.closePath(); ink(ctx, col);
    ctx.beginPath(); ctx.ellipse(x, rimY, bw, ry, 0, 0, 7); ink(ctx, '#2B2C73', 3);
    ctx.fillStyle = 'rgba(155,200,255,0.55)'; ctx.beginPath(); ctx.ellipse(x, rimY + ry * 0.2, bw * 0.7, ry * 0.5, 0, 0, 7); ctx.fill();
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.arc(x + i * bw * 0.42, rimY + ry * 0.55, bw * 0.17, 0, Math.PI); ink(ctx, CHALK, 2); }
    ctx.strokeStyle = CHALK; ctx.lineWidth = 2 * u + 1; ctx.beginPath(); ctx.moveTo(x - bw * 0.78, rimY + hh * 0.5); ctx.lineTo(x + bw * 0.78, rimY + hh * 0.5); ctx.stroke();
  } else if (k === 1) { // fan
    const n = 7, spread = (28 + 150 * o) * Math.PI / 180;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 - spread / 2 + (spread * i) / (n - 1), len = (40 + 12 * o) * u;
      ctx.beginPath(); ctx.moveTo(x, top + 10 * u);
      ctx.lineTo(x + Math.cos(a - 0.12) * len, top + 10 * u + Math.sin(a - 0.12) * len);
      ctx.quadraticCurveTo(x + Math.cos(a) * len * 1.12, top + 10 * u + Math.sin(a) * len * 1.12, x + Math.cos(a + 0.12) * len, top + 10 * u + Math.sin(a + 0.12) * len);
      ctx.closePath(); ink(ctx, i % 2 ? col : '#5FD9CB');
    }
  } else if (k === 2) { // crown of spires
    for (const [dxs, hh] of [[-1, 0.8], [0, 1.15], [1, 0.8]]) {
      const sx = x + dxs * (6 + 14 * o) * u, h = hh * (36 + 10 * o) * u, w = 7 * u;
      ctx.beginPath(); ctx.moveTo(sx - w, top + 12 * u); ctx.lineTo(sx, top + 12 * u - h); ctx.lineTo(sx + w, top + 12 * u); ctx.closePath(); ink(ctx, dxs ? '#D9573F' : col);
    }
  } else if (k === 3) { // horn
    const mw = (18 + 26 * o) * u;
    ctx.beginPath(); ctx.moveTo(x - 5 * u, top + 24 * u); ctx.lineTo(x - mw, top - 22 * u); ctx.quadraticCurveTo(x, top - 34 * u, x + mw, top - 22 * u); ctx.lineTo(x + 5 * u, top + 24 * u); ctx.closePath(); ink(ctx, '#4A5163');
    ctx.fillStyle = '#B8C0D0'; ctx.beginPath(); ctx.ellipse(x, top - 24 * u, mw * 0.85, 6 * u, 0, 0, 7); ctx.fill();
  } else if (k === 4) { // cup
    const bw = (20 + 22 * o) * u;
    ctx.beginPath(); ctx.moveTo(x - bw, top - 14 * u); ctx.quadraticCurveTo(x - bw * 0.9, top + 30 * u, x, top + 32 * u); ctx.quadraticCurveTo(x + bw * 0.9, top + 30 * u, x + bw, top - 14 * u);
    ctx.closePath(); ink(ctx, col);
    ctx.fillStyle = '#FFD1E0'; ctx.beginPath(); ctx.ellipse(x, top - 14 * u, bw, 7 * u, 0, 0, 7); ink(ctx, '#FFD1E0', 2);
  } else { // coil fern
    ctx.strokeStyle = INK; ctx.lineWidth = 7 * u + 2; ctx.lineCap = 'round';
    const turns = 1.2 + 1.4 * o;
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      for (let t = 0; t <= turns * 24; t++) {
        const a = t / 24 * Math.PI * 2, r = (30 - t * 0.9 / turns) * u * (1 - t / (turns * 28));
        const px = x + Math.cos(a - 1.6) * r, py = top + 6 * u + Math.sin(a - 1.6) * r;
        t ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      if (pass === 0) ctx.stroke(); else { ctx.strokeStyle = col; ctx.lineWidth = 4 * u + 1; ctx.stroke(); }
    }
  }
  ctx.restore();
  return { x, y: mouthY };
}

function drawFlag(ctx, text, x, y) {
  ctx.font = `700 26px ${FONT}`;
  const w = ctx.measureText(text).width + 24;
  ctx.fillStyle = INK; ctx.fillRect(x - w / 2, y - 18, w, 36);
  ctx.beginPath(); ctx.moveTo(x - 8, y + 18); ctx.lineTo(x + 8, y + 18); ctx.lineTo(x, y + 28); ctx.fill();
  ctx.fillStyle = CHALK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + 1);
}

function drawSpindle(ctx, x, y, H) {
  const u = H / 100;
  ctx.fillStyle = CHALK; ctx.beginPath(); ctx.ellipse(x, y - 4 * u, 26 * u, 6 * u, 0, 0, 7); ink(ctx, CHALK);
  ctx.beginPath(); ctx.rect(x - 8 * u, y - 50 * u, 16 * u, 46 * u); ink(ctx, CHALK);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath(); ctx.moveTo(x, y - 46 * u); ctx.lineTo(x + Math.cos(a) * 26 * u, y - 46 * u + Math.sin(a) * 5 * u + 8 * u); ctx.lineTo(x + Math.cos(a) * 26 * u, y - 46 * u + Math.sin(a) * 5 * u - 2 * u); ctx.closePath(); ink(ctx, i % 2 ? SAND : CLOUD, 2);
  }
  ctx.beginPath(); ctx.ellipse(x, y - 52 * u, 12 * u, 4 * u, 0, 0, 7); ink(ctx, CHALK, 2);
}

function drawStop(ctx, s, x, y, d, state) {
  const t = state.task;
  const u = Math.min(pxPerM(d), 22) * 0.55;
  if (s.kind === 'windsock' || s.kind === 'vane') {
    const taken = t?.taken.includes(s.id);
    ctx.strokeStyle = INK; ctx.lineWidth = 3 + u * 0.06; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 9 * u); ctx.stroke();
    const wave = Math.sin(state.tick * 0.12 + s.id) * 2 * u;
    ctx.beginPath();
    if (s.kind === 'windsock') { ctx.moveTo(x, y - 9 * u); ctx.lineTo(x + 7 * u, y - 8.2 * u + wave * 0.3); ctx.lineTo(x + 7 * u, y - 6.4 * u + wave * 0.3); ctx.lineTo(x, y - 6.6 * u); }
    else { ctx.moveTo(x - 4 * u, y - 8 * u); ctx.lineTo(x + 5 * u, y - 8 * u); ctx.lineTo(x + 2.5 * u, y - 9.6 * u); ctx.moveTo(x + 5 * u, y - 8 * u); ctx.lineTo(x + 2.5 * u, y - 6.4 * u); }
    ctx.closePath(); ink(ctx, taken ? '#9DB6C8' : s.kind === 'vane' ? CHALK : CLOUD, 2);
  } else if (s.kind === 'well') {
    ctx.beginPath(); ctx.ellipse(x, y - 0.8 * u, 3.4 * u, 1.2 * u, 0, 0, 7); ink(ctx, '#9C968A', 2);
    ctx.beginPath(); ctx.ellipse(x, y - 1.2 * u, 2.3 * u, 0.8 * u, 0, 0, 7); ink(ctx, '#2F7FB0', 1.5);
    const dry = t?.pumped.includes(s.id);
    ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x + 3.4 * u, y - 1 * u); ctx.lineTo(x + 3.4 * u, y - 9 * u); ctx.stroke();
    ctx.beginPath();
    if (dry) { ctx.moveTo(x + 3.4 * u, y - 9 * u); ctx.lineTo(x + 3.4 * u, y - 6 * u); ctx.lineTo(x + 5.2 * u, y - 7.5 * u); ctx.closePath(); ink(ctx, '#9AA1AA', 2); }
    else { ctx.moveTo(x + 5 * u, y - 6 * u); ctx.quadraticCurveTo(x + 6.6 * u, y - 7.6 * u, x + 5 * u, y - 9.4 * u); ctx.quadraticCurveTo(x + 3.4 * u, y - 7.6 * u, x + 5 * u, y - 6 * u); ink(ctx, CLOUD, 2); }
  } else if (s.kind === 'gate') {
    const dust = phaseAt(clockSeconds(state)).phase === 'dust';
    const w = 8 * u;
    ctx.fillStyle = dust ? DANGER : CHALK;
    ctx.beginPath(); ctx.rect(x - w, y - 11 * u, 2 * u, 11 * u); ink(ctx, dust ? DANGER : CHALK, 2);
    ctx.beginPath(); ctx.rect(x + w - 2 * u, y - 11 * u, 2 * u, 11 * u); ink(ctx, dust ? DANGER : CHALK, 2);
    ctx.beginPath(); ctx.rect(x - w, y - 12.5 * u, 2 * w, 2.5 * u); ink(ctx, dust ? DANGER : CHALK, 2);
    if (dust) {
      ctx.save(); ctx.beginPath(); ctx.rect(x - w, y - 12.5 * u, 2 * w, 2.5 * u); ctx.clip();
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(2, u * 0.5);
      for (let i = -8; i < 12; i++) { ctx.beginPath(); ctx.moveTo(x - w + i * 2.4 * u, y - 10 * u); ctx.lineTo(x - w + i * 2.4 * u + 2.5 * u, y - 12.5 * u); ctx.stroke(); }
      ctx.restore();
    }
  } else if (s.kind === 'spring') {
    const got = state.progress.springsTaken[s.id];
    ctx.beginPath(); ctx.ellipse(x, y, 11 * u, 3.4 * u, 0, 0, 7); ink(ctx, got ? '#9ED9E6' : '#38C6D9', 2);
    ctx.fillStyle = CHALK; ctx.beginPath(); ctx.ellipse(x - 2 * u, y - 0.4 * u, 4 * u, 1.1 * u, 0, 0, 7); ctx.fill();
  }
}

function drawTrunk(ctx, t, x, y, d) {
  const u = Math.min(pxPerM(d), 22) * 0.4, col = mixHex(SECTORS[t.sector].accent, SECTORS[t.sector].ground, 0.4);
  ctx.beginPath(); ctx.moveTo(x - 3 * u, y); ctx.lineTo(x - 2.6 * u, y - t.h * u); ctx.quadraticCurveTo(x, y - (t.h + 3) * u, x + 2.6 * u, y - t.h * u); ctx.lineTo(x + 3 * u, y); ctx.closePath();
  ink(ctx, col, 2);
}

function drawMailSkiff(ctx, m, x, y, d) {
  const u = Math.min(pxPerM(d), 36);
  ctx.beginPath(); ctx.ellipse(x, y - 1.2 * u, 3.6 * u, 1.1 * u, 0, 0, 7); ink(ctx, '#F0E6C2', 2);
  ctx.beginPath(); ctx.rect(x - 1 * u, y - 4.4 * u, 2 * u, 3 * u); ink(ctx, '#B7503E', 2);
}

export function drawStops(ctx, state, cam, items) {
  const activeEdge = state.task ? state.task.job : -2;
  for (const s of state.world.stops) {
    const g = projectGround(cam, s.x, s.y);
    // minors off the active road drop out past 260 m (130 m in the idle vista) so the horizon crowns stay clear
    if (g && g.d < (s.edge === activeEdge ? 1500 : cam.mode === 'vista' ? 130 : 260)) items.push({ d: g.d, run: () => drawStop(ctx, s, g.sx, g.sy, g.d, state) });
  }
  for (const t of state.world.trunks) {
    const g = projectGround(cam, t.x, t.y);
    if (g && g.d < 800) items.push({ d: g.d, run: () => drawTrunk(ctx, t, g.sx, g.sy, g.d) });
  }
  for (const m of state.mail) {
    const g = projectGround(cam, m.x, m.y);
    if (g && g.d < 1500) items.push({ d: g.d, run: () => drawMailSkiff(ctx, m, g.sx, g.sy, g.d) });
  }
  for (const b of circleSprings(state.world, state.tick)) {
    const g = projectGround(cam, b.x, b.y);
    if (g && g.d < 700) items.push({ d: g.d, run: () => { const u = Math.min(pxPerM(g.d), 14); ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(g.sx - 1.4 * u, g.sy - b.alt * u * 0.3); ctx.lineTo(g.sx, g.sy - b.alt * u * 0.3 + 0.7 * u); ctx.lineTo(g.sx + 1.4 * u, g.sy - b.alt * u * 0.3); ctx.stroke(); } });
  }
}

// Crown height in px: never under 94 (so distant majors stay readable), capped at 520 up close.
export const flowerHeight = (d) => Math.max(94, Math.min(520, (FOCAL / d) * 6.2));

// Name-flag boxes above each visible crown (same geometry the drawing uses).
export function crownFlags(state) {
  const cam = cameraView(state), out = [];
  for (const m of state.world.majors) {
    const g = projectGround(cam, m.x, m.y);
    if (!g || g.d <= 120) continue;
    const H = flowerHeight(g.r);
    const w = 26 * 0.6 * m.name.length + 24, y = Math.max(g.sy - H - 20, 26);
    if (g.sx > 20 && g.sx < 1260) out.push({ id: 'crown-' + m.name, x: g.sx - w / 2, y: y - 18, w, h: 36 });
  }
  return out;
}

// Flower height in the current camera: the work camera keeps the crown (and the cloud above it) inside the frame.
export const flowerPx = (cam, g) => (cam.mode === 'work' ? Math.min(380, flowerHeight(g.r)) : flowerHeight(g.r));

// The 4 s reward view: pools in the foreground, the freshly watered crown unfurling overhead.
function drawHero(ctx, state, r) {
  const t = r.ticks, open = Math.min(1, t / 110), x = 820, y = 640;
  for (const [w, h, c] of [[430, 62, '#2FB8B0'], [330, 46, '#6FE0D6'], [220, 30, '#BFF3EC']]) {
    ctx.beginPath(); ctx.ellipse(x, y + 24, w, h, 0, 0, 7); ink(ctx, c, 3);
  }
  drawFlower(ctx, r.flowerIndex, x, y, 640, open);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 3;
  for (let i = 0; i < 9; i++) { const a = ((t * 0.02 + i / 9) % 1); ctx.beginPath(); ctx.ellipse(x, y + 24, 60 + a * 380, 8 + a * 54, 0, 0, 7); ctx.globalAlpha = 1 - a; ctx.stroke(); }
  ctx.globalAlpha = 1;
}

// Majors never cull by distance; height never drops below 94 px and is capped at 520 px up close.
// flagFilter, when given, is the set of crown-flag ids the HUD layout left visible (flags under the compass or plates drop out).
export function drawWorld(ctx, state, extras = [], flagFilter = null) {
  const cam = cameraView(state), items = [...extras];
  const reward = state.screen === 'reward' ? state.reward : null;
  if (reward) drawHero(ctx, state, reward);
  drawStops(ctx, state, cam, items);
  const flags = [];
  const pool = state.task?.hook?.on ? state.task.hook.hold / 120 : 0;
  state.world.majors.forEach((m, k) => {
    const g = projectGround(cam, m.x, m.y);
    if (!g || (reward && reward.flowerIndex === k)) return;
    const H = flowerPx(cam, g);
    const bloomed = state.progress.bloomed[k];
    const open = bloomed ? 1 : state.task?.hook?.on && JOBS[state.task.job].to === k ? 0.1 + 0.8 * pool : 0;
    const near = g.d < 70;
    items.push({ d: g.d, run: () => {
      if (bloomed) { ctx.beginPath(); ctx.ellipse(g.sx, g.sy, H * 0.55, H * 0.1, 0, 0, 7); ink(ctx, '#7FD6EA', 2); }
      drawFlower(ctx, k, g.sx, g.sy, H, open, near ? 0.55 : 1 - fogAt(g.d) * 0.5);
    } });
    flags.push({ k, x: g.sx, y: g.sy - H - 20, d: g.d });
  });
  const sp = projectGround(cam, 0, 0);
  if (sp) {
    const H = Math.max(94, Math.min(380, (FOCAL / sp.d) * 5));
    items.push({ d: sp.d, run: () => drawSpindle(ctx, sp.sx, sp.sy, H) });
  }
  items.sort((a, b) => b.d - a.d);
  for (const it of items) it.run();
  for (const f of flags) if (f.d > 120 && f.x > 20 && f.x < 1260 && (!flagFilter || flagFilter.has('crown-' + MAJOR_NAMES[f.k]))) drawFlag(ctx, MAJOR_NAMES[f.k], f.x, Math.max(f.y, 26));
}
