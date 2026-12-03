import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import {
  canonicalEngineeringDigest,
  canonicalLineageDigest,
  canonicalVerificationSnapshot,
  hasCurrentCanonicalVerification,
  LEGACY_VERIFICATION_REVISION,
  type LegacyCanonicalVerificationEvent,
} from './canonical-verification.js';
import { passportDigest, serializePassportValue } from './portable-json.js';

const version = 'owner-canonical-verification-authorization.v1' as const;
const purpose = 'publish_exact_canonical_verification' as const;
const digest = (value: unknown) => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const safeIdentity = (value: unknown) =>
  typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(value) &&
  !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/.test(value);

interface OwnerVerificationIntent {
  readonly corpus_id: string;
  readonly publication_scope: string;
  readonly evaluator_revision: string;
  readonly key_id: string;
  readonly decision_id: string;
  readonly approved_at: string;
  readonly reviewed_artifact_sha256: readonly string[];
}

type RecordObject = Record<string, unknown>;

/** Reconstruct the exact pre-publication state to check the owner decision
 * independently at publication, consumption, and idempotent replay. */
export function prepareOwnerVerificationAuthorization(
  original: RecordObject,
  event: LegacyCanonicalVerificationEvent,
  intent: OwnerVerificationIntent,
) {
  const history = (original.engineering_verification_history ?? []) as unknown[];
  const binding = event?.origin?.approval?.binding;
  if (
    !binding ||
    event.policy_version !== LEGACY_VERIFICATION_REVISION ||
    !safeIdentity(original.id) ||
    binding.component_id !== original.id ||
    ![
      intent.corpus_id,
      intent.publication_scope,
      intent.evaluator_revision,
      intent.decision_id,
    ].every(text) ||
    !digest(intent.key_id) ||
    typeof intent.approved_at !== 'string' ||
    !Number.isFinite(Date.parse(intent.approved_at)) ||
    Date.parse(intent.approved_at) < Date.parse(event.recorded_at) ||
    !Array.isArray(intent.reviewed_artifact_sha256) ||
    !intent.reviewed_artifact_sha256.length ||
    !intent.reviewed_artifact_sha256.every(digest) ||
    new Set(intent.reviewed_artifact_sha256).size !== intent.reviewed_artifact_sha256.length ||
    !Array.isArray(history) ||
    binding.snapshot !== canonicalVerificationSnapshot(original) ||
    binding.content_digest !== canonicalEngineeringDigest(original) ||
    binding.lineage_digest !== canonicalLineageDigest(original) ||
    !hasCurrentCanonicalVerification({
      ...original,
      verification_status: 'verified',
      engineering_verification_history: [...history, event],
    })
  )
    throw new TypeError(
      'Owner authorization requires exact current content and private legacy verification.',
    );
  const { corpus_id, publication_scope, evaluator_revision, key_id, decision_id, approved_at } =
    intent;
  return {
    version,
    purpose,
    corpus_id,
    publication_scope,
    evaluator_revision,
    key_id,
    decision_id,
    approved_at,
    component_id: binding.component_id,
    destination_leaf: binding.leaf,
    original_artifact_digest: binding.file_digest,
    original_snapshot: binding.snapshot,
    content_digest: binding.content_digest,
    lineage_digest: binding.lineage_digest,
    prior_history_digest: passportDigest(history),
    event_digest: passportDigest(event),
    verification_policy: event.policy_version,
    owner: event.actor.identifier,
    reconciliation_id: binding.reconciliation_id,
    reconciliation_head: binding.reconciliation_head,
    assessment_digest: binding.evidence_digest,
    reviewed_artifact_sha256: [...intent.reviewed_artifact_sha256],
    private_approval: {
      preview_digest: event.origin.approval.preview_digest,
      file_generation: binding.target_generation,
      approval_digest: event.origin.approval_digest,
    },
  };
}

export type OwnerVerificationAuthorization = ReturnType<
  typeof prepareOwnerVerificationAuthorization
>;
export interface OwnerVerificationEnvelope {
  readonly authorization: OwnerVerificationAuthorization;
  readonly signature: string;
}

/** Different bytes and purpose from owner-project-policy-decision.v1.
 * This module never accepts or constructs a private key. */
export const ownerVerificationSigningBytes = (authorization: OwnerVerificationAuthorization) =>
  Buffer.from(version + '\n' + serializePassportValue(authorization), 'utf8');

function trustedPublicKey(pem: string): KeyObject {
  if (typeof pem !== 'string' || !pem.trim().startsWith('-----BEGIN PUBLIC KEY-----'))
    throw new TypeError('Expected a trusted Ed25519 SPKI public key.');
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new TypeError('Expected an Ed25519 public key.');
  return key;
}

const keyDigest = (key: KeyObject) =>
  'sha256:' +
  createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('hex');
export const ownerVerificationKeyId = (pem: string) => keyDigest(trustedPublicKey(pem));

export interface OwnerVerificationTrust {
  readonly version: 'authenticated-canonical-deployment.v1';
  readonly corpus_id: string;
  readonly publication_scope: string;
  readonly evaluator_revision: string;
  readonly keys: readonly {
    readonly key_id: string;
    readonly owner: string;
    readonly public_key_pem: string;
  }[];
  /** One independently selected decision digest per product. No fallback to an
   * older signature if the active head, key or envelope is removed. */
  readonly authorized_heads: Readonly<Record<string, string>>;
}

declare const authorityBrand: unique symbol;
export interface OwnerVerificationAuthority {
  readonly [authorityBrand]: true;
}

const deployments = new WeakMap<
  OwnerVerificationAuthority,
  {
    scope: readonly [string, string, string];
    keys: ReadonlyMap<string, { owner: string; key: KeyObject }>;
    heads: ReadonlyMap<string, string>;
  }
>();

/** Only the trusted deployment composition calls this with the protected
 * configuration. Request JSON and the record never supply this capability. */
export function createOwnerVerificationAuthority(
  config: OwnerVerificationTrust,
): OwnerVerificationAuthority {
  if (
    config?.version !== 'authenticated-canonical-deployment.v1' ||
    ![config.corpus_id, config.publication_scope, config.evaluator_revision].every(text) ||
    !Array.isArray(config.keys) ||
    !config.keys.length ||
    !config.authorized_heads ||
    Array.isArray(config.authorized_heads)
  )
    throw new TypeError(
      'A signed-only deployment requires independent key and head configuration.',
    );
  const keys = new Map<string, { owner: string; key: KeyObject }>();
  for (const entry of config.keys) {
    const key = trustedPublicKey(entry.public_key_pem);
    if (keyDigest(key) !== entry.key_id || !text(entry.owner) || keys.has(entry.key_id))
      throw new TypeError('Trusted key identity or owner is invalid or duplicated.');
    keys.set(entry.key_id, { owner: entry.owner, key });
  }
  const heads = new Map(Object.entries(config.authorized_heads));
  if ([...heads].some(([id, head]) => !safeIdentity(id) || !digest(head)))
    throw new TypeError('Each trusted head must identify an exact component and decision digest.');
  const capability = Object.freeze({}) as OwnerVerificationAuthority;
  deployments.set(capability, {
    scope: [config.corpus_id, config.publication_scope, config.evaluator_revision],
    keys,
    heads,
  });
  return capability;
}

export function assertOwnerVerificationDeployment(
  authority: OwnerVerificationAuthority,
  revision: string,
) {
  if (deployments.get(authority)?.scope[2] !== revision)
    throw new TypeError(
      'Current independently provisioned owner verification context is required.',
    );
}

export function assertOwnerVerificationSignature(
  authority: OwnerVerificationAuthority,
  envelope: OwnerVerificationEnvelope,
) {
  const deployment = deployments.get(authority);
  const a = envelope?.authorization;
  if (!deployment || a?.version !== version || a.purpose !== purpose)
    throw new TypeError('Required owner verification purpose or trusted deployment is missing.');
  const [corpus, scope, evaluator] = deployment.scope;
  const registered = deployment.keys.get(a.key_id);
  if (
    a.corpus_id !== corpus ||
    a.publication_scope !== scope ||
    a.evaluator_revision !== evaluator ||
    a.owner !== registered?.owner ||
    !registered ||
    deployment.heads.get(a.component_id) !== passportDigest(a)
  )
    throw new TypeError(
      'Owner authorization does not match the trusted key, target or current head.',
    );
  const encoded = envelope.signature;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(encoded))
    throw new TypeError('Canonical Ed25519 signature encoding required.');
  const signature = Buffer.from(encoded, 'base64url');
  if (
    signature.toString('base64url') !== encoded ||
    !verify(null, ownerVerificationSigningBytes(a), registered.key, signature)
  )
    throw new TypeError('Owner verification signature is invalid.');
}

export function assertAuthenticatedCanonicalRecord(
  authority: OwnerVerificationAuthority,
  record: RecordObject,
  envelope: OwnerVerificationEnvelope,
) {
  assertOwnerVerificationSignature(authority, envelope);
  if (!hasCurrentCanonicalVerification(record))
    throw new TypeError('Canonical record does not carry current verification.');
  const history = record.engineering_verification_history as unknown[];
  const event = history.at(-1) as LegacyCanonicalVerificationEvent;
  const original = { ...record };
  delete original.verification_status;
  delete original.engineering_verification_history;
  if (event.policy_version !== LEGACY_VERIFICATION_REVISION)
    throw new TypeError('A structural-only verification cannot authorize this deployment.');
  const status = event.origin.approval.binding.prior_status;
  if (status !== null) original.verification_status = status;
  if (history.length > 1) original.engineering_verification_history = history.slice(0, -1);
  const expected = prepareOwnerVerificationAuthorization(original, event, envelope.authorization);
  if (serializePassportValue(expected) !== serializePassportValue(envelope.authorization))
    throw new TypeError('Owner authorization does not reproduce from exact canonical state.');
  return event;
}
