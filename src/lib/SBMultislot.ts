import { CubieCube, CubeUtil, Move, MoveSeq, type MaskT } from "./CubeLib";
import { solve as min2phaseSolve } from "./min2phase/min2phase.js";

// Second-block multislotting.
//
// The skill: with first block + DR done, pick WHICH pair to solve first and
// WHICH solution to use for it so the second pair comes out short --
// ideally one of Roux's many 3-movers (R U R', r U' R', F' U' F, ...).
//
// Approach: walk first-pair solutions for both pairs and, for the state each
// leaves, look up the optimal solve of the other pair; rank by total. Good
// first pairs are often 3-4 moves longer than the pair's own optimum, so the
// walk is bounded by the TOTAL rather than by first-pair length (see
// walkFirstPairs). The search only looks at the 9 pieces that matter (FB's 2
// corners + 2 side edges, DR, and the 4 SB pieces), using tiny per-piece
// move tables.

// ---- moveset & move ordering -------------------------------------------

export const MOVESET = [
    "U", "U'", "U2",
    "R", "R'", "R2",
    "r", "r'", "r2",
    "M", "M'", "M2",
    "F", "F'",
    "B", "B'",
] as const;

const NM = MOVESET.length;
const face = (m: string) => m[0];
const MI = (name: string) => MOVESET.indexOf(name as (typeof MOVESET)[number]);

// Canonical sequences only, so equivalent orderings aren't enumerated twice:
//  - never two moves on the same face in a row;
//  - R/r/M all turn about the same axis and commute, and r = R M'. Allowed
//    x-axis runs are a single R, r or M, or R followed by an M that doesn't
//    merge with it into an r. (Same convention as onionhoney's solver.)
//  - F and B commute: F then B is allowed, B then F isn't.
const ALLOWED_AFTER: boolean[][] = MOVESET.map((prev) =>
    MOVESET.map((next) => {
        const p = face(prev), n = face(next);
        if (p === n) return false;
        if (p === "r" || p === "M") return !(n === "R" || n === "r" || n === "M");
        if (p === "R") {
            if (n === "r") return false;
            if (n === "M") return !["R M'", "R2 M2", "R' M"].includes(prev + " " + next); // = r, r2, r'
            return true;
        }
        if (p === "B" && n === "F") return false;
        return true;
    })
);

// F/B only as triggers -- F' U' F, R' F R F' (sledgehammer), F R' F' R,
// B U B', ... Unrestricted F/B finds "optimal" solves nobody would execute.
// Rule: an F/B quarter turn opens a trigger that must be closed by its exact
// inverse after 1-3 U/R/r moves (F' R' U' R F, F R U R' F'), with no other
// F/B turn in between. A solution can only end with no trigger open.
//
// Trigger state is a number: NO_TRIG, or (closing move index << 2) | moves
// still allowed before it must close.
const NO_TRIG = -1;
const TRIG_GAP = 3; // fits the 2 low bits of the trigger state
const IS_FB = MOVESET.map((m) => face(m) === "F" || face(m) === "B");
const IN_TRIG_OK = MOVESET.map((m) => ["U", "R", "r"].includes(face(m)));
const INVERSE = MOVESET.map((m) => MI(m.endsWith("'") ? m[0] : m.endsWith("2") ? m : m + "'"));

// Off: R r U M only.
let allowFB = true;

function canPlay(last: number, trig: number, mi: number): boolean {
    if (last >= 0 && !ALLOWED_AFTER[last][mi]) return false;
    if (!allowFB && IS_FB[mi]) return false;
    if (trig === NO_TRIG) return true;
    if (mi === trig >> 2) return true;
    return (trig & 3) > 0 && IN_TRIG_OK[mi];
}

function trigAfter(trig: number, mi: number): number {
    if (trig === NO_TRIG) return IS_FB[mi] ? (INVERSE[mi] << 2) | TRIG_GAP : NO_TRIG;
    if (mi === trig >> 2) return NO_TRIG;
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
// Edges 8 (FL), 9 (BL) = FB; 7 (DR); 10 (BR), 11 (FR) = SB.
// (DL, edge 5, never moves under this moveset, so it needn't be tracked.)
const C4 = 0, C5 = 1, C6 = 2, C7 = 3, E7 = 4, E8 = 5, E9 = 6, E10 = 7, E11 = 8;
const IS_CORNER = [true, true, true, true, false, false, false, false, false];
const CUBIE = [4, 5, 6, 7, 7, 8, 9, 10, 11];
const SOLVED_STATE = CUBIE.map((c, i) => (IS_CORNER[i] ? c * 3 : c * 2));

export type State = number[];

let cTable: Int8Array, eTable: Int8Array;
let pairTable: { F: Uint8Array; B: Uint8Array };
let fbTable: Uint8Array;

function applyMove(s: State, mi: number): State {
    const out = new Array(9);
    for (let i = 0; i < 9; i++) out[i] = (IS_CORNER[i] ? cTable : eTable)[mi * 24 + s[i]];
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
    // Each table only keys on its own pieces. Built with F/B unrestricted,
    // so they're lower bounds for the trigger-restricted search too.
    pairTable = { F: bfs(24 ** 3, (s) => pairIndex(s, "F")), B: bfs(24 ** 3, (s) => pairIndex(s, "B")) };
    fbTable = bfs(24 ** 4, fbIndex);
    sbTable = buildSbTable();
    initialized = true;
}

const pairDone = (s: State, p: PairId) => pairTable[p][pairIndex(s, p)] === 0;
const fbDone = (s: State) => fbTable[fbIndex(s)] === 0;
const bothLowerBound = (s: State) => Math.max(sbTable[sbIndex(s)], fbTable[fbIndex(s)]);

// ---- searches ----------------------------------------------------------

/**
 * Walks first-pair solutions for pair `p`: canonical sequences that end
 * with pair `p` (+DR) solved, FB intact and no trigger open, where pair `p`
 * wasn't already solved like that at any earlier point. That last rule
 * means a trailing U or M after the pair goes in counts toward the second
 * pair, so one full solve isn't listed twice with different split points.
 *
 * `firstMax` caps the first pair's length; `bound` caps first pair + the
 * best the second could possibly be, cutting branches that can't finish
 * both pairs in time.
 */
function walkFirstPairs(
    start: State, p: PairId, firstMax: number, bound: number,
    onSolution: (seq: number[], s: State) => void,
) {
    const tp = pairTable[p];
    const path: number[] = [];
    function dfs(s: State, depth: number, last: number, trig: number) {
        if (depth > 0 && trig === NO_TRIG && pairDone(s, p) && fbDone(s)) {
            onSolution(path, s);
            return;
        }
        const hp = Math.max(tp[pairIndex(s, p)], fbTable[fbIndex(s)]);
        if (depth + hp > firstMax) return;
        if (depth + Math.max(hp, sbTable[sbIndex(s)]) > bound) return;
        for (let mi = 0; mi < NM; mi++) {
            if (!canPlay(last, trig, mi)) continue;
            path.push(mi);
            dfs(applyMove(s, mi), depth + 1, mi, trigAfter(trig, mi));
            path.pop();
        }
    }
    dfs(start, 0, -1, NO_TRIG);
}

/** Optimal solutions (up to `cap`) for the whole SB from `start`. */
function solveBoth(start: State, cap: number, maxLen = 16): number[][] {
    const out: number[][] = [];
    const path: number[] = [];
    function dfs(s: State, depth: number, limit: number, last: number, trig: number) {
        if (out.length >= cap) return;
        const h = bothLowerBound(s);
        if (h === 0 && trig === NO_TRIG) {
            if (depth === limit) out.push([...path]);
            return;
        }
        if (depth + Math.max(h, trig === NO_TRIG ? 0 : 1) > limit) return;
        for (let mi = 0; mi < NM; mi++) {
            if (!canPlay(last, trig, mi)) continue;
            path.push(mi);
            dfs(applyMove(s, mi), depth + 1, limit, mi, trigAfter(trig, mi));
            path.pop();
        }
    }
    for (let limit = 0; limit <= maxLen && out.length === 0; limit++) dfs(start, 0, limit, -1, NO_TRIG);
    return out;
}

// Second-pair solves only depend on where the second pair's two pieces sit
// (everything else is solved by then), so they're memoized by that.
const secondPairMemo = new Map<number, number[][]>();
function secondFor(s: State, q: PairId): number[][] {
    if (pairDone(s, q)) return [[]];
    const [c, e] = PAIR_IDX[q];
    const key = (allowFB ? 2000 : 0) + (q === "F" ? 0 : 1000) + s[c] * 24 + s[e];
    let sols = secondPairMemo.get(key);
    if (!sols) {
        sols = solveBoth(s, 4);
        secondPairMemo.set(key, sols);
    }
    return sols;
}

// ---- analysis ----------------------------------------------------------

export type Combo = {
    firstPair: PairId;
    first: string;
    firstLen: number;
    second: string; // optimal second-pair solve
    secondAlts: string[]; // other optimal second-pair solves
    secondLen: number;
    total: number;
    // Same route with different R/r choices or extra M turns ("first | second").
    variants: string[];
};

export type Together = { alg: string; len: number; variants: string[] };

export type Analysis = {
    pairOpt: Record<PairId, number>; // each pair's own optimum from the start
    best: number; // best first pair + second pair total
    combos: Combo[]; // distinct pair-then-pair routes within SHOW_WITHIN of best, sorted
    // Solves that finish both pairs on the same move (neither pair done
    // before), no longer than `best`. Not the pair-then-pair skill, but worth
    // seeing when they win.
    together: Together[];
    // Taking the shorter pair's optimal solve first, then the best follow-up:
    // the range of totals that gives, over that pair's optimal solves.
    greedy: { pair: PairId; minTotal: number; maxTotal: number }[];
};

const fbCount = (alg: string) => (alg.match(/[FB]/g) ?? []).length;
const toAlg = (mis: number[]) => mis.map((mi) => MOVESET[mi]).join(" ");

export const SHOW_WITHIN = 1;
const COMBO_CAP = 3000;

/** Was pair `q` solved (FB intact, no trigger open) after some proper prefix of `seq`? */
function solvedEarlier(start: State, seq: number[], q: PairId): boolean {
    let s = start, trig = NO_TRIG;
    for (let i = 0; i < seq.length - 1; i++) {
        s = applyMove(s, seq[i]);
        trig = trigAfter(trig, seq[i]);
        if (trig === NO_TRIG && pairDone(s, q) && fbDone(s)) return true;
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

export type AnalyzeOptions = { allowFB: boolean };

export function analyze(start: State, opts: AnalyzeOptions = { allowFB: true }): Analysis {
    init();
    allowFB = opts.allowFB;
    const pairs: PairId[] = ["F", "B"];
    const pairOpt = { F: firstPairOptimum(start, "F"), B: firstPairOptimum(start, "B") };

    const totalFor = (p: PairId, seq: number[], s: State) => seq.length + secondFor(s, OTHER[p])[0].length;
    const reaches = (bound: number) => {
        let ok = false;
        for (const p of pairs) {
            walkFirstPairs(start, p, bound, bound, (seq, s) => {
                // Other pair done too: either it was done earlier (that
                // pair's walk covers the route) or both went in at once
                // (not a pair-then-pair route). Skip both kinds.
                if (!ok && !pairDone(s, OTHER[p]) && totalFor(p, seq, s) <= bound) ok = true;
            });
            if (ok) return true;
        }
        return false;
    };
    let best = bothLowerBound(start);
    while (!reaches(best)) best++;

    let combos: Combo[] = [];
    let together: Together[] = [];
    const showBound = best + SHOW_WITHIN;
    for (const p of pairs) {
        const q = OTHER[p];
        walkFirstPairs(start, p, showBound, showBound, (seq, s) => {
            if (combos.length >= COMBO_CAP) return;
            if (pairDone(s, q)) {
                // Both pairs done after the first part. It's "both at once"
                // only if the other pair wasn't finished earlier -- otherwise
                // it's an other-pair-first route, which that pair's walk
                // lists. It turns up in both walks, so keep one copy.
                if (p === "F" && seq.length <= best && !solvedEarlier(start, seq, q)) {
                    together.push({ alg: toAlg(seq), len: seq.length, variants: [] });
                }
                return;
            }
            const sec = secondFor(s, q);
            const total = seq.length + sec[0].length;
            if (total > showBound) return;
            combos.push({
                variants: [],
                firstPair: p,
                first: toAlg(seq),
                firstLen: seq.length,
                second: toAlg(sec[0]),
                secondAlts: sec.slice(1).map(toAlg),
                secondLen: sec[0].length,
                total,
            });
        });
    }
    // Same total: show 3-mover (or shorter) follow-ups first.
    // Same total: 3-mover (or shorter) follow-ups first, then fewer F/B turns.
    combos.sort((a, b) =>
        a.total - b.total ||
        Number(isShortSecond(b)) - Number(isShortSecond(a)) ||
        fbCount(a.first + " " + a.second) - fbCount(b.first + " " + b.second) ||
        a.firstLen - b.firstLen ||
        sliceCount(a.first + " " + a.second) - sliceCount(b.first + " " + b.second));
    combos = groupVariants(combos, (c) => normalize(c.first) + "|" + normalize(c.second), (c) => `${c.first} | ${c.second}`);
    together.sort((a, b) => a.len - b.len || fbCount(a.alg) - fbCount(b.alg) || sliceCount(a.alg) - sliceCount(b.alg));
    together = groupVariants(together, (t) => normalize(t.alg), (t) => t.alg);

    const shortest = Math.min(pairOpt.F, pairOpt.B);
    const greedy = pairs.filter((p) => pairOpt[p] === shortest).map((p) => {
        const totals: number[] = [];
        walkFirstPairs(start, p, shortest, Infinity, (seq, s) => totals.push(totalFor(p, seq, s)));
        return { pair: p, minTotal: Math.min(...totals), maxTotal: Math.max(...totals) };
    });

    return { pairOpt, best, combos, together: together.slice(0, 5), greedy };
}

/** Second pair length that counts as a "3-mover" setup (1-2 are freebies). */
export const isShortSecond = (c: Combo) => c.secondLen >= 1 && c.secondLen <= 3;

/** True when some best-total route leaves a 3-move-or-shorter second pair. */
export function setsUp3Mover(a: Analysis): boolean {
    return a.combos.some((c) => c.total === a.best && isShortSecond(c));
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

// min2phase numbers pieces cstimer's way (URF first) rather than this cube
// library's (UFL first); orientations agree. Index i here is CS_C[i] / CS_E[i]
// there.
const CS_C = [1, 2, 3, 0, 5, 6, 7, 4];
const CS_E = [1, 2, 3, 0, 5, 6, 7, 4, 9, 10, 11, 8];

function scrambleFor(cube: CubieCube): string {
    const cp = Array(8), co = Array(8), ep = Array(12), eo = Array(12);
    for (let i = 0; i < 8; i++) {
        cp[CS_C[i]] = CS_C[cube.cp[i]];
        co[CS_C[i]] = cube.co[i];
    }
    for (let i = 0; i < 12; i++) {
        ep[CS_E[i]] = CS_E[cube.ep[i]];
        eo[CS_E[i]] = cube.eo[i];
    }
    // With that mapping, what it returns is a scramble that reaches the
    // state (checked by scripts/verifySB.ts).
    return new MoveSeq(min2phaseSolve({ cp, co, ep, eo }).trim()).toString().trim();
}

export function generateCase(mode: SBMode, opts: AnalyzeOptions = { allowFB: true }, maxTries = 80): SBCase {
    init();
    let pick: { cube: CubieCube; analysis: Analysis } | null = null;
    for (let i = 0; i < maxTries; i++) {
        const cube = CubeUtil.get_random_with_mask(FBDR_MASK);
        const s = stateOf(cube);
        // A pair that's already in isn't a multislot case.
        if (pairDone(s, "F") || pairDone(s, "B")) continue;
        const analysis = analyze(s, opts);
        pick = { cube, analysis };
        if (mode === "random" || setsUp3Mover(analysis)) break;
    }
    const scramble = scrambleFor(pick!.cube);
    // The shown cube is derived from the scramble itself, like the other
    // trainers. It's the same state, so the analysis normally carries over.
    const cube = new CubieCube().apply(scramble);
    const s = stateOf(cube), s0 = stateOf(pick!.cube);
    const same = s.every((v, i) => v === s0[i]);
    return { cube, scramble, analysis: same ? pick!.analysis : analyze(s, opts) };
}
