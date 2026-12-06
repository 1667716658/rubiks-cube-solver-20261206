// Rubik's Cube solver (Kociemba two-phase, multi-candidate optimisation).
//
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U,R,F,D,L,B),
// writes /output/<id>/solution.txt for every case in a single run.
// Optional --input <dir> / --output <dir> arguments override the paths
// (used only for local testing; defaults are /input and /output).
//
// Deterministic: no clock, no randomness, no environment access. Search
// effort is bounded by fixed node budgets, so repeated runs on the same
// input produce byte-for-byte identical output. Only Node built-ins used.

import * as fs from "node:fs";
import * as path from "node:path";

// ---------------------------------------------------------------- geometry
// Axes: x = R(+)/L(-), y = U(+)/D(-), z = F(+)/B(-).
// Facelet index = face*9 + row*3 + col, faces in order U,R,F,D,L,B.
// Row/column orientation per face follows the Kociemba convention:
//   U: rows B->F, cols L->R     R: rows U->D, cols F->B
//   F: rows U->D, cols L->R     D: rows F->B, cols L->R
//   L: rows U->D, cols B->F     B: rows U->D, cols R->L
const FACES = "URFDLB";

function faceletPosNormal(f, r, c) {
  if (f === 0) return [[c - 1, 1, r - 1], [0, 1, 0]]; // U
  if (f === 1) return [[1, 1 - r, 1 - c], [1, 0, 0]]; // R
  if (f === 2) return [[c - 1, 1 - r, 1], [0, 0, 1]]; // F
  if (f === 3) return [[c - 1, -1, 1 - r], [0, -1, 0]]; // D
  if (f === 4) return [[-1, 1 - r, c - 1], [-1, 0, 0]]; // L
  return [[1 - c, 1 - r, -1], [0, 0, -1]]; // B
}

const faceletIndex = new Map();
for (let f = 0; f < 6; f++)
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const [pos, nor] = faceletPosNormal(f, r, c);
      faceletIndex.set(pos.join(",") + "|" + nor.join(","), f * 9 + r * 3 + c);
    }

const normalFace = new Map([
  ["0,1,0", "U"], ["1,0,0", "R"], ["0,0,1", "F"],
  ["0,-1,0", "D"], ["-1,0,0", "L"], ["0,0,-1", "B"],
]);

// Corner positions in order URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB. Each entry:
// [position, [sticker normals]] with the U/D sticker first; the three
// normals are listed in a consistent cyclic order around the corner.
const CORNERS = [
  [[1, 1, 1], [[0, 1, 0], [1, 0, 0], [0, 0, 1]]],
  [[-1, 1, 1], [[0, 1, 0], [0, 0, 1], [-1, 0, 0]]],
  [[-1, 1, -1], [[0, 1, 0], [-1, 0, 0], [0, 0, -1]]],
  [[1, 1, -1], [[0, 1, 0], [0, 0, -1], [1, 0, 0]]],
  [[1, -1, 1], [[0, -1, 0], [0, 0, 1], [1, 0, 0]]],
  [[-1, -1, 1], [[0, -1, 0], [-1, 0, 0], [0, 0, 1]]],
  [[-1, -1, -1], [[0, -1, 0], [0, 0, -1], [-1, 0, 0]]],
  [[1, -1, -1], [[0, -1, 0], [1, 0, 0], [0, 0, -1]]],
];
// Edge positions in order UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. The
// primary sticker (U/D for UD edges, F/B for slice edges) is listed first.
const EDGES = [
  [[1, 1, 0], [[0, 1, 0], [1, 0, 0]]],
  [[0, 1, 1], [[0, 1, 0], [0, 0, 1]]],
  [[-1, 1, 0], [[0, 1, 0], [-1, 0, 0]]],
  [[0, 1, -1], [[0, 1, 0], [0, 0, -1]]],
  [[1, -1, 0], [[0, -1, 0], [1, 0, 0]]],
  [[0, -1, 1], [[0, -1, 0], [0, 0, 1]]],
  [[-1, -1, 0], [[0, -1, 0], [-1, 0, 0]]],
  [[0, -1, -1], [[0, -1, 0], [0, 0, -1]]],
  [[1, 0, 1], [[0, 0, 1], [1, 0, 0]]],
  [[-1, 0, 1], [[0, 0, 1], [-1, 0, 0]]],
  [[-1, 0, -1], [[0, 0, -1], [-1, 0, 0]]],
  [[1, 0, -1], [[0, 0, -1], [1, 0, 0]]],
];

function pieceTable(defs) {
  // For each position: facelet indices of its stickers, home colours,
  // and a lookup from sorted colour set to piece index.
  const facelets = defs.map(([pos, nors]) =>
    nors.map((nor) => faceletIndex.get(pos.join(",") + "|" + nor.join(","))));
  const colours = defs.map(([, nors]) => nors.map((nor) => normalFace.get(nor.join(","))));
  const byColours = new Map();
  colours.forEach((cols, i) => byColours.set([...cols].sort().join(""), i));
  return { facelets, colours, byColours };
}
const cornerPieces = pieceTable(CORNERS);
const edgePieces = pieceTable(EDGES);

// Parse a 54-letter facelet string into cubie arrays cp,co,ep,eo.
// co[i] = slot index (0..2) of the U/D sticker at corner position i;
// eo[i] = slot index (0..1) of the primary sticker at edge position i.
function parseCube(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = cornerPieces.facelets[i].map((idx) => s[idx]);
    const piece = cornerPieces.byColours.get([...cols].sort().join(""));
    if (piece === undefined) throw new Error("invalid corner at position " + i);
    cp[i] = piece;
    co[i] = cols.indexOf(cornerPieces.colours[piece][0]);
  }
  for (let i = 0; i < 12; i++) {
    const cols = edgePieces.facelets[i].map((idx) => s[idx]);
    const piece = edgePieces.byColours.get([...cols].sort().join(""));
    if (piece === undefined) throw new Error("invalid edge at position " + i);
    ep[i] = piece;
    eo[i] = cols.indexOf(edgePieces.colours[piece][0]);
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------------- moves
// Clockwise quarter turn of each face, as a rotation of (x,y,z), plus the
// layer test. Move index m = face*3 + (power-1), power 1,2,3 = cw,half,ccw.
const ROT = [
  (v) => [-v[2], v[1], v[0]], // U
  (v) => [v[0], v[2], -v[1]], // R
  (v) => [v[1], -v[0], v[2]], // F
  (v) => [v[2], v[1], -v[0]], // D
  (v) => [v[0], -v[2], v[1]], // L
  (v) => [-v[1], v[0], v[2]], // B
];
const LAYER = [
  (p) => p[1] === 1, (p) => p[0] === 1, (p) => p[2] === 1,
  (p) => p[1] === -1, (p) => p[0] === -1, (p) => p[2] === -1,
];
const MOVE_TOKENS = [];
for (let f = 0; f < 6; f++)
  MOVE_TOKENS.push(FACES[f], FACES[f] + "2", FACES[f] + "'");

// Cubie move transitions derived from the geometry: for move m and piece
// position i, dest = position the piece moves to, and trans[o] = new
// orientation slot when the old orientation slot was o.
function buildTransitions(defs) {
  const n = defs.length;
  const slots = defs[0][1].length;
  const posIndex = new Map(defs.map(([pos], i) => [pos.join(","), i]));
  const dest = new Int8Array(18 * n);
  const trans = new Int8Array(18 * n * slots);
  for (let f = 0; f < 6; f++) {
    for (let power = 1; power <= 3; power++) {
      const m = f * 3 + power - 1;
      const rot = (v) => {
        let w = v;
        for (let k = 0; k < power; k++) w = ROT[f](w);
        return w;
      };
      for (let i = 0; i < n; i++) {
        const [pos, nors] = defs[i];
        if (!LAYER[f](pos)) {
          dest[m * n + i] = i;
          for (let o = 0; o < slots; o++) trans[(m * n + i) * slots + o] = o;
        } else {
          const j = posIndex.get(rot(pos).join(","));
          dest[m * n + i] = j;
          for (let o = 0; o < slots; o++) {
            const nn = rot(nors[o]).join(",");
            trans[(m * n + i) * slots + o] =
              defs[j][1].findIndex((nor) => nor.join(",") === nn);
          }
        }
      }
    }
  }
  return { dest, trans, n, slots };
}
const cornerMove = buildTransitions(CORNERS);
const edgeMove = buildTransitions(EDGES);

// Apply move m to permutation/orientation arrays in place via scratch.
function applyMove(perm, orient, mv, m, scratchP, scratchO) {
  const { dest, trans, n, slots } = mv;
  for (let i = 0; i < n; i++) {
    const j = dest[m * n + i];
    scratchP[j] = perm[i];
    scratchO[j] = trans[(m * n + i) * slots + orient[i]];
  }
  for (let i = 0; i < n; i++) { perm[i] = scratchP[i]; orient[i] = scratchO[i]; }
}

// -------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  BINOM[n][0] = 1;
  for (let k = 1; k <= n; k++)
    BINOM[n][k] = (BINOM[n - 1][k - 1] || 0) + (BINOM[n - 1][k] || 0);
}

function encodeTwist(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function decodeTwist(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}
function encodeFlip(eo) {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + eo[i];
  return t;
}
function decodeFlip(t, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = t % 2; sum += eo[i]; t = (t / 2) | 0; }
  eo[11] = sum % 2;
}
// Positions of the four slice edges (pieces 8..11) as a combination rank.
function encodeSlice(ep) {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; rank += BINOM[i][k]; }
  return rank;
}
function decodeSlice(rank, ep) {
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (BINOM[p + 1][k] <= rank) p++;
    pos[k - 1] = p;
    rank -= BINOM[p][k];
  }
  let slicePiece = 8, udPiece = 0;
  const isSlice = new Array(12).fill(false);
  for (const p of pos) isSlice[p] = true;
  for (let i = 0; i < 12; i++) ep[i] = isSlice[i] ? slicePiece++ : udPiece++;
}
const SLICE_GOAL = encodeSlice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

function encodePerm(p, n, offset) {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[offset + j] < p[offset + i]) cnt++;
    rank += cnt * FACT[n - 1 - i];
  }
  return rank;
}
function decodePerm(rank, n, offset, p) {
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    let k = (rank / FACT[n - 1 - i]) | 0;
    rank -= k * FACT[n - 1 - i];
    let v = 0;
    while (true) { if (!used[v]) { if (k === 0) break; k--; } v++; }
    used[v] = true;
    p[offset + i] = v;
  }
}

// ------------------------------------------------------------ move tables
// Phase-2 moves: U/D any power, R/L/F/B half turns only.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

// Move tables are built by decoding each coordinate once and applying
// every move to that representative cubie state.
function buildOrientMoveTable(size, moves, mv, decode, encode) {
  const table = new Uint16Array(size * moves.length);
  const orient = new Int8Array(mv.n);
  const next = new Int8Array(mv.n);
  for (let coord = 0; coord < size; coord++) {
    decode(coord, orient);
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      for (let i = 0; i < mv.n; i++)
        next[mv.dest[m * mv.n + i]] =
          mv.trans[(m * mv.n + i) * mv.slots + orient[i]];
      table[coord * moves.length + mi] = encode(next);
    }
  }
  return table;
}
function buildPermMoveTable(size, moves, mv, decode, encode) {
  const table = new Uint16Array(size * moves.length);
  const perm = new Int8Array(mv.n);
  const next = new Int8Array(mv.n);
  for (let coord = 0; coord < size; coord++) {
    decode(coord, perm);
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      for (let i = 0; i < mv.n; i++) next[mv.dest[m * mv.n + i]] = perm[i];
      table[coord * moves.length + mi] = encode(next);
    }
  }
  return table;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);

const twistMove = buildOrientMoveTable(2187, ALL_MOVES, cornerMove,
  (coord, co) => decodeTwist(coord, co), (co) => encodeTwist(co));
const flipMove = buildOrientMoveTable(2048, ALL_MOVES, edgeMove,
  (coord, eo) => decodeFlip(coord, eo), (eo) => encodeFlip(eo));
const sliceMove = buildPermMoveTable(495, ALL_MOVES, edgeMove,
  (coord, ep) => decodeSlice(coord, ep), (ep) => encodeSlice(ep));
const cornerPermMove = buildPermMoveTable(40320, P2_MOVES, cornerMove,
  (coord, cp) => decodePerm(coord, 8, 0, cp), (cp) => encodePerm(cp, 8, 0));
const udEdgePermMove = buildPermMoveTable(40320, P2_MOVES, edgeMove,
  (coord, ep) => {
    decodePerm(coord, 8, 0, ep);
    ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
  },
  (ep) => encodePerm(ep, 8, 0));
const slicePermMove = buildPermMoveTable(24, P2_MOVES, edgeMove,
  (coord, ep) => {
    for (let i = 0; i < 8; i++) ep[i] = i;
    const sp = new Int8Array(4);
    decodePerm(coord, 4, 0, sp);
    for (let i = 0; i < 4; i++) ep[8 + i] = sp[i] + 8;
  },
  (ep) => encodePerm(
    [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4, 0));

// ----------------------------------------------------------- pruning tables
function buildPruning(na, nb, moveA, moveB, moves, goalA, goalB) {
  const nm = moves.length;
  const dist = new Uint8Array(na * nb).fill(255);
  const queue = new Int32Array(na * nb);
  let head = 0, tail = 0;
  const start = goalA * nb + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / nb) | 0;
    const b = idx - a * nb;
    const d = dist[idx] + 1;
    const baseA = a * nm, baseB = b * nm;
    for (let mi = 0; mi < nm; mi++) {
      const nidx = moveA[baseA + mi] * nb + moveB[baseB + mi];
      if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
    }
  }
  return dist;
}

const pruneTwistSlice = buildPruning(2187, 495, twistMove, sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const pruneFlipSlice = buildPruning(2048, 495, flipMove, sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const pruneCornerSlice = buildPruning(40320, 24, cornerPermMove, slicePermMove, P2_MOVES, 0, 0);
const pruneUdSlice = buildPruning(40320, 24, udEdgePermMove, slicePermMove, P2_MOVES, 0, 0);

// Deterministic pseudo-random move orders (fixed-seed LCG), used to avoid
// systematic bias when a candidate/node cap cuts a search short.
function makeOrders(count, moves, seed) {
  let state = seed >>> 0;
  const next = () => (state = (state * 1664525 + 1013904223) >>> 0);
  const orders = [];
  for (let i = 0; i < count; i++) {
    const arr = Int8Array.from(moves);
    for (let j = arr.length - 1; j > 0; j--) {
      const k = next() % (j + 1);
      const tmp = arr[j]; arr[j] = arr[k]; arr[k] = tmp;
    }
    orders.push(arr);
  }
  return orders;
}

function faceOf(m) { return (m / 3) | 0; }
// Canonical move restriction: never repeat a face, and within one axis
// only allow the faces in increasing order (opposite faces commute, so
// no solution length is lost).
function allowed(face, prevFace) {
  if (face === prevFace) return false;
  if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) return false;
  return true;
}

// For each random order and each previous face (-1 encoded as 6), the
// filtered list of moves that may follow it.
function makeAllowedLists(orders, moveOf) {
  const lists = [];
  for (const order of orders) {
    for (let prev = 0; prev < 7; prev++) {
      const prevFace = prev === 6 ? -1 : prev;
      lists.push(Int8Array.from(
        Array.from(order).filter((x) => allowed(faceOf(moveOf(x)), prevFace))));
    }
  }
  return lists;
}
const P1_LISTS = makeAllowedLists(makeOrders(64, ALL_MOVES, 0x9e3779b9), (m) => m);
const P2_LISTS = makeAllowedLists(
  makeOrders(64, Array.from({ length: 10 }, (_, i) => i), 0x85ebca6b),
  (mi) => P2_MOVES[mi]);

// ------------------------------------------------------------------ search
// Fixed node budgets per cube (deterministic effort bound).
const PHASE1_NODE_BUDGET = 24000000;
const PHASE2_NODE_BUDGET = 4000000;
const CANDIDATE_CAP_PER_LENGTH = 24000;
const PHASE2_CANDIDATE_NODE_CAP = 60000;

const stats = { phase1Nodes: 0, phase2Nodes: 0, candidates: 0 };
let showStatsGlobal = false;

// Phase-2 IDA*: find a solution of length <= maxDepth, or null. Node cap
// aborts the search (returns null) to bound effort per candidate.
function solvePhase2(corner, ud, sp, maxDepth, nodeCap) {
  const a = pruneCornerSlice[corner * 24 + sp];
  const b = pruneUdSlice[ud * 24 + sp];
  const h0 = a > b ? a : b;
  if (h0 === 0) return [];
  const path = new Int8Array(24);
  let nodes = 0;
  let aborted = false;
  let foundDepth = -1;

  function dfs(depth, limit, c, u, s, prevFace) {
    if (++nodes > nodeCap) { aborted = true; return; }
    const list = P2_LISTS[((((c * 31 + u * 7 + s) >>> 0) & 63) * 7) +
      (prevFace < 0 ? 6 : prevFace)];
    const cBase = c * 10, uBase = u * 10, sBase = s * 10;
    for (let oi = 0; oi < list.length; oi++) {
      const mi = list[oi];
      const nc = cornerPermMove[cBase + mi];
      const nu = udEdgePermMove[uBase + mi];
      const ns = slicePermMove[sBase + mi];
      const ha = pruneCornerSlice[nc * 24 + ns];
      const hb = pruneUdSlice[nu * 24 + ns];
      const h = ha > hb ? ha : hb;
      if (depth + 1 + h > limit) continue;
      const m = P2_MOVES[mi];
      path[depth] = m;
      if (h === 0) { foundDepth = depth + 1; return; }
      dfs(depth + 1, limit, nc, nu, ns, faceOf(m));
      if (aborted || foundDepth >= 0) return;
    }
  }

  for (let limit = h0; limit <= maxDepth; limit++) {
    dfs(0, limit, corner, ud, sp, -1);
    stats.phase2Nodes += nodes;
    nodes = 0;
    if (foundDepth >= 0) return Array.from(path.slice(0, foundDepth));
    if (aborted) return null;
  }
  return null;
}

// Merge adjacent same-face moves (can occur at the phase boundary).
function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    if (out.length > 0 && faceOf(out[out.length - 1]) === faceOf(m)) {
      const prev = out.pop();
      const power = ((prev % 3) + 1 + (m % 3) + 1) % 4;
      if (power !== 0) out.push(faceOf(m) * 3 + power - 1);
    } else {
      out.push(m);
    }
  }
  return out;
}

function solveCube(cube, nodeBudget, phase2Budget, limitLen) {
  const { cp, co, ep, eo } = cube;
  const solved = cp.every((v, i) => v === i) && ep.every((v, i) => v === i) &&
    co.every((v) => v === 0) && eo.every((v) => v === 0);
  if (solved) return [];

  const twist0 = encodeTwist(co);
  const flip0 = encodeFlip(eo);
  const slice0 = encodeSlice(ep);
  const ha0 = pruneTwistSlice[twist0 * 495 + slice0];
  const hb0 = pruneFlipSlice[flip0 * 495 + slice0];
  const h1 = ha0 > hb0 ? ha0 : hb0;

  let best = null;
  let bestLen = limitLen;
  let fallback = null; // [len, candidate] for a guaranteed solution
  let p1Nodes = 0;
  const phase2StartNodes = stats.phase2Nodes;

  const path = new Int8Array(24);
  // Scratch for reconstructing cubie permutations at a phase-1 leaf.
  const recCp = new Array(8), recEp = new Array(12);
  const recCo = new Array(8), recEo = new Array(12);
  const scratchP = new Array(12), scratchO = new Array(12);

  // Enumerate phase-1 solutions of increasing length. For each length,
  // collect candidate subgroup states, then try phase 2 on the most
  // promising ones (smallest phase-2 lower bound) and keep the shortest
  // total. Enumeration of one length is split over all one-move prefixes
  // with an equal node/candidate slice each, so that hitting the budget
  // still yields candidates from every part of the tree instead of only
  // the first subtree a plain DFS would exhaust.
  for (let len = h1; len < bestLen && len <= 14; len++) {
    if (p1Nodes > nodeBudget) break;
    if (best !== null && stats.phase2Nodes - phase2StartNodes > phase2Budget) break;

    const candidates = []; // [h2, pathString, corner, ud, slicePerm]
    let enumAborted = false;
    let nodeLimit = nodeBudget;
    let candidateLimit = CANDIDATE_CAP_PER_LENGTH;

    function dfs1(depth, twist, flip, slice, prevFace) {
      if (++p1Nodes > nodeLimit) { enumAborted = true; return; }
      if (depth === len) {
        if (twist === 0 && flip === 0 && slice === SLICE_GOAL) {
          for (let i = 0; i < 8; i++) { recCp[i] = cp[i]; recCo[i] = co[i]; }
          for (let i = 0; i < 12; i++) { recEp[i] = ep[i]; recEo[i] = eo[i]; }
          for (let i = 0; i < len; i++) {
            applyMove(recCp, recCo, cornerMove, path[i], scratchP, scratchO);
            applyMove(recEp, recEo, edgeMove, path[i], scratchP, scratchO);
          }
          const corner = encodePerm(recCp, 8, 0);
          const ud = encodePerm(recEp, 8, 0);
          const sp = encodePerm(
            [recEp[8] - 8, recEp[9] - 8, recEp[10] - 8, recEp[11] - 8], 4, 0);
          const ha = pruneCornerSlice[corner * 24 + sp];
          const hb = pruneUdSlice[ud * 24 + sp];
          candidates.push([ha > hb ? ha : hb,
            String.fromCharCode(...path.slice(0, len)), corner, ud, sp]);
          stats.candidates++;
          if (candidates.length >= candidateLimit) enumAborted = true;
        }
        return;
      }
      // A shorter phase-1 solution was already handled at a smaller len;
      // do not pass through the subgroup and leave it again.
      if (depth > 0 && twist === 0 && flip === 0 && slice === SLICE_GOAL) return;
      const ha = pruneTwistSlice[twist * 495 + slice];
      const hb = pruneFlipSlice[flip * 495 + slice];
      if (depth + (ha > hb ? ha : hb) > len) return;
      const list = P1_LISTS[((((twist * 31 + flip * 7 + slice) >>> 0) & 63) * 7) +
        (prevFace < 0 ? 6 : prevFace)];
      const tBase = twist * 18, fBase = flip * 18, sBase = slice * 18;
      for (let oi = 0; oi < list.length; oi++) {
        const m = list[oi];
        path[depth] = m;
        dfs1(depth + 1, twistMove[tBase + m], flipMove[fBase + m],
          sliceMove[sBase + m], faceOf(m));
        if (enumAborted) return;
      }
    }

    const prefixDepth = Math.min(1, len);
    if (prefixDepth === len) {
      dfs1(0, twist0, flip0, slice0, -1);
    } else {
      // All prefixes of this depth that can still reach the subgroup
      // in len moves, without passing through it earlier.
      const prefixes = [];
      const prefixPath = new Int8Array(prefixDepth);
      (function gen(depth, twist, flip, slice, prevFace) {
        if (depth === prefixDepth) {
          const ha = pruneTwistSlice[twist * 495 + slice];
          const hb = pruneFlipSlice[flip * 495 + slice];
          const h = ha > hb ? ha : hb;
          if (depth + h <= len)
            prefixes.push([h, Array.from(prefixPath), twist, flip, slice, prevFace]);
          return;
        }
          for (let m = 0; m < 18; m++) {
          if (!allowed(faceOf(m), prevFace)) continue;
          const nt = twistMove[twist * 18 + m];
          const nf = flipMove[flip * 18 + m];
          const ns = sliceMove[slice * 18 + m];
          if (nt === 0 && nf === 0 && ns === SLICE_GOAL) continue;
          prefixPath[depth] = m;
          gen(depth + 1, nt, nf, ns, faceOf(m));
        }
      })(0, twist0, flip0, slice0, -1);
      prefixes.sort((a, b) => a[0] - b[0]);
      for (let pi = 0; pi < prefixes.length; pi++) {
        const remaining = prefixes.length - pi;
        nodeLimit = p1Nodes + Math.ceil(
          Math.max(0, nodeBudget - p1Nodes) / remaining);
        candidateLimit = candidates.length + Math.ceil(
          Math.max(0, CANDIDATE_CAP_PER_LENGTH - candidates.length) / remaining);
        const [, moves, t, f, sl, prevFace] = prefixes[pi];
        for (let i = 0; i < prefixDepth; i++) path[i] = moves[i];
        enumAborted = false;
        dfs1(prefixDepth, t, f, sl, prevFace);
        if (p1Nodes > nodeBudget) break;
      }
    }

    // Try the most promising candidates first (smallest phase-2 bound).
    // Phase 2 is first searched only a little beyond its lower bound:
    // that is cheap, and candidates needing much more rarely win.
    candidates.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
    if (showStatsGlobal) process.stderr.write(
      "  len=" + len + " h1=" + h1 + " candidates=" + candidates.length +
      " minH2=" + (candidates.length ? candidates[0][0] : -1) +
      " bestBefore=" + bestLen +
      " p1nodes=" + p1Nodes +
      " p2nodes=" + (stats.phase2Nodes - phase2StartNodes) + "\n");
    let tried = 0;
    for (const [h2, code, corner, ud, sp] of candidates) {
      if (len + h2 >= bestLen) break;
      if (best === null && limitLen > 50 && ++tried > 300) break;
      if (best !== null &&
          stats.phase2Nodes - phase2StartNodes > phase2Budget) break;
      const maxDepth = best === null && limitLen > 50
        ? h2 + 4
        : bestLen - len - 1;
      const phase2 = solvePhase2(corner, ud, sp, maxDepth,
        PHASE2_CANDIDATE_NODE_CAP);
      if (phase2 === null) continue;
      const phase1 = [];
      for (let i = 0; i < len; i++) phase1.push(code.charCodeAt(i));
      const total = mergeMoves(phase1.concat(phase2));
      if (total.length < bestLen) {
        best = total;
        bestLen = total.length;
      }
    }
    if (best === null && fallback === null && candidates.length > 0)
      fallback = [len, candidates[0]];
  }

  // Guarantee a solution: if the capped searches found none, solve
  // phase 2 for the earliest promising candidate without the tight cap.
  if (best === null && limitLen > 50 && fallback !== null) {
    const [len, [h2, code, corner, ud, sp]] = fallback;
    const phase2 = solvePhase2(corner, ud, sp, h2 + 12, phase2Budget * 4);
    if (phase2 !== null) {
      const phase1 = [];
      for (let i = 0; i < len; i++) phase1.push(code.charCodeAt(i));
      best = mergeMoves(phase1.concat(phase2));
      bestLen = best.length;
    }
  }
  stats.phase1Nodes += p1Nodes;
  if (best === null && limitLen > 50)
    throw new Error("no solution found within node budget");
  return best;
}


// Solve with each of the three axes as the phase-2 subgroup axis
// (UD, FB, LR) by rotating the whole cube, and also solve the inverse
// cube for each axis, keeping the shortest solution. Different axes
// and the inverse give genuinely different two-phase decompositions,
// which is worth more than spending the whole node budget on one.
const AXIS_ROTATIONS = [
  (v) => v, // UD axis
  (v) => [v[0], -v[2], v[1]], // FB axis becomes UD
  (v) => [-v[1], v[0], v[2]], // LR axis becomes UD
];
const COLOUR_NORMAL = {
  U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1],
  D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
};
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1],
                     [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

function invertCubie(cube) {
  const cp = new Array(8), co = new Array(8);
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[cube.cp[i]] = i;
    co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[cube.ep[i]] = i;
    eo[cube.ep[i]] = cube.eo[i];
  }
  return { cp, co, ep, eo };
}

function solveFacelets(facelets) {
  let best = null;
  let bestLen = 99;
  // Variants: [axis, inverse]. The first variant guarantees a
  // solution; later variants only replace it if strictly shorter.
  const variants = [];
  for (const inverse of [false, true])
    for (let axis = 0; axis < 3; axis++)
      variants.push([axis, inverse]);
  const share = 1 / variants.length;
  for (const [axis, inverse] of variants) {
    const rot = AXIS_ROTATIONS[axis];
    const rotated = new Array(54);
    for (let f = 0; f < 6; f++)
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) {
          const [pos, nor] = faceletPosNormal(f, r, c);
          const j = faceletIndex.get(
            rot(pos).join(",") + "|" + rot(nor).join(","));
          rotated[j] = normalFace.get(
            rot(COLOUR_NORMAL[facelets[f * 9 + r * 3 + c]]).join(","));
        }
    const inverseFace = new Array(6);
    for (let f = 0; f < 6; f++)
      inverseFace[FACES.indexOf(normalFace.get(rot(FACE_NORMAL[f]).join(",")))] = f;
    let cube = parseCube(rotated.join(""));
    if (inverse) cube = invertCubie(cube);
    let moves = solveCube(
      cube,
      Math.floor(PHASE1_NODE_BUDGET * share),
      Math.floor(PHASE2_NODE_BUDGET * share),
      bestLen);
    if (moves !== null) {
      if (inverse) {
        // Solution of the inverse cube, reversed and inverted, solves
        // the original cube.
        moves = moves.slice().reverse().map(
          (m) => faceOf(m) * 3 + (2 - (m % 3)));
      }
      moves = moves.map((m) => inverseFace[faceOf(m)] * 3 + (m % 3));
      if (moves.length < bestLen) {
        best = moves;
        bestLen = best.length;
      }
    }
    if (showStatsGlobal) process.stderr.write(
      " axis=" + axis + " inverse=" + inverse +
      " bestLen=" + bestLen + "\n");
  }
  if (best === null) throw new Error("no solution found");
  return best;
}

// --------------------------------------------------------------------- main
function main() {
  const args = process.argv.slice(2);
  let inputDir = "/input";
  let outputDir = "/output";
  let showStats = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--input") inputDir = args[++i];
    else if (args[i] === "--output") outputDir = args[++i];
    else if (args[i] === "--stats") { showStats = true; showStatsGlobal = true; }
  }

  const ids = fs.readdirSync(inputDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((id) => fs.existsSync(path.join(inputDir, id, "cube.txt")))
    .sort();

  for (const id of ids) {
    const raw = fs.readFileSync(path.join(inputDir, id, "cube.txt"), "utf8");
    const facelets = raw.toUpperCase().replace(/[^URFDLB]/g, "");
    if (facelets.length !== 54)
      throw new Error(id + ": expected 54 facelets, got " + facelets.length);
    const moves = solveFacelets(facelets);
    const outDir = path.join(outputDir, id);
    fs.mkdirSync(outDir, { recursive: true });
    const text = moves.map((m) => MOVE_TOKENS[m]).join(" ");
    fs.writeFileSync(path.join(outDir, "solution.txt"), text + "\n", "utf8");
    if (showStats) {
      process.stderr.write(
        id + " moves=" + moves.length +
        " phase1Nodes=" + stats.phase1Nodes +
        " phase2Nodes=" + stats.phase2Nodes +
        " candidates=" + stats.candidates + "\n");
    }
  }
}

main();
