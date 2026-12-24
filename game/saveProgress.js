// saveProgress.js — exports: saveDock, resumeDock
// Progress is stored between trips only: localStorage first, in-memory fallback when storage is blocked.

const KEY = 'rain-on-a-string-v1';
const memory = { blob: null };

export const freshProgress = () => ({
  done: Array(12).fill(false), doneBranch: Array(12).fill(null), doneRig: Array(12).fill(null),
  bloomed: Array(6).fill(false), pearls: 0, wax: false, bellows: false,
  discovered: {}, springsTaken: {}, elapsedTicks: 0, dockAt: -1, weatherOffset: 0,
});

export const saveConfig = { enabled: true };

export function saveDock(state) {
  if (!saveConfig.enabled) return null;
  // A resumed journey restarts its tick at 0, so the saved offset is the effective clock now (tick/60 + offset):
  // phase and seconds-left after Continue match the moment of the save. At tick 0 this is the plain offset.
  const blob = JSON.stringify({ v: 1, progress: state.progress, weatherOffset: Math.round((state.weatherOffset + state.tick / 60) * 1000) / 1000 });
  memory.blob = blob;
  try { globalThis.localStorage?.setItem(KEY, blob); } catch { /* blocked storage: memory copy stays */ }
  return blob;
}

export function readSaved() {
  let blob = null;
  try { blob = globalThis.localStorage?.getItem(KEY) ?? null; } catch { blob = null; }
  blob = blob ?? memory.blob;
  if (!blob) return null;
  try {
    const data = JSON.parse(blob);
    return data.v === 1 && Array.isArray(data.progress?.done) ? data : null;
  } catch { return null; }
}

// A save that was edited, truncated or written by another build must never break a new session:
// every field is coerced to the shape freshProgress() defines and anything unreadable falls back to its fresh value.
export function sanitize(raw) {
  const base = freshProgress(), p = raw && typeof raw === 'object' ? raw : {};
  const list = (key, fill) => (Array.isArray(p[key]) && p[key].length === base[key].length ? p[key].map((v) => fill(v)) : base[key]);
  const flag = (v) => v === true;
  const count = (v, max) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
  const known = (v, ...ok) => (ok.includes(v) ? v : null);
  // stop id -> discovery tick (number) or true; anything else is dropped
  const table = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, on]) => on === true || Number.isFinite(on))) : {});
  return {
    done: list('done', flag), doneBranch: list('doneBranch', (v) => known(v, 'salt', 'dew')), doneRig: list('doneRig', (v) => known(v, 'dart', 'tank')),
    bloomed: list('bloomed', flag), pearls: count(p.pearls, 9999), wax: flag(p.wax), bellows: flag(p.bellows),
    discovered: table(p.discovered), springsTaken: table(p.springsTaken), elapsedTicks: count(p.elapsedTicks, 60 * 3600 * 100),
    dockAt: Number.isInteger(p.dockAt) && p.dockAt >= -1 && p.dockAt <= 5 ? p.dockAt : -1, weatherOffset: Number.isFinite(p.weatherOffset) ? p.weatherOffset : 0,
  };
}

// Returns true when a save existed; the caller docks the courier at progress.dockAt.
export function resumeDock(state) {
  const data = readSaved();
  if (!data) return false;
  state.progress = sanitize(data.progress);
  state.weatherOffset = Number.isFinite(data.weatherOffset) ? data.weatherOffset : 0;
  return true;
}
