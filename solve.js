// Fast drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own patch of
// { old, new } as one JSON string, bit-for-bit identical to the reference.
//
// Approach (same exact rule as the reference, different machinery):
//  - Lines are interned once per case to small integer ids (one shared Map), so
//    every later comparison is a single integer compare instead of a string one.
//  - The common prefix/suffix of lines is stripped first, exactly as the reference.
//  - Myers's greedy search runs on the integer id arrays with the reference's own
//    choices: on each diagonal the path reaching furthest into the old text, the
//    deletion's path when deletion and insertion reach the same point, no move
//    past either text's end, no pruned edge diagonal, and every equal run followed
//    as far as it goes. The furthest x per diagonal per depth is kept in typed
//    arrays (one compact snapshot per depth, entry j for diagonal k = 2j - d,
//    kept for backtracking); no object is allocated per (depth, diagonal) cell,
//    unlike the reference's linked path objects.
//  - Backtracking replays the same candidate comparison from the stored
//    snapshots, so it recovers exactly the first path the forward search found.
//  - The patch is rendered with the reference's hunk rules (3 kept lines of
//    context, runs at most 6 kept lines apart share a hunk, deletions before
//    insertions, a bare last line written with a newline and a "%" line after it).

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
/** No path on a diagonal: a V snapshot's sentinel. */
const NO_PATH = -1;

/** Intern a text's lines to integer ids (shared map, so equal lines share an id). */
function intern(text, map, lines) {
  const ids = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) {
        const s = text.slice(start);
        let id = map.get(s);
        if (id === undefined) {
          id = lines.length;
          map.set(s, id);
          lines.push(s);
        }
        ids.push(id);
      }
      break;
    }
    const s = text.slice(start, nl + 1);
    let id = map.get(s);
    if (id === undefined) {
      id = lines.length;
      map.set(s, id);
      lines.push(s);
    }
    ids.push(id);
    start = nl + 1;
  }
  return Int32Array.from(ids);
}

/**
 * The edit runs of A[a0..a1) into B[b0..b1) by the reference's rule, as merged
 * [kind, count] runs in order (kind 0 keep, 1 delete, 2 insert). The caller has
 * already stripped the common prefix and suffix, so the first lines differ
 * (or one side is empty); the d = 0 snake is still computed, so this is correct
 * for any slice, trimmed or not.
 */
function myersRuns(A, a0, a1, B, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  // One snapshot per depth: depth d holds d + 1 entries, entry j for diagonal
  // k = 2j - d, the furthest x reached there (NO_PATH when no path of that
  // depth reaches the diagonal). Per-depth arrays measured faster than one
  // flat buffer, and the compact form halves the entries (and the memory)
  // against a k-indexed array. The snapshots are kept for backtracking.
  const Vs = [];
  // Depth 0: the snake from (0, 0) on diagonal 0.
  let x0 = 0;
  while (x0 < N && x0 < M && A[a0 + x0] === B[b0 + x0]) x0++;
  const V0 = new Int32Array(1);
  V0[0] = x0;
  Vs.push(V0);
  if (x0 === N && x0 === M) return [];

  let D = -1;
  for (let d = 1; ; d++) {
    const Vd = new Int32Array(d + 1);
    Vd.fill(NO_PATH);
    const Vp = Vs[d - 1];
    let done = false;
    for (let j = 0; j <= d; j++) {
      // Deletion from diagonal k - 1 (compact j - 1 at depth d - 1), insertion
      // from diagonal k + 1 (compact j at depth d - 1); k = 2j - d.
      const sDel = j > 0 ? Vp[j - 1] : NO_PATH;
      const sIns = j < d ? Vp[j] : NO_PATH;
      // A deletion is possible when that path exists and has an old line left;
      // an insertion when that path exists and has a new line left (its y is
      // sIns - (k + 1) = sIns - 2j + d - 1).
      const okDel = sDel !== NO_PATH && sDel < N;
      const okIns = sIns !== NO_PATH && sIns - 2 * j + d - 1 < M;
      if (!okDel && !okIns) continue; // Vd[j] stays NO_PATH: no path here
      // The deletion's path when both reach the same point (sDel + 1 >= sIns).
      let x;
      if (okDel && (!okIns || sDel + 1 >= sIns)) x = sDel + 1;
      else x = sIns;
      let y = x - 2 * j + d;
      // Both bounds are needed: the id arrays hold the whole texts, so a y
      // past the slice still reads a real line (the trimmed suffix), and the
      // snake must stop at the slice's end, not at the text's.
      while (x < N && y < M && A[a0 + x] === B[b0 + y]) {
        x++;
        y++;
      }
      Vd[j] = x;
      if (x === N && y === M) {
        D = d;
        done = true;
        break;
      }
    }
    Vs.push(Vd);
    if (done) break;
  }

  // Backtrack from (N, M): replay the same candidate comparison at each depth.
  const ops = [];
  let x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const j = (k + d) >> 1;
    const Vp = Vs[d - 1];
    const sDel = j > 0 ? Vp[j - 1] : NO_PATH;
    const sIns = j < d ? Vp[j] : NO_PATH;
    const okDel = sDel !== NO_PATH && sDel < N;
    const okIns = sIns !== NO_PATH && sIns - 2 * j + d - 1 < M;
    let ex;
    let kind;
    if (okDel && (!okIns || sDel + 1 >= sIns)) {
      ex = sDel + 1;
      kind = DELETE;
    } else {
      ex = sIns;
      kind = INSERT;
    }
    const snake = x - ex; // the equal run the forward search followed after the edit
    if (snake > 0) ops.push([KEEP, snake]);
    ops.push([kind, 1]);
    if (kind === DELETE) {
      x = sDel;
      y = sDel - (k - 1);
    } else {
      x = sIns;
      y = sIns - (k + 1);
    }
  }
  if (x > 0) ops.push([KEEP, x]); // the depth-0 snake
  ops.reverse();
  // Merge consecutive runs of one kind.
  const runs = [];
  for (const [kind, count] of ops) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** Append a run to a list, merging with the last run when it is of the same kind. */
function pushRun(runs, kind, count) {
  if (count <= 0) return;
  const last = runs[runs.length - 1];
  if (last !== undefined && last[0] === kind) last[1] += count;
  else runs.push([kind, count]);
}

/** makefun-diff 1.0.0's answer for one case's input: the patch, as one string. */
export function run(input) {
  const oldText = input.old;
  const newText = input.new;
  const map = new Map();
  const lines = [];
  const A = intern(oldText, map, lines);
  const B = intern(newText, map, lines);
  const n = A.length;
  const m = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  pushRun(runs, KEEP, prefix);
  for (const [kind, count] of myersRuns(A, prefix, n - suffix, B, prefix, m - suffix)) {
    pushRun(runs, kind, count);
  }
  pushRun(runs, KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  // A line that ends its text with no newline is written with one and followed
  // by a "%" line. Only a text's last line can lack its newline.
  const oldBare = n > 0 && !oldText.endsWith('\n');
  const newBare = m > 0 && !newText.endsWith('\n');
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        const s = lines[A[at]];
        out.push(at === n - 1 && oldBare ? `=${s}\n%\n` : `=${s}`);
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        const s = lines[A[idx]];
        out.push(idx === n - 1 && oldBare ? `-${s}\n%\n` : `-${s}`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        const s = lines[B[idx]];
        out.push(idx === m - 1 && newBare ? `+${s}\n%\n` : `+${s}`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      const s = lines[A[at]];
      out.push(at === n - 1 && oldBare ? `=${s}\n%\n` : `=${s}`);
    }
  }
  return out.join('');
}
