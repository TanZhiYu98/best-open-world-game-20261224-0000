// screens.js — exports: drawMission, drawMenus (plus uiLayout, activateUi, moveFocus, hudBoxes)
// Every on-screen box comes from uiLayout(state) so pointer hits, keyboard focus, drawing and render_game_to_text agree.

import { INK, CHALK, SAND, CLOUD, GOLD, DANGER, cameraView } from './desertCamera.js';
import { MAJOR_NAMES, bearingOf, wrapDeg, SECTORS } from './worldMap.js';
import { JOBS, PRICES, acceptRoute, buyUpgrade, retryJob, abandonJob, isAvailable, previewJob, dockOf } from './taskBoard.js';
import { RIGS } from './vehicleDrive.js';
import { phaseAt, clockSeconds, waitFor } from './weatherCycle.js';
import { forkLabels, pinRoute, routeFor } from './routeRibbon.js';
import { atlasBoxes, minimapBox, pinFromBoxId } from './mapHud.js';
import { saveDock, freshProgress } from './saveProgress.js';
import { HOLD_TICKS, socketGuide } from './cloudDelivery.js';
import { crownFlags } from './landmarks.js';

const FONT = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';

const txt = (ctx, s, x, y, px, color = CHALK, align = 'left', weight = 700) => {
  ctx.font = `${weight} ${px}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.fillText(s, x, y);
};
const fmt = (n) => Math.round(n).toLocaleString('en-US');

export const nearDispatcher = (state) => {
  const c = state.courier;
  for (const at of [-1, 0, 1, 2, 3, 4, 5]) {
    const b = dockOf(state.world, at).board;
    if (Math.hypot(c.x - b.x, c.y - b.y) <= 30) return at;
  }
  return null;
};

const skiffChipShown = (state) => !state.courier.aboard && !state.task?.hook.on;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function hudBoxes(state) {
  const boxes = [];
  if (state.screen === 'reward') return [minimapBox()];
  if (state.screen !== 'play') return boxes;
  const hooked = state.task?.hook.on;
  boxes.push(hooked ? { id: 'work', x: 16, y: 14, w: 470, h: 150 } : { id: 'mission', x: 16, y: 14, w: 560, h: 100 });
  if (!hooked) boxes.push({ id: 'status', x: 1036, y: 14, w: 228, h: 100 });
  boxes.push({ id: 'rain', x: 16, y: 618, w: 380, h: 88 }, minimapBox(), { id: 'compass', x: 596, y: 14, w: 420, h: 50 });
  if (skiffChipShown(state)) boxes.push({ id: 'skiff-chip', x: 736, y: 66, w: 140, h: 28 });
  if (state.task && state.courier.aboard && state.screen === 'play') {
    boxes.push({ id: 'rider', x: 560, y: 420, w: 160, h: 190 }, { id: 'cloud', x: 250, y: 365, w: 220, h: 210 });
  }
  const guide = socketGuide(state);
  if (guide) boxes.push({ id: 'socket-prompt', ...SOCKET_PROMPT_BOX });
  const solid = [...boxes];
  for (const f of forkLabels(state)) boxes.push({ id: f.id, x: f.x, y: f.y, w: f.w, h: f.h });
  // a crown flag that would sit on the compass, the HUD plates, the rider or the cloud is dropped (the compass already names it)
  for (const f of crownFlags(state)) if (!solid.some((b) => overlaps(b, f))) boxes.push(f);
  return boxes;
}

// below the toast line (y 172-212), so a toast and the socket prompt can show together
export const SOCKET_PROMPT_BOX = { x: 340, y: 218, w: 600, h: 40 };
export const visibleCrownFlags = (state) => hudBoxes(state).filter((b) => b.id.startsWith('crown-'));

export function uiLayout(state) {
  const s = state.screen;
  if (s === 'menu') return [
    { id: 'new', x: 90, y: 330, w: 380, h: 64, label: 'New journey' },
    { id: 'continue', x: 90, y: 410, w: 380, h: 64, label: 'Continue', disabled: !state.canContinue },
    { id: 'help', x: 90, y: 490, w: 380, h: 64, label: 'Help' },
  ];
  if (s === 'board') {
    const at = state.board.at, rows = JOBS.filter((j) => j.from === at);
    const out = rows.map((j, i) => ({ id: 'job-' + j.id, x: 70, y: 150 + i * 52, w: 470, h: 46, label: j.name, disabled: !isAvailable(state.progress, j) }));
    out.push(
      { id: 'rig-dart', x: 590, y: 150, w: 170, h: 52, label: 'Dart' }, { id: 'rig-tank', x: 770, y: 150, w: 170, h: 52, label: 'Tank' },
      { id: 'br-salt', x: 590, y: 216, w: 170, h: 52, label: 'Salt cut' }, { id: 'br-dew', x: 770, y: 216, w: 170, h: 52, label: 'Dew arch' },
      { id: 'wait-clear', x: 590, y: 282, w: 170, h: 52, label: 'Wait: clear' }, { id: 'wait-dust', x: 770, y: 282, w: 170, h: 52, label: 'Wait: dust' },
      { id: 'buy-wax', x: 590, y: 420, w: 170, h: 52, label: `Wax ${PRICES.wax}`, disabled: state.progress.wax },
      { id: 'buy-bellows', x: 770, y: 420, w: 170, h: 52, label: `Bellows ${PRICES.bellows}`, disabled: state.progress.bellows },
      { id: 'accept', x: 590, y: 520, w: 350, h: 60, label: 'Accept route' }, { id: 'board-close', x: 860, y: 74, w: 100, h: 50, label: 'Close' });
    return out;
  }
  if (s === 'map') return atlasBoxes(state);
  if (s === 'pause') return [
    { id: 'resume', x: 430, y: 270, w: 420, h: 60, label: 'Resume' }, { id: 'help', x: 430, y: 346, w: 420, h: 60, label: 'Help' },
    { id: 'retry', x: 430, y: 422, w: 420, h: 60, label: 'Retry job', disabled: !state.snapshot },
  ];
  if (s === 'help' || s === 'log') return [{ id: 'back', x: 1100, y: 40, w: 140, h: 52, label: 'Back' }];
  if (s === 'fail') return [{ id: 'retry', x: 430, y: 420, w: 420, h: 60, label: 'Retry from the dock' }, { id: 'resume', x: 430, y: 496, w: 420, h: 60, label: 'Back to roam' }];
  if (s === 'win') return [{ id: 'roam', x: 430, y: 470, w: 420, h: 60, label: 'Keep roaming' }, { id: 'reset', x: 430, y: 546, w: 420, h: 60, label: state.confirmReset ? 'Confirm reset' : 'Start over' }];
  return [];
}

export function moveFocus(state, dir) {
  const ids = uiLayout(state).filter((b) => !b.disabled).map((b) => b.id);
  if (!ids.length) return;
  const i = ids.indexOf(state.focusId);
  state.focusId = ids[(i + dir + ids.length) % ids.length];
}

const say = (state, text) => { state.toast = { text, ticks: 180 }; };

export function activateUi(state, id) {
  const b = state.board;
  if (id === 'new' || id === 'continue') return { start: id };
  if (id === 'help') { state.prevScreen = state.screen; state.screen = 'help'; return {}; }
  if (id === 'back') { state.screen = state.prevScreen ?? 'play'; return {}; }
  if (id === 'resume') { if (state.screen === 'fail') abandonJob(state); else state.screen = 'play'; return {}; }
  if (id === 'retry') { const e = retryJob(state); if (e) say(state, e); return {}; }
  if (id === 'roam') { state.screen = 'play'; return {}; }
  if (id === 'reset') {
    if (!state.confirmReset) { state.confirmReset = true; return {}; }
    state.progress = freshProgress(); state.confirmReset = false; state.screen = 'play'; saveDock(state); return { reset: true };
  }
  if (id === 'board-close') { state.screen = 'play'; return {}; }
  if (id.startsWith('job-')) { b.job = +id.slice(4); return {}; }
  if (id.startsWith('rig-')) { b.rig = id.slice(4); return {}; }
  if (id.startsWith('br-')) { b.branch = id.slice(3); return {}; }
  if (id === 'wait-clear' || id === 'wait-dust') {
    const want = id.slice(5), eta = previewJob(state, b.job, b.rig, b.branch).etaGate;
    state.weatherOffset += waitFor(state, want, eta); return {};
  }
  if (id.startsWith('buy-')) { const e = buyUpgrade(state, id.slice(4)); if (e) say(state, e); else saveDock(state); return {}; }
  if (id === 'accept') {
    const e = acceptRoute(state, b.job, b.rig, b.branch);
    if (e) say(state, e); else saveDock(state);
    return {};
  }
  if (id === 'atlas-close') { state.screen = 'play'; return {}; }
  if (id.startsWith('branch-')) { pinRoute(state, state.pin.major, id.slice(7)); return {}; }
  if (id.startsWith('major-')) {
    const k = pinFromBoxId(id);
    if (k !== null) { state.mapSel = k; pinRoute(state, k, state.pin?.branch ?? 'salt'); }
    return {};
  }
  return {};
}

// A completed job's log line, tolerant of progress that was edited or written by another build: unknown parts say so.
export function logLabel(p, id) {
  const road = p.doneBranch?.[id] === 'dew' ? 'Dew arch' : p.doneBranch?.[id] === 'salt' ? 'Salt cut' : 'Road not recorded';
  const rig = RIGS[p.doneRig?.[id]]?.name ?? 'rig not recorded';
  return `${road} • ${rig}`;
}

function pennant(ctx, x, y, w, h, color = INK) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - 18, y + h / 2); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = CHALK; ctx.lineWidth = 2; ctx.stroke();
}

function compass(ctx, state) {
  const cam = cameraView(state), x0 = 596, w = 420;
  ctx.fillStyle = INK; ctx.fillRect(x0, 14, w, 50);
  ctx.save(); ctx.beginPath(); ctx.rect(x0, 14, w, 50); ctx.clip();
  const cx = x0 + w / 2, per = 6;
  for (let b = Math.floor((cam.heading - 40) / 5) * 5; b <= cam.heading + 40; b += 5) {
    const x = cx + (b - cam.heading) * per, big = (((b % 15) + 15) % 15) === 0;
    ctx.fillStyle = CHALK; ctx.fillRect(x - 1, 14, 2, big ? 14 : 8);
    if (big && (((b % 360) + 360) % 360) === 0) txt(ctx, 'N', x, 44, 28, GOLD, 'center');
  }
  ctx.restore();
  const marks = state.world.majors.map((m) => ({ name: m.name, b: bearingOf(m.x - state.courier.x, m.y - state.courier.y), goal: state.pin?.major === m.k }));
  if (state.pin?.major < 0) marks.push({ name: 'Spindle', b: bearingOf(-state.courier.x, -state.courier.y), goal: true });
  for (const m of marks) {
    const rel = wrapDeg(m.b - cam.heading), x = cx + rel * per;
    if (Math.abs(rel) <= 33) {
      ctx.fillStyle = m.goal ? GOLD : CHALK; ctx.beginPath(); ctx.moveTo(x, 62); ctx.lineTo(x - 7, 50); ctx.lineTo(x + 7, 50); ctx.fill();
    } else {
      const side = rel < 0 ? -1 : 1, ax = side < 0 ? x0 + 14 : x0 + w - 14;
      ctx.fillStyle = m.goal ? GOLD : CHALK; ctx.beginPath(); ctx.moveTo(ax + side * 8, 39); ctx.lineTo(ax - side * 6, 29); ctx.lineTo(ax - side * 6, 49); ctx.fill();
      if (m.goal) txt(ctx, m.name, ax - side * 14, 39, 20, GOLD, side < 0 ? 'left' : 'right');
    }
  }
  if (skiffChipShown(state)) { // the parked skiff keeps a bearing chip under the ribbon (not while pouring: it would crowd the cloud)
    const sk = state.skiff, c = state.courier, rel = wrapDeg(bearingOf(sk.x - c.x, sk.y - c.y) - cam.heading);
    const label = `Skiff ${Math.round(Math.hypot(sk.x - c.x, sk.y - c.y))} m ${Math.abs(rel) <= 33 ? '▲' : rel < 0 ? '◀' : '▶'}`;
    ctx.fillStyle = SAND; ctx.fillRect(x0 + w / 2 - 70, 66, 140, 28);
    txt(ctx, label, x0 + w / 2, 81, 20, INK, 'center');
  }
}

export function drawMission(ctx, state) {
  const t = state.task, p = state.progress;
  const hooked = t?.hook.on;
  if (hooked) {
    const f = JOBS[t.job].to, frac = t.hook.hold / HOLD_TICKS;
    pennant(ctx, 16, 14, 470, 150);
    txt(ctx, `Water ${MAJOR_NAMES[f]}`, 36, 46, 38);
    for (let i = 0; i < 10; i++) { ctx.fillStyle = i < Math.round(frac * 10) ? CLOUD : '#3A5478'; ctx.fillRect(36 + i * 40, 76, 34, 26); ctx.strokeStyle = CHALK; ctx.lineWidth = 2; ctx.strokeRect(36 + i * 40, 76, 34, 26); }
    txt(ctx, `${Math.round(frac * 100)}%`, 36, 128, 40, GOLD); txt(ctx, 'Hold to pour', 170, 128, 30);
  } else {
    pennant(ctx, 16, 14, 560, 100);
    if (t) {
      txt(ctx, `Tow a raincloud to ${MAJOR_NAMES[JOBS[t.job].to]}`, 34, 44, 36);
      txt(ctx, `Water the giant flower • ${t.need} needed`, 34, 88, 26, '#CFE3F2');
    } else {
      txt(ctx, 'Find a dispatcher board', 34, 44, 36); txt(ctx, 'Press E beside the board to choose a job', 34, 88, 26, '#CFE3F2');
    }
    pennant(ctx, 1036, 14, 228, 100, INK);
    const route = routeFor(state), w = phaseAt(clockSeconds(state));
    txt(ctx, route ? `${fmt(route.length)} m` : '—', 1054, 44, 36);
    const dust = w.phase === 'dust';
    txt(ctx, dust ? `Dust ${Math.ceil(w.left)} s` : 'Clear', 1054, 88, 28, dust ? '#FF8A8A' : '#CFE3F2');
    if (!dust) { ctx.fillStyle = '#3A5478'; ctx.fillRect(1054, 104, 190, 5); ctx.fillStyle = CHALK; ctx.fillRect(1054, 104, 190 * (1 - w.left / 75), 5); }
  }
  // lower-left rain plate
  const rig = RIGS[state.skiff.rig];
  pennant(ctx, 16, 618, 380, 88);
  const rain = state.cloud ? state.cloud.rain : rig.cap, cap = state.cloud ? state.cloud.cap : rig.cap;
  txt(ctx, `${rig.name} • ${Math.round(rain)} rain`, 34, 646, 30);
  ctx.fillStyle = '#3A5478'; ctx.fillRect(34, 668, 200, 10); ctx.fillStyle = rain / cap > 0.35 ? CLOUD : DANGER; ctx.fillRect(34, 668, 200 * Math.min(1, rain / cap), 10);
  txt(ctx, `Wind ${state.skiff.wind.toFixed(1)} s`, 250, 673, 22, '#CFE3F2');
  txt(ctx, `${p.pearls} pearls`, 34, 692, 20, GOLD);
  compass(ctx, state);
  const at = nearDispatcher(state);
  const hint = state.toast.ticks > 0 ? state.toast.text : !t && at !== null ? 'Press E to open the dispatch board' : '';
  if (hint) { ctx.font = `700 26px ${FONT}`; const w = ctx.measureText(hint).width + 36; ctx.fillStyle = 'rgba(22,41,68,0.88)'; ctx.fillRect(640 - w / 2, 172, w, 40); txt(ctx, hint, 640, 193, 26, CHALK, 'center'); }
  const guide = socketGuide(state);
  if (guide) {
    const b = SOCKET_PROMPT_BOX;
    ctx.fillStyle = INK; ctx.fillRect(b.x, b.y, b.w, b.h); ctx.strokeStyle = GOLD; ctx.lineWidth = 3; ctx.strokeRect(b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 3);
    txt(ctx, guide.text, b.x + b.w / 2, b.y + b.h / 2 + 1, 26, guide.inRange ? GOLD : CHALK, 'center');
  }
  if (state.cloud?.pulse > 0) txt(ctx, `${state.cloud.delta >= 0 ? '+' : '−'}${Math.abs(Math.round(state.cloud.delta))}`, 360, 340, 44, state.cloud.delta >= 0 ? '#BFE8FF' : '#FF9AA2', 'center');
}

function panel(ctx, x, y, w, h) { ctx.fillStyle = 'rgba(22,41,68,0.94)'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = CHALK; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3); }

function button(ctx, b, state, on = false) {
  ctx.globalAlpha = b.disabled ? 0.45 : 1;
  ctx.fillStyle = on ? GOLD : '#2E4D78'; ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.strokeStyle = state.focusId === b.id ? GOLD : CHALK; ctx.lineWidth = state.focusId === b.id ? 6 : 2; ctx.strokeRect(b.x, b.y, b.w, b.h);
  txt(ctx, b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, b.h > 56 ? 32 : 26, on ? INK : CHALK, 'center'); ctx.globalAlpha = 1;
}

export function drawMenus(ctx, state) {
  const s = state.screen, boxes = uiLayout(state), b = state.board;
  if (s === 'menu') {
    ctx.fillStyle = 'rgba(22,41,68,0.55)'; ctx.fillRect(0, 0, 560, 720);
    txt(ctx, 'Rain on a String', 90, 150, 62); txt(ctx, 'Tow living clouds to six giant flowers', 90, 214, 28, '#CFE3F2');
    txt(ctx, '12 deliveries • 2 rigs • 2 roads • one desert', 90, 254, 26, '#CFE3F2');
    boxes.forEach((x) => button(ctx, x, state));
    txt(ctx, 'Enter or click • F fullscreen', 90, 620, 24, '#CFE3F2');
  } else if (s === 'board') {
    panel(ctx, 40, 50, 940, 560);
    const at = b.at < 0 ? 'Spindle' : MAJOR_NAMES[b.at];
    txt(ctx, `${at} dispatch`, 70, 98, 40);
    boxes.forEach((x) => button(ctx, x, state, x.id === 'job-' + b.job || x.id === 'rig-' + b.rig || x.id === 'br-' + b.branch));
    const m = previewJob(state, b.job, b.rig, b.branch), job = JOBS[b.job];
    txt(ctx, `Gate: ${m.weather === 'dust' ? 'dust' : 'clear'} • ETA ${Math.round(m.eta)} s`, 590, 366, 26, '#CFE3F2');
    txt(ctx, `Arrives with ${Math.round(m.arrival)} rain • needs ${job.need}`, 590, 394, 26, m.enough ? '#BFE8FF' : '#FF9AA2');
    txt(ctx, `Pearls ${state.progress.pearls}`, 590, 500, 26, GOLD);
    txt(ctx, 'Wax: salt toll 12. Bellows: wind 7 s.', 590, 598, 20, '#CFE3F2');
    if (state.toast.ticks > 0) txt(ctx, state.toast.text, 70, 590, 26, '#FFB3A0');
  } else if (s === 'pause') {
    ctx.fillStyle = 'rgba(22,41,68,0.7)'; ctx.fillRect(0, 0, 1280, 720); panel(ctx, 390, 200, 500, 330); txt(ctx, 'Paused', 640, 240, 40, CHALK, 'center');
    boxes.forEach((x) => button(ctx, x, state));
  } else if (s === 'help') {
    ctx.fillStyle = 'rgba(22,41,68,0.96)'; ctx.fillRect(0, 0, 1280, 720); txt(ctx, 'How to play', 80, 80, 48);
    const lines = ['Press E at a dispatcher board, pick a flower, a rig (Dart or Tank) and a road (Salt cut or Dew arch), then Accept.',
      'Q boards or parks the skiff. W/S drive, A/D steer, Space brakes, Shift spends wind for +20% speed.',
      'The cloud leaks 1 rain per 40 m (double on dunes). The gate halfway costs 20 — or the dew lane adds 24.',
      'Dust (45 s of every 120) takes 12 more. Wells, windsocks and vanes help: pump a well on foot within 10 m.',
      'Park within 30 m of the flower, walk to the socket, press E, then hold E 2 s to pour. 40 rain per spoke, 50 per rim.',
      'M atlas • J job log • Esc pause • F fullscreen. Springs pay a pearl on foot. Pearls buy wax and bellows.'];
    lines.forEach((l, i) => txt(ctx, l, 80, 150 + i * 62, 25, CHALK, 'left', 600));
    boxes.forEach((x) => button(ctx, x, state));
  } else if (s === 'log') {
    ctx.fillStyle = 'rgba(22,41,68,0.96)'; ctx.fillRect(0, 0, 1280, 720); txt(ctx, 'Job log', 80, 70, 48);
    const p = state.progress;
    JOBS.forEach((j, i) => {
      const col = i < 6 ? 80 : 680, row = i % 6;
      txt(ctx, `${p.done[j.id] ? '✔' : '○'} ${j.name}`, col, 150 + row * 64, 28);
      txt(ctx, p.done[j.id] ? logLabel(p, j.id) : `needs ${j.need} rain${isAvailable(p, j) ? '' : ' • water ' + MAJOR_NAMES[j.from] + ' first'}`, col + 30, 150 + row * 64 + 28, 22, '#CFE3F2');
    });
    txt(ctx, `${p.done.filter(Boolean).length}/12 restored • ${p.pearls} pearls • wax ${p.wax ? 'yes' : 'no'} • bellows ${p.bellows ? 'yes' : 'no'}`, 80, 600, 28, GOLD);
    boxes.forEach((x) => button(ctx, x, state));
  } else if (s === 'fail') {
    ctx.fillStyle = 'rgba(22,41,68,0.85)'; ctx.fillRect(0, 0, 1280, 720); panel(ctx, 340, 170, 600, 420);
    txt(ctx, 'The petals stay shut', 640, 220, 40, CHALK, 'center');
    const words = state.fail.reason.split(' '); let line = '', y = 290;
    for (const w of words) { if ((line + w).length > 44) { txt(ctx, line, 640, y, 26, '#CFE3F2', 'center'); line = ''; y += 36; } line += w + ' '; }
    txt(ctx, line, 640, y, 26, '#CFE3F2', 'center');
    boxes.forEach((x) => button(ctx, x, state));
  } else if (s === 'win') {
    ctx.fillStyle = 'rgba(22,41,68,0.8)'; ctx.fillRect(0, 0, 1280, 720); panel(ctx, 340, 110, 600, 520);
    txt(ctx, 'All six flowers bloom', 640, 170, 42, GOLD, 'center');
    const secs = state.progress.elapsedTicks / 60;
    txt(ctx, `12/12 restored`, 640, 250, 34, CHALK, 'center');
    txt(ctx, `Time ${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')} • ${state.progress.pearls} pearls`, 640, 310, 30, CHALK, 'center');
    MAJOR_NAMES.forEach((n, i) => txt(ctx, n, 400 + i * 96, 380, 24, SECTORS[i].accent === '#2B2F3A' ? CHALK : '#FFF2A0', 'center'));
    boxes.forEach((x) => button(ctx, x, state));
  }
  if (s === 'reward' && state.reward) {
    const r = state.reward, a = Math.min(1, r.ticks / 20);
    ctx.globalAlpha = a;
    pennant(ctx, 16, 16, 500, 216);
    txt(ctx, r.bloomed ? `${r.flower} blooms` : `${r.flower} watered`, 36, 60, 52);
    txt(ctx, `${r.restored}/12 restored`, 36, 116, 36, '#CFE3F2');
    txt(ctx, r.pearls ? `+${r.pearls} pearl${r.pearls > 1 ? 's' : ''}` : 'No new pearls', 36, 160, 36, GOLD);
    txt(ctx, `Next • ${r.next}`, 36, 204, 28, CHALK);
    ctx.globalAlpha = 1;
  }
}
