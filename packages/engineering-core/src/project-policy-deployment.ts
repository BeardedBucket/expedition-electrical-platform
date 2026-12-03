import { createPublicKey, verify } from 'node:crypto';
import { immutableEngineeringSnapshot } from './evaluation-authority.js';
import { passportDigest, serializePassportValue } from './portable-json.js';
import { createProjectPolicyAuthority } from './project-policy-authority.js';
import type { InstallationContext, ProjectDefaultPolicy } from './standards-policy-contract.js';
import {
  projectInstallationScope,
  validateProjectDefault,
  validateProjectInstallation,
} from './standards-policy.js';
import { evaluateInstalledSystem } from './whole-system-evaluator.js';

interface ProjectPolicyDeploymentScope {
  readonly deployment_id: string;
  readonly installation: InstallationContext;
}

interface ProjectPolicyDecisionIdentity {
  readonly owner: string;
  readonly decision_id: string;
}

/** Exact unsigned payload for offline human review and signing. Preparing it
 * supplies no runtime authority. The version binds the activation transform. */
export function prepareProjectPolicyDecision(
  draft: ProjectDefaultPolicy,
  scope: ProjectPolicyDeploymentScope,
  identity: ProjectPolicyDecisionIdentity,
) {
  validateProjectDefault(draft);
  if (draft.activation.state !== 'draft')
    throw new TypeError('Project deployment requires the exact reviewed draft snapshot.');
  validateProjectInstallation(scope.installation);
  if (
    !scope.deployment_id.trim() ||
    projectInstallationScope(draft, scope.installation) !== 'applicable'
  )
    throw new TypeError('Trusted installation falls outside the reviewed project policy scope.');
  const { owner, decision_id } = identity;
  const policy: ProjectDefaultPolicy = {
    ...draft,
    activation: { state: 'owner_authorized', owner, decision_id },
  };
  validateProjectDefault(policy);
  return {
    policy,
    decision: {
      version: 'owner-project-policy-decision.v1',
      deployment_id: scope.deployment_id,
      installation_digest: passportDigest(scope.installation),
      policy_id: draft.id,
      policy_version: draft.version,
      draft_digest: passportDigest(draft),
      active_digest: passportDigest(policy),
      owner,
      decision_id,
    },
  };
}

/** Backend startup composition only. The public key belongs to the operator's
 * trusted configuration, independently of the policy, signed file and requests.
 * Archive that configuration and signed decision for intentional exact replay. */
export function verifyProjectPolicyDeployment(
  trusted: ProjectPolicyDeploymentScope & { readonly owner_public_key_pem: string },
  draft: ProjectDefaultPolicy,
  envelope: {
    readonly decision: ReturnType<typeof prepareProjectPolicyDecision>['decision'];
    readonly signature: string;
  },
) {
  const expected = prepareProjectPolicyDecision(draft, trusted, envelope.decision);
  const payload = serializePassportValue(envelope.decision);
  if (payload !== serializePassportValue(expected.decision))
    throw new TypeError(
      'Owner policy decision does not match the deployment, installation or policy.',
    );
  // Ed25519 uses 64-byte signatures, encoded here as unpadded base64url.
  // Require canonical encoding to keep each archived envelope unambiguous.
  if (typeof envelope.signature !== 'string' || !/^[\w-]{86}$/.test(envelope.signature))
    throw new TypeError('An Ed25519 owner policy signature is required.');
  const signature = Buffer.from(envelope.signature, 'base64url');
  if (
    typeof trusted.owner_public_key_pem !== 'string' ||
    !trusted.owner_public_key_pem.trim().startsWith('-----BEGIN PUBLIC KEY-----')
  )
    throw new TypeError('Trusted deployment requires a public key in SPKI PEM format.');
  const key = createPublicKey(trusted.owner_public_key_pem);
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    signature.toString('base64url') !== envelope.signature ||
    !verify(null, Buffer.from(payload, 'utf8'), key, signature)
  )
    throw new TypeError('Owner policy signature does not match the deployment key.');

  const policy = immutableEngineeringSnapshot(expected.policy);
  const authority = createProjectPolicyAuthority({
    deployment_id: trusted.deployment_id,
    installation: trusted.installation,
    approval: {
      policy_id: policy.id,
      version: policy.version,
      digest: expected.decision.active_digest,
      owner: expected.decision.owner,
      decision_id: expected.decision.decision_id,
    },
  });
  return {
    authority,
    evaluate(
      input: Parameters<typeof evaluateInstalledSystem>[0],
      catalog: Parameters<typeof evaluateInstalledSystem>[1],
    ) {
      const requested = input.requirements.project_default_policy;
      const digest = requested && passportDigest(requested);
      if (
        digest &&
        digest !== expected.decision.draft_digest &&
        digest !== expected.decision.active_digest
      )
        throw new TypeError('The evaluated policy must match the deployment’s approved snapshot.');
      return evaluateInstalledSystem(
        { ...input, requirements: { ...input.requirements, project_default_policy: policy } },
        catalog,
        undefined,
        authority,
      );
    },
  };
}
