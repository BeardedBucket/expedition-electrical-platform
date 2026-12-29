import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import {
  generateArchitectures,
  type ArchitectureGenerationInput,
} from '../src/architecture-generation.js';
import { hasCurrentCanonicalVerification } from '../src/canonical-verification.js';
import { loadComponentLibraryFile } from '../src/component-library-loader.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import type {
  FunctionalEngineeringContext,
  FunctionalEngineeringUse,
} from '../src/engineering-functions.js';
import type { InstalledPowerEdge } from '../src/installed-power-topology.js';
import type { InstalledBatteryBasis } from '../src/conditional-engineering.js';
import type { InstalledPvScenario } from '../src/installed-pv-bridge.js';
import type { FittedWiringHandoff } from '../src/product-selection-handoff.js';
import {
  bindProductSelection,
  evaluateProductSelection,
  type SelectedRoleBinding,
} from '../src/product-selection.js';
import {
  evaluateRecommendation,
  parseRecommendation,
  serializeRecommendation,
  type SystemHandoffOptions,
} from '../src/recommendation.js';

const battleBorn = 'battle-born-batteries.bb10012';
const samlex = 'samlex-america.samlex-america-evo-2212';
const epoch = 'epoch-batteries.b24100a-c';
const newpowa = 'newpowa.npa200s-12j';
const victron = 'victron-energy.scc075015060r';
const blueSea = 'blue-sea-systems.6006';
const meanWell = 'mean-well.mean-well-ddr-120b-12';
const fuse = 'littelfuse.kldr015-txp';
const holder = 'littelfuse.l60030c1c';
const dcBreaker = 'schneider-electric.a9n61506';
const acBreaker = 'schneider-electric.m9f17116';
const assumption = 'modeled-installation';
const point = 'engineering-operating-point.v1' as const;
const functionalVersion = 'functional-engineering.v2' as const;
const functionalPoint = 'electrical-operating-point.v1' as const;
const proofAuthority =
  'Existing content-verified canonical products with explicitly modeled project premises. No live product review or canonical write.';
const dc = (volts: number) => ({ kind: 'dc' as const, nominal_voltage_v: volts });
const ac = { kind: 'ac' as const, nominal_voltage_v: 120, frequency_hz: 60 };

async function catalog(ids: readonly string[]) {
  const records = new Map<string, ComponentLibraryRecord>();
  for (const id of ids) {
    const loaded = await loadComponentLibraryFile(resolve('data/components', id + '.yaml'));
    if (!loaded.ok) throw Error('Expected permitted canonical record: ' + id);
    expect(hasCurrentCanonicalVerification(loaded.value)).toBe(true);
    records.set(id, loaded.value);
  }
  return records;
}

type Intent = ArchitectureGenerationInput['requirements'];
function draft(requirements: Intent, statement: string) {
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [{ id: assumption, origin: 'project', statement }],
    requirements,
  });
  const candidate = generation.candidates.find((entry) => entry.required_roles.length === 2)!;
  expect(candidate).toBeDefined();
  return { generation, candidate };
}
type Draft = ReturnType<typeof draft>;
function select(
  { generation, candidate }: Draft,
  records: Map<string, ComponentLibraryRecord>,
  supplyId: string,
  storageId: string,
  functional?: FunctionalEngineeringContext,
) {
  const fixed = candidate.required_roles.map((role) => ({
    role_id: role.id,
    component_id: role.function === 'storage' ? storageId : supplyId,
  }));
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: [...records.values()],
    fixed_existing: fixed,
    assemblies: [],
    ...(functional
      ? {
          functional_engineering: {
            context: functional,
            instances: fixed.map((entry) => ({ id: entry.role_id, ...entry })),
          },
        }
      : {}),
  });
  const choices: SelectedRoleBinding[] = selection.roles.map(({ role, candidates }) => {
    const product = candidates.find(
      (entry) => entry.component_id === fixed.find((r) => r.role_id === role.id)?.component_id,
    )!;
    const binding = product.bindings.find(
      (entry) =>
        Object.values(entry.witness.paths).every((path) => !!path) &&
        Object.values(entry.witness.interfaces).every((port) => !!port),
    )!;
    expect(binding).toBeDefined();
    return { role_id: role.id, component_id: product.component_id!, binding_id: binding.id };
  });
  return { selection, choices };
}
type Selected = ReturnType<typeof select>;
function recommend({ selection, choices }: Selected, handoff: SystemHandoffOptions) {
  return evaluateRecommendation({
    schema_version: '1.0.0',
    sources: [{ selection, handoff }],
    construction: {
      mode: 'explicit',
      choices: [{ selection_digest: selection.result_digest, bindings: choices }],
    },
    preference: { schema_version: '1.0.0', id: 'acceptance', tiers: [] },
    context: { prices: [], owned_acquisition: [], features: [] },
  });
}
function replay(selected: Selected, handoff: SystemHandoffOptions) {
  const bound = bindProductSelection(selected.selection, selected.choices, handoff);
  const result = recommend(selected, handoff);
  const passport = result.options[0]!.passport;
  expect(passport).toEqual(evaluateInstalledSystem(bound.input, bound.catalog));
  expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
  expect(parseRecommendation(serializeRecommendation(result))).toEqual(result);
  expect(passport.result.installation_safety).toBe('not_evaluated');
  expect(passport.input.requirements.mandatory_conditions).toEqual(
    bound.input.requirements.mandatory_conditions,
  );
  expect(
    passport.component_bindings.every((entry) => hasCurrentCanonicalVerification(entry.record)),
  ).toBe(true);
  return passport;
}

const functional = (uses: FunctionalEngineeringUse[]): FunctionalEngineeringContext => ({
  version: functionalVersion,
  operating_point: functionalPoint,
  uses,
});
const paired = (binding_id: string, positive: string, negative: string, confirmed = false) => ({
  binding_id,
  verification: {
    assumption_id: assumption,
    mapping_status: 'confirmed' as const,
    mating_compatibility: confirmed ? ('confirmed' as const) : ('unresolved' as const),
    conductor_termination: 'unresolved' as const,
    assignments: [
      { conductor: 'positive' as const, point_id: positive },
      { conductor: 'negative' as const, point_id: negative },
    ],
  },
});
const range = (min: number, max: number) => ({ min, max });
const leg = (length_m: number, area_mm2 = 4) => ({
  material: 'copper',
  insulation_type: 'modeled PVC jacket',
  area_mm2,
  length_m,
  conductor_temperature_c: 25,
  resistance: {
    assumption_id: assumption,
    reference_temperature_c: 20,
    resistivity_ohm_mm2_per_m: 0.0175,
    temperature_coefficient_per_c: 0.00393,
  },
});
const modeledWires = (
  edges: readonly InstalledPowerEdge[],
  lengthById: ReadonlyMap<string, number>,
) =>
  edges.flatMap((wire) => {
    const length = lengthById.get(wire.id);
    return wire.kind === 'wire' && length !== undefined
      ? [
          {
            wire_edge_id: wire.id,
            outgoing: leg(length),
            return_leg: leg(length),
            return_basis_id: assumption,
          },
        ]
      : [];
  });
const epochDuty = (inputA: number): InstalledBatteryBasis => ({
  assumption_id: assumption,
  instance_id: 'storage',
  members: [
    { unit_id: 'epoch-model-1', component_id: epoch, publication_applicability: 'confirmed' },
  ],
  duty: { pattern: 'continuous', discharge_a: inputA, operating_envelope: 'established' },
});

describe('E1 modeled installations with current canonical product authority', () => {
  it('A keeps the installed 120 V AC return, PE and operating evidence separate from the storage duty and source protection', async () => {
    const records = await catalog([battleBorn, samlex]);
    const intent = draft(
      {
        id: 'acceptance.a.inversion',
        fixed_house_voltage_v: 12,
        loads: [{ id: 'ac', domain: ac, required_power_w: 60 }],
        charging_sources: [],
        storage: { required: true, minimum_nominal_energy_wh: 100 },
        operating_point: {
          version: point,
          ac_supply: 'inversion',
          coincident_load_ids: ['ac'],
          external_supplies: [],
        },
      },
      'Modeled exercise only: 120 V 60 Hz single phase, 60 W / 75 VA load, assumed 80% loaded inversion efficiency, room-temperature 12 V battery, copper DC pair and independent AC line/neutral. PE runs separately and grants no operating return. Proposed 0.45 m battery lead and 1.0 m inverter/load runs. External protection and fault duty are unestablished.',
    );
    const role = intent.candidate.required_roles.find((r) => r.function !== 'storage')!.id;
    const context = functional([
      {
        id: 'inverter',
        instance_id: role,
        function_id: 'function.inverter_charger',
        power_path_id: 'function.inverter_charger.invert',
        mode: 'inversion',
        direction: 'forward',
        input_voltage_v: 12,
        output_voltage_v: 120,
        frequency_hz: 60,
        output_power_w: 60,
        apparent_power_va: 75,
        power_factor: 0.8,
        ac_relationship: 'single_phase',
        neutral_bond_state: 'closed',
        rating_basis: 'continuous',
        efficiency_assumption: {
          fraction: 0.8,
          rationale: 'Modeled loaded efficiency, no source rating or measurement',
        },
        conditions: [],
      },
      {
        id: 'battery',
        instance_id: 'storage',
        function_id: 'function.battery',
        mode: 'discharge',
        direction: 'forward',
        current_a: 6.25,
        output_voltage_v: 12,
        rating_basis: 'continuous',
        temperature_c: 25,
        temperature_point: 'battery_cell',
        series_count: 1,
        parallel_count: 1,
        conditions: [],
      },
    ]);
    const selected = select(intent, records, samlex, battleBorn, context);
    const bound = bindProductSelection(selected.selection, selected.choices).input.architecture
      .power_topology;
    const acOutput = bound.bindings.find(
      (b) => b.instance_id === role && b.port_id === 'source.load',
    )!;
    const dcInput = bound.bindings.find(
      (b) => b.instance_id === role && b.port_id === 'source.battery',
    )!;
    const battery = bound.bindings.find((b) => b.instance_id === 'storage')!;
    const length = new Map(
      bound.edges
        .filter((wire) => wire.kind === 'wire')
        .map((wire) => [wire.id, wire.from === battery.id || wire.to === battery.id ? 0.45 : 1]),
    );
    const handoff: SystemHandoffOptions = {
      functional_engineering: context,
      fitted_wiring: {
        connection_verifications: [
          paired(battery.id, 'battery.positive-flag', 'battery.negative-flag'),
          paired(dcInput.id, 'battery.positive', 'battery.negative'),
          {
            binding_id: acOutput.id,
            verification: {
              assumption_id: assumption,
              mapping_status: 'confirmed',
              mating_compatibility: 'unresolved',
              conductor_termination: 'unresolved',
              assignments: [
                { conductor: 'ac_line', point_id: 'load.line' },
                { conductor: 'ac_neutral', point_id: 'load.neutral' },
                { conductor: 'equipment_ground', point_id: 'load.ground' },
              ],
            },
          },
        ],
        fitted_conductors: modeledWires(bound.edges, length),
        source_protection: { inventory: 'partial', assumption_id: assumption },
      },
    };
    const passport = replay(selected, handoff);
    expect(passport.result.status).toBe('unresolved');
    expect(passport.functional_engineering?.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'inverter.power_factor', truth: 'YES' }),
      ]),
    );
    expect(
      passport.calculations.some(
        (entry) =>
          entry.id.startsWith('conversion:supply.') &&
          (entry.output as { inputPowerW?: number }).inputPowerW === 75 &&
          (entry.output as { currentA?: number }).currentA === 6.25,
      ),
    ).toBe(true);
    const swapped = structuredClone(handoff) as {
      fitted_wiring: {
        connection_verifications: NonNullable<
          FittedWiringHandoff['connection_verifications']
        >[number][];
      };
    };
    swapped.fitted_wiring.connection_verifications[2] = {
      binding_id: acOutput.id,
      verification: {
        assumption_id: assumption,
        mapping_status: 'confirmed',
        mating_compatibility: 'unresolved',
        conductor_termination: 'unresolved',
        assignments: [{ conductor: 'ac_neutral', point_id: 'load.ground' }],
      },
    };
    const incorrectReturn = recommend(selected, swapped);
    expect(incorrectReturn.options[0]!.passport.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'connection:' + acOutput.id, status: 'blocked' }),
      ]),
    );
    captureEngineeringProof(
      'real-system-a',
      { ...selected, handoff, passport, adverse: incorrectReturn.options[0]!.passport },
      proofAuthority,
    );
  });

  it('Solar consumes exact SmartSolar operating limits and preserves the unresolved cold-array and tracker evidence', async () => {
    const records = await catalog([epoch, victron, newpowa]);
    const intent = draft(
      {
        id: 'acceptance.solar.two-in-series',
        fixed_house_voltage_v: 24,
        loads: [{ id: 'dc', domain: dc(24), required_power_w: 96 }],
        charging_sources: [
          {
            id: 'sun',
            kind: 'solar',
            domain: { kind: 'pv_dc', nominal_voltage_v: 41.48 },
            required_output_power_w: 96,
          },
        ],
        storage: { required: true, minimum_nominal_energy_wh: 100 },
        operating_point: { version: point, coincident_load_ids: ['dc'], external_supplies: [] },
      },
      'Modeled exercise only: two exact modules at the retained STC reference, 38 V at controller, 26 V at battery terminal, 120 W available PV and 80% modeled conversion efficiency. 24 V class at 25 C and 1200 m. 2 m PV lead pair and 0.6 m charger output pair. No cold voltage, connector model, field fault evidence or tracker verification assumed.',
    );
    const selected = select(intent, records, victron, epoch);
    const bound = bindProductSelection(selected.selection, selected.choices).input.architecture
      .power_topology;
    const path = bound.edges.find((edge) => edge.kind === 'power_path')!;
    if (path.kind !== 'power_path') throw Error('expected selected solar path');
    const terminal = 'smartsolar.pv-input';
    const batteryTerminal = 'smartsolar.battery-output';
    const modulePort = 'source.pv-output';
    const modules = ['module.1', 'module.2'];
    const pv = (instance_id: string, port_id: string, polarity: 'positive' | 'negative') => ({
      instance_id,
      port_id,
      polarity,
    });
    const wire = (
      id: string,
      from: ReturnType<typeof pv>,
      to: ReturnType<typeof pv>,
      length: number,
    ) => ({
      id,
      string_id: 'series',
      from,
      to,
      assumption_id: assumption,
      resistance_ohm: (length * 0.0175) / 4,
    });
    const array = {
      id: 'stc-array',
      controller_use_id: 'controller',
      cell_temperature_c: 25,
      irradiance_w_m2: 1000,
      spectrum: 'AM1.5g',
      strings: [
        {
          id: 'series',
          module_instance_ids: modules,
          tracker_id: 'modeled-pv-input',
          terminal_id: terminal,
        },
      ],
    };
    const scenario: InstalledPvScenario = {
      version: 'installed-pv-scenario.v3',
      controller_instance_id: path.instance_id,
      module_instances: {
        series: modules.map((instance_id) => ({ instance_id, port_id: modulePort })),
      },
      pv: {
        controller_id: victron,
        cell_min_c: 25,
        cell_max_c: 25,
        irradiance_w_m2: 1000,
        spectrum: 'AM1.5g',
        strings: [
          {
            id: 'series',
            module_id: newpowa,
            series_count: 2,
            tracker_id: 'modeled-pv-input',
            terminal_id: terminal,
          },
        ],
      },
      circuit: {
        version: 'installed-pv-circuit.v1',
        wires: [
          wire(
            'pv-negative',
            pv(path.instance_id, terminal, 'negative'),
            pv(modules[0]!, modulePort, 'negative'),
            2,
          ),
          wire(
            'pv-series',
            pv(modules[0]!, modulePort, 'positive'),
            pv(modules[1]!, modulePort, 'negative'),
            0.5,
          ),
          wire(
            'pv-positive',
            pv(modules[1]!, modulePort, 'positive'),
            pv(path.instance_id, terminal, 'positive'),
            2,
          ),
        ],
      },
    };
    const context = {
      ...functional([
        {
          id: 'controller',
          instance_id: path.instance_id,
          function_id: path.power_path_id,
          power_path_id: path.power_path_id,
          mode: 'charging',
          direction: 'forward',
          input_voltage_v: 38,
          output_voltage_v: 26,
          output_power_w: 96,
          conditions: [],
        },
      ]),
      arrays: [array],
    };
    const basis = {
      assumption_id: assumption,
      instance_id: path.instance_id,
      pv_binding_id: path.from,
      battery_binding_id: path.to,
      regime: 'running' as const,
      fault_present: false,
      output_enabled: true,
      ambient_temperature_c: 25,
      altitude_m: 1200,
      terminal_pv_v: 38,
      terminal_battery_v: 26,
      available_pv_w: 120,
      conversion_efficiency_fraction: 0.8,
      battery_class_v: 24,
      requested_output_a: 96 / 26,
    };
    const handoff: SystemHandoffOptions = {
      functional_engineering: context,
      installed_pv: scenario,
      pv_modules: modules.map((instance_id) => ({
        instance_id,
        record: records.get(newpowa)!,
        port_id: modulePort,
        source_endpoint_id: 'domain.source.sun',
      })),
      fitted_wiring: {
        connection_verifications: [
          paired(path.from, terminal + '.positive', terminal + '.negative'),
          paired(path.to, batteryTerminal + '.positive', batteryTerminal + '.negative'),
        ],
        pv_voltage_bases: [{ edge_id: path.id, basis }],
        fitted_conductors: modeledWires(
          bound.edges,
          new Map(
            bound.edges
              .filter((wire) => wire.kind === 'wire' && wire.from === path.to)
              .map((wire) => [wire.id, 0.6]),
          ),
        ),
        source_protection: { inventory: 'partial', assumption_id: assumption },
      },
    };
    const passport = replay(selected, handoff);
    const check = (name: string) =>
      passport.decisions.find((d) => d.id === 'pv-publication:' + path.id + ':' + name);
    expect(passport.result.status).toBe('unresolved');
    expect(check('operating_state')?.status).toBe('satisfied');
    expect(check('available_power')?.status).toBe('satisfied');
    expect(check('cold_voc')?.status).toBe('unresolved');
    expect(passport.functional_engineering?.checks).toContainEqual(
      expect.objectContaining({
        id: 'stc-array.controller_profile',
        truth: 'UNKNOWN',
      }),
    );
    expect(passport.functional_engineering?.calculations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'stc-array.series.voc', value: 48.68, unit: 'V' }),
        expect.objectContaining({ id: 'stc-array.series.vmp', value: 41.48, unit: 'V' }),
      ]),
    );
    expect(passport.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'pv-circuit:' + path.instance_id + ':series.two_pole_topology',
          status: 'satisfied',
        }),
      ]),
    );
    const nonOwner = {
      ...handoff,
      fitted_wiring: {
        ...handoff.fitted_wiring,
        pv_voltage_bases: [{ edge_id: path.id, basis: { ...basis, instance_id: 'storage' } }],
      },
    };
    expect(() => recommend(selected, nonOwner)).toThrow('exact selected path');
    const noHeadroom = {
      ...handoff,
      fitted_wiring: {
        ...handoff.fitted_wiring,
        pv_voltage_bases: [
          { edge_id: path.id, basis: { ...basis, regime: 'startup' as const, terminal_pv_v: 30 } },
        ],
      },
    };
    const start = recommend(selected, {
      ...noHeadroom,
      functional_engineering: {
        ...context,
        uses: context.uses.map((use) => ({ ...use, input_voltage_v: 30 })),
      },
    }).options[0]!.passport;
    expect(start.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'pv-publication:' + path.id + ':operating_state',
          status: 'blocked',
        }),
      ]),
    );
    captureEngineeringProof(
      'real-system-b',
      { ...selected, handoff, passport, adverse: start },
      proofAuthority,
    );
  });

  it.each([dcBreaker, acBreaker])(
    'C realizes the exact fuse/holder, switch and %s output candidate',
    async (output) => {
      const records = await catalog([epoch, meanWell, blueSea, fuse, holder, output]);
      const intent = draft(
        {
          id: 'acceptance.c.converter',
          fixed_house_voltage_v: 24,
          loads: [{ id: 'dc', domain: dc(12), required_power_w: 60 }],
          charging_sources: [],
          storage: { required: true, minimum_nominal_energy_wh: 100 },
          operating_point: { version: point, coincident_load_ids: ['dc'], external_supplies: [] },
        },
        'Modeled exercise only: 24 V to 12 V at 60 W, 80% declared loaded efficiency, 25 C ambient and 200 m elevation. Input protector at a battery-local junction (0.15 m unfused lead), then manual isolation and the converter. Separate proposed output protector. Copper runs and paired returns are modeled. Fault ranges are sensitivity inputs and require a validated source/loop basis. Terminal mating, torque and ratings remain unverified where absent.',
      );
      const role = intent.candidate.required_roles.find((r) => r.function !== 'storage')!.id;
      const context = functional([
        {
          id: 'converter',
          instance_id: role,
          function_id: 'function.dc_converter',
          power_path_id: 'function.dc_converter.forward',
          mode: 'conversion',
          direction: 'forward',
          input_voltage_v: 24,
          output_voltage_v: 12,
          output_power_w: 60,
          current_a: 5,
          temperature_c: 25,
          temperature_point: 'ambient',
          altitude_m: 200,
          rating_basis: 'continuous',
          efficiency_assumption: { fraction: 0.8, rationale: 'Explicit modeled loaded point' },
          conditions: [],
        },
      ]);
      const selected = select(intent, records, meanWell, epoch, context);
      const bound = bindProductSelection(selected.selection, selected.choices).input.architecture
        .power_topology;
      const path = bound.edges.find((edge) => edge.kind === 'power_path')!;
      const inputWire = bound.edges.find((edge) => edge.kind === 'wire' && edge.to === path.from)!;
      const outputWire = bound.edges.find((edge) => edge.kind === 'wire' && edge.from === path.to)!;
      const outputDomain = bound.bindings.find((binding) => binding.id === path.to)!.domain_id;
      const binding = (id: string, instance_id: string, port_id: string, domain_id = 'house') => ({
        id,
        instance_id,
        port_id,
        domain_id,
      });
      const wire = (id: string, from: string, to: string) => ({
        id,
        kind: 'wire' as const,
        from,
        to,
      });
      const contact = (
        id: string,
        instance_id: string,
        relationship_id: string,
        from: string,
        to: string,
      ) => ({
        id,
        kind: 'conductive' as const,
        instance_id,
        relationship_id,
        from,
        to,
      });
      const inputEdges = [
        wire('before-fuse', inputWire.from, 'fuse.line'),
        contact('input-protection', 'input-fuse', 'pole.1', 'fuse.line', 'fuse.load'),
        wire('between-protector-switch', 'fuse.load', 'switch.line'),
        {
          ...contact(
            'disconnect',
            'disconnect',
            'bluesea.6006.main-contact',
            'switch.line',
            'switch.load',
          ),
          switching_configuration_id: 'bluesea.6006.on',
          contact_operating_point: {
            assumption_id: assumption,
            maximum_voltage_v: 29.2,
            maximum_continuous_current_a: 3.2,
            continuous_rating_applicability: 'unresolved' as const,
          },
        },
        wire('converter-feed', 'switch.load', inputWire.to),
      ];
      const outputEdges = [
        wire('converter-source-lead', outputWire.from, 'breaker.line'),
        contact('output-protection', 'output-device', 'pole.1', 'breaker.line', 'breaker.load'),
        wire('breaker-after', 'breaker.load', outputWire.to),
      ];
      const supply = 'supply.dc';
      const fullyPlaced = [...inputEdges, ...outputEdges] satisfies InstalledPowerEdge[];
      const lengths = new Map([
        ['before-fuse', 0.15],
        ['between-protector-switch', 0.3],
        ['converter-feed', 0.55],
        ['converter-source-lead', 0.15],
        ['breaker-after', 0.9],
      ]);
      const runs = modeledWires(fullyPlaced, lengths);
      const outputPortDomain = output === dcBreaker ? 'dc' : 'ac';
      const wiring: FittedWiringHandoff = {
        component_instances: [
          { id: 'input-fuse', component_id: fuse, status: 'selected' },
          { id: 'input-holder', component_id: holder, status: 'selected' },
          { id: 'disconnect', component_id: blueSea, status: 'selected' },
          { id: 'output-device', component_id: output, status: 'selected' },
        ],
        bindings: [
          binding('fuse.line', 'input-fuse', 'pole.1.side_a.dc'),
          binding('fuse.load', 'input-fuse', 'pole.1.side_b.dc'),
          binding('switch.line', 'disconnect', 'disconnect.side-a'),
          binding('switch.load', 'disconnect', 'disconnect.side-b'),
          binding(
            'breaker.line',
            'output-device',
            'pole.1.side_a.' + outputPortDomain,
            outputDomain,
          ),
          binding(
            'breaker.load',
            'output-device',
            'pole.1.side_b.' + outputPortDomain,
            outputDomain,
          ),
        ],
        route_refinement: {
          version: 'fitted-route-refinement.v1',
          selection_digest: selected.selection.result_digest,
          candidate_id: intent.candidate.id,
          segments: [
            {
              wire_edge_id: inputWire.id,
              from: inputWire.from,
              to: inputWire.to,
              domain_id: 'house',
              edges: inputEdges,
            },
            {
              wire_edge_id: outputWire.id,
              from: outputWire.from,
              to: outputWire.to,
              domain_id: outputDomain,
              edges: outputEdges,
            },
          ],
        },
        fitted_conductors: runs.filter(
          (run) =>
            !['between-protector-switch', 'converter-feed', 'breaker-after'].includes(
              run.wire_edge_id,
            ),
        ),
        battery_bases: [{ bank_id: 'storage', basis: epochDuty(75 / 24) }],
        source_protection: { inventory: 'partial', assumption_id: assumption },
        installed_circuits: [
          {
            supply_id: supply,
            protective_edge_id: 'input-protection',
            assumption_id: assumption,
            working_voltage_v: range(24, 29.2),
            continuous_load_a: 3.2,
            ambient_c: 25,
            maximum_drop_v: 0.5,
            holder: { instance_id: 'input-holder', occupied_poles: 1, mounting: 'modeled' },
            fault: {
              prospective_a: range(100, 300),
              maximum_clearing_s: 0.1,
              basis_id: assumption,
              feed_endpoints: ['storage.dc'],
            },
            runs: runs.filter((run) =>
              ['between-protector-switch', 'converter-feed'].includes(run.wire_edge_id),
            ),
          },
          {
            supply_id: supply,
            protective_edge_id: 'output-protection',
            assumption_id: assumption,
            working_voltage_v: range(12, 12),
            continuous_load_a: 5,
            ambient_c: 25,
            maximum_drop_v: 0.3,
            breaker: { poles_in_series: 1 },
            runs: runs.filter((run) => run.wire_edge_id === 'breaker-after'),
          },
        ],
      };
      const passport = replay(selected, { functional_engineering: context, fitted_wiring: wiring });
      expect(
        passport.input.architecture.power_topology.fitted_route_realization?.segments,
      ).toHaveLength(2);
      expect(passport.result.status).toBe(output === dcBreaker ? 'unresolved' : 'blocked');
      expect(passport.decisions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'bank-discharge:storage', status: 'satisfied' }),
          expect.objectContaining({
            id: 'circuit:input-protection:clearing',
            status: 'unresolved',
          }),
          expect.objectContaining({
            id: 'circuit:input-protection:domain',
            status: 'satisfied',
          }),
          expect.objectContaining({
            id: 'circuit:output-protection:domain',
            status: output === dcBreaker ? 'satisfied' : 'blocked',
          }),
        ]),
      );
      expect(passport.calculations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: expect.stringMatching(/^conversion:supply.dc:/),
            output: expect.objectContaining({ inputPowerW: 75, currentA: 3.125 }),
          }),
        ]),
      );
      captureEngineeringProof(
        output === dcBreaker ? 'real-system-c-dc-breaker' : 'real-system-c-ac-breaker',
        { ...selected, wiring, passport },
        proofAuthority,
      );
    },
  );
});
