// bench-swim.js — banc de NAGE LIBRE de proto-e (Node, sans p5/rendu).
//
// Le banc de contact (bench-headless.js) mesure la locomotion par CONTACT (intent vs
// scaffolds). Celui-ci mesure la NAGE en eau libre : un nageur seul, aucun appui, qui
// s'auto-propulse par déformation + drag RFT anisotrope. Il sort LE chiffre que la
// question-distance réclame : la vitesse de croisière (diam/s) → temps de traversée.
//
// FIDÉLITÉ : importe le vrai Ensemble/CFG de main.js, réplique EXACTEMENT spawnSwimmer
// (navigateur, non exporté), et tick() dans le MÊME ordre que draw() : intent=0 →
// updateWander() → step()×substeps. WANDER_FORCE=0 → déterministe. noise/frameCount stubés
// (pilotent la dérive des YEUX, pas le corps).
//
// Usage : node bench-swim.js                  → compare amoeboid vs flagellar (config call)
//         AMP=0.10,0.18,0.30 node bench-swim.js   → sweep amplitude (amoeboid)
//         ANISO=2,4,8,16     node bench-swim.js   → sweep anisotropie
//         FREQ=0.5,1.0,1.5   node bench-swim.js   → sweep fréquence
//         MODE=flagellar     node bench-swim.js   → fixe le mode des sweeps

global.window = {};
global.noise = () => 0.5;
global.frameCount = 0;

const { CFG, Ensemble } = require('./main.js');

const FRAME_DT = CFG.substeps * CFG.dt;          // s par frame affichée (300·1e-4 = 0.03)
const DIAM = 1.0;                                 // spawnCircle r=0.5 → diamètre 1 wu

// ─── réplique spawnSwimmer (navigateur) — config de nage IDENTIQUE ───
function obsOmega(f) { return 2 * Math.PI * f * CFG.dt; }
function spawnSwimmer(e, cx, cy, o = {}) {
  const mode = o.mode || 'amoeboid', a = o.a !== undefined ? o.a : 0.18;
  const f = o.f !== undefined ? o.f : 1.0, aniso = o.aniso !== undefined ? o.aniso : 4;
  e.spawnCircle(cx, cy, 0.5, 48);
  const p = e.polygons[e.polygons.length - 1];
  p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1;
  p.swim = { mode, a2: a, a3: o.flip ? -a : a, omega: obsOmega(f), k: 1e4,
             kd: 2 * Math.sqrt(1e4), aniso, areaConserve: true, theta0: o.theta0 || 0 };
  p._isSwimmer = true;
  return p;
}

// ─── helpers ───
function centroid(p) { let x = 0, y = 0; for (let i = 0; i < p.n; i++) { x += p.vx[i]; y += p.vy[i]; } return { x: x / p.n, y: y / p.n }; }
function comVel(p) { let x = 0, y = 0; for (let i = 0; i < p.n; i++) { x += p.vvx[i]; y += p.vvy[i]; } return { x: x / p.n, y: y / p.n }; } // vitesse du COM (pouls)
function shapeSnapshot(p) { const c = centroid(p), pts = []; for (let i = 0; i < p.n; i++) pts.push({ x: p.vx[i] - c.x, y: p.vy[i] - c.y }); return { pts, n: p.n }; }
function deformationRMS(start, cur) { // Procrustes : déformation relative après retrait de la rotation
  if (start.n !== cur.n) return 0;
  let num = 0, den = 0, r2 = 0;
  for (let i = 0; i < start.n; i++) { const a = start.pts[i], b = cur.pts[i]; num += a.x * b.y - a.y * b.x; den += a.x * b.x + a.y * b.y; r2 += a.x * a.x + a.y * a.y; }
  const th = Math.atan2(num, den), co = Math.cos(th), si = Math.sin(th); let res2 = 0;
  for (let i = 0; i < start.n; i++) { const a = start.pts[i], b = cur.pts[i]; const rx = co * a.x - si * a.y, ry = si * a.x + co * a.y; res2 += (b.x - rx) ** 2 + (b.y - ry) ** 2; }
  return Math.sqrt(res2 / start.n) / Math.sqrt(r2 / start.n);
}

function tick(e) {
  for (const p of e.polygons) { p.intentX = 0; p.intentY = 0; }
  e.updateWander();
  for (let s = 0; s < CFG.substeps; s++) e.step();
  global.frameCount++;
}

// ─── un run de croisière : settle, puis mesure sur une fenêtre de N strokes ───
function runCruise(cfg) {
  const settle = cfg.settle || 60, measure = cfg.measure || 240;
  const e = new Ensemble();
  const p = spawnSwimmer(e, 0, 0, cfg);
  for (let i = 0; i < settle; i++) tick(e);

  const c0 = centroid(p), shape0 = shapeSnapshot(p);
  let prev = c0, pathLen = 0, halfC = null;
  let defSum = 0, defMax = 0;
  const vseries = [];                                            // vitesse COM/frame → pouls intra-cycle
  for (let i = 0; i < measure; i++) {
    tick(e);
    const c = centroid(p);
    pathLen += Math.hypot(c.x - prev.x, c.y - prev.y); prev = c;
    vseries.push(comVel(p));
    const d = deformationRMS(shape0, shapeSnapshot(p)); defSum += d; if (d > defMax) defMax = d;
    if (i === Math.floor(measure / 2) - 1) halfC = c;            // mi-parcours → stabilité vitesse
  }
  const c1 = centroid(p);
  const dx = c1.x - c0.x, dy = c1.y - c0.y, net = Math.hypot(dx, dy);
  // pouls intra-cycle : projette la vitesse COM/frame sur l'axe d'avance (û) et perpendiculaire (v̂)
  const ux = dx / (net || 1), uy = dy / (net || 1), px = -uy, py = ux;
  const fwd = vseries.map(v => v.x * ux + v.y * uy);             // avance instantanée
  const lat = vseries.map(v => v.x * px + v.y * py);             // dérive latérale instantanée
  const fMean = fwd.reduce((s, v) => s + v, 0) / fwd.length;
  const fStd = Math.sqrt(fwd.reduce((s, v) => s + (v - fMean) ** 2, 0) / fwd.length);
  const fMin = Math.min(...fwd), fMax = Math.max(...fwd);
  const latRMS = Math.sqrt(lat.reduce((s, v) => s + v * v, 0) / lat.length);
  const T = measure * FRAME_DT;
  const speed = (net / DIAM) / T;                                 // diam/s
  const dirDeg = Math.atan2(dy, dx) * 180 / Math.PI;              // swim_dir (θ0=0 attendu : -180°)
  const straight = pathLen > 1e-9 ? net / pathLen : 0;            // 1 = droit ; <1 = zigzag
  // stabilité : vitesse 1re moitié vs 2e moitié
  const v1 = halfC ? (Math.hypot(halfC.x - c0.x, halfC.y - c0.y) / DIAM) / (T / 2) : 0;
  const v2 = halfC ? (Math.hypot(c1.x - halfC.x, c1.y - halfC.y) / DIAM) / (T / 2) : 0;
  return { speed, dirDeg, straight, defMean: defSum / measure, defMax, v1, v2,
           fCoV: fMean !== 0 ? fStd / fMean : 0, fMinR: fMean !== 0 ? fMin / fMean : 0,
           fMaxR: fMean !== 0 ? fMax / fMean : 0, latRMS,
           label: `${cfg.mode || 'amoeboid'} a=${(cfg.a ?? 0.18).toFixed(2)} f=${(cfg.f ?? 1.0).toFixed(1)} aniso=${cfg.aniso ?? 4}` };
}

function fmt(r) {
  const stab = Math.abs(r.v1 - r.v2) / (Math.max(r.v1, r.v2) || 1) < 0.15 ? 'croisière' : `montée v(${r.v1.toFixed(3)}→${r.v2.toFixed(3)})`;
  return `${r.label.padEnd(34)}  U=${r.speed.toFixed(4)} diam/s  | droiture ${(r.straight * 100).toFixed(1)}%  | déform moy ${(r.defMean * 100).toFixed(1)}% (pic ${(r.defMax * 100).toFixed(1)}%)  | dir ${r.dirDeg.toFixed(0)}°  [${stab}]`;
}

function traversal(speed) {
  return [3, 6.7, 10].map(d => `${d} diam → ${speed > 1e-6 ? (d / speed).toFixed(0) : '∞'} s`).join('   |   ');
}

// ─── pilote ───
const t0 = Date.now();
const MODE = process.env.MODE || 'amoeboid';
function sweepList(envName) { return process.env[envName] ? process.env[envName].split(',').map(Number) : null; }

console.log('=== proto-e — banc de NAGE LIBRE ===\n');
console.log(`(FRAME_DT=${FRAME_DT}s, diam=${DIAM}wu, settle 60f + mesure 240f ≈ ${(240 * FRAME_DT).toFixed(1)}s sim/config)\n`);

const amp = sweepList('AMP'), ani = sweepList('ANISO'), frq = sweepList('FREQ');
let results = [];
if (amp) { console.log(`— sweep AMPLITUDE (${MODE}, f=1, aniso=4) —`); results = amp.map(a => runCruise({ mode: MODE, a, f: 1.0, aniso: 4 })); }
else if (ani) { console.log(`— sweep ANISOTROPIE (${MODE}, a=0.18, f=1) —`); results = ani.map(aniso => runCruise({ mode: MODE, a: 0.18, f: 1.0, aniso })); }
else if (frq) { console.log(`— sweep FRÉQUENCE (${MODE}, a=0.18, aniso=4) —`); results = frq.map(f => runCruise({ mode: MODE, a: 0.18, f, aniso: 4 })); }
else { // défaut : amoeboid vs flagellar à la config validée de l'appel
  console.log('— amoeboid vs flagellar @ config appel (a=0.18, f=1.0, aniso=4) —');
  results = [runCruise({ mode: 'amoeboid', a: 0.18, f: 1.0, aniso: 4 }), runCruise({ mode: 'flagellar', a: 0.18, f: 1.0, aniso: 4 })];
}

for (const r of results) {
  console.log('  ' + fmt(r));
  console.log(`      ↳ pouls AVANCE : CoV ${(r.fCoV * 100).toFixed(0)}%  creux ${(r.fMinR * 100).toFixed(0)}%·moy  pic ${(r.fMaxR * 100).toFixed(0)}%·moy   | dérive LATÉRALE RMS ${r.latRMS.toFixed(4)} diam/s`);
}
console.log('\n— temps de traversée (à la vitesse mesurée) —');
for (const r of results) console.log(`  ${r.label.padEnd(34)}  ${traversal(r.speed)}`);
console.log(`\nPerf : ${results.length} run(s) en ${((Date.now() - t0) / 1000).toFixed(1)}s`);
