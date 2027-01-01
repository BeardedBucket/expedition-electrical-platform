import { createHash } from 'node:crypto';
import type { ExtractedBlock } from './capture-types.js';
import type { DocumentBlock, DocumentExtractionArtifact } from './production-contracts.js';

const encoding = 'page-ordinal.v1';
const fingerprint = (
  items: readonly {
    text?: string;
    location: { ordinal?: number; page?: number; path?: string; fragment?: string };
  }[],
) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        items.map(({ text, location: l }) => [text, l.page, l.ordinal, l.path, l.fragment]),
      ),
    )
    .digest('hex');

/** Vector and layout supplements each repeat the full page of literal text
 * and locators. Under aggregate pressure keep geometry once per producer and
 * refer to the existing raw page instead. Coordinates and costs in cells are
 * unchanged. This is a serialization change, not a drop of document context. */
export function referencePageText(block: ExtractedBlock): ExtractedBlock {
  if (block.kind !== 'structured') return block;
  const data = JSON.parse(block.text);
  const items = data.items.map(
    ({ text, location, ...geometry }: { text: string; location: { ordinal: number } }) => {
      if (typeof text !== 'string' || !Number.isSafeInteger(location.ordinal))
        throw Error('Invalid PDF geometry item');
      return { ...geometry, ordinal: location.ordinal };
    },
  );
  const text = JSON.stringify({ ...data, encoding, source: fingerprint(data.items), items });
  return text.length < block.text.length ? { ...block, text } : block;
}

/** The ordinary readers still validate the closed version, geometry, unique
 * positions and complete raw correspondence after decoding. Missing, edited
 * or reordered text cannot inherit an old page's geometry. */
export function readGeometry(document: DocumentExtractionArtifact, block: DocumentBlock): unknown {
  const data = JSON.parse(block.content ?? '');
  if (data?.encoding !== encoding) return data;
  const { encoding: format, source, items, ...rest } = data;
  if (format !== encoding || !Array.isArray(items)) return;
  const raw = document.blocks.filter(
    (b) => b.kind === 'text_block' && b.locator.page === block.locator.page,
  );
  if (
    items.length !== raw.length ||
    source !== fingerprint(raw.map((b) => ({ text: b.content, location: b.locator })))
  )
    return;
  const expanded = [];
  for (const [index, item] of items.entries()) {
    const { ordinal, ...geometry } = item;
    const b = raw[index];
    if (
      ordinal !== b.locator.ordinal ||
      b.locator.kind !== 'pdf' ||
      'text' in geometry ||
      'location' in geometry
    )
      return;
    expanded.push({ ...geometry, text: b.content, location: b.locator });
  }
  return { ...rest, items: expanded };
}

// Preserve a slot without assigning text to it. U+FFFC designates an
// opaque object, including when already present in malformed source text.
export const REDACTED_PDF_RUN = '\uFFFC';
