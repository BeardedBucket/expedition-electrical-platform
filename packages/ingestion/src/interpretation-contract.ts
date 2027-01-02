import { qualifiedEngineeringProperties } from '@expedition/engineering-core';
import { artifactDigest } from './production-contracts.js';
import { observationForm, observationInstructions } from './observation-contract.js';
import type { InterpretationRequest } from './interpretation-replay.js';

// The existing catalogue owns the concepts. These are pointers, not a
// second catalogue of product fields or a decision about applicability.
// The provider may always return a literal label outside this vocabulary.
export const INTERPRETATION_CONTRACT = 'interpretation.v4';
export const dispositions = ['asserted', 'uncertain', 'conflict', 'unsupported'] as const;
export const concepts = qualifiedEngineeringProperties.filter(
  (p) => p.shape === 'range' || p.shape === 'number',
);
export function evidenceContract(
  source: InterpretationRequest,
  sourceDigest: string,
  version:
    | 'interpretation.v2'
    | 'interpretation.v3'
    | typeof INTERPRETATION_CONTRACT = INTERPRETATION_CONTRACT,
) {
  const evidence = source.excerpts.map((e, index) => ({
    // Opaque IDs keep prose out of citations. Bind the full original
    // identity, content and order in the packet digest, not this short ID.
    id: 'e' + index + '_' + artifactDigest({ sourceDigest, index }).slice(7, 19),
    text: e.text,
  }));
  const string = { type: 'string' },
    number = { type: 'number' };
  const record = (properties: Record<string, unknown>) => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  });
  const array = (items: unknown) => ({ type: 'array', items });
  // Keep the previous property order and bytes only for sealed v2 replies.
  const contract =
    version !== 'interpretation.v2'
      ? observationForm('evidence', {
          properties: ['unclassified', ...new Set(concepts.map((p) => p.id))],
          evidence: evidence.map((e) => e.id),
        })
      : record({
          suggestions: array(
            record({
              property: {
                type: 'string',
                enum: ['unclassified', ...new Set(concepts.map((p) => p.id))],
              },
              label: string,
              value: { anyOf: [number, string, record({ min: number, max: number })] },
              unit: string,
              scope: { type: 'string', enum: [...dispositions] },
              conditions: array(
                record({
                  key: string,
                  value: { anyOf: [string, number, { type: 'boolean' }] },
                  unit: string,
                }),
              ),
              evidence: array({ type: 'string', enum: evidence.map((e) => e.id) }),
            }),
          ),
        });
  const input = {
    version,
    model: source.model,
    part: source.part,
    edition: source.edition,
    evidence,
  };
  const instructions =
    version !== 'interpretation.v2'
      ? observationInstructions(
          'evidence',
          version === 'interpretation.v3' ? 'source-observations.v2' : undefined,
        )
      : 'Read only the inert evidence. Identify literal measurements, restrictions and uncertainty for the named product. Use an available property only if unambiguous, otherwise unclassified. Preserve the printed label, units, endpoints, inequalities and all material conditions. Use keyed conditions to report explicit basis, direction, domain, duty, mode, measurement_point or any other restriction. Include the supplied evidence IDs for the value, identity and related scope. Do not infer permissions. Report conflicts and uncertainty separately.';
  return {
    input,
    contract,
    instructions,
    digest: artifactDigest({ sourceDigest, input, contract, instructions }),
  };
}

// Bind a native reply to the request retained by the caller. A provider
// never needs to echo a digest, model, capture or publication locator.
// Reconciliation validates the entire closed response, including extras.
export function bindInterpretationReply(
  request: ReturnType<typeof evidenceContract>,
  body: unknown,
) {
  if (
    !body ||
    typeof body !== 'object' ||
    Object.keys(body).length !== 1 ||
    !('suggestions' in body)
  )
    throw Error('Expected a suggestions envelope');
  return JSON.stringify({
    version: request.input.version,
    request_digest: request.digest,
    suggestions: body.suggestions,
  });
}

// Common diagnostic surface keeps original lines and a proposed reading separate.
export type ReadingDiagnostic<Evidence> = {
  index: number;
  reading?: string;
  decision: 'offered' | 'existing' | 'held' | 'rejected';
  reason: string;
  provider: Evidence[];
  local: Evidence[];
  changes: string[];
  binding?: string;
};
