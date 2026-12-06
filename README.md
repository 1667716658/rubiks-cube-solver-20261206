# Rubik's Cube solver

`main.ts` reads every `/input/<id>/cube.txt` (54 facelets in Kociemba
order U, R, F, D, L, B) and writes `/output/<id>/solution.txt` with a
whitespace-separated move string in half-turn metric, answering all
cases in a single run:

```
node /bot/main.ts
```

Optional `--input <dir>` / `--output <dir>` arguments override the
paths for local testing; the defaults are `/input` and `/output`.

## Method

Kociemba two-phase search. Cubie move transitions are derived at
startup from 3D sticker geometry matching the facelet order, and the
coordinate move tables (twist, flip, slice, corner permutation, UD-edge
permutation, slice permutation) and pruning tables are generated from
those transitions. For each cube the solver enumerates many phase-1
solutions of increasing length, solves phase 2 for the most promising
candidates, and keeps the shortest total. The whole search is repeated
for the three subgroup axes (UD, FB, LR, by rotating the cube) and for
the inverse cube, keeping the shortest solution found.

Search effort is bounded by fixed node budgets. The program uses no
clock, no randomness, no environment variables and no network, and
only Node built-in modules, so repeated runs on the same input produce
byte-for-byte identical output.

## License

MIT, see `LICENSE`.

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/1667716658/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/1667716658/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
