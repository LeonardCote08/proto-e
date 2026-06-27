// bench-wedge.js — BANC 1 du "wedge", ÉTAPE 1 : générer un tissu confluent AMORPHE.
//
// CONTEXTE. Le banc 1 doit mesurer le déblocage (unjamming) d'un tissu confluent via le
// taux de transitions T1 vs le shape index. La critique adversariale a
// prouvé au banc que la recette naïve (hex + polydispersité modérée + settling-pull) reste
// un CRISTAL (ψ6≈0.977 ; seuil amorphe visé <0.7) — sous cisaillement un cristal glisse par
// plans et le "taux T1" mesure une structure cristalline, pas un déblocage. PRÉREQUIS
// BLOQUANT : savoir générer un tissu AMORPHE (ψ6<0.7) ET confluent (coordNum stable ~5-6).
// Cette étape compare plusieurs générateurs et mesure ψ6 — rien d'autre. Pas de cisaillement
// ni de T1 tant que ce gate n'est pas franchi.
//
// FIDÉLITÉ PAR CONSTRUCTION : importe le vrai Ensemble de main.js (comme bench-poly.js).
//
// Usage : [N=37] [SEED=1] [SPREAD=0.5] [SETTLE=20] [METHODS=hexpull,jitter,random,gasmelt] node bench-wedge.js

global.window = {};
global.noise = () => 0.5;
global.frameCount = 0;

const { CFG, Ensemble } = require('./main.js');
if (process.env.C !== undefined) CFG.C = Number(process.env.C); // cadran de déblocage (circularity index ; C↓ → p0↑ → fluidifie)
if (process.env.MU !== undefined) CFG.mu = Number(process.env.MU); // friction de Coulomb (traction tangentielle pour la nage-en-contact)

const N       = Number(process.env.N) || 37;
const SEED    = Number(process.env.SEED) || 1;
const SPREAD  = process.env.SPREAD !== undefined ? Number(process.env.SPREAD) : 0.5;
const SETTLE  = Number(process.env.SETTLE) || 20;
const METHODS = (process.env.METHODS || 'hexpull,jitter,random,gasmelt').split(',').map(s => s.trim());
const R_LO = 0.42, R_HI = 0.60;
const FRAME_DT = CFG.substeps * CFG.dt;

// ─── PRNG seedé (positions / kicks ; Math.random de main.js est render-only/neutralisé) ───
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ─── Rayon quenched, seedé par index (= bench-poly.js / main.js colonyRadius) ───
function hashU(k, seed) {
  let h = (Math.imul(k, 0x9E3779B1) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function radiusFor(k, spread, seed) { const rP = R_LO + hashU(k, seed) * (R_HI - R_LO); return 0.5 + spread * (rP - 0.5); }
function nVertsFor(r) { return Math.max(12, Math.min(96, Math.round(96 * r))); } // = main.js colonyNVerts
function radiiArr(n, spread, seed) { const a = []; for (let k = 0; k < n; k++) a.push(radiusFor(k, spread, seed)); return a; }

// ─── Helpers géométriques (module-privés dans main.js → ré-implémentés à l'identique) ───
function pointEdgeDist2(r0x, r0y, r1x, r1y, r2x, r2y) {
  const ax = r2x - r1x, ay = r2y - r1y, bx = r0x - r1x, by = r0y - r1y;
  const d = ax * ax + ay * ay;
  if (d < 1e-12) return { dist2: bx * bx + by * by, xi: 0 };
  const xi = (bx * ax + by * ay) / d, xit = Math.max(0, Math.min(1, xi));
  const drx = bx - xit * ax, dry = by - xit * ay;
  return { dist2: drx * drx + dry * dry, xi };
}
const polyCircularity = p => { const per = p.perimeter(); return per * per / (4 * Math.PI * Math.abs(p.area())); }; // circularité, identique à main.js
const shapeIndex = p => Math.sqrt(4 * Math.PI * polyCircularity(p));                                                // p0 = per/√A
const centroid = p => { let x = 0, y = 0; for (let i = 0; i < p.n; i++) { x += p.vx[i]; y += p.vy[i]; } return { x: x / p.n, y: y / p.n }; };

// ─── neighbors(e) : adjacence poly↔poly, clone FIDÈLE du scan de computeInteractions()
//     de main.js, SANS forces. buildBoxes() frais, même pick des 2 arêtes, même
//     prédicat xi<=1 && dist2<drmax². Champs vérifiés : boxes(Map), x0/y0/bs/Ny, entry {p,i}. ───
function neighbors(e) {
  e.buildBoxes();
  const drmax2 = e.drmax * e.drmax;
  const nbr = new Map();
  const add = (a, b) => { if (!nbr.has(a)) nbr.set(a, new Set()); nbr.get(a).add(b); };
  for (let p = 0; p < e.polygons.length; p++) {
    const poly = e.polygons[p], n = poly.n;
    for (let i = n - 1, k = i - 1, j = 0; j < n; k = i, i = j++) {  // i porte les arêtes (k,i) et (i,j)
      const bx = Math.floor((poly.vx[i] - e.x0) / e.bs) + 1;
      const by = Math.floor((poly.vy[i] - e.y0) / e.bs) + 1;
      for (let dbx = -1; dbx <= 1; dbx++) for (let dby = -1; dby <= 1; dby++) {
        const cell = e.boxes.get((bx + dbx) * e.Ny + (by + dby));
        if (!cell) continue;
        for (const entry of cell) {
          const p0 = entry.p; if (p0 === p) continue;        // skip tout self (inter-poly seulement)
          const po = e.polygons[p0], v0x = po.vx[entry.i], v0y = po.vy[entry.i];
          const d0 = pointEdgeDist2(v0x, v0y, poly.vx[i], poly.vy[i], poly.vx[k], poly.vy[k]);
          const d1 = pointEdgeDist2(v0x, v0y, poly.vx[i], poly.vy[i], poly.vx[j], poly.vy[j]);
          const dd = d0.dist2 > d1.dist2 ? d1 : d0;
          if (dd.xi > 1 || dd.dist2 >= drmax2) continue;     // EXACT prédicat de interaction()
          add(p, p0); add(p0, p);
        }
      }
    }
  }
  return nbr;
}

// ─── ψ6 : ordre orientationnel hexatique. Cristal → ≈1 ; amorphe (verre) → <0.7. ───
function psi6(neigh, cents, bulkSet) {
  let sum = 0, cnt = 0;
  for (const i of bulkSet) {
    const nb = neigh.get(i); if (!nb || nb.size === 0) continue;
    let re = 0, im = 0;
    for (const j of nb) { const th = Math.atan2(cents[j].y - cents[i].y, cents[j].x - cents[i].x); re += Math.cos(6 * th); im += Math.sin(6 * th); }
    sum += Math.hypot(re, im) / nb.size; cnt++;
  }
  return cnt ? sum / cnt : 0;
}
function bulkOf(neigh, n, exclude) { const b = new Set(); for (let i = 0; i < n; i++) { if (exclude && exclude.has(i)) continue; const s = neigh.get(i); if (s && s.size >= 5) b.add(i); } return b; }
function coordNum(neigh, bulkSet) { let s = 0; for (const i of bulkSet) s += (neigh.get(i) ? neigh.get(i).size : 0); return bulkSet.size ? s / bulkSet.size : 0; }

// ─── Stabilité ───
function maxPosMag(e) { let m = 0; for (const p of e.polygons) for (let i = 0; i < p.n; i++) { const a = Math.abs(p.vx[i]), b = Math.abs(p.vy[i]); if (a > m) m = a; if (b > m) m = b; } return m; }
function anyNaN(e) { for (const p of e.polygons) for (let i = 0; i < p.n; i++) if (!Number.isFinite(p.vx[i]) || !Number.isFinite(p.vy[i])) return true; return false; }

// ─── Tick fidèle (ordre draw()) : intent → updateWander() UNE fois → step()×substeps ───
function tick(e, K) {
  for (const p of e.polygons) { const c = centroid(p); p.intentX = -K * c.x; p.intentY = -K * c.y; }
  e.updateWander();
  for (let s = 0; s < CFG.substeps; s++) e.step();
  global.frameCount++;
}

function spawnAll(e, pts, radii) {
  for (let k = 0; k < pts.length; k++) {
    e.spawnCircle(pts[k].x, pts[k].y, radii[k], nVertsFor(radii[k]));
    const p = e.polygons[k]; p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; // tissu uniforme (= spawnColonyHex)
  }
}
function hexPts(n, pitch) {
  const pts = [];
  for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) { const x = (i + j / 2) * pitch, y = j * pitch * 0.866; pts.push({ x, y, d: x * x + y * y }); }
  pts.sort((a, b) => a.d - b.d);
  return pts.slice(0, n);
}
function spawnMinGap(pts, radii) {
  let m = Infinity;
  for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
    const g = Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y) - radii[a] - radii[b];
    if (g < m) m = g;
  }
  return m;
}

// ─── GÉNÉRATEURS (chacun → {e, radii, pts, spawnGap}) ───

// M0 hexpull : hex serré + settling-pull. Le TÉMOIN cristallin (ψ6 attendu ≈0.98).
function genHexPull(n, spread, seed) {
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii);
  const pts = hexPts(n, 2 * rMax + 0.02);
  const e = new Ensemble(); spawnAll(e, pts, radii);
  for (let f = 0; f < SETTLE; f++) tick(e, f < 12 ? 8 : 0);
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii) };
}

// M1 jitter : hex + perturbation forte des positions + settle. (Critique : devrait re-cristalliser.)
function genJitter(n, spread, seed) {
  const rng = mulberry32((seed * 0x9E3779B1) >>> 0);
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii), pitch = 2 * rMax + 0.02;
  const pts = hexPts(n, pitch);
  for (const pt of pts) { pt.x += (rng() * 2 - 1) * 0.30 * pitch; pt.y += (rng() * 2 - 1) * 0.30 * pitch; }
  const e = new Ensemble(); spawnAll(e, pts, radii);
  for (let f = 0; f < SETTLE; f++) tick(e, f < 12 ? 8 : 0);
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii) };
}

// M2 random : positions aléatoires AVEC rejet d'overlap (jamais de chevauchement au spawn)
//    dans un disque lâche, puis settling-pull qui compacte à confluence. Amorphe par construction.
function genRandom(n, spread, seed) {
  const rng = mulberry32((seed * 0x85EBCA6B) >>> 0);
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii);
  let R = rMax * Math.sqrt(n / 0.45);
  const pts = []; let placed = 0;
  while (placed < n) {
    let ok = false, attempt = 0;
    while (!ok && attempt < 4000) {
      attempt++;
      const a = rng() * 2 * Math.PI, rr = Math.sqrt(rng()) * R, x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      ok = true;
      for (let m = 0; m < pts.length; m++) if (Math.hypot(x - pts[m].x, y - pts[m].y) < radii[placed] + radii[m] + 0.02) { ok = false; break; }
      if (ok) pts.push({ x, y });
    }
    if (pts.length > placed) placed++; else R *= 1.08;
  }
  const e = new Ensemble(); spawnAll(e, pts, radii);
  for (let f = 0; f < SETTLE + 8; f++) tick(e, f < 18 ? 8 : 0); // un peu plus long : part dilué
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii) };
}

// M3 gasmelt : hex serré → FOND le cristal (adhésion OFF + kick de vitesses → gaz désordonné)
//    → re-cohère (adhésion ON) + settle. Recuit/trempe : la voie physique d'un verre.
function genGasMelt(n, spread, seed) {
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii);
  const pts = hexPts(n, 2 * rMax + 0.02);
  const e = new Ensemble(); spawnAll(e, pts, radii);
  const rng = mulberry32((seed * 0xC2B2AE35) >>> 0);
  const khSave = CFG.kh;
  CFG.kh = 0;                                   // FONDRE : pas d'adhésion → gaz répulsif
  for (const p of e.polygons) { const vx = (rng() * 2 - 1) * 10, vy = (rng() * 2 - 1) * 10; for (let i = 0; i < p.n; i++) { p.vvx[i] += vx; p.vvy[i] += vy; } }
  for (let f = 0; f < 8; f++) tick(e, 6);        // gaz chaud, pull modéré pour contenir
  CFG.kh = khSave;                               // RE-COHÉRER
  for (let f = 0; f < SETTLE; f++) tick(e, f < 14 ? 8 : 0);
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii) };
}

// M4 anneal : RECUIT à cohésion PRÉSERVÉE — adhésion reste ON (densité tenue), on injecte un
//    bruit thermique soutenu (kick ré-appliqué chaque frame chaude) pour fondre l'ordre cristallin
//    SANS séparer les cellules, puis trempe (settle). Le but : amorphe ET dense.
function genAnneal(n, spread, seed, kick, hot) {
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii);
  const pts = hexPts(n, 2 * rMax + 0.02);
  const e = new Ensemble(); spawnAll(e, pts, radii);
  const rng = mulberry32(((seed * 0x27D4EB2F) ^ (kick * 0x9E3779B1)) >>> 0);
  for (let f = 0; f < hot; f++) {                 // phase CHAUDE : kh ON, kick ré-injecté, pull pour densité
    for (const p of e.polygons) { const vx = (rng() * 2 - 1) * kick, vy = (rng() * 2 - 1) * kick; for (let i = 0; i < p.n; i++) { p.vvx[i] += vx; p.vvy[i] += vy; } }
    tick(e, 6);
  }
  for (let f = 0; f < SETTLE; f++) tick(e, f < 12 ? 9 : 0); // TREMPE + compaction
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii) };
}

// ─── Génération en BANDE (transfert grappe→bande) ───
// Grille hex rectangulaire (nx large × ny haut). Rangées haut+bas pinnées = futurs plateaux
// de cisaillement. Recuit de l'intérieur (kick + adhésion ON), murs maintenus. On mesure ψ6
// du bulk INTÉRIEUR (exclut les murs) : l'amorphisation tient-elle dans une géométrie en bande ?
function hexGridPts(nx, ny, pitch) {
  const pts = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pts.push({ x: (i + (j % 2) * 0.5) * pitch, y: j * pitch * 0.866, col: i, row: j });
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length, my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  pts.forEach(p => { p.x -= mx; p.y -= my; });
  return pts;
}
function genBand(nx, ny, spread, seed, kick) {
  const n = nx * ny;
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii), pitch = 2 * rMax + 0.02;
  const pts = hexGridPts(nx, ny, pitch);
  const e = new Ensemble(); spawnAll(e, pts, radii);
  const wall = new Set();
  pts.forEach((p, k) => { if (p.row === 0 || p.row === ny - 1) { const c = centroid(e.polygons[k]); e.polygons[k].pinned = true; e.polygons[k].pinX = c.x; e.polygons[k].pinY = c.y; wall.add(k); } });
  const rng = mulberry32(((seed * 0x27D4EB2F) ^ (kick * 0x9E3779B1)) >>> 0);
  for (let f = 0; f < 6; f++) {                  // recuit de l'intérieur (murs tenus par le pin)
    for (let k = 0; k < n; k++) { if (wall.has(k)) continue; const p = e.polygons[k]; const vx = (rng() * 2 - 1) * kick, vy = (rng() * 2 - 1) * kick; for (let i = 0; i < p.n; i++) { p.vvx[i] += vx; p.vvy[i] += vy; } }
    e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
  }
  for (let f = 0; f < SETTLE; f++) { e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++; } // trempe (murs maintenus)
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii), exclude: wall };
}

// genBox : CADRE complet (4 murs pinnés) → confine aussi latéralement. Recuit du cœur, murs
// tenus. La couche adjacente au cadre peut rester templatée (ordre hex) ; on mesure le CŒUR
// (cellules ≥5 voisins hors cadre). Cadre épais (ny≥7) pour avoir un vrai cœur loin des murs.
function genBox(nx, ny, spread, seed, kick) {
  const n = nx * ny;
  const radii = radiiArr(n, spread, seed), rMax = Math.max(...radii), pitch = 2 * rMax + 0.02;
  const pts = hexGridPts(nx, ny, pitch);
  const e = new Ensemble(); spawnAll(e, pts, radii);
  const frame = new Set();
  pts.forEach((p, k) => { if (p.col === 0 || p.col === nx - 1 || p.row === 0 || p.row === ny - 1) { const c = centroid(e.polygons[k]); e.polygons[k].pinned = true; e.polygons[k].pinX = c.x; e.polygons[k].pinY = c.y; frame.add(k); } });
  const rng = mulberry32(((seed * 0x27D4EB2F) ^ (kick * 0x85EBCA6B)) >>> 0);
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < n; k++) { if (frame.has(k)) continue; const p = e.polygons[k]; const vx = (rng() * 2 - 1) * kick, vy = (rng() * 2 - 1) * kick; for (let i = 0; i < p.n; i++) { p.vvx[i] += vx; p.vvy[i] += vy; } }
    e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
  }
  for (let f = 0; f < SETTLE; f++) { e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++; }
  return { e, radii, pts, spawnGap: spawnMinGap(pts, radii), exclude: frame };
}

const GENS = {
  hexpull: genHexPull, jitter: genJitter, random: genRandom, gasmelt: genGasMelt,
  anneal4: (n, s, sd) => genAnneal(n, s, sd, 4, 6),
  anneal8: (n, s, sd) => genAnneal(n, s, sd, 8, 6),
  anneal12: (n, s, sd) => genAnneal(n, s, sd, 12, 8),
  band4: (n, s, sd) => genBand(11, 5, s, sd, 4),
  band6: (n, s, sd) => genBand(11, 5, s, sd, 6),
  band8: (n, s, sd) => genBand(11, 5, s, sd, 8),
  boxA: (n, s, sd) => genBox(11, 7, s, sd, 4),
  boxB: (n, s, sd) => genBox(11, 7, s, sd, 6),
};

// ─── Diagnostic (exclude = cellules à ignorer, ex. murs pinnés de la bande) ───
function diagnose(e, exclude) {
  const neigh = neighbors(e);
  const cents = e.polygons.map(centroid);
  const np = e.polygons.length;
  const bulk = bulkOf(neigh, np, exclude);
  const p6 = psi6(neigh, cents, bulk);
  let sumAll = 0, iso = 0, cnt = 0;
  for (let i = 0; i < np; i++) { if (exclude && exclude.has(i)) continue; const d = neigh.get(i) ? neigh.get(i).size : 0; sumAll += d; if (d === 0) iso++; cnt++; }
  const coordAll = cnt ? sumAll / cnt : 0;
  const sh = [...bulk].map(i => shapeIndex(e.polygons[i]));
  const p0 = sh.length ? sh.reduce((s, v) => s + v, 0) / sh.length : 0;
  return { psi6: p6, coordAll, bulkN: bulk.size, iso, p0, nan: anyNaN(e), maxPos: maxPosMag(e) };
}

// ═══ MODE CISAILLEMENT (qualitatif : l'intérieur fait-il des T1 DIFFUS ?) ═══
// neighbors AVEC distance min par paire (pour l'hystérèse 2-seuils).
function neighborsWithDist(e) {
  e.buildBoxes();
  const drmax2 = e.drmax * e.drmax;
  const nd = new Map();
  const upd = (a, b, d) => { if (!nd.has(a)) nd.set(a, new Map()); const m = nd.get(a); if (!m.has(b) || d < m.get(b)) m.set(b, d); };
  for (let p = 0; p < e.polygons.length; p++) {
    const poly = e.polygons[p], n = poly.n;
    for (let i = n - 1, k = i - 1, j = 0; j < n; k = i, i = j++) {
      const bx = Math.floor((poly.vx[i] - e.x0) / e.bs) + 1, by = Math.floor((poly.vy[i] - e.y0) / e.bs) + 1;
      for (let dbx = -1; dbx <= 1; dbx++) for (let dby = -1; dby <= 1; dby++) {
        const cell = e.boxes.get((bx + dbx) * e.Ny + (by + dby)); if (!cell) continue;
        for (const entry of cell) {
          const p0 = entry.p; if (p0 === p) continue;
          const po = e.polygons[p0], v0x = po.vx[entry.i], v0y = po.vy[entry.i];
          const d0 = pointEdgeDist2(v0x, v0y, poly.vx[i], poly.vy[i], poly.vx[k], poly.vy[k]);
          const d1 = pointEdgeDist2(v0x, v0y, poly.vx[i], poly.vy[i], poly.vx[j], poly.vy[j]);
          const dd = d0.dist2 > d1.dist2 ? d1 : d0;
          if (dd.xi > 1 || dd.dist2 >= drmax2) continue;
          const dist = Math.sqrt(dd.dist2); upd(p, p0, dist); upd(p0, p, dist);
        }
      }
    }
  }
  return nd;
}
// Paires actives initiales (séparation < drmax*0.95), bulk seul, a<b.
function initActive(nd, bulkSet, drmax) {
  const s = new Set(), enter = drmax * 0.95;
  for (const [a, m] of nd) { if (!bulkSet.has(a)) continue; for (const [b, d] of m) { if (!bulkSet.has(b) || b <= a) continue; if (d < enter) s.add(a + ',' + b); } }
  return s;
}
// Un échantillon : forme une paire si dist<drmax*0.95, rompt si dist>drmax (hystérèse 2-seuils).
function trackerStep(nd, bulkSet, e, state, cents) {
  const drmax = e.drmax, enter = drmax * 0.95;
  const cur = new Map();
  for (const [a, m] of nd) { if (!bulkSet.has(a)) continue; for (const [b, d] of m) { if (!bulkSet.has(b) || b <= a) continue; const k = a + ',' + b; if (!cur.has(k) || d < cur.get(k)) cur.set(k, d); } }
  let formed = 0, broken = 0; const ys = [];
  for (const [k, d] of cur) if (d < enter && !state.activeSet.has(k)) { state.activeSet.add(k); formed++; const [a, b] = k.split(',').map(Number); ys.push((cents[a].y + cents[b].y) / 2); }
  for (const k of [...state.activeSet]) { const d = cur.has(k) ? cur.get(k) : Infinity; if (d > drmax) { state.activeSet.delete(k); broken++; const [a, b] = k.split(',').map(Number); ys.push((cents[a].y + cents[b].y) / 2); } }
  return { formed, broken, ys };
}

function runShear() {
  const GAMMA_DOT = process.env.SHEAR_RATE !== undefined ? Number(process.env.SHEAR_RATE) : 0.5;
  const NF = Number(process.env.NFRAMES) || 80;
  const SAMPLE = Number(process.env.SAMPLE) || 4;
  console.log('=== proto-e — banc WEDGE : CISAILLEMENT de la grappe amorphe (qualitatif : T1 diffus ?) ===\n');
  console.log(`Config : N=${N} SEED=${SEED} SPREAD=${SPREAD} C=${CFG.C} γ̇=${GAMMA_DOT} NFRAMES=${NF} SAMPLE=${SAMPLE} FRAME_DT=${FRAME_DT.toFixed(3)}`);
  const t0 = Date.now();
  const { e } = genAnneal(N, SPREAD, SEED, 4, 6);                 // grappe amorphe dense (validée)
  const cents0 = e.polygons.map(centroid);
  let ycom = 0; for (const c of cents0) ycom += c.y; ycom /= cents0.length;
  const neigh0 = neighbors(e);
  const bulk = bulkOf(neigh0, e.polygons.length);
  const periph = []; for (let i = 0; i < e.polygons.length; i++) if (!bulk.has(i)) periph.push(i);
  for (const k of periph) { e.polygons[k].pinned = true; e.polygons[k].pinX = cents0[k].x; e.polygons[k].pinY = cents0[k].y; }
  console.log(`Grappe : ${e.polygons.length} cellules, bulk(intérieur)=${bulk.size}, périphérie pinnée=${periph.length}, ψ6=${psi6(neigh0, cents0, bulk).toFixed(3)}\n`);

  const state = { activeSet: initActive(neighborsWithDist(e), bulk, e.drmax) };
  const ys = []; let cum = 0; const curve = [];
  for (let f = 0; f < NF; f++) {
    for (const k of periph) { const p = e.polygons[k]; p.pinX += GAMMA_DOT * (p.pinY - ycom) * FRAME_DT; } // cisaillement affine au bord
    e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
    if (f % SAMPLE === SAMPLE - 1) {
      const cents = e.polygons.map(centroid);
      const r = trackerStep(neighborsWithDist(e), bulk, e, state, cents);
      cum += r.formed + r.broken; ys.push(...r.ys);
      curve.push({ g: GAMMA_DOT * (f + 1) * FRAME_DT, cum });
    }
    if (anyNaN(e) || maxPosMag(e) > 50) { console.log(`  ! instable frame ${f}`); break; }
  }
  // analyse spatiale : diffus (réparti en y) vs localisé (ligne de glissement)
  const bcent = [...bulk].map(i => cents0[i]);
  let bymin = Infinity, bymax = -Infinity; for (const c of bcent) { if (c.y < bymin) bymin = c.y; if (c.y > bymax) bymax = c.y; }
  const Hbulk = (bymax - bymin) || 1;
  const meanY = ys.length ? ys.reduce((s, v) => s + v, 0) / ys.length : 0;
  const sigY = ys.length ? Math.sqrt(ys.reduce((s, v) => s + (v - meanY) ** 2, 0) / ys.length) : 0;
  const NB = 5, bins = new Array(NB).fill(0);
  for (const y of ys) { let b = Math.floor((y - bymin) / Hbulk * NB); if (b < 0) b = 0; if (b >= NB) b = NB - 1; bins[b]++; }
  const covered = bins.filter(c => c > 0).length;
  const wall = Date.now() - t0;
  console.log('— COURBE T1 cumulé vs déformation γ (doit MONTER : sinon gelé/transitoire) —');
  const stepN = Math.max(1, Math.floor(curve.length / 8));
  for (let i = 0; i < curve.length; i += stepN) console.log(`  γ=${curve[i].g.toFixed(2)}  T1cum=${curve[i].cum}`);
  console.log(`\n— BILAN (γ_max=${(GAMMA_DOT * NF * FRAME_DT).toFixed(2)}, ${wall} ms) —`);
  console.log(`  T1 total (bulk) : ${cum}`);
  console.log(`  Distribution y : σ_y/(H/2) = ${(sigY / (Hbulk / 2)).toFixed(2)}  | bandes couvertes ${covered}/${NB}  | bins [${bins.join(',')}]`);
  const diffus = covered >= 4 && sigY / (Hbulk / 2) > 0.40;
  console.log(`  VERDICT : ${cum < 3 ? 'tissu GELÉ (≈0 T1 — jammed ou γ trop faible)' : (diffus ? '✓ T1 DIFFUS dans le bulk (fluidisable par réarrangement — garde-fou décroché)' : 'T1 présents mais LOCALISÉS (glissement de bande ?)')}`);
}

// ═══ MODE CORPS (le wedge) : un corps poussé (pin mobile = drive normal, contourne la
// projection tangentielle de l'intent) à travers le tissu confluent, appui à l'opposé.
// Mesure : pénètre-t-il (fend) / traîne-t-il (bloque), T1 induits, mouille-t-il, sillage. ═══
function runBody() {
  const VWEDGE = process.env.VWEDGE !== undefined ? Number(process.env.VWEDGE) : 0.3; // lent = quasi-statique (registre yearning)
  const KHBODY = process.env.KHBODY !== undefined ? Number(process.env.KHBODY) : 1;   // 1 = ÉQUI-adhésif (étape 3)
  const NF = Number(process.env.NFRAMES) || 120;
  const SAMPLE = Number(process.env.SAMPLE) || 4;
  console.log('=== proto-e — banc WEDGE : LE CORPS (pin mobile = drive normal) ===\n');
  console.log(`Config : N=${N} SEED=${SEED} C=${CFG.C} VWEDGE=${VWEDGE} KHBODY=${KHBODY} (1=équi-adhésif) NFRAMES=${NF}`);
  const { e } = genAnneal(N, SPREAD, SEED, 4, 6);
  const cents0 = e.polygons.map(centroid);
  let xcom = 0, ycom = 0; for (const c of cents0) { xcom += c.x; ycom += c.y; } xcom /= cents0.length; ycom /= cents0.length;
  let body = 0; for (let i = 1; i < e.polygons.length; i++) if (cents0[i].x < cents0[body].x) body = i; // corps = cellule la plus à GAUCHE
  e.polygons[body].khFactor = KHBODY;
  const neigh0 = neighbors(e);
  const bulk = bulkOf(neigh0, e.polygons.length);
  // appui = cellules périphériques du côté OPPOSÉ (droite, x>xcom) ; sinon le corps pousse le tissu en bloc
  const anchor = []; for (let i = 0; i < e.polygons.length; i++) if (!bulk.has(i) && i !== body && cents0[i].x > xcom) anchor.push(i);
  for (const k of anchor) { e.polygons[k].pinned = true; e.polygons[k].pinX = cents0[k].x; e.polygons[k].pinY = cents0[k].y; }
  e.polygons[body].pinned = true; e.polygons[body].pinX = cents0[body].x; e.polygons[body].pinY = cents0[body].y;
  const x0 = cents0[body].x;
  console.log(`Corps #${body} (gauche, x=${x0.toFixed(2)}) ; bulk=${bulk.size} ; appui(droite)=${anchor.length} ; libres=${e.polygons.length - anchor.length - 1}\n`);

  const bulkArr = [...bulk];
  const bulkComX = () => { let s = 0; for (const i of bulkArr) s += centroid(e.polygons[i]).x; return s / bulkArr.length; };
  const bcx0 = bulkComX();
  const allYs = [];
  const state = { activeSet: initActive(neighborsWithDist(e), bulk, e.drmax) };
  let cumT1 = 0; const curve = [];
  for (let f = 0; f < NF; f++) {
    e.polygons[body].pinX += VWEDGE * FRAME_DT;                 // avance la cible du corps (+x)
    e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
    if (f % SAMPLE === SAMPLE - 1) {
      const cb = centroid(e.polygons[body]);
      const cents = e.polygons.map(centroid);
      const r = trackerStep(neighborsWithDist(e), bulk, e, state, cents);
      cumT1 += r.formed + r.broken; allYs.push(...r.ys);
      const target = VWEDGE * (f + 1) * FRAME_DT;
      curve.push({ depth: cb.x - x0, target, lag: target - (cb.x - x0), cumT1 });
    }
    if (anyNaN(e) || maxPosMag(e) > 50) { console.log(`  ! instable frame ${f}`); break; }
  }
  const penRel = (centroid(e.polygons[body]).x - x0) - (bulkComX() - bcx0);  // pénétration RELATIVE (le corps traverse-t-il vraiment ?)
  const myY = ((y) => { const m = y.length ? y.reduce((s, v) => s + v, 0) / y.length : 0; return Math.sqrt(y.length ? y.reduce((s, v) => s + (v - m) ** 2, 0) / y.length : 0); })(allYs);
  const cbF = centroid(e.polygons[body]);
  const neighF = neighbors(e);
  const bodyNbrs = neighF.get(body) ? neighF.get(body).size : 0;
  let behind = 0; if (neighF.get(body)) for (const nb of neighF.get(body)) if (centroid(e.polygons[nb]).x < cbF.x - 0.05) behind++;
  console.log('— TRAJECTOIRE (profondeur du corps vs cible) —');
  const stepN = Math.max(1, Math.floor(curve.length / 8));
  for (let i = 0; i < curve.length; i += stepN) { const c = curve[i]; console.log(`  cible=${c.target.toFixed(2)}  profondeur=${c.depth.toFixed(2)}  retard=${c.lag.toFixed(2)}  T1cum=${c.cumT1}`); }
  const last = curve[curve.length - 1] || { depth: 0, target: 0, lag: 0 };
  console.log(`\n— BILAN —`);
  console.log(`  profondeur finale : ${last.depth.toFixed(2)} wu (cible ${last.target.toFixed(2)} ; suivi ${(last.target > 0 ? last.depth / last.target * 100 : 0).toFixed(0)}%)`);
  console.log(`  pénétration RELATIVE au tissu : ${penRel.toFixed(2)} wu  ${penRel > last.depth * 0.6 ? '→ le corps TRAVERSE (pas un bloc poussé)' : '→ le tissu bouge avec lui (bloc)'}`);
  console.log(`  T1 induits (bulk) : ${cumT1}  (cisaillement-référence : 16-17 à γ>0.6)  ${cumT1 > 15 ? '→ fendage SOUTENU' : cumT1 > 5 ? '→ réarrangement modéré' : '→ surtout élastique'}`);
  console.log(`  T1 étalement vertical σ_y = ${myY.toFixed(2)}  ${myY > 0.5 ? '(diffus)' : '(localisé)'}`);
  console.log(`  voisins du corps : ${neigh0.get(body) ? neigh0.get(body).size : 0} (début) → ${bodyNbrs} (fin)  ${bodyNbrs > (neigh0.get(body) ? neigh0.get(body).size : 0) + 1 ? '→ MOUILLE (s\'incorpore)' : '→ reste distinct'}`);
  console.log(`  voisins DERRIÈRE le corps : ${behind}  ${behind > 0 ? '→ sillage REFERMÉ (tissu reflue)' : '→ sillage ouvert / corps en tête'}`);
  const suivi = last.target > 0 ? last.depth / last.target : 0;
  console.log(`\n  LECTURE : ${suivi > 0.7 && cumT1 > 5 ? '✓ le corps PÉNÈTRE en réarrangeant le tissu (fendage)' : suivi < 0.3 ? 'le corps BLOQUE (tissu résiste, le pin traîne)' : 'pénétration partielle — à interpréter (mouillage/bulldozer ?)'}`);
}

// MODE body2 : COMPARE plusieurs adhésions du corps (équi vs démouillé) sur le MÊME tissu
// (même seed). Ajoute la PÉNÉTRATION RELATIVE (corps − com du bulk) pour distinguer le
// fendage réel du déplacement-en-bloc. Le test discriminant du fendage.
function runBodyCompare() {
  const VWEDGE = process.env.VWEDGE !== undefined ? Number(process.env.VWEDGE) : 0.5;
  const NF = Number(process.env.NFRAMES) || 160;
  const SAMPLE = Number(process.env.SAMPLE) || 5;
  const KHLIST = (process.env.KHLIST || '1,0.3').split(',').map(Number);
  console.log('=== proto-e — banc WEDGE : CORPS équi-adhésif vs démouillé ===\n');
  console.log(`Config : N=${N} SEED=${SEED} C=${CFG.C} VWEDGE=${VWEDGE} NFRAMES=${NF} (pénétration cible ${(VWEDGE * NF * FRAME_DT).toFixed(1)} wu)`);
  console.log(`KHLIST = ${KHLIST.join(', ')} (1=équi-adhésif/mouillé attendu ; <1=démouillé/fend attendu)\n`);
  const rows = [];
  for (const kh of KHLIST) {
    const { e } = genAnneal(N, SPREAD, SEED, 4, 6);              // même seed → tissu identique (comparaison juste)
    const cents0 = e.polygons.map(centroid);
    let xcom = 0; for (const c of cents0) xcom += c.x; xcom /= cents0.length;
    let body = 0; for (let i = 1; i < e.polygons.length; i++) if (cents0[i].x < cents0[body].x) body = i;
    e.polygons[body].khFactor = kh;
    const neigh0 = neighbors(e);
    const bulk = bulkOf(neigh0, e.polygons.length); const bulkArr = [...bulk];
    const anchor = []; for (let i = 0; i < e.polygons.length; i++) if (!bulk.has(i) && i !== body && cents0[i].x > xcom) anchor.push(i);
    for (const k of anchor) { e.polygons[k].pinned = true; e.polygons[k].pinX = cents0[k].x; e.polygons[k].pinY = cents0[k].y; }
    e.polygons[body].pinned = true; e.polygons[body].pinX = cents0[body].x; e.polygons[body].pinY = cents0[body].y;
    const x0 = cents0[body].x;
    const bulkComX = () => { let s = 0; for (const i of bulkArr) s += centroid(e.polygons[i]).x; return s / bulkArr.length; };
    const bcx0 = bulkComX();
    const nb0 = neigh0.get(body) ? neigh0.get(body).size : 0;
    const bodyCirc0 = polyCircularity(e.polygons[body]);        // forme du corps au départ (≈1 = rond)
    const state = { activeSet: initActive(neighborsWithDist(e), bulk, e.drmax) };
    let cumT1 = 0, t1onset = null;
    for (let f = 0; f < NF; f++) {
      e.polygons[body].pinX += VWEDGE * FRAME_DT;
      e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
      if (f % SAMPLE === SAMPLE - 1) {
        const cents = e.polygons.map(centroid);
        const r = trackerStep(neighborsWithDist(e), bulk, e, state, cents);
        if (cumT1 === 0 && r.formed + r.broken > 0) t1onset = centroid(e.polygons[body]).x - x0;
        cumT1 += r.formed + r.broken;
      }
      if (anyNaN(e) || maxPosMag(e) > 50) break;
    }
    const cbF = centroid(e.polygons[body]); const depth = cbF.x - x0;
    const bodyCircF = polyCircularity(e.polygons[body]);        // forme finale (>1 = étalé = mouille)
    const penRel = depth - (bulkComX() - bcx0);                 // pénétration RELATIVE au tissu (bloc retiré)
    const neighF = neighbors(e); const nbF = neighF.get(body) ? neighF.get(body).size : 0;
    let behind = 0; if (neighF.get(body)) for (const nb of neighF.get(body)) if (centroid(e.polygons[nb]).x < cbF.x - 0.05) behind++;
    rows.push({ kh, depth, penRel, cumT1, t1onset, nb0, nbF, behind, bodyCirc0, bodyCircF });
  }
  console.log('— COMPARAISON —');
  console.log('  kh corps | pénétr.REL | T1 | voisins(→) | derrière | FORME corps (circ. début→fin ; >1 = étalé/mouillé)');
  for (const r of rows) console.log(`  ${r.kh.toFixed(2).padStart(6)}   | ${r.penRel.toFixed(2).padStart(6)}     | ${String(r.cumT1).padStart(2)} | ${r.nb0}→${r.nbF}        | ${r.behind}        | ${r.bodyCirc0.toFixed(3)} → ${r.bodyCircF.toFixed(3)}`);
  if (rows.length >= 2) {
    const eq = rows.find(r => r.kh >= 0.99), de = rows.find(r => r.kh < 0.99);
    if (eq && de) {
      console.log('\n— LECTURE (démouillé reste distinct/compact, équi mouille/s\'étale) —');
      console.log(`  mouillage par la FORME (le vrai signal) : équi ${eq.bodyCircF.toFixed(3)} vs démouillé ${de.bodyCircF.toFixed(3)}  ${eq.bodyCircF > de.bodyCircF + 0.02 ? '✓ équi s\'ÉTALE plus (mouille), démouillé reste COMPACT' : '≈ pas de différence de forme'}`);
      console.log(`  réarrangement (T1) : équi ${eq.cumT1} vs démouillé ${de.cumT1}`);
      console.log(`  pénétration relative : équi ${eq.penRel.toFixed(2)} vs démouillé ${de.penRel.toFixed(2)}`);
    }
  }
}

// ═══ MODE HAUL : V s'INSINUE au lieu d'etre poussee en bloc. DRIVE=pin (ref bulldozer, pousse
// droit) | haul (intent tangentiel PUR — ripe dehors) | pullstraight (tracteur BORNE vers le
// propre front de V → pace + meandre EMERGENTS : le gait de la scene wedge (a PINK~0.1, valide oeil) | swim
// (auto-propulsion honnete mode-2+3 + μ — record porte-2 : feeble, 0-couture sur ce tissu dense).
// Mesure : penetration RELATIVE + T1 (couture) + sillage + maxDev (le cap negocie-t-il ?). ═══

function runHaul() {
  const DRIVE = process.env.DRIVE || 'pullstraight';
  const VWEDGE = process.env.VWEDGE !== undefined ? Number(process.env.VWEDGE) : 0.3;
  const HAUL = process.env.HAUL !== undefined ? Number(process.env.HAUL) : 40;  // magnitude intent (DRIVE=haul)
  const SWIMA = process.env.SWIMA !== undefined ? Number(process.env.SWIMA) : 0.18;   // amplitude de la nage (DRIVE=swim) — mode-2+3
  const SWIMF = process.env.SWIMF !== undefined ? Number(process.env.SWIMF) : 0.5;    // fréquence de nage (Hz)
  const SWIMANISO = process.env.SWIMANISO !== undefined ? Number(process.env.SWIMANISO) : 4; // anisotropie RFT (drag) de la nage
  const PINK = process.env.PINK !== undefined ? Number(process.env.PINK) : 1; // raideur du pin de V (1 = raide d'origine ; 0.1 = la douceur de la scene wedge — flue+serpente+couture)
  const NF = Number(process.env.NFRAMES) || 160, SAMPLE = Number(process.env.SAMPLE) || 4;
  console.log(`=== proto-e — banc WEDGE : HALAGE (DRIVE=${DRIVE}) ===\n`);
  console.log(`Config : N=${N} SEED=${SEED} C=${CFG.C} DRIVE=${DRIVE} MU=${CFG.mu} SWIMMODE=${process.env.SWIMMODE || 'amoeboid'} VWEDGE=${VWEDGE} NFRAMES=${NF}${process.env.NOTISSUE ? ' [VIDE/free-swim]' : ''}`);
  let e; if (process.env.NOTISSUE) { e = new Ensemble(); e.spawnCircle(0, 0, 0.5, 48); } else { ({ e } = genAnneal(N, SPREAD, SEED, 4, 6)); }
  const cents0 = e.polygons.map(centroid);
  let xcom = 0, ycom = 0; for (const c of cents0) { xcom += c.x; ycom += c.y; } xcom /= cents0.length; ycom /= cents0.length;
  let body = 0;
  if (process.env.OUTWARD) { let bd = Infinity; for (let i = 0; i < e.polygons.length; i++) { const d = Math.hypot(cents0[i].x - xcom, cents0[i].y - ycom); if (d < bd) { bd = d; body = i; } } } // OUTWARD : V naît au CENTRE, se fraye vers le rim LIBRE (géométrie de la vision : intérieur→bord)
  else { for (let i = 1; i < e.polygons.length; i++) if (cents0[i].x < cents0[body].x) body = i; } // INWARD : V au bord pousse vers l'intérieur confiné (géométrie d'origine)
  const neigh0 = neighbors(e), bulk = bulkOf(neigh0, e.polygons.length);
  const anchor = []; for (let i = 0; i < e.polygons.length; i++) { if (bulk.has(i) || i === body) continue; const farSide = process.env.OUTWARD ? (cents0[i].x < xcom) : (cents0[i].x > xcom); if (farSide) anchor.push(i); } // OUTWARD : ancre la périphérie GAUCHE → rim DROIT libre, les cellules devant V se déversent
  for (const k of anchor) { e.polygons[k].pinned = true; e.polygons[k].pinX = cents0[k].x; e.polygons[k].pinY = cents0[k].y; }
  const x0 = cents0[body].x, y0 = cents0[body].y;
  const lure = { x: Math.max(...cents0.map(c => c.x)) + 1.5, y: ycom };
  if (DRIVE === 'pin') { e.polygons[body].pinned = true; e.polygons[body].pinX = x0; e.polygons[body].pinY = y0; }
  e.polygons[body].pinK = PINK; // raideur du pin de V (sweep de douceur)
  if (DRIVE === 'swim') { e.polygons[body].swim = { mode: (process.env.SWIMMODE || 'amoeboid'), a2: SWIMA, a3: SWIMA, omega: 2 * Math.PI * SWIMF * CFG.dt, k: 1e4, kd: 2 * Math.sqrt(1e4), aniso: SWIMANISO, areaConserve: true, theta0: 0 }; } // V se NAGE elle-meme (pas de pin) ; mu lui donne la traction
  console.log(`Corps #${body} ${process.env.OUTWARD ? '(CENTRE→rim libre, OUTWARD)' : '(bord→intérieur, inward)'} x=${x0.toFixed(2)} ; bulk=${bulk.size} ; appui=${anchor.length} ; lueur x=${lure.x.toFixed(2)}\n`);
  const bulkArr = [...bulk], bulkComX = () => { let s = 0; for (const i of bulkArr) s += centroid(e.polygons[i]).x; return s / bulkArr.length; };
  const bcx0 = bulkComX(), allYs = [], state = { activeSet: initActive(neighborsWithDist(e), bulk, e.drmax) };
  let cumT1 = 0, maxDev = 0; const curve = [];
  for (let f = 0; f < NF; f++) {
    if (DRIVE === 'pin') { e.polygons[body].pinX += VWEDGE * FRAME_DT; }
    else if (DRIVE === 'haul') { const cb = centroid(e.polygons[body]); let lxx = lure.x - cb.x, lyy = lure.y - cb.y, ln = Math.hypot(lxx, lyy) || 1; e.polygons[body].intentX = lxx / ln * HAUL; e.polygons[body].intentY = lyy / ln * HAUL; }
    else if (DRIVE === 'swim') { const c = centroid(e.polygons[body]); e.polygons[body].swim.theta0 = Math.atan2(lure.y - c.y, lure.x - c.x) + Math.PI; } // oriente l'AXE de nage vers la lueur (steering, jamais une force)
    else if (DRIVE === 'pullstraight') {  // TRACTEUR BORNE : la cible du pin suit le PROPRE front de V (vertex le plus avance vers la lueur) → pace + meandre EMERGENTS. Le gait de la scene wedge.
      const V = e.polygons[body], nn = V.n; let cx = 0, cy = 0; for (let i = 0; i < nn; i++) { cx += V.vx[i]; cy += V.vy[i]; } cx /= nn; cy /= nn;
      let lx = lure.x - cx, ly = lure.y - cy; const ln = Math.hypot(lx, ly) || 1; lx /= ln; ly /= ln;
      let fb = 0, fp = -Infinity; for (let i = 0; i < nn; i++) { const pr = (V.vx[i] - cx) * lx + (V.vy[i] - cy) * ly; if (pr > fp) { fp = pr; fb = i; } }
      e.polygons[body].pinned = true; e.polygons[body].pinX = V.vx[fb] + lx * 0.15; e.polygons[body].pinY = V.vy[fb] + ly * 0.15; }
    e.updateWander(); for (let s = 0; s < CFG.substeps; s++) e.step(); global.frameCount++;
    if (f % SAMPLE === SAMPLE - 1) {
      const cb = centroid(e.polygons[body]), cents = e.polygons.map(centroid);
      const r = trackerStep(neighborsWithDist(e), bulk, e, state, cents); cumT1 += r.formed + r.broken; allYs.push(...r.ys);
      const dv = Math.abs(cb.y - y0); if (dv > maxDev) maxDev = dv; curve.push({ depth: cb.x - x0, cumT1 });
    }
    if (anyNaN(e) || maxPosMag(e) > 50) { console.log(`  ! instable frame ${f}`); break; }
  }
  const cbF = centroid(e.polygons[body]), penRel = (cbF.x - x0) - (bulkComX() - bcx0), last = curve[curve.length - 1] || { depth: 0 };
  const neighF = neighbors(e); let behind = 0; if (neighF.get(body)) for (const nb of neighF.get(body)) if (centroid(e.polygons[nb]).x < cbF.x - 0.05) behind++;
  const sy = (() => { const m = allYs.length ? allYs.reduce((s, v) => s + v, 0) / allYs.length : 0; return Math.sqrt(allYs.length ? allYs.reduce((s, v) => s + (v - m) ** 2, 0) / allYs.length : 0); })();
  console.log('— TRAJECTOIRE —'); const stepN = Math.max(1, Math.floor(curve.length / 8));
  for (let i = 0; i < curve.length; i += stepN) { console.log(`  profondeur=${curve[i].depth.toFixed(2)}  T1cum=${curve[i].cumT1}`); }
  console.log(`\n— BILAN (DRIVE=${DRIVE}) —`);
  console.log(`  profondeur finale : ${last.depth.toFixed(2)} wu`);
  console.log(`  penetration RELATIVE : ${penRel.toFixed(2)} wu  ${penRel > last.depth * 0.5 ? "→ V TRAVERSE (s'insinue)" : '→ glisse/bloque (reste dehors ou pousse en bloc)'}`);
  console.log(`  T1 induits : ${cumT1}  ${cumT1 > 12 ? '→ ouvre des joints (couture)' : cumT1 > 4 ? '→ rearrangement modere' : '→ surtout elastique'}`);
  console.log(`  sigma_y T1 = ${sy.toFixed(2)}  ${sy > 0.5 ? '(diffus)' : '(localise sur le chemin)'}`);
  console.log(`  deviation laterale max : ${maxDev.toFixed(2)} wu  ${maxDev > 0.3 ? '(le corps DEVIE — cap negocie)' : '(cap ~droit)'}`);
  console.log(`  voisins derriere V : ${behind}  ${behind > 0 ? '→ sillage REFERME' : '→ sillage ouvert'}`);
  console.log(`\n  LECTURE : ${penRel > last.depth * 0.5 && cumT1 > 8 ? "✓ V S'INSINUE en ouvrant des joints" : penRel < 0.3 ? 'V reste DEHORS / bloque' : 'partiel'}`);
}

// ─── Run ───
if (process.env.MODE === 'shear') { runShear(); process.exit(0); }
if (process.env.MODE === 'body') { runBody(); process.exit(0); }
if (process.env.MODE === 'body2') { runBodyCompare(); process.exit(0); }
if (process.env.MODE === 'haul') { runHaul(); process.exit(0); }
console.log('=== proto-e — banc WEDGE étape 1 : GÉNÉRATION D\'UN TISSU AMORPHE ===\n');
console.log(`Config : N=${N}  SEED=${SEED}  SPREAD=${SPREAD}  SETTLE=${SETTLE}  substeps=${CFG.substeps}  drmax=${(CFG.h + CFG.sh + CFG.ss).toFixed(3)}`);
console.log(`Gate amorphe : ψ6 < 0.70  ET  coordNum stable ~5-6 (confluent, non dissous)\n`);

const rows = [];
for (const m of METHODS) {
  if (!GENS[m]) { console.log(`  ! méthode inconnue : ${m}`); continue; }
  process.stdout.write(`… ${m.padEnd(8)} `);
  const t0 = Date.now();
  let res, diag;
  try { res = GENS[m](N, SPREAD, SEED); diag = diagnose(res.e, res.exclude); }
  catch (err) { console.log(`ERREUR : ${err.message}`); continue; }
  const wall = Date.now() - t0;
  rows.push({ m, spawnGap: res.spawnGap, ...diag, wall });
  console.log(`(${wall} ms)`);
}

console.log('\n— RÉSULTATS —');
console.log('  méthode  | spawn gap | ψ6     | coordAll | iso | bulk | p0   | NaN | maxPos | verdict');
for (const r of rows) {
  const amorphe = r.psi6 < 0.70 && r.bulkN >= 8;   // ψ6 significatif seulement si assez de cellules intérieures
  const dense = r.coordAll >= 4.3 && r.iso === 0;   // confluent = peu/pas de cellules isolées
  const stable = !r.nan && r.maxPos < 20;
  const verdict = !stable ? 'INSTABLE'
    : (amorphe && dense ? '✓ AMORPHE+DENSE'
      : (!amorphe && r.psi6 >= 0.70 ? 'CRISTAL'
        : (amorphe && !dense ? 'amorphe mais DILUÉ'
          : (!amorphe && r.bulkN < 8 ? 'DILUÉ (ψ6 non sign.)' : 'dense mais ψ6 limite'))));
  console.log(`  ${r.m.padEnd(8)} | ${(r.spawnGap >= 0 ? '+' : '') + r.spawnGap.toFixed(3)} | ${r.psi6.toFixed(3)} | ${r.coordAll.toFixed(2).padStart(6)}   | ${String(r.iso).padStart(2)}  | ${String(r.bulkN).padStart(3)}  | ${r.p0.toFixed(2)} | ${(r.nan ? 'OUI' : 'non')} | ${r.maxPos.toFixed(2).padStart(6)} | ${verdict}`);
}
console.log('\n  (spawn gap < 0 = chevauchement au spawn = biais ; doit être > 0)');
console.log('  (coordAll = voisins moyens / cellule ; iso = cellules à 0 voisin ; confluent → coordAll≥4.3, iso=0)');
console.log('  (p0 = shape index observé sur le bulk ; seuil unjamming littérature ~3.81)');
