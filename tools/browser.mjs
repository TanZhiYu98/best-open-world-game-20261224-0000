// tools/browser.mjs — replayJourney and captureFrame over the Chrome DevTools protocol.
// Real browser input (CDP Input events) drives the page; frames are captured only from the page's own canvas.
// Usage: node tools/browser.mjs shots [01 02 03 04]   |   node tools/browser.mjs chain

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pilotKeys, newMem } from './probes.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const TICK_MS = 1000 / 60;
const KEYS = {
  Enter: ['Enter', 13], Escape: ['Escape', 27], Space: [' ', 32], Tab: ['Tab', 9], ShiftLeft: ['Shift', 16],
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
};
const keyInfo = (code) => KEYS[code] ?? [code.slice(3).toLowerCase(), code.charCodeAt(3)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await sleep(100);
  }
}

export async function launch({ width = 1280, height = 720, shot = 'manual', quiet = false } = {}) {
  const pids = [];
  const server = spawn(process.execPath, [join(ROOT, 'serve.ts'), '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  pids.push(['serve.ts', server.pid]);
  const port = await new Promise((res, rej) => {
    let buf = '';
    server.stdout.on('data', (d) => { buf += d; const m = /:(\d+)\//.exec(buf); if (m) res(+m[1]); });
    server.on('exit', () => rej(new Error('serve.ts exited')));
  });
  const debugPort = 9300 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), 'rain-chrome-'));
  // the sandbox user is root, where Chrome refuses to start without --no-sandbox
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${width},${height}`, 'about:blank'],
  { stdio: 'ignore' });
  pids.push(['chrome', chrome.pid]);
  if (!quiet) console.log('spawned', pids.map(([n, p]) => `${n}=${p}`).join(' '), 'debugPort', debugPort, 'gamePort', port);
  const targets = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).filter((t) => t.type === 'page'), 20000, 'chrome')
    .catch((e) => { chrome.kill('SIGKILL'); server.kill('SIGKILL'); throw e; });
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let nextId = 1;
  const waiting = new Map();
  const events = { console: [], errors: [], requests: [] };
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.rej(new Error(JSON.stringify(d.error))) : w.res(d.result); return; }
    if (d.method === 'Runtime.exceptionThrown') events.errors.push(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception?.description ?? ''));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') events.errors.push('console.error ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') events.errors.push('log ' + d.params.entry.text + ' ' + (d.params.entry.url ?? ''));
    if (d.method === 'Network.requestWillBeSent') events.requests.push(d.params.request.url);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = nextId++; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable'), send('Log.enable')]);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html${shot ? '?shot=' + shot : ''}` });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description ?? ''));
    return r.result.value;
  };
  await until(() => evalJs('typeof window.advanceTime === "function" && typeof window.render_game_to_text === "function"'), 15000, 'game hooks');

  const page = {
    port, pids, events, send, evalJs, width, height, log: [], ticks: 0,
    text: async () => JSON.parse(await evalJs('window.render_game_to_text()')),
    async adv(n) { if (n > 0) { await evalJs(`window.advanceTime(${n * TICK_MS})`); this.ticks += n; } },
    async keyDown(code) { const [key, vk] = keyInfo(code); this.log.push([this.ticks, 'kd', code]); await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk }); },
    async keyUp(code) { const [key, vk] = keyInfo(code); this.log.push([this.ticks, 'ku', code]); await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk }); },
    async tap(code) { await this.keyDown(code); await this.keyUp(code); },
    css(x, y) { const sc = Math.min(width / 1280, height / 720); return { x: (width - 1280 * sc) / 2 + x * sc, y: (height - 720 * sc) / 2 + y * sc }; },
    async mouse(type, x, y) { const p = this.css(x, y); this.log.push([this.ticks, 'm' + type, Math.round(x), Math.round(y)]); await send('Input.dispatchMouseEvent', { type: type === 'move' ? 'mouseMoved' : type === 'down' ? 'mousePressed' : 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: type === 'down' ? 1 : 0, clickCount: 1 }); },
    async clickBox(id) {
      const b = (await this.text()).uiBoxes.find((q) => q.id === id);
      if (!b) throw new Error('no box ' + id);
      const x = b.x + b.w / 2, y = b.y + b.h / 2;
      await this.mouse('move', x, y); await this.mouse('down', x, y); await this.mouse('up', x, y);
      await this.adv(1);
    },
    async capture(path, quality = 82) {
      const r = await send('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false });
      const bytes = Buffer.from(r.data, 'base64');
      if (path) writeFileSync(path, bytes);
      return { bytes: bytes.length, sha: createHash('sha256').update(bytes).digest('hex').slice(0, 16) };
    },
    async close() {
      try { ws.close(); } catch { /* closed */ }
      for (const p of [chrome, server]) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
      await sleep(200);
      rmSync(profile, { recursive: true, force: true });
    },
  };
  return page;
}

// Closed-loop pilot step: re-read the text state every 3 ticks, diff held keys, send real key events.
export async function pilotUntil(page, plan, cond, budget = 14000) {
  const mem = newMem(), held = new Set();
  let tx = await page.text();
  for (let i = 0; i < budget; i += 3) {
    if (cond(tx)) break;
    const { hold, tap } = pilotKeys(tx, mem, plan);
    for (const k of [...held]) if (!hold.has(k)) { await page.keyUp(k); held.delete(k); }
    for (const k of hold) if (!held.has(k)) { await page.keyDown(k); held.add(k); }
    for (const k of tap) await page.tap(k);
    await page.adv(3);
    tx = await page.text();
    if (tx.screen !== 'play' && tx.screen !== 'reward') break;
  }
  return { tx, held, mem };
}
export async function releaseAll(page, held) { for (const k of [...held]) { await page.keyUp(k); held.delete(k); } }

// Play steps from shots.json through real input; returns the final text state.
export async function replayJourney(page, steps) {
  const info = { held: new Set(), marks: {} };
  for (const s of steps) {
    if (s.do === 'click') await page.clickBox(s.id);
    else if (s.do === 'wait') await page.adv(s.ticks);
    else if (s.do === 'tap') { await page.tap(s.code); await page.adv(1); }
    else if (s.do === 'pilot') {
      const cond = (tx) => (s.until.metresNorth !== undefined && tx.pose.metresNorth >= s.until.metresNorth)
        || (s.until.hookHold !== undefined && tx.task?.hook.hold >= s.until.hookHold)
        || (s.until.screen !== undefined && tx.screen === s.until.screen);
      const r = await pilotUntil(page, s.plan ?? {}, cond);
      Object.assign(info.held, r.held);
      if (s.until.hookHold === undefined) await releaseAll(page, r.held);
      info.held = r.held;
    } else if (s.do === 'hold') {
      // real key-downs that stay down through the capture (a frame taken mid-manoeuvre); a later 'release' lets go
      for (const code of [...info.held]) if (!s.codes.includes(code)) { await page.keyUp(code); info.held.delete(code); }
      for (const code of s.codes) if (!info.held.has(code)) { await page.keyDown(code); info.held.add(code); }
      await page.adv(s.ticks);
    } else if (s.do === 'walkToSkiff') {
      // real keys on foot: turn toward the parked skiff, walk until within 6 m
      const held = new Set();
      for (let i = 0; i < 600; i += 3) {
        const tx = await page.text();
        if (tx.skiff.distToCourier <= 6) break;
        const err = ((tx.skiff.bearing - tx.pose.heading + 540) % 360) - 180;
        const want = new Set();
        if (err > 4) want.add('KeyD'); else if (err < -4) want.add('KeyA');
        if (Math.abs(err) < 25) want.add('KeyW');
        for (const k of [...held]) if (!want.has(k)) { await page.keyUp(k); held.delete(k); }
        for (const k of want) if (!held.has(k)) { await page.keyDown(k); held.add(k); }
        await page.adv(3);
      }
      await releaseAll(page, held);
      await page.adv(2);
    } else if (s.do === 'release') await releaseAll(page, info.held);
    else if (s.do === 'afterTicks') { await page.adv(s.ticks); }
    else if (s.do === 'mark') info.marks[s.name] = { tick: page.ticks, text: await page.text() };
  }
  return info;
}

export async function captureFrame(page, path) {
  const text = await page.text();
  const cap = await page.capture(path);
  return { tick: text.tick, hash: text.hash, ...cap };
}

// T4: the real input chain. Every action below is a CDP Input event; assertions read render_game_to_text only.
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export async function runChain({ quiet = false } = {}) {
  const done = [], fails = [];
  const check = (name, ok, detail = '') => { (ok ? done : fails).push(name + (detail ? ` (${detail})` : '')); if (!quiet) console.log(ok ? '  ok  ' : '  FAIL', name, detail); };
  const page = await launch({ quiet });
  try {
    let tx = await page.text();
    check('menu shows first', tx.screen === 'menu');
    await page.tap('Enter'); await page.adv(2); tx = await page.text();
    check('Enter starts a new journey', tx.screen === 'play');
    check('courier starts beside the Spindle board', tx.dispatcher === -1, `dispatcher ${tx.dispatcher}`);
    await page.tap('KeyE'); await page.adv(2); tx = await page.text();
    check('E opens the dispatch board', tx.screen === 'board');
    await page.clickBox('job-0'); await page.clickBox('accept'); await page.adv(2); tx = await page.text();
    check('mouse accepts the job', tx.screen === 'play' && tx.task?.job === 0, `rain ${tx.rain?.value}`);

    // walk away on foot, then fail to board
    await page.keyDown('KeyS'); await page.adv(150); await page.keyUp('KeyS'); await page.adv(3); tx = await page.text();
    check('courier walked clear of the skiff', tx.skiff.distToCourier > 15, `${tx.skiff.distToCourier} m`);
    await page.tap('KeyQ'); await page.adv(2); tx = await page.text();
    check('boarding is rejected when far from the skiff', !tx.pose.aboard && tx.toast.length > 0, tx.toast);
    const j = await replayJourney(page, [{ do: 'walkToSkiff' }]); void j;
    await page.tap('KeyQ'); await page.adv(2); tx = await page.text();
    check('Q boards when beside the skiff', tx.pose.aboard);

    // drive, brake, park
    await page.keyDown('KeyW'); await page.adv(120); tx = await page.text();
    check('W moves the skiff', tx.skiff.speed > 5, `${tx.skiff.speed} m/s`);
    await page.keyDown('KeyD'); await page.adv(24); tx = await page.text();
    check('real D key banks the rider and swings the cloud outward', tx.skiff.bank > 4 && tx.skiff.steer > 0.7 && tx.tether.lagX < -20 && tx.trail.points > 3, `bank ${tx.skiff.bank} deg, lagX ${tx.tether.lagX}, trail ${tx.trail.points} pts`);
    await page.keyUp('KeyD'); await page.adv(60); tx = await page.text();
    check('releasing D straightens the lean', Math.abs(tx.skiff.bank) < 0.5, `bank ${tx.skiff.bank} deg`);
    await page.keyUp('KeyW'); await page.keyDown('Space'); await page.adv(90); await page.keyUp('Space'); tx = await page.text();
    check('Space brakes to a stop', tx.skiff.speed < 0.5, `${tx.skiff.speed} m/s`);
    await page.tap('KeyQ'); await page.adv(2); tx = await page.text();
    check('Q parks the skiff', tx.skiff.parked && !tx.pose.aboard);

    // blur drops held keys
    const before = tx.pose;
    await page.keyDown('KeyW'); await page.evalJs('window.dispatchEvent(new Event("blur"))'); await page.adv(60); tx = await page.text();
    check('blur clears held keys (synthetic blur event)', Math.hypot(tx.pose.x - before.x, tx.pose.y - before.y) < 1, `moved ${Math.hypot(tx.pose.x - before.x, tx.pose.y - before.y).toFixed(2)} m`);
    await page.keyUp('KeyW');
    await replayJourney(page, [{ do: 'walkToSkiff' }]); await page.tap('KeyQ'); await page.adv(2);

    // atlas: pin a branch with the mouse, close, route survives
    await page.tap('KeyM'); await page.adv(2); tx = await page.text();
    check('M opens the atlas', tx.screen === 'map');
    await page.clickBox('branch-dew'); await page.adv(2); tx = await page.text();
    check('mouse changes the pinned branch', tx.route?.pin.branch === 'dew');
    const pinned = JSON.stringify(tx.route);
    await page.tap('KeyM'); await page.adv(2); tx = await page.text();
    check('M closes the atlas with the route preserved', tx.screen === 'play' && JSON.stringify(tx.route) === pinned, pinned);

    // atlas selection: a mouse click and Enter agree, and the Spindle is a pin
    await page.tap('KeyM'); await page.adv(2);
    await page.clickBox('major-2'); await page.tap('Enter'); await page.adv(2); tx = await page.text();
    check('atlas: click Crown then Enter keeps Crown pinned', tx.route?.pin.major === 2 && tx.mapSel === 2, `pin ${tx.route?.pin.major} sel ${tx.mapSel}`);
    await page.clickBox('major-s'); await page.adv(2); tx = await page.text();
    check('atlas: clicking the Spindle pins home', tx.route?.pin.major === -1, `pin ${tx.route?.pin.major}`);
    await page.tap('KeyM'); await page.adv(2);

    // log and pause
    await page.tap('KeyJ'); await page.adv(2); tx = await page.text(); const inLog = tx.screen === 'log';
    await page.tap('KeyJ'); await page.adv(2); tx = await page.text();
    check('J opens and closes the job log', inLog && tx.screen === 'play');
    const t0 = (await page.text()).tick;
    await page.tap('Escape'); await page.adv(30); tx = await page.text();
    check('Esc pauses and freezes the tick', tx.screen === 'pause' && tx.tick === t0, `tick ${t0} -> ${tx.tick}`);
    await page.tap('Escape'); await page.adv(2); tx = await page.text();
    check('Esc resumes', tx.screen === 'play');
    check('no console errors so far', page.events.errors.length === 0, page.events.errors.join(' | '));
    const ext = page.events.requests.filter((u) => !u.startsWith(`http://127.0.0.1:${page.port}`) && !u.startsWith('data:'));
    check('no external requests', ext.length === 0, ext.join(' '));
  } finally { await page.close(); }

  // second resolution: HUD boxes must not collide (rider and cloud are art, not HUD)
  const small = await launch({ width: 1024, height: 768, quiet });
  try {
    await small.tap('Enter'); await small.adv(2);
    await small.tap('KeyE'); await small.adv(2); await small.clickBox('accept'); await small.adv(2);
    const tx = await small.text();
    const hud = tx.uiBoxes.filter((b) => ['mission', 'status', 'rain', 'minimap', 'compass'].includes(b.id));
    const clashes = [];
    for (let i = 0; i < hud.length; i++) for (let k = i + 1; k < hud.length; k++) if (overlap(hud[i], hud[k])) clashes.push(hud[i].id + '/' + hud[k].id);
    check('1024x768: HUD boxes do not overlap', clashes.length === 0 && hud.length === 5, clashes.join(','));
    check('1024x768: HUD boxes sit inside the 1280x720 logical frame', hud.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 1280 && b.y + b.h <= 720));
    await small.clickBox('minimap'); await small.adv(2);
    check('1024x768: mouse click lands on the minimap (letterboxed)', (await small.text()).screen === 'map');
    check('1024x768: no console errors', small.events.errors.length === 0, small.events.errors.join(' | '));
  } finally { await small.close(); }
  return { passed: done.length, failed: fails, total: done.length + fails.length };
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'chain') {
    const r = await runChain();
    console.log(`chain: ${r.passed}/${r.total} passed`, r.failed.length ? 'FAILED: ' + r.failed.join('; ') : '');
    console.log('skipped (not exercised): hold-release-resume pour, help screen, retry, fail then Back to roam, socket ring in the real canvas, win and reset, page reload, fullscreen, real dust-phase inspection, real window blur');
    process.exit(r.failed.length ? 1 : 0);
  }
  if (cmd === 'shots') {
    const spec = JSON.parse(readFileSync(join(ROOT, 'shots.json'), 'utf8'));
    const only = process.argv.slice(3);
    const report = {};
    for (const [id, shot] of Object.entries(spec.shots)) {
      if (only.length && !only.includes(id)) continue;
      const page = await launch({ shot: id });
      try {
        const info = await replayJourney(page, shot.steps);
        const out = join(ROOT, shot.file);
        mkdirSync(join(ROOT, 'screenshots'), { recursive: true });
        report[id] = { ...(await captureFrame(page, process.env.SHOT_DRY ? null : out)), inputs: page.log.length, errors: page.events.errors, external: page.events.requests.filter((u) => !u.startsWith(`http://127.0.0.1:${page.port}`) && !u.startsWith('data:')) };
        if (process.env.SHOT_LOG) writeFileSync(join(ROOT, 'work', `shot-${id}.log.json`), JSON.stringify({ log: page.log, held: [...info.held] }));
      } finally { await page.close(); }
      console.log(id, JSON.stringify(report[id]));
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e); process.exit(1); });
