import { CubieCube, CubeUtil, MoveSeq, type MaskT } from "./CubeLib";
import { rand_choice } from "./Math";
import { init, scrambleFor, solveRestFromHome, stateOf } from "./SBMultislot";

// SB built-pair trainer: one pair is built in the U layer, and the choice is
// HOW to insert it -- which of the listed insertions, after which AUF -- so
// the other pair is left as AUF + one of the listed second-pair inserts.

export type PairId = "F" | "B";
export type BuiltType = "oriented" | "misoriented";
export type CaseKey = `${PairId}-${BuiltType}`;

export const FIRST_INSERTIONS: Record<PairId, Record<BuiltType, string[]>> = {
    F: { oriented: ["R U' R'", "R' F R F'", "R U2 R'"], misoriented: ["r U R'", "F R' F' R", "F' U F"] },
    B: { oriented: ["R' U R", "R' U2 R"], misoriented: ["r' U' R"] },
};

// The second pair, after an AUF if needed. When several fit, the shortest
// wins, then the earlier in the list.
export const SECOND_INSERTS: Record<PairId, string[]> = {
    F: ["R U' R'", "F' U F", "R U R'", "F' U' F", "r U r'", "F R' F' R", "R' F R F'", "r U' R'", "R U2 R'"],
    B: ["R' U R", "R' U2 R", "r' U' R", "R' U' R", "f R f'", "r' U R"],
};

export const CASE_KEYS: CaseKey[] = ["F-oriented", "F-misoriented", "B-oriented", "B-misoriented"];
export const caseLabel = (k: CaseKey) => {
    const [p, t] = k.split("-");
    return `${p === "F" ? "Front" : "Back"} pair, built ${t}`;
};

const AUFS = ["", "U", "U'", "U2"];
const withAuf = (auf: string, alg: string) => (auf ? `${auf} ${alg}` : alg);
const OTHER: Record<PairId, PairId> = { F: "B", B: "F" };

const solvedAt = (c: CubieCube, corners: number[], edges: number[]) =>
    corners.every((i) => c.cp[i] === i && c.co[i] === 0) && edges.every((i) => c.ep[i] === i && c.eo[i] === 0);
const fbdrDone = (c: CubieCube) => solvedAt(c, [4, 5], [5, 7, 8, 9]);
const pairDone = (c: CubieCube, p: PairId) => (p === "F" ? solvedAt(c, [7], [11]) : solvedAt(c, [6], [10]));

export type Option = {
    first: string; // AUF + insertion for the built pair
    second: string; // what the second pair takes after it
    secondInsert: boolean; // `second` is AUF + one of the SECOND_INSERTS
    cancel: string | null; // e.g. "R + R → R2" where the two parts meet
    total: number; // executed moves, after that cancellation
};

export type BuiltCase = {
    cube: CubieCube;
    scramble: string;
    key: CaseKey;
    options: Option[]; // every way to insert the built pair, best first
};

/** The best AUF + listed insert for the second pair, or null if none fits. */
function secondInsertFor(c: CubieCube, q: PairId): string | null {
    let best: string | null = null;
    for (const alg of SECOND_INSERTS[q]) {
        for (const auf of AUFS) {
            const m = withAuf(auf, alg);
            const after = c.apply(m);
            if (!(fbdrDone(after) && pairDone(after, "F") && pairDone(after, "B"))) continue;
            if (best === null || m.split(" ").length < best.split(" ").length) best = m;
        }
    }
    return best;
}

const TURNS: Record<string, number> = { "": 1, "2": 2, "'": 3 };
/** Same-letter merge where the parts meet: [moves saved, description]. */
function boundary(first: string, second: string): [number, string | null] {
    const a = first.split(" ").pop()!, b = second.split(" ")[0];
    if (!a || !b || a[0] !== b[0]) return [0, null];
    const net = (TURNS[a.slice(1)] + TURNS[b.slice(1)]) % 4;
    if (net === 0) return [2, `${a} + ${b} cancel`];
    return [1, `${a} + ${b} → ${a[0]}${["", "", "2", "'"][net]}`];
}

/** Every listed way to insert the built pair `p`, and what each leaves. */
export function analyzeBuilt(cube: CubieCube, p: PairId): { key: CaseKey; options: Option[] } | null {
    const q = OTHER[p];
    for (const type of ["oriented", "misoriented"] as BuiltType[]) {
        const options: Option[] = [];
        for (const alg of FIRST_INSERTIONS[p][type]) {
            for (const auf of AUFS) {
                const first = withAuf(auf, alg);
                const after = cube.apply(first);
                if (!fbdrDone(after) || !pairDone(after, p) || pairDone(after, q)) continue;
                const ins = secondInsertFor(after, q);
                const second = ins ?? solveRestFromHome(after);
                const [saved, cancel] = boundary(first, second);
                options.push({
                    first,
                    second,
                    secondInsert: ins !== null,
                    cancel,
                    total: first.split(" ").length + second.split(" ").length - saved,
                });
            }
        }
        if (options.length > 0) {
            options.sort((a, b) => Number(b.secondInsert) - Number(a.secondInsert) || a.total - b.total);
            return { key: `${p}-${type}`, options };
        }
    }
    return null;
}

/**
 * A case for one of `keys`: built backwards from a random insertion of the
 * built pair followed by a random AUF + second-pair insert, so at least one
 * option works. The other pieces are random, and the scramble is a short
 * R r U M one (re-checked after it's applied, since its centre fix can move
 * pieces).
 */
// Whole-cube rotations: corner + edge form a connected F2L pair exactly when
// one of these carries both to their solved spots, wherever they are.
const ROTATIONS = ["", "x", "x2", "x'", "z", "z'"].flatMap((a) =>
    ["", "y", "y2", "y'"].map((b) => [a, b].filter(Boolean).join(" ")));
const PAIR_PIECES: Record<PairId, [number, number]> = { F: [7, 11], B: [6, 10] };

/** Is pair `q`'s corner and edge connected as an F2L pair, anywhere on the cube? */
export function alsoBuilt(cube: CubieCube, q: PairId): boolean {
    const [ci, ei] = PAIR_PIECES[q];
    return ROTATIONS.some((r) => {
        const c = r ? cube.apply(r) : cube;
        return c.cp[ci] === ci && c.co[ci] === 0 && c.ep[ei] === ei && c.eo[ei] === 0;
    });
}

export function generateBuiltCase(keys: CaseKey[], skipDoubleBuilt = false): BuiltCase {
    init();
    const pool = keys.length ? keys : CASE_KEYS;
    for (let tries = 0; tries < 400; tries++) {
        const key = rand_choice(pool);
        const [p, type] = key.split("-") as [PairId, BuiltType];
        const q = OTHER[p];
        const route = [
            rand_choice(AUFS), rand_choice(FIRST_INSERTIONS[p][type]),
            rand_choice(AUFS), rand_choice(SECOND_INSERTS[q]),
        ].filter(Boolean).join(" ");
        // Undo the route from a cube whose non-SB pieces are random.
        const base = CubeUtil.get_random_with_mask({
            cp: [0, 0, 0, 0, 1, 1, 1, 1],
            ep: [0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1, 1],
            tp: [0, 0, 0, 0, 1, 1],
        } as MaskT);
        const target = base.apply(new MoveSeq(route).inv());
        const scramble = scrambleFor(stateOf(target));
        const cube = new CubieCube().apply(scramble);
        if (!fbdrDone(cube) || pairDone(cube, "F") || pairDone(cube, "B")) continue;
        const res = analyzeBuilt(cube, p);
        if (!res || res.key !== key || !res.options.some((o) => o.secondInsert)) continue;
        if (skipDoubleBuilt && alsoBuilt(cube, q)) continue;
        return { cube, scramble, key, options: res.options };
    }
    throw new Error("couldn't generate a built-pair case");
}
