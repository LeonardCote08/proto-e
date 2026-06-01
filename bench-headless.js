// bench-headless.js — banc de test headless de proto-e (Node, sans p5/rendu).
//
// FIDÉLITÉ PAR CONSTRUCTION : importe le vrai Ensemble de main.js, appelle dans le MÊME
// ordre que draw() : (input→intent) → updateWander() → step()×substeps. L'intent passe
// par le MÊME champ que le clavier (poly.intentX/intentY). Seul écart : noise/frameCount
// stubés (pilotent la dérive des YEUX, pas le corps). Physique du corps identique.
//
// Usage : SCENARIO=singleB|floor|corridor  [LOCAL=1] [VREF=x] [DAMPVREF=x] \
//         node bench-headless.js [Ftan] [pushFrames]
//   SCENARIO singleB : B épinglée à droite, A poussée +y le long du flanc (B0, a un PÔLE)
//            floor    : rangée épinglée dessous, A poussée +x sur la surface (pas de pôle)
//            corridor : deux rangées épinglées, A poussée +x dans le canal (confinée)
//   LOCAL=1  mécanisme 2 (traction localisée aux verts de contact)
//   VREF     B2 force-vitesse : intent ×= 1/(1+v/VREF)
//   DAMPVREF B2 amorti conditionnel : cv ×= 1/(1+v/DAMPVREF)

global.window = {};
global.noise = () => 0.5;
global.frameCount = 0;

const { CFG, Ensemble } = require('./main.js');

if (process.env.LOCAL === '1') CFG.intentLocalized = true;
if (process.env.VREF)     CFG.intentVRef = Number(process.env.VREF);
if (process.env.DAMPVREF) CFG.dampVRef   = Number(process.env.DAMPVREF);
if (process.env.LOCK === '1') CFG.lockRotation = true;
const cfgLabel = `mech=${CFG.intentLocalized ? 2 : 1} intentVRef=${CFG.intentVRef} dampVRef=${CFG.dampVRef} lock=${CFG.lockRotation ? 'ON' : 'off'}`;

const SCENARIO   = process.env.SCENARIO || 'singleB';
const Ftan       = Number(process.argv[2]) || 30;
const pushFrames = Number(process.argv[3]) || 50;
const settleFrames = 20;
const FRAME_DT = CFG.substeps * CFG.dt;

// ─── Helpers ───
function centroid(poly) {
  let cx = 0, cy = 0;
  for (let i = 0; i < poly.n; i++) { cx += poly.vx[i]; cy += poly.vy[i]; }
  return { x: cx / poly.n, y: cy / poly.n };
}
function contactCount(poly) { let c = 0; for (let i = 0; i < poly.n; i++) if (poly.vInContact[i]) c++; return c; }
function shapeSnapshot(poly) {
  const c = centroid(poly); const pts = [];
  for (let i = 0; i < poly.n; i++) pts.push({ x: poly.vx[i] - c.x, y: poly.vy[i] - c.y });
  return { pts, n: poly.n };
}
function deformationRMS(start, cur) {
  if (start.n !== cur.n) return null;
  let num = 0, den = 0, r2 = 0;
  for (let i = 0; i < start.n; i++) {
    const a = start.pts[i], b = cur.pts[i];
    num += a.x * b.y - a.y * b.x; den += a.x * b.x + a.y * b.y; r2 += a.x * a.x + a.y * a.y;
  }
  const theta = Math.atan2(num, den), co = Math.cos(theta), si = Math.sin(theta);
  let res2 = 0;
  for (let i = 0; i < start.n; i++) {
    const a = start.pts[i], b = cur.pts[i];
    const rx = co * a.x - si * a.y, ry = si * a.x + co * a.y;
    res2 += (b.x - rx) ** 2 + (b.y - ry) ** 2;
  }
  return { rotDeg: theta * 180 / Math.PI, rmsRel: Math.sqrt(res2 / start.n) / Math.sqrt(r2 / start.n) };
}

// tick fidèle : MÊME ordre que draw().
function tick(e, intents) {
  for (const poly of e.polygons) { poly.intentX = 0; poly.intentY = 0; }
  for (const [idx, fx, fy] of intents) { e.polygons[idx].intentX = fx; e.polygons[idx].intentY = fy; }
  e.updateWander();
  for (let s = 0; s < CFG.substeps; s++) e.step();
  global.frameCount++;
}

// ─── Scénarios ───  retourne { A, push:{x,y}, walls:[indices épinglés], label }
const e = new Ensemble();
function homogenize() { for (const p of e.polygons) { p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; } }
function pinAllExcept(aIdx) {
  for (let i = 0; i < e.polygons.length; i++) {
    if (i === aIdx) continue;
    const c = centroid(e.polygons[i]);
    e.polygons[i].pinned = true; e.polygons[i].pinX = c.x; e.polygons[i].pinY = c.y;
  }
}
function row(y, x0, x1, dx) { for (let x = x0; x <= x1 + 1e-9; x += dx) e.spawnCircle(x, y, 0.5, 48); }

let A, push, label;
if (SCENARIO === 'floor') {
  e.spawnCircle(-1.6, 0, 0.5, 48);   // A (0), posée au-dessus de la surface
  row(-1.0, -2.5, 3.0, 0.9);          // rangée-sol épinglée (overlap léger → surface bosselée)
  homogenize(); pinAllExcept(0);
  A = e.polygons[0]; push = { x: 1, y: 0 }; label = 'floor (surface bosselée, sans pôle)';
} else if (SCENARIO === 'corridor') {
  // Amas COMPLIANT : corridor dont seules les EXTRÉMITÉS sont ancrées (épingles), le MILIEU
  // est libre — bracé uniquement par adhésion à ses voisines. Le scaffold cède/se conforme
  // localement sous A puis revient (conformance transitoire du brief). RIGID=1 → tout épinglé.
  e.spawnCircle(-2.0, 0, 0.5, 48);   // A (0) dans le canal
  row(-1.02, -3.0, 3.0, 0.95);        // sol
  row( 1.02, -3.0, 3.0, 0.95);        // plafond → canal hauteur ~1.04
  homogenize();
  const RIGID = process.env.RIGID === '1';
  for (let i = 1; i < e.polygons.length; i++) {
    const c = centroid(e.polygons[i]);
    if (RIGID || Math.abs(c.x) >= 2.3) {            // extrémités ancrées ; milieu libre si compliant
      e.polygons[i].pinned = true; e.polygons[i].pinX = c.x; e.polygons[i].pinY = c.y;
    }
  }
  A = e.polygons[0]; push = { x: 1, y: 0 };
  label = `corridor ${RIGID ? 'RIGIDE (tout épinglé)' : 'COMPLIANT (milieu libre, bouts ancrés)'}`;
} else if (SCENARIO === 'trimer') {
  // Reproduction du test visuel de Léonard : 2 créatures épinglées formant un CREUX,
  // A nichée dedans, poussée latéralement pour en sortir. Méca 1 par défaut (= navigateur).
  e.spawnCircle(0, 0.87, 0.5, 48);   // A (0), nichée dans le creux des deux autres
  e.spawnCircle(-0.52, 0, 0.5, 48);  // épinglée gauche
  e.spawnCircle( 0.52, 0, 0.5, 48);  // épinglée droite
  homogenize(); pinAllExcept(0);
  A = e.polygons[0]; push = { x: 1, y: 0 };  // pousse vers la droite (tenter de sortir du creux)
  label = 'trimer (A dans le creux de 2 épinglées, poussée latérale)';
} else { // singleB — B convexe, rayon BR paramétrable (test de l'hypothèse du pôle)
  const BR = Number(process.env.BR) || 0.5;
  e.spawnCircle(-0.51, 0, 0.5, 48);                              // A (0), rayon 0.5
  e.spawnCircle(BR, 0, BR, Math.max(48, Math.round(96 * BR)));   // B (1), rayon BR, contact à x≈0
  homogenize(); pinAllExcept(0);
  A = e.polygons[0]; push = { x: 0, y: 1 };
  label = `singleB (B rayon ${BR} → flanc ${BR >= 1.5 ? 'plat' : 'courbe'}, pôle à ~y=${BR.toFixed(1)})`;
}
const perp = { x: -push.y, y: push.x };

// ─── Run ───
const t0 = Date.now();
for (let f = 0; f < settleFrames; f++) tick(e, []);

const cA0 = centroid(A), shape0 = shapeSnapshot(A), n0 = A.n, cc0 = contactCount(A);
// Snapshot scaffold (créatures i>=1) pour mesurer conformance (parois libres) + dérive (toutes).
const wall0 = [];
for (let i = 1; i < e.polygons.length; i++) wall0.push({ idx: i, pinned: !!e.polygons[i].pinned, c: centroid(e.polygons[i]) });

const traj = [];
let prev = cA0, detachFrame = -1, zeroStreak = 0, leadSum = 0, leadFrames = 0, f = 0;
for (; f < pushFrames; f++) {
  tick(e, [[0, Ftan * push.x, Ftan * push.y]]);
  const c = centroid(A), cc = contactCount(A);
  const mvx = c.x - prev.x, mvy = c.y - prev.y, mmag = Math.hypot(mvx, mvy);
  if (cc > 0 && mmag > 1e-6) {
    let px = 0, py = 0, k = 0;
    for (let i = 0; i < A.n; i++) if (A.vInContact[i]) { px += A.vx[i]; py += A.vy[i]; k++; }
    px = px / k - c.x; py = py / k - c.y;
    leadSum += (px * mvx + py * mvy) / mmag; leadFrames++;
  }
  const along = (c.x - cA0.x) * push.x + (c.y - cA0.y) * push.y;
  traj.push({ f, along, perp: (c.x - cA0.x) * perp.x + (c.y - cA0.y) * perp.y, cc, speed: mmag / FRAME_DT });
  prev = c;
  if (cc === 0) { zeroStreak++; if (zeroStreak >= 3 && detachFrame < 0) detachFrame = f - 2; } else zeroStreak = 0;
}

const cAend = centroid(A);
const along = (cAend.x - cA0.x) * push.x + (cAend.y - cA0.y) * push.y;
const perpD = (cAend.x - cA0.x) * perp.x + (cAend.y - cA0.y) * perp.y;
const deform = deformationRMS(shape0, shapeSnapshot(A));
const meanLead = leadFrames > 0 ? leadSum / leadFrames : 0;

// Conformance = déplacement moyen des parois LIBRES (le scaffold cède sous A).
// Dérive amas = déplacement moyen de TOUTES les parois (le blob entier bouge-t-il ?).
let confSum = 0, confN = 0, driftSum = 0;
for (const w of wall0) {
  const c = centroid(e.polygons[w.idx]);
  const d = Math.hypot(c.x - w.c.x, c.y - w.c.y);
  driftSum += d;
  if (!w.pinned) { confSum += d; confN++; }
}
const conformance = confN > 0 ? confSum / confN : 0;
const amasDrift = wall0.length > 0 ? driftSum / wall0.length : 0;

// Diagnostic régime : cruise (vitesse plateau >0), cale (vitesse→0), échappée (décroche).
const last10 = traj.slice(-10);
const vEnd = last10.reduce((s, t) => s + t.speed, 0) / last10.length;
const vMax = Math.max(...traj.map(t => t.speed));
let regime;
if (detachFrame >= 0) regime = `ÉCHAPPÉE (décroche frame ${detachFrame})`;
else if (vEnd < 0.1 * vMax && vEnd < 0.3) regime = `CALE (v_fin=${vEnd.toFixed(2)} ≈ 0, vs v_max=${vMax.toFixed(2)})`;
else regime = `CRUISE (v_fin=${vEnd.toFixed(2)} soutenue, v_max=${vMax.toFixed(2)})`;

// ─── Rapport ───
const f2 = (v) => v.toFixed(4);
console.log('=== proto-e — banc headless ===\n');
console.log(`Scénario : ${label}`);
console.log(`Config   : ${cfgLabel}  | Ftan=${Ftan}, push (${push.x},${push.y}), ${e.polygons.length} polys`);
console.log(`Perf     : ${(settleFrames + f) * CFG.substeps} steps en ${elapsedStr()}\n`);
console.log(`contact post-settle : ${cc0}/${n0} verts`);
console.log(`>>> RÉGIME : ${regime}`);
console.log(`    progrès (le long de la poussée) : ${f2(along)} wu   |   dérive perpendiculaire : ${f2(perpD)} wu`);
console.log(`    hale (avance patch contact) : ${meanLead >= 0 ? '+' : ''}${meanLead.toFixed(4)} wu  [${leadFrames}f contact]  (signe robuste, pas magnitude)`);
if (deform) console.log(`    rotation A : ${deform.rotDeg.toFixed(1)}°  |  déformation : ${(deform.rmsRel * 100).toFixed(2)}%`);
if (wall0.some(w => !w.pinned)) console.log(`    conformance (parois LIBRES bougent) : ${conformance.toFixed(4)} wu  |  dérive amas (toutes) : ${amasDrift.toFixed(4)} wu`);
console.log('\n— Trajectoire —');
console.log('  frame | progrès |  dérive | contact | vitesse');
for (const t of traj) if (t.f % 5 === 0 || t.f === traj.length - 1)
  console.log(`   ${String(t.f).padStart(3)}  | ${f2(t.along).padStart(7)} | ${f2(t.perp).padStart(7)} |  ${String(t.cc).padStart(2)}/${A.n} | ${t.speed.toFixed(2)}`);

function elapsedStr() { return (Date.now() - t0) + ' ms'; }
