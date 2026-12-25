import { evaluateFunctionalPortRequirement } from './functional-port-evaluation.js';
import { evaluateBatteryNameplateReference } from './battery-nameplate-reference.js';
import type { ProductSelectionInput } from './product-selection-contracts.js';
import {
  canUseEngineeringPath,
  type EngineeringEvaluationContext,
} from './evaluation-authority.js';
import type {
  ArchitectureCandidate,
  RequiredProductRole,
  RequiredRoleConstraint,
} from './architecture-generation-contracts.js';
import type { ComponentLibraryRecord, ComponentLogicalPort } from './component-library.js';
import { capabilityAllowsPathParticipants } from './component-library.js';
import { passiveDisconnectWitness } from './physical-connections.js';
import type { ExaminedProductEvidence } from './engineering-passport-contracts.js';
import { includesValue, maximum } from './installed-system-context.js';
import { hasContextualPortLimits } from './logical-port-recommendations.js';
import { passportDigest } from './portable-json.js';
import { batteryPureAxisPermission } from './conditional-engineering.js';
import { seriesPortVoltage, usesPureSeriesPortVoltage } from './nominal-domain-semantics.js';
import type {
  CandidateBindingEvaluation,
  GateTruth,
  ProductBindingWitness,
  ProductFeasibility,
  ProductSelectionPolicy,
  SelectionCalculation,
  SelectionGate,
  SelectionReason,
  StorageAssemblyIntent,
} from './product-selection-contracts.js';

export const feasibility = (truths: readonly GateTruth[], upstream = false): ProductFeasibility =>
  truths.includes('NO')
    ? 'BLOCKED'
    : upstream || truths.includes('UNKNOWN')
      ? 'UNRESOLVED'
      : 'ELIGIBLE';

/** The Phase 3 canonical trust rule is record verification, not source presence or confidence.
 * Exact record-level references are retained without inventing field-level attribution.
 */
export const examineSelectionFact = (
  record: ComponentLibraryRecord,
  path: string,
  value: unknown,
  unit?: string,
  evaluationContext?: EngineeringEvaluationContext,
): ExaminedProductEvidence[] => {
  if (value === undefined || value === null) return [];
  const derivation = (record.derived_fields as Record<string, unknown> | undefined)?.[path];
  return [
    {
      id: `evidence:${record.id}:${path}`,
      component_id: record.id,
      record_digest: passportDigest(record),
      path,
      canonical_value: value,
      verification_status: record.verification_status,
      origin: derivation === undefined ? 'canonical_assertion' : 'product_derivation',
      ...(evaluationContext ? { evaluation_provenance: evaluationContext.provenance } : {}),
      engineering_use: canUseEngineeringPath(record, path, evaluationContext)
        ? { state: 'accepted_input' }
        : { state: 'withheld', reason: 'record_not_verified' },
      source_refs: record.source_refs ?? [],
      source_native: { state: 'not_retained_in_canonical_record' },
      normalization: {
        kind: 'canonical_projection',
        value,
        ...(unit === undefined ? {} : { unit }),
      },
      ...(derivation === undefined ? {} : { product_derivation: derivation }),
    },
  ];
};

/** Exhaustive finite witnesses, including a null placeholder only when an interface/path is missing.
 * No category prefilter and no top-N. Bounds reject before extending a Cartesian frontier.
 */
export const enumerateProductWitnesses = (
  role: RequiredProductRole,
  record: ComponentLibraryRecord,
  policy: ProductSelectionPolicy,
): ProductBindingWitness[] => {
  let frontier: ProductBindingWitness[] = [{ interfaces: {}, paths: {} }];
  const extend = (choices: (w: ProductBindingWitness) => ProductBindingWitness[]) => {
    const next: ProductBindingWitness[] = [];
    for (const witness of frontier) {
      const additions = choices(witness);
      if (next.length + additions.length > policy.bounds.max_bindings_per_candidate)
        throw new TypeError(
          'Product binding expansion exceeds policy bound; nothing was truncated.',
        );
      next.push(...additions);
    }
    frontier = next;
  };
  const ids = [
    ...new Set(role.constraints.filter((c) => c.kind === 'interface').map((c) => c.interface_id)),
  ].sort();
  const portIds: (string | null)[] = record.ports?.length
    ? record.ports.map((p) => p.id).sort()
    : [null];
  if (ids.length && portIds.length > policy.bounds.max_bindings_per_candidate)
    throw new TypeError('Product port frontier exceeds policy bound; nothing was truncated.');
  for (const id of ids)
    extend((w) => portIds.map((port) => ({ ...w, interfaces: { ...w.interfaces, [id]: port } })));
  for (const c of [...role.constraints].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (c.kind !== 'directed_power_path') continue;
    extend((w) => {
      const paths = (record.power_paths ?? [])
        .filter(
          (p) =>
            p.from_port === w.interfaces[c.from_interface] &&
            p.to_port === w.interfaces[c.to_interface],
        )
        .map((p) => p.id)
        .sort();
      return (paths.length ? paths : [null]).map((path) => ({
        ...w,
        paths: { ...w.paths, [c.path_id]: path },
      }));
    });
  }
  return frontier;
};

export const evaluateProductWitness = (
  architecture: ArchitectureCandidate,
  role: RequiredProductRole,
  record: ComponentLibraryRecord,
  witness: ProductBindingWitness,
  assembly?: StorageAssemblyIntent,
  evaluationContext?: EngineeringEvaluationContext,
  functionalInput?: ProductSelectionInput['functional_engineering'],
  catalog: readonly ComponentLibraryRecord[] = [record],
  currentSeriesVoltage = true,
  separateRecommendations = false,
  // Construction can inspect identity and direction before authority gates.
  // Never feed these structural tests into eligibility or serialized replay.
  structural?: (constraint: RequiredRoleConstraint, matches: boolean | undefined) => void,
): CandidateBindingEvaluation => {
  const calculations: SelectionCalculation[] = [];
  const accepted = !evaluationContext ? canUseEngineeringPath(record, '', evaluationContext) : true;
  const fact = (path: string, value: unknown, unit?: string) =>
    examineSelectionFact(record, path, value, unit, evaluationContext);
  const result = (
    c: RequiredRoleConstraint,
    evidence: ExaminedProductEvidence[],
    test: boolean | undefined,
    unknownReason: SelectionReason = 'fact_missing',
    negativeReason: SelectionReason = 'engineering_mismatch',
  ): SelectionGate => {
    if (
      [
        'capability',
        'directed_power_path',
        'distinct_interfaces',
        'functional_relationship',
      ].includes(c.kind)
    )
      structural?.(c, test);
    return {
      constraint: c,
      truth:
        !evidence.length ||
        !accepted ||
        evidence.some((e) => e.engineering_use.state !== 'accepted_input') ||
        test === undefined
          ? 'UNKNOWN'
          : test
            ? 'YES'
            : 'NO',
      reason: !evidence.length
        ? unknownReason
        : !accepted || evidence.some((e) => e.engineering_use.state !== 'accepted_input')
          ? 'evidence_not_engineering_authoritative'
          : test === undefined
            ? unknownReason
            : test
              ? 'requirement_supported'
              : negativeReason,
      evidence,
    };
  };
  const functionalGate = (
    c: RequiredRoleConstraint,
    portId: string | undefined,
    quantity: 'voltage' | 'power' | 'frequency',
    actual: number,
  ): SelectionGate | undefined => {
    if (!functionalInput || !portId) return undefined;
    const inventory = functionalInput.instances.filter(
      (i) => i.role_id === role.id && i.component_id === record.id,
    );
    if (inventory.length !== 1) return undefined;
    const proof = evaluateFunctionalPortRequirement(
      functionalInput.context,
      functionalInput.instances,
      catalog,
      inventory[0]!.id,
      portId,
      quantity,
      actual,
      evaluationContext,
    );
    if (!proof) return undefined;
    return {
      functional_proof: {
        check: proof.check,
        use_id: proof.use_id,
        source_fact_ids: proof.source_fact_ids,
      },
      constraint: c,
      truth: proof.status === 'unresolved' ? 'UNKNOWN' : proof.status === 'blocked' ? 'NO' : 'YES',
      reason:
        proof.status === 'unresolved'
          ? 'contextual_rating_unresolved'
          : proof.status === 'blocked'
            ? 'engineering_mismatch'
            : 'requirement_supported',
      evidence: fact(
        'engineering_profile.functional_model',
        record.engineering_profile?.functional_model,
      ),
    };
  };
  const portFor = (id: string): ComponentLogicalPort | undefined =>
    record.ports?.find((p) => p.id === witness.interfaces[id]);
  const series = assembly?.series_count ?? 1;
  const parallel = assembly?.parallel_count ?? 1;
  const calculate = (
    formula: string,
    inputs: Record<string, number>,
    output: number,
    unit: SelectionCalculation['unit'],
    evidence: ExaminedProductEvidence[],
  ) => {
    if (!Number.isFinite(output)) throw new TypeError('Nonfinite assembly calculation.');
    const calculation = { kind: 'derived' as const, formula, inputs, output, unit, evidence };
    if (!calculations.some((c) => c.formula === formula)) calculations.push(calculation);
    return output;
  };
  const energy = () => {
    const energyWh = record.battery?.nominal_energy_wh;
    const voltage = record.electrical?.nominal_voltage_v;
    const ah = record.battery?.nominal_capacity_ah;
    const evidence =
      energyWh == null
        ? [
            ...fact('electrical.nominal_voltage_v', voltage, 'V'),
            ...fact('battery.nominal_capacity_ah', ah, 'Ah'),
          ]
        : fact('battery.nominal_energy_wh', energyWh, 'Wh');
    if (!accepted || evidence.some((e) => e.engineering_use.state !== 'accepted_input'))
      return { value: undefined, evidence };
    let unitEnergy: number | undefined = energyWh ?? undefined;
    if (unitEnergy === undefined && typeof voltage === 'number' && typeof ah === 'number')
      unitEnergy = calculate(
        'unitEnergyWh = unitNominalVoltageV * unitNominalCapacityAh',
        { unitNominalVoltageV: voltage, unitNominalCapacityAh: ah },
        voltage * ah,
        'Wh',
        evidence,
      );
    // Same nominal identities as deriveBatteryBank. Arithmetic is independent of
    // permission; the separate assembly gates establish whether this count is allowed.
    const value =
      unitEnergy === undefined
        ? undefined
        : assembly
          ? calculate(
              'bankEnergyWh = unitEnergyWh * seriesCount * parallelCount',
              { unitEnergyWh: unitEnergy, seriesCount: series, parallelCount: parallel },
              unitEnergy * series * parallel,
              'Wh',
              evidence,
            )
          : unitEnergy;
    return { value, evidence };
  };
  type Evaluators = {
    [K in RequiredRoleConstraint['kind']]: (
      c: Extract<RequiredRoleConstraint, { kind: K }>,
    ) => SelectionGate;
  };
  const evaluators: Evaluators = {
    functional_relationship: (c) => {
      const fn = record.engineering_profile?.functional_model?.functions.find(
        (f) => f.kind === c.function_kind,
      );
      if (!fn && c.function_kind === 'disconnect') {
        const passive = passiveDisconnectWitness(
          record,
          witness.interfaces.input,
          witness.interfaces.output,
        );
        if (passive)
          return result(
            c,
            [
              ...fact('physical_connection_model', record.physical_connection_model),
              ...fact('conductive_relationships', record.conductive_relationships),
              ...fact('switching', record.switching),
            ],
            true,
            'binding_unresolved',
          );
      }
      return result(
        c,
        fact('engineering_profile.functional_model', record.engineering_profile?.functional_model),
        fn ? true : undefined,
        'binding_unresolved',
      );
    },
    capability: (c) => {
      const linked = role.constraints.filter(
        (p): p is Extract<RequiredRoleConstraint, { kind: 'directed_power_path' }> =>
          p.kind === 'directed_power_path' && p.capability === c.capability,
      );
      const pathIds = linked.map((p) => witness.paths[p.path_id]);
      const capabilityIds =
        record.power_paths?.filter((p) => pathIds.includes(p.id)).map((p) => p.capability_id) ?? [];
      const positive = record.capabilities?.find(
        (p) => p.type === c.capability && (!linked.length || capabilityIds.includes(p.id)),
      );
      const negative = record.unsupported_capabilities?.includes(c.capability);
      const evidence = positive
        ? fact(`capabilities.${positive.id}`, positive)
        : negative
          ? fact('unsupported_capabilities', record.unsupported_capabilities)
          : [];
      if (positive && c.capability === 'energy_storage') {
        const ports = Object.values(witness.interfaces);
        return result(
          c,
          evidence,
          positive.port_ids === undefined || ports.some((p) => p === null)
            ? undefined
            : ports.every((p) => positive.port_ids!.includes(p!)),
          'binding_unresolved',
        );
      }
      return result(
        c,
        evidence,
        positive ? true : negative ? false : undefined,
        linked.length ? 'binding_unresolved' : 'fact_missing',
        'explicit_negative_capability',
      );
    },
    interface: (c) => {
      const port = portFor(c.interface_id);
      const domain = architecture.topology.domains.find((d) => d.id === c.domain_id)!;
      const upstreamUnknown =
        domain.nominal_voltage_v === undefined ||
        (domain.kind === 'ac' && domain.frequency_hz === undefined);
      const matches =
        port === undefined
          ? undefined
          : port.domain === (domain.kind === 'ac' ? 'ac' : 'dc') &&
            (port.direction === 'bidirectional' || port.direction === c.direction);
      structural?.(c, matches);
      // A missing design point does not eliminate its mandatory domain requirement.
      // Preserve known direction/type contradictions while withholding a domain YES.
      return result(
        c,
        fact(`ports.${port?.id ?? 'missing'}`, port),
        matches === false ? false : upstreamUnknown ? undefined : matches,
        upstreamUnknown ? 'upstream_requirement_unresolved' : 'binding_unresolved',
      );
    },
    nominal_voltage: (c) => {
      const port = portFor(c.interface_id);
      const conditional = record.conditional_engineering;
      if (conditional?.kind === 'pv_voltage' && port?.id === conditional.battery_port_id) {
        return result(
          c,
          fact('conditional_engineering', conditional),
          conditional.nominal_power.some((row) => row.battery_class_v === c.voltage_v),
          'engineering_mismatch',
        );
      }
      const permission = record.battery?.pure_axis_permissions;
      if (
        currentSeriesVoltage &&
        role.function === 'storage' &&
        series > 1 &&
        usesPureSeriesPortVoltage(record)
      ) {
        const nominal = record.electrical?.nominal_voltage_v;
        const memberVoltage = port?.voltage_v;
        const portEvidence = fact(`ports.${port?.id ?? 'missing'}.voltage_v`, memberVoltage, 'V');
        const nominalEvidence = fact('electrical.nominal_voltage_v', nominal, 'V');
        const evidence = [
          ...portEvidence,
          ...nominalEvidence,
          ...fact('battery.pure_axis_permissions', permission),
        ];
        if (
          !accepted ||
          evidence.some((row) => row.engineering_use.state !== 'accepted_input') ||
          !permission ||
          batteryPureAxisPermission(permission, series, parallel).status !== 'satisfied' ||
          port?.domain !== 'dc' ||
          hasContextualPortLimits(port, separateRecommendations) ||
          typeof nominal !== 'number' ||
          memberVoltage == null
        )
          return result(
            c,
            evidence,
            undefined,
            hasContextualPortLimits(port, separateRecommendations)
              ? 'contextual_rating_unresolved'
              : 'fact_missing',
          );
        const bankVoltage = seriesPortVoltage(memberVoltage, series)!;
        calculate(
          'bankNominalVoltageV = unitNominalVoltageV * seriesCount',
          { unitNominalVoltageV: nominal, seriesCount: series },
          nominal * series,
          'V',
          nominalEvidence,
        );
        if (typeof bankVoltage === 'number' && typeof memberVoltage === 'number') {
          calculate(
            'bankPortVoltageV = unitPortVoltageV * seriesCount',
            { unitPortVoltageV: memberVoltage, seriesCount: series },
            bankVoltage,
            'V',
            evidence,
          );
        } else if (typeof bankVoltage !== 'number' && typeof memberVoltage !== 'number') {
          calculate(
            'bankPortMinV = unitPortMinV * seriesCount',
            { unitPortMinV: memberVoltage.min, seriesCount: series },
            bankVoltage.min,
            'V',
            evidence,
          );
          calculate(
            'bankPortMaxV = unitPortMaxV * seriesCount',
            { unitPortMaxV: memberVoltage.max, seriesCount: series },
            bankVoltage.max,
            'V',
            evidence,
          );
        }
        return result(
          c,
          evidence,
          includesValue(memberVoltage, nominal) === true &&
            includesValue(bankVoltage, c.voltage_v) === true,
        );
      }
      if (port?.voltage_v === undefined) {
        const gate = functionalGate(c, port?.id, 'voltage', c.voltage_v);
        if (gate) return gate;
      }
      const evidence = fact(`ports.${port?.id ?? 'missing'}.voltage_v`, port?.voltage_v, 'V');
      const contextual = hasContextualPortLimits(port, separateRecommendations);
      let voltage = port?.voltage_v;
      if (assembly && accepted && typeof voltage === 'number')
        voltage = calculate(
          'bankPortVoltageV = unitPortVoltageV * seriesCount',
          { unitPortVoltageV: voltage, seriesCount: series },
          voltage * series,
          'V',
          evidence,
        );
      return result(
        c,
        evidence,
        contextual ? undefined : includesValue(voltage, c.voltage_v),
        contextual ? 'contextual_rating_unresolved' : 'fact_missing',
      );
    },
    ac_frequency: (c) => {
      const port = portFor(c.interface_id);
      const contextual = hasContextualPortLimits(port, separateRecommendations);
      if (port?.frequency_hz === undefined) {
        const gate = functionalGate(c, port?.id, 'frequency', c.frequency_hz);
        if (gate) return gate;
      }
      return result(
        c,
        fact(`ports.${port?.id ?? 'missing'}.frequency_hz`, port?.frequency_hz, 'Hz'),
        contextual ? undefined : includesValue(port?.frequency_hz, c.frequency_hz),
        contextual ? 'contextual_rating_unresolved' : 'fact_missing',
      );
    },
    minimum_output_power: (c) => {
      const port = portFor(c.interface_id);
      if (port?.power_w === undefined) {
        const gate = functionalGate(c, port?.id, 'power', c.power_w);
        if (gate) return gate;
      }
      const limit = maximum(port?.power_w);
      const contextual = hasContextualPortLimits(port, separateRecommendations);
      // Headline product W and other ports never fill this gate. Material contexts
      // remain unresolved until a typed interpreter can establish applicability.
      return result(
        c,
        fact(`ports.${port?.id ?? 'missing'}`, port, 'W'),
        limit === undefined || contextual || assembly ? undefined : limit >= c.power_w,
        contextual || assembly ? 'contextual_rating_unresolved' : 'fact_missing',
      );
    },
    battery_chemistry: (c) => {
      const actual = record.battery?.chemistry;
      return result(
        c,
        fact('battery.chemistry', actual),
        actual == null || actual === 'other' ? undefined : actual === c.chemistry,
      );
    },
    minimum_nominal_storage_energy: (c) => {
      const e = energy();
      if (e.value === undefined && functionalInput) {
        const inventory = functionalInput.instances.filter(
          (i) => i.role_id === role.id && i.component_id === record.id,
        );
        const reference =
          inventory.length === 1
            ? evaluateBatteryNameplateReference(
                functionalInput.context,
                inventory[0]!,
                catalog,
                evaluationContext,
              )
            : undefined;
        if (reference) {
          const evidence = reference.sourceFacts.flatMap((source) =>
            fact(
              `engineering_profile.source_specification.facts.${source.id}`,
              source,
              source.normalized.unit,
            ),
          );
          const unitNameplateWh = reference.nominal?.energyWh;
          const value =
            unitNameplateWh === undefined
              ? undefined
              : calculate(
                  'bankNameplateWh = unitNameplateWh * seriesCount * parallelCount',
                  { unitNameplateWh, seriesCount: series, parallelCount: parallel },
                  unitNameplateWh * series * parallel,
                  'Wh',
                  evidence,
                );
          return {
            ...result(
              c,
              evidence,
              value === undefined ? undefined : value >= c.energy_wh,
              'contextual_rating_unresolved',
            ),
            functional_proof: {
              check: reference.check,
              use_id: reference.useId,
              source_fact_ids: reference.sourceFacts.map(({ id }) => id),
            },
          };
        }
      }
      return result(c, e.evidence, e.value === undefined ? undefined : e.value >= c.energy_wh);
    },
    directed_power_path: (c) => {
      const path = record.power_paths?.find((p) => p.id === witness.paths[c.path_id]);
      const cap = record.capabilities?.find((p) => p.id === path?.capability_id);
      return result(
        c,
        [
          ...fact(`power_paths.${path?.id ?? 'missing'}`, path),
          ...fact(`capabilities.${cap?.id ?? 'missing'}`, cap),
        ],
        path && cap
          ? path.from_port === witness.interfaces[c.from_interface] &&
              path.to_port === witness.interfaces[c.to_interface] &&
              cap.type === c.capability &&
              capabilityAllowsPathParticipants(cap, path)
          : undefined,
        'binding_unresolved',
      );
    },
    distinct_interfaces: (c) => {
      const ports = c.interface_ids.map((id) => portFor(id));
      return result(
        c,
        ports.flatMap((port) => fact(`ports.${port?.id ?? 'missing'}`, port)),
        ports.some((p) => !p) ? undefined : new Set(ports.map((p) => p!.id)).size === ports.length,
        'binding_unresolved',
      );
    },
    isolation: (c) => {
      const path = record.power_paths?.find((p) => p.id === witness.paths[c.path_id]);
      return result(
        c,
        fact(`power_paths.${path?.id ?? 'missing'}.isolated`, path?.isolated),
        path?.isolated,
      );
    },
  };
  const gates = [...role.constraints]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => {
      // The discriminated registry requires every current predicate; extension is
      // localized here. Runtime malformed/unsupported predicates are rejected upstream.
      const evaluate = evaluators[c.kind] as (constraint: RequiredRoleConstraint) => SelectionGate;
      return evaluate(c);
    });
  const assemblyGates: CandidateBindingEvaluation['assembly_gates'][number][] = [];
  if (assembly) {
    for (const [axis, count] of [
      ['series', series],
      ['parallel', parallel],
    ] as const) {
      if (count === 1) continue; // One unit/string introduces no inter-unit connection on this axis.
      const conditional =
        record.conditional_engineering?.kind === 'battery_bank'
          ? record.conditional_engineering
          : undefined;
      if (conditional) {
        const evidence = fact('conditional_engineering', conditional);
        const maximum = axis === 'series' ? conditional.max_series : conditional.max_parallel;
        const exceeds =
          (maximum !== undefined && count > maximum) ||
          (series > 1 && parallel > 1 && conditional.combined_supported === false);
        // Selection has no fitted member identities or matching evidence.
        const truth: GateTruth =
          accepted && evidence.every((e) => e.engineering_use.state === 'accepted_input') && exceeds
            ? 'NO'
            : 'UNKNOWN';
        assemblyGates.push({
          axis,
          count,
          truth,
          reason: truth === 'NO' ? 'engineering_mismatch' : 'assembly_permission_unknown',
          evidence,
        });
        continue;
      }
      const pure = record.battery?.pure_axis_permissions;
      if (pure) {
        const evidence = fact('battery.pure_axis_permissions', pure);
        const assessment = batteryPureAxisPermission(pure, series, parallel);
        const truth: GateTruth =
          !accepted || evidence.some((e) => e.engineering_use.state !== 'accepted_input')
            ? 'UNKNOWN'
            : assessment.status === 'satisfied'
              ? 'YES'
              : assessment.status === 'blocked'
                ? 'NO'
                : 'UNKNOWN';
        assemblyGates.push({
          axis,
          count,
          truth,
          evidence,
          reason:
            truth === 'YES'
              ? 'requirement_supported'
              : truth === 'NO'
                ? 'engineering_mismatch'
                : 'assembly_permission_unknown',
        });
        continue;
      }
      const permission =
        record.battery?.[axis === 'series' ? 'allowed_series_count' : 'allowed_parallel_count'];
      const evidence = fact(`battery.allowed_${axis}_count`, permission);
      const truth: GateTruth =
        !accepted ||
        !permission ||
        evidence.some((e) => e.engineering_use.state !== 'accepted_input')
          ? 'UNKNOWN'
          : count >= permission.min && count <= permission.max
            ? 'YES'
            : 'NO';
      assemblyGates.push({
        axis,
        count,
        truth,
        reason: !permission
          ? 'assembly_permission_unknown'
          : !accepted
            ? 'evidence_not_engineering_authoritative'
            : truth === 'YES'
              ? 'requirement_supported'
              : 'engineering_mismatch',
        evidence,
      });
    }
    if (accepted && typeof record.battery?.nominal_capacity_ah === 'number')
      calculate(
        'bankCapacityAh = unitCapacityAh * parallelCount',
        { unitCapacityAh: record.battery.nominal_capacity_ah, parallelCount: parallel },
        record.battery.nominal_capacity_ah * parallel,
        'Ah',
        fact('battery.nominal_capacity_ah', record.battery.nominal_capacity_ah, 'Ah'),
      );
    energy();
  }
  const upstream = role.output_capacity.some(
    (c) => c.scope === 'required_output_sizing' && c.status === 'unresolved',
  );
  const body = {
    witness,
    status: feasibility(
      [
        ...gates
          .filter(
            (g) => !(g.constraint.kind === 'minimum_output_power' && g.constraint.sizing_only),
          )
          .map((g) => g.truth),
        ...assemblyGates.map((g) => g.truth),
      ],
      upstream,
    ),
    gates,
    assembly_gates: assemblyGates,
    calculations,
  };
  return {
    id: `binding.${passportDigest({ component_id: record.id, witness, ...(assembly ? { assembly } : {}) }).slice(7)}`,
    ...body,
  };
};
