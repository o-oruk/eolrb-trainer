import { CubieCube, CubeUtil, Move, MoveSeq, type MaskT } from "./CubeLib";
import { rand_shuffle } from "./Math";

// Second-block multislotting.
//
// The skill: with first block + DR done, pick WHICH pair to solve first and
// WHICH solution to use for it so the second pair comes out short --
// ideally one of Roux's many 3-movers (R U R', r U' R', F' U' F, f R f', ...).
//
// Approach: walk first-pair solutions for both pairs and, for the state each
// leaves, look up the optimal solve of the other pair; rank by total. Good
// first pairs are often 3-4 moves longer than the pair's own optimum, so the
// walk is bounded by the TOTAL rather than by first-pair length (see
// walkFirstPairs). The search only looks at the 10 pieces that matter (FB's
// 2 corners + 3 edges, DR, and the 4 SB pieces), using tiny per-piece move
// tables.

// ---- moveset & move ordering -------------------------------------------

export const MOVESET = [
    "U", "U'", "U2",
    "R", "R'", "R2",
    "r", "r'", "r2",
    "M", "M'", "M2",
    "F", "F'",
    "f", "f'",
] as const;

const NM = MOVESET.length;
const face = (m: string) => m[0];
const MI = (name: string) => MOVESET.indexOf(name as (typeof MOVESET)[number]);

// Canonical sequences only, so equivalent orderings aren't enumerated twice:
//  - never two moves on the same face in a row;
//  - R/r/M all turn about the same axis and commute, and r = R M'. Allowed
//    x-axis runs are a single R, r or M, or an M followed by an R that
//    doesn't merge with it into an r -- M first, so U R M U R' reads as
//    U M R U R' (the M sets up, then a plain R U R').
//  - F and f never follow each other (they only appear as sandwiches, below).
const ALLOWED_AFTER: boolean[][] = MOVESET.map((prev) =>
    MOVESET.map((next) => {
        const p = face(prev), n = face(next);
        if (p === n) return false;
        const x = (f: string) => f === "R" || f === "r" || f === "M";
        if (p === "r" || p === "R") return !x(n);
        if (p === "M") {
            if (n === "r") return false;
            if (n === "R") return !["M' R", "M2 R2", "M R'"].includes(prev + " " + next); // = r, r2, r'
            return true;
        }
        if ((p === "F" || p === "f") && (n === "F" || n === "f")) return false;
        return true;
    })
);

// Sandwiches. F only as F ... F' with 1-3 moves inside (U, R, r): F' U' F,
// R' F R F' (sledgehammer), F R' F' R, F' R' U' R F, ... Unrestricted F
// finds "optimal" solves nobody would execute. Wide f is allowed in exactly
// one place: the f R f' trigger. A solution can only end with no sandwich
// open.
//
// Sandwich state is a number: NO_TRIG, or (closing move index << 2) | moves
// still allowed before it must close.
const NO_TRIG = -1;
const TRIG_GAP = 3; // fits the 2 low bits of the sandwich state
const IS_F = MOVESET.map((m) => face(m) === "F" || face(m) === "f");
const IN_F_OK = MOVESET.map((m) => ["U", "R", "r"].includes(face(m)));
const F_WIDE = MI("f"), F_WIDE_INV = MI("f'"), R_CW = MI("R");
const INVERSE = MOVESET.map((m) => MI(m.endsWith("'") ? m.slice(0, -1) : m.endsWith("2") ? m : m + "'"));

// One grip, no regrips. The right wrist is modelled as three positions --
// thumb on the bottom, home, thumb on top. R / r move it one step up
// (impossible from the top), R' / r' one step down (impossible from the
// bottom), and R2 / r2 swing it from one end to the other (only from the
// bottom or the top). U, M and F turns don't move it. Every solve starts in
// home grip -- so never with an R2 -- and the wrist carries straight on from
// the first pair into the second. Kept as the set of positions still
// possible (bit 0 = bottom, 1 = home, 2 = top); empty means a regrip.
const WRIST_ANY = 0b111;
const WRIST_HOME = 0b010;
const WRIST_KIND = MOVESET.map((m) => (m[0] === "R" || m[0] === "r" ? (m.endsWith("'") ? -1 : m.endsWith("2") ? 2 : 1) : 0));

function wristAfter(w: number, mi: number): number {
    switch (WRIST_KIND[mi]) {
        case 1: return (w & 0b011) << 1;
        case -1: return (w & 0b110) >> 1;
        case 2: return ((w & 0b001) << 2) | ((w & 0b100) >> 2);
        default: return w;
    }
}

// Normal pair solves are built from triggers: an R / r turn takes the wrist
// away from home, only U turns (or an F trigger) happen while it's away, and
// the matching R / r brings it back (R U R', r U' R', R' F R F'); an R2
// swings straight through home to the other side (R U2 R2 U2 R). So, per
// part (first pair, second pair):
//  - at most one M turn (M, M' or M2), and only with the wrist at home --
//    never inside a trigger (U R M U R' is U M R U R');
//  - at most one R2 / r2;
//  - the first pair ends back in home grip, not halfway through a trigger.
// The counts ride along in the search as one number: M turns + 4 * doubles.
const MAX_M = 1;
const MAX_DOUBLE = 1;
const IS_M = MOVESET.map((m) => m[0] === "M");
const IS_DOUBLE = MOVESET.map((m) => (m[0] === "R" || m[0] === "r") && m.endsWith("2"));
const countAfter = (n: number, mi: number) => n + (IS_M[mi] ? 1 : 0) + (IS_DOUBLE[mi] ? 4 : 0);
function countOk(n: number, mi: number, wrist: number): boolean {
    if (IS_M[mi] && ((n & 3) >= MAX_M || wrist !== WRIST_HOME)) return false;
    if (IS_DOUBLE[mi] && n >> 2 >= MAX_DOUBLE) return false;
    return true;
}

// Off: R r U M only.
let allowF = true;

function canPlay(last: number, trig: number, wrist: number, mi: number): boolean {
    if (last >= 0 && !ALLOWED_AFTER[last][mi]) return false;
    if (!allowF && IS_F[mi]) return false;
    if (wristAfter(wrist, mi) === 0) return false;
    if (trig === NO_TRIG) return mi !== F_WIDE_INV; // f' only ever closes f R f'
    const close = trig >> 2;
    if (close === F_WIDE_INV) return (trig & 3) > 0 ? mi === R_CW : mi === close;
    if (mi === close) return true;
    return (trig & 3) > 0 && IN_F_OK[mi];
}

function trigAfter(trig: number, mi: number): number {
    if (trig === NO_TRIG) {
        if (mi === F_WIDE) return (F_WIDE_INV << 2) | 1; // exactly one move (R) inside
        return IS_F[mi] ? (INVERSE[mi] << 2) | TRIG_GAP : NO_TRIG;
    }
    if (mi === trig >> 2) return NO_TRIG;
    // f R f': once the R is in, only f' may follow.
    if (trig >> 2 === F_WIDE_INV) return trig & ~3;
    return trig - 1;
}

// ---- per-piece coordinates ---------------------------------------------
// A corner's state is pos*3+ori (24 values); an edge's pos*2+ori (24). How
// one cubie's (pos, ori) changes under a move doesn't depend on which cubie
// it is, so a single table per piece type covers every tracked piece.

function buildTable(kind: "c" | "e"): Int8Array {
    const tracked = kind === "c" ? 7 : 11;
    const read = (cube: CubieCube) => {
        const perm = kind === "c" ? cube.cp : cube.ep;
        const ori = kind === "c" ? cube.co : cube.eo;
        const pos = perm.indexOf(tracked);
        return pos * (kind === "c" ? 3 : 2) + ori[pos];
    };
    // Find, for each of the 24 states, some cube with the tracked cubie in
    // it (BFS over face turns from solved).
    const reps: (CubieCube | null)[] = Array(24).fill(null);
    const faceTurns = ["U", "D", "F", "B", "L", "R"].map((m) => Move.all[m]);
    let frontier = [new CubieCube()];
    reps[read(frontier[0])] = frontier[0];
    while (frontier.length > 0 && reps.some((r) => r === null)) {
        const next: CubieCube[] = [];
        for (const c of frontier) {
            for (const m of faceTurns) {
                const nc = c.apply(m);
                const s = read(nc);
                if (reps[s] === null) {
                    reps[s] = nc;
                    next.push(nc);
                }
            }
        }
        frontier = next;
    }
    const table = new Int8Array(NM * 24);
    MOVESET.forEach((mv, mi) => {
        for (let s = 0; s < 24; s++) table[mi * 24 + s] = read(reps[s]!.apply(Move.all[mv]));
    });
    return table;
}

// Tracked pieces, in state-array order.
// Corners 4 (DLF), 5 (DLB) = FB; 6 (DRB), 7 (DFR) = SB.
// Edges 5 (DL), 8 (FL), 9 (BL) = FB; 7 (DR); 10 (BR), 11 (FR) = SB.
// (DL only moves inside an f sandwich.)
const C4 = 0, C5 = 1, C6 = 2, C7 = 3, E5 = 4, E7 = 5, E8 = 6, E9 = 7, E10 = 8, E11 = 9;
const NP = 10;
const IS_CORNER = [true, true, true, true, false, false, false, false, false, false];
const CUBIE = [4, 5, 6, 7, 5, 7, 8, 9, 10, 11];
const SOLVED_STATE = CUBIE.map((c, i) => (IS_CORNER[i] ? c * 3 : c * 2));

export type State = number[];

let cTable: Int8Array, eTable: Int8Array;
let pairTable: { F: Uint8Array; B: Uint8Array };
let fbTable: Uint8Array;

function applyMove(s: State, mi: number): State {
    const out = new Array(NP);
    for (let i = 0; i < NP; i++) out[i] = (IS_CORNER[i] ? cTable : eTable)[mi * 24 + s[i]];
    return out;
}

export type PairId = "F" | "B";
const OTHER: Record<PairId, PairId> = { F: "B", B: "F" };
export const pairName = (p: PairId) => (p === "F" ? "front" : "back");
// Pair (corner, edge) slots in the state array; DR (E7) belongs to both.
const PAIR_IDX: Record<PairId, [number, number]> = { F: [C7, E11], B: [C6, E10] };

const pairIndex = (s: State, p: PairId) => {
    const [c, e] = PAIR_IDX[p];
    return (s[c] * 24 + s[e]) * 24 + s[E7];
};
const fbIndex = (s: State) => ((s[C4] * 24 + s[C5]) * 24 + s[E8]) * 24 + s[E9];

function bfs(size: number, encode: (s: State) => number): Uint8Array {
    const dist = new Uint8Array(size).fill(255);
    dist[encode(SOLVED_STATE)] = 0;
    let frontier: State[] = [SOLVED_STATE];
    for (let depth = 1; frontier.length > 0; depth++) {
        const next: State[] = [];
        for (const s of frontier) {
            for (let mi = 0; mi < NM; mi++) {
                const ns = applyMove(s, mi);
                const k = encode(ns);
                if (dist[k] === 255) {
                    dist[k] = depth;
                    next.push(ns);
                }
            }
        }
        frontier = next;
    }
    return dist;
}

// Both pairs + DR together: 24^5 (~8M) entries. Far tighter than the max of
// the two single-pair tables, which is what keeps the total-bounded walk
// small. Built straight over indices (no state arrays) since it's big.
let sbTable: Uint8Array;
const sbIndex = (s: State) => (((s[C6] * 24 + s[C7]) * 24 + s[E7]) * 24 + s[E10]) * 24 + s[E11];

function buildSbTable(): Uint8Array {
    const size = 24 ** 5;
    const dist = new Uint8Array(size).fill(255);
    const solved = sbIndex(SOLVED_STATE);
    dist[solved] = 0;
    let frontier = new Int32Array([solved]);
    for (let depth = 1; frontier.length > 0; depth++) {
        const next = new Int32Array(Math.min(size, frontier.length * NM));
        let n = 0;
        for (let f = 0; f < frontier.length; f++) {
            let x = frontier[f];
            const e11 = x % 24; x = (x - e11) / 24;
            const e10 = x % 24; x = (x - e10) / 24;
            const e7 = x % 24; x = (x - e7) / 24;
            const c7 = x % 24;
            const c6 = (x - c7) / 24;
            for (let mi = 0; mi < NM; mi++) {
                const o = mi * 24;
                const k = (((cTable[o + c6] * 24 + cTable[o + c7]) * 24 + eTable[o + e7]) * 24 + eTable[o + e10]) * 24 + eTable[o + e11];
                if (dist[k] === 255) {
                    dist[k] = depth;
                    next[n++] = k;
                }
            }
        }
        frontier = next.subarray(0, n);
    }
    return dist;
}

let initialized = false;
export function init() {
    if (initialized) return;
    cTable = buildTable("c");
    eTable = buildTable("e");
    // Each table only keys on its own pieces. Built with F/f unrestricted
    // and no regrip rule, so they're lower bounds for the restricted search.
    // (The FB table leaves out DL, which fbDone checks on its own.)
    pairTable = { F: bfs(24 ** 3, (s) => pairIndex(s, "F")), B: bfs(24 ** 3, (s) => pairIndex(s, "B")) };
    fbTable = bfs(24 ** 4, fbIndex);
    sbTable = buildSbTable();
    initialized = true;
}

const pairDone = (s: State, p: PairId) => pairTable[p][pairIndex(s, p)] === 0;
const fbDone = (s: State) => fbTable[fbIndex(s)] === 0 && s[E5] === SOLVED_STATE[E5];
const bothLowerBound = (s: State) => Math.max(sbTable[sbIndex(s)], fbTable[fbIndex(s)]);

// ---- searches ----------------------------------------------------------

/**
 * Walks first-pair solutions for pair `p`: canonical sequences, from home
 * grip, that end with pair `p` (+DR) solved, FB intact and no sandwich open,
 * where pair `p` wasn't already solved like that at any earlier point. That
 * last rule means a trailing U or M after the pair goes in counts toward the
 * second pair, so one full solve isn't listed twice with different split
 * points.
 *
 * `firstMax` caps the first pair's length; `bound` caps first pair + the
 * best the second could possibly be, cutting branches that can't finish
 * both pairs in time. The callback also gets the wrist position at the end,
 * and can return true to end the walk early; `maxNodes` also ends it.
 */
function walkFirstPairs(
    start: State, p: PairId, firstMax: number, bound: number,
    onSolution: (seq: number[], s: State, wrist: number) => boolean | void, // true: stop walking
    maxNodes = Infinity,
) {
    const tp = pairTable[p];
    const path: number[] = [];
    let stop = false, nodes = 0;
    function dfs(s: State, depth: number, last: number, trig: number, wrist: number, ms: number) {
        if (stop) return;
        if (++nodes > maxNodes) { stop = true; return; }
        if (depth > 0 && trig === NO_TRIG && wrist === WRIST_HOME && pairDone(s, p) && fbDone(s)) {
            if (onSolution(path, s, wrist) === true) stop = true;
            return;
        }
        const hp = Math.max(tp[pairIndex(s, p)], fbTable[fbIndex(s)]);
        if (depth + hp > firstMax) return;
        if (depth + Math.max(hp, sbTable[sbIndex(s)]) > bound) return;
        for (let mi = 0; mi < NM; mi++) {
            if (!canPlay(last, trig, wrist, mi)) continue;
            if (!countOk(ms, mi, wrist)) continue;
            path.push(mi);
            dfs(applyMove(s, mi), depth + 1, mi, trigAfter(trig, mi), wristAfter(wrist, mi), countAfter(ms, mi));
            path.pop();
        }
    }
    dfs(start, 0, -1, NO_TRIG, WRIST_HOME, 0);
}

/**
 * Solutions for the whole SB from `start`, from the shortest length that
 * has any (or from `minLen`), collecting `extra` lengths beyond that one,
 * up to `cap` per length. `wrist` is the grip it starts from; `scramble`
 * mode searches R r U M only, with no grip rule.
 */
function solveBoth(
    start: State, cap: number,
    opts: { minLen?: number; extra?: number; wrist?: number; scramble?: boolean } = {},
    maxLen = 18,
): number[][] {
    const out: number[][] = [];
    const path: number[] = [];
    const order = [...Array(NM).keys()].filter((mi) => !(opts.scramble && IS_F[mi]));
    if (opts.scramble) rand_shuffle(order);
    let found = 0;
    function dfs(s: State, depth: number, limit: number, last: number, trig: number, wrist: number, ms: number) {
        if (found >= cap) return;
        const h = bothLowerBound(s);
        if (h === 0 && trig === NO_TRIG && fbDone(s)) {
            if (depth === limit) { out.push([...path]); found++; }
            return;
        }
        if (depth + Math.max(h, trig === NO_TRIG ? 0 : 1) > limit) return;
        for (const mi of order) {
            if (!canPlay(last, trig, wrist, mi)) continue;
            if (!opts.scramble && !countOk(ms, mi, wrist)) continue;
            path.push(mi);
            dfs(applyMove(s, mi), depth + 1, limit, mi, trigAfter(trig, mi), opts.scramble ? WRIST_ANY : wristAfter(wrist, mi), countAfter(ms, mi));
            path.pop();
        }
    }
    const w0 = opts.scramble ? WRIST_ANY : opts.wrist ?? WRIST_HOME;
    let first = -1;
    for (let limit = opts.minLen ?? 0; limit <= maxLen; limit++) {
        if (first >= 0 && limit > first + (opts.extra ?? 0)) break;
        found = 0;
        dfs(start, 0, limit, -1, NO_TRIG, w0, 0);
        if (found > 0 && first < 0) first = limit;
    }
    return out;
}

// ---- cancellations -----------------------------------------------------
// Where the first part ends and the second begins, the same turn merges when
// executed: R' + R' is one R2, U + U' is nothing. Only the same letter
// merges (R with R, r with r, U with U, ...) -- R + r' "being" an M isn't
// how anyone executes it. Totals count executed moves.

const turns = (m: string) => (m.endsWith("2") ? 2 : m.endsWith("'") ? 3 : 1);
const pow = (base: string, k: number) => base + ["", "", "2", "'"][k];

export type Cancel = { from: string; to: string; saved: number };

/**
 * How the boundary between two parts executes. null = nothing merges.
 * "annihilates" = the second part starts by undoing the first's last move,
 * which isn't a real pair-then-pair route.
 */
function boundary(first: string[], second: string[]): Cancel | null | "annihilates" {
    if (!first.length || !second.length) return null;
    const a = first[first.length - 1], b = second[0];
    if (a[0] !== b[0]) return null;
    const net = (turns(a) + turns(b)) % 4;
    if (net === 0) return "annihilates";
    return { from: `${a} + ${b}`, to: pow(a[0], net), saved: 1 };
}

// The last pair doesn't set anything up, so it's solved with the best
// insert for its case where one fits -- several 3-movers can solve the same
// case, and some are better than others. In preference order per pair. For
// a built, oriented back pair R' U2 R beats R' U R, so with an AUF needed it
// wins; R' U R only when it goes in directly with no AUF.
export const INSERTS: Record<PairId, { alg: string; label: string }[]> = {
    F: [
        { alg: "r U R'", label: "built, misoriented" },
        { alg: "R U' R'", label: "built, oriented" },
        { alg: "R U R'", label: "split, oriented" },
        { alg: "F' U' F", label: "split, misoriented" },
        { alg: "r U' R'", label: "edge in DF, corner on top" },
    ],
    B: [
        { alg: "r' U' R", label: "built, misoriented" },
        { alg: "R' U2 R", label: "built, oriented" },
        { alg: "R' U R", label: "built, oriented" },
        { alg: "R' U' R", label: "split, oriented" },
        { alg: "f R f'", label: "split, misoriented" },
        { alg: "r' U r", label: "edge in DB, corner on top" },
    ],
};

export type Insert = { label: string; auf: string }; // auf: "" or the U turn before it

type SecondCand = { moves: string[]; alg: string; insert: Insert | null; rank: number };

// Candidate second-pair solves, at the optimal length and one longer (a
// longer one can win once it cancels into the first part). Depends only on
// where the second pair's two pieces sit and the grip it starts from, so
// it's memoized by that.
const secondPairMemo = new Map<string, SecondCand[]>();
function secondKey(s: State, q: PairId, wrist: number): string {
    const [c, e] = PAIR_IDX[q];
    return `${allowF ? 1 : 0}${q}${wrist}:${s[c]}:${s[e]}`;
}
function secondCands(s: State, q: PairId, wrist: number): SecondCand[] {
    const key = secondKey(s, q, wrist);
    const hit = secondPairMemo.get(key);
    if (hit) return hit;
    const inserts = INSERTS[q].filter((ins) => allowF || !/[Ff]/.test(ins.alg));
    const searched = solveBoth(s, 150, { wrist, extra: 1 }).map(toAlg);
    // Every insert (or AUF + insert) that solves it from this grip, even if
    // longer than what the search returns -- the last pair prefers them.
    for (const ins of inserts) {
        for (const auf of ["", "U", "U'", "U2"]) {
            const alg = (auf ? auf + " " : "") + ins.alg;
            if (searched.includes(alg)) continue;
            let st = s, w = wrist, n = 0, ok = true;
            for (const mi of alg.split(" ").map(MI)) {
                ok &&= countOk(n, mi, w);
                st = applyMove(st, mi); w = wristAfter(w, mi); n = countAfter(n, mi);
            }
            if (ok && w !== 0 && pairDone(st, "F") && pairDone(st, "B") && fbDone(st)) searched.push(alg);
        }
    }
    const cands = searched.map((alg): SecondCand => {
        let insert: Insert | null = null, rank = 1000;
        inserts.forEach((ins, i) => {
            if (insert) return;
            if (alg === ins.alg) { insert = { label: ins.label, auf: "" }; rank = i; }
            for (const auf of ["U", "U'", "U2"]) {
                if (alg === auf + " " + ins.alg) { insert = { label: ins.label, auf }; rank = 100 + i; }
            }
        });
        return { moves: alg.split(" "), alg, insert, rank };
    });
    secondPairMemo.set(key, cands);
    return cands;
}

type SecondPick = { cand: SecondCand; cancel: Cancel | null; exec: number; alts: string[] };
const pickMemo = new Map<string, SecondPick | null>();

/** Best second part after `first`: fewest executed moves, then the preferred insert. */
function pickSecond(first: string[], cands: SecondCand[]): SecondPick | null {
    let best: SecondPick | null = null;
    const scored: { cand: SecondCand; cancel: Cancel | null; exec: number }[] = [];
    for (const cand of cands) {
        const b = boundary(first, cand.moves);
        if (b === "annihilates") continue;
        scored.push({ cand, cancel: b, exec: cand.moves.length - (b ? b.saved : 0) });
    }
    // The last pair doesn't set anything up, so a listed insert (straight in
    // or after an AUF) beats anything else -- even something a move shorter,
    // like a sledge that cancels into the first part. Only a 1-2 move
    // freebie beats an insert.
    const tier = (x: { cand: SecondCand; exec: number }) => (x.exec <= 2 ? 0 : x.cand.insert ? 1 : 2);
    scored.sort((x, y) =>
        tier(x) - tier(y) || (tier(x) === 1 ? x.cand.rank - y.cand.rank : 0) ||
        x.exec - y.exec || x.cand.rank - y.cand.rank || x.cand.moves.length - y.cand.moves.length ||
        fbCount(x.cand.alg) - fbCount(y.cand.alg));
    if (scored.length === 0) return null;
    const top = scored[0];
    best = {
        ...top,
        // With a named insert the alternatives are just noise.
        alts: top.cand.insert ? [] : scored
            .filter((x) => x !== top && x.exec === top.exec && x.cand.moves.length === top.cand.moves.length)
            .slice(0, 3).map((x) => x.cand.alg),
    };
    return best;
}

// ---- analysis ----------------------------------------------------------

export type Combo = {
    firstPair: PairId;
    first: string;
    firstLen: number;
    second: string; // second-pair solve, using the preferred insert if one fits
    secondInsert: Insert | null; // which insert that is
    secondAlts: string[]; // other equally short second-pair solves (when no insert fits)
    secondLen: number;
    cancel: Cancel | null; // moves that merge where the two parts meet
    // The route sets up the second pair: one of the INSERTS straight in (no
    // AUF), or a 1-2 move freebie.
    setsUp: boolean;
    total: number; // executed moves (cancellations counted)
    // Same route with different R/r choices or extra M turns ("first | second").
    variants: string[];
};

export type Together = { alg: string; len: number; variants: string[] };

export type Analysis = {
    pairOpt: Record<PairId, number>; // each pair's own optimum from the start
    best: number; // best executed first pair + second pair total
    combos: Combo[]; // distinct pair-then-pair routes within SHOW_WITHIN of best, sorted
    // Solves that finish both pairs on the same move (neither pair done
    // before), no longer than `best`. Not the pair-then-pair skill, but worth
    // seeing when they win.
    together: Together[];
    // Taking the shorter pair's optimal solve first, then the best follow-up:
    // the range of totals that gives, over that pair's optimal solves.
    greedy: { pair: PairId; minTotal: number; maxTotal: number }[];
};

const fbCount = (alg: string) => (alg.match(/[Ff]/g) ?? []).length;
const toAlg = (mis: number[]) => mis.map((mi) => MOVESET[mi]).join(" ");

export const SHOW_WITHIN = 1;
const COMBO_CAP = 3000;
const NEAR_BEST_CAP = 150;
const NEAR_BEST_NODES = 60000; // per pair
// Most a boundary cancellation can save (R' + R' = R2).
const MAX_SAVED = 1;

/** Was pair `q` solved (FB intact, no sandwich open) after some proper prefix of `seq`? */
function solvedEarlier(start: State, seq: number[], q: PairId): boolean {
    let s = start, trig = NO_TRIG, wrist = WRIST_HOME;
    for (let i = 0; i < seq.length - 1; i++) {
        s = applyMove(s, seq[i]);
        trig = trigAfter(trig, seq[i]);
        wrist = wristAfter(wrist, seq[i]);
        if (trig === NO_TRIG && wrist === WRIST_HOME && pairDone(s, q) && fbDone(s)) return true;
    }
    return false;
}

// Routes that only differ in R vs r or extra M turns read as one idea, so
// they're shown as one entry (the first in sort order -- fewest r/M turns)
// with the rest listed as variants. Grouping key: r -> R, M turns dropped.
const normalize = (alg: string) =>
    alg.split(" ").filter((m) => m && m[0] !== "M").map((m) => (m[0] === "r" ? "R" + m.slice(1) : m)).join(" ");
const sliceCount = (alg: string) => (alg.match(/[rM]/g) ?? []).length;

function groupVariants<T extends { variants: string[] }>(items: T[], key: (t: T) => string, show: (t: T) => string): T[] {
    const groups = new Map<string, T>();
    for (const it of items) {
        const k = key(it);
        const head = groups.get(k);
        if (head) head.variants.push(show(it));
        else groups.set(k, it);
    }
    return [...groups.values()];
}

function firstPairOptimum(start: State, p: PairId): number {
    for (let len = Math.max(pairTable[p][pairIndex(start, p)], fbTable[fbIndex(start)]); ; len++) {
        let found = false;
        walkFirstPairs(start, p, len, Infinity, () => { found = true; });
        if (found) return len;
    }
}

export type AnalyzeOptions = { allowF: boolean };

export function analyze(start: State, opts: AnalyzeOptions = { allowF: true }): Analysis {
    init();
    allowF = opts.allowF;
    const pairs: PairId[] = ["F", "B"];
    const pairOpt = { F: firstPairOptimum(start, "F"), B: firstPairOptimum(start, "B") };

    // Best second part after this first part (null: the other pair is
    // already in too -- not a pair-then-pair route -- or nothing fits).
    const route = (p: PairId, seq: number[], s: State, wrist: number) => {
        if (pairDone(s, OTHER[p])) return null;
        const first = seq.map((mi) => MOVESET[mi]);
        // The pick only depends on the second pair's position + grip and on
        // the first part's last move (what can cancel).
        const tail = first.slice(-1);
        const pickKey = secondKey(s, OTHER[p], wrist) + "|" + tail[0];
        let pick = pickMemo.get(pickKey);
        if (pick === undefined) {
            pick = pickSecond(tail, secondCands(s, OTHER[p], wrist));
            pickMemo.set(pickKey, pick);
        }
        return pick ? { pick, total: seq.length + pick.exec } : null;
    };

    const reaches = (bound: number) => {
        let ok = false;
        for (const p of pairs) {
            walkFirstPairs(start, p, bound + MAX_SAVED, bound + MAX_SAVED, (seq, s, w) => {
                const r = route(p, seq, s, w);
                if (r && r.total <= bound) ok = true;
                return ok;
            });
            if (ok) return true;
        }
        return false;
    };
    let best = Math.max(0, bothLowerBound(start) - MAX_SAVED);
    while (!reaches(best)) best++;

    let combos: Combo[] = [];
    let together: Together[] = [];
    const seen = new Set<string>();
    // Every route at the best total; then routes one move longer, within a
    // fixed amount of search (walking all of those is ~3x the cost of
    // everything else).
    const collect = (bound: number, cap: number, maxNodes = Infinity) => {
        let added = 0;
        for (const p of pairs) {
            const q = OTHER[p];
            walkFirstPairs(start, p, bound + MAX_SAVED, bound + MAX_SAVED, (seq, s, w) => {
                const firstAlg = toAlg(seq);
                if (seen.has(p + firstAlg)) return;
                if (pairDone(s, q)) {
                    // Both pairs done after the first part. It's "both at
                    // once" only if the other pair wasn't finished earlier
                    // -- otherwise it's an other-pair-first route, which
                    // that pair's walk lists. It turns up in both walks, so
                    // keep one copy.
                    if (p === "F" && seq.length <= best && !solvedEarlier(start, seq, q)) {
                        seen.add(p + firstAlg);
                        together.push({ alg: firstAlg, len: seq.length, variants: [] });
                    }
                    return;
                }
                const r = route(p, seq, s, w);
                if (!r || r.total > bound) return;
                seen.add(p + firstAlg);
                const { cand, cancel, alts } = r.pick;
                const len = cand.moves.length;
                combos.push({
                    variants: [],
                    firstPair: p,
                    first: firstAlg,
                    firstLen: seq.length,
                    second: cand.alg,
                    secondInsert: cand.insert,
                    secondAlts: alts,
                    secondLen: len,
                    cancel,
                    setsUp: len <= 2 || (len === 3 && cand.insert !== null && cand.insert.auf === ""),
                    total: r.total,
                });
                return ++added >= cap;
            }, maxNodes);
        }
    };
    collect(best, COMBO_CAP);
    if (SHOW_WITHIN > 0) collect(best + SHOW_WITHIN, NEAR_BEST_CAP, NEAR_BEST_NODES);
    // Same total: set-up second pairs first, then named inserts, then fewer
    // F turns.
    combos.sort((a, b) =>
        a.total - b.total ||
        Number(b.setsUp) - Number(a.setsUp) ||
        Number(b.secondInsert !== null) - Number(a.secondInsert !== null) ||
        fbCount(a.first + " " + a.second) - fbCount(b.first + " " + b.second) ||
        a.firstLen - b.firstLen ||
        sliceCount(a.first + " " + a.second) - sliceCount(b.first + " " + b.second));
    combos = groupVariants(combos, (c) => normalize(c.first) + "|" + normalize(c.second), (c) => `${c.first} | ${c.second}`);
    together.sort((a, b) => a.len - b.len || fbCount(a.alg) - fbCount(b.alg) || sliceCount(a.alg) - sliceCount(b.alg));
    together = groupVariants(together, (t) => normalize(t.alg), (t) => t.alg);

    const shortest = Math.min(pairOpt.F, pairOpt.B);
    const greedy = pairs.filter((p) => pairOpt[p] === shortest).map((p) => {
        const totals: number[] = [];
        walkFirstPairs(start, p, shortest, Infinity, (seq, s, w) => {
            const r = route(p, seq, s, w);
            if (r) totals.push(r.total);
        });
        return { pair: p, minTotal: Math.min(...totals), maxTotal: Math.max(...totals) };
    }).filter((g) => Number.isFinite(g.minTotal));

    return { pairOpt, best, combos, together: together.slice(0, 5), greedy };
}

/** True when some best-total route sets up the second pair (see Combo.setsUp). */
export function setsUp3Mover(a: Analysis): boolean {
    return a.combos.some((c) => c.total === a.best && c.setsUp);
}

// ---- case generation ---------------------------------------------------

export type SBMode = "random" | "3mover";

export type SBCase = {
    cube: CubieCube;
    scramble: string;
    analysis: Analysis;
};

const FBDR_MASK = {
    cp: [0, 0, 0, 0, 1, 1, 0, 0],
    ep: [0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 0],
    tp: [0, 0, 0, 0, 1, 1],
} as MaskT;

export function stateOf(cube: CubieCube): State {
    return CUBIE.map((cubie, i) => {
        const perm = IS_CORNER[i] ? cube.cp : cube.ep;
        const ori = IS_CORNER[i] ? cube.co : cube.eo;
        const pos = perm.indexOf(cubie);
        return pos * (IS_CORNER[i] ? 3 : 2) + ori[pos];
    });
}

// Only the SB pieces matter, so the scramble is a short R r U M sequence
// rather than a full-cube one: the inverse of an SB solve one or two moves
// longer than optimal (randomized, so it isn't just the best route
// backwards), then an M turn to put the centers back, which also moves any
// SB piece sitting in the M slice -- so the case is whatever that produces.
export function scrambleFor(s: State): string {
    const opt = solveBoth(s, 1, { scramble: true })[0].length;
    const pool = solveBoth(s, 40, { scramble: true, minLen: opt + 1 + Math.floor(Math.random() * 2) });
    const sol = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : solveBoth(s, 1, { scramble: true })[0];
    const body = new MoveSeq(toAlg(sol)).inv().toString().trim();
    const cube = new CubieCube().apply(body);
    const fix = ["", "M", "M'", "M2"].find((m) => cube.apply(m).tp[0] === 0) ?? "";
    if (!fix) return body;
    // Merge with a trailing M turn rather than writing e.g. "M2 M'".
    const ms = body.split(" ");
    const quarter = (m: string) => (m.endsWith("2") ? 2 : m.endsWith("'") ? 3 : 1);
    if (ms[ms.length - 1][0] === "M") {
        const q = (quarter(ms.pop()!) + quarter(fix)) % 4;
        if (q) ms.push(["", "M", "M2", "M'"][q]);
        return ms.join(" ");
    }
    return `${body} ${fix}`;
}

export function generateCase(mode: SBMode, opts: AnalyzeOptions = { allowF: true }, maxTries = 80): SBCase {
    init();
    let pick: SBCase | null = null;
    for (let i = 0; i < maxTries; i++) {
        const scramble = scrambleFor(stateOf(CubeUtil.get_random_with_mask(FBDR_MASK)));
        const cube = new CubieCube().apply(scramble);
        const s = stateOf(cube);
        // A pair that's already in isn't a multislot case.
        if (pairDone(s, "F") || pairDone(s, "B")) continue;
        const analysis = analyze(s, opts);
        pick = { cube, scramble, analysis };
        if (mode === "random" || setsUp3Mover(analysis)) break;
    }
    return pick!;
}

/**
 * Shortest solve of the rest of SB (FB intact) from home grip, under the
 * same move and grip rules as the routes -- for the built-pair trainer's
 * "no listed insert" fallback.
 */
export function solveRestFromHome(cube: CubieCube, opts: AnalyzeOptions = { allowF: true }): string {
    init();
    allowF = opts.allowF;
    const sol = solveBoth(stateOf(cube), 1, { wrist: WRIST_HOME });
    return sol.length ? toAlg(sol[0]) : "";
}
