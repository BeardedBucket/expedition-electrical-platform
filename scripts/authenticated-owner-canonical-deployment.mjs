import { isAbsolute } from 'node:path';
import { parse } from 'yaml';
import { readExactVerificationFile } from '../packages/ingestion/dist/index.js';
import {
  createOwnerVerificationAuthority,
  prepareOwnerVerificationAuthorization,
  ownerVerificationSigningBytes,
} from '../packages/engineering-core/dist/owner-verification-authority.js';
import { serializePassportValue } from '../packages/engineering-core/dist/engineering-passport.js';
import { createAuthenticatedCatalogDeployment } from '../packages/engineering-core/dist/authenticated-catalog-deployment.js';
import { createAuthenticatedVerificationPublisher } from '../packages/ingestion-runtime/dist/authenticated-verification-publication.js';

export { ownerVerificationKeyId } from '../packages/engineering-core/dist/owner-verification-authority.js';
export { passportDigest } from '../packages/engineering-core/dist/engineering-passport.js';

/** Run from the trusted private release, on retained owner inputs. There are
 * no key arguments or writes. The operator independently reviews and signs
 * the returned bytes in a separate key-custody environment. */
export async function prepareAuthenticatedOwnerSigningInput({
  originalPath,
  savedPrivatePath,
  approvedOriginalDigest,
  intent,
}) {
  if (
    ![originalPath, savedPrivatePath].every((path) => typeof path === 'string' && isAbsolute(path))
  )
    throw new TypeError('Exact absolute owner input paths are required.');
  const [before, privateResult] = await Promise.all([
    readExactVerificationFile(originalPath),
    readExactVerificationFile(savedPrivatePath),
  ]);
  const original = parse(before.bytes.toString('utf8'));
  const saved = parse(privateResult.bytes.toString('utf8'));
  const prior = original.engineering_verification_history ?? [];
  const event = saved.engineering_verification_history?.at(-1);
  if (
    before.digest !== approvedOriginalDigest ||
    event?.origin?.approval?.binding?.file_digest !== approvedOriginalDigest ||
    serializePassportValue(saved) !==
      serializePassportValue({
        ...original,
        verification_status: 'verified',
        engineering_verification_history: [...prior, event],
      })
  )
    throw new TypeError(
      'The owner-private result differs outside the single intended verification append.',
    );
  const authorization = prepareOwnerVerificationAuthorization(original, event, intent);
  return { authorization, signingBytes: ownerVerificationSigningBytes(authorization) };
}

/** Startup composition for a trusted Node host, not an HTTP/request handler.
 * The absolute trust path and expected digest belong to the inspected, protected
 * release/bootstrap configuration. Never derive either from a request, YAML
 * record, dashboard, detached envelope or writable workspace configuration. */
export async function loadAuthenticatedOwnerCanonicalDeployment(
  path,
  expectedConfigurationDigest,
  projectPolicyAuthority,
) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    !/^sha256:[a-f0-9]{64}$/.test(expectedConfigurationDigest ?? '')
  )
    throw new TypeError('A separately pinned owner deployment configuration is required.');
  const exact = await readExactVerificationFile(path);
  if (exact.digest !== expectedConfigurationDigest)
    throw new TypeError(
      'Trusted owner deployment configuration bytes differ from the startup pin.',
    );
  const config = JSON.parse(exact.bytes.toString('utf8'));
  const authority = createOwnerVerificationAuthority(config.trust);
  const consumer = createAuthenticatedCatalogDeployment(authority, projectPolicyAuthority);
  return Object.freeze({
    consumer,
    ...(config.publication && {
      publisher: createAuthenticatedVerificationPublisher(config.publication, authority),
    }),
  });
}
