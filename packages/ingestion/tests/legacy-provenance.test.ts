import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import {
  previewLegacyProvenance,
  prepareLegacyProvenanceReview,
} from '../src/legacy-provenance.js';

it('binds explicit new reconciliation to the exact existing bytes without conferring verification', async () => {
  const root = await mkdtemp(join(tmpdir(), 'expedition-legacy-preview-'));
  const file = join(root, 'fixture.legacy.yaml');
  const original = JSON.stringify({
    id: 'fixture.legacy',
    manufacturer: 'Fixture',
    model: 'Example',
    verification_status: 'unverified',
    source_refs: [
      {
        id: 'fixture.manual',
        uri: 'https://example.test/manual',
        review_id: 'historical.reference',
      },
    ],
  });
  try {
    await writeFile(file, original);
    const preview = await previewLegacyProvenance(root, 'fixture.legacy');
    const selection = {
      expected_preview: preview.preview_digest,
      component_id: 'fixture.legacy',
      operator_label: 'Fixture operator',
      reviewed_at: '2026-01-01T00:00:00Z',
      rationale: 'Reviewed original fixtures',
      reviewed_artifact_sha256: ['sha256:' + 'a'.repeat(64)],
    };
    const record = prepareLegacyProvenanceReview(preview, selection);
    expect(record.kind).toBe('new_reconciliation_of_existing_record');
    expect(record.binding.current_verified).toBe(false);
    expect(record.binding.sources[0]?.historical_review_reference).toBe('historical.reference');
    expect(await readFile(file, 'utf8')).toBe(original);
    expect(() =>
      prepareLegacyProvenanceReview(preview, { ...selection, reviewed_artifact_sha256: ['bad'] }),
    ).toThrow();
    await writeFile(file, original + '\n');
    const refreshed = await previewLegacyProvenance(root, 'fixture.legacy');
    expect(refreshed.content_digest).toBe(preview.content_digest);
    expect(() => prepareLegacyProvenanceReview(refreshed, selection)).toThrow('exact preview');
    await expect(previewLegacyProvenance(root, '../fixture.legacy')).rejects.toThrow();
  } finally {
    await rm(file, { force: true, recursive: false });
    await rm(root, { recursive: true, force: true });
  }
});
