import { artifactDigest, type DocumentExtractionArtifact } from './production-contracts.js';

// Planning only. No semantic filter, provider, nomination, consent or transfer.
// Count structure even without visible text. Keep table ownership, spans
// and heading paths on the original block rather than flattening these
// into an unowned string for interpretation.
export function planDiscoveryWindows(document: DocumentExtractionArtifact) {
  // The legacy excerpt interface stops at 64 lines and 8,192 UTF-16
  // units. Reserve one quarter for two boundaries (4 nodes each) and
  // later identity anchors. This dry run measures fragmentation, not
  // serialized token costs or authorization to transmit any window.
  const maxUnits = 6144,
    maxItems = 48,
    neighbours = 4;
  const digest = artifactDigest(document);
  const fragments = document.blocks.flatMap((b, index) => {
    const parts: { index: number; start: number; end: number; id: string }[] = [];
    const text = b.content ?? '';
    let start = 0;
    do {
      let end = Math.min(start + maxUnits, text.length);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
      parts.push({ index, start, end, id: artifactDigest({ digest, index, start, end }) });
      start = end;
    } while (start < text.length);
    return parts;
  });
  const windows: {
    first: number;
    count: number;
    units: number;
    before: string[];
    after: string[];
  }[] = [];
  for (let first = 0; first < fragments.length;) {
    let count = 0,
      units = 0;
    while (first + count < fragments.length && count < maxItems) {
      const f = fragments[first + count]!;
      if (units + f.end - f.start > maxUnits) break;
      units += f.end - f.start;
      count++;
    }
    // Link neighbours by ID only. Cross-page and table context must be
    // resolved locally against the same extraction before any future use.
    const next = first + count;
    windows.push({
      first,
      count,
      units,
      before: fragments.slice(Math.max(0, first - neighbours), first).map((f) => f.id),
      after: fragments.slice(next, next + neighbours).map((f) => f.id),
    });
    first = next;
  }
  return { digest, fragments, windows };
}
