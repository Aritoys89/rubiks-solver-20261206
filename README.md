# rubiks-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Aritoys89/rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Aritoys89/rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): a from-scratch Kociemba two-phase solver in a single Node program. One run answers all 10 cubes of a set, deterministically, well inside the 60 s wall.

How it works: a cubie model (corner/edge permutation and orientation) with the 18 half-turn-metric moves. Phase 1 reduces the cube to the subgroup G1 (oriented corners and edges, UD-slice edges in the slice) with IDA* over the twist, flip and slice coordinates, pruned by three runtime-generated tables (twist+flip, slice+twist, slice+flip). Phase 2 solves inside G1 with IDA* over corner permutation, edge permutation and slice permutation, pruned by corner+slice and edge+slice tables. Phase 1 is enumerated at the minimal depth and beyond, keeping the shortest total within a fixed per-cube node budget (never the wall clock, so two runs are byte-identical), and solutions are polished by merging adjacent same-face moves.

Practice set: 658,050 of 1,000,000 (mean solution length 20.0 moves; house baseline on the same set: 585,405).

Run locally on the practice set:

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
