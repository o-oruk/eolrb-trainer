import { CubieCube } from "../src/lib/CubeLib";
import { generateCase, init, setsUp3Mover, INSERTS, type Combo } from "../src/lib/SBMultislot";

// Checks the SB multislot trainer, with checkers written independently of
// the engine:
//  - the scramble is R r U M only and gives FB + DR solved, no pair in;
//  - every listed route (and variant) solves both pairs with FB + DR intact,
//    and its first part really solves its pair;
//  - no B moves; F / f only as sandwiches (X ... X', 1-3 moves inside;
//    U R r inside F, U R inside f);
//  - no regrips (right wrist: bottom / home / top), checked per part;
//  - the second pair uses the preferred insert whenever one fits at the
//    optimal length; 3-mover mode only deals 3-mover setups.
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
    const inv = m.endsWith("'") ? m.slice(0, -1) : m + "'";
    let j = i + 1;
    const inside = m[0] === "f" ? ["U", "R"] : ["U", "R", "r"];
    while (j < ms.length && ms[j] !== inv) {
      if (!inside.includes(ms[j][0])) return false;
      j++;
    }
    if (j >= ms.length || j - i - 1 < 1 || j - i - 1 > 3) return false;
    i = j;
  }
  return true;
}

function noRegrip(alg: string): boolean {
  // Try each starting wrist position: 0 bottom, 1 home, 2 top.
  return [0, 1, 2].some((start) => {
    let w = start;
    for (const m of moves(alg)) {
      if (m[0] !== "R" && m[0] !== "r") continue;
      if (m.endsWith("2")) { if (w === 1) return false; w = 2 - w; }
      else if (m.endsWith("'")) { if (w === 0) return false; w--; }
      else { if (w === 2) return false; w++; }
    }
    return true;
  });
}

let t = Date.now();
init();
console.log(`init ${Date.now() - t} ms`);

let fails = 0;
const fail = (msg: string, extra?: unknown) => { fails++; if (fails < 15) console.log("FAIL", msg, extra ?? ""); };

// Unit checks of the checkers against the user's examples.
if (noRegrip("R2 U2 R2 U' R' U' R2")) fail("regrip checker accepts R2 U2 R2 U' R' U' R2");
if (!noRegrip("R U2 R2' U2 R".replace("R2'", "R2"))) fail("regrip checker rejects R U2 R2 U2 R");
if (!sandwichOk("F' R' U' R F") || !sandwichOk("f R f'") || sandwichOk("F R U R' U' F'") || sandwichOk("B U B'")) fail("sandwich checker");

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
      if (!noRegrip(part)) return fail("regrip", part);
    }
  };
  for (const k of a.combos) {
    check(k, k.first, k.second);
    for (const v of k.variants) { const [f, s] = v.split(" | "); check(k, f, s); }
    const afterFirst = c.cube.apply(k.first);
    // Preferred insert: whenever some insert (optionally after an AUF) solves
    // the second pair at the optimal length, the shown one must be the most
    // preferred such insert.
    const q = k.firstPair === "F" ? "B" : "F";
    const ins = INSERTS[q].filter((x) => allowF || !/[Ff]/.test(x.alg));
    let expect: string | null = null;
    for (const auf of ["", "U", "U'", "U2"]) {
      for (const x of ins) {
        const m = (auf ? auf + " " : "") + x.alg;
        if (moves(m).length === k.secondLen && sbDone(afterFirst.apply(m))) { expect = m; break; }
      }
      if (expect) break;
    }
    if (expect !== null && k.second !== expect) fail("preferred insert not used", { second: k.second, expect });
    if (expect === null && k.secondInsert) fail("insert claimed but none fits", k);
    if (k.secondInsert) { insertUses++; insertSeen.add(q + ":" + k.second.replace(/^U['2]? /, "")); }
    if (k.setsUp !== (k.secondLen <= 2 || (k.secondLen === 3 && expect !== null && !expect.startsWith("U")))) fail("setsUp wrong", k);
  }
  for (const tg of a.together) {
    if (!sbDone(c.cube.apply(tg.alg)) || tg.len > a.best || !sandwichOk(tg.alg) || !noRegrip(tg.alg)) fail("together alg bad", tg);
  }
  if (i < 4) {
    console.log(`\n[${mode}${allowF ? "" : ", no F"}] ${c.scramble}`);
    console.log(`  pair optima F=${a.pairOpt.F} B=${a.pairOpt.B}, best=${a.best}, greedy=${JSON.stringify(a.greedy)}`);
    for (const k of a.combos.slice(0, 5)) console.log(`  ${k.firstPair}: ${k.first} (${k.firstLen}) | ${k.second} (${k.secondLen}) = ${k.total}${k.secondInsert ? `  [${k.secondInsert.auf ? "AUF + " : ""}${k.secondInsert.label}]` : ""}`);
  }
}
times.sort((x, y) => x - y);
console.log(`\ninserts used ${insertUses} times; distinct: ${[...insertSeen].sort().join(", ")}`);
console.log(`generate: avg ${Math.round(times.reduce((x, y) => x + y) / N)} ms, p90 ${times[Math.floor(N * 0.9)]} ms, max ${times[N - 1]} ms`);
console.log(fails === 0 ? "ALL OK" : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
