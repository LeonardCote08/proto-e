// proto-e — project-e rebuild on PolyHoop substrate
// Fork from PolyHoop/js-port/, mai 2026.
//
// Étape 1 : une seule créature au centre, drag actif, kh=0.
// L'idée : démarrer minimal et empiler couche par couche en validant à chaque pas.
// Le contact ne PERSISTE pas (kh=0) — toute jonction durable viendra de fx_intent,
// pas d'adhésion mécanique. PolyHoop est le sol physique, l'agentivité est par-dessus.
//
// Original PolyHoop : Vetter, Runser, Iber (ETH Zurich, 2023-2024), BSD-3.

// ─── Configuration (PolyHoop defaults, ajustées pour le bench) ───

const CFG = {
  h:    0.01,    // edge thickness
  lmin: 0.02,    // min edge length (remodeling)
  lmax: 0.2,     // max edge length (remodeling)
  C:    1,       // circularity index (couples target area and perimeter)
  ka:   1e6,     // area stiffness (penalizes A ≠ A0)
  kl:   1e4,     // edge contractility (penalizes stretch ≠ rest)
  gam:  1e3,     // line tension (penalizes total perimeter)
  kb:   0,       // bending stiffness (off for now)
  kr:   1e7,     // repulsion stiffness (overlap → push apart) — original PolyHoop default
  kh:   0,       // adhesion OFF — sliding by repulsion only (PolyHoop Fig 2B)
  sh:   0.01,    // adhesion hardening zone
  ss:   0.01,    // adhesion softening zone
  mu:   0,       // dynamic friction (off for now)
  cv:   10,      // viscous damping rate
  cc:   30,      // collision damping rate
  dt:   1e-4,    // timestep
  substeps: 300, // substeps per rendered frame
};

let SCALE = 200;           // simulation units → pixels (adjustable via scroll)
const INTENT_FORCE = 100;  // force magnitude for arrow keys
const DRAG_STIFFNESS = 1e4; // spring stiffness for drag (toward cursor)
const DRAG_DAMPING = 400;   // damping for drag spring (high = soft, no fling)
const HUES = [190, 30, 130, 320, 60, 260];

// ─── Eye tuning (modifiables à la main) ───
const EYE_INSET = 0.5;     // 0 = sur le contour, 1 = au centroïde. Plus haut = plus enfoui.
const EYE_DIAMETER = 0.03; // world units. ~10px à SCALE=200.
const INTER_EYE = 0.15;    // espacement arclength entre yeux voisins (~14° d'arc sur un cercle).

// ─── Background (modifiable à la main) ───
const BG_R = 8, BG_G = 10, BG_B = 14; // dark by default. Bump pour éclaircir, ajoute du B pour bleuter, etc.

let ensemble;
let selectedIdx = -1;
let paused = false;
let drag = null; // { polyIdx, targetX, targetY, offsetX, offsetY } | null
let showGrid = false; // [G] toggle spatial hash visualization
let showPairs = false; // [I] toggle interaction pair visualization
let viewMode = 'debug'; // 'debug' | 'creature' — toggle via [B]

// ─── Vector helpers (inline, no class overhead) ───

function dot(ax, ay, bx, by) { return ax * bx + ay * by; }
function wedge(ax, ay, bx, by) { return ax * by - ay * bx; }
function len2(x, y) { return x * x + y * y; }
function len(x, y) { return Math.sqrt(len2(x, y)); }

function pointEdgeDist2(r0x, r0y, r1x, r1y, r2x, r2y) {
  const r12x = r2x - r1x, r12y = r2y - r1y;
  const r10x = r0x - r1x, r10y = r0y - r1y;
  const d = dot(r12x, r12y, r12x, r12y);
  if (d < 1e-12) return { dist2: len2(r10x, r10y), xi: 0, xit: 0, drx: r10x, dry: r10y };
  const xi = dot(r10x, r10y, r12x, r12y) / d;
  const xit = Math.max(0, Math.min(1, xi));
  const drx = r10x - xit * r12x;
  const dry = r10y - xit * r12y;
  return { dist2: len2(drx, dry), xi, xit, drx, dry };
}

// ─── Eye anchoring helpers (arclength + inset) ───
//
// Étape 2 : les yeux vivent SUR la chair, pas sur un rail abstrait au centroïde.
// Chaque œil a un paramètre s ∈ [0, 1] = position le long du périmètre. Le
// rendu calcule à chaque frame la position correspondante sur le contour
// déformé, puis pousse 18% vers le centroïde pour mettre l'œil DANS la chair.

function precomputeArclength(poly) {
  const n = poly.n;
  const segLens = new Array(n);
  let totalLen = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    segLens[i] = len(poly.vx[j] - poly.vx[i], poly.vy[j] - poly.vy[i]);
    totalLen += segLens[i];
  }
  return { segLens, totalLen };
}

function eyePosition(poly, s, arc, centroid, inset = EYE_INSET) {
  const n = poly.n;
  const target = s * arc.totalLen;
  let acc = 0;
  let cx = poly.vx[0], cy = poly.vy[0];
  for (let i = 0; i < n; i++) {
    if (acc + arc.segLens[i] >= target) {
      const t = (target - acc) / Math.max(arc.segLens[i], 1e-12);
      const j = (i + 1) % n;
      cx = poly.vx[i] + t * (poly.vx[j] - poly.vx[i]);
      cy = poly.vy[i] + t * (poly.vy[j] - poly.vy[i]);
      break;
    }
    acc += arc.segLens[i];
  }
  return {
    x: cx + (centroid.x - cx) * inset,
    y: cy + (centroid.y - cy) * inset,
  };
}

// ─── Polygon ───

class Polygon {
  constructor(verts, phase = false) {
    this.vx = [];  // x positions
    this.vy = [];  // y positions
    this.vvx = []; // x velocities
    this.vvy = []; // y velocities
    this.vax = []; // x accelerations
    this.vay = []; // y accelerations
    this.l0 = [];  // rest edge lengths (edge i → i+1)
    this.phase = phase;
    this.A0 = 0;
    this.A = 0;

    for (const v of verts) {
      this.vx.push(v.x);
      this.vy.push(v.y);
      this.vvx.push(0);
      this.vvy.push(0);
      this.vax.push(0);
      this.vay.push(0);
    }

    const n = this.vx.length;
    for (let i = n - 1, j = 0; j < n; i = j++) {
      this.l0.push(len(this.vx[j] - this.vx[i], this.vy[j] - this.vy[i]));
    }

    this.A0 = this.area();
  }

  get n() { return this.vx.length; }

  area() {
    let a = 0;
    const n = this.n;
    for (let i = n - 1, j = 0; j < n; i = j++)
      a += wedge(this.vx[i], this.vy[i], this.vx[j], this.vy[j]);
    return this.A = a / 2;
  }

  perimeter() {
    let l = 0;
    const n = this.n;
    for (let i = n - 1, j = 0; j < n; i = j++)
      l += len(this.vx[j] - this.vx[i], this.vy[j] - this.vy[i]);
    return l;
  }

  perimeter0() {
    let l = 0;
    for (const r of this.l0) l += r;
    return l;
  }

  contains(px, py) {
    let inside = false;
    const n = this.n;
    for (let i = n - 1, j = 0; j < n; i = j++) {
      if ((this.vy[i] > py) !== (this.vy[j] > py) &&
          px < (this.vx[i] - this.vx[j]) * (py - this.vy[j]) / (this.vy[i] - this.vy[j]) + this.vx[j])
        inside = !inside;
    }
    return inside;
  }

  centroid() {
    let cx = 0, cy = 0;
    const n = this.n;
    for (let i = 0; i < n; i++) { cx += this.vx[i]; cy += this.vy[i]; }
    return { x: cx / n, y: cy / n };
  }
}

// ─── Ensemble (simulation state) ───

class Ensemble {
  constructor() {
    this.polygons = [];
    this.t = 0;
    this.drmax = CFG.h + CFG.sh + CFG.ss;
    this.boxes = new Map();
    this.Nx = 0; this.Ny = 0;
    this.x0 = 0; this.y0 = 0; this.bs = 0;
  }

  spawnCircle(cx, cy, r, nVerts = 24) {
    const verts = [];
    for (let i = 0; i < nVerts; i++) {
      const angle = (i / nVerts) * Math.PI * 2;
      verts.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
    }
    const poly = new Polygon(verts);

    // Étape 2 — yeux ancrés par arclength, GROUPÉS sur une direction de face.
    // 2 yeux pour l'instant (variable count >2 reviendra avec un layout 2D).
    // s_face : direction de la "face" pour cette créature, choisie au spawn.
    //   En attendant fx_intent, c'est aléatoire et fixe. Plus tard,
    //   s_face suivra l'intention (eyes-lead-body comme sur main).
    // Blink synchronisé au niveau créature (vertébré-like). Jitter ±0.03
    //   sur le progress par œil → décalage naturel, pas robotique parfait.
    const eyeCount = 2;
    const sFace = Math.random();
    poly.sFace = sFace; // stocké pour calculer l'axe de blink à chaque frame
    const startOffset = -(eyeCount - 1) * INTER_EYE / 2;

    poly.blinkTimer = 180 + Math.floor(Math.random() * 300);
    poly.blinkProgress = 0;
    poly.isBlinking = false;

    poly.eyes = [];
    for (let i = 0; i < eyeCount; i++) {
      const offset = startOffset + i * INTER_EYE;
      poly.eyes.push({
        s: (sFace + offset + 1) % 1,
        blinkOffset: (Math.random() - 0.5) * 0.06, // ±0.03 progress jitter
      });
    }

    this.polygons.push(poly);
  }

  // ─── Spatial hash ───

  buildBoxes() {
    let xmin = Infinity, xmax = -Infinity;
    let ymin = Infinity, ymax = -Infinity;
    let l2max = 0;

    for (const poly of this.polygons) {
      const n = poly.n;
      for (let i = n - 1, j = 0; j < n; i = j++) {
        if (poly.vx[i] < xmin) xmin = poly.vx[i];
        if (poly.vx[i] > xmax) xmax = poly.vx[i];
        if (poly.vy[i] < ymin) ymin = poly.vy[i];
        if (poly.vy[i] > ymax) ymax = poly.vy[i];
        const edgeL2 = len2(poly.vx[j] - poly.vx[i], poly.vy[j] - poly.vy[i]);
        if (edgeL2 > l2max) l2max = edgeL2;
      }
    }

    this.x0 = xmin;
    this.y0 = ymin;
    this.bs = Math.sqrt(l2max) + this.drmax;
    if (this.bs < 0.01) this.bs = 0.01;
    this.Nx = Math.floor((xmax - xmin) / this.bs) + 3;
    this.Ny = Math.floor((ymax - ymin) / this.bs) + 3;

    this.boxes.clear();
    for (let p = 0; p < this.polygons.length; p++) {
      const poly = this.polygons[p];
      for (let i = 0; i < poly.n; i++) {
        const bx = Math.floor((poly.vx[i] - this.x0) / this.bs) + 1;
        const by = Math.floor((poly.vy[i] - this.y0) / this.bs) + 1;
        const key = bx * this.Ny + by;
        if (!this.boxes.has(key)) this.boxes.set(key, []);
        this.boxes.get(key).push({ p, i });
      }
    }
  }

  // ─── Edge remodeling ───

  remodel() {
    for (let p = 0; p < this.polygons.length; p++) {
      const poly = this.polygons[p];
      let i = poly.n - 1, k = i - 1, j = 0;
      while (j < poly.n) {
        const dx = poly.vx[j] - poly.vx[i];
        const dy = poly.vy[j] - poly.vy[i];
        const l2 = dx * dx + dy * dy;

        if (l2 > CFG.lmax * CFG.lmax) {
          const mx = 0.5 * (poly.vx[i] + poly.vx[j]);
          const my = 0.5 * (poly.vy[i] + poly.vy[j]);
          const mvx = 0.5 * (poly.vvx[i] + poly.vvx[j]);
          const mvy = 0.5 * (poly.vvy[i] + poly.vvy[j]);
          poly.l0[i] /= 2;
          poly.vx.splice(j, 0, mx);
          poly.vy.splice(j, 0, my);
          poly.vvx.splice(j, 0, mvx);
          poly.vvy.splice(j, 0, mvy);
          poly.vax.splice(j, 0, 0);
          poly.vay.splice(j, 0, 0);
          poly.l0.splice(j, 0, poly.l0[i]);
          if (k >= j) k++;
          if (i >= j) i++;
        } else if (l2 < CFG.lmin * CFG.lmin && poly.n > 3) {
          poly.l0[k] += poly.l0[i] / 2;
          poly.l0[i] = poly.l0[i] / 2 + poly.l0[j];
          poly.vx[i] = 0.5 * (poly.vx[i] + poly.vx[j]);
          poly.vy[i] = 0.5 * (poly.vy[i] + poly.vy[j]);
          poly.vvx[i] = 0.5 * (poly.vvx[i] + poly.vvx[j]);
          poly.vvy[i] = 0.5 * (poly.vvy[i] + poly.vvy[j]);
          poly.vx.splice(j, 1);
          poly.vy.splice(j, 1);
          poly.vvx.splice(j, 1);
          poly.vvy.splice(j, 1);
          poly.vax.splice(j, 1);
          poly.vay.splice(j, 1);
          poly.l0.splice(j, 1);
          if (k > j) k--;
          if (i > j) i--;
        } else {
          k = i; i = j; j++;
        }
      }
    }
  }

  // ─── Internal forces ───

  computeInternalForces() {
    for (const poly of this.polygons) {
      const n = poly.n;
      poly.area();
      const L0 = poly.perimeter0();
      const ls = L0 / Math.sqrt(4 * Math.PI * poly.A0 / CFG.C);

      for (let i = n - 1, k = i - 1, j = 0; j < n; k = i, i = j++) {
        const e1x = poly.vx[i] - poly.vx[k];
        const e1y = poly.vy[i] - poly.vy[k];
        const e2x = poly.vx[j] - poly.vx[i];
        const e2y = poly.vy[j] - poly.vy[i];
        const l1 = len(e1x, e1y);
        const l2 = len(e2x, e2y);
        if (l1 < 1e-10 || l2 < 1e-10) continue;

        // inward normal (unnormalized)
        const nx = -(e1y + e2y);
        const ny = e1x + e2x;

        // area compressibility
        const areaF = CFG.ka / 2 * (poly.A - poly.A0);
        poly.vax[i] += areaF * nx;
        poly.vay[i] += areaF * ny;

        // edge contractility
        const s1 = ls / poly.l0[k] - 1 / l1;
        const s2 = ls / poly.l0[i] - 1 / l2;
        poly.vax[i] += -CFG.kl * (s1 * e1x - s2 * e2x);
        poly.vay[i] += -CFG.kl * (s1 * e1y - s2 * e2y);

        // line tension
        poly.vax[i] += -CFG.gam * (e1x / l1 - e2x / l2);
        poly.vay[i] += -CFG.gam * (e1y / l1 - e2y / l2);

        // viscous damping
        poly.vax[i] += -CFG.cv * poly.vvx[i];
        poly.vay[i] += -CFG.cv * poly.vvy[i];
      }
    }
  }

  // ─── Polygon-polygon interaction ───

  interaction(p0, i0, p1, i1, i1k, i1j) {
    const poly0 = this.polygons[p0];
    const poly1 = this.polygons[p1];

    const v0x = poly0.vx[i0], v0y = poly0.vy[i0];
    const v1x = poly1.vx[i1], v1y = poly1.vy[i1];
    const v1kx = poly1.vx[i1k], v1ky = poly1.vy[i1k];
    const v1jx = poly1.vx[i1j], v1jy = poly1.vy[i1j];

    // test both adjacent edges, pick closer
    const d0 = pointEdgeDist2(v0x, v0y, v1x, v1y, v1kx, v1ky);
    const d1 = pointEdgeDist2(v0x, v0y, v1x, v1y, v1jx, v1jy);
    const pick = d0.dist2 > d1.dist2 ? 1 : 0;
    const dd = pick === 0 ? d0 : d1;
    const xi = pick === 0 ? d0.xi : d1.xi;
    const xit = dd.xit;

    if (xi > 1 || dd.dist2 >= this.drmax * this.drmax) return;

    // self-contact arclength check (skip if same polygon and too close along ring)
    if (p0 === p1 && CFG.lmin < CFG.h) {
      // simplified: skip self-contact for now
      return;
    }

    const drAbs = Math.sqrt(dd.dist2);
    if (drAbs < 1e-12) return;

    const v2Idx = pick === 0 ? i1k : i1j;

    // relative velocity at contact point
    const v2x = poly1.vx[v2Idx], v2y = poly1.vy[v2Idx];
    const v0vx = poly0.vvx[i0], v0vy = poly0.vvy[i0];
    const v1vx = poly1.vvx[i1], v1vy = poly1.vvy[i1];
    const v2vx = poly1.vvx[v2Idx], v2vy = poly1.vvy[v2Idx];
    const dvx = v0vx - v1vx - xit * (v2vx - v1vx);
    const dvy = v0vy - v1vy - xit * (v2vy - v1vy);

    const dndvDr = dot(dd.drx, dd.dry, dvx, dvy) / dd.dist2;

    let daDr = -CFG.cc * dndvDr; // collision damping

    if (drAbs < CFG.h) {
      daDr += CFG.kr * (CFG.h / drAbs - 1); // repulsion
    } else if (p0 !== p1) {
      if (drAbs < CFG.h + CFG.sh) {
        daDr += CFG.kh * (CFG.h / drAbs - 1); // adhesion hardening
      } else {
        daDr += CFG.kh * CFG.sh / CFG.ss * (1 - this.drmax / drAbs); // adhesion softening
      }
    }

    const ax = daDr * dd.drx;
    const ay = daDr * dd.dry;

    // distribute to involved vertices
    poly0.vax[i0] += ax;
    poly0.vay[i0] += ay;
    poly1.vax[i1] += (xit - 1) * ax;
    poly1.vay[i1] += (xit - 1) * ay;
    poly1.vax[v2Idx] += -xit * ax;
    poly1.vay[v2Idx] += -xit * ay;
  }

  computeInteractions() {
    this.buildBoxes();

    for (let p = 0; p < this.polygons.length; p++) {
      const poly = this.polygons[p];
      const n = poly.n;
      for (let i = n - 1, k = i - 1, j = 0; j < n; k = i, i = j++) {
        const bx = Math.floor((poly.vx[i] - this.x0) / this.bs) + 1;
        const by = Math.floor((poly.vy[i] - this.y0) / this.bs) + 1;

        for (let dbx = -1; dbx <= 1; dbx++) {
          for (let dby = -1; dby <= 1; dby++) {
            const key = (bx + dbx) * this.Ny + (by + dby);
            const cell = this.boxes.get(key);
            if (!cell) continue;
            for (const entry of cell) {
              // skip self and direct neighbors
              if (entry.p === p && (entry.i === k || entry.i === i || entry.i === j)) continue;
              this.interaction(entry.p, entry.i, p, i, k, j);
            }
          }
        }
      }
    }
  }

  // ─── Time integration (semi-implicit Euler) ───

  integrate() {
    for (const poly of this.polygons) {
      for (let i = 0; i < poly.n; i++) {
        poly.vvx[i] += CFG.dt * poly.vax[i];
        poly.vvy[i] += CFG.dt * poly.vay[i];
        poly.vx[i] += CFG.dt * poly.vvx[i];
        poly.vy[i] += CFG.dt * poly.vvy[i];
      }
      poly.area();
    }
    this.t += CFG.dt;
  }

  // ─── Full step ───

  step() {
    // clear accelerations
    for (const poly of this.polygons) {
      poly.vax.fill(0);
      poly.vay.fill(0);
    }

    this.remodel();
    this.computeInternalForces();
    this.computeInteractions();

    // arrow key intent on selected polygon
    if (selectedIdx >= 0 && selectedIdx < this.polygons.length) {
      const poly = this.polygons[selectedIdx];
      let fx = 0, fy = 0;
      if (keyIsDown(LEFT_ARROW))  fx -= INTENT_FORCE;
      if (keyIsDown(RIGHT_ARROW)) fx += INTENT_FORCE;
      if (keyIsDown(UP_ARROW))    fy -= INTENT_FORCE;
      if (keyIsDown(DOWN_ARROW))  fy += INTENT_FORCE;
      if (fx !== 0 || fy !== 0) {
        for (let i = 0; i < poly.n; i++) {
          poly.vax[i] += fx;
          poly.vay[i] += fy;
        }
      }
    }

    // drag: spring force pulling centroid toward cursor
    if (drag && drag.polyIdx >= 0 && drag.polyIdx < this.polygons.length) {
      const poly = this.polygons[drag.polyIdx];
      const c = poly.centroid();
      const tx = drag.targetX;
      const ty = drag.targetY;
      const dx = tx - c.x;
      const dy = ty - c.y;
      for (let i = 0; i < poly.n; i++) {
        poly.vax[i] += DRAG_STIFFNESS * dx - DRAG_DAMPING * poly.vvx[i];
        poly.vay[i] += DRAG_STIFFNESS * dy - DRAG_DAMPING * poly.vvy[i];
      }
    }

    this.integrate();
  }
}

// ─── Spatial hash visualization ───
//
// Draws three layers when [G] is on, under the polygons:
//   1. occupied boxes tinted blue (intensity ∝ vertex count)
//   2. 3×3 query neighborhood around each vertex of the selected polygon (yellow)
//   3. grid lines + origin marker (x0, y0) in red
//
// buildBoxes() is re-run each draw so the grid reflects current vertex positions
// (cost O(N) — negligible vs the 300 substeps per frame).

function drawSpatialHash() {
  const e = ensemble;
  if (e.polygons.length === 0) return;
  if (!e.bs || !isFinite(e.Nx) || !isFinite(e.Ny)) return;

  push();
  translate(width / 2, height / 2);
  scale(SCALE, SCALE);
  colorMode(RGB);

  // 1. Occupied boxes (blue tint, intensity ∝ how many vertices fell in)
  noStroke();
  for (const [key, cell] of e.boxes) {
    const by = key % e.Ny;
    const bx = (key - by) / e.Ny;
    const x = e.x0 + (bx - 1) * e.bs;
    const y = e.y0 + (by - 1) * e.bs;
    const intensity = Math.min(1, cell.length / 8);
    fill(80, 140, 220, 30 + intensity * 70);
    rect(x, y, e.bs, e.bs);
  }

  // 2. 3×3 query neighborhood of selected polygon's vertices (yellow tint)
  if (selectedIdx >= 0 && selectedIdx < e.polygons.length) {
    const poly = e.polygons[selectedIdx];
    const seen = new Set();
    for (let i = 0; i < poly.n; i++) {
      const bxi = Math.floor((poly.vx[i] - e.x0) / e.bs) + 1;
      const byi = Math.floor((poly.vy[i] - e.y0) / e.bs) + 1;
      for (let dbx = -1; dbx <= 1; dbx++) {
        for (let dby = -1; dby <= 1; dby++) {
          const ck = (bxi + dbx) * 100000 + (byi + dby);
          if (seen.has(ck)) continue;
          seen.add(ck);
          const x = e.x0 + (bxi + dbx - 1) * e.bs;
          const y = e.y0 + (byi + dby - 1) * e.bs;
          fill(240, 200, 80, 35);
          rect(x, y, e.bs, e.bs);
        }
      }
    }
  }

  // 3. Grid lines (faint gray)
  stroke(150, 150, 150, 90);
  strokeWeight(0.6 / SCALE);
  noFill();
  const xStart = e.x0 - e.bs;
  const xEnd = e.x0 + (e.Nx - 1) * e.bs;
  const yStart = e.y0 - e.bs;
  const yEnd = e.y0 + (e.Ny - 1) * e.bs;
  for (let k = 0; k <= e.Nx; k++) {
    const x = e.x0 + (k - 1) * e.bs;
    line(x, yStart, x, yEnd);
  }
  for (let k = 0; k <= e.Ny; k++) {
    const y = e.y0 + (k - 1) * e.bs;
    line(xStart, y, xEnd, y);
  }

  // 4. Origin marker (x0, y0)
  noStroke();
  fill(255, 80, 80, 230);
  circle(e.x0, e.y0, 7 / SCALE);
  fill(255, 120, 120, 220);
  textSize(11 / SCALE);
  textAlign(LEFT, TOP);
  text('(x0, y0)', e.x0 + 6 / SCALE, e.y0 + 6 / SCALE);

  pop();
}

// ─── Interaction pair visualization ───
//
// Mirrors the spatial-hash scan from computeInteractions(), but instead of
// applying forces it just collects geometric facts about every active
// point-edge pair and draws them. Color-coded by trilinear regime:
//   RED    → dr_abs < h           (repulsion active, kr * (h/dr - 1))
//   YELLOW → h ≤ dr_abs < h+sh    (hardening adhesion, kh * (...) — zero when kh=0)
//   GREEN  → h+sh ≤ dr_abs < drmax (softening adhesion — also zero when kh=0)
//
// The line drawn is `dr`: from v0 (test point) to its projection on the picked
// edge. When the projection lands inside the segment (xit ∈ [0,1]), the line
// is perpendicular to the edge. That's the sliding-tangentiel property made
// visible.

function drawInteractionPairs() {
  const e = ensemble;
  if (e.polygons.length === 0) return;
  if (!e.bs || !isFinite(e.Nx) || !isFinite(e.Ny)) return;

  const drmax2 = e.drmax * e.drmax;
  let countRep = 0, countHard = 0, countSoft = 0;
  const cursorX = (mouseX - width / 2) / SCALE;
  const cursorY = (mouseY - height / 2) / SCALE;
  let focusPair = null;
  let focusDist2 = Infinity;

  push();
  translate(width / 2, height / 2);
  scale(SCALE, SCALE);
  colorMode(RGB);

  for (let p = 0; p < e.polygons.length; p++) {
    const poly = e.polygons[p];
    const n = poly.n;
    for (let i = n - 1, k = i - 1, j = 0; j < n; k = i, i = j++) {
      const bx = Math.floor((poly.vx[i] - e.x0) / e.bs) + 1;
      const by = Math.floor((poly.vy[i] - e.y0) / e.bs) + 1;

      for (let dbx = -1; dbx <= 1; dbx++) {
        for (let dby = -1; dby <= 1; dby++) {
          const key = (bx + dbx) * e.Ny + (by + dby);
          const cell = e.boxes.get(key);
          if (!cell) continue;
          for (const entry of cell) {
            const p0 = entry.p;
            const i0 = entry.i;
            if (p0 === p && (i0 === k || i0 === i || i0 === j)) continue;
            if (p0 === p) continue; // skip self-contact for visual clarity

            const poly0 = e.polygons[p0];
            const v0x = poly0.vx[i0], v0y = poly0.vy[i0];
            const v1x = poly.vx[i], v1y = poly.vy[i];
            const v1kx = poly.vx[k], v1ky = poly.vy[k];
            const v1jx = poly.vx[j], v1jy = poly.vy[j];

            const d0 = pointEdgeDist2(v0x, v0y, v1x, v1y, v1kx, v1ky);
            const d1 = pointEdgeDist2(v0x, v0y, v1x, v1y, v1jx, v1jy);
            const pick = d0.dist2 > d1.dist2 ? 1 : 0;
            const dd = pick === 0 ? d0 : d1;
            const xi = pick === 0 ? d0.xi : d1.xi;
            if (xi > 1 || dd.dist2 >= drmax2) continue;

            const drAbs = Math.sqrt(dd.dist2);
            const projX = v0x - dd.drx;
            const projY = v0y - dd.dry;

            let r, g, b, regime;
            if (drAbs < CFG.h) {
              r = 255; g = 70; b = 70; countRep++; regime = 'REPULSION (active)';
            } else if (drAbs < CFG.h + CFG.sh) {
              r = 250; g = 200; b = 60; countHard++; regime = 'HARDENING (kh=0, no force)';
            } else {
              r = 80; g = 220; b = 110; countSoft++; regime = 'SOFTENING (kh=0, no force)';
            }

            stroke(r, g, b, 230);
            strokeWeight(1.6 / SCALE);
            line(v0x, v0y, projX, projY);

            noStroke();
            fill(r, g, b, 240);
            circle(projX, projY, 4.5 / SCALE);
            fill(r, g, b, 200);
            circle(v0x, v0y, 3 / SCALE);

            // Track pair closest to cursor (compare line midpoint in world coords)
            const mx = 0.5 * (v0x + projX);
            const my = 0.5 * (v0y + projY);
            const d2c = (mx - cursorX) ** 2 + (my - cursorY) ** 2;
            if (d2c < focusDist2) {
              focusDist2 = d2c;
              focusPair = {
                p0, i0, p1: p, i1: i,
                i2: pick === 0 ? k : j,
                picked: pick === 0 ? 'left' : 'right',
                v0x, v0y, v1x, v1y,
                v2x: pick === 0 ? v1kx : v1jx,
                v2y: pick === 0 ? v1ky : v1jy,
                projX, projY, drAbs, xi, xit: dd.xit, regime,
                colorR: r, colorG: g, colorB: b,
              };
            }
          }
        }
      }
    }
  }

  // Highlight focus pair in world space: thicker white line + ring around v1
  if (focusPair) {
    const fp = focusPair;
    stroke(255, 255, 255, 250);
    strokeWeight(2.6 / SCALE);
    line(fp.v0x, fp.v0y, fp.projX, fp.projY);
    noFill();
    stroke(255, 255, 255, 230);
    strokeWeight(1.5 / SCALE);
    circle(fp.v1x, fp.v1y, 14 / SCALE);
  }

  pop();

  // Info box in screen space (separate state)
  if (focusPair) drawFocusInfo(focusPair);

  drawInteractionPairs.lastCounts = { rep: countRep, hard: countHard, soft: countSoft };
}
drawInteractionPairs.lastCounts = { rep: 0, hard: 0, soft: 0 };

function drawFocusInfo(fp) {
  push();
  colorMode(RGB);
  noStroke();

  const lines = [
    `Focus pair  (closest to cursor)`,
    ``,
    `v0   poly ${fp.p0 + 1}, vertex ${fp.i0}   [test point]`,
    `v1   poly ${fp.p1 + 1}, vertex ${fp.i1}   [pivot — ringed]`,
    `v2   poly ${fp.p1 + 1}, vertex ${fp.i2}   [${fp.picked} edge end]`,
    ``,
    `xi   = ${fp.xi.toFixed(3)}     xit = ${fp.xit.toFixed(3)}`,
    `|dr| = ${fp.drAbs.toFixed(4)}`,
    `Thresholds: h=${CFG.h}  h+sh=${(CFG.h + CFG.sh).toFixed(2)}  drmax=${(CFG.h + CFG.sh + CFG.ss).toFixed(2)}`,
    ``,
    fp.regime,
  ];

  textSize(11);
  textAlign(LEFT, TOP);

  const boxW = 380;
  const lineH = 14;
  const boxH = lines.length * lineH + 18;
  const boxX = width - boxW - 12;
  const boxY = 12;

  fill(0, 0, 0, 215);
  rect(boxX, boxY, boxW, boxH);
  fill(fp.colorR, fp.colorG, fp.colorB, 230);
  rect(boxX, boxY, 4, boxH);

  fill(230);
  let y = boxY + 8;
  for (const line of lines) {
    text(line, boxX + 14, y);
    y += lineH;
  }

  pop();
}

// ─── p5.js setup & draw ───

window.setup = function () {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(1);
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // Prevent browser page-zoom on trackpad pinch (ctrl+wheel) and touchscreen pinch.
  // The sim's own zoom (mouseWheel handler below) continues to work via p5.
  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  ensemble = new Ensemble();

  // Étape 1 : deux créatures espacées au centre.
  // Drag actif pour les déplacer. [=] pour spawner d'autres polygones si besoin.
  ensemble.spawnCircle(-0.6, 0, 0.5, 48);
  ensemble.spawnCircle(0.6, 0, 0.5, 48);

  selectedIdx = 0;
};

window.draw = function () {
  background(BG_R, BG_G, BG_B);

  // update drag target each frame
  if (drag) {
    drag.targetX = (mouseX - width / 2) / SCALE + drag.offsetX;
    drag.targetY = (mouseY - height / 2) / SCALE + drag.offsetY;
  }

  if (!paused) {
    for (let s = 0; s < CFG.substeps; s++) {
      ensemble.step();
    }
  }

  // Refresh spatial hash for display when paused (when running, step() does it).
  if ((showGrid || showPairs) && ensemble.polygons.length > 0) {
    ensemble.buildBoxes();
  }

  if (showGrid) drawSpatialHash();

  // ─── Render ───
  push();
  translate(width / 2, height / 2);
  scale(SCALE, SCALE);
  strokeWeight(1 / SCALE);

  for (let p = 0; p < ensemble.polygons.length; p++) {
    const poly = ensemble.polygons[p];
    const hue = HUES[p % HUES.length];
    const isSelected = p === selectedIdx;
    const n = poly.n;

    colorMode(HSB, 360, 100, 100, 255);

    if (viewMode === 'creature') {
      // Uniform fill, smooth Catmull-Rom contour, no border / dots / label.
      // Same hue/sat/brightness as debug fill — only alpha bumped to compensate
      // for the absent stroke. "Membrane sur fond noir", pas contour lumineux.
      fill(hue, 30, 25, 220);
      noStroke();
      beginShape();
      for (let i = -1; i <= n + 1; i++) {
        const idx = ((i % n) + n) % n;
        curveVertex(poly.vx[idx], poly.vy[idx]);
      }
      endShape();
    } else {
      // debug — bordure fine pour ne pas masquer les verts, verts en points, numéro au centre.
      fill(hue, 30, 25, 120);
      stroke(hue, 50, isSelected ? 90 : 60, 180);
      strokeWeight(isSelected ? 1.2 / SCALE : 0.6 / SCALE);

      beginShape();
      for (let i = 0; i < n; i++) {
        vertex(poly.vx[i], poly.vy[i]);
      }
      endShape(CLOSE);

      noStroke();
      fill(hue, 40, 80, 200);
      for (let i = 0; i < n; i++) {
        circle(poly.vx[i], poly.vy[i], 4 / SCALE);
      }

      const c = poly.centroid();
      fill(255);
      noStroke();
      textSize(12 / SCALE);
      textAlign(CENTER, CENTER);
      text(p + 1, c.x, c.y);
    }

    // ─── EYES (rendu dans les deux modes) ───
    // - debug : petit marqueur jaune pour voir où l'œil est ancré
    // - creature : œil rond blanc, écrase vertical quand blink, courbe asymétrique
    //   (fermeture rapide t² jusqu'à 0.35, ouverture lente 1-t(2-t) jusqu'à 1.0)
    if (poly.eyes && poly.eyes.length > 0) {
      const arc = precomputeArclength(poly);
      const cen = poly.centroid();

      // Axe de blink partagé : direction radiale au point s_face (centroïde → contour).
      // Le slit fermé s'aligne sur la tangente locale du contour, et les deux
      // yeux clignent dans la même direction (l'axe vient de la créature, pas
      // de l'œil individuel).
      const faceContour = eyePosition(poly, poly.sFace, arc, cen, 0);
      const faceAngle = Math.atan2(faceContour.y - cen.y, faceContour.x - cen.x);

      // Avance le blink state au NIVEAU CRÉATURE (sync vertébré-like)
      if (poly.isBlinking) {
        poly.blinkProgress += 0.08;
        if (poly.blinkProgress >= 1.1) { // buffer pour absorber le jitter par œil
          poly.isBlinking = false;
          poly.blinkProgress = 0;
          poly.blinkTimer = 180 + Math.floor(Math.random() * 300);
        }
      } else {
        poly.blinkTimer--;
        if (poly.blinkTimer <= 0) poly.isBlinking = true;
      }

      for (const eye of poly.eyes) {
        // Progress local = creature progress + jitter de cet œil
        let bf = 0;
        if (poly.isBlinking) {
          const localP = Math.max(0, Math.min(1, poly.blinkProgress + eye.blinkOffset));
          if (localP < 0.35) {
            const t = localP / 0.35;
            bf = t * t;                      // fast close
          } else {
            const t = (localP - 0.35) / 0.65;
            bf = 1 - t * (2 - t);            // slow open
          }
        }

        const pos = eyePosition(poly, eye.s, arc, cen);

        colorMode(RGB);
        if (viewMode === 'creature') {
          const closeAmount = Math.max(0.05, 1 - bf * 0.95);
          noStroke();
          fill(220, 240, 255, 235); // cool white (cf. main:Creature.js l.8025)
          // Rotate par faceAngle puis squish sur l'axe radial (local x après rotation).
          // Le slit fermé reste aligné sur la tangente du contour à la face.
          push();
          translate(pos.x, pos.y);
          rotate(faceAngle);
          ellipse(0, 0, EYE_DIAMETER * closeAmount, EYE_DIAMETER);
          pop();
        } else {
          // debug : petit point jaune-blanc, distinct des vert dots colorés
          noStroke();
          fill(255, 240, 150, 220);
          circle(pos.x, pos.y, 5 / SCALE);
        }
        colorMode(HSB, 360, 100, 100, 255);
      }
    }
  }

  pop();

  if (showPairs) drawInteractionPairs();

  // ─── Overlay ───
  noStroke();
  fill(200);
  textSize(11);
  textAlign(LEFT, TOP);
  colorMode(RGB);

  let totalVerts = 0;
  for (const poly of ensemble.polygons) totalVerts += poly.n;

  const gridStats = showGrid && ensemble.bs > 0
    ? `Spatial hash: bs=${ensemble.bs.toFixed(3)} | grid ${ensemble.Nx}×${ensemble.Ny} | occupied ${ensemble.boxes.size}`
    : '';

  const pc = drawInteractionPairs.lastCounts;
  const pairsStats = showPairs
    ? `Pairs: rep ${pc.rep} (red) | hardening ${pc.hard} (yellow) | softening ${pc.soft} (green)`
    : '';

  const lines = [
    `PolyHoop JS — project-e bench`,
    `FPS: ${frameRate().toFixed(0)} | Polygons: ${ensemble.polygons.length} | Verts: ${totalVerts} | Substeps: ${CFG.substeps}`,
    `t = ${ensemble.t.toFixed(4)}`,
    ``,
    `[Click+drag]  drag a polygon`,
    `[Click]       select polygon (current: #${selectedIdx + 1})`,
    `[Arrows]      apply force to selected (F=${INTENT_FORCE})`,
    `[Space]       pause ${paused ? '(PAUSED)' : ''}`,
    `[R]           reset`,
    `[=]           spawn circle at cursor`,
    `[G]           spatial hash grid ${showGrid ? '(ON)' : '(off)'}`,
    `[I]           interaction pairs ${showPairs ? '(ON)' : '(off)'}`,
    `[B]           view mode: ${viewMode}`,
    drag ? `Dragging #${drag.polyIdx + 1}` : '',
    gridStats,
    pairsStats,
  ];
  let y = 10;
  for (const line of lines) { text(line, 10, y); y += 14; }
};

// ─── Interaction ───

window.mousePressed = function () {
  if (mouseButton === RIGHT) return;
  const sx = (mouseX - width / 2) / SCALE;
  const sy = (mouseY - height / 2) / SCALE;

  for (let p = ensemble.polygons.length - 1; p >= 0; p--) {
    if (ensemble.polygons[p].contains(sx, sy)) {
      selectedIdx = p;
      const c = ensemble.polygons[p].centroid();
      drag = { polyIdx: p, targetX: c.x, targetY: c.y, offsetX: c.x - sx, offsetY: c.y - sy };
      return;
    }
  }
  selectedIdx = -1;
};

window.mouseReleased = function () {
  drag = null;
};

window.keyPressed = function () {
  if (key === ' ' || keyCode === 32) {
    paused = !paused;
    return;
  }
  const k = typeof key === 'string' ? key.toLowerCase() : '';
  if (k === 'r') {
    ensemble = new Ensemble();
    ensemble.spawnCircle(-0.6, 0, 0.5, 48);
    ensemble.spawnCircle(0.6, 0, 0.5, 48);
    selectedIdx = 0;
    drag = null;
    return;
  }
  if (k === '=' || k === '+') {
    const sx = (mouseX - width / 2) / SCALE;
    const sy = (mouseY - height / 2) / SCALE;
    ensemble.spawnCircle(sx, sy, 0.5, 48);
    return;
  }
  if (k === 'g') {
    showGrid = !showGrid;
    return;
  }
  if (k === 'i') {
    showPairs = !showPairs;
    return;
  }
  if (k === 'b') {
    viewMode = (viewMode === 'creature') ? 'debug' : 'creature';
    return;
  }
};

window.mouseWheel = function (e) {
  const factor = e.delta > 0 ? 0.9 : 1.1;
  SCALE *= factor;
  SCALE = Math.max(20, Math.min(8000, SCALE));
  return false;
};

window.windowResized = function () { resizeCanvas(windowWidth, windowHeight); };
