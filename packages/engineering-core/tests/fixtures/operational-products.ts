/** Wholly project-authored mathematical controls. No real manufacturer IDs or
 * claimed specifications; verification events exist only in test fixture data. */
import {
  prepareFunctionalProduct,
  type FunctionalEngineeringContext,
} from '../../src/engineering-functions.js';
import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { SourceGroundedFact, SourceGroundedDraft } from '../../src/source-grounded-draft.js';
import type { OperationalPlan } from '../../src/operational-plan.js';
import { generateArchitectures } from '../../src/architecture-generation.js';
import { evaluateProductSelection, bindProductSelection } from '../../src/product-selection.js';
import type { WholeSystemEvaluationInput } from '../../src/engineering-passport-contracts.js';
import { verifySyntheticRecord } from './verification.js';
import type { ProjectDefaultPolicy, StandardsPlan } from '../../src/standards-policy-contract.js';
type Mutable<T> = T extends readonly (infer V)[]
  ? Mutable<V>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;
export function syntheticFunctionalProduct(
  kind: string,
  facts: {
    quantity: string;
    value: SourceGroundedFact['normalized']['value'];
    unit: string;
    basis?: SourceGroundedFact['basis'];
    direction?: SourceGroundedFact['direction'];
    domain?: SourceGroundedFact['electrical_domain'];
    conditions?: SourceGroundedFact['conditions'];
  }[],
  ports: NonNullable<SourceGroundedDraft['ports']> = [],
): ComponentLibraryRecord {
  const id = 'fixture.operational.' + kind,
    hash = 'sha256:' + 'd'.repeat(64),
    all: SourceGroundedFact[] = [
      ...facts.map((f, i) => ({
        id: id + '.fact.' + i,
        quantity: f.quantity,
        basis: f.basis ?? 'operating',
        mode: 'all',
        direction: f.direction ?? 'input',
        electrical_domain: f.domain ?? 'dc',
        normalized: { value: f.value, unit: f.unit },
        normalization: 'identity' as const,
        original: {
          value: typeof f.value === 'object' ? JSON.stringify(f.value) : String(f.value),
          unit: f.unit,
          presentation: 'authored_summary' as const,
        },
        source_id: 'fixture',
        context_digest: hash,
        locator: 'Project-authored numerical fixture ' + i,
        conditions: f.conditions ?? [],
        unresolved_conditions: [],
        disposition: 'typed_consumer' as const,
      })),
      {
        id: id + '.role',
        quantity: 'supported_function',
        basis: 'descriptive',
        mode: 'all',
        direction: 'none',
        electrical_domain: 'none',
        normalized: { value: kind, unit: 'text' },
        normalization: 'identity',
        original: { value: kind, unit: 'text', presentation: 'authored_summary' },
        source_id: 'fixture',
        context_digest: hash,
        locator: 'Project fixture role',
        conditions: [],
        unresolved_conditions: [],
        disposition: 'retained_source_fact',
      },
    ];
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id,
      manufacturer: 'Project numerical controls',
      model: kind,
      manufacturer_part_number: null,
      hardware_revision: null,
    },
    intended_use: 'Synthetic energy/engineering control, never a manufacturer product',
    sources: [
      {
        id: 'fixture',
        url: 'https://example.com/project-fixture',
        publisher: 'Project numerical controls',
        retrieved_at: '2026-10-20T00:00:00Z',
        content_digest: hash,
        document_revision: null,
        model: kind,
        identity_locator: 'Synthetic identity',
        rights: 'metadata_and_limited_facts_only',
        redistribution_grant: 'not_established',
      },
    ],
    facts: all,
    holds: [],
    ports: ports.map((p) => ({
      ...p,
      source_fact_ids: all
        .filter(
          (f) =>
            f.direction === p.direction &&
            f.electrical_domain === p.domain &&
            f.normalized.unit === 'V' &&
            JSON.stringify(f.normalized.value) === JSON.stringify(p.voltage_v),
        )
        .map((f) => f.id),
    })),
  };
  if (!ports.length) delete draft.ports;
  return prepareFunctionalProduct({
    id,
    manufacturer: draft.product.manufacturer,
    model: kind,
    category: 'test',
    verification_status: 'unverified',
    source_refs: [{ id: 'fixture', url: draft.sources[0]!.url }],
    engineering_profile: {
      schema_version: 'engineering-profile.v1',
      component_id: id,
      model: kind,
      manufacturer_revision: null,
      evidence: [],
      source_specification: draft,
    },
  });
}
export function completeSyntheticEnergyFixture(
  horizon = 8,
  power = 20,
  capacity = 100,
  voltage = 24,
  charging?: {
    kind: 'vehicle' | 'shore' | 'generator';
    start_h: number;
    end_h: number;
    input_w: number;
    initial_soc?: number;
  },
  standardsPlan?: StandardsPlan,
  projectDefault?: ProjectDefaultPolicy,
  conditionalCharge = false,
  // Deliberately keep the logical identity stable as installation evidence changes.
  termination?: 'unknown' | 'identified' | 'incompatible',
) {
  const battery = syntheticFunctionalProduct(
    'battery',
    [
      {
        quantity: 'operating_voltage_range',
        value: { min: voltage * 0.8, max: voltage * 1.2 },
        unit: 'V',
        direction: 'bidirectional',
      },
      {
        quantity: 'discharge_current',
        value: 100,
        unit: 'A',
        basis: 'continuous',
        direction: 'output',
      },
      { quantity: 'charge_current', value: 50, unit: 'A', basis: 'continuous', direction: 'input' },
      {
        quantity: 'discharge_temperature_range',
        value: { min: 0, max: 40 },
        unit: 'degC',
        domain: 'none',
        direction: 'none',
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }],
      },
      {
        quantity: 'battery_cell_charge_range',
        value: { min: 0, max: 40 },
        unit: 'degC',
        domain: 'none',
        direction: 'none',
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }],
      },
      { quantity: 'bms_high_voltage_cutoff', value: voltage * 1.2, unit: 'V', basis: 'protection' },
      {
        quantity: 'bms_discharge_voltage_cutoff',
        value: voltage * 0.8,
        unit: 'V',
        basis: 'protection',
      },
    ],
    termination
      ? []
      : [
          {
            id: 'BATT',
            label: 'Project bidirectional terminal group',
            domain: 'dc',
            direction: 'bidirectional',
            voltage_v: { min: voltage * 0.8, max: voltage * 1.2 },
            source_fact_ids: [],
          },
        ],
  );
  battery.electrical = { nominal_voltage_v: voltage };
  battery.battery = { nominal_capacity_ah: capacity, nominal_energy_wh: voltage * capacity };
  if (conditionalCharge) {
    battery.product_role = 'battery';
    battery.battery = {
      ...battery.battery,
      charging_voltage_range_v: { min: voltage * 0.9, max: voltage * 1.1 },
    };
    battery.source_refs = [
      { ...battery.source_refs![0]!, content_hash: 'sha256:' + 'b'.repeat(64) },
    ];
    battery.conditional_engineering = {
      kind: 'battery_bank',
      source_ref_id: 'fixture',
      model: 'battery',
      locator: 'Synthetic conditional guidance',
      dc_class_v: voltage,
      continuous_discharge_a: 100,
      peak_discharge_a: 120,
      peak_duration_s: 10,
      recommended_charge_a: 50,
      max_series: 1,
      max_parallel: 1,
      observations: ['Project-authored operating assumptions in this fixture.'],
    };
  }
  if (termination && termination !== 'unknown') {
    const ids = battery.engineering_profile!.functional_model!.functions[0]!.source_fact_ids;
    const reversed = termination === 'incompatible';
    const installation: Pick<
      ComponentLibraryRecord,
      'connection_points' | 'physical_connection_model'
    > = {
      connection_points: [{ id: 'lead.a' }, { id: 'lead.b' }],
      physical_connection_model: {
        version: 'physical-connection-model.v1',
        terminals: [
          {
            point_id: 'lead.a',
            label: null,
            conductor: reversed ? 'negative' : 'positive',
            source_fact_ids: ids,
          },
          {
            point_id: 'lead.b',
            label: null,
            conductor: reversed ? 'positive' : 'negative',
            source_fact_ids: ids,
          },
        ],
        groups: [
          {
            id: 'pair',
            domain: 'dc',
            port_id: 'function.battery',
            terminal_ids: ['lead.a', 'lead.b'],
            source_fact_ids: ids,
          },
        ],
      },
    };
    Object.assign(battery, installation);
  }
  battery.verification_status = 'verified';
  const reviewedBattery = verifySyntheticRecord(
    battery as ComponentLibraryRecord & Record<string, unknown>,
  );
  const fuse: ComponentLibraryRecord = {
    id: 'fixture.operational.ocpd',
    manufacturer: 'Project numerical controls',
    model: 'External OCPD',
    category: 'test',
    verification_status: 'verified',
    ports: [
      { id: 'in', domain: 'dc', direction: 'bidirectional', voltage_v: voltage, current_a: 100 },
      { id: 'out', domain: 'dc', direction: 'bidirectional', voltage_v: voltage, current_a: 100 },
    ],
    protection: {
      instances: [
        {
          id: 'ocpd',
          function: 'overcurrent',
          application: 'external_circuit',
          target: { kind: 'conductive_relationship', id: 'branch' },
        },
      ],
    },
    conductive_relationships: [
      {
        id: 'branch',
        participants: [
          { kind: 'port', id: 'in' },
          { kind: 'port', id: 'out' },
        ],
        constraints: [
          {
            id: 'carry',
            kind: 'continuous_rating',
            quantity: 'current',
            unit: 'A',
            domain: 'dc',
            value: 100,
          },
        ],
        interruption_capabilities: [
          {
            id: 'fault',
            kind: 'fault_current_interrupting',
            domain: 'dc',
            current: 1000,
            voltage: 120,
          },
        ],
      },
    ],
  };
  const reviewedFuse = verifySyntheticRecord(
    fuse as ComponentLibraryRecord & Record<string, unknown>,
  );
  const charger = charging
    ? syntheticFunctionalProduct(
        charging.kind === 'vehicle' ? 'dccharger' : 'multifunction',
        [
          {
            quantity: 'input_voltage_range',
            value: charging.kind === 'vehicle' ? { min: 10, max: 16 } : { min: 110, max: 130 },
            unit: 'V',
            domain: charging.kind === 'vehicle' ? 'dc' : 'ac',
          },
          {
            quantity: 'output_voltage_range',
            value: { min: voltage * 0.8, max: voltage * 1.2 },
            unit: 'V',
            direction: 'output',
          },
          ...(charging.kind !== 'vehicle'
            ? [
                {
                  quantity: 'operating_voltage_range',
                  value: { min: voltage * 0.8, max: voltage * 1.2 },
                  unit: 'V',
                  direction: 'bidirectional' as const,
                },
                {
                  quantity: 'output_voltage_range',
                  value: { min: 110, max: 130 },
                  unit: 'V',
                  domain: 'ac' as const,
                  direction: 'output' as const,
                },
              ]
            : []),
          {
            quantity: 'charge_current',
            value: 20,
            unit: 'A',
            basis: 'continuous',
            direction: 'output',
          },
          {
            quantity: 'input_current_max',
            value: 100,
            unit: 'A',
            basis: 'absolute',
            domain: charging.kind === 'vehicle' ? 'dc' : 'ac',
          },
          { quantity: 'self_consumption', value: 0, unit: 'W', basis: 'operating' },
          ...(charging.kind !== 'vehicle'
            ? [
                {
                  quantity: 'input_frequency_range',
                  value: { min: 50, max: 60 },
                  unit: 'Hz',
                  basis: 'operating' as const,
                  domain: 'ac' as const,
                  direction: 'input' as const,
                },
              ]
            : []),
          ...(charging.kind !== 'vehicle'
            ? [
                {
                  quantity: 'neutral_bond_charging',
                  value: 'opens',
                  unit: 'text',
                  basis: 'descriptive' as const,
                  domain: 'ac' as const,
                  direction: 'none' as const,
                },
              ]
            : []),
        ],
        [
          {
            id: 'IN',
            label: 'Project source terminals',
            domain: charging.kind === 'vehicle' ? 'dc' : 'ac',
            direction: 'input',
            voltage_v: charging.kind === 'vehicle' ? { min: 10, max: 16 } : { min: 110, max: 130 },
            source_fact_ids: [],
          },
          {
            id: 'BATT',
            label: 'Project charge output',
            domain: 'dc',
            direction: charging.kind === 'vehicle' ? 'output' : 'bidirectional',
            voltage_v: { min: voltage * 0.8, max: voltage * 1.2 },
            source_fact_ids: [],
          },
          ...(charging.kind !== 'vehicle'
            ? [
                {
                  id: 'ACOUT',
                  label: 'Synthetic AC output',
                  domain: 'ac' as const,
                  direction: 'output' as const,
                  voltage_v: { min: 110, max: 130 },
                  source_fact_ids: [],
                },
              ]
            : []),
        ],
      )
    : undefined;
  if (charger) charger.verification_status = 'verified';
  const reviewedCharger = charger
    ? verifySyntheticRecord(charger as ComponentLibraryRecord & Record<string, unknown>)
    : undefined;
  const plan: OperationalPlan = {
    version: 'operational-plan.v1',
    id: 'synthetic.complete',
    horizon_hours: horizon,
    assumption_ids: ['hypothetical'],
    loads: [
      {
        load_id: 'load',
        modes: [{ id: 'run', power_w: power }],
        intervals: [{ start_h: 0, end_h: horizon, mode_id: 'run' }],
      },
    ],
    sources: charging
      ? [
          {
            source_id: 'aux',
            kind: charging.kind,
            outside_windows: 'unavailable',
            intervals: [
              { start_h: charging.start_h, end_h: charging.end_h, input_power_w: charging.input_w },
            ],
          },
        ]
      : [],
    device_baselines: [
      { role_id: 'storage', domain_id: 'house', power_w: 0, assumption_id: 'hypothetical' },
      { role_id: 'fuse', domain_id: 'house', power_w: 0, assumption_id: 'hypothetical' },
      ...(charging
        ? [
            {
              role_id: 'charging.aux',
              domain_id: 'house',
              power_w: 0,
              assumption_id: 'hypothetical',
            },
          ]
        : []),
    ],
    battery: {
      bank_id: 'storage',
      initial_soc: charging?.initial_soc ?? 1,
      minimum_soc: 0.2,
      maximum_soc: 1,
      usable_fraction: 1,
      charge_efficiency: 1,
      discharge_efficiency: 1,
      acceptance: [{ lower_soc: 0, upper_soc: 1, max_current_a: 50 }],
    },
    goals: [
      { id: 'service', kind: 'service', priority: 'preferred', start_h: 0, end_h: horizon },
      {
        id: 'autonomy',
        kind: 'no_charge_autonomy',
        priority: 'preferred',
        start_h: 0,
        end_h: horizon,
      },
    ],
  };
  const requirements = {
    schema_version: '2.0.0' as const,
    assumptions: [
      {
        id: 'hypothetical',
        origin: 'project' as const,
        statement:
          'Project-authored complete synthetic wiring/protection and zero passive-baseline control; not a manufacturer assertion',
      },
    ],
    requirements: {
      id: 'synthetic.operational',
      ...(standardsPlan ? { standards_plan: standardsPlan } : {}),
      ...(projectDefault ? { project_default_policy: projectDefault } : {}),
      fixed_house_voltage_v: voltage,
      loads: [
        {
          id: 'load',
          domain: { kind: 'dc' as const, nominal_voltage_v: voltage },
          required_power_w: power,
        },
      ],
      storage: { required: true },
      charging_sources: charging
        ? [
            {
              id: 'aux',
              kind: charging.kind === 'generator' ? ('shore' as const) : charging.kind,
              domain:
                charging.kind === 'vehicle'
                  ? { kind: 'dc' as const, nominal_voltage_v: 12 }
                  : { kind: 'ac' as const, nominal_voltage_v: 120, frequency_hz: 60 },
              required_output_power_w: 400,
            },
          ]
        : [],
      operating_point: {
        version: 'engineering-operating-point.v1' as const,
        coincident_load_ids: ['load'],
        external_supplies: charging
          ? [
              {
                domain_id: 'domain.source.aux',
                voltage_v: charging.kind === 'vehicle' ? 12 : 120,
                power_limit_w: 1000,
                current_limit_a: 100,
                assumption_id: 'hypothetical',
              },
            ]
          : [],
      },
      operational_plan: plan,
    },
  };
  const generation = generateArchitectures(requirements),
    candidate = generation.candidates[0]!;
  const witness = {
    version: 'circuit-rating-witness.v1' as const,
    protective_instance_id: 'fuse',
    relationship_id: 'branch',
    protection_id: 'ocpd',
    domain: 'dc' as const,
    prospective_fault_a: 500,
    conductor_ampacity_a: 120,
    conductor_voltage_rating_v: 120,
    loop_resistance_ohm: 0,
    maximum_drop_v: 1,
    assumption_id: 'hypothetical',
    rationale: 'Synthetic exact fitted circuit; no standards table or field certification',
  };
  const functional: FunctionalEngineeringContext = {
    version: 'functional-engineering.v2',
    operating_point: 'electrical-operating-point.v1',
    uses: [
      {
        id: 'battery-use',
        instance_id: 'storage',
        function_id: 'function.battery',
        mode: 'discharge',
        direction: 'forward',
        input_voltage_v: voltage,
        output_voltage_v: voltage,
        current_a: power / voltage,
        series_count: 1,
        parallel_count: 1,
        temperature_c: 20,
        temperature_point: 'battery_cell',
        bms_state: { charge_enabled: true, discharge_enabled: true },
        circuit_protection: witness,
        conditions: [],
      },
      ...(charging && reviewedCharger
        ? [
            {
              id: 'charger-use',
              instance_id: 'charging.aux',
              function_id:
                charging.kind === 'vehicle'
                  ? 'function.charge_controller'
                  : 'function.inverter_charger',
              mode: charging.kind === 'vehicle' ? 'charge' : 'charging',
              direction: 'forward' as const,
              input_voltage_v: charging.kind === 'vehicle' ? 12 : 120,
              output_voltage_v: voltage,
              output_power_w: Math.min(charging.input_w * 0.8, 20 * voltage, 800),
              current_a: Math.min(charging.input_w * 0.8, 20 * voltage, 800) / voltage,
              input_power_factor: 1,
              efficiency_assumption: {
                fraction: 0.8,
                rationale: 'Explicit synthetic total loaded conversion efficiency',
              },
              ac_relationship: 'single_phase' as const,
              frequency_hz: 60,
              neutral_bond_state: 'open' as const,
              bypass_load_a: 0,
              charger_input_a: 0,
              source_limit_a: 100,
              charger_settings: {
                chemistry: 'synthetic',
                max_voltage_v: voltage,
                max_current_a: 20,
                equalization: false,
                temperature_compensation: false,
              },
              conditions: [],
            },
          ]
        : []),
    ],
  };
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: [reviewedBattery, reviewedFuse, ...(reviewedCharger ? [reviewedCharger] : [])],
    fixed_existing: [
      { role_id: 'storage', component_id: reviewedBattery.id },
      ...(reviewedCharger ? [{ role_id: 'charging.aux', component_id: reviewedCharger.id }] : []),
    ],
    assemblies: [],
    functional_engineering: {
      context: functional,
      instances: [
        { id: 'storage', component_id: reviewedBattery.id, role_id: 'storage' },
        { id: 'fuse', component_id: reviewedFuse.id },
        ...(reviewedCharger
          ? [{ id: 'charging.aux', component_id: reviewedCharger.id, role_id: 'charging.aux' }]
          : []),
      ],
    },
  });
  const choices = selection.roles.map((role) => {
    const c = role.candidates.find(
      (c) => c.component_id === (role.role.id === 'storage' ? battery.id : reviewedCharger!.id),
    )!;
    const b = c.bindings.find((b) =>
      role.role.id === 'storage'
        ? b.witness.interfaces.dc === (termination ? 'function.battery' : 'source.batt')
        : b.witness.interfaces.input ===
            (charging!.kind === 'vehicle' ? 'source.in' : 'source.in') &&
          b.witness.interfaces.dc === 'source.batt',
    )!;
    if (!b) throw Error('Synthetic exact source binding missing ' + role.role.id);
    return { role_id: role.role.id, component_id: c.component_id, binding_id: b.id };
  });
  const handoff = bindProductSelection(selection, choices, {
    functional_engineering: functional,
    ...(termination
      ? { fitted_wiring: { connection_requirement_basis: 'bound-component-ports.v1' as const } }
      : {}),
  });
  const input = structuredClone(handoff.input) as Mutable<WholeSystemEvaluationInput>;
  input.architecture.installation.component_instances!.push({
    id: 'fuse',
    component_id: fuse.id,
    status: 'selected',
  });
  const t = input.architecture.power_topology;
  t.bindings.push(
    { id: 'fuse.in', instance_id: 'fuse', port_id: 'in', domain_id: 'house' },
    { id: 'fuse.out', instance_id: 'fuse', port_id: 'out', domain_id: 'house' },
  );
  const supply = input.requirements.supplies.find((s) => s.id === 'storage.supply')!,
    old = supply.edge_ids[0]!,
    edge = t.edges.find((e) => e.id === old)!;
  t.edges = t.edges.filter((e) => e.id !== old);
  t.edges.push(
    { id: 'fuse-wire-in', kind: 'wire', from: edge.from, to: 'fuse.in' },
    {
      id: 'fitted-fuse',
      kind: 'conductive',
      from: 'fuse.in',
      to: 'fuse.out',
      instance_id: 'fuse',
      relationship_id: 'branch',
    },
    { id: 'fuse-wire-out', kind: 'wire', from: 'fuse.out', to: 'house' },
  );
  supply.edge_ids = ['fuse-wire-in', 'fitted-fuse', 'fuse-wire-out'];
  const reverse = input.requirements.supplies.find((s) => s.id === 'storage.charge')!;
  t.edges = t.edges.filter((e) => !reverse.edge_ids.includes(e.id));
  t.edges.push(
    { id: 'fuse-reverse-wire-in', kind: 'wire', from: 'house', to: 'fuse.out' },
    {
      id: 'fitted-fuse-reverse',
      kind: 'conductive',
      from: 'fuse.out',
      to: 'fuse.in',
      instance_id: 'fuse',
      relationship_id: 'branch',
    },
    { id: 'fuse-reverse-wire-out', kind: 'wire', from: 'fuse.in', to: edge.from },
  );
  reverse.edge_ids = ['fuse-reverse-wire-in', 'fitted-fuse-reverse', 'fuse-reverse-wire-out'];
  return {
    requirements,
    generation,
    selection,
    choices,
    handoff: {
      ...handoff,
      input,
      catalog: [reviewedBattery, reviewedFuse, ...(reviewedCharger ? [reviewedCharger] : [])],
    },
    plan,
  };
}
