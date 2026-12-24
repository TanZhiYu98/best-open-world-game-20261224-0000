// courier.js — exports: drawRider, drawTether (plus worldActors, drawCloudBody)
// Rider: white goggles, plum scarf, twin runners. Cloud: scalloped, worried eyes, tethered by a >= 6 px rope.

import { projectGround, cameraView, pxPerM, INK, CHALK, SAND, CLOUD } from './desertCamera.js';
import { RIGS } from './vehicleDrive.js';
import { JOBS, dockOf } from './taskBoard.js';
import { drawFlower } from './landmarks.js';

const PLUM = '#7A2E6B';
const FONT = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';

function shape(ctx, fill, w = 3) {
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
}

export function drawCloudBody(ctx, x, y, r, frac, tick, pulse, calm) {
  const bob = Math.sin(tick * 0.07) * 4;
  const k = 1 + (pulse > 0 ? 0.12 * Math.sin((pulse / 70) * Math.PI) : 0);
  ctx.save(); ctx.translate(x, y + bob); ctx.scale(k, k);
  const lobes = [[-0.55, 0.12, 0.5], [-0.15, -0.3, 0.58], [0.38, -0.2, 0.52], [0.62, 0.15, 0.42], [0.05, 0.22, 0.6]];
  ctx.beginPath();
  for (const [lx, ly, lr] of lobes) { ctx.moveTo(lx * r + lr * r, ly * r); ctx.arc(lx * r, ly * r, lr * r, 0, Math.PI * 2); }
  shape(ctx, frac > 0.35 ? CLOUD : '#6E8FB3', 6);
  ctx.beginPath();
  for (const [lx, ly, lr] of lobes) { ctx.moveTo(lx * r + lr * r * 0.97, ly * r); ctx.arc(lx * r, ly * r, lr * r * 0.97, 0, Math.PI * 2); }
  ctx.fillStyle = CLOUD; ctx.fill();
  ctx.fillStyle = 'rgba(255,248,221,0.38)'; ctx.beginPath(); ctx.ellipse(-0.2 * r, -0.42 * r, 0.42 * r, 0.14 * r, -0.2, 0, 7); ctx.fill();
  // eyes look toward the rider; brows slant up in the middle when worried
  for (const ex of [-0.12, 0.3]) {
    ctx.fillStyle = CHALK; ctx.beginPath(); ctx.ellipse(ex * r, 0.06 * r, 0.12 * r, 0.16 * r, 0, 0, 7); shape(ctx, CHALK, 3);
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc((ex + 0.04) * r, 0.1 * r, 0.065 * r, 0, 7); ctx.fill();
  }
  ctx.strokeStyle = INK; ctx.lineWidth = 5;
  const w = calm ? 0 : 0.07 * r;
  ctx.beginPath(); ctx.moveTo(-0.26 * r, -0.12 * r - w * 0.2); ctx.lineTo(-0.02 * r, -0.12 * r - w); ctx.moveTo(0.18 * r, -0.12 * r - w); ctx.lineTo(0.44 * r, -0.12 * r - w * 0.2); ctx.stroke();
  ctx.beginPath(); ctx.arc(0.1 * r, 0.42 * r, 0.1 * r, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.restore();
  // drops falling
  ctx.fillStyle = '#9CD3FF'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const ph = ((tick * 0.03 + i * 0.27) % 1);
    ctx.beginPath(); const dx = x + (i - 1.5) * r * 0.32, dy = y + r * 0.6 + ph * r * 0.9;
    ctx.moveTo(dx, dy - 9); ctx.quadraticCurveTo(dx + 8, dy + 4, dx, dy + 8); ctx.quadraticCurveTo(dx - 8, dy + 4, dx, dy - 9); ctx.fill(); ctx.stroke();
  }
}

function skiffShape(ctx, x, y, s, rig, tick, speed) {
  const wide = rig === 'tank';
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(22,41,68,0.28)'; ctx.beginPath(); ctx.ellipse(0, 12, wide ? 100 : 80, 14, 0, 0, 7); ctx.fill();
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    if (wide) { ctx.ellipse(sx * 54, 2, 24, 14, 0, 0, 7); } else { ctx.moveTo(sx * 40 - 7, -10); ctx.lineTo(sx * 40 + 7, -10); ctx.lineTo(sx * 40 + 5, 12); ctx.lineTo(sx * 40 - 5, 12); ctx.closePath(); }
    shape(ctx, wide ? '#D9D2B8' : '#F0E6C2', 4);
  }
  ctx.beginPath(); ctx.rect(-(wide ? 58 : 46), -22, wide ? 116 : 92, 16); shape(ctx, '#B7503E', 4);
  ctx.beginPath(); ctx.rect(-28, -30, 56, 9); shape(ctx, SAND, 3);
  if (speed > 3) {
    ctx.fillStyle = 'rgba(255,248,221,0.85)';
    for (let i = 0; i < 9; i++) { const ph = (tick * 0.09 + i * 0.37) % 1; ctx.beginPath(); ctx.arc((i - 4) * 14 + Math.sin(i * 7 + tick * 0.2) * 5, 14 + ph * 26, 3.5 * (1 - ph) + 1, 0, 7); ctx.fill(); }
  }
  ctx.restore();
}

// Standing figure, ~167 px tall at scale 1, base at (x, y).
function figure(ctx, x, y, s, tick, o) {
  const { walk = 0, scarfSpeed = 0, arm = null, calm = false } = o;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  const sw = Math.sin(tick * 0.3) * walk;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // legs
  for (const lx of [-9, 9]) { ctx.beginPath(); ctx.moveTo(lx, -84); ctx.lineTo(lx + (lx < 0 ? sw : -sw) * 10, -4); ctx.strokeStyle = INK; ctx.lineWidth = 17; ctx.stroke(); ctx.strokeStyle = '#2F4F7A'; ctx.lineWidth = 10; ctx.stroke(); }
  // torso
  ctx.beginPath(); ctx.moveTo(-22, -84); ctx.lineTo(-17, -132); ctx.quadraticCurveTo(0, -140, 17, -132); ctx.lineTo(22, -84); ctx.closePath(); shape(ctx, CHALK, 4);
  ctx.fillStyle = SAND; ctx.fillRect(-21, -100, 42, 7);
  // arm to the rope
  ctx.beginPath(); ctx.moveTo(-13, -126);
  if (arm) ctx.quadraticCurveTo((-13 + arm.x) / 2, (-126 + arm.y) / 2 - 8, arm.x, arm.y); else ctx.lineTo(-24 - sw * 6, -96);
  ctx.strokeStyle = INK; ctx.lineWidth = 15; ctx.stroke(); ctx.strokeStyle = CHALK; ctx.lineWidth = 8; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(13, -126); ctx.lineTo(26 + sw * 6, -98); ctx.strokeStyle = INK; ctx.lineWidth = 15; ctx.stroke(); ctx.strokeStyle = CHALK; ctx.lineWidth = 8; ctx.stroke();
  // head, goggles
  ctx.beginPath(); ctx.arc(0, -150, 17, 0, 7); shape(ctx, '#E8B48A', 4);
  ctx.beginPath(); ctx.moveTo(-18, -156); ctx.quadraticCurveTo(0, -176, 18, -156); ctx.lineTo(18, -150); ctx.lineTo(-18, -150); ctx.closePath(); shape(ctx, PLUM, 3);
  for (const gx of [-8, 8]) { ctx.beginPath(); ctx.arc(gx, -152, 7.5, 0, 7); shape(ctx, CHALK, 3.5); ctx.fillStyle = '#9CD3FF'; ctx.beginPath(); ctx.arc(gx, -152, 3.2, 0, 7); ctx.fill(); }
  ctx.beginPath(); ctx.moveTo(-17, -152); ctx.lineTo(17, -152); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.stroke();
  // scarf: collar plus a tail that streams and flutters
  ctx.beginPath(); ctx.ellipse(0, -134, 17, 7, 0, 0, 7); shape(ctx, PLUM, 3);
  const fl = calm ? 0 : scarfSpeed; // reduced motion: the scarf hangs instead of streaming
  ctx.beginPath(); ctx.moveTo(10, -136);
  for (let i = 1; i <= 8; i++) ctx.lineTo(10 + i * (9 + fl * 5), -136 + i * 3 + Math.sin(tick * 0.25 + i * 0.9) * (3 + fl * 4) * (i / 8));
  for (let i = 8; i >= 1; i--) ctx.lineTo(10 + i * (9 + fl * 5), -126 + i * 3 + Math.sin(tick * 0.25 + i * 0.9) * (3 + fl * 4) * (i / 8));
  ctx.closePath(); shape(ctx, PLUM, 3);
  ctx.restore();
}

export function drawRider(ctx, state) {
  const c = state.courier, s = state.skiff, cam = cameraView(state), t = state.tick;
  const calm = state.reduced;
  if (cam.mode === 'reward' && state.reward) {
    skiffShape(ctx, 300, 672, 0.62, state.reward.rig, t, 0);
    figure(ctx, 300, 660, 0.5, t, { calm });
    return;
  }
  if (c.aboard) {
    const sp = Math.abs(s.v) / RIGS[s.rig].salt;
    const lean = calm ? 0 : Math.sin(t * 0.05) * 1.5;
    skiffShape(ctx, 640, 596, 1, s.rig, t, Math.abs(s.v));
    const rope = state.cloud ? ropePoints(state, 640, 480) : null;
    figure(ctx, 640 + lean, 590, 1, t, { scarfSpeed: sp, arm: rope ? { x: -92, y: -112 } : null, calm });
    return;
  }
  const work = cam.mode === 'work';
  const g = work ? projectGround(cam, c.x, c.y) : null;
  const sx = g ? g.sx : 640, sy = g ? g.sy : 580, sc = g ? Math.min(1.5, pxPerM(g.d) * 2 / 167) : 1;
  figure(ctx, sx, sy, sc, t, { walk: c.walking && !calm ? 0.9 : 0.1, scarfSpeed: 0.1, arm: state.task?.hook?.on ? { x: 30, y: -150 } : null, calm });
}

// Cloud anchor and rope sag for the aboard view (cloud lives at screen (360,470); rope leaves the fist).
function ropePoints(state, fx, fy) {
  const taut = Math.min(1, Math.abs(state.skiff.v) / 18);
  const sx = fx - 92 + 0, sy = fy + 3;
  return { sx, sy, cx: 360 + 100, cy: 470 + 4, sag: 26 * (1 - taut) + 4, lagX: -taut * 10 };
}

export function drawTether(ctx, state) {
  const cl = state.cloud;
  if (!cl) return;
  const cam = cameraView(state), t = state.tick;
  const frac = cl.rain / cl.cap;
  if (cam.mode === 'work' && state.task) return; // drawWorkScene owns this view
  if (state.courier.aboard && cam.mode !== 'reward') {
    const r = 100 * (0.82 + 0.18 * frac), p = ropePoints(state, 640, 480);
    drawCloudBody(ctx, 360 + p.lagX, 470, r, frac, t, cl.pulse, state.reduced);
    const a = { x: 640 - 92, y: 590 - 112 }, b = { x: 360 + r * 0.72 + p.lagX, y: 470 + 18 };
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + p.sag, b.x, b.y);
    ctx.strokeStyle = INK; ctx.lineWidth = 11; ctx.lineCap = 'round'; ctx.stroke();
    ctx.strokeStyle = '#F4E6B8'; ctx.lineWidth = 7; ctx.stroke();
    ctx.fillStyle = CHALK; ctx.beginPath(); ctx.arc(a.x, a.y, 9, 0, 7); shape(ctx, SAND, 3);
    return;
  }
}

// Interaction view while hooked: the cloud hangs over the crown and pours into it, rope in the courier's fist.
// Composed on screen (courier left, crown right) because the cylindrical camera cannot separate things 30 m apart.
export function drawWorkScene(ctx, state) {
  const t = state.tick, job = JOBS[state.task.job], k = job.to, frac = state.task.hook.hold / 120;
  const bloomed = state.progress.bloomed[k];
  const fx = 880, fy = 655, H = 400;
  ctx.fillStyle = 'rgba(22,41,68,0.22)'; ctx.beginPath(); ctx.ellipse(fx, fy + 6, 190, 26, 0, 0, 7); ctx.fill();
  const mouth = drawFlower(ctx, k, fx, fy, H, bloomed ? 1 : 0.15 + 0.7 * frac);
  const s = state.skiff;
  skiffShape(ctx, 175, 500, 0.8, s.rig, t, 0);
  const cx = fx - 30, cy = mouth.y - 150, r = 100 * (0.82 + 0.18 * (state.cloud.rain / state.cloud.cap));
  // rope first so the cloud overlaps its end
  const hand = { x: 360 + 74, y: 612 - 190 };
  ctx.beginPath(); ctx.moveTo(hand.x, hand.y); ctx.quadraticCurveTo((hand.x + cx) / 2, Math.max(hand.y, cy) + 70, cx - r * 0.55, cy + 20);
  ctx.strokeStyle = INK; ctx.lineWidth = 11; ctx.lineCap = 'round'; ctx.stroke(); ctx.strokeStyle = '#F4E6B8'; ctx.lineWidth = 7; ctx.stroke();
  ctx.lineCap = 'round';
  const flow = state.task.hook.hold > 0 ? 1 : 0.25;
  for (let i = 0; i < 10; i++) {
    const ph = (t * 0.05 + i * 0.1) % 1, x = cx + (i - 4.5) * 11, y0 = cy + r * 0.55;
    ctx.strokeStyle = i % 2 ? '#9CD3FF' : CHALK; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(x, y0 + (mouth.y - y0) * ph * flow); ctx.lineTo(x + (fx - x) * 0.06, y0 + (mouth.y - y0) * Math.min(1, ph + 0.18) * flow); ctx.stroke();
  }
  drawCloudBody(ctx, cx, cy, r, state.cloud.rain / state.cloud.cap, t, 0, true);
  ctx.fillStyle = 'rgba(255,248,221,0.9)';
  for (let i = 0; i < 14; i++) { const a = (t * 0.12 + i) * 1.9; ctx.beginPath(); ctx.arc(fx + Math.cos(a) * 56, mouth.y - Math.abs(Math.sin(a * 1.3)) * 34, 4 + (i % 3), 0, 7); ctx.fill(); }
  const walking = state.courier.walking && !state.reduced;
  figure(ctx, 360, 612, 1.15, t, { walk: walking ? 0.9 : 0.1, scarfSpeed: 0.1, arm: { x: 64, y: -166 }, calm: state.reduced });
}

// Sprites that live in the world: parked skiff, cloud above it, dispatcher boards.
export function worldActors(state, cam, ctx) {
  const out = [];
  const s = state.skiff;
  if (!state.courier.aboard && cam.mode !== 'reward') {
    const g = projectGround(cam, s.x, s.y);
    if (g) {
      out.push({ d: g.d, run: () => {
        skiffShape(ctx, g.sx, g.sy, Math.min(2.2, pxPerM(g.d) / 26), s.rig, state.tick, 0);
        if (state.cloud) {
          const r = Math.min(120, pxPerM(g.d) * 7);
          drawCloudBody(ctx, g.sx, g.sy - pxPerM(g.d) * 11 - r * 0.6, r, state.cloud.rain / state.cloud.cap, state.tick, state.cloud.pulse, true);
        }
      } });
    }
  }
  return out;
}

export function boardSprites(state, cam, ctx) {
  const out = [];
  const spots = [{ at: -1 }, ...state.world.majors.map((m) => ({ at: m.k }))];
  for (const sp of spots) {
    const b = dockOf(state.world, sp.at).board, g = projectGround(cam, b.x, b.y);
    if (!g || g.d > 1600) continue;
    out.push({ d: g.d, run: () => {
      const u = Math.min(pxPerM(g.d), 22) * 0.6;
      ctx.strokeStyle = INK; ctx.lineWidth = 3 + u * 0.05; ctx.beginPath(); ctx.moveTo(g.sx, g.sy); ctx.lineTo(g.sx, g.sy - 4.4 * u); ctx.stroke();
      ctx.beginPath(); ctx.rect(g.sx - 2.6 * u, g.sy - 6.6 * u, 5.2 * u, 3 * u); shape(ctx, CHALK, 2.5);
      ctx.fillStyle = CLOUD; ctx.beginPath(); ctx.arc(g.sx, g.sy - 5.1 * u, 0.8 * u, 0, 7); ctx.fill();
    } });
  }
  return out;
}
