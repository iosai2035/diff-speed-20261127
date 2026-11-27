# diff-speed-20261127

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/iosai2035/diff-speed-20261127/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/iosai2035/diff-speed-20261127/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Fast line diff — a faster drop-in for makefun-diff 1.0.0

`run(input)` returns make.fun's own patch of `{ old, new }` — exactly what
makefun-diff 1.0.0 returns, as one JSON string — but much faster. On the
practice set (4 cases, 21,000–31,000 lines each, edit distance ~3,500–4,000)
it runs in ~0.42 s of CPU for `run()` against the baseline's ~1.43 s
(~3.4×), and ~0.94 s against ~1.88 s end-to-end through `main.ts` (~2.0×),
measured on this machine with Node 24; the gap is the algorithm's machinery,
not the answer.

## How it works

The rule is the reference's own, reproduced exactly: lines are cut after every
`\n` (a `\r` is part of its line, a last line with no `\n` is a line too); the
common prefix of lines is kept, then the common suffix of the lines left;
between them Myers's greedy search runs from the first lines, keeping on each
diagonal the path reaching furthest into the old text and taking the deletion's
path when deletion and insertion reach the same point, never moving past either
text's end, pruning no edge diagonal, and following every run of equal lines as
far as it goes; the first path to reach both ends is the script. The patch is
`makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then per hunk
`@ os ol ns nl` with `=`/`-`/`+` lines, 3 kept lines of context around each
change run, runs at most 6 kept lines apart sharing a hunk, deletions before
insertions, and a bare last line written with a newline and a `%` line after it.

The speed comes from the machinery, not from a different answer:

- **Line interning.** Each text's lines are interned once per case to small
  integer ids through one shared `Map`, so every later comparison is a single
  integer compare instead of a string one. (A string-array variant without
  interning was tried and measured slower, so it was dropped.)
- **Typed-array Myers.** The furthest x per diagonal per depth lives in one
  compact `Int32Array` snapshot per depth (entry `j` for diagonal
  `k = 2j - d`), kept for backtracking. No object is allocated per
  (depth, diagonal) cell, where the reference builds linked path objects —
  that allocation is most of the reference's cost. (A single flat buffer for
  all snapshots was tried and measured slower than per-depth arrays, so it
  was dropped; so was a `Uint16Array` snapshot.)
- **Exact backtracking.** The backtrack replays the forward search's own
  candidate comparison from the stored snapshots, so it recovers exactly the
  first path the forward search found, including the deletion tie-break.
- **Cheap rendering.** The patch is built with array-push plus one join, and a
  bare last line is detected by index instead of a per-line string test.

No dependencies, no network, no heuristics that can change the script: the
search is the exact Myers greedy search, so the script — and therefore the
patch — is identical to the reference on every input. Verified byte-for-byte
against the reference on the 4 practice cases, on 100 cases drawn with the
kit's own generator, on 400 small random cases (including heavy line
repetition, CRLF, bare last lines, unicode), and on 42 adversarial hand-built
cases (empty texts, single lines, all-identical lines, swapped blocks):
542 cases, 0 mismatches.

## Run it

```sh
node main.ts
```

`main.ts` reads `/input/cases.json` (or `$MAKEFUN_INPUT_DIR/cases.json`),
answers each case with `run`, and writes `/output/answers.json` (or
`$MAKEFUN_OUTPUT_DIR/answers.json`). Node 22 or later, nothing to install.

---

<sub>Entered on [make.fun](https://make.fun/?ref=57z043hx&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
