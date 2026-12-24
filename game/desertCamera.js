// desertCamera.js — exports: projectGround, drawTerrain (plus stepCamera, cameraView, drawRoads)
// Cylindrical projection: x = 640 + 6 * relative bearing (deg); ground y = horizon + 335 * 85 / d, camera 85 m behind.

import { DEG, R_DISK, SECTORS, bearingOf, wrapDeg, sectorOf, MAJOR_NAMES, dirOf } from './worldMap.js';

export const HORIZON = 245;
export const FOCAL = 335 * 85;
export const CAM_BACK = 85;
export const INK = '#162944', CHALK = '#FFF8DD', SAND = '#E6AD68', CLOUD = '#4287CE', GOLD = '#FFE34A', DANGER = '#C62D42';

const mix = (a, b, t) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
export const fogAt = (d) => Math.min(0.75, d / 3600);
const hash2 = (x, y) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };

export function projectGround(cam, x, y) {
  const dx = x - cam.x, dy = y - cam.y;
  const rel = wrapDeg(bearingOf(dx, dy) - cam.heading);
  if (Math.abs(rel) > 80) return null;
  const r = Math.hypot(dx, dy), d = r * Math.cos(rel * DEG);
  if (d < 3) return null;
  return { sx: 640 + 6 * rel + (cam.panX || 0), sy: cam.horizon + FOCAL / d, d, rel, r };
}

// Pixels per metre at depth d for sprites (camera height 4 m).
export const pxPerM = (d) => FOCAL / d / 4;

function vistaHeading(world, state) {
  const c = state.courier;
  if (Math.hypot(c.x, c.y) < 30) return 30;
  const m = world.majors.find((q) => Math.hypot(q.x - c.x, q.y - c.y) < 30);
  if (!m) return null;
  const n = world.majors[(m.k + 1) % 6];
  const a = bearingOf(-m.x, -m.y), b = bearingOf(n.x - m.x, n.y - m.y);
  return (a + wrapDeg(b - a) / 2 + 360) % 360;
}

const ease = (cur, target, tau) => cur + wrapDeg(target - cur) * (1 - Math.exp(-1 / (60 * tau)));

export function stepCamera(state, input) {
  const cam = state.camera, c = state.courier, s = state.skiff, world = state.world;
  const moving = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some((k) => input.keys[k]);
  const still = (c.aboard ? Math.abs(s.v) < 0.5 : Math.abs(c.v || 0) < 0.5) && !moving;
  cam.still = still ? cam.still + 1 : 0;
  let target = c.heading, tau = 0.15, mode = 'follow';
  const hook = state.task?.hook?.on;
  if (state.screen === 'menu') { mode = 'menu'; target = 30 + 22 * Math.sin(state.tick / 240); tau = 0.4; }
  else if (state.screen === 'reward' && state.reward) {
    mode = 'reward';
    const f = world.majors[state.reward.flowerIndex];
    target = (bearingOf(f.x - c.x, f.y - c.y) + 360) % 360; tau = 0.5;
  } else if (hook) {
    mode = 'work';
    // the flower being poured into (job target), not whatever the atlas happens to have pinned
    const jid = state.task.job, f = world.majors[jid < 6 ? jid : (jid - 5) % 6], a = bearingOf(f.x - c.x, f.y - c.y);
    target = (a - 90 + 360) % 360; tau = 0.5;
  } else if (cam.still >= 20) {
    const v = vistaHeading(world, state);
    if (v !== null) { mode = 'vista'; target = v; tau = 0.5; }
  }
  cam.mode = mode;
  cam.heading = (ease(cam.heading, target, tau) + 360) % 360;
}

// Camera pose from state: where the lens sits and how the horizon is framed.
export function cameraView(state) {
  const cam = state.camera, c = state.courier;
  const [dx, dy] = dirOf(cam.heading);
  let back = CAM_BACK, horizon = HORIZON, panX = 0;
  if (cam.mode === 'work') { back = 72; panX = -120; }
  if (cam.mode === 'reward') { back = 70; horizon = 470; }
  return { x: c.x - dx * back, y: c.y - dy * back, heading: cam.heading, horizon, panX, mode: cam.mode, back };
}

function ridge(ctx, cam, seed, base, amp, color, parallax) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, cam.horizon + 2);
  for (let x = 0; x <= 1280; x += 16) {
    const b = cam.heading + (x - 640) / 6;
    const y = cam.horizon - base - amp * (0.5 + 0.5 * Math.sin(b * parallax * DEG + seed) * Math.cos(b * 0.37 * DEG + seed * 2));
    ctx.lineTo(x, y);
  }
  ctx.lineTo(1280, cam.horizon + 2);
  ctx.fill();
}

export function drawTerrain(ctx, state) {
  const cam = cameraView(state), h = cam.horizon, t = state.tick;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2E64A8'); sky.addColorStop(0.55, '#79B4DA'); sky.addColorStop(1, '#D4EBEE');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, 1280, Math.max(h, 0));
  // sun and slow parallax clouds keyed to absolute bearing
  const sunX = 640 + 6 * wrapDeg(150 - cam.heading);
  ctx.fillStyle = CHALK; ctx.globalAlpha = 0.9;
  ctx.beginPath(); ctx.arc(sunX, h - 150, 26, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,248,221,0.8)';
  for (let n = 0; n < 9; n++) {
    const b = n * 40 + 7 + t * 0.004 * (1 + (n % 3));
    const x = 640 + 6 * wrapDeg(b - cam.heading * 0.82), y = h - 120 - (n % 4) * 26;
    ctx.beginPath(); ctx.ellipse(x, y, 54, 11, 0, 0, 7); ctx.ellipse(x + 30, y - 7, 34, 10, 0, 0, 7); ctx.fill();
  }
  ridge(ctx, cam, 1.3, 14, 26, '#A5C4D2', 2.2);
  ridge(ctx, cam, 4.1, 4, 16, '#CDB98F', 3.4);
  // ground in 4 px bands, tinted by sector, hazed with distance
  const haze = '#EBD9B4';
  for (let y = Math.max(h, 0) + 1; y < 720; y += 4) {
    const d = FOCAL / (y + 2 - h);
    for (let x = 0; x < 1280; x += 40) {
      // the cylinder only looks ±80 degrees; the screen corners reuse that edge so the ground never flips
      const rel = Math.max(-80, Math.min(80, (x + 20 - 640 - cam.panX) / 6));
      const dist = d / Math.cos(rel * DEG);
      const [dx, dy] = dirOf(cam.heading + rel);
      const px = cam.x + dx * dist, py = cam.y + dy * dist;
      let col;
      if (Math.hypot(px, py) > R_DISK) col = mix('#F2D9AC', '#F7E7C4', Math.min(1, fogAt(d) * 1.3)); // past the cliff: warm sunlit mist, not a grey void
      else {
        const sec = SECTORS[sectorOf(px, py)];
        const n = hash2(Math.floor(px / 38), Math.floor(py / 38)) * 0.6 + hash2(Math.floor(px / 150), Math.floor(py / 150)) * 0.4;
        col = mix(sec.ground, n > 0.5 ? '#FFF8DD' : '#C48B4F', 0.05 + 0.1 * Math.abs(n - 0.5));
        col = mix(col, haze, fogAt(d));
      }
      ctx.fillStyle = col; ctx.fillRect(x, y, 41, 5);
    }
  }
  // cliff lip: a hatched ink band right where the disk ends
  ctx.fillStyle = 'rgba(22,41,68,0.18)'; ctx.fillRect(0, h, 1280, 3);
}

export function drawRoads(ctx, state, world) {
  const cam = cameraView(state);
  const quads = [];
  for (const s of world.segs) {
    if (s.kind === 'shared') continue;
    const steps = Math.max(1, Math.ceil(s.len / 12));
    const ux = (s.bx - s.ax) / s.len, uy = (s.by - s.ay) / s.len;
    let prev = null;
    for (let n = 0; n <= steps; n++) {
      const x = s.ax + ux * (s.len * n / steps), y = s.ay + uy * (s.len * n / steps);
      const a = projectGround(cam, x + uy * 6, y - ux * 6), b = projectGround(cam, x - uy * 6, y + ux * 6);
      const cur = a && b && a.d < 2600 ? { a, b } : null;
      if (prev && cur) quads.push({ d: Math.min(prev.a.d, cur.a.d), dew: s.kind === 'dew', p: [prev.a, prev.b, cur.b, cur.a] });
      prev = cur;
    }
  }
  quads.sort((p, q) => q.d - p.d);
  for (const q of quads) {
    const f = fogAt(q.d);
    ctx.fillStyle = ctx.strokeStyle = mix(q.dew ? '#8FD9EE' : '#FFF8DD', '#EBD9B4', f);
    ctx.beginPath();
    ctx.moveTo(q.p[0].sx, q.p[0].sy);
    for (let i = 1; i < 4; i++) ctx.lineTo(q.p[i].sx, q.p[i].sy);
    ctx.closePath(); ctx.fill(); ctx.lineWidth = 1; ctx.stroke();
    if (q.d < 900) { // edge lines so tracks read as tracks, not as paint
      ctx.strokeStyle = mix(q.dew ? '#2B7FA6' : '#B98B52', '#EBD9B4', f); ctx.lineWidth = q.d < 300 ? 3 : 2;
      ctx.beginPath(); ctx.moveTo(q.p[0].sx, q.p[0].sy); ctx.lineTo(q.p[3].sx, q.p[3].sy); ctx.moveTo(q.p[1].sx, q.p[1].sy); ctx.lineTo(q.p[2].sx, q.p[2].sy); ctx.stroke();
    }
  }
}

export const majorLabel = (k) => MAJOR_NAMES[k];
