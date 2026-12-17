import { passportDigest, serializePassportValue } from './portable-json.js';
import {
  type EngineeringEnvelopeInput,
  type EngineeringEnvelopeResult,
} from './engineering-envelope.js';
import { evaluatePublishedEngineeringEnvelope } from './engineering-envelope-authority.js';
import { evaluateEngineeringEnvelope as evaluateV1 } from './engineering-envelope-v1.js';
import type {
  EngineeringEnvelopeInput as LegacyInput,
  EngineeringEnvelopeResult as LegacyResult,
} from './engineering-envelope-v1.js';

interface PortableEnvelopeContent {
  input: EngineeringEnvelopeInput;
  result: EngineeringEnvelopeResult;
  digest: string;
}
export interface PortableEngineeringEnvelopeV2 extends PortableEnvelopeContent {
  schema_version: 'portable-engineering-envelope.v2';
}
export interface PortableEngineeringEnvelopeV3 extends PortableEnvelopeContent {
  schema_version: 'portable-engineering-envelope.v3';
}
export type PortableEngineeringEnvelope =
  | PortableEngineeringEnvelopeV2
  | PortableEngineeringEnvelopeV3
  | {
      schema_version: 'portable-engineering-envelope.v1';
      input: LegacyInput;
      result: LegacyResult;
      digest: string;
    };
/** Caller input and result are owned snapshots; exact versions, evidence and
 * assumptions all participate. A digest proves content identity, not approval. */
export function buildPortableEngineeringEnvelope(
  raw: EngineeringEnvelopeInput,
): PortableEngineeringEnvelopeV2 | PortableEngineeringEnvelopeV3 {
  const result = evaluatePublishedEngineeringEnvelope(raw);
  const input = JSON.parse(JSON.stringify(raw)) as EngineeringEnvelopeInput;
  const content = {
    schema_version:
      input.schema_version === 'engineering-envelope-input.v2'
        ? ('portable-engineering-envelope.v3' as const)
        : ('portable-engineering-envelope.v2' as const),
    input,
    result,
  };
  return { ...content, digest: passportDigest(content) };
}

export function replayEngineeringEnvelope(input: unknown): PortableEngineeringEnvelope {
  if (!input || typeof input !== 'object') throw new Error('Invalid portable envelope');
  const p = input as PortableEngineeringEnvelope;
  if (p.schema_version === 'portable-engineering-envelope.v1') {
    const content = {
      schema_version: 'portable-engineering-envelope.v1',
      input: p.input,
      result: evaluateV1(p.input),
    };
    const reproduced = { ...content, digest: passportDigest(content) };
    if (serializePassportValue(reproduced) !== serializePassportValue(input))
      throw new Error('Legacy envelope replay mismatch');
    return reproduced as Extract<
      PortableEngineeringEnvelope,
      { schema_version: 'portable-engineering-envelope.v1' }
    >;
  }
  if (
    p.schema_version !== 'portable-engineering-envelope.v2' &&
    p.schema_version !== 'portable-engineering-envelope.v3'
  )
    throw new Error('Unsupported replay version');
  const expectedInput =
    p.schema_version === 'portable-engineering-envelope.v3'
      ? 'engineering-envelope-input.v2'
      : 'engineering-envelope-input.v1';
  if (p.input?.schema_version !== expectedInput)
    throw new Error('Unsupported replay version for this input');
  const reconstructed = buildPortableEngineeringEnvelope(p.input);
  // Recompute semantics, not just the envelope hash: rehashing forged decisions
  // cannot turn an unresolved result into eligibility. No v1-to-future upgrade.
  if (serializePassportValue(reconstructed) !== serializePassportValue(p))
    throw new Error('Engineering envelope differs from exact supported-version replay');
  return reconstructed;
}
