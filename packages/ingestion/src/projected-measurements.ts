import { parseContextualMeasurement } from './qualified-values.js';
import { referenceCondition, PV_COMPOSITION_REVISION } from './production-pv-composition.js';
import { artifactDigest } from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

// Some production composers bind a structured proposal directly instead
// of emitting a scalar semantic assertion. Reuse the exact projected
// member and locator. Neither numeric equality nor a profile-level match
// authorizes borrowing another document's value.
export function projectedMeasurements(
  p: Extract<ProductionIngestWorkflowResult, { status: 'review_ready' }>,
) {
  const rows: {
    fact: (typeof p.qualified_facts)[number];
    proposal: string;
    meaning: ConsumerMeaning;
  }[] = [];
  for (const q of p.proposals) {
    if (
      q.disposition !== 'mapped' ||
      q.semantic_assertions?.length ||
      q.fact_refs?.length !== 1 ||
      (!p.bridge.projected_proposal_ids.includes(q.id) &&
        q.target !== 'electrical.input_voltage_range_v')
    )
      continue;
    const ref = q.fact_refs[0]!;
    const fact = p.qualified_facts.find(
      (f) => f.id === ref.reference && artifactDigest(f) === ref.digest,
    );
    if (
      !fact ||
      fact.human_source ||
      !p.qualifications.some((a) =>
        a.facts.some((f) => f.id === fact.id && artifactDigest(f) === ref.digest),
      )
    )
      continue;
    const v = q.proposed_value;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const m = fact.metadata;
    const target = q.target!;
    if (
      target === 'electrical.input_voltage_range_v' &&
      q.qualified_value &&
      'electrical_domain' in q.qualified_value.qualifiers &&
      q.qualified_value.qualifiers.electrical_domain === 'dc' &&
      /^supply voltage:?$/i.test(m.source_label?.trim() ?? '') &&
      !m.conditions?.length &&
      typeof m.raw_value === 'string' &&
      /\d\s*V\s*DC$/i.test(m.raw_value) &&
      !fact.evidence?.some((e) => e.role === 'qualifier') &&
      artifactDigest(
        parseContextualMeasurement(target, m.raw_value, m.source_unit)?.value ?? null,
      ) === artifactDigest(v) &&
      !m.alternative_interpretations?.length &&
      typeof v.min === 'number' &&
      typeof v.max === 'number' &&
      v.min > 0 &&
      v.max > v.min &&
      artifactDigest(q.qualified_value.value) === artifactDigest(v)
    ) {
      rows.push({
        fact,
        proposal: q.id,
        meaning: {
          target,
          quantity: 'input_voltage_range',
          value: { min: v.min, max: v.max },
          unit: 'V',
          basis: 'operating',
          mode: 'supply',
          direction: 'input',
          domain: 'dc',
          conditions: [],
          review: 'dc_supply',
        },
      });
    }
    if (
      q.provenance.rule_version !== PV_COMPOSITION_REVISION ||
      target !== 'engineering_profile' ||
      typeof v.value !== 'number' ||
      v.value <= 0
    )
      continue;
    const reference =
      fact.evidence?.flatMap((e) =>
        e.role === 'qualifier' && e.text ? (referenceCondition(e.text) ?? []) : [],
      ) ?? [];
    const point = reference[0];
    if (
      !point ||
      !v.reference ||
      reference.length !== 1 ||
      artifactDigest(point) !== artifactDigest(v.reference)
    )
      continue;
    for (const [key, quantity, unit] of [
      ['voc_v', 'pv_voc', 'V'],
      ['vmp_v', 'pv_vmp', 'V'],
      ['isc_a', 'pv_isc', 'A'],
      ['imp_a', 'pv_imp', 'A'],
      ['pmax_w', 'pv_pmax', 'W'],
    ] as const) {
      if (v.key !== key || v.unit !== unit) continue;
      rows.push({
        fact,
        proposal: q.id,
        meaning: {
          target,
          quantity,
          unit,
          value: v.value,
          basis: 'measurement',
          mode: 'pv_reference',
          direction: 'output',
          domain: 'dc',
          review: 'pv_reference',
          conditions: [
            { key: 'module_temperature_c', value: point.cell_c, unit: 'degC' },
            { key: 'irradiance_w_m2', value: point.irradiance_w_m2, unit: 'W/m2' },
            { key: 'spectrum', value: point.spectrum, unit: 'text' },
          ],
        },
      });
    }
  }
  return rows;
}
