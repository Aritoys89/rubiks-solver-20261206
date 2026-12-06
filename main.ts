// Rubik's Cube solver for the make.fun bounty rubiks-cube-solver-01-run-20261206.
// Written from scratch in this session: a Kociemba two-phase solver.
//
// Design:
//  - Cubie model (corner/edge permutation + orientation) with the 18 half-turn-metric
//    moves, parsed from the 54-letter Kociemba facelet string.
//  - Phase 1 reduces the cube to the subgroup G1 (all corners and edges oriented,
//    UD-slice edges inside the slice) using coordinates twist (3^7), flip (2^11) and
//    slice (C(12,4)); pruned by two runtime-generated tables, twist+flip and
//    slice+twist, searched with IDA*.
//  - Phase 2 solves inside G1 using coordinates corner permutation (8!), edge
//    permutation of the 8 non-slice edges (8!) and slice permutation (4!), pruned by
//    corner+slice and edge+slice tables, searched with IDA* over the 10 G1 moves.
//  - All pruning tables are generated at startup by breadth-first search (pure,
//    deterministic work); the search budget is a fixed node count per cube, never
//    the wall clock, so two runs produce byte-identical output.
//  - Solutions are polished by merging adjacent same-face moves. Phase 1 is
//    enumerated at exact depths from the minimal depth up to four depths beyond
//    it (capped at 12), keeping the shortest total found within the node budget;
//    each G1 state is phase-2-searched once per last move, duplicates skipped.
//  - The whole search runs on all three axes: the cube is relabeled so each
//    opposite face pair in turn becomes the U/D axis, solved, and the moves are
//    mapped back; the shortest of the three solutions wins. A relabeling keeps
//    the centres reading U,R,F,D,L,B, so the relabeled cube is a valid cube.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/* ================= cube model ================= */
// Facelet order: U, R, F, D, L, B, nine facelets each, row by row as seen from outside.
const FACES = 'URFDLB';
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)],
  [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)],
  [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)],
  [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)],
  [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)],
  [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)],
  [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)],
  [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns, as cubie permutations + orientation changes.
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Compose two cubie transforms: result = "do A, then do B".
function composeMove(A, B) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: move m = face * 3 + power, power 0 = quarter, 1 = half, 2 = counter-quarter.
const MCP = new Uint8Array(18 * 8); const MCO = new Uint8Array(18 * 8);
const MEP = new Uint8Array(18 * 12); const MEO = new Uint8Array(18 * 12);
for (let face = 0; face < 6; face++) {
  let cur = BASIC[face];
  for (let p = 0; p < 3; p++) {
    const m = face * 3 + p;
    for (let i = 0; i < 8; i++) { MCP[m * 8 + i] = cur.cp[i]; MCO[m * 8 + i] = cur.co[i]; }
    for (let i = 0; i < 12; i++) { MEP[m * 12 + i] = cur.ep[i]; MEO[m * 12 + i] = cur.eo[i]; }
    cur = composeMove(cur, BASIC[face]);
  }
}

// Apply move m to a cubie state, returning a new state.
function applyMove(S, m) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const b8 = m * 8; const b12 = m * 12;
  for (let i = 0; i < 8; i++) { const from = MCP[b8 + i]; cp[i] = S.cp[from]; co[i] = (S.co[from] + MCO[b8 + i]) % 3; }
  for (let i = 0; i < 12; i++) { const from = MEP[b12 + i]; ep[i] = S.ep[from]; eo[i] = (S.eo[from] + MEO[b12 + i]) % 2; }
  return { cp, co, ep, eo };
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/* ---- whole-cube relabeling: try the two-phase split on all three axes ---- */
// Face map pi: newFace[oldFace]; U=0,R=1,F=2,D=3,L=4,B=5.
// A: U->R, R->D, D->L, L->U (the R/L pair becomes the U/D axis).
// B: U->F, F->D, D->B, B->U (the F/B pair becomes the U/D axis).
const PI_A = [1, 3, 2, 4, 0, 5];
const PI_B = [2, 1, 3, 5, 4, 0];
const INV_A = [4, 0, 2, 1, 3, 5]; // a move on face g of the relabeled cube is a move on INV_A[g] of the original
const INV_B = [5, 1, 0, 2, 4, 3];
const faceOfIdx = (idx) => (idx / 9) | 0;
// Relabel a facelet string by pi: every facelet's colour c becomes pi(c) and
// its position moves with the rotation (the corner/edge facelet tables give
// the exact landing position). A relabeling keeps the centres reading
// U,R,F,D,L,B, so the result is a valid cube; solving it splits phases on a
// different axis of the same physical cube.
function relabelFacelets(str, pi) {
  const pos = new Array(54);
  for (let f = 0; f < 6; f++) pos[9 * f + 4] = 9 * pi[f] + 4;
  const cornerByFaces = {}; const edgeByFaces = {};
  for (let j = 0; j < 8; j++) cornerByFaces[CORNER_FACELET[j].map(faceOfIdx).slice().sort().join(',')] = j;
  for (let j = 0; j < 12; j++) edgeByFaces[EDGE_FACELET[j].map(faceOfIdx).slice().sort().join(',')] = j;
  for (let i = 0; i < 8; i++) {
    const faces = CORNER_FACELET[i].map(faceOfIdx);
    const j = cornerByFaces[faces.map((f) => pi[f]).slice().sort().join(',')];
    for (let n = 0; n < 3; n++) {
      const target = pi[faceOfIdx(CORNER_FACELET[i][n])];
      const n2 = CORNER_FACELET[j].findIndex((idx) => faceOfIdx(idx) === target);
      pos[CORNER_FACELET[i][n]] = CORNER_FACELET[j][n2];
    }
  }
  for (let i = 0; i < 12; i++) {
    const faces = EDGE_FACELET[i].map(faceOfIdx);
    const j = edgeByFaces[faces.map((f) => pi[f]).slice().sort().join(',')];
    for (let n = 0; n < 2; n++) {
      const target = pi[faceOfIdx(EDGE_FACELET[i][n])];
      const n2 = EDGE_FACELET[j].findIndex((idx) => faceOfIdx(idx) === target);
      pos[EDGE_FACELET[i][n]] = EDGE_FACELET[j][n2];
    }
  }
  const out = new Array(54);
  for (let q = 0; q < 54; q++) out[pos[q]] = FACES[pi[FACES.indexOf(str[q])]];
  return out.join('');
}
const AXES = [
  { pi: null, inv: [0, 1, 2, 3, 4, 5] },
  { pi: PI_A, inv: INV_A },
  { pi: PI_B, inv: INV_B },
];
// Solve on every axis and keep the shortest solution (moves mapped back).
function solveBest(facelets) {
  let best = null;
  for (const ax of AXES) {
    const cube = ax.pi ? fromFacelets(relabelFacelets(facelets, ax.pi)) : fromFacelets(facelets);
    if (!cube) continue;
    let s = solveCube(cube, NODES_PER_CUBE);
    if (!s) s = solveCube(cube, NODES_PER_CUBE * 4);
    if (!s) continue;
    const mapped = simplify(s.map((m) => ax.inv[(m / 3) | 0] * 3 + (m % 3)));
    if (!best || mapped.length < best.length) best = mapped;
  }
  return best;
}

// Parse a 54-letter facelet string into a cubie state, or null when it names no cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

/* ================= coordinates ================= */
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomial coefficients C(n, k) for 0 <= n <= 12.
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) BINOM[n][k] = k < 0 || k > n ? 0 : k === 0 || k === n ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

function twistIndex(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipIndex(eo) { let v = 0; for (let i = 0; i < 11; i++) v = (v << 1) | eo[i]; return v; }
function sliceIndex(ep) {
  // Positions of the four UD-slice edges, ranked so the solved positions
  // {8, 9, 10, 11} rank 0: mirror the positions (11 - p) before ranking.
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  const r0 = 11 - p[3]; const r1 = 11 - p[2]; const r2 = 11 - p[1]; const r3 = 11 - p[0];
  return BINOM[r0][1] + BINOM[r1][2] + BINOM[r2][3] + BINOM[r3][4];
}
function permIndex(a, n) {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
const cpIndex = (cp) => permIndex(cp, 8);
const ep8Index = (ep) => permIndex(ep.slice(0, 8), 8);
const spIndex = (ep) => permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);

function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i]; const d = (idx / f) | 0; idx -= d * f;
    a[i] = avail.splice(d, 1)[0];
  }
  return a;
}
function twistFromIndex(v) {
  const co = new Array(8).fill(0); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; s += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipFromIndex(v) {
  const eo = new Array(12).fill(0); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v & 1; s += eo[i]; v >>= 1; }
  eo[11] = s % 2;
  return eo;
}
function slicePositionsFromIndex(v) {
  const r = new Array(4);
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (BINOM[n + 1][k] <= v) n++;
    r[k - 1] = n; v -= BINOM[n][k];
  }
  // Un-mirror: the stored rank is over mirrored positions.
  return [11 - r[3], 11 - r[2], 11 - r[1], 11 - r[0]];
}
function epFromSlicePositions(p) {
  const ep = new Array(12); let e = 0;
  for (let i = 0; i < 12; i++) {
    const k = p.indexOf(i);
    ep[i] = k >= 0 ? 8 + k : e++;
  }
  return ep;
}

const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const ZERO_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// Coordinate move tables, built by applying each move to a representative cube.
const TWIST_MOV = new Uint16Array(2187 * 18);
const FLIP_MOV = new Uint16Array(2048 * 18);
const SLICE_MOV = new Uint16Array(495 * 18);
for (let v = 0; v < 2187; v++) {
  const S = { cp: ID_CP, co: twistFromIndex(v), ep: ID_EP, eo: ZERO_EO };
  for (let m = 0; m < 18; m++) TWIST_MOV[v * 18 + m] = twistIndex(applyMove(S, m).co);
}
for (let v = 0; v < 2048; v++) {
  const S = { cp: ID_CP, co: ZERO_CO, ep: ID_EP, eo: flipFromIndex(v) };
  for (let m = 0; m < 18; m++) FLIP_MOV[v * 18 + m] = flipIndex(applyMove(S, m).eo);
}
for (let v = 0; v < 495; v++) {
  const S = { cp: ID_CP, co: ZERO_CO, ep: epFromSlicePositions(slicePositionsFromIndex(v)), eo: ZERO_EO };
  for (let m = 0; m < 18; m++) SLICE_MOV[v * 18 + m] = sliceIndex(applyMove(S, m).ep);
}

// Phase-2 moves (the subgroup G1): U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const CP2_MOV = new Uint16Array(40320 * 10);
const EP2_MOV = new Uint16Array(40320 * 10);
const SP2_MOV = new Uint8Array(24 * 10);
for (let v = 0; v < 40320; v++) {
  const cp = permFromIndex(v, 8);
  const S = { cp, co: ZERO_CO, ep: ID_EP, eo: ZERO_EO };
  for (let k = 0; k < 10; k++) CP2_MOV[v * 10 + k] = cpIndex(applyMove(S, P2[k]).cp);
}
for (let v = 0; v < 40320; v++) {
  const ep = permFromIndex(v, 8).concat([8, 9, 10, 11]);
  const S = { cp: ID_CP, co: ZERO_CO, ep, eo: ZERO_EO };
  for (let k = 0; k < 10; k++) EP2_MOV[v * 10 + k] = ep8Index(applyMove(S, P2[k]).ep);
}
for (let v = 0; v < 24; v++) {
  const sp = permFromIndex(v, 4);
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
  const S = { cp: ID_CP, co: ZERO_CO, ep, eo: ZERO_EO };
  for (let k = 0; k < 10; k++) SP2_MOV[v * 10 + k] = spIndex(applyMove(S, P2[k]).ep);
}

/* ================= pruning tables (breadth-first search at startup) ================= */
const BFS_QUEUE = new Int32Array(2187 * 2048);
function buildPrune(movA, nA, movB, nB, nMoves) {
  const N = nA * nB;
  const depth = new Int8Array(N).fill(-1);
  const q = BFS_QUEUE;
  let head = 0; let tail = 0;
  depth[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++]; const d = depth[idx] + 1;
    const a = (idx / nB) | 0; const b = idx % nB;
    const ba = a * nMoves; const bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const j = movA[ba + m] * nB + movB[bb + m];
      if (depth[j] < 0) { depth[j] = d; q[tail++] = j; }
    }
  }
  return depth;
}
const P1_TF = buildPrune(TWIST_MOV, 2187, FLIP_MOV, 2048, 18); // (twist, flip)
const P1_ST = buildPrune(SLICE_MOV, 495, TWIST_MOV, 2187, 18); // (slice, twist)
const P1_SF = buildPrune(SLICE_MOV, 495, FLIP_MOV, 2048, 18); // (slice, flip)
const P2_CP = buildPrune(CP2_MOV, 40320, SP2_MOV, 24, 10); // (corner perm, slice perm)
const P2_EP = buildPrune(EP2_MOV, 40320, SP2_MOV, 24, 10); // (edge perm, slice perm)

const h1 = (t, f, s) => {
  const a = P1_TF[t * 2048 + f]; const b = P1_ST[s * 2187 + t]; const c = P1_SF[s * 2048 + f];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
};
const h2 = (cp, ep, sp) => {
  const a = P2_CP[cp * 24 + sp]; const b = P2_EP[ep * 24 + sp];
  return a > b ? a : b;
};

/* ================= search ================= */
const ABORT = {}; // node budget exhausted
const STOP = {}; // enumeration cap reached
let nodeCount = 0;
let nodeBudget = 0;

// Search budget per cube (fixed work, never the clock). Tuned so the whole set
// finishes well inside the 60 s wall on a single slow CPU.
const NODES_PER_CUBE = 40000000;

// Phase-1 depth-first search with the pruning heuristic. Calls onSol(path) for
// every solution reached within maxDepth; onSol may throw STOP to end the search.
function dfs1(t, f, s, rem, lastFace, path, onSol) {
  if (++nodeCount > nodeBudget) throw ABORT;
  // Report a G1 state only when reached exactly at the depth limit: the same
  // state is found at its minimal depth in an earlier d1 iteration, so
  // reporting it again here would only re-solve it in phase 2. Never extend
  // past G1 (a path that enters G1 and leaves is not a phase-1 solution).
  if (t === 0 && f === 0 && s === 0) { if (rem === 0) onSol(path); return; }
  if (rem === 0) return;
  if (h1(t, f, s) > rem) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    path.push(m);
    dfs1(TWIST_MOV[t * 18 + m], FLIP_MOV[f * 18 + m], SLICE_MOV[s * 18 + m], rem - 1, face, path, onSol);
    path.pop();
  }
}

// Phase-2 depth-first search; returns true when the state is solved within rem moves.
function dfs2(cp, ep, sp, rem, lastFace, path) {
  if (++nodeCount > nodeBudget) throw ABORT;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (rem === 0) return false;
  if (h2(cp, ep, sp) > rem) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2[k]; const face = (m / 3) | 0;
    if (face === lastFace) continue;
    path.push(m);
    if (dfs2(CP2_MOV[cp * 10 + k], EP2_MOV[ep * 10 + k], SP2_MOV[sp * 10 + k], rem - 1, face, path)) return true;
    path.pop();
  }
  return false;
}

// Shortest phase-2 solution (iterative deepening), or null past maxDepth.
function solvePhase2(cp, ep, sp, maxDepth) {
  for (let d = h2(cp, ep, sp); d <= maxDepth; d++) {
    const path = [];
    if (dfs2(cp, ep, sp, d, -1, path)) return path;
  }
  return null;
}

// Merge adjacent same-face moves (U U' cancels, U U becomes U2, ...).
function simplify(moves) {
  let arr = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of arr) {
      const last = out[out.length - 1];
      if (last !== undefined && ((last / 3) | 0) === ((m / 3) | 0)) {
        out.pop();
        const r = ((last % 3) + 1 + (m % 3) + 1) % 4;
        if (r !== 0) out.push(((last / 3) | 0) * 3 + (r - 1));
        changed = true;
      } else {
        out.push(m);
      }
    }
    arr = out;
  }
  return arr;
}

function solveCube(cube, budget) {
  nodeCount = 0;
  nodeBudget = budget;
  const t0 = twistIndex(cube.co); const f0 = flipIndex(cube.eo); const s0 = sliceIndex(cube.ep);
  let best = null; let bestLen = Infinity;
  let d1min = -1;
  // One phase-1 path per (G1 state, last move): a longer path to the same state
  // with the same last move can never beat the shorter one (same phase 2, and
  // the same boundary-merge potential), so later duplicates skip phase 2.
  const seen1 = new Set();
  const stateAfter = (path) => {
    let S = cube;
    for (const m of path) S = applyMove(S, m);
    return S;
  };
  // Enumerate phase-1 solutions at increasing depth; for each, take the shortest
  // phase-2 solution that can still beat the best total found so far.
  // Phase-1 depth is capped at 12: deeper phase 1 costs far more nodes than the
  // shorter phase 2 it can buy (measured at depth 13: +1 move on 1 cube for
  // 2x wall time, with the node budget aborting the search part-way).
  for (let d1 = h1(t0, f0, s0); d1 <= 12; d1++) {
    if (d1 >= bestLen) break; // a longer phase 1 alone cannot beat the best total
    if (d1min >= 0 && d1 > d1min + 4) break; // deeper phase 1 has diminishing returns
    let found = 0;
    const cap = 100000; // phase-1 solutions tried per depth
    try {
      dfs1(t0, f0, s0, d1, -1, [], (path) => {
        if (d1min < 0) d1min = path.length;
        found++;
        const S = stateAfter(path);
        const cp = cpIndex(S.cp); const ep = ep8Index(S.ep); const sp = spIndex(S.ep);
        const key1 = ((cp * 40320 + ep) * 24 + sp) * 18 + path[path.length - 1];
        if (seen1.has(key1)) return;
        seen1.add(key1);
        const maxD2 = bestLen === Infinity ? 18 : bestLen - path.length - 1;
        if (maxD2 >= h2(cp, ep, sp)) {
          const p2 = solvePhase2(cp, ep, sp, maxD2);
          if (p2) {
            const sol = simplify(path.concat(p2));
            if (sol.length < bestLen) { best = sol; bestLen = sol.length; }
          }
        }
        if (found >= cap) throw STOP;
      });
    } catch (e) {
      if (e === ABORT) break; // budget spent: keep the best solution found so far
      if (e !== STOP) throw e;
    }
    if (nodeCount > nodeBudget) break;
  }
  return best;
}

/* ================= driver ================= */
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  let sol = null;
  if (fromFacelets(facelets)) sol = solveBest(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol ? sol.map(moveName).join(' ') + '\n' : '\n');
}
