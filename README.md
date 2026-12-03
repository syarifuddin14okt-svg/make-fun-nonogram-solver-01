[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/syarifuddin14okt-svg/make-fun-nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/syarifuddin14okt-svg/make-fun-nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

Entry for [make.fun's "Build the best nonogram solver, 2 December 2026"](https://make.fun/bounty/nonogram-solver-01-run-20261202): one program, `main.ts` (Node 22, no dependencies), that answers a set of 10 nonogram puzzles in one run. It reads `/input/<id>/puzzle.txt` for each instance and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## Method

- **Exact line solving by dynamic programming.** For each row and column, a forward/backward DP over its blocks decides, for every cell, whether it can be filled and whether it can be empty in some completion consistent with the cells already known. Cells forced one way are fixed; the sweep repeats to a fixed point. A line with no completion is a contradiction.
- **Probing.** When line solving stalls, every unknown cell is tried filled and empty (each trial line-solved on a copy). A value that contradicts is ruled out; cells both trials agree on are fixed. Probing repeats until a full pass moves nothing. Probing is skipped on wide-open grids, where a probe pass costs tens of thousands of line solves for almost nothing.
- **Depth-first search.** Branches on the first unknown cell of the line with the fewest unknown cells, filled first, with probing at shallow depth and plain line solving deeper. Any grid satisfying every clue scores, so the search stops at the first solution.
- **Deterministic work budgets, never the clock.** Work is counted in line solves; each puzzle gets a budget scaled to its size, so two executions on the same set produce byte-identical outputs and the whole set finishes well inside the 60-second wall. An unsolved puzzle is answered with its partial grid (unknown cells empty).

## Local grade (kit's official scorer, `grade-local --driver process`)

Practice set: **600,000 / 1,000,000** — 6 of 10 instances solved (i001–i006), vs the house baseline line-guess 1.0.0 at 200,000 (i001, i003). Both graded executions took ~19–20 s of the 60 s wall (33%), and the regrade reproduced the outputs byte for byte. Two fresh sets drawn with the kit's own generator scored 600,000 and 500,000, so the solver generalises beyond the practice set; the four 60–70 puzzles stay unsolved on every draw tried — they are line-solving-resistant by construction, and plain search needs far more work than the wall allows there.

## Run locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

0BSD — see [LICENSE](LICENSE).
