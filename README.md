# EOLRb Trainer

A Roux last-six-edges (EO + LR insertion) trainer, built around onionhoney's
[roux-trainers](https://github.com/onionhoney/roux-trainers) cube engine.

Generates random practice cases for a chosen EO case (4/0, 0/2, 2o/0, 2a/0,
2a/2, 2o/2, arrow, 1/1) and LR-edge subcase (which slots the two LR edges land
in), shows a 3D visual of the case, and reveals optimal-or-near-optimal
solutions on demand. Includes a per-subcase mastery checklist with progress
tracking, saved locally in your browser.

### SB Multislot

A second-block trainer for Roux. First block and DR are solved and the four
SB pieces are anywhere. The skill is picking which pair to solve first, and
with which solution, so that the second pair comes out short (often one of
Roux's 3-movers, including wide-move ones like `r U' R'`). After you reveal,
it shows:

- the best pair-then-pair total, compared with "greedy" (shortest first
  pair, then the best follow-up);
- the best routes, with the first and second parts split out and 3-movers
  marked;
- any shorter solves that finish both pairs at once.

The last pair uses the best insert for its case whenever one fits:
`r U R'`, `R U' R'`, `R U R'`, `F' U' F` or `r U' R'` for the front pair, and
`r' U' R`, `R' U2 R` (or `R' U R` when it goes straight in with no AUF),
`R' U' R`, `f R f'` or `r' U r` for the back pair. A route only counts as
setting up a 3-mover if its last pair is one of these, with no AUF.

There are two modes: fully random states, or only states where a best route
sets up a 3-mover. Moves are R r U M, plus F only as F ... F' sandwiches
with 1-3 moves inside (`F' U' F`, `R' F R F'`, `F' R' U' R F`), and wide f
only as the `f R f'` trigger. You can switch F moves off.

Pair solves have to look like normal ones, built from triggers: an R or r
turn takes the wrist away from home, only U turns (or an F trigger) happen
while it's away, and the matching R or r brings it back (R U R', r U' R',
R' F R F'). An R2 swings straight through home to the other side
(R U2 R2 U2 R). Every solve starts in home grip and never regrips; the first
pair ends back in home grip. Each pair gets at most one M turn, done only
with the wrist at home (so U R M U R' is written U M R U R'), and at most
one R2 or r2. If one of the listed inserts fits the last pair (straight in
or after an AUF), it's used even over something a move shorter; only a
1-2 move freebie beats it. Totals count executed moves: where the first
pair's last move merges with the same move starting the second (R' + R' =
R2), the route says so and counts it once.
The 3D view only colours
first-block and second-block pieces. Scrambles are short R r U M sequences
that set up just those pieces. Cases are generated in a Web Worker.

### SB built-pair trainer

The SB tab has a second option, **Built pair** (toggle next to the tabs).
One pair is already built in the U layer; the skill is choosing how to
insert it so the other pair is left as an AUF + one of the listed inserts.

- Front built oriented: `R U' R'`, `R' F R F'`, `R U2 R'`; misoriented:
  `r U R'`, `F R' F' R`, `F' U F`.
- Back built oriented: `R' U R`, `R' U2 R`; misoriented: `r' U' R`.
- Second pair (after an AUF): front `R U' R'`, `F' U F`, `R U R'`, `F' U' F`,
  `r U r'`, `F R' F' R`, `R' F R F'`, `r U' R'`, `R U2 R'`; back `R' U R`,
  `R' U2 R`, `r' U' R`, `R' U' R`, `f R f'`, `r' U R`.

Every case has at least one insertion that leaves a listed insert. Reveal
shows every insertion (with its AUF), what the other pair takes after it,
and the move count with any cancellation where the two meet. Pick which of
front or back pair, oriented or misoriented, and whether to skip cases where the other pair is also connected as an F2L pair anywhere on the cube (on by default).

## Development

```bash
npm install
npm run dev
```

## Verifying the case generator

```bash
npx tsx scripts/verify.ts
```

Cross-checks every EO case / subcase combination against independent,
from-scratch classifiers -- not just round-tripping the generator's own logic.

```bash
npx tsx scripts/verifyBLD.ts
```

Checks the BLD trainer's finer subcases (e.g. 4/0's LR edge vs. corner
colors): the classifier's conventions, and that every subcase is generated
and still holds after the scramble round-trip.

```bash
npx tsx scripts/verifySB.ts
```

Checks the SB multislot trainer with checkers written separately from the
engine: scrambles are R r U M only and leave first block + DR solved with
neither pair in; every route and variant really solves both pairs; and the
move rules hold (no B moves, F/f only as sandwiches, no regrips). Also checks
that the preferred insert is used whenever one fits, and that 3-mover mode
only deals 3-mover setups.

## Deployment

Pushing to `main` builds and deploys automatically to GitHub Pages via
`.github/workflows/deploy.yml`.
