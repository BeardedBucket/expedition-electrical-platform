export type Layout = { area: number; ink: number; runs: number; lines: number; height: number };
export type PageRange = { first: number; last: number };
export function capacity(pages: number, layout: Layout[] | undefined, challenge: boolean) {
  if (!Number.isSafeInteger(pages) || pages < 1 || layout?.length !== pages)
    throw Error('Missing page complexity');
  // Visible output sensitivity, in estimated tokens. Reserve inspection even on
  // empty pages. At 36 dpi ~500 edge runs can represent a short table with
  // ~5 independent observations. Saturate the visual proxy at dense-page
  // stress rather than extrapolating from pixels of a photograph. See v9 study.
  const weights = layout.map((p) => {
    if (
      ![p.area, p.ink, p.runs, p.lines, p.height].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      !p.height ||
      !p.area ||
      p.lines > p.height ||
      p.ink > p.area ||
      p.runs > p.ink
    )
      throw Error('Invalid planning raster');
    return (
      256 +
      Math.min(
        16128,
        Math.ceil(p.runs * 1.12 + (384 * p.lines) / p.height + (768 * p.ink) / p.area),
      )
    );
  });
  // Stress at 1.50x covers the 73,903 upper lexical case at a 49,992 proxy.
  // Challenge retains substantial re-reading room (1.45x), plus more reasoning
  // on short documents. Reasoning allowance saturates at 32 Ki tokens, as in v8. Keep short dense sheets above the observed censored
  // prefix even when the visual estimator is optimistic. These are shared caps.
  const stress = weights.reduce((a, b) => a + b, 0);
  const visible = Math.max(
    32768,
    Math.ceil((stress * (challenge ? 1.45 : 1.5) + 2048) / 1024) * 1024,
  );
  const reasoning = Math.max(
    challenge ? 24576 : 16384,
    Math.min(32768, Math.ceil(visible / 2048) * 1024),
  );
  const limit = visible + reasoning;
  return { visible, reasoning, limit, stress, weights, requiresPartition: limit > 128000 };
}

// Planning only. Each slice owns disjoint primary pages but must receive,
// inspect and reconcile the complete source. It is never a seventh dispatch.
export function partitions(layout: Layout[], challenge: boolean) {
  const ranges: PageRange[] = [];
  let first = 1;
  for (let last = 1; last <= layout.length; last++) {
    if (
      capacity(last - first + 1, layout.slice(first - 1, last), challenge).limit +
        256 * (layout.length - last + first - 1) >
      128000
    ) {
      if (first === last) throw Error('Full-context partition infeasible');
      ranges.push({ first, last: last - 1 });
      first = last;
    }
  }
  if (!layout.length) throw Error('Missing pages');
  // An infeasible final singleton must not escape the greedy split.
  if (
    capacity(layout.length - first + 1, layout.slice(first - 1), challenge).limit +
      256 * (first - 1) >
    128000
  )
    throw Error('Whole publication context exceeds the last pass');
  ranges.push({ first, last: layout.length });
  return ranges;
}
type Finding = { evidence: { page: number }[] };
type Pass<T> = {
  scope: string;
  full: string;
  range: PageRange;
  inspected: number[];
  claims: T[];
  absent: number[];
  status: string;
};
// Keep competing claims and cross-page citations intact for reconciliation.
// Do not pool a missing page, skipped pass, changed PDF or uncertain output.
export function reconcilePasses<T extends Finding>(
  scope: string,
  full: string,
  pages: number,
  ranges: PageRange[],
  passes: Pass<T>[],
) {
  let next = 1;
  const bad = () => {
    throw Error('Incomplete or changed full-context partition');
  };
  if (
    !scope ||
    !full ||
    !Number.isSafeInteger(pages) ||
    pages <= 0 ||
    passes.length !== ranges.length
  )
    bad();
  const records = passes.flatMap((p, i) => {
    const { first, last } = ranges[i];
    const owned = (n: number) => Number.isSafeInteger(n) && n >= first && n <= last;
    if (
      !Number.isSafeInteger(first) ||
      !Number.isSafeInteger(last) ||
      p.scope !== scope ||
      p.full !== full ||
      p.status !== 'completed' ||
      p.range.first !== first ||
      p.range.last !== last ||
      first !== next ||
      last < first ||
      last > pages ||
      p.inspected.length !== pages ||
      p.inspected.some((n, k) => n !== k + 1)
    )
      bad();
    const covered = new Set<number>();
    for (const c of p.claims) {
      if (
        !owned(c.evidence[0]?.page) ||
        c.evidence.some((e) => !Number.isSafeInteger(e.page) || e.page < 1 || e.page > pages)
      )
        bad();
      covered.add(c.evidence[0].page);
    }
    for (const n of p.absent) {
      if (!owned(n) || covered.has(n)) bad();
      covered.add(n);
    }
    if (covered.size !== last - first + 1) bad();
    next = last + 1;
    return p.claims;
  });
  if (next !== pages + 1) bad();
  return records;
}
