import { immutablePortableSnapshot, passportDigest } from './portable-json.js';
import type { InstallationContext, ProjectDefaultPolicy } from './standards-policy-contract.js';

/** Provisioned by the backend operator from its independently controlled owner
 * decision record. A portable request or passport cannot provision this grant. */
export interface ProjectPolicyAuthority {
  readonly deployment_id: string;
  readonly installation: InstallationContext;
  readonly approval: {
    readonly policy_id: string;
    readonly version: string;
    readonly digest: string;
    readonly owner: string;
    readonly decision_id: string;
  };
}

const provisioned = new WeakSet<ProjectPolicyAuthority>();

/** Call only at trusted host composition, never with HTTP/request JSON. The host
 * verifies the real human decision before supplying the exact approval tuple. */
export function createProjectPolicyAuthority(config: ProjectPolicyAuthority) {
  const { deployment_id, approval } = config;
  if (
    ![
      deployment_id,
      approval.policy_id,
      approval.version,
      approval.owner,
      approval.decision_id,
    ].every((value) => value.trim()) ||
    !/^sha256:[a-f0-9]{64}$/.test(approval.digest)
  )
    throw new TypeError('An exact independently provisioned project policy approval is required');
  const authority = immutablePortableSnapshot(config);
  provisioned.add(authority);
  return authority;
}

export function trustedProjectInstallation(authority?: ProjectPolicyAuthority) {
  return authority && provisioned.has(authority) ? authority.installation : undefined;
}

export function matchingProjectPolicyApproval(
  policy: ProjectDefaultPolicy,
  installation: InstallationContext | undefined,
  authority: ProjectPolicyAuthority | undefined,
) {
  const deployed = trustedProjectInstallation(authority);
  if (
    !authority ||
    !installation ||
    !deployed ||
    passportDigest(deployed) !== passportDigest(installation) ||
    policy.activation.state !== 'owner_authorized'
  )
    return null;
  const { approval } = authority;
  return approval.policy_id === policy.id &&
    approval.version === policy.version &&
    approval.digest === passportDigest(policy) &&
    approval.owner === policy.activation.owner &&
    approval.decision_id === policy.activation.decision_id
    ? { deployment_id: authority.deployment_id, ...approval }
    : null;
}
