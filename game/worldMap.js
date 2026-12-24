// worldMap.js — exports: buildDesert, sampleRoad (plus road/sector helpers)
// One layout drives rendering, physics, signs, routing, maps, triggers and replay.
// Frame: Spindle at origin, east +x, south +y. Bearings are degrees clockwise from north.

export const SEED = 2412;
export const DEG = Math.PI / 180;
export const R_MAJOR = 1440;
export const R_DISK = 1680;
export const EDGE_LEN = 1440;
export const ROAD_SNAP = 24;
export const GATE_ALONG = 720;
// The Dew arch leaves the Salt cut at along 240. The branch choice (fork labels, atlas branch buttons, repinning) closes
// 40 m before that mouth, so a skiff that is already on its way never gets a ribbon that cuts across the dunes.
export const FORK_CLOSE_ALONG = 200;
export const MAJOR_NAMES = ['Bell', 'Fan', 'Crown', 'Horn', 'Cup', 'Coil'];
export const DEW_FRAME = [[0, 0], [240, 0], [480, 180], [960, 180], [1200, 0], [1440, 0]];
export const SALT_FRAME = [[0, 0], [1440, 0]];
const WINDSOCK_ALONG = [120, 1320];
const PATH_ALONG = [336, 540, 720, 900, 1104];
const PATH_ROLE = ['well', 'vane', 'gate', 'vane', 'well'];

export const SECTORS = [
  { name: 'Bell', ground: '#E9DCC0', accent: '#4B4FA6', note: 'indigo bell on chalk flats' },
  { name: 'Fan', ground: '#E8C78E', accent: '#1FB5A8', note: 'pleated palm over turquoise pools' },
  { name: 'Crown', ground: '#D9894F', accent: '#C2412D', note: 'three spires in red dunes' },
  { name: 'Horn', ground: '#B8A48C', accent: '#2B2F3A', note: 'basalt trumpet on grey scree' },
  { name: 'Cup', ground: '#E8B7A6', accent: '#E0679A', note: 'bowl above pink pans' },
  { name: 'Coil', ground: '#C9C48A', accent: '#4E8F4A', note: 'spiral fern among reeds' },
];

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const wrapDeg = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
export const bearingOf = (dx, dy) => Math.atan2(dx, -dy) / DEG;
export const dirOf = (h) => [Math.sin(h * DEG), -Math.cos(h * DEG)];

export function edgeName(world, i) {
  const e = world.edges[i];
  return `${e.from.name}–${e.to.name}`;
}

function branchOf(edge, frame) {
  let pd = 0;
  const verts = frame.map(([along, left], n) => {
    const x = edge.ax + edge.ux * along + edge.nx * left;
    const y = edge.ay + edge.uy * along + edge.ny * left;
    if (n > 0) {
      const p = frame[n - 1];
      pd += Math.hypot(along - p[0], left - p[1]);
    }
    return { along, left, x, y, pd };
  });
  return { verts, length: pd };
}

function distToSegs(world, x, y) {
  let best = 1e9;
  for (const s of world.segs) {
    const dx = s.bx - s.ax, dy = s.by - s.ay;
    let t = ((x - s.ax) * dx + (y - s.ay) * dy) / (s.len * s.len);
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(x - s.ax - dx * t, y - s.ay - dy * t));
  }
  return best;
}

export function buildDesert(seed = SEED) {
  const spindle = { x: 0, y: 0, name: 'Spindle', k: -1 };
  const majors = MAJOR_NAMES.map((name, k) => ({
    k, name, bearing: k * 60,
    x: R_MAJOR * Math.sin(k * 60 * DEG), y: -R_MAJOR * Math.cos(k * 60 * DEG),
  }));
  const world = { seed, spindle, majors, edges: [], segs: [], stops: [], trunks: [], springs: [] };

  for (let i = 0; i < 12; i++) {
    const from = i < 6 ? spindle : majors[i - 6];
    const to = i < 6 ? majors[i] : majors[(i - 5) % 6];
    const ux = (to.x - from.x) / EDGE_LEN, uy = (to.y - from.y) / EDGE_LEN;
    const edge = { id: i, from, to, ax: from.x, ay: from.y, ux, uy, nx: uy, ny: -ux, len: EDGE_LEN };
    edge.branches = { salt: branchOf(edge, SALT_FRAME), dew: branchOf(edge, DEW_FRAME) };
    world.edges.push(edge);
    for (const branch of ['salt', 'dew']) {
      const v = edge.branches[branch].verts;
      for (let n = 1; n < v.length; n++) {
        const shared = branch === 'dew' && v[n].left === 0 && v[n - 1].left === 0;
        world.segs.push({
          edge: i, branch, kind: branch === 'salt' ? 'salt' : shared ? 'shared' : 'dew',
          ax: v[n - 1].x, ay: v[n - 1].y, bx: v[n].x, by: v[n].y,
          len: Math.hypot(v[n].x - v[n - 1].x, v[n].y - v[n - 1].y),
          along0: v[n - 1].along, along1: v[n].along, pd0: v[n - 1].pd,
        });
      }
    }
  }

  const add = (kind, x, y, edge, branch, along, name, side) => {
    const s = { id: world.stops.length, kind, x, y, edge, branch, along, name, side };
    world.stops.push(s);
    return s;
  };
  for (const e of world.edges) {
    const en = `${e.from.name}–${e.to.name}`;
    WINDSOCK_ALONG.forEach((along, n) => {
      const p = sampleRoad(world, e.id, 'salt', along);
      add('windsock', p.x - e.nx * 14, p.y - e.ny * 14, e.id, 'both', along,
        `${en} windsock, ${n ? 'far' : 'near'}`, n ? 'far' : 'near');
    });
    for (const branch of ['salt', 'dew']) {
      PATH_ALONG.forEach((along, n) => {
        const p = sampleRoad(world, e.id, branch, along);
        const role = PATH_ROLE[n];
        const side = n < 2 ? 'near' : n > 2 ? 'far' : 'mid';
        // wells sit 12 m off the centre line, on the outside of their branch
        const off = role === 'well' ? (branch === 'dew' ? 12 : -12) : role === 'vane' ? (branch === 'dew' ? 10 : -10) : 0;
        add(role, p.x + e.nx * off, p.y + e.ny * off, e.id, branch, along,
          `${en} ${branch === 'dew' ? 'dew arch' : 'salt cut'} ${role}${side === 'mid' ? '' : ', ' + side}`, side);
      });
    }
  }
  for (let k = 0; k < 6; k++) {
    for (const [tag, r] of [['Inner', 830], ['Outer', 1510]]) {
      const a = (k * 60 + 30) * DEG;
      const s = add('spring', r * Math.sin(a), -r * Math.cos(a), -1, 'none', r,
        `${tag} spring ${MAJOR_NAMES[k]}–${MAJOR_NAMES[(k + 1) % 6]}`, tag.toLowerCase());
      world.springs.push(s);
    }
  }

  // solid trunks: keep >= 90 m off every road centre line (corridors stay open, far above 8 m + skiff radius 5) and 30 m off stops
  const rnd = mulberry(seed);
  let guard = 0;
  while (world.trunks.length < 170 && guard++ < 20000) {
    const r = Math.sqrt(rnd()) * 1620, a = rnd() * Math.PI * 2;
    const x = r * Math.cos(a), y = r * Math.sin(a);
    const sector = Math.round(((bearingOf(x, y) + 360) % 360) / 60) % 6;
    const kindRoll = rnd();
    if (distToSegs(world, x, y) < 90) continue;
    if (Math.hypot(x, y) < 70) continue;
    if (world.majors.some((m) => Math.hypot(m.x - x, m.y - y) < 90)) continue;
    if (world.stops.some((s) => Math.hypot(s.x - x, s.y - y) < 30)) continue;
    world.trunks.push({ x, y, r: 3, h: 3 + kindRoll * 4, sector, id: world.trunks.length });
  }
  world.solids = [...world.trunks, { x: 0, y: 0, r: 4 }, ...majors.map((m) => ({ x: m.x, y: m.y, r: 8 }))];
  return world;
}

export function sampleRoad(world, edgeId, branch, along) {
  const e = world.edges[edgeId];
  const v = e.branches[branch].verts;
  const a = Math.max(0, Math.min(EDGE_LEN, along));
  let n = 1;
  while (n < v.length - 1 && v[n].along < a) n++;
  const p = v[n - 1], q = v[n];
  const t = q.along === p.along ? 0 : (a - p.along) / (q.along - p.along);
  const left = p.left + (q.left - p.left) * t;
  const l = Math.hypot(q.x - p.x, q.y - p.y);
  return {
    x: e.ax + e.ux * a + e.nx * left, y: e.ay + e.uy * a + e.ny * left, left,
    pd: p.pd + (q.pd - p.pd) * t, dx: (q.x - p.x) / l, dy: (q.y - p.y) / l,
  };
}

// Nearest road segment within the snap radius; the active edge/branch wins ties.
export function nearestRoad(world, x, y, active = null) {
  let best = null;
  for (const s of world.segs) {
    const dx = s.bx - s.ax, dy = s.by - s.ay;
    let t = ((x - s.ax) * dx + (y - s.ay) * dy) / (s.len * s.len);
    t = Math.max(0, Math.min(1, t));
    const px = s.ax + dx * t, py = s.ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    let score = d;
    if (active && s.edge === active.edge) score -= 0.01 + (s.branch === active.branch ? 0.005 : 0);
    if (!best || score < best.score) best = { score, d, seg: s, t, px, py };
  }
  const s = best.seg;
  return {
    edge: s.edge, branch: s.branch, kind: s.kind, d: best.d, onRoad: best.d <= ROAD_SNAP,
    along: s.along0 + (s.along1 - s.along0) * best.t, px: best.px, py: best.py,
  };
}

export function edgeFrame(world, edgeId, x, y) {
  const e = world.edges[edgeId];
  const rx = x - e.ax, ry = y - e.ay;
  return { along: rx * e.ux + ry * e.uy, left: rx * e.nx + ry * e.ny };
}

export function sectorOf(x, y) {
  return Math.round((((bearingOf(x, y) % 360) + 360) % 360) / 60) % 6;
}

// Sub-polyline of one branch between two edge-frame along values (either direction).
export function branchPolyline(world, edgeId, branch, from, to) {
  const v = world.edges[edgeId].branches[branch].verts;
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const pts = [sampleRoad(world, edgeId, branch, lo)];
  for (const q of v) if (q.along > lo && q.along < hi) pts.push({ x: q.x, y: q.y });
  pts.push(sampleRoad(world, edgeId, branch, hi));
  const flat = pts.map((p) => ({ x: p.x, y: p.y }));
  return from <= to ? flat : flat.reverse();
}
