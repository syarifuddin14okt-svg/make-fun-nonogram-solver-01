// Nonogram solver for make.fun's nonogram-solver-01 (2 December 2026).
//
// One program, one run, one 60-second wall budget across a set of 10 puzzles.
// It reads /input/<id>/puzzle.txt for each instance and writes
// /output/<id>/solution.txt ('#' filled, '.' empty, one line per row).
//
// Method (written from scratch for this entry):
//   * Exact line solving by dynamic programming: for each row/column, the DP
//     over its blocks decides, for every cell, whether it can be filled and
//     whether it can be empty in some completion consistent with the cells
//     already known. Cells forced one way are fixed; the sweep repeats to a
//     fixed point. A line with no completion is a contradiction.
//   * Probing: when line solving stalls, every unknown cell is tried filled
//     and empty (each trial line-solved on a copy). A value that contradicts
//     is ruled out; cells both trials agree on are fixed. Probing repeats
//     until a full pass moves nothing.
//   * Depth-first search: branch on the first unknown cell of the line with
//     the fewest unknown cells, filled first, with probing at shallow depth
//     and plain line solving deeper. Any grid satisfying every clue scores,
//     so the search stops at the first solution.
//   * Work is budgeted in counted units (line solves), never by the clock:
//     the program reads no clock and uses no randomness, so two executions
//     on the same set produce byte-identical outputs. Each puzzle gets a
//     work budget scaled to its size; an unsolved puzzle is answered with
//     its partial grid (unknown cells empty), which is valid but scores 0.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Clue = number[];

interface Puzzle {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): Clue =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  const rows = lines.slice(1, 1 + height!).map(clue);
  const cols = lines.slice(1 + height!, 1 + height! + width!).map(clue);
  return { width: width!, height: height!, rows, cols };
}

// ---------------------------------------------------------------------------
// Line solver: exact per-line DP, allocation-free apart from two scratch
// tables sized to the longest line / most blocks seen.
// ---------------------------------------------------------------------------

class LineSolver {
  private fwdOk: Uint8Array;
  private bwdOk: Uint8Array;
  private empPref: Int32Array;
  private filPref: Int32Array;
  private canEmpty: Uint8Array;
  private fillMark: Int32Array;

  constructor(maxLen: number, maxBlocks: number) {
    this.fwdOk = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwdOk = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.empPref = new Int32Array(maxLen + 1);
    this.filPref = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }

  // Solve one line exactly. `line` holds UNKNOWN/FILLED/EMPTY per cell.
  // Writes the cells every consistent completion agrees on into `out`
  // (cells that may go either way stay UNKNOWN). Returns false when no
  // completion of the line is consistent with the known cells.
  solve(line: Int8Array, clue: Clue, out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    const W1 = L + 1;
    const W2 = L + 2;
    const fwd = this.fwdOk;
    const bwd = this.bwdOk;
    // The tables are reused across calls: clear them, since the DP reads
    // cells (column 0 of fwd, column L of bwd) it does not write.
    fwd.fill(0);
    bwd.fill(0);
    const empPref = this.empPref;
    const filPref = this.filPref;
    for (let i = 0; i < L; i++) {
      empPref[i + 1] = empPref[i] + (line[i] === EMPTY ? 1 : 0);
      filPref[i + 1] = filPref[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean =>
      empPref[b]! - empPref[a]! === 0;
    const noFilled = (a: number, b: number): boolean =>
      filPref[b]! - filPref[a]! === 0;

    // Forward: fwd[j][i] = blocks 0..j-1 fit in [0, i).
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (line[i - 1] !== FILLED && fwd[j * W1 + i - 1] === 1) ok = 1;
        const s = i - len;
        if (ok === 0 && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
          else
            ok =
              s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1
                ? 1
                : 0;
        }
        fwd[j * W1 + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;

    // Backward: bwd[j][i] = blocks j..k-1 fit in [i, L).
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[j * W2 + i + 1] === 1) ok = 1;
        const e = i + len;
        if (ok === 0 && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1 ? 1 : 0;
          else
            ok =
              e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1
                ? 1
                : 0;
        }
        bwd[j * W2 + i] = ok;
      }
    }

    // A cell may be empty when some split of the blocks leaves it out.
    const canEmpty = this.canEmpty;
    for (let c = 0; c < L; c++) {
      canEmpty[c] = 0;
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    // A cell may be filled when some block placement covers it.
    const fillMark = this.fillMark;
    for (let c = 0; c <= L; c++) fillMark[c] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left =
          j === 0
            ? fwd[s] === 1
            : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * W2 + e] === 1
            : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s] = fillMark[s]! + 1;
        fillMark[e] = fillMark[e]! - 1;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c]!;
      const mayFill = run > 0;
      const mayEmpty = canEmpty[c] === 1;
      if (!mayFill && !mayEmpty) return false;
      out[c] = mayFill && mayEmpty ? UNKNOWN : mayFill ? FILLED : EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Whole-grid propagation, probing and search. Work is counted in line
// solves so budgets are deterministic.
// ---------------------------------------------------------------------------

type Status = 'solved' | 'stuck' | 'contradiction';

class Solver {
  private ls: LineSolver;
  private work = 0;
  private budget: number;
  private out = false;
  private puzzle: Puzzle;
  private rowBuf: Int8Array;
  private rowOut: Int8Array;
  private colBuf: Int8Array;
  private colOut: Int8Array;
  private rdScratch: Uint8Array;
  private cdScratch: Uint8Array;

  constructor(puzzle: Puzzle, budget: number) {
    this.puzzle = puzzle;
    const maxLen = Math.max(puzzle.width, puzzle.height) + 1;
    let maxBlocks = 0;
    for (const c of [...puzzle.rows, ...puzzle.cols])
      if (c.length > maxBlocks) maxBlocks = c.length;
    this.ls = new LineSolver(maxLen, maxBlocks + 1);
    this.budget = budget;
    this.rowBuf = new Int8Array(maxLen);
    this.rowOut = new Int8Array(maxLen);
    this.colBuf = new Int8Array(maxLen);
    this.colOut = new Int8Array(maxLen);
    this.rdScratch = new Uint8Array(puzzle.height);
    this.cdScratch = new Uint8Array(puzzle.width);
  }

  get spent(): number {
    return this.work;
  }

  private lineSolve(
    grid: Int8Array,
    rowDirty?: Uint8Array,
    colDirty?: Uint8Array,
  ): Status {
    const { width: W, height: H, rows, cols } = this.puzzle;
    const rd = rowDirty ?? new Uint8Array(H).fill(1);
    const cd = colDirty ?? new Uint8Array(W).fill(1);
    const rowBuf = this.rowBuf.subarray(0, W);
    const rowOut = this.rowOut.subarray(0, W);
    const colBuf = this.colBuf.subarray(0, H);
    const colOut = this.colOut.subarray(0, H);
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (rd[y] === 0) continue;
        rd[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          rowBuf[x] = grid[y * W + x]!;
          if (rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) {
          this.out = true;
          return 'stuck';
        }
        if (!this.ls.solve(rowBuf, rows[y]!, rowOut))
          return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (rowOut[x] !== rowBuf[x]) {
            grid[y * W + x] = rowOut[x]!;
            cd[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (cd[x] === 0) continue;
        cd[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          colBuf[y] = grid[y * W + x]!;
          if (colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) {
          this.out = true;
          return 'stuck';
        }
        if (!this.ls.solve(colBuf, cols[x]!, colOut))
          return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (colOut[y] !== colBuf[y]) {
            grid[y * W + x] = colOut[y]!;
            rd[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++)
      if (grid[i] === UNKNOWN) return 'stuck';
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  verify(grid: Int8Array): boolean {
    const { width: W, height: H, rows, cols } = this.puzzle;
    for (let y = 0; y < H; y++) {
      if (!this.lineMatches(grid.subarray(y * W, (y + 1) * W), rows[y]!))
        return false;
    }
    for (let x = 0; x < W; x++) {
      const col = new Int8Array(H);
      for (let y = 0; y < H; y++) col[y] = grid[y * W + x]!;
      if (!this.lineMatches(col, cols[x]!)) return false;
    }
    return true;
  }

  private lineMatches(line: Int8Array, clue: Clue): boolean {
    const got: number[] = [];
    let run = 0;
    for (const c of line) {
      if (c === FILLED) run++;
      else if (run > 0) {
        got.push(run);
        run = 0;
      }
    }
    if (run > 0) got.push(run);
    if (got.length !== clue.length) return false;
    for (let i = 0; i < got.length; i++) if (got[i] !== clue[i]) return false;
    return true;
  }

  // One trial: set one cell, line-solve the affected lines only.
  private trial(
    grid: Int8Array,
    cell: number,
    value: number,
  ): { grid: Int8Array; status: Status } {
    const { width: W, height: H } = this.puzzle;
    const g = grid.slice();
    g[cell] = value;
    const rd = this.rdScratch;
    const cd = this.cdScratch;
    rd.fill(0);
    cd.fill(0);
    rd[Math.floor(cell / W)] = 1;
    cd[cell % W] = 1;
    const status = this.lineSolve(g, rd, cd);
    return { grid: g, status };
  }

  // Probing on `grid` in place: line-solve, then try every unknown cell
  // both ways; rule out contradicting values, keep cells both trials agree
  // on, and repeat until a full pass moves nothing. Probing only pays
  // when the grid is already mostly determined; on a wide-open grid a
  // probe pass costs tens of thousands of line solves for almost nothing,
  // so it is skipped there and the search branches instead.
  probe(grid: Int8Array): Status {
    let status = this.lineSolve(grid);
    if (status !== 'stuck' || this.out) return status;
    let unknown = 0;
    for (let i = 0; i < grid.length; i++)
      if (grid[i] === UNKNOWN) unknown++;
    if (unknown > 2500) return 'stuck';
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.out) return 'stuck';
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        const b = this.trial(grid, cell, EMPTY);
        if (this.out) return 'stuck';
        if (b.status === 'solved' && a.status === 'contradiction') {
          grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction')
          return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') {
          grid.set(b.grid);
          changed = true;
        } else if (b.status === 'contradiction') {
          grid.set(a.grid);
          changed = true;
        } else {
          for (let i = 0; i < grid.length; i++) {
            if (
              grid[i] === UNKNOWN &&
              a.grid[i] !== UNKNOWN &&
              a.grid[i] === b.grid[i]
            ) {
              grid[i] = a.grid[i]!;
              changed = true;
            }
          }
          if (changed) {
            const r = this.lineSolve(grid);
            if (r !== 'stuck') return r;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // The unknown cell to branch on: the first unknown cell of the line
  // (row or column) with the fewest unknown cells.
  private branchCell(grid: Int8Array): number {
    const { width: W, height: H } = this.puzzle;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    return best;
  }

  // Depth-first search for one solution, within the work budget.
  // Probing runs at shallow depth (where it pays); deeper nodes settle
  // with plain line solving.
  solve(): Int8Array | null {
    const { width: W, height: H } = this.puzzle;
    const PROBE_DEPTH = 2;
    const visit = (grid: Int8Array, depth: number): Int8Array | null => {
      if (this.out) return null;
      const status =
        depth <= PROBE_DEPTH ? this.probe(grid) : this.lineSolve(grid);
      if (this.out || status === 'contradiction') return null;
      if (status === 'solved') return grid;
      const cell = this.branchCell(grid);
      if (cell < 0) return null;
      for (const v of [FILLED, EMPTY]) {
        const g = grid.slice();
        g[cell] = v;
        const found = visit(g, depth + 1);
        if (found) return found;
        if (this.out) return null;
      }
      return null;
    };
    return visit(new Int8Array(W * H), 0);
  }
}

// ---------------------------------------------------------------------------
// Driver: one budget per puzzle, scaled to its size, so the whole set
// finishes well inside the 60-second wall on any machine the grader uses.
// Budgets are counted work units, never wall-clock time.
// ---------------------------------------------------------------------------

function budgetFor(puzzle: Puzzle): number {
  const cells = puzzle.width * puzzle.height;
  if (cells <= 800) return 60_000;
  if (cells <= 1_300) return 120_000;
  if (cells <= 2_500) return 400_000;
  // The 60-70 puzzles are line-solving-resistant by construction: a plain
  // search needs far more work than the wall allows, so a bounded budget
  // here is a cheap ticket on an easier fresh draw, not a full attempt.
  // Keeping it small is what keeps the whole set inside the 60 s wall.
  return 100_000;
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle, budgetFor(puzzle));
  const solution = solver.solve();
  const grid =
    solution ?? new Int8Array(puzzle.width * puzzle.height);
  const lines: string[] = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++)
      row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), lines.join('\n') + '\n');
}
