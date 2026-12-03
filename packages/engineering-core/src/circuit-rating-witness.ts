import type { ComponentLibraryRecord } from './component-library.js';

/** Bounded electrical coordination at an explicitly hypothetical installed point.
 * This is not a cable ampacity table, trip-curve/selectivity proof, bonding design
 * or installation certification. The caller owns the fault-current and conductor
 * budget assumptions; the exact protective device owns its published ratings. */
export interface CircuitRatingWitness {
  version: 'circuit-rating-witness.v1';
  protective_instance_id: string;
  relationship_id: string;
  protection_id: string;
  domain: 'dc' | 'ac';
  prospective_fault_a: number;
  conductor_ampacity_a: number;
  conductor_voltage_rating_v: number;
  loop_resistance_ohm: number;
  maximum_drop_v: number;
  assumption_id: string;
  rationale: string;
}

export function evaluateCircuitRatingWitness(
  witness: CircuitRatingWitness | undefined,
  voltage: number | undefined,
  loadCurrent: number | undefined,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly ComponentLibraryRecord[],
) {
  if (
    witness &&
    (witness.version !== 'circuit-rating-witness.v1' ||
      [
        witness.prospective_fault_a,
        witness.conductor_ampacity_a,
        witness.conductor_voltage_rating_v,
      ].some((n) => !Number.isFinite(n) || n <= 0) ||
      [witness.loop_resistance_ohm, witness.maximum_drop_v].some(
        (n) => !Number.isFinite(n) || n < 0,
      ))
  )
    throw new TypeError('Invalid explicit circuit rating budgets');
  const record = catalog.find(
    (r) => r.id === instances.find((i) => i.id === witness?.protective_instance_id)?.component_id,
  );
  const relationship = record?.conductive_relationships?.find(
    (r) => r.id === witness?.relationship_id,
  );
  const protection = record?.protection?.instances.find(
    (p) =>
      p.id === witness?.protection_id &&
      p.function === 'overcurrent' &&
      p.application === 'external_circuit' &&
      p.target?.kind === 'conductive_relationship' &&
      p.target.id === relationship?.id,
  );
  const interruption = relationship?.interruption_capabilities?.find(
    (p) => p.kind === 'fault_current_interrupting' && p.domain === witness?.domain,
  );
  // Conditional ratings need a qualified condition consumer; their mere maximum
  // is not an unconditional protective rating. Missing evidence stays unknown.
  const carry = relationship?.constraints?.find(
    (p) =>
      p.kind === 'continuous_rating' &&
      p.quantity === 'current' &&
      p.unit === 'A' &&
      p.domain === witness?.domain &&
      !p.conditions?.length,
  );
  const maximum = (v: unknown) =>
    typeof v === 'number'
      ? v
      : v && typeof v === 'object' && 'max' in v && typeof v.max === 'number'
        ? v.max
        : undefined;
  const current = carry?.value ?? carry?.range?.max;
  const interruptCurrent = maximum(interruption?.current),
    interruptVoltage = maximum(interruption?.voltage);
  const facts = record?.engineering_profile?.source_specification?.facts.map((f) => f.id) ?? [];
  const complete =
    witness &&
    record &&
    protection &&
    interruption &&
    current !== undefined &&
    interruptCurrent !== undefined &&
    interruptVoltage !== undefined &&
    voltage !== undefined &&
    loadCurrent !== undefined &&
    witness.assumption_id.trim() &&
    witness.rationale.trim();
  const supported = complete
    ? loadCurrent <= current &&
      current <= witness.conductor_ampacity_a &&
      voltage <= witness.conductor_voltage_rating_v &&
      voltage <= interruptVoltage &&
      witness.prospective_fault_a >= loadCurrent &&
      witness.prospective_fault_a <= interruptCurrent &&
      loadCurrent * witness.loop_resistance_ohm <= witness.maximum_drop_v
    : undefined;
  return {
    supported,
    fact_ids: facts,
    inputs: {
      witness: witness ?? null,
      voltage_v: voltage ?? null,
      load_current_a: loadCurrent ?? null,
      protective_current_a: current ?? null,
      interrupt_current_a: interruptCurrent ?? null,
      interrupt_voltage_v: interruptVoltage ?? null,
    },
    reason:
      'Exact external overcurrent target and fault-interruption ratings coordinate with explicit installed conductor/current/voltage/drop assumptions; ordinary contacts cannot substitute',
  };
}
