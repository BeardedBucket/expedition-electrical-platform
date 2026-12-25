import { sourcePropertyContract } from '@expedition/engineering-core';
import { SUPPLY_SCHEDULE } from './printed-supply.js';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';
import type { PreparedConsumerGroup } from './prepared-consumer-review.js';
import type { compileEngineeringEvidence } from './production-engineering-ratings.js';
import {
  preparedPublicationEvidence,
  publicationRestrictionFor,
} from './publication-resolution.js';

// The index is a join over one immutable preparation, not a second canonical
// component. Evidence survives even if every proposal is withheld. Scope is
// keyed by capture, extraction and acquisition, never by a value or a URL.
function scopeQuestion(
  target: string,
  supply: boolean,
  qualifiers: {
    direction?: string;
    electrical_domain?: string;
    duration?: string;
    rating_basis?: string;
    measurement_basis?: string;
  },
) {
  if (supply)
    return qualifiers.electrical_domain === 'dc'
      ? 'Which supply variant and exact DC input own this interval?'
      : 'Which supply input, domain and duty own this printed point?';
  if (qualifiers.measurement_basis === 'rms')
    return 'Which RMS measurement window, trip conditions and recovery apply? Do not use this as continuous current.';
  if (qualifiers.duration)
    return 'Which start condition, maximum duration and recovery apply to this timed limit?';
  if (target === 'electrical.input_voltage_v')
    return 'Which variant and input own this operating range? Keep rated load, test voltage and input derating conditions separate.';
  if (target === 'electrical.nominal_voltage_v')
    return 'Which battery configuration owns this nominal voltage at the declared test temperature?';
  if (target === 'battery.nominal_capacity_ah' || target === 'battery.nominal_energy_wh')
    return 'Which published test rate, temperature and cutoff apply? This point cannot establish usable storage.';
  if (target === 'electrical.charge_current_a' || target === 'electrical.discharge_current_a')
    return 'Where is the declared temperature measured? Confirm the battery direction, duty and permissible operating conditions separately from BMS permission.';
  if (target === 'thermal.operating_temperature_range_c')
    return 'Which temperature point and load range apply before and after the published derating onset?';
  if (qualifiers.direction === 'output')
    return qualifiers.rating_basis === 'rated'
      ? 'Which output, input test point, load and derating envelope own this nameplate? Continuous duty needs separate evidence.'
      : 'Which output, temperature point and configured limit apply to the published maximum?';
  return;
}

export function evidenceIndex(
  p: ProductionIngestWorkflowResult,
  interfaces: ProductInterfaceScope[],
  compiled: ReturnType<typeof compileEngineeringEvidence>,
  groups: PreparedConsumerGroup[],
) {
  const publications = preparedPublicationEvidence(p);
  const ready = p.status === 'review_ready' ? p : undefined;
  const proposed = ready?.proposals ?? [];
  const projected = new Set(ready?.bridge.projected_proposal_ids);
  const diagnostics = new Map(ready?.bridge.non_projected.map((d) => [d.proposal_id, d.reason]));
  const observations = p.qualified_facts.map((f) => {
    const digest = artifactDigest(f);
    const capture = f.source_capture.digest;
    const document = f.document_extraction?.digest;
    const acquisition = f.source_acquisition?.digest;
    const publication = publications.find(
      (o) =>
        o.capture_digest === capture &&
        o.extraction_digest === document &&
        o.acquisition_digest === acquisition,
    );
    const restrictions = publication ? publicationRestrictionFor(f, publication) : [];
    const evidence = (f.evidence ?? []).flatMap((e) =>
      e.locator?.path && e.text ? [{ text: e.text, locator: e.locator.path, role: e.role }] : [],
    );
    const matches = proposed.filter((q) =>
      q.fact_refs?.some((ref) => ref.reference === f.id && ref.digest === digest),
    );
    const interpretations = matches.map((q) => {
      const normalized = q.semantic_assertions?.find(
        (a) => a.source_fact_id === f.id && a.source_fact_digest === digest,
      );
      const interpretation = compiled.interpretations.find(
        (i) => i.fact_id === f.id && i.proposal_id === q.id,
      );
      const meaning = interpretation?.meaning;
      const contract = meaning && sourcePropertyContract(meaning.quantity, meaning.unit);
      const row = compiled.ratings.find((r) => r.id === f.id && r.proposal_id === q.id);
      const group = row && groups.find((g) => g.ratings.some((r) => r.id === f.id));
      const value = group?.ratings.find((r) => r.id === f.id);
      const required = value?.requires_port;
      const missingPort =
        required && !group?.ports.some((port) => port.id === required) ? required : undefined;
      const diagnostic = diagnostics.get(q.id);
      // Independent gates let a reviewer distinguish missing authority, a
      // source-only expression, an unsupported target and a missing endpoint.
      // Do not collapse these to one priority-ordered rejection.
      const holds = [
        ...(q.disposition !== 'mapped'
          ? [
              {
                stage: 'interpretation',
                reason:
                  normalized?.review_required_reasons.join(' ') ||
                  f.metadata.alternative_interpretations?.join(' ') ||
                  (f.metadata.applicability.kind === 'unresolved' &&
                    f.metadata.applicability.reason) ||
                  (q.target.startsWith('source_label:')
                    ? 'The source preserves “' +
                      f.metadata.source_label +
                      '”. No supported engineering field and basis are established for this expression.'
                    : q.provenance.rationale || q.disposition),
              },
            ]
          : []),
        ...(publication?.issue ? [{ stage: 'publication', reason: publication.issue }] : []),
        ...restrictions.map((w) => ({ stage: 'restriction', reason: w.locator + ' ' + w.text })),
        ...(diagnostic ? [{ stage: 'candidate', reason: diagnostic }] : []),
        ...(meaning?.review === 'schedule_observation'
          ? [{ stage: 'consumer', reason: interpretation!.question! }]
          : []),
        ...(!meaning && normalized
          ? [
              {
                stage: 'consumer',
                reason:
                  'No condition-preserving authored binding for ' +
                  normalized.target +
                  ' at this basis. Keep the normalized observation.',
              },
            ]
          : []),
        ...(row && !group
          ? [
              {
                stage: 'role',
                reason:
                  'Identify the supported function in this publication before composing a role.',
              },
            ]
          : []),
        ...(missingPort
          ? [
              {
                stage: 'interface',
                reason: 'Identify ' + missingPort + ' independently to apply this rating.',
              },
            ]
          : []),
        ...(group?.retention_hold ? [{ stage: 'retention', reason: group.retention_hold }] : []),
      ];
      return {
        proposal_id: q.id,
        disposition: q.disposition,
        target: q.target,
        projected: projected.has(q.id),
        normalized: normalized
          ? {
              value: normalized.normalized_value,
              unit: normalized.normalized_unit,
              qualifiers: normalized.qualifiers,
              rule: normalized.rule.id,
            }
          : undefined,
        rule: q.provenance,
        alternatives: q.alternatives,
        meaning,
        property: contract?.id,
        question: interpretation?.question,
        prepared_group: group?.id,
        required_port: required,
        missing_port: missingPort,
        holds,
      };
    });
    return {
      fact_id: f.id,
      digest,
      capture,
      document,
      acquisition,
      identity: f.metadata.applicability,
      content_digest:
        publication?.content_digest ??
        p.captures.find((c) => artifactDigest(c) === capture)?.content_digest,
      edition: publication?.edition,
      source: f.metadata,
      qualifier: f.qualifier_version,
      state: f.qualification_state,
      evidence,
      interpretations,
    };
  });
  const pending_meanings = observations.flatMap((o) =>
    o.interpretations.flatMap((i) => {
      const identityQuestion =
        o.identity.kind === 'unresolved' && i.disposition === 'unresolved'
          ? o.identity.reason
          : undefined;
      // An unresolved printed designation can also own an untyped literal.
      // Show it with the actual restriction and units intact. Never give a
      // bare number or a label-only proposal the form of a normalized rating.
      const a =
        i.normalized ??
        (identityQuestion &&
        typeof o.source.raw_value === 'string' &&
        o.evidence.some((e) => e.role === 'value')
          ? {
              qualifiers: { source_conditions: o.source.conditions } as NonNullable<
                typeof i.normalized
              >['qualifiers'],
              value: o.source.raw_value,
              unit: '',
              rule: 'retained_literal',
            }
          : undefined);
      if (i.prepared_group || !a || (i.disposition !== 'mapped' && !identityQuestion)) return [];
      const question =
        identityQuestion ??
        (i.meaning?.review === 'schedule_observation' ? undefined : i.question) ??
        scopeQuestion(i.target, o.qualifier === SUPPLY_SCHEDULE, a.qualifiers) ??
        i.question;
      return [
        {
          id: i.proposal_id,
          model: p.intake.product_model,
          fact: o.fact_id,
          capture: o.capture,
          label: o.source.source_label,
          literal: o.source.raw_value,
          qualifiers: a.qualifiers,
          target: i.target,
          value: a.value,
          unit: a.unit,
          rule: a.rule,
          projected: i.projected,
          ...(question ? { question } : {}),
          reason:
            i.holds.find((h) => h.stage === 'publication' || h.stage === 'restriction')?.reason ??
            i.holds.find((h) => h.stage === 'interpretation')?.reason ??
            i.holds.find((h) => h.stage === 'candidate')?.reason ??
            i.holds[0]?.reason ??
            'Review the source and its consumer scope.',
          evidence: o.evidence,
        },
      ];
    }),
  );
  return {
    version: 'product-evidence.v1' as const,
    authority: 'provisional' as const,
    revision: ready?.preparation_revision,
    identity: {
      manufacturer: p.intake.manufacturer,
      model: p.intake.product_model,
      order_code: p.intake.manufacturer_part_number,
    },
    stage:
      p.status === 'preparation_failed'
        ? p.reason
        : groups.some((group) => group.function_only) && !observations.length
          ? 'declared_function'
          : !observations.length
            ? 'no_qualified_observations'
            : 'observations',
    publications,
    interfaces,
    observations,
    pending_meanings,
  };
}
