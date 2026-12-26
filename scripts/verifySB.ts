import { CubieCube } from "../src/lib/CubeLib";
import { generateCase, init, setsUp3Mover } from "../src/lib/SBMultislot";

// Checks the SB multislot trainer: the scramble reproduces a state with FB
// + DR solved and neither SB pair in, every listed route really solves both
// pairs with FB + DR intact (and the first part really solves its pair),
// and 3-mover mode only deals 3-mover setups.
//
//   npx tsx scripts/verifySB.ts

const FBDR = { cp: [4, 5], ep: [5, 7, 8, 9] };
const PAIR = { F: { cp: [7], ep: [11] }, B: { cp: [6], ep: [10] } };
const solved = (c: CubieCube, m: { cp: number[]; ep: number[] }) =>
  m.cp.every((i) => c.cp[i] === i && c.co[i] === 0) && m.ep.every((i) => c.ep[i] === i && c.eo[i] === 0);

let t = Date.now();
init();
console.log(`init ${Date.now() - t} ms`);

let fails = 0;
const fail = (msg: string, extra?: unknown) => { fails++; console.log("FAIL", msg, extra ?? ""); };
const times: number[] = [];
const N = 60;
for (let i = 0; i < N; i++) {
  const mode = i % 2 ? "3mover" : "random";
  t = Date.now();
  const c = generateCase(mode, { allowFB: i % 4 < 2 });
  times.push(Date.now() - t);
  const a = c.analysis;
  if (!solved(c.cube, FBDR)) fail("FB/DR not solved", c.scramble);
  if (solved(c.cube, PAIR.F) || solved(c.cube, PAIR.B)) fail("a pair is already in", c.scramble);
  if (a.combos.length === 0) fail("no routes", c.scramble);
  if (a.combos[0]?.total !== a.best) fail("best mismatch", c.scramble);
  if (mode === "3mover" && !setsUp3Mover(a)) fail("3-mover mode dealt a non-3-mover case", c.scramble);
  for (const k of a.combos) {
    const afterFirst = c.cube.apply(k.first);
    const after = afterFirst.apply(k.second);
    if (!solved(afterFirst, FBDR) || !solved(afterFirst, PAIR[k.firstPair])) { fail("first part doesn't solve its pair", k); break; }
    if (k.second === "" || solved(afterFirst, PAIR[k.firstPair === "F" ? "B" : "F"])) { fail("second pair was already in", k); break; }
    if (!solved(after, FBDR) || !solved(after, PAIR.F) || !solved(after, PAIR.B)) { fail("route doesn't solve SB", k); break; }
    for (const alt of k.secondAlts) {
      const x = afterFirst.apply(alt);
      if (!solved(x, PAIR.F) || !solved(x, PAIR.B) || !solved(x, FBDR)) { fail("alt second fails", alt); break; }
    }
  }
  for (const k of a.combos) for (const v of k.variants) {
    const [f, sec] = v.split(" | ");
    const x = c.cube.apply(f + " " + sec);
    if (!solved(x, PAIR.F) || !solved(x, PAIR.B) || !solved(x, FBDR)) { fail("variant fails", v); break; }
  }
  for (const tg of a.together) {
    const x = c.cube.apply(tg.alg);
    if (!solved(x, PAIR.F) || !solved(x, PAIR.B) || !solved(x, FBDR) || tg.len > a.best) fail("together alg bad", tg);
  }
  if (i < 4) {
    console.log(`\n[${mode}] ${c.scramble}`);
    console.log(`  pair optima F=${a.pairOpt.F} B=${a.pairOpt.B}, best=${a.best}, greedy=${JSON.stringify(a.greedy)}`);
    for (const k of a.combos.slice(0, 5)) console.log(`  ${k.firstPair}: ${k.first} (${k.firstLen}) | ${k.second} (${k.secondLen}) = ${k.total}  +${k.variants.length} variants`);
    for (const tg of a.together.slice(0, 2)) console.log(`  together: ${tg.alg} (${tg.len})`);
  }
}
times.sort((x, y) => x - y);
console.log(`\ngenerate: avg ${Math.round(times.reduce((x, y) => x + y) / N)} ms, p90 ${times[Math.floor(N * 0.9)]} ms, max ${times[N - 1]} ms`);
console.log(fails === 0 ? "ALL OK" : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
