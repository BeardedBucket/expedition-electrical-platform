import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  prepareProjectPolicyDecision,
  verifyProjectPolicyDeployment,
  passportDigest,
  serializePassportValue,
} from '../src/engineering-passport.js';
import { resolveProjectDefault } from '../src/standards-policy.js';
import type { ProjectDefaultPolicy } from '../src/standards-policy-contract.js';

const installation = { class: 'rv', assessment: 'new', date: '2026-11-25' } as const;
const draft: ProjectDefaultPolicy = {
  id: 'fixture-owner-policy',
  version: '1',
  installation,
  portability: 'jurisdiction_independent',
  activation: { state: 'draft' },
  scopes: [
    {
      id: 'rv-dc',
      scope: 'branch',
      domain: 'dc',
      rationale: 'Synthetic test',
      protection_first: {},
    },
  ],
};
const circuit = { id: 'fixture', scope: 'branch', domain: 'dc' } as const;
const identity = { owner: 'Synthetic test owner', decision_id: 'synthetic-fixture-decision' };

function syntheticApproval() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const trust = {
    deployment_id: 'synthetic-deployment',
    installation,
    owner_public_key_pem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  const { decision, policy } = prepareProjectPolicyDecision(draft, trust, identity);
  const signature = sign(null, Buffer.from(serializePassportValue(decision), 'utf8'), privateKey);
  return { trust, policy, envelope: { decision, signature: signature.toString('base64url') } };
}

describe('trusted project-policy deployment', () => {
  it('requires an independently signed exact decision and grants only the approved active snapshot', () => {
    const { trust, policy, envelope } = syntheticApproval();
    expect(envelope.decision.draft_digest).toBe(passportDigest(draft));
    expect(envelope.decision.active_digest).toBe(passportDigest(policy));
    expect(resolveProjectDefault(policy, circuit, installation)?.active).toBe(false);
    const { authority } = verifyProjectPolicyDeployment(trust, draft, envelope);
    expect(resolveProjectDefault(policy, circuit, installation, authority)?.active).toBe(true);
    expect(resolveProjectDefault(draft, circuit, installation, authority)?.active).toBe(false);
    expect(
      resolveProjectDefault(policy, circuit, installation, structuredClone(authority))?.active,
    ).toBe(false);
  });

  it('rejects changed contents, deployment identity, assessment date, and incompatible scope', () => {
    const { trust, envelope } = syntheticApproval();
    expect(() =>
      verifyProjectPolicyDeployment(trust, { ...draft, version: '2' }, envelope),
    ).toThrow('does not match');
    expect(() =>
      verifyProjectPolicyDeployment(
        trust,
        {
          ...draft,
          scopes: [{ ...draft.scopes[0]!, rationale: 'Different exact policy' }],
        },
        envelope,
      ),
    ).toThrow('does not match');
    expect(() =>
      verifyProjectPolicyDeployment({ ...trust, deployment_id: 'other' }, draft, envelope),
    ).toThrow('does not match');
    expect(() =>
      verifyProjectPolicyDeployment(
        { ...trust, installation: { ...installation, country: 'CA' } },
        draft,
        envelope,
      ),
    ).toThrow('does not match');
    expect(() =>
      prepareProjectPolicyDecision(
        draft,
        { ...trust, installation: { ...installation, assessment: 'existing' } },
        identity,
      ),
    ).toThrow('outside');
  });

  it('rejects an unsigned label, incompatible signer and a tampered signed decision', () => {
    const { trust, envelope } = syntheticApproval();
    expect(() =>
      verifyProjectPolicyDeployment(trust, draft, { ...envelope, signature: '' }),
    ).toThrow('signature');
    expect(() => verifyProjectPolicyDeployment(syntheticApproval().trust, draft, envelope)).toThrow(
      'deployment key',
    );
    const { decision } = prepareProjectPolicyDecision(draft, trust, {
      ...identity,
      owner: 'Someone else',
    });
    expect(() => verifyProjectPolicyDeployment(trust, draft, { ...envelope, decision })).toThrow(
      'deployment key',
    );
  });

  it('reconstructs the historical grant only with the archived draft, receipt and trust snapshot', () => {
    const { trust, envelope, policy } = syntheticApproval();
    const restored = verifyProjectPolicyDeployment(
      structuredClone(trust),
      structuredClone(draft),
      structuredClone(envelope),
    );
    expect(
      resolveProjectDefault(policy, circuit, installation, restored.authority)?.approval,
    ).toMatchObject({ decision_id: identity.decision_id, digest: envelope.decision.active_digest });
  });
});
