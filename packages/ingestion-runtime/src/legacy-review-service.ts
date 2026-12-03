import { mkdir, open, readFile, realpath, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, dirname, basename } from 'node:path';
import {
  artifactDigest,
  previewLegacyProvenance,
  prepareLegacyProvenanceReview,
  type LegacyReviewSelection,
  readExactVerificationFile,
  physicalVerificationDirectory,
  exactLegacyIdentity,
} from '@expedition/ingestion';
import { replaceJobRecord } from './file-replacement.js';

type Review = ReturnType<typeof prepareLegacyProvenanceReview>;
export interface LegacyReconciliationLedgerEvent {
  id: string;
  prior_version: string;
  recorded_at: string;
  review: Review;
  digest: string;
}
type Event = LegacyReconciliationLedgerEvent;
export class LegacyReviewConflict extends Error {}

/** A separate current-content ledger: never an original approval, guarded
 * canonical write, source-role acceptance or content verification. Exact leaf
 * reads avoid corpus enumeration. Its CAS covers the complete immutable chain.
 * A per-identity exclusive lock serializes writers; rename publishes atomically.
 * A failed lock is not stolen, since its owner may still be writing. */
export class LegacyReviewService {
  constructor(
    private readonly canonicalRoot: string,
    private readonly ledgerRoot: string,
  ) {}
  private async paths(id: string) {
    if (!/^[a-z0-9][a-z0-9._-]+$/.test(id)) throw new TypeError('Invalid legacy identity');
    await mkdir(this.ledgerRoot, { recursive: true });
    const root = await realpath(this.ledgerRoot);
    const leaf = join(root, id + '.json');
    try {
      const physical = await realpath(leaf);
      if (dirname(physical) !== root || basename(physical) !== id + '.json')
        throw Error('Legacy ledger leaf escapes its exact identity');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return { leaf, lock: join(root, id + '.lock') };
  }
  private async read(id: string, exactLeaf?: string) {
    const leaf = exactLeaf ?? (await this.paths(id)).leaf;
    let events: Event[] = [];
    try {
      const raw = JSON.parse(
        exactLeaf
          ? (await readExactVerificationFile(leaf)).bytes.toString('utf8')
          : await readFile(leaf, 'utf8'),
      );
      if (
        raw.version !== 'legacy-current-review-ledger.v1' ||
        raw.component_id !== id ||
        !Array.isArray(raw.events)
      )
        throw Error('Invalid legacy ledger');
      events = raw.events;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    let version = artifactDigest({ component_id: id, events: [] });
    const seen = new Set<string>();
    for (const event of events) {
      const { digest, ...body } = event;
      if (
        seen.has(event.id) ||
        event.prior_version !== version ||
        artifactDigest(body) !== digest ||
        event.review.binding.identity !== id ||
        event.recorded_at !== event.review.reviewed_selection.reviewed_at ||
        !Number.isFinite(Date.parse(event.recorded_at)) ||
        artifactDigest(
          prepareLegacyProvenanceReview(event.review.binding, event.review.reviewed_selection),
        ) !== artifactDigest(event.review)
      )
        throw Error('Legacy review chain replay failed');
      seen.add(event.id);
      version = digest;
    }
    return { version, events };
  }
  async verificationHistory(id: string) {
    if (!exactLegacyIdentity(id)) throw TypeError('Invalid legacy identity');
    const root = await physicalVerificationDirectory(this.ledgerRoot);
    return this.read(id, join(root, id + '.json'));
  }
  /** Verification takes the canonical lock first, then this same lease used
   * by record(). Reconciliation takes only this lease and reads canonical. */
  async withVerificationLease<T>(id: string, work: () => Promise<T>) {
    if (!exactLegacyIdentity(id)) throw TypeError('Invalid legacy identity');
    const root = await physicalVerificationDirectory(this.ledgerRoot);
    const lock = join(root, id + '.lock');
    const handle = await open(lock, 'wx');
    try {
      return await work();
    } finally {
      try {
        await handle.close();
      } finally {
        await unlink(lock);
      }
    }
  }
  async preview(id: string) {
    return {
      preview: await previewLegacyProvenance(this.canonicalRoot, id),
      ...(await this.read(id)),
    };
  }
  async record(
    id: string,
    request: Omit<LegacyReviewSelection, 'component_id' | 'reviewed_at'> & {
      expected_version: string;
    },
  ) {
    const allowed = [
      'expected_preview',
      'operator_label',
      'rationale',
      'reviewed_artifact_sha256',
      'expected_version',
    ];
    if (Object.keys(request).some((k) => !allowed.includes(k)))
      throw new TypeError('Unsupported legacy review intent field');
    const { leaf, lock } = await this.paths(id);
    const owner = await open(lock, 'wx');
    let temporary: string | undefined;
    try {
      const state = await this.preview(id);
      if (
        state.version !== request.expected_version ||
        state.preview.preview_digest !== request.expected_preview
      )
        throw new LegacyReviewConflict('Current content or reconciliation CAS changed');
      const { expected_version, ...selection } = request;
      const recorded_at = new Date().toISOString();
      const review = prepareLegacyProvenanceReview(state.preview, {
        ...selection,
        component_id: id,
        reviewed_at: recorded_at,
      });
      if (
        state.events.some(
          (e) =>
            e.review.binding.preview_digest === state.preview.preview_digest &&
            artifactDigest({ ...e.review.reviewed_selection, reviewed_at: '' }) ===
              artifactDigest({ ...review.reviewed_selection, reviewed_at: '' }),
        )
      )
        throw new LegacyReviewConflict('Identical current-content review already recorded');
      const body = { id: randomUUID(), prior_version: expected_version, recorded_at, review };
      const event = { ...body, digest: artifactDigest(body) };
      // Re-read before publication. This service owns no canonical writer and
      // cannot lock an external one: any detected concurrent change fails closed.
      if (
        (await previewLegacyProvenance(this.canonicalRoot, id)).preview_digest !==
        state.preview.preview_digest
      )
        throw new LegacyReviewConflict('Canonical content changed during review');
      temporary = leaf + '.' + event.id + '.tmp';
      const file = await open(temporary, 'wx');
      try {
        await file.writeFile(
          JSON.stringify(
            {
              version: 'legacy-current-review-ledger.v1',
              component_id: id,
              events: [...state.events, event],
            },
            null,
            2,
          ) + '\n',
          'utf8',
        );
        // Match job-store durability: flush the complete new record before
        // atomically publishing it. This does not rewrite earlier events.
        await file.sync();
      } finally {
        await file.close();
      }
      await replaceJobRecord(temporary, leaf);
      temporary = undefined;
      return { event, ...(await this.preview(id)) };
    } finally {
      if (temporary) await unlink(temporary).catch(() => {});
      await owner.close();
      await unlink(lock);
    }
  }
}
