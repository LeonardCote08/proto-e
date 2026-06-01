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
  ka:   1e5,     // area stiffness — back to PolyHoop default (était 1e6, trop rigide).
                 // Pour que la jointure puisse s'étendre au contact, le polygone doit
                 // pouvoir se déformer. Ratio kh/ka ~1 est le régime "tissue".
  kl:   1e4,     // edge contractility (penalizes stretch ≠ rest)
  gam:  1e3,     // line tension (penalizes total perimeter)
  kb:   0,       // bending stiffness (off for now)
  kr:   1e7,     // repulsion stiffness (overlap → push apart) — original PolyHoop default
  kh:   1e5,     // adhesion — assez fort pour retenir contact après drag release.
                 //   Ratio kh/ka = 1 (régime tissue PolyHoop). Force per vert au pic ~1000.
                 //   Avec ka=1e5 (souple), le polygone se déforme au contact au lieu de
                 //   snap-back. L'extension de jointure vient de la modulation l0 +
                 //   souplesse du polygone — pas juste de la traction.
  sh:   0.01,    // adhesion hardening zone
  ss:   0.01,    // adhesion softening zone
  mu:   0,       // dynamic friction (off for now)
  cv:   10,      // viscous damping rate
  cc:   30,      // collision damping rate
  dt:   1e-4,    // timestep
  substeps: 300, // substeps per rendered frame

  // ─── Mécanismes expérimentaux (défaut OFF = comportement actuel ; togglables) ───
  // Pilotés par le bench headless pour mesurer Brique 0/2. Le navigateur reste identique
  // tant qu'ils sont à false/0 ; Léonard peut les activer pour les sentir aussi.
  intentLocalized: false, // mécanisme 2 : intent appliqué aux verts EN CONTACT seulement,
                          //   force totale préservée (chaque vert de contact reçoit
                          //   ×n/contactCount). Même accél centroïde, distribution localisée
                          //   → "la créature se hale par sa surface qui touche".
  intentVRef:      0,     // B2 force-vitesse : si >0, intent ×= 1/(1+v/intentVRef). La traction
                          //   FAIBLIT quand v monte (frein négatif → plafonne la vitesse de glisse).
  dampVRef:        0,     // B2 amorti conditionnel : si >0, cv ×= 1/(1+v/dampVRef). L'amorti
                          //   CHUTE quand v monte (gagné par la vitesse → glisse préservée).
  lockRotation: false,    // LOCK DUR de rotation : projection de vitesse qui annule ω chaque
                          //   substep (v -= ω×r). Tue le tumble passif (couple de contact) ;
                          //   garde translation + déformation. L'orientation suit l'âme via le
                          //   regard (sFace), pas le couple. Distinct de ROT_DAMP (mou, asymptotique).
};

let SCALE = 200;           // simulation units → pixels (adjustable via scroll)
const INTENT_FORCE = 50;  // force magnitude for arrow keys
const DRAG_STIFFNESS = 1e4; // spring stiffness for drag (toward cursor)
const DRAG_DAMPING = 400;   // damping for drag spring (high = soft, no fling)
const HUES = [190, 30, 130, 320, 60, 260];

// ─── Eye tuning (modifiables à la main) ───
const EYE_INSET = 0.5;     // 0 = sur le contour, 1 = au centroïde. Plus haut = plus enfoui.
const EYE_DIAMETER = 0.03; // world units. ~10px à SCALE=200.
const INTER_EYE = 0.15;    // espacement arclength entre yeux voisins (~14° d'arc sur un cercle).

// ─── Background (modifiable à la main) ───
const BG_R = 8, BG_G = 10, BG_B = 14; // dark by default. Bump pour éclaircir, ajoute du B pour bleuter, etc.

// ─── Wander tuning (modifiables à la main) — étape 3a ───
const WANDER_FORCE        = 0;     // 0 pour le banc Brique 0 (Web) : isoler l'intent clavier
                                   //   stable, pas le wander bruité. Pilote aux flèches
                                   //   (INTENT_FORCE=100). Re-bumper à 5 pour réactiver
                                   //   l'autonomie après le test.
const WANDER_DISTANCE     = 0.3;   // Reynolds circle center distance (world units)
const WANDER_RADIUS       = 0.1;   // Reynolds circle jitter radius
const WANDER_THETA_STEP   = 0.15;  // max angular change per frame (radians)
const WANDER_GAIN_RISE    = 0.08;  // EMA rate quand stim monte (excitation rapide)
const WANDER_GAIN_DECAY   = 0.015; // EMA rate quand stim baisse (calme lent)
const WANDER_GAIN_FLOOR   = 0.05;  // gain ne descend jamais sous ça (micro-mouvements)
const STIM_BASE           = 0.05;  // niveau résiduel quand rien ne stimule (= floor)
const STIM_CONTACT_BUMP   = 0.5;     // 0.a — désactivé (était 0.5).
                                   //   Le contact synchronisait les gains des deux créatures
                                   //   (bump simultané) → renforçait block drift par construction.
                                   //   Test : observer si l'asymétrie EMA naturelle (driftSeed
                                   //   indépendants des Perlin) suffit à produire du sliding.
const SLIDE_DELAY         = 60;    // frames pour s_face rattraper le velocity heading.
                                   // CONSTANT (pas couplé au gain) — référence main: attraction
                                   // au "default salience" est constante (≈ 0.008 rad/frame).
                                   // Seul un gaze target high-salience accélérait sur main, et
                                   // on n'a pas de gaze targets en 3a.
const WANDER_VEL_THRESHOLD = 0.05; // |vel| sous lequel l'attraction velocity-→-sFace est OFF
const SFACE_DRIFT_RATE_CALM = 0.005; // drift Perlin de sFace par frame max QUAND CALME.
                                     // Scale linéairement vers 0 quand gain→1 (alert).
                                     // Logique : créature calme = drift erre/balaie le contour;
                                     // créature alerte = attraction velocity domine, drift suppressed.
                                     // Réf Web : compense l'absence de multi-source attraction (Step 3a
                                     // n'a que la velocity comme signal — découplage via drift au calme).

// ─── Step 3b — contact-as-rail tuning (modifiables à la main) ───
const INTENT_BOOST_CONTACT = 1.5;  // multiplier sur intent quand en contact (rail privilégié)
const INTENT_FORCE_FREE    = 1.0;  // multiplier en libre (baseline, pas pénalisé — l'asymétrie
                                   //   économique est dans le boost en contact, pas dans le penalty)
const CV_CONTACT_MULT      = 0.3;  // damping réduit aux verts en contact (cv_local = 3 vs 10)
                                   //   → préserve le momentum tangentiel → fronde au détachement
const ROT_DAMP             = 20;   // damping de la vitesse angulaire du polygone autour de son
                                   //   centroïde. Sur main, l'orientation était implicitement
                                   //   fixée par le réseau bilateral+cross-bridges. PolyHoop n'a
                                   //   pas ça → polygone pivote librement → dimer rotation (deux
                                   //   créatures liées par adhésion pivotent ensemble autour du
                                   //   joint au lieu que l'une slide sur l'autre).
                                   //   À 20 (vs 5 initial), suppression forte de la rotation
                                   //   individuelle, ce qui devrait aussi tuer la rotation dimère.
const L0_CONTACT_MULT      = 1.30; // les edges adjacents aux verts en contact relâchent leur
                                   //   longueur de repos de +30% → membrane locale s'allonge →
                                   //   plus de verts entrent dans la zone d'adhésion → cascade
                                   //   géométrique. "La chair s'épouse à l'autre", pas tirée.
const L0_LERP_RATE         = 0.1;  // transition douce du l0 modulé (ON et OFF), évite snap

// ─── Stage 0 diagnostic — wander formulation toggle ───
// Stage 0a : USE_ABP_WANDER = false + CFG.kh = 0 (test Reynolds isolé)
// Stage 0b : USE_ABP_WANDER = true  + CFG.kh = 0 (test ABP isolé)
// Comparaison post-Stage0 → diagnostic du mécanisme dominant.
const USE_ABP_WANDER     = false;  // false = Reynolds (current), true = ABP director.
                                   //   Reynolds : direction biaisée par velocity (feedback)
                                   //   ABP : direction = director angle, indépendant de velocity
const DIRECTOR_DIFFUSION = 0.005;  // rad/frame max, rotational noise du director ABP.
                                   //   Persistence length ~ v₀ / Dr.
                                   //   À 0.005 et v₀ ~0.3 wu/sec : τ_p ~ 1.5 sec (Web 1).

// ─── Étape 1 — Quenched heterogeneity au spawn (modifiables à la main) ───
// Chaque créature tire ses propres facteurs intrinsèques au spawn, brisant la
// symétrie particule-particule structurellement. Aligné avec "lignées,
// individualité" — opérationnalisation d'un principe déjà déclaré.
// Recherche prédit ratio v₀ ~2 nécessaire pour effet visible → spread ±30%.
const HETERO_V0_SPREAD = 0.6;      // ±30% sur v₀ (facteur propulsion par créature)
const HETERO_DR_SPREAD = 0.4;      // ±20% sur Dr (agilité rotationnelle)
const HETERO_KH_SPREAD = 0.6;      // ±30% sur kh (collante / fuyante)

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
        sOffset: offset, // position relative à sFace ; eye.s = (sFace + sOffset) % 1
        blinkOffset: (Math.random() - 0.5) * 0.06, // ±0.03 progress jitter
      });
    }

    // Étape 3a — état wander baseline.
    // wanderTheta : drift angulaire pour le random walk Reynolds
    // wanderGain  : niveau de "vivacité" de la créature, mis à jour via EMA asymétrique
    //               (excitation rapide RISE, calme lent DECAY). Start un peu actif.
    // wanderForceX/Y : recalculée une fois par draw frame dans updateWander(), appliquée
    //               uniform per-vertex à chaque substep dans step().
    // vInContact   : flag per-vert que computeInteractions met à true pour les paires
    //               non-self actives. Lu en début de frame suivante pour contact-as-stim.
    poly.wanderTheta = Math.random() * Math.PI * 2;
    poly.directorAngle = Math.random() * Math.PI * 2; // ABP director (Stage 0b)
    poly.wanderGain = 0.3;
    poly.wanderForceX = 0;
    poly.wanderForceY = 0;
    poly.driftSeed = Math.random() * 1000; // phase offset pour drift Perlin de sFace
    poly.vInContact = new Array(poly.n).fill(false);
    poly.l0_base = [...poly.l0]; // snapshot des longueurs de repos pour modulation 3b

    // Étape 1 — quenched heterogeneity : "personnalité" intrinsèque par créature.
    // v0Factor (vitesse de croisière), DrFactor (agilité rotationnelle), khFactor
    // (collante/fuyante). Brisure de symétrie particule-particule structurelle.
    poly.v0Factor = 1.0 + HETERO_V0_SPREAD * (Math.random() - 0.5); // ~0.7 à ~1.3
    poly.DrFactor = 1.0 + HETERO_DR_SPREAD * (Math.random() - 0.5); // ~0.8 à ~1.2
    poly.khFactor = 1.0 + HETERO_KH_SPREAD * (Math.random() - 0.5); // ~0.7 à ~1.3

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

      // B2 — amorti conditionnel : cv CHUTE quand la vitesse du centroïde monte (l'amorti
      //   faible est gagné par la vitesse, atteinte seulement par contact). OFF si 0.
      let dampFalloff = 1;
      if (CFG.dampVRef > 0) {
        let vx = 0, vy = 0;
        for (let i = 0; i < n; i++) { vx += poly.vvx[i]; vy += poly.vvy[i]; }
        const v = Math.sqrt(vx * vx + vy * vy) / n;
        dampFalloff = 1 / (1 + v / CFG.dampVRef);
      }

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

        // viscous damping (étape 3b — réduit aux verts en contact via CV_CONTACT_MULT
        // pour préserver le momentum tangentiel → fronde lisible au détachement)
        const cvMult = (poly.vInContact && poly.vInContact[i]) ? CV_CONTACT_MULT : 1.0;
        poly.vax[i] += -CFG.cv * cvMult * dampFalloff * poly.vvx[i];
        poly.vay[i] += -CFG.cv * cvMult * dampFalloff * poly.vvy[i];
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
      // Étape 1 — kh effectif = moyenne des khFactor des 2 créatures (heterogeneity)
      const khEff = CFG.kh * ((poly0.khFactor || 1) + (poly1.khFactor || 1)) / 2;
      if (drAbs < CFG.h + CFG.sh) {
        daDr += khEff * (CFG.h / drAbs - 1); // adhesion hardening
      } else {
        daDr += khEff * CFG.sh / CFG.ss * (1 - this.drmax / drAbs); // adhesion softening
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

    // Étape 3a — flag inContact pour les verts impliqués dans une paire non-self.
    // Lu en début de frame suivante par updateWander pour le contact-as-stim.
    if (p0 !== p1) {
      if (poly0.vInContact && i0 < poly0.vInContact.length) poly0.vInContact[i0] = true;
      if (poly1.vInContact) {
        if (i1 < poly1.vInContact.length) poly1.vInContact[i1] = true;
        if (v2Idx < poly1.vInContact.length) poly1.vInContact[v2Idx] = true;
      }
    }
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
      const n = poly.n;
      // 1. mise à jour des vitesses depuis les accélérations accumulées
      for (let i = 0; i < n; i++) {
        poly.vvx[i] += CFG.dt * poly.vax[i];
        poly.vvy[i] += CFG.dt * poly.vay[i];
      }
      // 2. LOCK DUR de rotation : retire EXACTEMENT la composante de rotation rigide du
      //    champ de vitesse (ω→0) AVANT la mise à jour des positions. Garde translation
      //    (Σ correction = 0) et déformation ; tue le tumble passif. cf. CFG.lockRotation.
      if (CFG.lockRotation) {
        let cx = 0, cy = 0;
        for (let i = 0; i < n; i++) { cx += poly.vx[i]; cy += poly.vy[i]; }
        cx /= n; cy /= n;
        let cross = 0, r2 = 0;
        for (let i = 0; i < n; i++) {
          const rx = poly.vx[i] - cx, ry = poly.vy[i] - cy;
          cross += rx * poly.vvy[i] - ry * poly.vvx[i];
          r2 += rx * rx + ry * ry;
        }
        if (r2 > 1e-9) {
          const omega = cross / r2;
          for (let i = 0; i < n; i++) {
            const rx = poly.vx[i] - cx, ry = poly.vy[i] - cy;
            poly.vvx[i] += omega * ry;   // v -= ω×r , avec ω×r = (-ω·ry, ω·rx)
            poly.vvy[i] -= omega * rx;
          }
        }
      }
      // 3. mise à jour des positions
      for (let i = 0; i < n; i++) {
        poly.vx[i] += CFG.dt * poly.vvx[i];
        poly.vy[i] += CFG.dt * poly.vvy[i];
      }
      poly.area();
    }
    this.t += CFG.dt;
  }

  // ─── Wander update (per draw frame, BEFORE the substeps loop) ───
  //
  // Étape 3a — pour chaque polygone :
  //   1. lit vInContact (état de la frame précédente, accumulé sur 300 substeps)
  //   2. compute creature velocity (avg vertex velocities)
  //   3. random walk wanderTheta (±WANDER_THETA_STEP)
  //   4. update stimLevel (base + bump si vert.inContact)
  //   5. update wanderGain via EMA asymétrique (rise rapide / decay lent)
  //   6. compute wanderForce (Reynolds : circleCenter par vel + displacement par theta)
  //   7. update sFace slide vers velocity heading (delay couplé à wanderGain)
  //   8. propage sFace dans les eye.s (eyes-lead-body comme sur main)
  //   9. reset vInContact pour accumuler à nouveau pendant les 300 substeps suivants
  //
  // La force calculée ici est appliquée 300 fois (une par substep) dans step().
  updateWander() {
    for (const poly of this.polygons) {
      // (1) Init/resize vInContact si nécessaire (remodel peut changer poly.n)
      if (!poly.vInContact || poly.vInContact.length !== poly.n) {
        poly.vInContact = new Array(poly.n).fill(false);
      }
      let anyContact = false;
      for (let i = 0; i < poly.n; i++) {
        if (poly.vInContact[i]) { anyContact = true; break; }
      }

      // (2) Creature velocity = moyenne des vertex velocities
      let velX = 0, velY = 0;
      for (let i = 0; i < poly.n; i++) {
        velX += poly.vvx[i];
        velY += poly.vvy[i];
      }
      velX /= poly.n;
      velY /= poly.n;
      const velMag = Math.sqrt(velX * velX + velY * velY);

      // (3) wanderTheta random walk (Reynolds path)
      if (poly.wanderTheta === undefined) poly.wanderTheta = Math.random() * Math.PI * 2;
      poly.wanderTheta += (Math.random() * 2 - 1) * WANDER_THETA_STEP * (poly.DrFactor || 1);

      // (3b) directorAngle drift (ABP path) — INDÉPENDANT de la velocity (pas de feedback)
      if (poly.directorAngle === undefined) poly.directorAngle = Math.random() * Math.PI * 2;
      poly.directorAngle += (Math.random() * 2 - 1) * DIRECTOR_DIFFUSION * (poly.DrFactor || 1);

      // (4) Stim level
      const stimLevel = STIM_BASE + (anyContact ? STIM_CONTACT_BUMP : 0);

      // (5) wanderGain EMA asymétrique
      if (poly.wanderGain === undefined) poly.wanderGain = 0.3;
      const target = Math.max(WANDER_GAIN_FLOOR, stimLevel);
      const rate = (target > poly.wanderGain) ? WANDER_GAIN_RISE : WANDER_GAIN_DECAY;
      poly.wanderGain += (target - poly.wanderGain) * rate;

      // (6) Wander direction — branche selon USE_ABP_WANDER
      let wvX, wvY;
      if (USE_ABP_WANDER) {
        // ABP : direction = director, indépendant de velocity.
        // Pas de feedback velocity → wander, donc pas d'alignement implicite
        // à la Vicsek au contact (qui produit le block drift sur Reynolds).
        wvX = Math.cos(poly.directorAngle);
        wvY = Math.sin(poly.directorAngle);
      } else {
        // Reynolds : circle center biaisé par velocity + displacement par theta.
        // 0.b — BYPASS du couplage velocity→direction quand en contact (anyContact).
        //   En contact, A.vel ≈ B.vel (dimère uni). Si on tire la direction du wander
        //   de la velocity, les deux créatures convergent vers la même direction →
        //   synchronisation Vicsek → block drift renforcé.
        //   Force le path theta-pur en contact pour préserver l'asymétrie des wanderTheta
        //   indépendants. "En libre suit le mouvement, en contact suit l'humeur interne."
        let circleCenterX, circleCenterY;
        if (anyContact || velMag <= WANDER_VEL_THRESHOLD) {
          circleCenterX = Math.cos(poly.wanderTheta) * WANDER_DISTANCE;
          circleCenterY = Math.sin(poly.wanderTheta) * WANDER_DISTANCE;
        } else {
          circleCenterX = (velX / velMag) * WANDER_DISTANCE;
          circleCenterY = (velY / velMag) * WANDER_DISTANCE;
        }
        const dispX = Math.cos(poly.wanderTheta) * WANDER_RADIUS;
        const dispY = Math.sin(poly.wanderTheta) * WANDER_RADIUS;
        wvX = circleCenterX + dispX;
        wvY = circleCenterY + dispY;
      }
      const wMag = Math.sqrt(wvX * wvX + wvY * wvY);

      // (6b) Étape 3b — contact-as-rail.
      //   - calcule la normale sortante moyenne aux verts en contact
      //   - projette la direction d'intent sur la tangente si intent · n > 0
      //     (pousse VERS l'autre → ne peut que glisser tangentiellement)
      //   - laisse passer si intent · n < 0 (s'éloigne → peut décrocher librement)
      //   - applique asymétrie : ×INTENT_BOOST_CONTACT en contact, ×INTENT_FORCE_FREE en libre
      let nox = 0, noy = 0, contactCount = 0;
      const cen = poly.centroid();
      for (let i = 0; i < poly.n; i++) {
        if (poly.vInContact[i]) {
          nox += poly.vx[i] - cen.x;
          noy += poly.vy[i] - cen.y;
          contactCount++;
        }
      }
      let nMag = 0;
      if (contactCount > 0) {
        nMag = Math.sqrt(nox * nox + noy * noy);
        if (nMag > 0.001) { nox /= nMag; noy /= nMag; }
      }

      if (wMag > 0.001) {
        let wdX = wvX / wMag;
        let wdY = wvY / wMag;
        let mult = INTENT_FORCE_FREE;
        if (contactCount > 0 && nMag > 0.001) {
          mult = INTENT_BOOST_CONTACT;
          // Projection STRICTE : tout composant normal (inward OU outward) zéro.
          // Le contact est un rail à 1 DoF. Détachement vient de la fronde
          // (momentum tangentiel qui finit par dépasser la rétention adhesive
          // quand la courbure du contour fait diverger la trajectoire idéale),
          // pas d'un "intent de pousser perpendiculaire".
          const dotN = wdX * nox + wdY * noy;
          wdX -= dotN * nox;
          wdY -= dotN * noy;
        }
        const v0f = poly.v0Factor || 1; // Étape 1 — heterogeneity
        poly.wanderForceX = wdX * WANDER_FORCE * v0f * poly.wanderGain * mult;
        poly.wanderForceY = wdY * WANDER_FORCE * v0f * poly.wanderGain * mult;
      } else {
        poly.wanderForceX = 0;
        poly.wanderForceY = 0;
      }

      // Compute attention level (0 = calme, 1 = alerte) — partagé par 7a (attraction)
      // et 7b (drift). En Step 3a, c'est ce qui découple les eyes de la velocity quand
      // la créature est calme : alerte = attraction domine ; calme = drift erre.
      const tAttn = (poly.wanderGain - WANDER_GAIN_FLOOR) / (1 - WANDER_GAIN_FLOOR);
      const tClamp = Math.max(0, Math.min(1, tAttn));

      // (7a) sFace attraction vers velocity heading — seulement quand velocity meaningful.
      // Delay CONSTANT (par opposition à main: attraction au default salience est constante).
      // Le découplage régime calme/alerte se fait via (7b) drift weight, pas via attraction speed.
      if (velMag > WANDER_VEL_THRESHOLD) {
        const targetHeading = Math.atan2(velY, velX);
        const targetS = ((targetHeading / (Math.PI * 2)) + 1) % 1;
        let dS = targetS - poly.sFace;
        if (dS > 0.5) dS -= 1;
        if (dS < -0.5) dS += 1;
        poly.sFace = (poly.sFace + dS / SLIDE_DELAY + 1) % 1;
      }

      // (7b) Drift Perlin sur sFace — pondéré par (1 - tClamp).
      // Au calme (tClamp=0) : drift max → eyes balaient le contour ("la créature scrute").
      // À l'alerte (tClamp=1) : drift nul → attraction velocity domine seule ("focus").
      // C'est ce qui découple les eyes de la velocity en l'absence de multi-source attraction.
      const driftWeight = 1 - tClamp;
      const noiseT = (typeof frameCount !== 'undefined' ? frameCount : 0) * 0.012 + poly.driftSeed;
      const driftSignal = (noise(noiseT) - 0.5) * 2; // [-1, 1]
      poly.sFace = (poly.sFace + driftSignal * SFACE_DRIFT_RATE_CALM * driftWeight + 1) % 1;

      // (8) Propage sFace dans les eyes (eye.s = sFace + sOffset)
      if (poly.eyes) {
        for (const eye of poly.eyes) {
          if (eye.sOffset !== undefined) {
            eye.s = (poly.sFace + eye.sOffset + 1) % 1;
          }
        }
      }

      // (8b) Étape 3b — modulation l0 pour les edges adjacents aux verts en contact.
      // Pour chaque edge i (de vert i à vert i+1) : si i OU i+1 est en contact, target
      // l0 = base × L0_CONTACT_MULT. Sinon target = base. Lerp progressif (anti-snap).
      // Effet : membrane locale se relâche au contact, plus de verts entrent dans la
      // zone d'adhésion, jointure s'étend "activement" via la déformation membranaire.
      if (!poly.l0_base || poly.l0_base.length !== poly.n) {
        poly.l0_base = [...poly.l0]; // re-snapshot si remodel a changé n
      }
      for (let i = 0; i < poly.n; i++) {
        const j = (i + 1) % poly.n;
        const edgeInContact = poly.vInContact[i] || poly.vInContact[j];
        const targetL0 = poly.l0_base[i] * (edgeInContact ? L0_CONTACT_MULT : 1.0);
        poly.l0[i] += (targetL0 - poly.l0[i]) * L0_LERP_RATE;
      }

      // (9) Reset vInContact pour accumuler pendant les substeps suivants
      poly.vInContact.fill(false);
    }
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

    // Étape 3a — wander force uniform per-vertex (calculée une fois par draw frame
    // dans updateWander, appliquée 300 fois par substep).
    for (const poly of this.polygons) {
      const fx = poly.wanderForceX;
      const fy = poly.wanderForceY;
      if (fx === undefined || (fx === 0 && fy === 0)) continue;
      for (let i = 0; i < poly.n; i++) {
        poly.vax[i] += fx;
        poly.vay[i] += fy;
      }
    }

    // Intent per-créature — DÉCOUPLÉ de l'UI (était : lecture clavier + selectedIdx ici).
    // poly.intentX/intentY = force d'intent BRUTE (avant mult), posée une fois par frame
    // par la couche d'input : clavier → draw() (navigateur), ou scénario → bench headless.
    // Appliquée 300×/substep ici, avec asymétrie économique + projection rail au contact.
    // "L'intent appartient à la créature, pas à l'UI" (WORLD : fx_intent per-vertex).
    for (const poly of this.polygons) {
      let fx = poly.intentX || 0, fy = poly.intentY || 0;
      if (fx === 0 && fy === 0) continue;

      // Compute contact state (utilisé pour mult ET projection)
      let nox = 0, noy = 0, contactCount = 0;
      const c = poly.centroid();
      for (let i = 0; i < poly.n; i++) {
        if (poly.vInContact[i]) {
          nox += poly.vx[i] - c.x;
          noy += poly.vy[i] - c.y;
          contactCount++;
        }
      }

      // Asymétrie économique : ×INTENT_BOOST_CONTACT en contact (rail privilégié),
      // ×INTENT_FORCE_FREE en libre.
      const mult = contactCount > 0 ? INTENT_BOOST_CONTACT : INTENT_FORCE_FREE;
      fx *= mult;
      fy *= mult;

      // B2 — force-vitesse : la traction FAIBLIT quand la vitesse du centroïde monte
      //   (frein négatif → plafonne la vitesse de glisse au lieu d'emballer). OFF si 0.
      if (CFG.intentVRef > 0) {
        let vx = 0, vy = 0;
        for (let i = 0; i < poly.n; i++) { vx += poly.vvx[i]; vy += poly.vvy[i]; }
        const v = Math.sqrt(vx * vx + vy * vy) / poly.n;
        const falloff = 1 / (1 + v / CFG.intentVRef);
        fx *= falloff;
        fy *= falloff;
      }

      // En contact : projection STRICTEMENT TANGENTIELLE (composante normale → 0).
      if (contactCount > 0) {
        const nMag = Math.sqrt(nox * nox + noy * noy);
        if (nMag > 0.001) {
          nox /= nMag;
          noy /= nMag;
          const dotN = fx * nox + fy * noy;
          fx -= dotN * nox;
          fy -= dotN * noy;
        }
      }

      // Application — mécanisme 1 (uniforme) ou 2 (localisé aux verts de contact).
      // Mécanisme 2 : force totale préservée (×n/contactCount) → même accél centroïde,
      // mais distribution localisée → couple + déformation locale = "se hale par la surface".
      if (CFG.intentLocalized && contactCount > 0) {
        const w = poly.n / contactCount;
        for (let i = 0; i < poly.n; i++) {
          if (poly.vInContact[i]) {
            poly.vax[i] += fx * w;
            poly.vay[i] += fy * w;
          }
        }
      } else {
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

    // pin: même ressort que le drag mais cible FIXE (poly.pinX/Y), pas le curseur.
    // Toggle au clic droit → tient l'ancrage sans maintien. Contraint le centroïde ;
    // B peut se déformer/pivoter localement sous A (étalement désiré), centroïde tenu.
    for (const poly of this.polygons) {
      if (!poly.pinned) continue;
      const c = poly.centroid();
      const dx = poly.pinX - c.x;
      const dy = poly.pinY - c.y;
      for (let i = 0; i < poly.n; i++) {
        poly.vax[i] += DRAG_STIFFNESS * dx - DRAG_DAMPING * poly.vvx[i];
        poly.vay[i] += DRAG_STIFFNESS * dy - DRAG_DAMPING * poly.vvy[i];
      }
    }

    // Étape 3b — rotational damping. Sur main l'orientation était fixe (réseau bilateral+
    // cross-bridges l'enforçait implicitement). PolyHoop n'a pas ça : sous force asymétrique
    // (contact d'un côté + intent), le polygone pivote autour de l'ancrage au lieu de glisser.
    // On extrait ω = vitesse angulaire moyenne autour du centroïde, et on applique une force
    // counter-rotation per-vert. Translation pure → ω = 0 → pas de damping. Rotation pure
    // → ω = vraie vitesse angulaire → damping efficient.
    for (const poly of this.polygons) {
      const n = poly.n;
      let cx = 0, cy = 0;
      for (let i = 0; i < n; i++) { cx += poly.vx[i]; cy += poly.vy[i]; }
      cx /= n; cy /= n;
      let crossSum = 0, r2Sum = 0;
      for (let i = 0; i < n; i++) {
        const rx = poly.vx[i] - cx;
        const ry = poly.vy[i] - cy;
        crossSum += rx * poly.vvy[i] - ry * poly.vvx[i];
        r2Sum += rx * rx + ry * ry;
      }
      if (r2Sum < 1e-9) continue;
      const omega = crossSum / r2Sum;
      for (let i = 0; i < n; i++) {
        const rx = poly.vx[i] - cx;
        const ry = poly.vy[i] - cy;
        poly.vax[i] += ROT_DAMP * omega * ry;
        poly.vay[i] += -ROT_DAMP * omega * rx;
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
    // Couche d'input — clavier → intent de la créature sélectionnée, AVANT la physique.
    // L'intent est une propriété de la créature (poly.intentX/intentY) ; step() le
    // consomme. Le bench headless écrit le MÊME champ → chemin de code identique.
    for (const poly of ensemble.polygons) { poly.intentX = 0; poly.intentY = 0; }
    if (selectedIdx >= 0 && selectedIdx < ensemble.polygons.length) {
      const poly = ensemble.polygons[selectedIdx];
      if (keyIsDown(LEFT_ARROW))  poly.intentX -= INTENT_FORCE;
      if (keyIsDown(RIGHT_ARROW)) poly.intentX += INTENT_FORCE;
      if (keyIsDown(UP_ARROW))    poly.intentY -= INTENT_FORCE;
      if (keyIsDown(DOWN_ARROW))  poly.intentY += INTENT_FORCE;
    }

    // Étape 3a — update wander state une fois par draw frame
    // (theta, gain, force vector, sFace slide, eye s propagation)
    ensemble.updateWander();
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

    // Marqueur PIN — anneau cyan au centroïde si épinglé (clic droit).
    if (poly.pinned) {
      const cp = poly.centroid();
      colorMode(RGB);
      noFill();
      stroke(120, 230, 255, 235);
      strokeWeight(2 / SCALE);
      circle(cp.x, cp.y, 22 / SCALE);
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
    `[L-click+drag]  select + drag (sel: #${selectedIdx + 1})`,
    `[R-click]       toggle PIN (ancre fixe, sans maintien)`,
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
  const sx = (mouseX - width / 2) / SCALE;
  const sy = (mouseY - height / 2) / SCALE;

  // Clic DROIT = toggle PIN : épingle/désépingle un polygone à sa position courante,
  // SANS changer selectedIdx et SANS maintien (ergonomie trackpad). Banc Brique 0 :
  // épingler B (ancrage parfait connu) tout en pilotant A (selectedIdx) aux flèches.
  if (mouseButton === RIGHT) {
    for (let p = ensemble.polygons.length - 1; p >= 0; p--) {
      if (ensemble.polygons[p].contains(sx, sy)) {
        const poly = ensemble.polygons[p];
        if (poly.pinned) {
          poly.pinned = false;
        } else {
          const c = poly.centroid();
          poly.pinned = true;
          poly.pinX = c.x;
          poly.pinY = c.y;
        }
        return;
      }
    }
    return;
  }

  // Clic GAUCHE = sélection + drag (comportement standard).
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

// ─── Export headless (Node) — zéro effet dans le navigateur (module undefined). ───
// Permet à un banc de test Node de charger la physique sans le rendu p5.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CFG, Polygon, Ensemble };
}
