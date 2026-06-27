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

  // ─── Test keystone : milieu RFT (drag anisotrope sans fluide) + actionneur de stroke ───
  // Question : un stroke non-réciproque (déformation interne, Σforce=0) transporte-t-il le
  // COM ? Sous amorti ISOTROPE (dragAniso=1) → non (le mur : seule source = -cv·v_COM).
  // Sous amorti ANISOTROPE (dragAniso>1, c_⊥>c_∥ par edge = Resistive Force Theory) → le
  // milieu rectifie la déformation en poussée nette → NAGE. Tout défaut OFF (navigateur/bench
  // inchangés). Piloté par le probe headless.
  dragAniso:    1,     // ratio c_⊥/c_∥ de l'amorti. 1 = isotrope (= actuel). >1 = RFT.
  strokeAmp:    0,     // amplitude de l'onde de l0 (actionneur interne). 0 = off.
  strokeM:      1,     // nombre de longueurs d'onde de l'onde autour du périmètre.
  strokeOmega:  0,     // avance de phase de l'onde par frame-draw (rad). 0 = onde figée.
  strokeReciprocal: false, // true = onde stationnaire (réciproque → ne doit PAS nager même aniso).
  strokeLambda: 0,         // >0 : longueur d'onde ABSOLUE (wu) au lieu de strokeM·étendue —
                           //   pour comparer des géométries à actionneur constant (geometry gate).
  freezeRemodel: false,    // true = skip remodel() : gèle la topologie (anti-leak momentum pour le test).

  // ─── Stage 2 — actionneurs de nage en DÉPLACEMENT (ressort raide vers une forme-cible) ───
  // Recherche : l'amoeboïde Farutin/Wu = déformation NORMALE non-réciproque mode-2+3 en QUADRATURE,
  // displacement-driven (cinématique prescrite → anisotropie monotone, pas l'artefact force/c_⊥).
  // Cible recentrée sur le COM courant + Σforce retirée → modes ≥2 ne déplacent pas le centroïde
  // → sous iso, translation EXACTEMENT 0 (mur). Régime propre : strokeOmega ~3e-4 rad/substep
  // (f·τ<0.1). Mutuellement exclusifs entre eux ET avec le transverse legacy (strokeAmp>0).
  strokeMode23:  false,    // amoeboïde mode-2+3 quadrature (radial) — texture "heave"
  strokeTravelN: 0,        // >0 : onde voyageuse radiale mode-n unique (démo : TOURNE, ne translate pas)
  strokeFlag:    false,    // onde flagellaire transverse (lab-y le long de l'axe long) — "lisse" translatant
  strokeA2:      0.12,     // amplitude radiale mode-2 (×R0) / amplitude générique (travel, flagellar)
  strokeA3:      0.12,     // amplitude radiale mode-3 (×R0) — quadrature avec mode-2
  strokeK:       3000,     // raideur du ressort displacement-driven vers la cible
  strokeKd:      0,        // amorti du ressort (sur vitesse RELATIVE au COM → conserve le momentum)
  strokeKind: 'amoeboid',  // mode23 : 'amoeboid' = patrons FIXES cos2θ,cos3θ × amplitudes cos(ψ),sin(ψ)
                           //   (Farutin/Wu, heave) ; 'traveling' = cos(2θ−ψ)+cos(3θ−ψ) (lisse) ;
                           //   'standing' = (cos2θ+cos3θ)·cos(ψ) (réciproque → contrôle négatif, nage 0)
  strokeAreaConserve: false, // retirer l'offset d'aire ½(a2²+a3²) (anti-combat ka)
  strokeLogThrust: false,  // logger a_COM (accél du COM) par substep dans poly._thrustLog (texture)
};

let SCALE = 200;           // simulation units → pixels (adjustable via scroll)
let panX = 0, panY = 0;    // offset de pan (pixels écran) — permet le zoom ancré sur le curseur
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
const WANDER_FORCE        = 0;     // 0 pour isoler l'intent clavier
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

// ─── Point-œil PARAMÉTRIQUE : presets REPOS ↔ ÉVEILLÉ, interpolés par `arousal` (0→1). ───
// À l'échelle du point (quelques px) seule la DYNAMIQUE du point porte : présence/luminance (le
// blink/sommeil = fade de vis, PAS une paupière sous-pixel), micro-jitter (plancher vivant), drift/track.
// Valeurs = points de départ, à régler à l'œil.
const EYE_REST  = { vis: 0.62, lum: 0.5, drift: 0.0, jitter: 0.5, blinkDur: 1.3, blinkGap: 9 };  // dim + fermetures RARES et lourdes + quasi-immobile. gap élevé (9) :
                                                                                                  // le repos doit transitionner MOINS que l'éveil (grammaire duty-cycle), sinon
                                                                                                  // la colonie dézoomée lit « éveillée-calme » (1:20)
const EYE_ALERT = { vis: 1.0,  lum: 1.0, drift: 1.0, jitter: 1.0, blinkDur: 0.22, blinkGap: 4.5 }; // plein + blink crisp + balayage — désormais PLUS actif que le repos (~2× les transitions)
function eyePreset(a) {
  const l = (k) => EYE_REST[k] + (EYE_ALERT[k] - EYE_REST[k]) * a;
  return { vis: l('vis'), lum: l('lum'), drift: l('drift'), jitter: l('jitter'), blinkDur: l('blinkDur'), blinkGap: l('blinkGap') };
}

// ─── Le point-œil au repos : loi 'hybrid' (les deux grammaires, une par état) ───
// Loi 'alpha' (le FANTÔME) : lum dans l'alpha → la présence elle-même respire.
//   « lit somnolente » vue seule, MAIS défaut objectif : somnolente de PRÈS, morte de LOIN
//   (1.3 px à 29 % < seuil périphérique à z55).
// Loi 'color' (la BRAISE) : alpha ← vis seul (ouvert = opaque), lum ← COULEUR (braise→étincelle).
//   Endormie-vivante à toute distance, moins spectrale de près. Réveil = embrasement (vs
//   apparition ex nihilo pour le fantôme — plus dramatique).
// 'hybrid' (DÉFAUT) combine les deux, une grammaire par état :
//   Dormante = FANTÔME α73 (la transparence respire) ; éveillée = BRAISE .40 OPAQUE (point
//   solide gris-bleu, pas l'étincelle pleine — moins étoilé à 50). Crossfade des deux rendus
//   par `arousal` : le réveil = une SOLIDIFICATION (le scintillement diffus se condense).
// (Écartés : braise .70 / α170 « trop étoilés-dépassés » ; blink→vide ne fonctionne pas visuellement.)
const EYE_EMBER = [90, 95, 105];   // braise : éteint mais solide
const EYE_SPARK = [220, 240, 255]; // étincelle froide : la couleur du fantôme (et l'ancien éveil)
const EYE_VARIANTS = [
  { name: 'HYBRIDE : dort fantôme α73 → veille braise .40', law: 'hybrid', restVis: 0.62, restLum: 0.50, wakeLum: 0.40 },
  { name: 'braise .55 opaque',                law: 'color', restVis: 1.0,  restLum: 0.55 },
  { name: 'FANTÔME α73 (loi d\'origine)',     law: 'alpha', restVis: 0.62, restLum: 0.50 },
  { name: 'fantôme α110 (somnolente calibrée)', law: 'alpha', restVis: 0.62, restLum: 0.75 },
  { name: 'braise .40 opaque',                law: 'color', restVis: 1.0,  restLum: 0.40 },
  { name: 'braise .55 + plancher 1.5px',      law: 'color', restVis: 1.0,  restLum: 0.55, floorPx: 1.5 },
];
let eyeVariant = 0;
function applyEyeVariant(i) {
  eyeVariant = ((i % EYE_VARIANTS.length) + EYE_VARIANTS.length) % EYE_VARIANTS.length;
  const v = EYE_VARIANTS[eyeVariant];
  EYE_REST.vis = v.restVis; EYE_REST.lum = v.restLum; // le reste du preset (blinks lourds, immobilité) ne bouge pas
}
applyEyeVariant(0);

const EYE_FLOOR_PX = 1.2; // plancher GLOBAL du point à l'écran — jamais sous le pixel, la sémantique
                          // passe dans α + rythme. INACTIF à z55 (1.31 px > 1.2).

// ─── FLASH DINOFLAGELLÉ (gabarit Widder & Case 1981) : onset asymétrique au réveil ─────────────
// Le réveil actuel (ease doux) fait monter arousal en exponential-approach vers eComplete — lisible
// de près, mais de loin le canal transitoire parafovéal (~19 Hz, haut gain) voit mieux un ONSET
// rapide qu'un fondu. Le flash ajoute une crête RENDER-ONLY au moment du franchissement de seuil :
// attaque ~2 frames (33 ms) → pic → déclin exponentiel ~200 ms, total ~250 ms. L'arousal et le
// relais ne changent pas ; seul arEff voit le spike. Le résultat : un point qui « claque » puis se
// pose à son eComplete. Toggle G — l'A/B avec l'ease seul tranche : le flash recrute-t-il mieux
// le lointain, ou lit-il « réflexe mécanique » au lieu de « réveil vivant » ?
const FLASH_ATTACK = 0.033; // s — montée (2 frames @ 60 FPS)
const FLASH_DECAY  = 0.22;  // s — déclin exponentiel (~90 % en 200 ms, queue à ~300 ms)
const FLASH_PEAK   = 1.0;   // overshoot d'arEff au pic (1.0 = étincelle pleine)
let flashOn = true;          // toggle G
                                     // Scale linéairement vers 0 quand gain→1 (alert).
                                     // Logique : créature calme = drift erre/balaie le contour;
                                     // créature alerte = attraction velocity domine, drift suppressed.
                                     // compense l'absence de multi-source attraction (Step 3a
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
                                   //   À 0.005 et v₀ ~0.3 wu/sec : τ_p ~ 1.5 sec (temps de persistance).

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

// ─── Mode observation (visualisation des findings Stage 2 : nage RFT) ───
// Scènes-présets (touches 1-5), réglages live des nageurs, traînées, HUD avec U mesuré.
let obsScene = 'contact';     // scène courante (boot = contact, l'historique)
let obsTrails = true;         // traînées ON/OFF (touche T)
let showHelp = false;         // overlay des raccourcis (touche ?)
let helpX = null, helpY = null; // position écran de l'overlay (null = défaut, côté droit)
let helpDrag = null;          // état de drag de l'overlay : { dx, dy } | null
let helpRect = null;          // bornes écran de l'overlay (hit-test du drag), posées par drawHelp
const obs = { a: 0.18, f: 1.0, aniso: 4, mode: 'amoeboid' }; // réglages live communs aux nageurs
const OBS_MODES = ['amoeboid', 'flagellar']; // cycle via M. traveling éliminé ; standing = contrôle
                                             // réciproque (ne nage pas) → hors cycle, dispo en headless.
let frondeAnchor = { x: 0, y: 0 }; // centre du rim (ancrage) pour le drive orbital de la scène fronde
let frondeF = 40;                  // force du drive tangentiel (réglable S/D dans la scène fronde)
let callGlow = { x: 4, y: -1 };    // position de la lueur (scène appel) — suit le curseur
let callFrozen = false;            // 'f' (scène appel) fige la lueur → test du rasoir : source fixe
let wedgeSpeed = 0.1;              // scène wedge : DOUCEUR du pin de V (= pinK, réglable S/D ∈ [0.02,0.5]) — bas = registre lent/yearning façon scène 9 ; banc : 0.1 flue+serpente+couture (1 = réf banc, fonce ; hors plage S/D)
let recorder = null;              // CCapture (touche C) : enregistre frame-par-frame → vidéo fluide même à 0-1 FPS de calcul (découple calcul/lecture)
let colonyPhase = '';              // scène colony : '' | 'settling' (agrégation) | 'awake'
let colonySettle = 0;              // compteur de frames de la phase settling (agrégation scène colony)
let colonyFrozen = false;          // scène colony (touche V) : fige les corps (skip physique) en gardant le regard → juger les yeux à 60 FPS
const GAZE_RATE = 2.0;             // vitesse du regard (1/s) — approche exponentielle drowsy, indépendante du framerate
let travSwimmer = null;            // scène traverse : LE nageur (la voyageuse) — seul corps en physique sous gel (le swap)
let travSeedR = 3.5;               // scène traverse : portée du seed du relais (wu, réglable S/D) — « à quelle distance commence-t-elle à être vue »
                                   //   (le 1.6 de la scène 9 est calibré pour un curseur qui PLONGE : première cellule à ~0.3 wu de gap = zéro anticipation)
let sizeSpread = 1.0;              // scène colony : amplitude de la POLYDISPERSITÉ de taille (dial O/P). 0 = mono r=0.5 ; 1 = r∈[0.42,0.60]. Persiste au reload.
const NOOP_CI = function () {};    // court-circuit de computeInteractions pendant le swap (cf. bloc substeps)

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
// déformé, puis pousse EYE_INSET (0.5 = mi-rayon) vers le centroïde pour
// mettre l'œil DANS la chair.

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

// Arclength-fraction du contour qui POINTE dans la direction `ang` depuis (cx,cy).
// eye.s / sFace sont ancrés par ARCLENGTH ; sur un corps DÉFORMÉ, arclength ≠ angle — donc viser
// un angle via s=ang/2π (vrai seulement pour un cercle) rate la cible et rend certaines tranches
// angulaires inaccessibles. On rend l'arclength du vertex le mieux aligné en angle.
function faceSAt(poly, cx, cy, ang) {
  const n = poly.n;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const cum = new Array(n), seg = new Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) { cum[i] = total; const j = (i + 1) % n; seg[i] = Math.hypot(poly.vx[j] - poly.vx[i], poly.vy[j] - poly.vy[i]); total += seg[i]; }
  // RAY-CAST depuis le centroïde dans la direction `ang` : 1re arête croisée (t>0, s∈[0,1]).
  // → le point de contour EXACTEMENT dans la direction du curseur ; sa position angulaire = celle du
  // curseur → suivi angulaire UNIFORME, pas de stick (le closest-vertex quantifiait et collait).
  let bestT = Infinity, bestArc = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = poly.vx[i], ay = poly.vy[i];
    const dx = poly.vx[j] - ax, dy = poly.vy[j] - ay;
    const det = dx * uy - dy * ux;
    if (Math.abs(det) < 1e-12) continue;        // arête parallèle au rayon
    const ex = ax - cx, ey = ay - cy;
    const t = (dx * ey - dy * ex) / det;         // distance le long du rayon (sortant si > 0)
    const s = (ux * ey - uy * ex) / det;         // position sur l'arête [0,1]
    if (t > 1e-9 && s >= 0 && s <= 1 && t < bestT) { bestT = t; bestArc = cum[i] + s * seg[i]; }
  }
  return (total > 1e-9 && bestT < Infinity) ? bestArc / total : 0;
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
    poly.spawnR = r; // taille intrinsèque au spawn — lue par le relais (seuil radius-aware) et le rendu de l'œil (bauplan ∝ taille). La déformation foam ne la change pas.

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

    // État du point-œil PARAMÉTRIQUE (machine arousal/gazeWeight ; cf. EYE_REST/EYE_ALERT).
    poly.arousal = 1;             // 0 = sommeil, 1 = éveil (le cadran ; la scène colony le met à 0)
    poly.gazeWeight = 0;          // 0 = idle, 1 = fixe une cible (l'attention — ORTHOGONAL à arousal)
    poly.blinkT = Math.random() * 4; // s avant le prochain blink (phase désync par créature)
    poly.blinkP = -1;             // <0 = pas en blink ; 0..1 = excursion de vis
    poly._eyeVis = 1; poly._eyeLum = 1;
    // Flash dinoflagellé (render-only, déclenché au franchissement de seuil du relais)
    poly._flashT = -1; poly._flashEnv = 0; poly._arPrev = 0;

    poly.eyes = [];
    for (let i = 0; i < eyeCount; i++) {
      const offset = startOffset + i * INTER_EYE;
      poly.eyes.push({
        s: (sFace + offset + 1) % 1,
        sOffset: offset, // position relative à sFace ; eye.s = (sFace + sOffset) % 1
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
        const cvBase = CFG.cv * cvMult * dampFalloff;
        // anisotropie : par-créature (poly.swim.aniso, navigateur) ou globale (CFG.dragAniso, bench)
        const aniso = (poly.swim && poly.swim.aniso !== undefined) ? poly.swim.aniso : CFG.dragAniso;
        if (aniso === 1) {
          // isotrope (comportement actuel)
          poly.vax[i] += -cvBase * poly.vvx[i];
          poly.vay[i] += -cvBase * poly.vvy[i];
        } else {
          // anisotrope (RFT) : décompose v en tangent local (corde prev→next, k→j) / normal.
          // amortit c_∥=cvBase le long du contour, c_⊥=cvBase·dragAniso perpendiculaire.
          // Σ drag ≠ f(v_COM) → le milieu rectifie la déformation non-réciproque en poussée.
          let tx = poly.vx[j] - poly.vx[k], ty = poly.vy[j] - poly.vy[k];
          const tl = Math.sqrt(tx * tx + ty * ty);
          if (tl > 1e-9) {
            tx /= tl; ty /= tl;
            const vpar = poly.vvx[i] * tx + poly.vvy[i] * ty;
            const vpx = vpar * tx, vpy = vpar * ty;                 // composante tangentielle
            const vqx = poly.vvx[i] - vpx, vqy = poly.vvy[i] - vpy; // composante normale
            const cPer = cvBase * aniso;
            poly.vax[i] += -(cvBase * vpx + cPer * vqx);
            poly.vay[i] += -(cvBase * vpy + cPer * vqy);
          } else {
            poly.vax[i] += -cvBase * poly.vvx[i];
            poly.vay[i] += -cvBase * poly.vvy[i];
          }
        }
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

    const fDamp = -CFG.cc * dndvDr; // collision damping (normal)
    let fElastic = 0;               // force normale ÉLASTIQUE (répulsion>0 / adhésion<0) — sert de CHARGE pour μ

    if (drAbs < CFG.h) {
      fElastic = CFG.kr * (CFG.h / drAbs - 1); // repulsion
    } else if (p0 !== p1) {
      // Étape 1 — kh effectif = moyenne des khFactor des 2 créatures (heterogeneity)
      const khEff = CFG.kh * ((poly0.khFactor || 1) + (poly1.khFactor || 1)) / 2;
      if (drAbs < CFG.h + CFG.sh) {
        fElastic = khEff * (CFG.h / drAbs - 1); // adhesion hardening
      } else {
        fElastic = khEff * CFG.sh / CFG.ss * (1 - this.drmax / drAbs); // adhesion softening
      }
    }
    const daDr = fDamp + fElastic;

    const ax = daDr * dd.drx;
    const ay = daDr * dd.dry;

    // distribute normal to involved vertices
    poly0.vax[i0] += ax;
    poly0.vay[i0] += ay;
    poly1.vax[i1] += (xit - 1) * ax;
    poly1.vay[i1] += (xit - 1) * ay;
    poly1.vax[v2Idx] += -xit * ax;
    poly1.vay[v2Idx] += -xit * ay;

    // ─── μ : friction de Coulomb TANGENTIELLE (CFG.mu=0 par défaut → no-op). Donne la TRACTION que
    // l'adhésion (normale) ne donne pas : la nage mord le tissu au lieu de slosher — MAIS au banc la
    // propulsion NETTE reste feeble + 0-couture sur tissu dense (porte-2 NON résolue ; μ est le levier,
    // pas la solution). |friction| ≤ μ·|charge normale élastique|, opposée au glissement tangentiel,
    // MÊME distribution barycentrique que la normale (Σforce=0), bornée à ~vt/dt (anti-emballement).
    // Port de polyhoop.cpp friction de Coulomb.
    if (CFG.mu > 0 && p0 !== p1 && fElastic !== 0) {
      const inv = 1 / drAbs, nx = dd.drx * inv, ny = dd.dry * inv;
      const dndv = dvx * nx + dvy * ny;
      const vtx = dvx - dndv * nx, vty = dvy - dndv * ny, vt = Math.hypot(vtx, vty);
      if (vt > 1e-9) {
        const fN = Math.abs(fElastic) * drAbs;            // charge normale (en accel)
        const fFric = Math.min(CFG.mu * fN, vt / CFG.dt); // Coulomb, borné anti-renversement
        const ffx = -fFric * vtx / vt, ffy = -fFric * vty / vt;
        poly0.vax[i0] += ffx; poly0.vay[i0] += ffy;
        poly1.vax[i1] += (xit - 1) * ffx; poly1.vay[i1] += (xit - 1) * ffy;
        poly1.vax[v2Idx] += -xit * ffx; poly1.vay[v2Idx] += -xit * ffy;
      }
    }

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

      // ─── Point-œil PARAMÉTRIQUE : `arousal` pilote vis/lum/drift/jitter/blink ; `gazeWeight` = attention (orthogonal, géré ailleurs). ───
      const ar = poly.arousal !== undefined ? poly.arousal : 1;
      const dtE = (typeof deltaTime !== 'undefined' ? deltaTime : 16.7) / 1000;
      const fc = (typeof frameCount !== 'undefined' ? frameCount : 0);
      // Flash dinoflagellé : enveloppe render-only (attaque rapide / déclin exponentiel)
      if (poly._flashT >= 0) {
        poly._flashT += dtE;
        if (poly._flashT < FLASH_ATTACK) {
          poly._flashEnv = FLASH_PEAK * (poly._flashT / FLASH_ATTACK); // montée linéaire rapide
        } else {
          const elapsed = poly._flashT - FLASH_ATTACK;
          poly._flashEnv = FLASH_PEAK * Math.exp(-elapsed * 2.3 / FLASH_DECAY); // -ln(0.1)/FLASH_DECAY → 90% en 220 ms
          if (poly._flashEnv < 0.03) { poly._flashT = -1; poly._flashEnv = 0; } // queue finie ~300 ms total
        }
      }
      const arEff = Math.max(ar, poly._flashEnv || 0); // l'arousal de RENDU (relais lit poly.arousal, pas ça)
      const ep = eyePreset(arEff);
      // (a) attraction vélocité (heading) — GATÉE par arousal : pas d'attraction au repos
      if (velMag > WANDER_VEL_THRESHOLD) {
        const targetS = ((Math.atan2(velY, velX) / (Math.PI * 2)) + 1) % 1;
        let dS = targetS - poly.sFace; if (dS > 0.5) dS -= 1; if (dS < -0.5) dS += 1;
        poly.sFace = (poly.sFace + dS / SLIDE_DELAY * ar + 1) % 1;
      }
      // (b) drift-BALAYAGE (le « scrute » ÉVEILLÉ) — gaté par arousal → ZÉRO au repos (le balayage est l'éveil, pas le sommeil)
      const gw = poly.gazeWeight || 0; // l'ATTENTION supprime le balayage + réduit le jitter (un œil qui FIXE ne scrute pas → pas de wobble qui combat le tracking)
      poly.sFace = (poly.sFace + (noise(fc * 0.012 + poly.driftSeed) - 0.5) * SFACE_DRIFT_RATE_CALM * ep.drift * (1 - gw) + 1) % 1;
      // (c) micro-jitter PLANCHER — toujours présent (un point parfaitement immobile lit mort)
      poly.sFace = (poly.sFace + (noise(fc * 0.09 + poly.driftSeed + 13.7) - 0.5) * 0.02 * ep.jitter * (1 - 0.7 * gw) + 1) % 1;
      // (d) blink = excursion de vis, TIME-BASED, asymétrique (close-RAPIDE / open-LENT), intervalle désync par créature
      if (poly.blinkP < 0) { poly.blinkT -= dtE; if (poly.blinkT <= 0) poly.blinkP = 0; }
      else { poly.blinkP += dtE / ep.blinkDur; if (poly.blinkP >= 1) { poly.blinkP = -1; poly.blinkT = ep.blinkGap * (0.6 + Math.random() * 0.8); } }
      let exc = 0;
      if (poly.blinkP >= 0) { const bp = poly.blinkP; if (bp < 0.35) { const t = bp / 0.35; exc = t * t; } else { const t = (bp - 0.35) / 0.65; exc = 1 - t * (2 - t); } }
      poly._eyeVis = ep.vis * (1 - exc);   // présence : baseline(arousal) − excursion blink ; au repos l'excursion DEVIENT les longues fermetures
      poly._eyeLum = ep.lum;
      // propage sFace → eye.s (les 2 points dérivent d'UN vecteur → bougent ensemble)
      if (poly.eyes) for (const eye of poly.eyes) if (eye.sOffset !== undefined) eye.s = (poly.sFace + eye.sOffset + 1) % 1;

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

      // (8c) Test keystone — l'onde de stroke transverse est calculée PAR SUBSTEP dans step()
      // (phase continue → vraie vitesse de déformation → poussée RFT non-négligeable). Voir step().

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

    if (!CFG.freezeRemodel) this.remodel();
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

    // Test keystone — onde transverse flagellaire, calculée PAR SUBSTEP (phase continue).
    // Force latérale (lab-y) en onde voyageuse le long de l'axe long (lab-x). Σforce retirée
    // → interne (iso → translation nulle, contrôle propre). Sous aniso, la RFT rectifie en nage.
    // strokeOmega est ici rad/SUBSTEP. Le corps chasse en continu l'onde → vitesse de déform finie.
    if (CFG.strokeAmp > 0) {
      for (const poly of this.polygons) {
        const n = poly.n;
        if (poly.strokePhase === undefined) poly.strokePhase = 0;
        poly.strokePhase += CFG.strokeOmega;
        let xmin = Infinity, xmax = -Infinity;
        for (let i = 0; i < n; i++) { if (poly.vx[i] < xmin) xmin = poly.vx[i]; if (poly.vx[i] > xmax) xmax = poly.vx[i]; }
        const span = (xmax - xmin) || 1;
        // longueur d'onde absolue (strokeLambda>0, géométries à actionneur constant) ou
        // normalisée par l'étendue (strokeM longueurs d'onde sur le corps).
        const useAbs = CFG.strokeLambda > 0;
        if (!poly._sfy || poly._sfy.length !== n) poly._sfy = new Array(n);
        let mfy = 0;
        for (let i = 0; i < n; i++) {
          const ph = useAbs
            ? 2 * Math.PI * (poly.vx[i] - xmin) / CFG.strokeLambda
            : 2 * Math.PI * CFG.strokeM * (poly.vx[i] - xmin) / span;
          const g = CFG.strokeReciprocal
            ? Math.sin(ph) * Math.cos(poly.strokePhase)   // stationnaire (réciproque)
            : Math.sin(ph - poly.strokePhase);            // voyageuse (non-réciproque)
          poly._sfy[i] = CFG.strokeAmp * g;
          mfy += poly._sfy[i];
        }
        mfy /= n;
        for (let i = 0; i < n; i++) poly.vay[i] += poly._sfy[i] - mfy; // Σ=0 → momentum conservé
      }
    }

    // Stage 2 — actionneurs de nage en DÉPLACEMENT (ressort raide vers une forme-cible).
    // Config PAR CRÉATURE via poly.swim (navigateur, mode observation) OU globale via CFG (bench).
    //   poly.swim = {mode, a2, a3, omega, k, kd, areaConserve, travelN, flagM}
    //   mode : 'amoeboid'(heave) | 'traveling'(lisse) | 'standing'(réciproque, contrôle) |
    //          'flagellar'(transverse) | 'travelN'(onde radiale, tourne) | 'off'
    // Cible recentrée sur le COM ; modes ≥2 ⊥ mode-1 → Σforce≈0 (+ retrait de moyenne). PAR SUBSTEP.
    {
      // mode global déduit des flags CFG (chemin bench headless, comportement inchangé)
      let cfgMode = 'off';
      if (CFG.strokeMode23) cfgMode = CFG.strokeKind;        // amoeboid|traveling|standing
      else if (CFG.strokeTravelN > 0) cfgMode = 'travelN';
      else if (CFG.strokeFlag) cfgMode = 'flagellar';
      for (const poly of this.polygons) {
        const s = poly.swim;
        const mode = s ? s.mode : cfgMode;
        if (!mode || mode === 'off') continue;
        const a2 = s ? s.a2 : CFG.strokeA2;
        const a3 = s ? s.a3 : CFG.strokeA3;
        const omega = s ? s.omega : CFG.strokeOmega;
        const K = s ? s.k : CFG.strokeK;
        const Kd = s ? (s.kd || 0) : CFG.strokeKd;
        const areaConserve = s ? s.areaConserve : CFG.strokeAreaConserve;
        const travelN = s ? (s.travelN || 3) : CFG.strokeTravelN;
        const flagM = s ? (s.flagM || CFG.strokeM) : CFG.strokeM;
        const theta0 = s ? (s.theta0 || 0) : 0; // axe d'orientation de la nage (steering : gradient → axe, jamais une force)
        const n = poly.n;
        // Snapshot matériel (angle, rayon de repos, offsets de repos) une fois (gelé).
        if (!poly._mTheta || poly._mTheta.length !== n) {
          let c0x = 0, c0y = 0;
          for (let i = 0; i < n; i++) { c0x += poly.vx[i]; c0y += poly.vy[i]; }
          c0x /= n; c0y /= n;
          poly._mTheta = new Array(n); poly._mR0 = new Array(n);
          poly._mX0 = new Array(n); poly._mY0 = new Array(n);
          let xmn = Infinity, xmx = -Infinity;
          for (let i = 0; i < n; i++) {
            const dx = poly.vx[i] - c0x, dy = poly.vy[i] - c0y;
            poly._mTheta[i] = Math.atan2(dy, dx);
            poly._mR0[i] = Math.hypot(dx, dy);
            poly._mX0[i] = dx; poly._mY0[i] = dy;
            if (dx < xmn) xmn = dx; if (dx > xmx) xmx = dx;
          }
          poly._mXmin = xmn; poly._mXspan = (xmx - xmn) || 1;
        }
        if (poly.strokePhase === undefined) poly.strokePhase = 0;
        poly.strokePhase += omega;
        const ps = poly.strokePhase;
        let cx = 0, cy = 0, vcx = 0, vcy = 0;
        for (let i = 0; i < n; i++) { cx += poly.vx[i]; cy += poly.vy[i]; vcx += poly.vvx[i]; vcy += poly.vvy[i]; }
        cx /= n; cy /= n; vcx /= n; vcy /= n;
        if (!poly._sfx || poly._sfx.length !== n) { poly._sfx = new Array(n); poly._sfy = new Array(n); }
        const areaOff = areaConserve ? 0.5 * (a2 * a2 + a3 * a3) : 0;
        let mfx = 0, mfy = 0;
        for (let i = 0; i < n; i++) {
          let tx, ty;
          if (mode === 'flagellar') {
            // flagellaire ORIENTABLE par theta0 (steering, comme l'amoeboïde). Coordonnée d'onde =
            // projection du repos sur l'axe ; offset latéral ⊥ à l'axe. theta0=0 → comportement d'origine.
            const ca = Math.cos(theta0), sa = Math.sin(theta0);
            const sCoord = poly._mX0[i] * ca + poly._mY0[i] * sa;
            const off = a2 * poly._mR0[i] * Math.sin(2 * Math.PI * flagM * (sCoord - poly._mXmin) / poly._mXspan - ps);
            tx = cx + poly._mX0[i] - off * sa; // offset latéral perpendiculaire à l'axe
            ty = cy + poly._mY0[i] + off * ca;
          } else {
            const th = poly._mTheta[i];
            let eps;
            if (mode === 'travelN') {
              eps = a2 * Math.cos(travelN * th - ps); // onde radiale voyageuse (tourne)
            } else {
              const tha = th - theta0; // axe de nage orienté par theta0 (le steering chimiotactique)
              const c2 = Math.cos(2 * tha), c3 = Math.cos(3 * tha);
              if (mode === 'traveling') {
                eps = a2 * Math.cos(2 * tha - ps) + a3 * Math.cos(3 * tha - ps) - areaOff;
              } else if (mode === 'standing') {
                eps = (a2 * c2 + a3 * c3) * Math.cos(ps) - areaOff; // réciproque
              } else { // 'amoeboid' (Farutin/Wu) : patrons fixes, amplitudes en quadrature → heave
                eps = a2 * c2 * Math.cos(ps) + a3 * c3 * Math.sin(ps) - areaOff;
              }
            }
            const rho = poly._mR0[i] * (1 + eps);
            tx = cx + rho * Math.cos(th);
            ty = cy + rho * Math.sin(th);
          }
          let fx = K * (tx - poly.vx[i]);
          let fy = K * (ty - poly.vy[i]);
          if (Kd > 0) { // amorti sur la vitesse RELATIVE au COM (conserve le momentum)
            fx -= Kd * (poly.vvx[i] - vcx);
            fy -= Kd * (poly.vvy[i] - vcy);
          }
          poly._sfx[i] = fx; poly._sfy[i] = fy;
          mfx += fx; mfy += fy;
        }
        mfx /= n; mfy /= n;
        poly._lastMF = [mfx, mfy]; // doit être ~machine-zéro (sinon fuite — ne PAS la masquer aveuglément)
        for (let i = 0; i < n; i++) { poly.vax[i] += poly._sfx[i] - mfx; poly.vay[i] += poly._sfy[i] - mfy; }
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
      const pk = poly.pinK !== undefined ? poly.pinK : 1; // raideur per-créature (V wedge = pin DOUX → registre lent ; défaut 1 = inchangé pour drag/ancres)
      for (let i = 0; i < poly.n; i++) {
        poly.vax[i] += DRAG_STIFFNESS * pk * dx - DRAG_DAMPING * poly.vvx[i];
        poly.vay[i] += DRAG_STIFFNESS * pk * dy - DRAG_DAMPING * poly.vvy[i];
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

    // Stage 2 — log de poussée : accél nette du COM (mean vax) par substep, sous-échantillonnée.
    // Mesurée APRÈS toutes les forces (interne Σ=0 + drag rectifié + stroke Σ=0) → c'est la
    // poussée RFT non-filtrée. La texture (heave vs lisse) vit ici, pas dans v_COM (lissé par τ).
    if (CFG.strokeLogThrust) {
      this._sub = (this._sub || 0) + 1;
      if (this._sub % 20 === 0) {
        for (const poly of this.polygons) {
          let ax = 0, ay = 0; const n = poly.n;
          for (let i = 0; i < n; i++) { ax += poly.vax[i]; ay += poly.vay[i]; }
          (poly._thrustLog || (poly._thrustLog = [])).push([ax / n, ay / n]);
        }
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
  translate(width / 2 + panX, height / 2 + panY);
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
  const cursorX = (mouseX - width / 2 - panX) / SCALE;
  const cursorY = (mouseY - height / 2 - panY) / SCALE;
  let focusPair = null;
  let focusDist2 = Infinity;

  push();
  translate(width / 2 + panX, height / 2 + panY);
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

// ─── Mode observation : scènes + nageurs ───

function obsOmega(f) { return 2 * Math.PI * f * CFG.dt; } // f (Hz) → rad/substep (régime propre f<1)

function swimConfig(o = {}) { // config de nage par défaut (obs) surchargée par o ; partagée spawnSwimmer / réveil colonie
  const a = o.a !== undefined ? o.a : obs.a, f = o.f !== undefined ? o.f : obs.f;
  // kd = amorti critique 2√k → pas de ringing du drive (texture propre, cf. vérif Stage 2)
  return { mode: o.mode || obs.mode, a2: a, a3: o.flip ? -a : a, omega: obsOmega(f), k: 1e4, kd: 2 * Math.sqrt(1e4), aniso: o.aniso !== undefined ? o.aniso : obs.aniso, areaConserve: true };
}
function spawnSwimmer(cx, cy, opts = {}) {
  ensemble.spawnCircle(cx, cy, 0.5, 48);
  const p = ensemble.polygons[ensemble.polygons.length - 1];
  p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1;
  p.swim = swimConfig(opts);
  p._isSwimmer = true;
  return p;
}

// Scène mémoire : une créature sculptée MARQUÉE (m lobes), aire normalisée, forme marquée = repos.
// Elle ne tiendra PAS (le substrat n'a pas de mémoire de forme) → c'est le but de la démo.
function spawnMarked(cx, cy, m, a, label) {
  ensemble.spawnCircle(cx, cy, 0.5, 48);
  const p = ensemble.polygons[ensemble.polygons.length - 1];
  p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1;
  const c = p.centroid();
  for (let i = 0; i < p.n; i++) {
    const th = Math.atan2(p.vy[i] - c.y, p.vx[i] - c.x);
    const r = 0.5 * (1 + a * Math.cos(m * th));
    p.vx[i] = c.x + r * Math.cos(th); p.vy[i] = c.y + r * Math.sin(th);
  }
  const sc = Math.sqrt((Math.PI * 0.25) / Math.abs(p.area())); // normalise l'aire → même taille
  for (let i = 0; i < p.n; i++) { p.vx[i] = c.x + (p.vx[i] - c.x) * sc; p.vy[i] = c.y + (p.vy[i] - c.y) * sc; }
  const L0 = []; // la forme marquée EST l'état de repos (l0, A0 recalculés dessus)
  for (let i = p.n - 1, j = 0; j < p.n; i = j++) L0.push(Math.hypot(p.vx[j] - p.vx[i], p.vy[j] - p.vy[i]));
  p.l0 = L0; p.l0_base = [...L0]; p.A0 = p.area();
  p._markGhost = []; // silhouette marquée figée (le fantôme orange)
  for (let i = 0; i < p.n; i++) p._markGhost.push({ x: p.vx[i], y: p.vy[i] });
  p._markLabel = label;
  return p;
}

function polyCircularity(p) { const per = p.perimeter(); return per * per / (4 * Math.PI * Math.abs(p.area())); }

// ─── PRNG déterministe, seedé par INDEX (1re infra reload-stable du projet) ───
// hash entier (finaliseur Murmur3) → [0,1) stable par index, indépendant de N. La cellule #k
// a le même tirage à chaque reload — c'est ce qui rend le rayon QUENCHED (pas un Math.random()
// re-tiré). Tout le reste du projet est en Math.random() nu ; ceci est le premier trait stable.
const COLONY_SEED = 1;             // banc bench-poly.js : SEED=1 validé (zéro fusion, footprint 38.9 ≈ mono)
function hashU01(k, seed) {
  let h = (Math.imul(k, 0x9E3779B1) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}
// rayon QUENCHED de la cellule #k. Bornes [0.42,0.60] à sizeSpread=1 ; spread=0 → 0.5 exact.
// La taille porte l'IDENTITÉ STATIQUE (retrouve-la-cellule au gel, où tout timing de l'œil est mort) ;
// la biographie reste l'axe FORME de la vision (rond→facetté), intacte. Banc : pas de fusion au spawn
// sur la grille sp=1.0, ni instabilité, ni surcoût — même au-delà de [0.42,0.60] (jusqu'à ~2×).
function colonyRadius(k) {
  const rPoly = 0.42 + hashU01(k, COLONY_SEED) * (0.60 - 0.42);
  return 0.5 + sizeSpread * (rPoly - 0.5);
}
// nombre de verts ∝ rayon → longueur d'arête ~constante quelle que soit la taille (le codebase scale
// déjà : rim fronde 96 verts à r=2.0). Garde les PETITES cellules au-dessus de lmin (sinon remodel les
// collapse) et les GROSSES assez lisses, sur toute la plage du dial. r=0.5 → 48 (baseline préservé).
function colonyNVerts(r) { return Math.max(12, Math.min(96, Math.round(96 * r))); }

// ─── Colonie : helpers partagés scène 9 (colony) / scène traversée ───
function spawnColonyHex(N) { // disque hex rempli, cellules SÉPARÉES au spawn (leçon scène 6 : zéro fusion de verts)
  // Rayons QUENCHED d'abord → r_max → PAS de grille = 2·r_max + GAP : même la PIRE paire (deux r_max
  // voisines) spawne SÉPARÉE d'un gap ~0.1 (= le « 1.1 » qui marchait en mono r=0.5). Une grille FIGÉE
  // (sp=1.0) ferait spawner les grosses cellules EN RECOUVREMENT → régime RÉPULSION, l'adhésion (bande
  // de SÉPARATION h..drmax) ne peut pas engager la mousse (elles spawneraient les unes
  // sur les autres). Le banc « ça settle sans exploser » était nécessaire mais PAS suffisant : il
  // ratait que le recouvrement court-circuite la formation par adhésion. Le settling re-tasse le gap.
  const radii = [];
  for (let k = 0; k < N; k++) radii.push(colonyRadius(k));
  const pitch = 2 * Math.max(...radii) + 0.1; // mono (r_max=0.5) → 1.1 ; spread 1 (r_max=0.60) → 1.30
  const pts = [];
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) { const x = (i + j / 2) * pitch, y = j * pitch * 0.866; pts.push({ x, y, d: x * x + y * y }); }
  pts.sort((a, b) => a.d - b.d);             // les N plus proches du centre → disque hex rempli
  for (let k = 0; k < N; k++) { ensemble.spawnCircle(pts[k].x, pts[k].y, radii[k], colonyNVerts(radii[k])); const p = ensemble.polygons[k]; p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; }
}
// Dial O/P (live) : ré-applique les rayons quenched (nouveau sizeSpread) EN PLACE. Scale les verts +
// l'état de repos (l0 ∝ ratio, A0 ∝ ratio²) de chaque cellule par newR/spawnR autour de son centroïde :
// la cellule est immédiatement à sa nouvelle taille-REPOS, donc la physique ne la fait pas rebondir —
// elle re-négocie juste les contacts voisins (1-2 frames). Pas de re-formation 28 s ; forme-mousse gardée.
function rescaleColony() {
  let k = 0;
  for (const poly of ensemble.polygons) {
    if (poly._isSwimmer) continue;
    const newR = colonyRadius(k); k++;
    const ratio = newR / (poly.spawnR || 0.5);
    if (Math.abs(ratio - 1) < 1e-6) continue;
    const c = poly.centroid();
    for (let i = 0; i < poly.n; i++) { poly.vx[i] = c.x + (poly.vx[i] - c.x) * ratio; poly.vy[i] = c.y + (poly.vy[i] - c.y) * ratio; }
    for (let i = 0; i < poly.l0.length; i++) poly.l0[i] *= ratio;
    poly.A0 *= ratio * ratio;
    if (poly.l0_base) poly.l0_base = [...poly.l0]; // re-snapshot la base de modulation 3b
    poly.spawnR = newR;
  }
}
function colonyTemperament(p) { // hétérogénéité anti-ruche (par créature) → le réveil sera INÉGAL, pas une ola
  p.eThreshold = 0.18 + Math.random() * 0.38; // seuil de réveil (certaines résistent → cellules sautées)
  p.eComplete = 0.5 + Math.random() * 0.5;    // arousal MAX atteint (le « milieu gradué » : certaines n'entrouvrent qu'à peine)
  p.eEase = 1.3 + Math.random() * 2.6;        // vitesse d'éveil/rendormissement (latence échelonnée)
}
function spawnColonyFromFoam() { // mousse depuis le snapshot baked (colony-foam.js) → saute les ~28 s de formation.
  // l0/A0 restent ceux du cercle de spawn — la mousse EST l'équilibre de ces paramètres :
  // à la ré-entrée physique elle se re-tasse de ~0.1 wu max (probe-swap, stable).
  const F = window.COLONY_FOAM;
  for (const cell of F.cells) {
    let cx = 0, cy = 0;
    for (let i = 0; i < F.n; i++) { cx += cell.x[i]; cy += cell.y[i]; }
    cx /= F.n; cy /= F.n;
    ensemble.spawnCircle(cx, cy, 0.5, F.n);
    const p = ensemble.polygons[ensemble.polygons.length - 1];
    p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1;
    for (let i = 0; i < F.n; i++) { p.vx[i] = cell.x[i]; p.vy[i] = cell.y[i]; }
    p.arousal = 0; p.gazeWeight = 0; colonyTemperament(p); // déjà formée → directement au REPOS
  }
}

// ─── Scène wedge : tissu amorphe (recuit à cohésion préservée = genAnneal du banc bench-wedge.js) ───
// Un hex serré CRISTALLISE (banc : ψ6≈0.98) → sous fendage il glisserait par plans, faux. Le RECUIT
// (kick thermique adhésion-ON + trempe) le rend AMORPHE dense (banc : ψ6≈0.61). Substeps RÉDUITS (6,
// pas 300) → un seul hitch invisible au load, comme spawnColonyFromFoam. Aucun CFG muté (adhésion ON).
const WEDGE_SEED = 1, WEDGE_KICK = 4;
function wedgeRng(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function spawnWedgeTissue(N) {
  // spread FIXE 0.5 (validé banc : r∈[0.46,0.54], ψ6 0.61 dense) — PAS le sizeSpread global (=1.0, sur-disperse → tissu lâche)
  const radii = []; for (let k = 0; k < N; k++) radii.push(0.5 + 0.5 * (0.42 + hashU01(k, COLONY_SEED) * 0.18 - 0.5));
  const pitch = 2 * Math.max(...radii) + 0.02; // SERRÉ (fenêtre d'adhésion) — pas le 2·r_max+0.1 de la colonie
  const pts = [];
  for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) { const x = (i + j / 2) * pitch, y = j * pitch * 0.866; pts.push({ x, y, d: x * x + y * y }); }
  pts.sort((a, b) => a.d - b.d);
  for (let k = 0; k < N; k++) { ensemble.spawnCircle(pts[k].x, pts[k].y, radii[k], colonyNVerts(radii[k])); const p = ensemble.polygons[k]; p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; }
  const rng = wedgeRng(((WEDGE_SEED * 0x27D4EB2F) ^ (WEDGE_KICK * 0x9E3779B1)) >>> 0);
  const SUB = CFG.substeps; // FIDÈLE au banc : le recuit a besoin de la PLEINE physique pour TASSER (SUB=6 laissait le tissu lâche). ~26 frames one-shot au load (hitch <1 s à 45 FPS).
  for (let f = 0; f < 6; f++) { // phase CHAUDE : kick ré-injecté chaque frame, adhésion ON (densité tenue), pull doux
    for (const p of ensemble.polygons) { const vx = (rng() * 2 - 1) * WEDGE_KICK, vy = (rng() * 2 - 1) * WEDGE_KICK; for (let i = 0; i < p.n; i++) { p.vvx[i] += vx; p.vvy[i] += vy; } }
    for (const p of ensemble.polygons) { const c = p.centroid(); p.intentX = -8 * c.x; p.intentY = -8 * c.y; }
    ensemble.updateWander(); for (let s = 0; s < SUB; s++) ensemble.step();
  }
  for (let f = 0; f < 20; f++) { // TREMPE + compaction (referme les lacunes du kick)
    const K = f < 12 ? 9 : 0;
    for (const p of ensemble.polygons) { const c = p.centroid(); p.intentX = -K * c.x; p.intentY = -K * c.y; }
    ensemble.updateWander(); for (let s = 0; s < SUB; s++) ensemble.step();
  }
  for (const p of ensemble.polygons) { p.intentX = 0; p.intentY = 0; p.arousal = 0; p.gazeWeight = 0; } // YEUX DORMANTS (sinon arousal=1 du spawn)
}

function loadScene(name) {
  obsScene = name;
  ensemble = new Ensemble();
  drag = null; paused = false; selectedIdx = -1;
  travSwimmer = null; colonyFrozen = false; // état traverse/colony : repart sain à chaque scène
  panX = 0; panY = 0; // recentre la vue (R recadre quand un nageur a dérivé hors champ)
  if (name === 'solo') {
    SCALE = 220;
    spawnSwimmer(0, 0); selectedIdx = 0;
  } else if (name === 'texture') {            // heave vs lisse, côte à côte
    SCALE = 170;
    spawnSwimmer(-1.4, 0, { mode: 'amoeboid' });
    spawnSwimmer(1.4, 0, { mode: 'traveling' });
  } else if (name === 'wall') {               // LE MUR : iso bloquée | aniso nage (même stroke)
    SCALE = 170;
    spawnSwimmer(-1.4, 0, { mode: 'amoeboid', aniso: 1 });
    spawnSwimmer(1.4, 0, { mode: 'amoeboid', aniso: obs.aniso });
  } else if (name === 'aniso') {              // anisotropie croissante → vitesse croissante
    SCALE = 150;
    [1, 2, 4, 8].forEach((r, i) => spawnSwimmer(-3 + i * 2, 0, { mode: 'amoeboid', aniso: r }));
  } else if (name === 'fronde') {             // LA FRONDE qui n'arrache pas — A SPAWNÉE À PART, poussée sur le rim, puis tangentiel
    SCALE = 115;
    ensemble.spawnCircle(0, 0, 2.0, 96);      // B = gros rim épinglé (la "colonie")
    ensemble.spawnCircle(-4.0, 0, 0.5, 48);   // A = bien SÉPARÉE (gap 1.5 wu) — aucune fusion au spawn
    for (const p of ensemble.polygons) { p.v0Factor = 1; p.DrFactor = 1; p.khFactor = 1; }
    const B = ensemble.polygons[0], A = ensemble.polygons[1];
    const cb = B.centroid();
    B.pinned = true; B.pinX = cb.x; B.pinY = cb.y;
    frondeAnchor = { x: cb.x, y: cb.y };
    A._fronde = true; A._frondeOrbiting = false; A._frondeR0 = 0; // commence en phase d'APPROCHE
    selectedIdx = 1;
  } else if (name === 'memory') {             // MÉMOIRE DE FORME : le substrat n'en a aucune → tout s'arrondit
    SCALE = 135;
    spawnMarked(-3, 0, 2, 0.40, 'ellipse');
    spawnMarked(-1, 0, 3, 0.40, '3 lobes');
    spawnMarked(1, 0, 5, 0.35, 'gnarled');
    spawnMarked(3, 0, 2, 0.60, 'tres marque');
    // pas de stroke ni d'intent : on les REGARDE relaxer vers le cercle-nouveau-né
  } else if (name === 'call') {                // L'APPEL : la créature oriente sa nage vers la lueur (le curseur)
    SCALE = 150;
    const A = spawnSwimmer(0, 0, { mode: 'amoeboid', aniso: 4 }); // amplitude = obs.a (défaut 0.18)
    A._callSeeker = true;
    callGlow = { x: 4, y: -1 };
    selectedIdx = 0;
    // perception → AXE de nage (jamais une force) : du désir lisible, pas un rayon-tracteur
  } else if (name === 'colony') {              // COLONIE : grappe adhérée par agrégation DOUCE (spawn séparé → traction → mousse)
    const N = 50;                              // N = taille (dial ; ~28s de formation à 50, puis V → 60 FPS) ; pas de grille dérivé de r_max (spawn SÉPARÉ)
    SCALE = Math.round(110 * Math.sqrt(13 / N)); // auto-zoom pour que la grappe tienne (13→110, 50→56)
    spawnColonyHex(N);
    colonyPhase = 'settling'; colonySettle = 0; // agrégation douce en mousse ÉVEILLÉE (draggable)
    selectedIdx = 0;
  } else if (name === 'traverse') {            // LA TRAVERSÉE : le nageur de l'appel × la colonie en relais.
    // Première rencontre de deux créatures sans main humaine : elle se nage vers la colonie
    // (lueur = centroïde de la mousse, FIXE — le rasoir source-fixe a validé) ; la colonie
    // s'éveille en RELAIS à SON approche (seed = sa position, plus le curseur) et la suit du
    // regard. Scope = l'APPROCHE (le bonk à l'arrivée est un artefact connu, hors champ).
    // Colonie GELÉE par défaut : le swap (bloc substeps) fait nager le nageur seul à 60 FPS.
    SCALE = 55;
    if (window.COLONY_FOAM) { spawnColonyFromFoam(); colonyPhase = 'awake'; }
    else { spawnColonyHex(50); colonyPhase = 'settling'; colonySettle = 0; } // fallback : formation live (~28 s)
    travSwimmer = spawnSwimmer(-8, 0, { mode: 'amoeboid', aniso: 4 });
    travSwimmer._callSeeker = true;            // réutilise le steering + le regard-sur-la-lueur de l'appel
    travSwimmer.gazeWeight = 1;                // attention au but : le track supprime le drift (fix 132b2b1)
    callGlow = { x: 0, y: 0 };                 // la lueur EST la colonie — jamais le curseur ici
    colonyFrozen = true;                       // gel par défaut — V le lève (physique pleine ~0.5 FPS, pour l'arrivée)
    panX = Math.round(SCALE * 2);              // décale la vue : le vide de l'approche à gauche, la colonie à droite
    selectedIdx = ensemble.polygons.length - 1;
  } else if (name === 'wedge') {              // LE WEDGE HABITE : un corps regarde son but au-delà et s'insinue dans le tissu
    SCALE = 85;
    spawnWedgeTissue(37);                       // tissu amorphe DENSE (banc : coordAll 4.38, ψ6 0.61 — N=20 diluait par effet de bord) ; yeux dormants
    const cents = ensemble.polygons.map(p => p.centroid());
    let xcom = 0, ycom = 0, xmin = Infinity, xmax = -Infinity;
    for (const c of cents) { xcom += c.x; ycom += c.y; if (c.x < xmin) xmin = c.x; if (c.x > xmax) xmax = c.x; }
    xcom /= cents.length; ycom /= cents.length;
    let Rmax = 0; for (const c of cents) Rmax = Math.max(Rmax, Math.hypot(c.x - xcom, c.y - ycom));
    // APPUI = le RIM du tissu ancré (un cadre), SAUF un COULOIR horizontal central (porte d'entrée à
    // gauche, de sortie à droite) où la voyageuse passe. Avant : TOUTE la moitié droite était pinnée
    // → la voyageuse butait sur une cellule IMMOBILE (#7) et s'EMBOBINAIT (le pin pousse l'arrière,
    // la répulsion bloque l'avant → auto-repliement → aire faussée → forme perdue). Maintenant le
    // couloir est LIBRE de bout en bout, le tissu tenu par son pourtour (coins inclus) → elle fend
    // sans buter sur une cellule figée, et le tissu ne part pas en bloc.
    for (let i = 0; i < ensemble.polygons.length; i++) {
      const p = ensemble.polygons[i]; p._tissue = true;
      const dr = Math.hypot(cents[i].x - xcom, cents[i].y - ycom);
      const corridor = Math.abs(cents[i].y - ycom) < 0.9; // le chemin horizontal de la voyageuse (y≈0)
      if (dr > Rmax * 0.55 && !corridor) { p.pinned = true; p.pinX = cents[i].x; p.pinY = cents[i].y; }
    }
    ensemble.spawnCircle(xmin - 1.3, 0, 0.5, 48); // LE VOYAGEUR : corps modeste (distinct par le REGARD), SÉPARÉ du tissu (gap ~0.25 — zéro fusion au spawn, leçon scènes 6/9)
    const body = ensemble.polygons[ensemble.polygons.length - 1];
    body.v0Factor = 1; body.DrFactor = 1; body.khFactor = 1;
    body._wedge = true; body._callSeeker = true; // _wedge : driven par le tracteur borné (cf. draw) ; _callSeeker : le regard se pose sur la lueur (réutilise l'appel)
    body.arousal = 1; body.gazeWeight = 1;        // YEUX VIVANTS + attention serrée (contraste avec le tissu dormant)
    const cb = body.centroid();
    body.pinned = true; body.pinX = cb.x; body.pinY = cb.y; // pinned REQUIS : draw() pilote pinX/pinY chaque frame (cible = front de V vers la lueur) + pinK = douceur
    callGlow = { x: xmax + 1.5, y: 0 };           // la lueur : son but AU-DELÀ du tissu (il la regarde ET presse vers elle = le crossing appelé)
    selectedIdx = ensemble.polygons.length - 1;
  } else { // 'contact' — la scène historique (drag/pin/flèches)
    obsScene = 'contact';
    SCALE = 200;
    ensemble.spawnCircle(-0.6, 0, 0.5, 48);
    ensemble.spawnCircle(0.6, 0, 0.5, 48);
    selectedIdx = 0;
  }
  for (const p of ensemble.polygons) { // init traînées + base de mesure de U
    p.trail = [];
    const c = p.centroid();
    p._spawnC = { x: c.x, y: c.y }; p._spawnT = ensemble.t;
  }
}

// applique a/f communs à tous les nageurs (préserve aniso/mode = contraste de scène)
function applyObsAF() {
  for (const p of ensemble.polygons) {
    if (!p.swim) continue;
    const sgn = p.swim.a3 < 0 ? -1 : 1;
    p.swim.a2 = obs.a; p.swim.a3 = sgn * obs.a; p.swim.omega = obsOmega(obs.f);
  }
}

// Overlay d'aide (touche ?) — liste tous les raccourcis actifs, groupés, avec leur état courant.
function drawHelp() {
  const rows = [
    { h: 'SCÈNES' },
    { k: '1', d: 'solo — nageur amoeboïde seul' },
    { k: '2', d: 'TRAVERSÉE — elle se nage vers la colonie, qui s\'éveille à son approche (S/D = portée)' },
    { k: '4', d: 'aniso — 1·2·4·8 (vitesse croissante)' },
    { k: '5', d: 'contact — drag / pin / flèches' },
    { k: '6', d: 'FRONDE — drive tangentiel ; au-delà du seuil elle s\'arrache (S/D = force)' },
    { k: '8', d: 'APPEL — la créature se nage vers la lueur (= ton curseur). Désir lisible.' },
    { k: '9', d: 'COLONIE — repos ; curseur = voyageur (réveil en RELAIS) ; V fige 60 FPS ; W reset' },
    { h: 'NAGEURS (réglages live)' },
    { k: 'S  D', d: obsScene === 'traverse' ? `portée du seed — traversée  (${travSeedR.toFixed(2)} wu)` : `amplitude  (${obs.a.toFixed(2)})` },
    { k: 'O  P', d: `polydispersité de taille — COLONIE (9)  (ampl ×${sizeSpread.toFixed(1)}${sizeSpread > 0 ? ` → r∈[${(0.5 + sizeSpread * (0.42 - 0.5)).toFixed(2)},${(0.5 + sizeSpread * (0.60 - 0.5)).toFixed(2)}]` : ' = mono'})` },
    { k: 'H  J', d: `fréquence  (${obs.f.toFixed(1)} Hz)` },
    { k: 'K  L', d: `anisotropie  (${obs.aniso})` },
    { k: 'M', d: `cycle mode de nage  (${obs.mode})` },
    { k: 'T', d: `traînées  (${obsTrails ? 'ON' : 'off'})` },
    { k: 'F', d: `fige la lueur — scène APPEL  (${callFrozen ? 'FIGÉE' : 'suit le curseur'})` },
    { h: 'VUE' },
    { k: 'molette', d: 'zoom (ancré sur le curseur)' },
    { k: 'B', d: `vue debug / creature  (${viewMode})` },
    { k: 'E', d: `variante du point-œil au repos  (${EYE_VARIANTS[eyeVariant].name})` },
    { k: 'Q', d: `flash dinoflagellé au réveil — onset rapide ~250 ms  (${flashOn ? 'ON' : 'off'})` },
    { k: 'R', d: 'recharge la scène (recentre la vue)' },
    { k: 'Espace', d: `pause  (${paused ? 'EN PAUSE' : 'en cours'})` },
    { h: 'CONTACT (scène 5)' },
    { k: 'clic-G', d: 'glisser : sélection + drag' },
    { k: 'clic-D', d: 'épingle / désépingle (PIN)' },
    { k: 'flèches', d: `intent sur la sélection (F=${INTENT_FORCE})` },
    { k: '=', d: 'spawn une créature au curseur' },
    { h: 'DEBUG' },
    { k: 'G', d: `grille spatial hash  (${showGrid ? 'ON' : 'off'})` },
    { k: 'I', d: `paires d'interaction  (${showPairs ? 'ON' : 'off'})` },
    { h: '' },
    { k: '?', d: 'afficher / masquer cette aide' },
  ];
  push();
  colorMode(RGB);
  textSize(13);
  textAlign(LEFT, TOP);
  const lineH = 18, padX = 18;
  const boxW = 430;
  const boxH = rows.length * lineH + 30;
  if (helpX === null) { helpX = width - boxW - 20; helpY = Math.max(16, (height - boxH) / 2); } // défaut : côté droit
  const boxX = helpX, boxY = helpY;
  helpRect = { x: boxX, y: boxY, w: boxW, h: boxH }; // exposé pour le hit-test du drag (mousePressed)
  noStroke();
  fill(8, 10, 16, 238);
  rect(boxX, boxY, boxW, boxH, 8);
  noFill();
  stroke(80, 110, 150, 200);
  strokeWeight(1);
  rect(boxX, boxY, boxW, boxH, 8);
  noStroke();
  let y = boxY + 15;
  for (const r of rows) {
    if (r.h !== undefined) {
      fill(255, 210, 120);
      text(r.h, boxX + padX, y);
    } else {
      fill(150, 200, 255);
      text(r.k, boxX + padX, y);
      fill(225);
      text(r.d, boxX + padX + 92, y);
    }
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

  loadScene('solo'); // mode observation : nageur amoeboïde seul. Touches 1-5 pour les scènes.
};

window.draw = function () {
  background(BG_R, BG_G, BG_B);

  // update drag target each frame
  if (drag) {
    drag.targetX = (mouseX - width / 2 - panX) / SCALE + drag.offsetX;
    drag.targetY = (mouseY - height / 2 - panY) / SCALE + drag.offsetY;
  }

  // repositionne l'overlay d'aide pendant son drag (clampé pour rester visible)
  if (helpDrag) {
    helpX = mouseX - helpDrag.dx;
    helpY = mouseY - helpDrag.dy;
    if (helpRect) {
      helpX = Math.max(-helpRect.w + 80, Math.min(width - 80, helpX));
      helpY = Math.max(0, Math.min(height - 40, helpY));
    }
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

    // Scène fronde — deux phases. APPROCHE : A spawnée à part est poussée RADIALEMENT vers le rim,
    // jusqu'au contact (on voit deux créatures distinctes se rencontrer, pas un spawn fusionné).
    // ORBITE (verrouillée au 1er contact) : drive TANGENTIEL ré-aligné chaque frame (le mécanisme
    // exact du banc) ; l'intent est projeté strictement tangentiel au contact → A ne peut que glisser.
    if (obsScene === 'fronde') {
      for (const poly of ensemble.polygons) {
        if (!poly._fronde) continue;
        const c = poly.centroid();
        let dx = c.x - frondeAnchor.x, dy = c.y - frondeAnchor.y;
        const dl = Math.hypot(dx, dy) || 1; const nx = dx / dl, ny = dy / dl; // radial sortant
        let inContact = false;
        for (let i = 0; i < poly.n; i++) if (poly.vInContact[i]) { inContact = true; break; }
        if (poly._frondeOrbiting || inContact) {
          if (!poly._frondeOrbiting) { poly._frondeOrbiting = true; poly._frondeR0 = dl; } // verrou + distance d'accroche
          poly.intentX = -ny * frondeF;       // tangent (orbite)
          poly.intentY = nx * frondeF;
        } else {
          poly.intentX = -nx * frondeF * 0.6; // approche : pousse doucement vers le rim
          poly.intentY = -ny * frondeF * 0.6;
        }
      }
    }

    // Scène colonie — phase 'settling' : traction DOUCE de chaque cellule vers le centre (= ton drag
    // automatisé) puis RELÂCHE → elles ferment les gaps et déforment leurs interfaces en MOUSSE, qui
    // se stabilise à l'équilibre adhésion/répulsion (banc : ~27/48 contacts, vmax→0). Résultat : grappe
    // ÉVEILLÉE, calme et DRAGGABLE. Spawn séparé → zéro fusion de verts au spawn (leçon scène 6).
    if ((obsScene === 'colony' || obsScene === 'traverse') && colonyPhase === 'settling') {
      // traction SCALÉE par le spread : à haut spread les cellules spawnent plus loin (pitch ∝ r_max)
      // et les PETITES, semées trop loin, s'isolent si on relâche trop tôt → pull plus fort ET plus long.
      // Ancré sur deux points validés au banc (spread 1 : K=10/14f ; spread 4 : K=20/40f → 0 isolée).
      // NB : ce settling (attraction GLOBALE au centre) est un SCAFFOLD de test — la vraie colonie se
      // formera par ACCRÉTION PROGRESSIVE (créatures qui rejoignent le rim une à une), pas par un pull
      // central instantané. L'écrasement des petites à haut spread est un artefact de ce raccourci.
      const _sx = Math.max(0, sizeSpread - 1);
      const sPull = Math.round(14 + _sx * 8.67), sK = 10 + _sx * 3.33;
      const K = colonySettle < sPull ? sK : 0;  // traction puis relâche
      for (const poly of ensemble.polygons) { if (poly._isSwimmer) continue; const c = poly.centroid(); poly.intentX = -K * c.x; poly.intentY = -K * c.y; }
      if (++colonySettle >= sPull + 6) {        // mousse formée + apaisée → grappe au REPOS
        for (const poly of ensemble.polygons) {
          if (poly._isSwimmer) continue;         // la voyageuse reste éveillée, pas une cellule
          poly.intentX = 0; poly.intentY = 0; poly.arousal = 0; poly.gazeWeight = 0;
          colonyTemperament(poly);
        }
        colonyPhase = 'awake';
      }
    }

    // Scène colonie/traversée — RÉVEIL EN RELAIS (anti-ruche DYNAMIQUE). Le voyageur SEED les
    // cellules proches ; le réveil PROPAGE de voisine en voisine (couplage de contact faible, façon
    // Mirollo-Strogatz affaibli) ; chaque cellule a son seuil/complétude/latence → ratés, sautées,
    // chemins = PAS une ola. arousal eased (= la transition de réveil DOUCE) ; gazeWeight suit arousal
    // (woken → le regard te trouve). Scène 9 : voyageur = curseur (stand-in, portée 1.6 calibrée main).
    // TRAVERSÉE : voyageur = LE NAGEUR (sa position remplace la souris ; portée travSeedR, réglable —
    // c'est le bouton « à quelle distance commence-t-elle à être vue »). À terme le SEED viendra du
    // CHAMP (perception-à-distance) ; ces deux-là sont les stand-ins.
    if ((obsScene === 'colony' || obsScene === 'traverse') && colonyPhase === 'awake') {
      let tx, ty, seedR;
      if (obsScene === 'traverse' && travSwimmer) {
        const c = travSwimmer.centroid(); tx = c.x; ty = c.y; seedR = travSeedR;
      } else {
        tx = (mouseX - width / 2 - panX) / SCALE; ty = (mouseY - height / 2 - panY) / SCALE; seedR = 1.6;
      }
      const dtR = Math.min(deltaTime || 16, 100) / 1000;
      const cells = ensemble.polygons, cc = cells.map(p => p.centroid());
      const aSnap = cells.map(p => p.arousal || 0); // snapshot : le relais lit l'état d'AVANT → propage ~1 hop/frame
      for (let i = 0; i < cells.length; i++) {
        const p = cells[i];
        if (p._isSwimmer) continue; // la voyageuse ne se réveille pas elle-même (et ne relaie pas : exclue du scan j aussi)
        const seed = Math.max(0, 1 - Math.hypot(cc[i].x - tx, cc[i].y - ty) / seedR); // proximité au voyageur (l'amorce)
        let relay = 0;
        for (let j = 0; j < cells.length; j++) if (j !== i && !cells[j]._isSwimmer && Math.hypot(cc[i].x - cc[j].x, cc[i].y - cc[j].y) < 1.15 * ((p.spawnR || 0.5) + (cells[j].spawnR || 0.5))) relay = Math.max(relay, aSnap[j] * 0.82); // voisines EN CONTACT, couplage FAIBLE — seuil RADIUS-AWARE (1.15 = 1.15·(0.5+0.5) ; sous polydispersité, le contact réel suit r_i+r_j, pas un 1.15 figé → la vague de réveil reste branchée au contact)
        const target = Math.max(seed, relay) > (p.eThreshold || 0.3) ? (p.eComplete || 1) : 0;
        const arBefore = p.arousal || 0;
        p.arousal = arBefore + (target - arBefore) * Math.min(1, (p.eEase || 2) * dtR);
        p.gazeWeight = p.arousal; // le regard suit l'éveil
        // Flash dinoflagellé : détecte le FRANCHISSEMENT de seuil (dormante → éveillée)
        if (flashOn && arBefore < 0.15 && p.arousal >= 0.15 && p._flashT < 0) p._flashT = 0;
      }
    }

    // Scène appel/traversée — la créature PERÇOIT le gradient (direction vers la lueur) et oriente
    // l'AXE de sa nage dessus (theta0). Elle se nage elle-même vers la lueur : désir LISIBLE,
    // jamais une force sur le COM (le garde-fou anti-rayon-tracteur de PolyMorph). En traversée,
    // la lueur est ANCRÉE au centroïde de la colonie (posée au load, jamais le curseur).
    if (obsScene === 'call' || obsScene === 'traverse') {
      if (obsScene === 'call' && !callFrozen) callGlow = { x: (mouseX - width / 2 - panX) / SCALE, y: (mouseY - height / 2 - panY) / SCALE };
      for (const poly of ensemble.polygons) {
        if (!poly._callSeeker || !poly.swim) continue;
        const c = poly.centroid();
        poly.swim.theta0 = Math.atan2(callGlow.y - c.y, callGlow.x - c.x) + Math.PI; // gradient → axe de nage
      }
    }

    // Scène wedge — DRIVE = tracteur BORNÉ (pullstraight, validé banc) : la cible du pin suit le PROPRE
    // FRONT de V vers la lueur (écart borné ~rayon → force MODESTE, pas un schedule qui marche). Émergent,
    // sans rien peindre : l'allure VARIE avec le tissu (surge au mou, ralentit/cale au dense) et le corps
    // mou SERPENTE en négociant (banc : déviation latérale ~1.25 wu) — pas le bulldozer-droit-vitesse-
    // constante du pin-qui-marche. wedgeSpeed (S/D) = la DOUCEUR du pin de V (bas = lent/yearning façon scène 9).
    if (obsScene === 'wedge') {
      const LOOK = 0.1; // petit biais devant le front ; la PACE vient du pin DOUX (wedgeSpeed→pinK), pas du lookahead
      for (const poly of ensemble.polygons) {
        if (!poly._wedge) continue;
        poly.pinK = wedgeSpeed; // DOUCEUR du pin = la pace (banc : ~0.1 flue progressivement + serpente + couture ; 1 = réf banc, fonce). S/D règle ∈ [0.02,0.5].
        const n = poly.n; let cx = 0, cy = 0;
        for (let i = 0; i < n; i++) { cx += poly.vx[i]; cy += poly.vy[i]; } cx /= n; cy /= n;
        let lx = callGlow.x - cx, ly = callGlow.y - cy; const ll = Math.hypot(lx, ly) || 1; lx /= ll; ly /= ll;
        let fb = 0, fp = -Infinity; // le vertex de FRONT (projection max vers la lueur)
        for (let i = 0; i < n; i++) { const pr = (poly.vx[i] - cx) * lx + (poly.vy[i] - cy) * ly; if (pr > fp) { fp = pr; fb = i; } }
        poly.pinX = poly.vx[fb] + lx * LOOK; poly.pinY = poly.vy[fb] + ly * LOOK; // cible bornée = front + lookahead
      }
    }

    // Étape 3a — update wander state une fois par draw frame
    // (theta, gain, force vector, sFace slide, eye s propagation)
    ensemble.updateWander();

    // Scène appel/traversée — APRÈS le wander : les yeux se posent sur la LUEUR (« desire emerges
    // in the looking »). Le regard regarde l'objet du désir, au lieu de suivre la vélocité bruitée
    // du stroke (qui wobble). En traversée : elle regarde la colonie pendant toute l'approche.
    if (obsScene === 'call' || obsScene === 'traverse' || obsScene === 'wedge') {
      for (const poly of ensemble.polygons) {
        if (!poly._callSeeker || !poly.eyes) continue;
        const c = poly.centroid();
        const ang = Math.atan2(callGlow.y - c.y, callGlow.x - c.x);
        let dS = ((ang / (2 * Math.PI)) + 1) % 1 - poly.sFace;
        if (dS > 0.5) dS -= 1; if (dS < -0.5) dS += 1;
        poly.sFace = (poly.sFace + dS * 0.18 + 1) % 1; // slide doux : le regard se pose sur la lueur
        for (const eye of poly.eyes) if (eye.sOffset !== undefined) eye.s = (poly.sFace + eye.sOffset + 1) % 1;
      }
    }

    // Scène colonie — PERCEPTION par le REGARD (test trio : la vie est dans l'œil, pas le corps).
    // TOUTES les cellules tournent leur regard vers le curseur (corps immobile, yeux qui te suivent),
    // à vitesse drowsy, indépendante du framerate. faceSAt (ray-cast) → suivi angulaire UNIFORME même
    // sur cellule déformée. Coût ~nul (per-frame, hors substeps). Kill-test œil : aware/vivant ou uncanny ?
    // NB : le « réveil LOCAL » (seules les proches remarquent) viendra comme un FADE d'attention — PAS
    // comme le poids-proximité d'avant (w = 1−d/R) qui RALENTISSAIT le regard quand le curseur s'éloignait
    // → c'était le « stick dans un domaine angulaire » des cellules périphériques (centre épargné car curseur toujours proche).
    if ((obsScene === 'colony' || obsScene === 'traverse') && colonyPhase === 'awake') {
      let mx, my; // la cible du regard : le curseur (scène 9) ou LA VOYAGEUSE (traversée — les regards se croisent)
      if (obsScene === 'traverse' && travSwimmer) { const c = travSwimmer.centroid(); mx = c.x; my = c.y; }
      else { mx = (mouseX - width / 2 - panX) / SCALE; my = (mouseY - height / 2 - panY) / SCALE; }
      const dt = Math.min(deltaTime || 16, 200) / 1000;        // temps réel → vitesse du regard indépendante du framerate
      for (const poly of ensemble.polygons) {
        if (!poly.eyes || poly.gazeWeight < 0.1) continue; // ne suit que les cellules ATTENTIVES (gazeWeight) — au repos, pas de tracking
        if (poly._isSwimmer) continue;                     // la voyageuse a son propre regard (la lueur), pas elle-même
        const c = poly.centroid();
        const ang = Math.atan2(my - c.y, mx - c.x);
        const targetS = faceSAt(poly, c.x, c.y, ang);          // arclength via ray-cast → uniforme sur cellule déformée
        let dS = targetS - poly.sFace;
        if (dS > 0.5) dS -= 1; if (dS < -0.5) dS += 1;
        const slide = 1 - Math.exp(-GAZE_RATE * (1 + 2 * poly.gazeWeight) * dt); // slide plus VIF quand attentif (gazeWeight haut → track serré, pas drowsy)
        poly.sFace = (poly.sFace + dS * slide + 1) % 1;
        for (const eye of poly.eyes) if (eye.sOffset !== undefined) eye.s = (poly.sFace + eye.sOffset + 1) % 1;
      }
    }

    // Fige-pour-viewing (scènes colonie/traversée, touche V) : on saute la physique (le coût des
    // 300 substeps) mais on garde le regard vivant (updateWander + gaze, per-frame) → corps
    // immobiles + yeux qui suivent, à 60 FPS lisse.
    // TRAVERSÉE : LE SWAP — sous gel, seul le nageur entre en physique (ensemble.polygons = [lui]
    // le temps des substeps). La colonie reste la géométrie gelée validée sous V, le nageur nage
    // à plein débit (banc probe-swap : colonie BIT-IDENTIQUE, ré-entrée full stable, 60 FPS).
    // computeInteractions est court-circuitée pendant le swap : un corps SEUL n'a pas de paire,
    // et ses self-appels (scan 3×3 sur les quasi-voisins du contour) sont des early-outs purs —
    // trajectoire BIT-IDENTIQUE avec/sans au régime de nage a=0.18 (banc probe-ci-equiv ; un corps
    // PLIÉ sur lui-même la réclamerait). Valide pour l'APPROCHE : aucun contact nageur-colonie.
    const bodiesFrozen = (obsScene === 'colony' || obsScene === 'traverse') && colonyPhase === 'awake' && colonyFrozen;
    if (bodiesFrozen && obsScene === 'traverse' && travSwimmer) {
      const all = ensemble.polygons, ci = ensemble.computeInteractions, drag0 = drag;
      drag = null; // le drag stocke un INDEX : sous swap, polygons[0] = la voyageuse → un clic sur la
                   // cellule centrale la tracterait au curseur (le rayon-tracteur interdit). Aucune
                   // main pendant le swap ; la sélection est restaurée après.
      ensemble.polygons = [travSwimmer];
      ensemble.computeInteractions = NOOP_CI;
      try {
        for (let s = 0; s < CFG.substeps; s++) ensemble.step();
      } finally {
        ensemble.computeInteractions = ci;
        ensemble.polygons = all;
        drag = drag0;
      }
    } else if (!bodiesFrozen) {
      for (let s = 0; s < CFG.substeps; s++) {
        ensemble.step();
      }
    }

    // Mode observation — accumule la traînée du centroïde (1 pt/2 frames, cap 300) → voir la dérive.
    if (obsTrails && frameCount % 2 === 0) {
      for (const poly of ensemble.polygons) {
        if (!poly.trail) poly.trail = [];
        const c = poly.centroid();
        poly.trail.push({ x: c.x, y: c.y });
        if (poly.trail.length > 300) poly.trail.shift();
      }
    }
  }

  // Refresh spatial hash for display when paused (when running, step() does it).
  if ((showGrid || showPairs) && ensemble.polygons.length > 0) {
    ensemble.buildBoxes();
  }

  if (showGrid) drawSpatialHash();

  // ─── Render ───
  push();
  translate(width / 2 + panX, height / 2 + panY);
  scale(SCALE, SCALE);
  strokeWeight(1 / SCALE);

  // Traînées (mode observation) — sous les créatures, à la teinte de chacune, fade vers la queue.
  if (obsTrails) {
    colorMode(HSB, 360, 100, 100, 255);
    noFill();
    strokeWeight(1.5 / SCALE);
    for (let p = 0; p < ensemble.polygons.length; p++) {
      const poly = ensemble.polygons[p];
      if (!poly.trail || poly.trail.length < 2) continue;
      const hue = HUES[p % HUES.length];
      for (let i = 1; i < poly.trail.length; i++) {
        stroke(hue, 50, 90, (i / poly.trail.length) * 130);
        line(poly.trail[i - 1].x, poly.trail[i - 1].y, poly.trail[i].x, poly.trail[i].y);
      }
    }
  }

  // Fantômes (scène mémoire) : la silhouette MARQUÉE initiale, que le corps QUITTE en s'arrondissant.
  if (obsScene === 'memory') {
    colorMode(RGB); noFill(); stroke(210, 160, 80, 120); strokeWeight(1.4 / SCALE);
    for (const poly of ensemble.polygons) {
      if (!poly._markGhost) continue;
      beginShape();
      for (const g of poly._markGhost) vertex(g.x, g.y);
      endShape(CLOSE);
    }
  }

  // La lueur (scène appel / wedge) : halo chaud, le but au-delà vers lequel la créature presse.
  if (obsScene === 'call' || obsScene === 'wedge') {
    colorMode(RGB); noStroke();
    for (let r = 6; r >= 1; r--) { fill(255, 238, 175, 16); circle(callGlow.x, callGlow.y, r * 0.55); }
    fill(255, 250, 220, 235); circle(callGlow.x, callGlow.y, 0.13);
    if (callFrozen) { noFill(); stroke(120, 200, 255, 220); strokeWeight(2.5 / SCALE); circle(callGlow.x, callGlow.y, 0.42); } // anneau cyan = lueur FIGÉE
  }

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
      // La VOYAGEUSE (_wedge) est rendue en ROUGE VIF — elle ET ses verts (gros) — pour la repérer
      // instantanément dans les screenshots de géométrie (dont : ses verts pénètrent-ils une voisine ?).
      const W = poly._wedge;
      if (W) {
        fill(0, 90, 50, 150);                                       // rouge sombre translucide (ne masque pas)
        stroke(0, 100, 100, 255); strokeWeight(2.4 / SCALE);        // contour rouge VIF, épais
      } else {
        fill(hue, 30, 25, 120);
        stroke(hue, 50, isSelected ? 90 : 60, 180);
        strokeWeight(isSelected ? 1.2 / SCALE : 0.6 / SCALE);
      }

      beginShape();
      for (let i = 0; i < n; i++) {
        vertex(poly.vx[i], poly.vy[i]);
      }
      endShape(CLOSE);

      noStroke();
      if (W) {
        fill(0, 100, 100, 255);                                     // verts ROUGE VIF, GROS (2× les autres)
        for (let i = 0; i < n; i++) circle(poly.vx[i], poly.vy[i], 8 / SCALE);
      } else {
        fill(hue, 40, 80, 200);
        for (let i = 0; i < n; i++) circle(poly.vx[i], poly.vy[i], 4 / SCALE);
      }

      const c = poly.centroid();
      fill(255);
      noStroke();
      textSize(12 / SCALE);
      textAlign(CENTER, CENTER);
      text(W ? 'V' : (p + 1), c.x, c.y);                            // 'V' = la voyageuse ; sinon le numéro
    }

    // ─── EYES (rendu dans les deux modes) ───
    // - debug : petit marqueur jaune pour voir où l'œil est ancré
    // - creature : œil rond blanc, écrase vertical quand blink, courbe asymétrique
    //   (fermeture rapide t² jusqu'à 0.35, ouverture lente 1-t(2-t) jusqu'à 1.0)
    if (poly.eyes && poly.eyes.length > 0 && viewMode === 'creature') { // yeux SEULEMENT en mode creature — en debug, géométrie pure (verts lisibles)
      const arc = precomputeArclength(poly);
      const cen = poly.centroid();

      // Axe de blink partagé : direction radiale au point s_face (centroïde → contour).
      // Le slit fermé s'aligne sur la tangente locale du contour, et les deux
      // yeux clignent dans la même direction (l'axe vient de la créature, pas
      // de l'œil individuel).
      const vis = poly._eyeVis !== undefined ? poly._eyeVis : 1;
      const lum = poly._eyeLum !== undefined ? poly._eyeLum : 1;

      for (const eye of poly.eyes) {
        const pos = eyePosition(poly, eye.s, arc, cen);
        colorMode(RGB);
        if (viewMode === 'creature') {
          // Point-œil — loi par VARIANTE (touche E) :
          //  - hybrid (DÉFAUT) : dormante = fantôme α73 (étincelle transparente), éveillée =
          //    braise wakeLum OPAQUE ; crossfade des deux rendus par arousal → le réveil
          //    est une SOLIDIFICATION (le diffus se condense en point solide gris-bleu)
          //  - color : alpha ← vis seul (ouvert = opaque), lum ← couleur braise→étincelle
          //  - alpha : l'ancienne loi (lum dans l'alpha — le fantôme pur)
          // Taille ∝ vis (le point se rétrécit en se fermant), plancher px optionnel.
          // (Pas de squish de paupière : sous-pixel → scintillement, mode d'échec #5.)
          const V = EYE_VARIANTS[eyeVariant];
          const ar = Math.max(poly.arousal !== undefined ? poly.arousal : 1, poly._flashEnv || 0);
          const a = V.law === 'color' ? 235 * vis
                  : V.law === 'hybrid' ? 235 * vis * (lum + (1 - lum) * ar)
                  : 235 * vis * lum;
          if (a > 3) {
            noStroke();
            let d = EYE_DIAMETER * ((poly.spawnR || 0.5) / 0.5) * (0.45 + 0.55 * vis); // œil ∝ taille du corps : ratio œil/corps CONSTANT = une seule espèce (un ratio variable lirait « autre espèce »). INTER_EYE (arclength) et EYE_INSET (fraction) scalent déjà gratuitement.
            d = Math.max(d, (V.floorPx || EYE_FLOOR_PX) / SCALE); // plancher global (variante peut le relever)
            if (V.law === 'color') {
              fill(EYE_EMBER[0] + (EYE_SPARK[0] - EYE_EMBER[0]) * lum,
                   EYE_EMBER[1] + (EYE_SPARK[1] - EYE_EMBER[1]) * lum,
                   EYE_EMBER[2] + (EYE_SPARK[2] - EYE_EMBER[2]) * lum, a);
            } else if (V.law === 'hybrid') {
              // couleur : étincelle (dormante) → braise wakeLum (éveillée), pilotée par arousal
              const cp = 1 + (V.wakeLum - 1) * ar;
              fill(EYE_EMBER[0] + (EYE_SPARK[0] - EYE_EMBER[0]) * cp,
                   EYE_EMBER[1] + (EYE_SPARK[1] - EYE_EMBER[1]) * cp,
                   EYE_EMBER[2] + (EYE_SPARK[2] - EYE_EMBER[2]) * cp, a);
            } else {
              fill(220, 240, 255, a);
            }
            circle(pos.x, pos.y, d);
          }
        } else {
          noStroke();
          fill(255, 240, 150, 220);
          circle(pos.x, pos.y, 5 / SCALE);
        }
        colorMode(HSB, 360, 100, 100, 255);
      }
    }

    // Marqueur PIN — anneau cyan au centroïde si épinglé (clic droit ; autres scènes, les deux modes).
    // En scène wedge : marqueur SUBTIL (petit anneau gris-bleu) sur le TISSU ancré seulement, et en
    // mode DEBUG uniquement → on voit l'appui à l'analyse, sans polluer la vidéo creature (propre pour
    // juger le tonal). La voyageuse (déjà rouge) n'en a pas.
    if (poly.pinned) {
      const cp = poly.centroid();
      colorMode(RGB);
      noFill();
      if (obsScene === 'wedge') {
        if (poly._tissue && viewMode === 'debug') {
          stroke(150, 170, 195, 95);
          strokeWeight(0.8 / SCALE);
          circle(cp.x, cp.y, 14 / SCALE);
        }
      } else {
        stroke(120, 230, 255, 235);
        strokeWeight(2 / SCALE);
        circle(cp.x, cp.y, 22 / SCALE);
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

  const swimLines = ensemble.polygons.map((poly, p) => {
    if (!poly.swim) return null;
    const c = poly.centroid();
    const dts = ensemble.t - (poly._spawnT || 0);
    const dist = poly._spawnC ? Math.hypot(c.x - poly._spawnC.x, c.y - poly._spawnC.y) : 0;
    const U = dts > 0.05 ? dist / dts : 0;
    return `   #${p + 1}  ${poly.swim.mode.padEnd(9)} aniso ${poly.swim.aniso}   U = ${U.toFixed(3)} diam/s`;
  }).filter(Boolean);

  const lines = [
    `proto-e — mode observation   [scène : ${obsScene}]`,
    `FPS ${frameRate().toFixed(0)} | polys ${ensemble.polygons.length} | verts ${totalVerts} | substeps ${CFG.substeps} | t ${ensemble.t.toFixed(2)}`,
    ``,
    `SCÈNES   [1] solo   [2] TRAVERSÉE   [4] aniso 1·2·4·8   [5] contact   [6] FRONDE   [8] APPEL   [9] COLONIE`,
    ``,
    `NAGEURS  ${obsScene === 'traverse' ? `portée seed ${travSeedR.toFixed(2)} S/D` : `amp ${obs.a.toFixed(2)} S/D`}    f ${obs.f.toFixed(1)} Hz H/J    aniso ${obs.aniso} K/L    mode [M] ${obs.mode}`,
    `         [T] traînées ${obsTrails ? 'ON' : 'off'}    [B] vue ${viewMode}    [E] œil-repos ${EYE_VARIANTS[eyeVariant].name}    [Q] flash-réveil ${flashOn ? 'ON' : 'off'}    [Espace] pause${paused ? ' ⏸' : ''}    [R] recharge    [?] aide`,
  ];
  if (swimLines.length) lines.push('', ...swimLines);
  if (obsScene === 'fronde') {
    const A = ensemble.polygons.find(p => p._fronde);
    if (A) {
      const c = A.centroid();
      let vx = 0, vy = 0; for (let i = 0; i < A.n; i++) { vx += A.vvx[i]; vy += A.vvy[i]; } vx /= A.n; vy /= A.n;
      const eloign = A._frondeOrbiting ? Math.hypot(c.x - frondeAnchor.x, c.y - frondeAnchor.y) - (A._frondeR0 || 0) : 0;
      const torn = eloign > 1;
      const phase = !A._frondeOrbiting ? 'approche du rim' : (torn ? "ARRACHÉE ! la fronde l'a détachée" : 'orbite, collée au rim');
      lines.push('', `FRONDE — ${phase}   drive ${frondeF.toFixed(0)}  (S/D = ± force)`,
        `   v ${Math.hypot(vx, vy).toFixed(1)}    éloignement du rim ${eloign >= 0 ? '+' : ''}${eloign.toFixed(2)} diam`,
        `   A spawnée À PART, poussée sur le rim CONVEXE, puis drivée tangentiellement.`,
        `   → faible force : orbite collée.  Pousse D au-delà de ~50 : elle S'ARRACHE.`);
    }
  }
  if (obsScene === 'memory') {
    lines.push('', `MÉMOIRE DE FORME — le substrat n'en a AUCUNE`);
    for (const poly of ensemble.polygons) {
      if (!poly._markGhost) continue;
      lines.push(`   ${(poly._markLabel || '').padEnd(12)} circularité ${polyCircularity(poly).toFixed(2)}  → 1.00 (rond / neuf)`);
    }
    lines.push(`   contour orange = la forme MARQUÉE de départ ; le corps la QUITTE,`,
      `   se lisse vers le cercle-nouveau-né. « le corps oublie sa vie. »`,
      `   (gam + aire arrondissent tout ; kb/bending déclaré mais NON implémenté)`);
  }
  if (obsScene === 'call') {
    const A = ensemble.polygons.find(p => p._callSeeker);
    const d = A ? Math.hypot(A.centroid().x - callGlow.x, A.centroid().y - callGlow.y) : 0;
    lines.push('', `L'APPEL — la lueur suit ton CURSEUR. Déplace-la, la créature te suit.`,
      `   distance à la lueur ${d.toFixed(1)} diam`,
      `   perception (gradient) → AXE de la nage → elle se NAGE vers la lueur.`,
      `   aucune force sur elle : pas un rayon-tracteur, du désir qui rampe.`,
      `   « carried by a momentum that dies, toward the glow »`);
  }
  if (obsScene === 'traverse' && travSwimmer) {
    const c = travSwimmer.centroid();
    let dMin = Infinity, nAwake = 0, nCells = 0;
    for (const p of ensemble.polygons) {
      if (p._isSwimmer) continue;
      nCells++;
      if ((p.arousal || 0) > 0.3) nAwake++;
      const pc = p.centroid();
      const d = Math.hypot(pc.x - c.x, pc.y - c.y);
      if (d < dMin) dMin = d;
    }
    const gap = dMin - 1.0; // centroïde-à-centroïde − les deux rayons ≈ gap membrane-membrane
    lines.push('', `LA TRAVERSÉE — elle se nage vers la colonie ; la colonie s'éveille à son approche.`,
      `   gap au bord ${gap.toFixed(2)} wu   éveillées ${nAwake}/${nCells}   portée du seed ${travSeedR.toFixed(2)} wu (S/D)`,
      `   gel ${colonyFrozen ? 'ON (le swap : elle seule en physique, 60 FPS)' : 'OFF (physique pleine — lent)'} [V]   [W] rendort la colonie   [H/J] fréquence (itérer vite, juger à 1.0)`);
  }
  if (obsScene === 'colony') {
    lines.push('', `COLONIE — repos ; curseur = voyageur (réveil RELAIS) ; [V] fige 60 FPS ; [W] rendort`,
      `   polydispersité de taille  ${sizeSpread > 0 ? `×${sizeSpread.toFixed(1)} → r∈[${(0.5 + sizeSpread * (0.42 - 0.5)).toFixed(2)},${(0.5 + sizeSpread * (0.60 - 0.5)).toFixed(2)}]` : 'OFF (mono r=0.50)'}  [O/P]   rayon quenched seedé par index (reload-stable)`,
      `   test au socle gelé : choisis une cellule, détourne 10 s, retrouve-la — par la TAILLE seule.`);
  }
  if (obsScene === 'contact') lines.push('', `contact : clic-G drag · clic-D PIN · flèches intent (F=${INTENT_FORCE}) · [=] spawn`);
  if (gridStats) lines.push('', gridStats);
  if (pairsStats) lines.push(pairsStats);
  let y = 10;
  if (!recorder) for (const line of lines) { text(line, 10, y); y += 14; } // HUD masqué pendant l'enregistrement → vidéo propre (pas de texte de debug qui lirait « démo technique »)

  if (showHelp && !recorder) drawHelp();
  if (recorder) recorder.capture(document.querySelector('canvas')); // 1 frame capturée par draw, assemblée à 30 FPS (découplé du wall-clock)
};

// ─── Interaction ───

window.mousePressed = function () {
  // Drag de l'overlay d'aide : prioritaire quand il est affiché et qu'on clique dessus.
  if (showHelp && helpRect &&
      mouseX >= helpRect.x && mouseX <= helpRect.x + helpRect.w &&
      mouseY >= helpRect.y && mouseY <= helpRect.y + helpRect.h) {
    helpDrag = { dx: mouseX - helpX, dy: mouseY - helpY };
    return;
  }

  const sx = (mouseX - width / 2 - panX) / SCALE;
  const sy = (mouseY - height / 2 - panY) / SCALE;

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
  helpDrag = null;
};

window.keyPressed = function () {
  if (key === ' ' || keyCode === 32) {
    paused = !paused;
    return;
  }
  if (key === '?') { showHelp = !showHelp; return; } // overlay des raccourcis
  const k = typeof key === 'string' ? key.toLowerCase() : '';
  if (k === 'r') { loadScene(obsScene); return; } // recharge la scène courante
  // ─── Scènes du mode observation ───
  if (key === '1') { loadScene('solo'); return; }
  if (key === '2') { loadScene('traverse'); return; } // (texture/wall/memory débindées — scènes dispo via loadScene() en console)
  if (key === '4') { loadScene('aniso'); return; }
  if (key === '5') { loadScene('contact'); return; }
  if (key === '6') { loadScene('fronde'); return; }
  if (key === '8') { loadScene('call'); return; }
  if (key === '9') { loadScene('colony'); return; }
  if (key === '3') { loadScene('wedge'); return; }
  // ─── Réglages live des nageurs (a/f communs ; aniso/mode écrasent le contraste de scène) ───
  if (k === 's') { if (obsScene === 'fronde') { frondeF = Math.max(0, frondeF - 15); } else if (obsScene === 'traverse') { travSeedR = Math.max(1.0, +(travSeedR - 0.25).toFixed(2)); } else if (obsScene === 'wedge') { wedgeSpeed = Math.max(0.02, +(wedgeSpeed - 0.02).toFixed(2)); } else { obs.a = Math.max(0.02, +(obs.a - 0.02).toFixed(2)); applyObsAF(); } return; } // amplitude − / fronde drive − / traverse portée − / wedge douceur − (plus lent)
  if (k === 'd') { if (obsScene === 'fronde') { frondeF = Math.min(400, frondeF + 15); } else if (obsScene === 'traverse') { travSeedR = Math.min(8.0, +(travSeedR + 0.25).toFixed(2)); } else if (obsScene === 'wedge') { wedgeSpeed = Math.min(0.5, +(wedgeSpeed + 0.02).toFixed(2)); } else { obs.a = Math.min(0.40, +(obs.a + 0.02).toFixed(2)); applyObsAF(); } return; } // amplitude + / fronde drive + / traverse portée + / wedge douceur + (plus ferme)
  if (k === 'o') { if (obsScene === 'colony') { sizeSpread = Math.max(0, +(sizeSpread - 0.1).toFixed(2)); rescaleColony(); } return; } // polydispersité de taille − (live, rescale en place)
  if (k === 'p') { if (obsScene === 'colony') { sizeSpread = Math.min(5.0, +(sizeSpread + 0.1).toFixed(2)); rescaleColony(); } return; } // polydispersité de taille + (plafond 5.0 = r∈[0.10,1.00], vérifié sain au banc ; le vrai plafond est l'ŒIL : « une espèce » vs « un zoo »)
  if (k === 'h') { obs.f = Math.max(0.1, +(obs.f - 0.1).toFixed(1)); applyObsAF(); return; }   // fréquence −
  if (k === 'j') { obs.f = Math.min(2.0, +(obs.f + 0.1).toFixed(1)); applyObsAF(); return; }   // fréquence +
  if (k === 'k') { obs.aniso = Math.max(1, obs.aniso / 2); for (const p of ensemble.polygons) if (p.swim) p.swim.aniso = obs.aniso; return; }  // anisotropie −
  if (k === 'l') { obs.aniso = Math.min(32, obs.aniso * 2); for (const p of ensemble.polygons) if (p.swim) p.swim.aniso = obs.aniso; return; } // anisotropie +
  if (k === 'm') {
    obs.mode = OBS_MODES[(OBS_MODES.indexOf(obs.mode) + 1) % OBS_MODES.length];
    for (const p of ensemble.polygons) if (p.swim) p.swim.mode = obs.mode;
    return;
  }
  if (k === 't') { obsTrails = !obsTrails; if (obsTrails) for (const p of ensemble.polygons) p.trail = []; return; }
  if (k === 'e') { applyEyeVariant(eyeVariant + 1); return; } // cycle la variante du point-œil au repos (loi-couleur vs ancienne)
  if (k === 'q') { flashOn = !flashOn; return; } // toggle flash dinoflagellé au réveil (A/B : onset rapide vs ease doux)
  if (k === 'f') { if (obsScene === 'call') callFrozen = !callFrozen; return; } // fige/dégèle la lueur (rasoir source-fixe)
  if (k === 'v') { if (obsScene === 'colony' || obsScene === 'traverse') colonyFrozen = !colonyFrozen; return; } // fige les corps (garde le regard) → juger les yeux à 60 FPS (traverse : OFF = physique pleine ~0.5 FPS)
  if (k === 'w') { if ((obsScene === 'colony' || obsScene === 'traverse') && colonyPhase === 'awake') for (const p of ensemble.polygons) { if (!p._isSwimmer) { p.arousal = 0; p.gazeWeight = 0; } } return; } // reset la colonie au REPOS (traverse : rejoue le réveil sans relancer l'approche)
  if (k === '=' || k === '+') {
    if (obsScene === 'traverse') return; // un spawn hors physique (gel) serait un corps mort, arousal=1 → réveil fantôme du relais
    const sx = (mouseX - width / 2 - panX) / SCALE;
    const sy = (mouseY - height / 2 - panY) / SCALE;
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
  if (k === 'c') { // ENREGISTREMENT : toggle. C démarre ; re-C stoppe + télécharge le .webm (lecture 30 FPS, fluide).
    if (typeof CCapture === 'undefined') { console.warn('CCapture absent (vérifie index.html)'); return; }
    if (!recorder) {
      recorder = new CCapture({ format: 'webm', framerate: 30, name: 'wedge', verbose: false });
      recorder.start();
      console.log('● REC — chaque frame de draw est capturée (calcul lent OK). Re-appuie C pour stopper + sauver.');
    } else {
      recorder.stop(); recorder.save(); recorder = null; // télécharge wedge.webm
      console.log('■ REC sauvé → wedge.webm (Téléchargements).');
    }
    return;
  }
};

window.mouseWheel = function (e) {
  const factor = e.delta > 0 ? 0.9 : 1.1;
  // Zoom ANCRÉ SUR LE CURSEUR : le point du monde sous le curseur reste sous le curseur.
  // (on lit le monde sous le curseur, on rescale, on recale le pan pour fixer ce point)
  const wx = (mouseX - width / 2 - panX) / SCALE;
  const wy = (mouseY - height / 2 - panY) / SCALE;
  SCALE = Math.max(20, Math.min(8000, SCALE * factor));
  panX = mouseX - width / 2 - SCALE * wx;
  panY = mouseY - height / 2 - SCALE * wy;
  return false;
};

window.windowResized = function () { resizeCanvas(windowWidth, windowHeight); helpX = null; helpY = null; };

// ─── Export headless (Node) — zéro effet dans le navigateur (module undefined). ───
// Permet à un banc de test Node de charger la physique sans le rendu p5.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CFG, Polygon, Ensemble };
}
