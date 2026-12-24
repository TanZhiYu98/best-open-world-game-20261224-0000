// weatherCycle.js — exports: forecastGate, drawDust (plus phase helpers)
// One cycle is 75 s of clear sky then 45 s of dust. The clock is tick/60 plus a wait offset the dispatch board can add.
// Dust owns one colour in this game: the red-and-sand striped front on the horizon means "the gate costs 12 more".

export const CLEAR_S = 75;
export const DUST_S = 45;
export const CYCLE_S = CLEAR_S + DUST_S;
export const WARN_S = 6;            // the front shows on the horizon this long before dust arrives
export const DUST_COLOR = '#C62D42';
const HAZE = '#C98A52';
const HORIZON_Y = 236;              // matches desertCamera's horizon band

export const clockSeconds = (state) => state.tick / 60 + state.weatherOffset;

export function phaseAt(seconds) {
  const m = ((seconds % CYCLE_S) + CYCLE_S) % CYCLE_S;
  return m < CLEAR_S ? { phase: 'clear', left: CLEAR_S - m } : { phase: 'dust', left: CYCLE_S - m };
}

// Weather the gate will see if the courier leaves after `departIn` seconds and arrives `eta` seconds later.
export function forecastGate(state, eta, departIn = 0) {
  return phaseAt(clockSeconds(state) + departIn + eta).phase;
}

// Seconds to wait so a crossing `eta` s after leaving lands in the middle of the wanted phase
// (8 s clear of either edge for clear, 6 s for dust, so a few seconds of drift never flips the gate).
export function waitFor(state, want, eta) {
  const lo = want === 'clear' ? 8 : CLEAR_S + 6;
  const hi = want === 'clear' ? CLEAR_S - 8 : CYCLE_S - 6;
  const now = (((clockSeconds(state) + eta) % CYCLE_S) + CYCLE_S) % CYCLE_S;
  if (now >= lo && now <= hi) return 0;
  return (lo - now + CYCLE_S) % CYCLE_S;
}

// How strongly the front is showing: ramps up over the last WARN_S of clear, full for the first 3 s of dust,
// then settles at a steady 0.35 so the sky stays readable for the rest of the phase.
export function dustStrength(seconds) {
  const w = phaseAt(seconds);
  if (w.phase === 'clear') return w.left <= WARN_S ? 0.35 * (1 - w.left / WARN_S) : 0;
  return Math.min(1, (DUST_S - w.left) / 3 + 0.35);
}

function front(ctx, tick, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = DUST_COLOR;
  ctx.beginPath();
  ctx.rect(0, HORIZON_Y, 1280, 18);
  ctx.clip();
  // diagonal stripes drift with the tick, so the front reads as moving even in a still frame sequence
  for (let x = -60 + ((tick * 0.6) % 60); x < 1340; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, HORIZON_Y + 18); ctx.lineTo(x + 30, HORIZON_Y + 18); ctx.lineTo(x + 54, HORIZON_Y); ctx.lineTo(x + 24, HORIZON_Y);
    ctx.fill();
  }
  ctx.restore();
}

export function drawDust(ctx, state) {
  const k = dustStrength(clockSeconds(state));
  if (k <= 0) return;
  const dust = phaseAt(clockSeconds(state)).phase === 'dust';
  if (dust) {
    ctx.save();
    ctx.globalAlpha = 0.28 * k;
    ctx.fillStyle = HAZE;
    ctx.fillRect(0, 0, 1280, 720);
    // grit streaks leaning with the wind; positions come from the tick alone so frames stay reproducible
    ctx.globalAlpha = 0.16 * k;
    ctx.strokeStyle = '#F4D9B0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 26; i++) {
      const x = ((i * 197 + state.tick * (5 + (i % 4))) % 1500) - 110, y = 270 + ((i * 89) % 440);
      ctx.moveTo(x, y); ctx.lineTo(x + 46 + (i % 3) * 14, y + 7);
    }
    ctx.stroke();
    ctx.restore();
  }
  front(ctx, state.tick, (dust ? 0.5 : 0.7) * k);
}
