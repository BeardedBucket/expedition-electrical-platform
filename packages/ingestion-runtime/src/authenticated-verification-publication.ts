import {
  passportDigest,
  WHOLE_SYSTEM_EVALUATOR_REVISION,
} from '@expedition/engineering-core/engineering-passport';
import {
  assertAuthenticatedCanonicalRecord,
  assertOwnerVerificationDeployment,
  assertOwnerVerificationSignature,
  type OwnerVerificationAuthority,
  type OwnerVerificationEnvelope,
} from '@expedition/engineering-core/owner-verification-authority';
import {
  createLegacyVerificationTransfer,
  type LegacyVerificationTransferRoots,
} from './legacy-verification-transfer.js';

/** An explicitly authenticated deployment always requires its independent
 * Ed25519 key and current decision head. There is no local-authority fallback. */
export function createAuthenticatedVerificationPublisher(
  configured: LegacyVerificationTransferRoots,
  authority: OwnerVerificationAuthority,
) {
  assertOwnerVerificationDeployment(authority, WHOLE_SYSTEM_EVALUATOR_REVISION);
  const transfer = createLegacyVerificationTransfer<OwnerVerificationEnvelope>(
    configured,
    (id, envelope) => {
      assertOwnerVerificationSignature(authority, envelope);
      const approved = envelope.authorization;
      if (id !== approved.component_id || id + '.yaml' !== approved.destination_leaf)
        throw new TypeError('Owner verification does not authorize this product or destination.');
      return {
        authorityDigest: passportDigest(approved),
        reviewedArtifactDigests: approved.reviewed_artifact_sha256,
        eventFrom: (result) => assertAuthenticatedCanonicalRecord(authority, result, envelope),
      };
    },
  );
  return {
    async preview(id: string, envelope: OwnerVerificationEnvelope) {
      const p = await transfer.preview(id, structuredClone(envelope));
      return {
        component_id: p.component_id,
        destination: p.destination,
        current_file_digest: p.current_file_digest,
        live_generation: p.live_generation,
        authenticated_event_id: p.event_id,
        already_present: p.already_present,
        publication_enabled: p.publication_enabled,
      };
    },
    async publish(id: string, envelope: OwnerVerificationEnvelope, expectedLiveGeneration: string) {
      if (configured.enablePublication !== true)
        throw new Error('Authenticated publication is disabled.');
      const p = await transfer.publish(id, structuredClone(envelope), {
        generation: expectedLiveGeneration,
      });
      return {
        ...p,
        status:
          p.status === 'already_present' ? ('already_present_authenticated' as const) : p.status,
      };
    },
  };
}
