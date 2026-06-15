// bench-poly.js — banc headless de POLYDISPERSITÉ (sous-objectif 1, brief 06-12).
//
// FIDÉLITÉ PAR CONSTRUCTION : importe le vrai Ensemble de main.js et reproduit la
// scène 9 (colony) à l'identique — spawn hex de spawnColonyHex (1602-1606) + settling
// de draw() (1868-1878 : traction intent = -K·centroïde, K=10 si f<14 sinon 0, 20
// frames), ordre draw() : intent → updateWander() → step()×substeps. Seul ajout : le
// rayon par cellule devient QUENCHED & SEEDÉ PAR INDEX (hash de k, reload-stable),
// au lieu du 0.5 constant.
//
// Les trois questions du gate :
//   (1) FUSION AU SPAWN : des rayons [0.42,0.60] sur la grille hex chevauchent-ils ?
//   (2) COÛT : verts / ms-par-frame vs le baseline monodisperse.
//   (3) STABILITÉ : la mousse settle-t-elle proprement (pas d'explosion, COM stable) ?
//
// Usage : [SPREAD=1.0] [REST=30] [SEED=1] [N=50] [SCN=mono,fixed,prop] node bench-poly.js
//   SPREAD : amplitude du spread de taille. 0 → tout r=0.5 (mono) ; 1 → r∈[0.42,0.60].
//   SCN    : sous-ensemble de scénarios à lancer (défaut les trois).
//            mono  = baseline r=0.5, grille sp=1.0 (= scène 9 actuelle)
//            fixed = poly r∈[0.42,0.60], grille sp=1.0 INCHANGÉE (la question littérale)
//            prop  = poly r∈[0.42,0.60], grille sp=2·r_max (espacée → tangence pire-cas)

global.window = {};
global.noise = () => 0.5;
global.frameCount = 0;

const { CFG, Ensemble } = require('./main.js');

const SPREAD = process.env.SPREAD !== undefined ? Number(process.env.SPREAD) : 1.0;
const REST   = process.env.REST   !== undefined ? Number(process.env.REST)   : 30;
const SEED   = process.env.SEED   !== undefined ? Number(process.env.SEED)    : 1;
const N      = Number(process.env.N) || 50;
const SCN    = (process.env.SCN || 'mono,fixed,prop').split(',').map(s => s.trim());
const SETTLE_FRAMES = Number(process.env.SFRAMES) || 20; // = scène 9 (colonySettle 0..19 → awake) ; SFRAMES pour tester un settling musclé
const SETTLE_PULL   = Number(process.env.SPULL)   || 14; // frames de traction (= scène 9 : K=10 si f<14)
const SETTLE_K      = process.env.SK !== undefined ? Number(process.env.SK) : 10; // force de traction du settling
const FRAME_DT = CFG.substeps * CFG.dt;
const R_LO = 0.42, R_HI = 0.60;      // bornes du brief

// ─── Rayon quenched, seedé par INDEX (reload-stable) ───
// hash entier (finaliseur Murmur3) → [0,1) déterministe par cellule, indépendant de N.
function hashU(k, seed) {
  let h = (Math.imul(k, 0x9E3779B1) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}
function radiusFor(k, spread, seed) {
  const rPoly = R_LO + hashU(k, seed) * (R_HI - R_LO); // ∈[0.42,0.60] à spread=1
  return 0.5 + spread * (rPoly - 0.5);                 // spread=0 → 0.5 exactement
}
function colonyNVerts(r) { return Math.max(12, Math.min(96, Math.round(96 * r))); } // = main.js (verts ∝ rayon)

// ─── Helpers (alignés sur bench-headless.js) ───
function centroid(p) { let cx = 0, cy = 0; for (let i = 0; i < p.n; i++) { cx += p.vx[i]; cy += p.vy[i]; } return { x: cx / p.n, y: cy / p.n }; }
function contactCount(p) { let c = 0; for (let i = 0; i < p.n; i++) if (p.vInContact[i]) c++; return c; }
function maxPosMag(e) { let m = 0; for (const p of e.polygons) for (let i = 0; i < p.n; i++) { const a = Math.abs(p.vx[i]), b = Math.abs(p.vy[i]); if (a > m) m = a; if (b > m) m = b; } return m; }
function anyNaN(e) { for (const p of e.polygons) for (let i = 0; i < p.n; i++) if (!Number.isFinite(p.vx[i]) || !Number.isFinite(p.vy[i])) return true; return false; }
function totalVerts(e) { let v = 0; for (const p of e.polygons) v += p.n; return v; }

// ─── Grille hex (réplique exacte de spawnColonyHex, pas sp paramétrable) ───
function hexPoints(n, sp) {
  const pts = [];
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) { const x = (i + j / 2) * sp, y = j * sp * 0.866; pts.push({ x, y, d: x * x + y * y }); }
  pts.sort((a, b) => a.d - b.d);
  return pts.slice(0, n);
}

// ─── Construction de la colonie ───
function buildColony(mode) {
  const e = new Ensemble();
  const radii = [];
  const spread = mode === 'mono' ? 0 : SPREAD;
  for (let k = 0; k < N; k++) radii.push(radiusFor(k, spread, SEED));
  const rMax = Math.max(...radii);
  // sp : 'fixed' garde la grille existante (1.0) ; 'prop' l'espace pour que même deux
  // voisines r_max restent tangentes (gap 0, comme le mono r=0.5 sp=1.0).
  const sp = mode === 'prop' ? 2 * rMax + 0.1 : 1.0; // 'prop' = formule shippée (gap 0.1 pire-paire) ; 'fixed' = l'ancienne grille buggée (sp=1.0, recouvrement)
  const pts = hexPoints(N, sp);
  for (let k = 0; k < N; k++) {
    e.spawnCircle(pts[k].x, pts[k].y, radii[k], colonyNVerts(radii[k]));
    const p = e.polygons[k]; p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; // = spawnColonyHex
  }
  return { e, radii, sp, pts, rMax };
}

// gap minimal entre membranes AU SPAWN (géométrique, avant toute physique).
// <0 = chevauchement = candidat fusion. Sur toutes les paires (N² trivial).
function spawnGapStats(pts, radii) {
  let minGap = Infinity, nOverlap = 0, worst = null;
  for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
    const d = Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
    const gap = d - radii[a] - radii[b];
    if (gap < minGap) { minGap = gap; worst = [a, b, radii[a], radii[b], d]; }
    if (gap < -5e-3) nOverlap++; // chevauchement RÉEL (>0.5% du rayon), pas le bruit flottant des paires tangentes
  }
  return { minGap, nOverlap, worst };
}

// tick fidèle : MÊME ordre que draw() (intent → updateWander → step×substeps).
function tick(e, K) {
  for (const p of e.polygons) { const c = centroid(p); p.intentX = -K * c.x; p.intentY = -K * c.y; }
  e.updateWander();
  for (let s = 0; s < CFG.substeps; s++) e.step();
  global.frameCount++;
}

function run(mode) {
  const { e, radii, sp, pts, rMax } = buildColony(mode);
  const gap = spawnGapStats(pts, radii);
  const com0 = (() => { let x = 0, y = 0; for (const p of e.polygons) { const c = centroid(p); x += c.x; y += c.y; } return { x: x / e.polygons.length, y: y / e.polygons.length }; })();
  const area0 = e.polygons.map(p => Math.abs(p.area()));

  // Run : 20 frames de settling (traction décroissante) puis REST frames au repos.
  const t0 = Date.now();
  let exploded = false, explodeFrame = -1, maxSpeedSeen = 0, maxPos = maxPosMag(e);
  let prevC = e.polygons.map(centroid);
  const totalFrames = SETTLE_FRAMES + REST;
  const speedHist = []; // vitesse max par frame → vitesse de queue (= au repos ?)
  for (let f = 0; f < totalFrames; f++) {
    const K = f < SETTLE_PULL ? SETTLE_K : 0;
    tick(e, K);
    // métriques de stabilité par frame
    const curC = e.polygons.map(centroid);
    let frameMaxSpeed = 0;
    for (let i = 0; i < curC.length; i++) { const d = Math.hypot(curC[i].x - prevC[i].x, curC[i].y - prevC[i].y) / FRAME_DT; if (d > frameMaxSpeed) frameMaxSpeed = d; }
    prevC = curC;
    speedHist.push(frameMaxSpeed);
    if (frameMaxSpeed > maxSpeedSeen) maxSpeedSeen = frameMaxSpeed;
    const mp = maxPosMag(e); if (mp > maxPos) maxPos = mp;
    if (!exploded && (anyNaN(e) || mp > 20)) { exploded = true; explodeFrame = f; break; }
  }
  const tail = speedHist.slice(-Math.min(5, speedHist.length));
  const tailSpeed = tail.reduce((s, v) => s + v, 0) / tail.length; // vmax moyen des 5 dernières frames → 0 = au repos
  const wall = Date.now() - t0;
  const framesRun = exploded ? explodeFrame + 1 : totalFrames;

  // État final
  const nan = anyNaN(e);
  const cells = e.polygons;
  const areaF = cells.map(p => Math.abs(p.area()));
  const areaRatio = areaF.map((a, i) => a / (Math.PI * radii[i] * radii[i])); // aire / aire-disque idéale
  const contacts = cells.map(contactCount);
  const comF = (() => { let x = 0, y = 0; for (const p of cells) { const c = centroid(p); x += c.x; y += c.y; } return { x: x / cells.length, y: y / cells.length }; })();
  const comDrift = Math.hypot(comF.x - com0.x, comF.y - com0.y);

  // footprint (bbox) + densité de packing
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  const cc = cells.map(centroid);
  for (const c of cc) { if (c.x < xmin) xmin = c.x; if (c.x > xmax) xmax = c.x; if (c.y < ymin) ymin = c.y; if (c.y > ymax) ymax = c.y; }
  const footprint = (xmax - xmin) * (ymax - ymin);
  const cellArea = areaF.reduce((s, a) => s + a, 0);

  // min distance inter-centroïdes (fusion → deux centroïdes collés)
  let minCC = Infinity;
  for (let a = 0; a < cc.length; a++) for (let b = a + 1; b < cc.length; b++) { const d = Math.hypot(cc[a].x - cc[b].x, cc[a].y - cc[b].y); if (d < minCC) minCC = d; }

  const mean = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;

  // DIAGNOSTIC d'isolement : les cellules à 0 contact sont-elles PETITES (budget d'adhésion) et
  // PÉRIPHÉRIQUES (sur-espacement par r_max) ? → discrimine artefact-de-spawn vs limite réelle.
  const dist = i => Math.hypot(cc[i].x - comF.x, cc[i].y - comF.y);
  const iso = cells.map((_, i) => i).filter(i => contacts[i] === 0);
  const bonded = cells.map((_, i) => i).filter(i => contacts[i] > 0);
  const isoMeanR = mean(iso.map(i => radii[i])), isoMeanDist = mean(iso.map(dist));
  const bondedMeanR = mean(bonded.map(i => radii[i])), allMeanDist = mean(cells.map((_, i) => dist(i)));

  return {
    mode, sp, rMax, radii,
    isoCount: iso.length, isoMeanR, isoMeanDist, bondedMeanR, allMeanDist,
    spawnMinGap: gap.minGap, spawnOverlap: gap.nOverlap, spawnWorst: gap.worst,
    exploded, explodeFrame, framesRun, nan, maxPos, maxSpeed: maxSpeedSeen, tailSpeed,
    areaRatioMin: Math.min(...areaRatio), areaRatioMean: mean(areaRatio), areaRatioMax: Math.max(...areaRatio),
    contactsMean: mean(contacts), contactsMin: Math.min(...contacts), contactsMax: Math.max(...contacts),
    comDrift, footprint, cellArea, packing: cellArea / footprint, minCC,
    totalVerts: totalVerts(e), minCellVerts: Math.min(...cells.map(p => p.n)),
    wall, msPerFrame: wall / framesRun,
  };
}

// ─── Rapport ───
const f3 = v => (v >= 0 ? '+' : '') + v.toFixed(3);
console.log('=== proto-e — banc POLYDISPERSITÉ (sous-objectif 1) ===\n');
console.log(`Config : SPREAD=${SPREAD}  SEED=${SEED}  N=${N}  REST=${REST}  substeps=${CFG.substeps}  bornes r∈[${R_LO},${R_HI}]`);
console.log(`Frames : ${SETTLE_FRAMES} settling + ${REST} repos = ${SETTLE_FRAMES + REST}/scénario\n`);

const results = {};
for (const mode of SCN) {
  process.stdout.write(`… run ${mode} `);
  const r = run(mode);
  results[mode] = r;
  console.log(`(${r.wall} ms${r.exploded ? ` — EXPLOSE frame ${r.explodeFrame}` : ''})`);
}

console.log('\n— Distribution des rayons (quenched, seedé par index) —');
for (const mode of SCN) {
  const r = results[mode];
  const rs = r.radii.slice().sort((a, b) => a - b);
  console.log(`  ${mode.padEnd(6)} : r∈[${rs[0].toFixed(3)}, ${rs[rs.length - 1].toFixed(3)}]  médian ${rs[Math.floor(rs.length / 2)].toFixed(3)}  | cell#7 r=${r.radii[7].toFixed(3)} (reload-stable)`);
}

console.log('\n— (1) FUSION AU SPAWN (géométrique, avant physique) —');
console.log('  scénario | sp     | gap min membranes | paires en chevauchement');
for (const mode of SCN) {
  const r = results[mode];
  const w = r.spawnWorst;
  console.log(`  ${mode.padEnd(8)} | ${r.sp.toFixed(3)}  | ${f3(r.spawnMinGap).padStart(7)} wu        | ${r.spawnOverlap}${w && r.spawnMinGap < 0 ? `  (pire : #${w[0]}r${w[2].toFixed(2)}↔#${w[1]}r${w[3].toFixed(2)} d=${w[4].toFixed(2)})` : ''}`);
}

console.log('\n— (3) STABILITÉ (après settling + repos) —');
console.log('  scénario | explose | NaN | maxPos | vmax pic | v queue (repos) | aire/idéal (min/moy/max) | COM drift | min Δcentroïdes');
for (const mode of SCN) {
  const r = results[mode];
  console.log(`  ${mode.padEnd(8)} | ${(r.exploded ? `OUI f${r.explodeFrame}` : 'non').padEnd(7)} | ${(r.nan ? 'OUI' : 'non').padEnd(3)} | ${r.maxPos.toFixed(2).padStart(6)} | ${r.maxSpeed.toFixed(2).padStart(7)} | ${r.tailSpeed.toFixed(3).padStart(9)}       | ${r.areaRatioMin.toFixed(2)}/${r.areaRatioMean.toFixed(2)}/${r.areaRatioMax.toFixed(2)}        | ${r.comDrift.toFixed(4)}   | ${r.minCC.toFixed(3)}`);
}

console.log('\n— (2) COÛT + PACKING FINAL —');
console.log('  scénario | verts | ms/frame | footprint | aire cellules | packing (aire/footprint) | contacts/cell (min/moy/max)');
for (const mode of SCN) {
  const r = results[mode];
  console.log(`  ${mode.padEnd(8)} | ${String(r.totalVerts).padStart(5)} (min/cell ${r.minCellVerts}) | ${r.msPerFrame.toFixed(0).padStart(7)}  | ${r.footprint.toFixed(2).padStart(6)}    | ${r.cellArea.toFixed(2).padStart(6)}        | ${r.packing.toFixed(3)}  | ${r.contactsMin}/${r.contactsMean.toFixed(1)}/${r.contactsMax}`);
}

console.log('\n— DIAGNOSTIC ISOLEMENT (cellules à 0 contact : petites ? périphériques ?) —');
console.log('  scénario | isolées | r moy isolées | r moy bondées | dist-centre isolées vs moyenne');
for (const mode of SCN) {
  const r = results[mode];
  console.log(`  ${mode.padEnd(8)} | ${String(r.isoCount).padStart(2)}/${N}   | ${r.isoMeanR.toFixed(3)}        | ${r.bondedMeanR.toFixed(3)}        | ${r.isoMeanDist.toFixed(2)} vs ${r.allMeanDist.toFixed(2)}  ${r.isoCount ? (r.isoMeanR < r.bondedMeanR * 0.85 ? '→ PETITES' : '') + (r.isoMeanDist > r.allMeanDist * 1.15 ? ' +PÉRIPHÉRIQUES' : '') : ''}`);
}

// Verdict densité : le packing final dépend-il de la grille de spawn ? (hypothèse : settling re-tasse)
if (results.mono && results.fixed && results.prop && !results.fixed.exploded && !results.prop.exploded) {
  const dPack = Math.abs(results.fixed.packing - results.prop.packing) / results.mono.packing * 100;
  console.log(`\n  → fixed vs prop : packing final diffère de ${dPack.toFixed(1)}% (hypothèse : settling découple grille-de-spawn et densité-finale)`);
}
if (results.mono && results.prop && !results.prop.exploded) {
  const dPackM = (results.prop.packing - results.mono.packing) / results.mono.packing * 100;
  const dCost = (results.prop.msPerFrame - results.mono.msPerFrame) / results.mono.msPerFrame * 100;
  console.log(`  → prop vs mono  : packing ${dPackM >= 0 ? '+' : ''}${dPackM.toFixed(1)}%, coût ${dCost >= 0 ? '+' : ''}${dCost.toFixed(1)}% (le surcoût de la polydispersité)`);
}
