import { join, relative } from 'node:path';
import {
  exactLegacyIdentity,
  physicalVerificationDirectory,
  readExactVerificationFile,
} from '@expedition/ingestion';
import {
  canonicalVerificationSnapshot,
  hasCurrentCanonicalVerification,
  type LegacyCanonicalVerificationEvent,
} from '@expedition/engineering-core/canonical-verification';
import {
  passportDigest,
  serializePassportValue,
} from '@expedition/engineering-core/engineering-passport';
import {
  createLegacyVerificationTransfer,
  type LegacyVerificationTransferRoots,
} from './legacy-verification-transfer.js';
import type { MaintenanceAuthority } from './maintenance-authority.js';

interface CompletedDecisionPins {
  readonly originalFileDigest: string;
  readonly privateFileDigest: string;
  readonly eventDigest: string;
  readonly confirmationReceiptDigest: string;
  readonly readbackReceiptDigest: string;
}

export interface LocalVerificationTransferConfiguration extends LegacyVerificationTransferRoots {
  readonly receiptRoot: string;
  readonly receiptPrefix: string;
  readonly decisionPins: Readonly<Record<string, CompletedDecisionPins>>;
}

type LegacyReceipt = {
  format: string;
  operation: string;
  authority: string;
  identity: string;
  recorded_at: string;
  confirmation_attempted: boolean;
  error?: string;
  confirmation?: { status: string; event: LegacyCanonicalVerificationEvent };
  preview: {
    state: { physical_target: string; file_digest: string; current_verified: boolean };
    record: Record<string, unknown>;
    approval_preview_digest: string | null;
    publication_enabled: boolean;
    eligible: boolean;
    binding: unknown;
    reconciliation: { review: { reviewed_selection: { reviewed_artifact_sha256: string[] } } };
  };
};

const equal = (a: unknown, b: unknown) => serializePassportValue(a) === serializePassportValue(b);
const isDigest = (value: unknown) =>
  typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

/** Application-local transfer of a completed owner decision. Bootstrapped pins
 * are an independent owner custody input. The receipts themselves are evidence,
 * not authorization tokens. The signed deployment never calls this adapter. */
export function createLocalVerificationPublisher(
  configured: LocalVerificationTransferConfiguration,
  authority: MaintenanceAuthority,
  resolvePrincipal: () => string | undefined | Promise<string | undefined>,
) {
  const roots = structuredClone(configured);
  if (
    !/^[a-z0-9][a-z0-9-]*$/i.test(roots.receiptPrefix) ||
    !Object.entries(roots.decisionPins).length ||
    Object.entries(roots.decisionPins).some(
      ([id, pin]) =>
        !exactLegacyIdentity(id) ||
        ![
          pin.originalFileDigest,
          pin.privateFileDigest,
          pin.eventDigest,
          pin.confirmationReceiptDigest,
          pin.readbackReceiptDigest,
        ].every(isDigest),
    )
  )
    throw new TypeError('Independently reviewed exact completed decision pins are required.');

  const transfer = createLegacyVerificationTransfer<void>(roots, async (id) => {
    const actor = authority.require(await resolvePrincipal(), 'canonical.verify', {
      kind: 'component',
      id,
    });
    if (!Object.hasOwn(roots.decisionPins, id))
      throw new Error('No pinned completed decision for this component.');
    const pins = roots.decisionPins[id];
    const directory = await physicalVerificationDirectory(roots.receiptRoot);
    const prefix = join(directory, roots.receiptPrefix + '-' + id);
    const [confirmed, readback] = await Promise.all([
      readExactVerificationFile(prefix + '-confirm.json'),
      readExactVerificationFile(prefix + '-readback.json'),
    ]);
    if (
      confirmed.digest !== pins.confirmationReceiptDigest ||
      readback.digest !== pins.readbackReceiptDigest
    )
      throw new Error('Private receipts differ from their independently reviewed byte pins.');

    const c = JSON.parse(confirmed.bytes.toString('utf8')) as LegacyReceipt;
    const r = JSON.parse(readback.bytes.toString('utf8')) as LegacyReceipt;
    const event = c.confirmation?.event;
    const approval = event?.origin?.approval;
    const expectedPrivatePath = join(roots.privateCanonicalRoot, id + '.yaml');
    if (
      [c, r].some(
        (receipt) =>
          receipt.format !== 'legacy-owner-verification-receipt.v1' ||
          receipt.identity !== id ||
          receipt.authority !== 'diagnostic_only' ||
          receipt.error !== undefined ||
          typeof receipt.preview?.state?.physical_target !== 'string' ||
          relative(expectedPrivatePath, receipt.preview.state.physical_target) !== '' ||
          !Number.isFinite(Date.parse(receipt.recorded_at)),
      ) ||
      c.operation !== 'confirm' ||
      r.operation !== 'readback' ||
      c.confirmation_attempted !== true ||
      c.confirmation?.status !== 'committed' ||
      r.confirmation_attempted !== false ||
      Date.parse(r.recorded_at) < Date.parse(c.recorded_at) ||
      !event ||
      !approval ||
      passportDigest(event) !== pins.eventDigest ||
      Date.parse(c.recorded_at) < Date.parse(event.recorded_at) ||
      c.preview.eligible !== true ||
      c.preview.publication_enabled !== true ||
      c.preview.approval_preview_digest !== approval.preview_digest ||
      !equal(c.preview.binding, approval.binding) ||
      c.preview.state.file_digest !== pins.originalFileDigest ||
      approval.binding.file_digest !== pins.originalFileDigest ||
      canonicalVerificationSnapshot(c.preview.record) !== approval.binding.snapshot ||
      r.preview.state.file_digest !== pins.privateFileDigest ||
      r.preview.state.current_verified !== true ||
      r.preview.publication_enabled !== false ||
      !hasCurrentCanonicalVerification(r.preview.record)
    )
      throw new Error('The completed decision, original record and private readback do not agree.');
    const reviewedArtifactDigests =
      c.preview.reconciliation?.review?.reviewed_selection?.reviewed_artifact_sha256;
    if (
      !Array.isArray(reviewedArtifactDigests) ||
      !reviewedArtifactDigests.length ||
      !reviewedArtifactDigests.every(isDigest)
    )
      throw new Error('The completed decision has no exact reviewed source bindings.');
    return {
      authorityDigest: passportDigest({
        kind: 'application-local-verification-transfer.v1',
        corpus: authority.corpusId,
        principal: actor.id,
        audit_label: actor.auditLabel,
        pins,
      }),
      reviewedArtifactDigests,
      eventFrom(record: Record<string, unknown>, file: { digest: string }) {
        if (
          file.digest !== pins.privateFileDigest ||
          !equal(record, r.preview.record) ||
          !equal((record.engineering_verification_history as unknown[] | undefined)?.at(-1), event)
        )
          throw new Error(
            'Private canonical bytes and exact completed event do not match the readback.',
          );
        return event;
      },
    };
  });
  return {
    async preview(id: string) {
      return {
        authority: 'application_local' as const,
        ...(await transfer.preview(id, undefined)),
      };
    },
    async publish(id: string, expected: { readonly generation: string; readonly preview: string }) {
      if (!isDigest(expected.generation) || !isDigest(expected.preview))
        throw new Error('Exact review digest and live generation are required.');
      return {
        authority: 'application_local' as const,
        ...(await transfer.publish(id, undefined, { ...expected })),
      };
    },
  };
}
