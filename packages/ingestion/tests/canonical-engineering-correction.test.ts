import { mkdtemp, readFile, rename, rm, writeFile, mkdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import {
  canonicalEngineeringDigest,
  canonicalLineageDigest,
  hasCurrentCanonicalVerification,
} from '@expedition/engineering-core/canonical-verification';
import {
  canonicalSerializedSnapshot,
  previewCanonicalEngineeringCorrection,
  previewCanonicalDisplayLabelCorrection,
  writeCanonicalAmendment,
  type CanonicalAmendmentReview,
} from '../src/canonical-amendment.js';
import {
  correctionFileDigest,
  type VersionedEngineeringCorrection,
} from '../src/canonical-engineering-correction.js';
import type { JsonObject } from '../src/contracts.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { extractHtmlDocument } from '../src/document-extraction.js';
import { artifactDigest } from '../src/production-contracts.js';

const oldDigest = 'sha256:' + 'a'.repeat(64);
const digest = 'sha256:' + 'b'.repeat(64);
const history = [{ review_id: 'synthetic.historical', fields: [], source_ids: ['old'] }];
function fixture() {
  const current = verifySyntheticRecord({
    id: 'fixture.versioned-correction',
    manufacturer: 'Publisher',
    model: 'Battery',
    product_role: 'battery',
    category: 'battery',
    verification_status: 'verified',
    amendment_history: history,
    electrical: { nominal_voltage_v: 25.6, continuous_discharge_current_a: 120 },
    battery: { nominal_capacity_ah: 100, allowed_series_count: { min: 1, max: 2 } },
    source_refs: [
      {
        id: 'old',
        type: 'manufacturer_product_page',
        publisher: 'Publisher',
        uri: 'https://example.test/old',
        content_hash: oldDigest,
      },
    ],
  }) as JsonObject;
  const raw = JSON.stringify(current) + '\n';
  const correction: VersionedEngineeringCorrection = {
    version: 'canonical-engineering-correction.v1',
    component_id: String(current.id),
    base_file_digest: correctionFileDigest(raw),
    base_engineering_digest: canonicalEngineeringDigest(current),
    base_lineage_digest: canonicalLineageDigest(current),
    rationale: 'Synthetic publication supersedes executable interpretation.',
    reviewed_source_digests: [digest],
    conditional_engineering: {
      kind: 'battery_bank',
      source_ref_id: 'new',
      locator: 'Exact battery row',
      model: 'Battery',
      dc_class_v: 24,
      continuous_discharge_a: 120,
      peak_discharge_a: 200,
      peak_duration_s: 60,
      recommended_charge_a: 50,
      max_series: 2,
      max_parallel: 4,
      observations: ['A separate reviewed operating premise applies.'],
    },
    new_source_refs: [
      {
        id: 'new',
        type: 'manufacturer_product_page',
        publisher: 'Publisher',
        uri: 'https://example.test/current',
        content_hash: digest,
      },
    ],
    source_bindings: [
      {
        historical_ref_id: 'old',
        historical_digest: oldDigest,
        current_ref_id: 'new',
        current_digest: digest,
        paths: ['/electrical/nominal_voltage_v', '/conditional_engineering'],
        reason: 'Synthetic old bytes unavailable.',
      },
    ],
    supersede_battery: {
      'electrical.continuous_discharge_current_a': 120,
      'battery.allowed_series_count': { min: 1, max: 2 },
    },
  };
  const review: CanonicalAmendmentReview = {
    schema_version: '1.0',
    id: 'synthetic.human.correction',
    candidate_id: 'synthetic.correction',
    decision: 'approved',
    reviewer_id: 'Synthetic reviewer',
    reviewed_at: '2026-10-18T00:00:00Z',
    approved_fields: [],
    evidence_acknowledged: true,
    product_role: 'battery',
    category: 'battery',
    component_id: correction.component_id,
    expected_snapshot: canonicalSerializedSnapshot(current),
    engineering_correction: correction,
  };
  return { current, raw, correction, review };
}

it('previews an unapproved correction while preserving the historical source hash and verification event', () => {
  const { current, raw, correction } = fixture();
  const preview = previewCanonicalEngineeringCorrection(current, raw, correction);
  expect(preview.issues).toEqual([]);
  expect(preview.status).toBe('proposed');
  expect(preview.proposal).toMatchObject({
    verification_status: 'unverified',
    amendment_history: history,
    source_refs: [
      { id: 'old', content_hash: oldDigest },
      { id: 'new', content_hash: digest },
    ],
    electrical: { nominal_voltage_v: 25.6 },
    engineering_verification_history: current.engineering_verification_history,
  });
  expect(hasCurrentCanonicalVerification(current)).toBe(true);
  expect(hasCurrentCanonicalVerification(preview.proposal!)).toBe(false);
  expect(JSON.stringify(preview.proposal)).not.toContain('Synthetic reviewer');
});

it('rejects raw staleness, an identity replacement, value mismatch and out-of-scope deletion', () => {
  const { current, raw, correction } = fixture();
  expect(previewCanonicalEngineeringCorrection(current, raw + ' ', correction).status).toBe(
    'blocked',
  );
  const invalid: VersionedEngineeringCorrection[] = [
    { ...correction, component_id: 'another.component' },
    {
      ...correction,
      supersede_battery: {
        ...correction.supersede_battery,
        'electrical.continuous_discharge_current_a': 119,
      },
    },
    {
      ...correction,
      supersede_battery: { ...correction.supersede_battery, 'battery.nominal_capacity_ah': 100 },
    },
    { ...correction, new_source_refs: [{ ...correction.new_source_refs![0], id: 'old' }] },
  ];
  for (const item of invalid)
    expect(previewCanonicalEngineeringCorrection(current, raw, item).status).toBe('blocked');
});

it('guards the saved bytes, restores after a replacement failure and rejects a replay', async () => {
  const root = await mkdtemp(join(tmpdir(), 'synthetic-canonical-correction-'));
  try {
    const { current, raw, correction, review } = fixture();
    const path = join(root, correction.component_id + '.yaml');
    await writeFile(path, raw);
    const args = { current, current_raw: raw, review, destinationRoot: root };
    expect(
      (
        await writeCanonicalAmendment({
          ...args,
          review: { ...review, decision: 'rejected' },
          write: true,
        })
      ).status,
    ).toBe('blocked');
    expect((await writeCanonicalAmendment(args)).status).toBe('dry_run');
    expect(await readFile(path, 'utf8')).toBe(raw);
    const failed = await writeCanonicalAmendment({
      ...args,
      write: true,
      filesystem: {
        mkdir,
        rename: async (a, b) => {
          if (a.endsWith('.tmp')) throw new Error('synthetic failure');
          await rename(a, b);
        },
        readFile: (p, e) => readFile(p, e),
        writeFile,
        rm,
        access,
      },
    });
    expect(failed.issues[0]?.message).toContain('rollback restored');
    expect(await readFile(path, 'utf8')).toBe(raw);
    const done = await writeCanonicalAmendment({ ...args, write: true });
    expect(done.status).toBe('written');
    const saved = await readFile(path, 'utf8');
    expect(saved).toBe(done.serialized);
    expect(parse(saved).amendment_history).toMatchObject([
      history[0],
      {
        review_id: review.id,
        decision_attribution: { reviewer_id: review.reviewer_id },
        engineering_correction: correction,
      },
    ]);
    expect((await writeCanonicalAmendment({ ...args, write: true })).status).toBe('blocked');
    expect(await readFile(path, 'utf8')).toBe(saved);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('requires a replayed same-model title and genuine scoped review before a guarded display-label write', async () => {
  const root = await mkdtemp(join(tmpdir(), 'synthetic-canonical-label-'));
  try {
    const uri = 'https://example.test/exact';
    const html = '<main><h1>Exact fixture battery</h1><p>PN FIX-12</p></main>';
    const bytes = new TextEncoder().encode(html);
    const sourceDigest = correctionFileDigest(html);
    const capturedAt = '2026-10-18T00:00:00Z';
    const current = verifySyntheticRecord({
      id: 'fixture.display-label',
      category: 'battery',
      product_role: 'battery',
      manufacturer: 'Project test fixture',
      model: 'Old fixture label',
      part_number: 'FIX-12',
      verification_status: 'verified',
      battery: { nominal_capacity_ah: 10 },
      electrical: { nominal_voltage_v: 12 },
      amendment_history: history,
      source_refs: [
        {
          id: 'manual',
          type: 'manufacturer_manual',
          publisher: 'Project test fixture',
          uri,
          retrieved_at: capturedAt,
          content_hash: sourceDigest,
        },
      ],
    }) as JsonObject;
    const raw = JSON.stringify(current) + '\n';
    const document = extractHtmlDocument({
      requested_uri: uri,
      final_uri: uri,
      media_type: 'text/html',
      retrieved_at: capturedAt,
      content_hash: sourceDigest,
      body: { bytes },
    });
    const cite = (text: string) => {
      const b = document.blocks.find((b) => b.text === text)!;
      return { id: b.id!, digest: artifactDigest(b) };
    };
    const label = {
      manufacturer: 'Project test fixture',
      part_number: 'FIX-12',
      prior: 'Old fixture label',
      replacement: 'Exact fixture battery',
      source_ref_id: 'manual',
      source_digest: sourceDigest,
      title_blocks: [cite('Exact fixture battery')],
      part_number_block: cite('PN FIX-12'),
    };
    const correction: VersionedEngineeringCorrection = {
      version: 'canonical-display-label-correction.v1',
      component_id: String(current.id),
      base_file_digest: correctionFileDigest(raw),
      base_engineering_digest: canonicalEngineeringDigest(current),
      base_lineage_digest: canonicalLineageDigest(current),
      rationale: 'Synthetic test title.',
      reviewed_source_digests: [sourceDigest],
      display_label: label,
    };
    const review: CanonicalAmendmentReview = {
      ...fixture().review,
      component_id: correction.component_id,
      expected_snapshot: canonicalSerializedSnapshot(current),
      engineering_correction: correction,
    };
    const file = join(root, correction.component_id + '.yaml');
    await writeFile(file, raw);
    const preview = (c: VersionedEngineeringCorrection = correction, b = bytes, r = raw) =>
      previewCanonicalDisplayLabelCorrection(current, r, c, b);
    const draft = await preview();
    expect(draft.status).toBe('proposed');
    expect(draft.proposal).toMatchObject({
      model: label.replacement,
      part_number: label.part_number,
      electrical: current.electrical,
      verification_status: 'unverified',
      engineering_verification_history: current.engineering_verification_history,
    });
    expect(hasCurrentCanonicalVerification(draft.proposal!)).toBe(false);
    expect(
      (await preview({ ...correction, display_label: { ...label, part_number: 'SUBSTITUTION' } }))
        .status,
    ).toBe('blocked');
    expect(
      (await preview({ ...correction, display_label: { ...label, replacement: 'Invented' } }))
        .status,
    ).toBe('blocked');
    expect(
      (await preview({ ...correction, display_label: { ...label, manufacturer: 'Other' } })).status,
    ).toBe('blocked');
    expect(
      (await preview({ ...correction, supersede_battery: { 'battery.nominal_capacity_ah': 10 } }))
        .status,
    ).toBe('blocked');
    expect((await preview(correction, new Uint8Array([0]))).status).toBe('blocked');
    expect((await preview(correction, bytes, raw + ' ')).status).toBe('blocked');
    const args = {
      current,
      current_raw: raw,
      review,
      destinationRoot: root,
      display_label_source_bytes: bytes,
    };
    expect(
      (await writeCanonicalAmendment({ ...args, write: true, filename: 'different.yaml' })).status,
    ).toBe('blocked');
    expect(
      (
        await writeCanonicalAmendment({
          ...args,
          write: true,
          review: { ...review, decision: 'rejected' },
        })
      ).status,
    ).toBe('blocked');
    expect(
      (
        await writeCanonicalAmendment({
          ...args,
          write: true,
          display_label_source_bytes: undefined,
        })
      ).status,
    ).toBe('blocked');
    expect((await writeCanonicalAmendment(args)).status).toBe('dry_run');
    expect(await readFile(file, 'utf8')).toBe(raw);
    const saved = await writeCanonicalAmendment({ ...args, write: true });
    expect(saved.status).toBe('written');
    const record = parse(await readFile(file, 'utf8'));
    expect(record.amendment_history.at(-1)).toMatchObject({
      source_ids: ['manual'],
      decision_attribution: { reviewer_id: review.reviewer_id },
    });
    expect(hasCurrentCanonicalVerification(record)).toBe(false);
    expect((await writeCanonicalAmendment({ ...args, write: true })).status).toBe('blocked');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
