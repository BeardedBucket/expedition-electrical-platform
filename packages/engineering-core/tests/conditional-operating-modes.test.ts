import { it, expect, describe } from 'vitest';
import {
  syntheticFunctionalProduct,
  completeSyntheticEnergyFixture,
} from './fixtures/operational-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import {
  prepareFunctionalProduct,
  type FunctionalEngineeringContext,
} from '../src/engineering-functions.js';
import { evaluateFunctionalEngineering } from '../src/functional-engineering-evaluation.js';
import {
  compareModeVersions,
  type ConditionalOperatingMode,
} from '../src/conditional-operating-modes.js';
import { functionalUseSupportsPath } from '../src/functional-path-use.js';
import type { SourceGroundedFact } from '../src/source-grounded-draft.js';
import { generateArchitectures } from '../src/architecture-generation.js';
import { evaluateProductSelection, bindProductSelection } from '../src/product-selection.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

export function modeFixture(withReturns = false) {
  const r = syntheticFunctionalProduct(
    'converter',
    [
      { quantity: 'input_voltage_range', value: { min: 10, max: 60 }, unit: 'V' },
      {
        quantity: 'output_voltage_range',
        value: { min: 10, max: 60 },
        unit: 'V',
        direction: 'output',
      },
    ],
    [
      {
        id: 'IN',
        label: 'Input',
        domain: 'dc',
        direction: 'input',
        voltage_v: { min: 10, max: 60 },
        source_fact_ids: [],
      },
      {
        id: 'OUT',
        label: 'Output',
        domain: 'dc',
        direction: 'output',
        voltage_v: { min: 10, max: 60 },
        source_fact_ids: [],
      },
    ],
  );
  const draft = r.engineering_profile!.source_specification!;
  const modes: ConditionalOperatingMode[] = [];
  for (const mode of ['forward', 'reverse'] as const) {
    const base = draft.facts[0]!;
    const add = (q: string, v: SourceGroundedFact['normalized']['value'], unit: string) => {
      const f: SourceGroundedFact = {
        ...structuredClone(base),
        id: mode + '.' + q,
        quantity: q,
        direction:
          q === 'mode_current_limit' || q === 'mode_receiving_voltage_range' ? 'output' : 'input',
        mode,
        basis: unit === 'text' || unit === 'boolean' ? 'descriptive' : 'operating',
        normalized: { value: v, unit },
        original: {
          value: typeof v === 'object' ? JSON.stringify(v) : String(v),
          unit,
          presentation: 'authored_summary',
        },
      };
      draft.facts.push(f);
      return f.id;
    };
    modes.push({
      version: 'conditional-operating-mode.v1',
      id: mode,
      path_id: 'mode.' + mode,
      direction: mode,
      from_port_id: mode === 'forward' ? 'source.in' : 'source.out',
      to_port_id: mode === 'forward' ? 'source.out' : 'source.in',
      source_fact_ids: [add('mode_transfer_direction', mode, 'text')],
      requires_return_path: false,
      maximum_current_fact_id: add('mode_current_limit', 25, 'A'),
      maximum_input_current_fact_id: add('mode_source_current_limit', 50, 'A'),
      ...(mode === 'reverse'
        ? {
            receiving_current_settings: {
              fact_id: add(
                'mode_current_limit_rule',
                'Both named settings constrain receiving current',
                'text',
              ),
              operation: 'minimum' as const,
              setting_ids: ['normal.input', 'normal.output'],
            },
          }
        : {}),
      source_voltage_range_fact_id: add('mode_source_voltage_range', { min: 10, max: 60 }, 'V'),
      receiver_voltage_range_fact_id: add(
        'mode_receiving_voltage_range',
        { min: 10, max: 60 },
        'V',
      ),
      firmware_min_fact_id: add('mode_firmware_min', 'v1.15', 'text'),
      software_min_fact_id: add('mode_control_software_min', '6.43', 'text'),
      maximum_duration_fact_id: add('mode_max_duration', 900, 's'),
      recovery_duration_fact_id: add('mode_recovery_duration', 300, 's'),
      recovery_policy: {
        fact_id: add('mode_recovery_applies_after', 'completed', 'text'),
        after: 'completed',
      },
      interlocks: [
        {
          fact_id: add('mode_required_interlock', true, 'boolean'),
          any_of: ['lockout', 'engine_stopped'],
        },
      ],
    });
  }
  const prepared = prepareFunctionalProduct(r, {
    version: 'functional-product-preparation.v2',
    peak_duties: [],
    operating_modes: [{ function_kind: 'dc_converter', modes }],
  });
  if (withReturns) {
    const physicalFact = {
      ...structuredClone(draft.facts[0]!),
      id: 'fixture.return.layout',
      quantity: 'physical_group',
      basis: 'descriptive' as const,
      disposition: 'retained_source_fact' as const,
      mode: 'all',
      direction: 'none' as const,
      electrical_domain: 'none' as const,
      normalized: {
        value: 'Project-authored IN and OUT positive terminals share a GND return terminal',
        unit: 'text',
      },
      original: {
        value: 'Project-authored three-terminal common-return fixture',
        unit: 'text',
        presentation: 'authored_summary' as const,
      },
    };
    prepared.engineering_profile!.source_specification!.facts.push(physicalFact);
    prepared.connection_points = ['in.positive', 'out.positive', 'ground.return'].map((id) => ({
      id,
    }));
    prepared.physical_connection_model = {
      version: 'physical-connection-model.v1',
      terminals: [
        {
          point_id: 'in.positive',
          label: 'IN',
          conductor: 'positive',
          source_fact_ids: [physicalFact.id],
        },
        {
          point_id: 'out.positive',
          label: 'OUT',
          conductor: 'positive',
          source_fact_ids: [physicalFact.id],
        },
        {
          point_id: 'ground.return',
          label: 'GND',
          conductor: 'dc_common_return',
          source_fact_ids: [physicalFact.id],
        },
      ],
      groups: [
        {
          id: 'source.return',
          domain: 'dc',
          port_id: 'source.in',
          terminal_ids: ['in.positive', 'ground.return'],
          source_fact_ids: [physicalFact.id],
        },
        {
          id: 'receiver.return',
          domain: 'dc',
          port_id: 'source.out',
          terminal_ids: ['out.positive', 'ground.return'],
          source_fact_ids: [physicalFact.id],
        },
      ],
    };
  }
  prepared.verification_status = 'verified';
  const record = verifySyntheticRecord(prepared as typeof prepared & Record<string, unknown>);
  const context: FunctionalEngineeringContext = {
    version: 'functional-engineering.v2',
    operating_point: 'electrical-operating-point.v1',
    uses: [
      {
        id: 'u',
        instance_id: 'converter',
        function_id: 'function.dc_converter',
        power_path_id: 'mode.reverse',
        mode: 'reverse',
        direction: 'reverse',
        input_voltage_v: 24,
        output_voltage_v: 12,
        current_a: 10,
        output_power_w: 120,
        duration_s: 900,
        conditions: [],
        efficiency_assumption: { fraction: 0.9, rationale: 'Synthetic numerical fixture' },
        mode_state: {
          enabled: true,
          firmware_version: '1.15',
          software_version: '6.43',
          entry: 'initial',
          input_current_limit_a: 25,
          output_current_limit_a: 25,
          settings_a: { 'normal.input': 50, 'normal.output': 50 },
          interlocks: { lockout: false, engine_stopped: true },
        },
      },
    ],
  };
  const instances = [{ id: 'converter', component_id: record.id }];
  const catalog = [record];
  if (withReturns) {
    const fuse = completeSyntheticEnergyFixture().handoff.catalog.find((r) =>
      r.protection?.instances.some((p) => p.function === 'overcurrent'),
    )!;
    catalog.push(fuse);
    instances.push({ id: 'fuse', component_id: fuse.id });
    context.uses[0]!.return_paths = {
      source_circuit_id: 'source.loop',
      receiver_circuit_id: 'receiver.loop',
      common_terminal_node_id: 'common',
    };
    const proof = {
      version: 'circuit-rating-witness.v1' as const,
      protective_instance_id: 'fuse',
      relationship_id: 'branch',
      protection_id: 'ocpd',
      domain: 'dc' as const,
      prospective_fault_a: 500,
      conductor_ampacity_a: 100,
      conductor_voltage_rating_v: 120,
      loop_resistance_ohm: 0.001,
      maximum_drop_v: 0.2,
      assumption_id: 'hypothetical',
      rationale: 'Project fixture only',
    };
    context.dc_returns = {
      version: 'dc-return-network.v1',
      nodes: [
        {
          id: 'common',
          kind: 'terminal',
          potential: 'dc_negative',
          instance_id: 'converter',
          terminal_id: 'ground.return',
        },
        {
          id: 'source.negative',
          kind: 'external_terminal',
          potential: 'dc_negative',
          assumption_id: 'hypothetical',
        },
        {
          id: 'receiver.negative',
          kind: 'external_terminal',
          potential: 'dc_negative',
          assumption_id: 'hypothetical',
        },
      ],
      links: ['source', 'receiver'].map((side) => ({
        id: side + '.wire',
        from: side + '.negative',
        to: 'common',
        kind: 'conductor',
        integrity: 'confirmed',
        continuous_current_a: 100,
        resistance_ohm: 0.001,
        assumption_id: 'hypothetical',
        fault_coordination: 'confirmed',
      })),
      circuits: ['source', 'receiver'].map((side) => ({
        id: side + '.loop',
        from: side + '.negative',
        to: 'common',
        link_ids: [side + '.wire'],
        current_a: 20,
        voltage_v: 24,
        maximum_drop_v: 0.2,
        protection: proof,
      })),
    };
  }
  return { record, context, instances, modes, catalog };
}
describe('source-owned conditional directions and version predicates', () => {
  it('the minimum of named settings caps receiving current independently of actual input current', () => {
    const f = modeFixture(),
      u = f.context.uses[0]!;
    Object.assign(u, { current_a: 25, output_voltage_v: 10, output_power_w: 250 });
    u.mode_state!.settings_a = { 'normal.input': 20, 'normal.output': 30 };
    const r = evaluateFunctionalEngineering(f.context, f.instances, [f.record]);
    expect(
      r.checks.find((c) => c.id === 'u.conditional_mode.configured_input_current')?.truth,
    ).toBe('YES');
    expect(
      r.checks.find((c) => c.id === 'u.conditional_mode.receiving_current_settings')?.truth,
    ).toBe('NO');
    delete u.mode_state!.settings_a['normal.input'];
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, [f.record]).checks.find(
        (c) => c.id === 'u.conditional_mode.receiving_current_settings',
      )?.truth,
    ).toBe('UNKNOWN');
  });
  it('requires both current-qualified shared-return circuits and distinguishes missing from insufficient paths', () => {
    const f = modeFixture(true);
    expect(evaluateFunctionalEngineering(f.context, f.instances, f.catalog).diagnostic_status).toBe(
      'SATISFIED',
    );
    f.context.dc_returns!.links[0]!.continuous_current_a = 1;
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, f.catalog).checks.find(
        (c) => c.id === 'u.return_network',
      )?.truth,
    ).toBe('NO');
    delete f.context.dc_returns;
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, f.catalog).checks.find(
        (c) => c.id === 'u.return_network',
      )?.truth,
    ).toBe('UNKNOWN');
  });
  it('compares version components, not decimal numbers', () => {
    expect(compareModeVersions('1.9', '1.15')).toBe(false);
    expect(compareModeVersions(undefined, '1.15')).toBeUndefined();
    expect(compareModeVersions('1.15', '1.15')).toBe(true);
  });
  it('evaluates a separately declared reverse mode with distinct source and receiver current', () => {
    const f = modeFixture();
    const r = evaluateFunctionalEngineering(f.context, f.instances, [f.record]);
    expect(r.diagnostic_status, JSON.stringify(r.checks.filter((c) => c.truth !== 'YES'))).toBe(
      'SATISFIED',
    );
    expect(r.calculations.find((c) => c.id === 'u.input_current')?.value).toBeCloseTo(
      120 / 0.9 / 24,
    );
    expect(functionalUseSupportsPath(f.context.uses[0]!, f.record, 'mode.reverse')).toBe(true);
  });
  it.each(['firmware_version', 'software_version'] as const)(
    'blocks an insufficient installed %s',
    (key) => {
      const f = modeFixture();
      f.context.uses[0]!.mode_state![key] = '1.0';
      expect(
        evaluateFunctionalEngineering(f.context, f.instances, [f.record]).diagnostic_status,
      ).toBe('BLOCKED');
    },
  );
  it('holds genuinely unknown firmware', () => {
    const f = modeFixture();
    delete f.context.uses[0]!.mode_state!.firmware_version;
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, [f.record]).diagnostic_status,
    ).toBe('UNRESOLVED');
  });
  it('requires one of the documented forward-stop interlocks', () => {
    const f = modeFixture();
    f.context.uses[0]!.mode_state!.interlocks = { lockout: false, engine_stopped: false };
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, [f.record]).diagnostic_status,
    ).toBe('BLOCKED');
  });
  it('blocks excessive duration and insufficient rest after completion', () => {
    const f = modeFixture();
    f.context.uses[0]!.duration_s = 901;
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, [f.record]).diagnostic_status,
    ).toBe('BLOCKED');
    f.context.uses[0]!.duration_s = 900;
    f.context.uses[0]!.mode_state!.entry = 'after_mode';
    f.context.uses[0]!.mode_state!.previous = {
      mode_id: 'reverse',
      completed: true,
      resting_s: 299,
    };
    expect(
      evaluateFunctionalEngineering(f.context, f.instances, [f.record]).diagnostic_status,
    ).toBe('BLOCKED');
  });
  it('does not inherit synthetic fixture authority into a provisional product', () => {
    const f = modeFixture();
    f.record.verification_status = 'unverified';
    f.context.uses[0]!.duration_s = 901;
    const r = evaluateFunctionalEngineering(f.context, f.instances, [f.record]);
    expect(r.checks.find((c) => c.id.endsWith('maximum_duration_fact_id'))?.authority?.kind).toBe(
      'provisional_source',
    );
  });
  it('unknown return paths remain unresolved even with valid mode firmware', () => {
    const f = modeFixture();
    const fn = f.record.engineering_profile!.functional_model!.functions[0]!;
    if ('operating_modes' in fn) fn.operating_modes![1]!.requires_return_path = true;
    const r = evaluateFunctionalEngineering(f.context, f.instances, [f.record]);
    expect(r.checks.find((c) => c.id === 'u.conditional_mode.return_path')?.truth).toBe('UNKNOWN');
  });
  it.each([
    ['1.15', 'YES'],
    ['1.0', 'NO'],
    [undefined, 'UNKNOWN'],
  ] as const)('carries installed firmware %s through actual Phase4/5/bind/3', (firmware, truth) => {
    const f = modeFixture(true);
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'conditional.chain',
        fixed_house_voltage_v: 24,
        loads: [
          { id: 'load', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 120 },
        ],
        charging_sources: [],
      },
    });
    const candidate = generation.candidates[0]!,
      role = candidate.required_roles.find((r) => r.function === 'dc_conversion')!;
    f.context.uses[0]!.instance_id = role.id;
    f.context.dc_returns!.nodes.find((n) => n.id === 'common')!.instance_id = role.id;
    if (firmware === undefined) delete f.context.uses[0]!.mode_state!.firmware_version;
    else f.context.uses[0]!.mode_state!.firmware_version = firmware;
    const selection = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: f.catalog,
      fixed_existing: [{ role_id: role.id, component_id: f.record.id }],
      assemblies: [],
      functional_engineering: {
        context: f.context,
        instances: [{ id: role.id, component_id: f.record.id, role_id: role.id }, f.instances[1]!],
      },
    });
    const c = selection.roles.find((r) => r.role.id === role.id)!.candidates[0]!;
    const b = c.bindings.find(
      (b) =>
        Object.values(b.witness.paths).includes('mode.reverse') &&
        Object.values(b.witness.interfaces).every(Boolean),
    )!;
    expect(b).toBeDefined();
    const handoff = bindProductSelection(
      selection,
      [{ role_id: role.id, component_id: c.component_id, binding_id: b.id }],
      { functional_engineering: f.context },
    );
    const input = {
      ...handoff.input,
      architecture: {
        ...handoff.input.architecture,
        installation: {
          ...handoff.input.architecture.installation,
          component_instances: [
            ...(handoff.input.architecture.installation.component_instances ?? []),
            { id: 'fuse', component_id: f.catalog[1]!.id, status: 'selected' as const },
          ],
        },
      },
    };
    const result = evaluateInstalledSystem(input, f.catalog);
    captureEngineeringProof('conditional-shared-return-phase453-' + (firmware ?? 'unknown'), {
      fixture: f,
      generation,
      selection,
      handoff,
      input,
      result,
    });
    expect(
      result.functional_engineering?.checks.find((c) => c.id === 'u.return_network')?.truth,
    ).toBe('YES');
    expect(
      result.functional_engineering?.checks.find(
        (c) => c.id === 'u.conditional_mode.firmware_min_fact_id',
      )?.truth,
    ).toBe(truth);
  });
});
