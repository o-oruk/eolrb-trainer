import { CubieCube } from "../src/lib/CubeLib";
import { generateCase, init, setsUp3Mover, INSERTS, type Combo } from "../src/lib/SBMultislot";

// Checks the SB multislot trainer, with checkers written independently of
// the engine:
//  - the scramble is R r U M only and gives FB + DR solved, no pair in;
//  - every listed route (and variant) solves both pairs with FB + DR intact,
//    and its first part really solves its pair;
//  - no B moves; F only as F ... F' sandwiches (1-3 of U R r inside); f only
//    as exactly f R f';
//  - starts in home grip and never regrips (right wrist: bottom / home /
//    top), across the whole route; the first pair ends back at home;
//  - per part: at most one M turn, only with the wrist at home; at most one
//    R2 / r2;
//  - totals count executed moves: only the same move letter merges at the
//    boundary (checked against the cube by brute force);
//  - the second pair uses the preferred insert whenever one fits at the
//    optimal length; insert-setup mode only deals insert setups.
//
//   npx tsx scripts/verifySB.ts

const FBDR = { cp: [4, 5], ep: [5, 7, 8, 9] };
const PAIR = { F: { cp: [7], ep: [11] }, B: { cp: [6], ep: [10] } };
const solved = (c: CubieCube, m: { cp: number[]; ep: number[] }) =>
  m.cp.every((i) => c.cp[i] === i && c.co[i] === 0) && m.ep.every((i) => c.ep[i] === i && c.eo[i] === 0);
const sbDone = (c: CubieCube) => solved(c, FBDR) && solved(c, PAIR.F) && solved(c, PAIR.B);
const moves = (alg: string) => alg.split(" ").filter(Boolean);

function sandwichOk(alg: string): boolean {
  const ms = moves(alg);
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (m[0] === "B") return false;
    if (m[0] !== "F" && m[0] !== "f") continue;
    if (m.endsWith("2")) return false;
    if (m[0] === "f") {
      if (m !== "f" || ms[i + 1] !== "R" || ms[i + 2] !== "f'") return false;
      i += 2;
      continue;
    }
    const inv = m.endsWith("'") ? m.slice(0, -1) : m + "'";
    let j = i + 1;
    const inside = ["U", "R", "r"];
    while (j < ms.length && ms[j] !== inv) {
      if (!inside.includes(ms[j][0])) return false;
      j++;
    }
    if (j >= ms.length || j - i - 1 < 1 || j - i - 1 > 3) return false;
    i = j;
  }
  return true;
}

// Wrist after `alg` from `start` (0 bottom, 1 home, 2 top), or -1 on a regrip.
function wristAfter(alg: string, start = 1): number {
  let w = start;
  for (const m of moves(alg)) {
    if (m[0] !== "R" && m[0] !== "r") continue;
    if (m.endsWith("2")) { if (w === 1) return -1; w = 2 - w; }
    else if (m.endsWith("'")) { if (w === 0) return -1; w--; }
    else { if (w === 2) return -1; w++; }
  }
  return w;
}
const noRegrip = (alg: string) => wristAfter(alg) >= 0;

// Per-part shape rules, starting from wrist `start`.
function partShapeOk(alg: string, start: number): boolean {
  let w = start, ms = 0, doubles = 0;
  for (const m of moves(alg)) {
    if (m[0] === "M") { if (w !== 1 || ++ms > 1) return false; }
    if ((m[0] === "R" || m[0] === "r") && m.endsWith("2") && ++doubles > 1) return false;
    w = wristAfter(m, w);
    if (w < 0) return false;
  }
  return true;
}

let t = Date.now();
init();
console.log(`init ${Date.now() - t} ms`);

let fails = 0;
const fail = (msg: string, extra?: unknown) => { fails++; if (fails < 15) console.log("FAIL", msg, extra ?? ""); };

// Unit checks of the checkers against the user's examples.
if (noRegrip("R2 U2 R2 U' R' U' R2")) fail("regrip checker accepts R2 U2 R2 U' R' U' R2");
if (!noRegrip("R U2 R2' U2 R".replace("R2'", "R2"))) fail("regrip checker rejects R U2 R2 U2 R");
if (!sandwichOk("F' R' U' R F") || !sandwichOk("f R f'") || sandwichOk("F R U R' U' F'") || sandwichOk("B U B'") ||
    sandwichOk("f U f'") || sandwichOk("f' R' f") || sandwichOk("f R U f'")) fail("sandwich checker");
if (noRegrip("R2 U2 R U R U R2") || !noRegrip("R U2 R2 U2 R") || !noRegrip("R' U' R")) fail("grip checker");
if (partShapeOk("U R M U R'", 1) || !partShapeOk("U M R U R'", 1) || partShapeOk("M U M' U R U R'", 1) || partShapeOk("R U2 R2 U R2 U R'", 1)) fail("shape checker");

// Shortest number of moves with the same cube effect as `run` (0, 1 or 2).
const ALL = ["U", "R", "r", "M", "F", "f", "S"].flatMap((b) => [b, b + "'", b + "2"]);
const same = (x: CubieCube, y: CubieCube) => ["cp", "co", "ep", "eo", "tp"].every((k) => (x as any)[k].join() === (y as any)[k].join());
const eqCache = new Map<string, number>();
function shortestEquivalent(run: string): number {
  let v = eqCache.get(run);
  if (v === undefined) { v = shortestEquivalentRaw(run); eqCache.set(run, v); }
  return v;
}
function shortestEquivalentRaw(run: string): number {
  const target = new CubieCube().apply(run);
  if (same(target, new CubieCube())) return 0;
  for (const a of ALL) if (same(new CubieCube().apply(a), target)) return 1;
  for (const a of ALL) for (const b of ALL) if (same(new CubieCube().apply(a + " " + b), target)) return 2;
  return 3;
}
const axis = (m: string) => (m[0] === "U" ? "y" : "RrM".includes(m[0]) ? "x" : "z");
// Only the same move letter merges: 2 - (moves needed for the pair).
function boundarySaved(first: string, second: string): number {
  const f = moves(first), s = moves(second);
  if (!f.length || !s.length || f[f.length - 1][0] !== s[0][0]) return 0;
  return 2 - shortestEquivalent(f[f.length - 1] + " " + s[0]);
}
let cancelsSeen = 0;

const times: number[] = [];
const N = 60;
let insertUses = 0;
const insertSeen = new Set<string>();
for (let i = 0; i < N; i++) {
  const mode = i % 2 ? "3mover" : "random";
  const allowF = i % 4 < 2;
  t = Date.now();
  const c = generateCase(mode, { allowF });
  times.push(Date.now() - t);
  const a = c.analysis;
  if (!/^([URrM]['2]? ?)+$/.test(c.scramble)) fail("scramble isn't R r U M only", c.scramble);
  if (!solved(c.cube, FBDR)) fail("FB/DR not solved", c.scramble);
  if (solved(c.cube, PAIR.F) || solved(c.cube, PAIR.B)) fail("a pair is already in", c.scramble);
  if (a.combos.length === 0) fail("no routes", c.scramble);
  if (a.combos[0]?.total !== a.best) fail("best mismatch", c.scramble);
  if (mode === "3mover" && !setsUp3Mover(a)) fail("3-mover mode dealt a non-3-mover case", c.scramble);
  const check = (k: Combo, first: string, second: string) => {
    const afterFirst = c.cube.apply(first);
    if (!solved(afterFirst, FBDR) || !solved(afterFirst, PAIR[k.firstPair])) return fail("first part doesn't solve its pair", k);
    if (solved(afterFirst, PAIR[k.firstPair === "F" ? "B" : "F"])) return fail("second pair was already in", k);
    if (!sbDone(afterFirst.apply(second))) return fail("route doesn't solve SB", k);
    for (const part of [first, second]) {
      if (!sandwichOk(part)) return fail("F/B rule broken", part);
      if (!allowF && /[Ff]/.test(part)) return fail("F used with F moves off", part);
    }
    if (!noRegrip(first + " " + second)) return fail("regrip / not from home grip", first + " | " + second);
    if (wristAfter(first) !== 1) return fail("first pair doesn't end in home grip", first);
    if (!partShapeOk(first, 1) || !partShapeOk(second, 1)) return fail("M / double-turn rule broken", first + " | " + second);
    const saved = boundarySaved(first, second);
    if (saved >= moves(first).length + moves(second).length) return fail("annihilating boundary", k);
    if (first === k.first && second === k.second) {
      if ((k.cancel?.saved ?? 0) !== saved) return fail("cancellation mismatch", { k, saved });
      if (k.total !== k.firstLen + k.secondLen - saved) return fail("total isn't executed count", k);
      if (saved > 0) cancelsSeen++;
    }
  };
  for (const k of a.combos) {
    check(k, k.first, k.second);
    for (const v of k.variants) { const [f, s] = v.split(" | "); check(k, f, s); }
    const afterFirst = c.cube.apply(k.first);
    // Preferred insert: if any insert (after any AUF) solves the second pair
    // from home grip under the shape rules, the shown one must be the
    // shortest executed such insert, ties by list order -- unless the shown
    // solve is a 1-2 move freebie.
    const q = k.firstPair === "F" ? "B" : "F";
    const ins = INSERTS[q].filter((x) => allowF || !/[Ff]/.test(x.alg));
    const fits = (m: string) => sbDone(afterFirst.apply(m)) && wristAfter(m) >= 0 && partShapeOk(m, 1) &&
      boundarySaved(k.first, m) < 2;
    let expect: string | null = null, expectExec = Infinity;
    for (const x of ins) for (const auf of ["", "U", "U'", "U2"]) {
      const m = (auf ? auf + " " : "") + x.alg;
      const ex = moves(m).length - boundarySaved(k.first, m);
      if (ex < expectExec && fits(m)) { expect = m; expectExec = ex; }
    }
    if (expect !== null && k.total - k.firstLen <= 2 && !k.secondInsert) expect = null; // freebie wins
    if (expect !== null && k.second !== expect) fail("preferred insert not used", { first: k.first, second: k.second, expect });
    if (expect === null && k.secondInsert) fail("insert claimed but none fits", k);
    if (k.secondInsert) { insertUses++; insertSeen.add(q + ":" + k.second.replace(/^U['2]? /, "")); }
    if (k.setsUp !== (k.total - k.firstLen <= 2 || expect !== null)) fail("setsUp wrong", k);
  }
  for (const tg of a.together) {
    if (!sbDone(c.cube.apply(tg.alg)) || tg.len > a.best || !sandwichOk(tg.alg) || !noRegrip(tg.alg)) fail("together alg bad", tg);
  }
  if (i < 4) {
    console.log(`\n[${mode}${allowF ? "" : ", no F"}] ${c.scramble}`);
    console.log(`  pair optima F=${a.pairOpt.F} B=${a.pairOpt.B}, best=${a.best}, greedy=${JSON.stringify(a.greedy)}`);
    for (const k of a.combos.slice(0, 5)) console.log(`  ${k.firstPair}: ${k.first} (${k.firstLen}) | ${k.second} (${k.secondLen}) = ${k.total}${k.cancel ? `  {${k.cancel.from} -> ${k.cancel.to}}` : ""}${k.secondInsert ? `  [${k.secondInsert.auf ? "AUF + " : ""}${k.secondInsert.label}]` : ""}`);
  }
}
times.sort((x, y) => x - y);
console.log(`\nroutes with a boundary cancellation: ${cancelsSeen}`);
console.log(`inserts used ${insertUses} times; distinct: ${[...insertSeen].sort().join(", ")}`);
console.log(`generate: avg ${Math.round(times.reduce((x, y) => x + y) / N)} ms, p90 ${times[Math.floor(N * 0.9)]} ms, max ${times[N - 1]} ms`);
console.log(fails === 0 ? "ALL OK" : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
