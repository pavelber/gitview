// Line diff (Myers O(ND)) used for editor gutter change markers and the merge tool.

export interface Hunk {
  aStart: number; // 0-based line index in a
  aLen: number;
  bStart: number; // 0-based line index in b
  bLen: number;
}

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Returns hunks of differing lines between a and b. */
export function diffLines(a: string[], b: string[], maxD = 1500): Hunk[] {
  // trim common prefix/suffix
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  if (!A.length && !B.length) return [];
  if (!A.length || !B.length) return [{ aStart: pre, aLen: A.length, bStart: pre, bLen: B.length }];

  // intern lines to ints for fast comparison
  const ids = new Map<string, number>();
  const ia = A.map((l) => ids.get(l) ?? (ids.set(l, ids.size), ids.size - 1));
  const ib = B.map((l) => ids.get(l) ?? (ids.set(l, ids.size), ids.size - 1));

  const N = ia.length,
    M = ib.length,
    MAX = Math.min(N + M, maxD);
  const off = MAX + 1;
  const V = new Int32Array(2 * MAX + 3);
  // trace[d] = V (after step d-1) restricted to k in [-d-1, d+1]; memory O(D^2)
  const trace: Int32Array[] = [];
  let found = false;
  outer: for (let d = 0; d <= MAX; d++) {
    trace.push(V.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) x = V[off + k + 1];
      else x = V[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && ia[x] === ib[y]) {
        x++;
        y++;
      }
      V[off + k] = x;
      if (x >= N && y >= M) {
        found = true;
        break outer;
      }
    }
  }
  if (!found) return [{ aStart: pre, aLen: A.length, bStart: pre, bLen: B.length }];

  // backtrack to collect edit script as matched pairs
  const matches: [number, number][] = [];
  let x = N,
    y = M;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const t = trace[d];
    const at = (kk: number) => t[kk + d + 1];
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && at(k - 1) < at(k + 1))) prevK = k + 1;
    else prevK = k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      matches.push([x - 1, y - 1]);
      x--;
      y--;
    }
    if (d === 0) break;
    x = prevX;
    y = prevY;
  }
  matches.reverse();

  const hunks: Hunk[] = [];
  let pa = 0,
    pb = 0;
  for (const [ma, mb] of [...matches, [N, M] as [number, number]]) {
    if (ma > pa || mb > pb) hunks.push({ aStart: pre + pa, aLen: ma - pa, bStart: pre + pb, bLen: mb - pb });
    pa = ma + 1;
    pb = mb + 1;
  }
  return hunks;
}

export type ChangeType = "added" | "modified" | "deleted";
export const hunkType = (h: Hunk): ChangeType => (h.aLen === 0 ? "added" : h.bLen === 0 ? "deleted" : "modified");
