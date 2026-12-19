import type { ComponentLibraryRecord } from './component-library.js';
import type { InterruptingApplication, InstalledCircuitWitness } from './installed-circuit.js';
import { protectionPublicationObservations } from './authored-protection.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';
import type { SourceGroundedFact } from './source-grounded-draft.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';

export const upstreamProtectionBasis = 'distribution-upstream-protection.v1';

const ceiling = 'upstream_protection_max';
const recommendation = 'upstream_protection_recommended';
const isFeederProperty = ({ quantity }: SourceGroundedFact) =>
  quantity === ceiling || quantity === recommendation;

export function feederPublicationFacts(record: ComponentLibraryRecord | undefined) {
  return record?.engineering_profile?.source_specification?.facts.filter(isFeederProperty) ?? [];
}

/** Only requests with an exact feeder and a retained upstream assertion need
 * the new decision. Reconstruction evaluates the basis stored in the request. */
export function currentUpstreamProtectionInput(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
): WholeSystemEvaluationInput {
  const { installation, power_topology: topology } = input.architecture;
  if (topology.upstream_protection_basis) return input;
  const instances = new Map(
    installation.component_instances?.map(({ id, component_id }) => [id, component_id]),
  );
  const needed = topology.installed_circuits?.some(({ sizing }) => {
    const endpoint = sizing?.feeder?.distribution_endpoint_id;
    const binding = topology.bindings.find(({ id }) => id === endpoint);
    return (
      binding &&
      feederPublicationFacts(catalog.find(({ id }) => id === instances.get(binding.instance_id)))
        .length > 0
    );
  });
  return needed
    ? {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: { ...topology, upstream_protection_basis: upstreamProtectionBasis },
        },
      }
    : input;
}

function feederProductCondition(fact: SourceGroundedFact, circuit: InstalledCircuitWitness) {
  return fact.conditions.map(({ key, unit, value }) => {
    const ambient = circuit.ambient_c;
    const covered =
      key === 'function_scope' && unit === 'text'
        ? value === 'distribution'
        : key === 'ambient_max_c' && unit === 'degC' && typeof value === 'number'
          ? ambient === undefined
            ? undefined
            : ambient <= value
          : key === 'ambient_temperature_c' && unit === 'degC'
            ? contains(value, ambient, ambient)
            : key === 'input_voltage_v' && unit === 'V'
              ? contains(value, circuit.working_voltage_v.min, circuit.working_voltage_v.max)
              : undefined;
    return {
      key,
      unit,
      published: value,
      status: covered === true ? 'covered' : covered === false ? 'outside_scope' : 'unconfirmed',
    };
  });
}

function contains(value: SourceGroundedFact['normalized']['value'], min?: number, max?: number) {
  if (min === undefined || max === undefined) return;
  if (typeof value === 'number') return value === min && value === max;
  if (typeof value === 'object' && 'min' in value) return value.min <= min && max <= value.max;
}

export function evaluateUpstreamProtection(
  facts: readonly SourceGroundedFact[],
  circuit: InstalledCircuitWitness,
  domain: 'ac' | 'dc',
  nominal: number | undefined,
) {
  const published = facts.filter(
    (fact) =>
      fact.electrical_domain === domain &&
      fact.direction === 'input' &&
      (fact.mode === 'distribution' || fact.mode === 'all'),
  );
  const rows = published.map((fact) => ({
    fact_id: fact.id,
    kind: fact.quantity === ceiling ? 'mandatory' : 'recommended',
    value_a: fact.normalized.value,
    conditions: feederProductCondition(fact, circuit),
    qualified: qualifyEngineeringProperty(fact, 'functional-v1').typed,
  }));
  const applies = (row: (typeof rows)[number]) =>
    row.qualified &&
    typeof row.value_a === 'number' &&
    row.value_a > 0 &&
    row.conditions.every(({ status }) => status === 'covered');
  const hard = rows.filter(({ kind }) => kind === 'mandatory');
  const applicable = hard.filter(applies);
  const values = new Set(applicable.map(({ value_a }) => value_a as number));
  const unresolvedScope = hard.some(
    (row) => !applies(row) && row.conditions.every(({ status }) => status !== 'outside_scope'),
  );
  const maximum = values.size === 1 ? values.values().next().value : undefined;
  const result =
    nominal === undefined || maximum === undefined
      ? undefined
      : nominal > maximum
        ? false
        : unresolvedScope
          ? undefined
          : true;
  return {
    result,
    rows,
    maximum,
    recommendations: rows.filter((row) => row.kind === 'recommended' && applies(row)),
  };
}

/** Nameplate is independent of sustained current and fault application. A
 * legacy row with continuous current alone cannot satisfy a nameplate ceiling. */
export function exactFeederProtectorNameplate(
  record: ComponentLibraryRecord,
  rows: readonly InterruptingApplication[],
  domain: 'dc' | 'ac',
) {
  const facts = [domain, 'none' as const].flatMap((basis) =>
    protectionPublicationObservations(record, 'protection.nominal_current', basis, []),
  );
  const values = new Set(
    [
      ...rows.map(({ nominal_a }) => nominal_a),
      ...facts.map(({ normalized }) => normalized.value),
    ].filter((value): value is number => typeof value === 'number' && value > 0),
  );
  return {
    nominal: values.size === 1 ? values.values().next().value : undefined,
    facts,
  };
}
