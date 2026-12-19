import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admitTestProduct,
  prepareHtmlProduct,
} from '../../ingestion/tests/fixtures/ordinary-product.js';
import type { AcFaultStudy, AcFaultStudyConditions } from '../src/ac-fault-contracts.js';
import type { InstalledAcSystem } from '../src/ac-design-contracts.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { fittedBasis } from './fixtures/e6c3-ac-products.js';
import { assignedChargerReference } from './fixtures/e6d-ac-products.js';
import {
  aboveContinuousNativeReference,
  assistTimedReference,
  automaticFallbackReference,
  coordinatedTimedReference,
  parallelStudyAt,
  qualifiedParallelReference,
} from './fixtures/e6d-completion-products.js';
import { fixtureAcFaultStudy, range } from './fixtures/e6c4-ac-fault-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

function evaluated(input: DcDesignInput) {
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const issues = candidate.scenarios?.map((row) =>
    row.recommendation.options[0]?.passport.decisions
      .filter((item) => item.status !== 'satisfied')
      .map((item) => [item.id, item.status]),
  );
  return { candidate, issues };
}

const decision = (passport: EngineeringPassport, id: string) =>
  passport.decisions.find((row) => row.id === id);
const faultId = 'installed-ac:automatic-faults';
const fittedId = 'installed-ac:fitted-energy';

function replay(
  passport: EngineeringPassport,
  edit: (system: InstalledAcSystem) => InstalledAcSystem = (system) => system,
  recordEdit: (record: ComponentLibraryRecord) => ComponentLibraryRecord = (record) => record,
  editTopology: (
    topology: EngineeringPassport['input']['architecture']['power_topology'],
  ) => EngineeringPassport['input']['architecture']['power_topology'] = (topology) => topology,
) {
  const topology = passport.input.architecture.power_topology;
  const system = topology.ac_system!;
  // Fault mutations independently recalculate live evidence. The retained
  // receipt digest by itself would reject any input change.
  const prepared = system.automatic_faults
    ? { ...system, automatic_faults: { basis: system.automatic_faults.basis } }
    : system;
  return evaluateInstalledSystem(
    {
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: editTopology({ ...topology, ac_system: edit(prepared) }),
      },
    },
    passport.component_bindings.map(({ record }) => recordEdit(record)),
  );
}

function editFaults(
  system: InstalledAcSystem,
  change: (
    basis: NonNullable<InstalledAcSystem['automatic_faults']>['basis'],
  ) => NonNullable<InstalledAcSystem['automatic_faults']>['basis'],
) {
  return { ...system, automatic_faults: { basis: change(system.automatic_faults!.basis) } };
}

function inputsOf(passport: EngineeringPassport, id: string) {
  return decision(passport, id)?.inputs as {
    receipt: {
      joint_scope_digest?: string;
      joint_study_conditions?: AcFaultStudyConditions;
      sites: readonly {
        site_id: string;
        scope_digest: string;
        instance_id: string;
        mode: string;
        status: string;
        automatic?: AcFaultStudy;
        study_conditions: AcFaultStudyConditions;
        parallel_contributions: readonly { instance_id: string; protection: { status: string } }[];
        exposures: readonly { id: string; zone: string; status: string }[];
      }[];
    };
  };
}

describe('E6D completion qualification', () => {
  it('runs an ordinary verified split transfer and timed-assist publication against fitted routes', async () => {
    const sides = [
      ['ac_line', 'Line', 'line 1'],
      ['ac_line_2', 'Line', 'line 2'],
      ['ac_neutral', 'Neutral', 'neutral'],
      ['protective_earth', 'Protective earth', 'protective earth'],
    ] as const;
    const bypassContacts = ['bypass.ac_line', 'bypass.ac_line_2', 'bypass.ac_neutral'];
    const contactList = bypassContacts.join(', ');
    const operationalPairs = ['l1 to neutral', 'l2 to neutral', 'line to line'];
    const service = (values: readonly (readonly [string, string])[]) =>
      values.map(([key, value]) => ['Single-phase AC service: ' + key, value]);
    const assist = (section: string, values: readonly (readonly [string, string])[]) =>
      values.map(([key, value]) => ['Split AC ' + section + ': ' + key, value]);
    const source = [
      ['AC input power port input', '110 to 130 VAC'],
      ['AC output power port output', '110 to 130 VAC'],
      ['DC bidirectional power port dc', '23 to 25 VDC'],
      ['DC bidirectional port dc: maximum operating current', '95 A'],
      ['DC bidirectional port dc: maximum operating power', '2200 W'],
      ['AC inversion path invert', 'From dc to output'],
      ['AC charging path charge', 'From input to dc'],
      ['AC transfer path bypass', 'From input to output'],
      ...service([
        ['equipment role', 'combined'],
        ['input port', 'input'],
        ['output port', 'output'],
        ['dc port', 'dc'],
        ['voltage range', '110 to 130 VAC'],
        ['frequency range', '59 to 61 Hz'],
        ['ambient temperature', '0 to 45 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '7200 W'],
        ['continuous apparent power', '7200 VA'],
        ['continuous RMS current', '32 A'],
        ['shore configuration', 'shore'],
        ['inverter configuration', 'inverter'],
        ['off configuration', 'off'],
      ]),
      ['Inverter: path', 'invert'],
      ['Inverter: continuous rating', '1200 W, 1500 VA, 12.5 A RMS'],
      ['Inverter: battery voltage', '23 to 25 VDC'],
      ['Inverter: maximum battery current', '65 A'],
      ['Inverter: fixed efficiency', '90%'],
      ['AC inverter: regulated output voltage', '120 to 120 VAC'],
      ['AC inverter: regulated output frequency', '60 to 60 Hz'],
      [
        'AC inverter: timed output',
        '1600 W, 1600 VA, 14 A RMS for 2 s; minimum repeat interval 60 s',
      ],
      [
        'AC inverter: timed battery input',
        '23.25 to 24.5 VDC; minimum efficiency 85%; maximum current 80 A',
      ],
      ['Charger: path', 'charge'],
      ['Charger: continuous input rating', '360 W, 360 VA, 3.1 A RMS'],
      ['Charger: input voltage', '110 to 130 VAC'],
      ['Charger: input frequency', '59 to 61 Hz'],
      ['Charger: input power factor', '1'],
      ['Charger: battery voltage', '23 to 25 VDC'],
      ['Charger: maximum charge current', '40 A'],
      ['Charger: maximum charge power', '960 W'],
      ['Charger: fixed efficiency', '80%'],
      ['Charger: voltage regulation', 'Bulk at 24 VDC; reverse current blocked'],
      ['Charger: shared input response', 'Reduces charging when AC input is limited'],
      ['Split AC charger: input connections', 'L1 to neutral, L2 to neutral'],
      ['Split AC charger: input current waveform', 'Sinusoidal in phase with voltage'],
      ['Pass-through: path', 'bypass'],
      ['Pass-through: continuous rating', '7200 W, 7200 VA, 32 A RMS'],
      ['Pass-through: input voltage', '110 to 130 VAC'],
      ['Pass-through: input frequency', '59 to 61 Hz'],
      ['Shared AC input: continuous rating', '7200 W, 7200 VA, 32 A RMS'],
      ['Power assist: mode', 'fictional-opposed-synchronous-assist'],
      ['Power assist: external sources', 'Shore'],
      ['Power assist: input voltage', '110 to 130 VAC'],
      ['Power assist: input frequency', '59 to 61 Hz'],
      ['Power assist: synchronization', 'Tracks the selected external source'],
      ['Power assist: export', 'Prevents reverse power flow'],
      ['Power assist: charger response', 'Reduces charging and restores it after assistance'],
      ['Power assist: external input rating', '7200 W, 7200 VA, 32 A RMS'],
      ['Power assist: inverter contribution', '1000 W, 1000 VA, 9 A RMS'],
      ['Power assist: combined output rating', '7200 W, 7200 VA, 32 A RMS'],
      [
        'Power assist: current injection',
        'In phase at the output terminals; inverter path invert; charger path charge; bypass path bypass; output 110 to 130 VAC',
      ],
      ...assist('assist boundary', [
        ['external input', '15 A RMS on line 1; 15 A RMS on line 2; 20 A RMS on neutral'],
        ['inverter contribution', '9 A RMS on line 1; 9 A RMS on line 2; 9 A RMS on neutral'],
        ['combined output', '32 A RMS on line 1; 32 A RMS on line 2; 32 A RMS on neutral'],
      ]),
      ...assist('timed assist', [
        ['external source', 'Shore'],
        ['load connections', operationalPairs.join(', ')],
        ['maximum duration', '2 s'],
        ['minimum repeat interval', '60 s'],
        ['external response', 'Continuous source envelope'],
        ['charger response', 'Already disabled'],
      ]),
      ...assist('assist fault isolation', [
        ['response', 'Blocks output fault current at input'],
        ['bypass path', 'bypass'],
        ['isolated bypass contacts', contactList],
        ['rated voltage', '110 to 250 VAC'],
        ['rated frequency', '59 to 61 Hz'],
        ['input prospective current', '1 to 1000 A RMS'],
        ['output prospective current', '1 to 1100 A RMS'],
        ['maximum clearing time', '0.04 s'],
        ['input test power factor', '0.1 to 1 PF'],
        ['output test power factor', '0.1 to 1 PF'],
        ['test basis', 'Published RMS power-factor test'],
      ]),
      ['Split AC supply: connection', 'Split phase'],
      ['Split AC supply: phase relationship', '180 degrees'],
      ['Split AC supply: line-to-line voltage', '240 to 240 VAC'],
      ['Split AC supply: line 1 current', '15 A RMS'],
      ['Split AC supply: line 2 current', '15 A RMS'],
      ['Split AC supply: neutral current', '20 A RMS'],
      ['Split AC pass-through: external sources', 'Shore'],
      ['Split AC pass-through: service', 'Split phase only'],
      [
        'Split AC pass-through: input line limits',
        '15 A RMS on line 1; 15 A RMS on line 2; 20 A RMS on neutral',
      ],
      [
        'Split AC pass-through: bypass line limits',
        '15 A RMS on line 1; 15 A RMS on line 2; 20 A RMS on neutral',
      ],
      [
        'Split AC pass-through: output line limits',
        '32 A RMS on line 1; 32 A RMS on line 2; 32 A RMS on neutral',
      ],
      [
        'Split AC pass-through: shore inverter isolation',
        'Configuration shore physically opens the inverter output on path invert',
      ],
      ...['input', 'output'].flatMap((port) => [
        ...operationalPairs.flatMap((pair) => [
          [
            'Split AC port ' + port + ' pair ' + pair + ': voltage',
            pair === 'line to line' ? '220 to 260 VAC' : '110 to 130 VAC',
          ],
          ['Split AC port ' + port + ' pair ' + pair + ': frequency', '59 to 61 Hz'],
        ]),
        ...sides.flatMap(([leg, generic, specific]) => {
          const point = port + '.' + leg;
          return [
            ['Connection point ' + point + ' on port ' + port, 'Field conductor terminal'],
            ['Terminal ' + point + ': conductor role', generic],
            ['Split AC port ' + port + ': ' + specific + ' terminal', point],
            point === 'output.ac_line'
              ? [
                  'Terminal ' + point + ': continuous AC current at ambient',
                  '45 A RMS at 0 to 45 °C',
                ]
              : ['Terminal ' + point + ': continuous AC current', '45 A RMS'],
            ['Terminal ' + point + ': working AC voltage', '300 VAC'],
            ['Terminal ' + point + ': AC fault energy withstand', '900 A²s'],
          ];
        }),
      ]),
      ...['positive', 'negative'].flatMap((leg) => [
        ['Connection point dc.' + leg + ' on port dc', 'Field conductor terminal'],
        ['Terminal dc.' + leg + ': conductor role', leg],
        ['Terminal dc.' + leg + ': working DC voltage', '60 VDC'],
        ['Terminal dc.' + leg + ': continuous DC current', '95 A'],
        ['Terminal dc.' + leg + ': DC fault energy withstand', '900 A²s'],
      ]),
      ...[
        ...['input', 'output'].flatMap((port) => sides.map(([leg]) => port + '.' + leg)),
        'dc.positive',
        'dc.negative',
      ].flatMap((point) => [
        ['Terminal ' + point + ': terminal mating family', 'fictional compression terminal'],
        ['Terminal ' + point + ': conductor material', 'Copper'],
        ['Terminal ' + point + ': conductor area', '1 to 25 mm²'],
        ['Terminal ' + point + ': insulation type', 'fictional jacket'],
        ['Terminal ' + point + ': operating ambient temperature', '0 to 45 °C'],
        ['Terminal ' + point + ': terminal rating temperature', '75 °C'],
        ['Terminal ' + point + ': maximum conductor temperature', '90 °C'],
        ['Connection point ' + point + ' tightening torque', '1 to 2 N·m'],
      ]),
      ...sides.map(([leg]) => [
        'Conductive contact ' +
          (leg === 'protective_earth' ? 'pe.protective_earth' : 'bypass.' + leg),
        'Connection point input.' + leg + ' to connection point output.' + leg,
      ]),
      [
        'Conductive contact bond',
        'Connection point output.ac_neutral to connection point output.protective_earth',
      ],
      ...[...bypassContacts, 'pe.protective_earth', 'bond'].flatMap((id) => [
        [
          'AC contact ' + id + ': operating limits',
          '110 to 260 VAC; 59 to 61 Hz; 32 A RMS' +
            (id === 'bypass.ac_line' ? '; ambient 0 to 45 °C' : ''),
        ],
        ...operationalPairs.flatMap((pair) => [
          [
            'Split AC contact ' + id + ' pair ' + pair + ': voltage',
            pair === 'line to line' ? '220 to 260 VAC' : '110 to 130 VAC',
          ],
          ['Split AC contact ' + id + ' pair ' + pair + ': frequency', '59 to 61 Hz'],
        ]),
      ]),
      ['Switch controlled contacts', contactList + ', bond'],
      ['Switch position shore', contactList],
      ['Switch position inverter', 'bond'],
      ['Switch position off', 'none'],
      ['AC connection service: neutral switching', 'Switched'],
      ['AC connection service: reverse feed isolation', 'Positive isolation between sources'],
      ['AC connection service: bond relationship', 'bond'],
      ...['AC transition external: '].flatMap((prefix) => [
        [prefix + 'prior source', 'Utility inlet'],
        [prefix + 'next source', 'Battery inverter'],
        [prefix + 'prior position', 'shore'],
        [prefix + 'next position', 'inverter'],
        [prefix + 'contact sequence', 'Opens before closing'],
        [prefix + 'maximum interruption', '18 ms'],
        [prefix + 'activation', 'Operator initiated'],
      ]),
    ] as readonly (readonly [string, string])[];
    const prepared = await prepareHtmlProduct(
      'Larch Synchronous Converter',
      'LS-32',
      source,
      'Fictional Larch Controls',
      'metadata',
    );
    const root = await mkdtemp(join(tmpdir(), 'ordinary-timed-assist-'));
    try {
      const approval = {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'capabilities',
          'power_paths',
          'conductive_relationships',
          'switching',
          'ac_equipment',
        ],
        category: 'other',
        product_role: 'inverter_charger' as const,
      };
      const ordinary = await admitTestProduct(prepared, root, approval);
      expect(
        ordinary.verified.connection_points?.find(({ id }) => id === 'output.ac_line'),
      ).toMatchObject({
        termination_rating: {
          attribute_conditions: { continuous_a: { ambient_c: { min: 0, max: 45 } } },
        },
      });
      expect(ordinary.verified.ac_equipment?.power_assist).toMatchObject({
        timed_split_phase: { source: 'shore', duration_s: 2, minimum_repeat_interval_s: 60 },
        input_fault_isolation: { relationship_ids: bypassContacts },
      });
      expect(
        ordinary.verified.ac_equipment?.contact_operating_ranges?.['bypass.ac_line'],
      ).toMatchObject({
        continuous_a: 32,
        attribute_conditions: { continuous_a: { ambient_c: { min: 0, max: 45 } } },
      });
      expect(
        ordinary.verified.ac_equipment?.split_phase?.passthrough?.inverter_isolation,
      ).toMatchObject([{ mode: 'shore', configuration_id: 'shore', inversion_path_id: 'invert' }]);
      const reference = assistTimedReference();
      const owner = reference.catalog.find(({ ac_equipment }) => ac_equipment?.power_assist)!;
      // Resolve the independently authored project once. Re-evaluate its
      // exact wiring and scheduled occurrence with the ordinary publication
      // at the same installation instance. This avoids unrelated inventory
      // search and leaves the original project scope and quantities intact.
      const result = evaluated(reference);
      const event = result.candidate.scenarios?.find(
        (row) =>
          row.fitted_ac &&
          'incremental_event_w' in row.fitted_ac &&
          row.fitted_ac.incremental_event_w === 60,
      );
      const baseline = event?.recommendation.options[0]?.passport;
      expect(baseline, JSON.stringify(result.issues)).toBeDefined();
      const input = JSON.parse(
        JSON.stringify(baseline!.input, (_key, value) =>
          value === owner.id ? ordinary.verified.id : value,
        ),
      ) as EngineeringPassport['input'];
      const topology = input.architecture.power_topology;
      const system = topology.ac_system!;
      const faultBasis = system.automatic_faults!.basis;
      const evaluatedProduct = (replacement: ComponentLibraryRecord, basis = faultBasis) =>
        evaluateInstalledSystem(
          {
            ...input,
            architecture: {
              ...input.architecture,
              power_topology: {
                ...topology,
                ac_system: { ...system, automatic_faults: { basis } },
              },
            },
          },
          baseline!.component_bindings.map(({ record }) =>
            record.id === owner.id ? replacement : record,
          ),
        );
      const beforeAssociation = evaluatedProduct(ordinary.verified);
      const isolationId = 'installed-ac:assist-input-fault-isolation';
      expect(decision(beforeAssociation, isolationId)?.status).toBe('unresolved');
      const scope = inputsOf(beforeAssociation, faultId).receipt;
      expect(scope.joint_scope_digest).toBeDefined();
      expect(scope.joint_study_conditions).toBeDefined();
      // The separately authored fictional output study supplies the same
      // numerical fault and let-through bounds. Project review associates it
      // with the resolved scope and conditions of this exact fitted variant.
      const associated = {
        ...faultBasis,
        assist_output_study: {
          ...faultBasis.assist_output_study!,
          scope_digest: scope.joint_scope_digest!,
          electrical_conditions: {
            ...faultBasis.assist_output_study!.electrical_conditions,
            source_response_digest: scope.joint_study_conditions!.source_response_digest,
            path_impedance_digest: scope.joint_study_conditions!.path_impedance_digest,
            interruption_assumptions_digest:
              scope.joint_study_conditions!.interruption_assumptions_digest,
          },
        },
      };
      const passport = evaluatedProduct(ordinary.verified, associated);
      const fitted = decision(passport, fittedId);
      expect(
        fitted?.status,
        JSON.stringify({
          fitted: fitted?.status,
          decisions: passport.decisions
            .filter(({ id, status }) => id.startsWith('installed-ac:') && status !== 'satisfied')
            .map(({ id, status }) => [id, status]),
        }),
      ).toBe('satisfied');
      expect(decision(passport, 'installed-ac:operating.split_phase_transient')?.status).toBe(
        'satisfied',
      );
      expect(decision(passport, isolationId)?.status).toBe('satisfied');
      const sourceSite = inputsOf(passport, faultId).receipt.sites.find(
        ({ site_id }) => site_id === 'shore/l1_neutral/ac.shore/source',
      )!;
      expect(sourceSite.automatic).toBeDefined();
      const expanded = evaluatedProduct(ordinary.verified, {
        ...associated,
        explicit_studies: [
          ...(associated.explicit_studies ?? []),
          {
            site_id: sourceSite.site_id,
            scope_digest: sourceSite.scope_digest,
            electrical_conditions: {
              frequency_hz: faultBasis.frequency_hz,
              ambient_c: faultBasis.ambient_c,
              conductor_temperature_c: faultBasis.conductor_temperature_c,
              maximum_clearing_s: faultBasis.maximum_clearing_s,
              source_response_digest: sourceSite.study_conditions.source_response_digest,
              path_impedance_digest: sourceSite.study_conditions.path_impedance_digest,
              interruption_assumptions_digest:
                sourceSite.study_conditions.interruption_assumptions_digest,
            },
            study: {
              ...fixtureAcFaultStudy(faultBasis.assumption_id, range(120, 120)),
              prospective_a: range(550, 1050),
            },
          },
        ],
      });
      expect(decision(expanded, isolationId)?.status).toBe('blocked');
      const pending = evaluatedProduct(ordinary.unverified);
      expect(decision(pending, fittedId)?.status).not.toBe('satisfied');
      const bypassReference = assignedChargerReference('l1_neutral', { combined: true });
      const bypassOwner = bypassReference.catalog.find(
        ({ ac_equipment }) => ac_equipment?.role === 'combined',
      )!;
      const bypassProject = evaluated(bypassReference);
      const bypassBaseline = bypassProject.candidate.scenarios
        ?.map((row) => row.recommendation.options[0]?.passport)
        .find((row) => row?.input.architecture.power_topology.ac_system?.point.source === 'shore');
      expect(bypassBaseline, JSON.stringify(bypassProject.issues)).toBeDefined();
      const evaluateBypass = (replacement: ComponentLibraryRecord) => {
        const input = JSON.parse(
          JSON.stringify(bypassBaseline!.input, (_key, value) =>
            value === bypassOwner.id ? replacement.id : value,
          ),
        ) as EngineeringPassport['input'];
        return evaluateInstalledSystem(
          input,
          bypassBaseline!.component_bindings.map(({ record }) =>
            record.id === bypassOwner.id ? replacement : record,
          ),
        );
      };
      const withoutIsolation = await admitTestProduct(
        await prepareHtmlProduct(
          'Larch Shore Converter Fixed Bypass',
          'LR-26',
          source.filter(([label]) => label !== 'Split AC pass-through: shore inverter isolation'),
          'Fictional Larch Controls',
          'table',
        ),
        root,
        {
          approved_fields: [
            'ports',
            'connection_points',
            'physical_connection_model',
            'capabilities',
            'power_paths',
            'conductive_relationships',
            'switching',
            'ac_equipment',
          ],
          category: 'other',
          product_role: 'inverter_charger',
        },
      );
      const bypassPassport = evaluateBypass(ordinary.verified);
      const bypassWithoutIsolation = evaluateBypass(withoutIsolation.verified);
      const transferId = 'installed-ac:transfer';
      expect(decision(bypassPassport, transferId)?.status).toBe('satisfied');
      expect(decision(bypassWithoutIsolation, transferId)?.status).toBe('blocked');
      expect(
        decision(bypassWithoutIsolation, 'installed-ac:isolation.shore.inverter')?.status,
      ).toBe('blocked');
      const restrictedPath = join(root, 'restricted');
      await mkdir(restrictedPath);
      const restricted = await admitTestProduct(
        await prepareHtmlProduct(
          prepared.intake.product_model,
          prepared.intake.manufacturer_part_number!,
          source.map(([name, value]) => [
            name,
            name === 'Terminal output.ac_line: continuous AC current at ambient'
              ? '45 A RMS at 0 to 10 °C'
              : value,
          ]),
          prepared.intake.manufacturer,
          'metadata',
        ),
        restrictedPath,
        approval,
      );
      const outsideTerminalScope = evaluatedProduct(restricted.verified, associated);
      expect(decision(outsideTerminalScope, fittedId)?.status).not.toBe('satisfied');
      expect(outsideTerminalScope.result.warnings).toContainEqual(
        expect.objectContaining({
          code: 'published_rating_conditions_outside_scope',
          message: expect.stringContaining('connection_points.output.ac_line.termination_rating'),
        }),
      );
      const restrictedContactPath = join(root, 'restricted-contact');
      await mkdir(restrictedContactPath);
      const restrictedContact = await admitTestProduct(
        await prepareHtmlProduct(
          prepared.intake.product_model,
          prepared.intake.manufacturer_part_number!,
          source.map(([name, value]) => [
            name,
            name === 'AC contact bypass.ac_line: operating limits'
              ? '110 to 260 VAC; 59 to 61 Hz; 1 A RMS; ambient 0 to 10 °C'
              : value,
          ]),
          prepared.intake.manufacturer,
        ),
        restrictedContactPath,
        approval,
      );
      const outsideContactScope = evaluatedProduct(restrictedContact.verified, associated);
      expect(decision(outsideContactScope, fittedId)?.status).toBe('unresolved');
      const contactId = 'installed-ac:contact-rating.shore.ac.combined.bypass.ac_line';
      expect(decision(outsideContactScope, contactId)).toMatchObject({
        status: 'unresolved',
        inputs: { applicable_limit_a: null, current_applicability: { status: 'outside_scope' } },
      });
      captureEngineeringProof('ordinary-fitted-timed-assist', {
        source,
        review: ordinary.review,
        passport,
        unassociated_fault_isolation: decision(beforeAssociation, isolationId),
        wider_input_study: decision(expanded, isolationId),
        pre_verification_fitted_energy: decision(pending, fittedId),
        pass_through_without_assist: bypassPassport,
        without_isolation_publication: withoutIsolation.review,
        absent_pass_through_isolation: decision(bypassWithoutIsolation, transferId),
        restricted_terminal_publication: restricted.review,
        outside_terminal_scope: outsideTerminalScope,
        restricted_contact_publication: restrictedContact.review,
        outside_contact_scope: outsideContactScope,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 420_000);
  it('qualifies a verified ordinary split inverter on an actual timed AC and battery occurrence', async () => {
    const outputPoints = [
      ['output.ac_line', 'Line', 'line 1'],
      ['output.ac_line_2', 'Line', 'line 2'],
      ['output.ac_neutral', 'Neutral', 'neutral'],
      ['output.protective_earth', 'Protective earth', 'protective earth'],
    ];
    const rows = [
      ['AC output power port output', '112 to 126 VAC'],
      ['DC input power port dc', '23 to 25 VDC'],
      ['DC input port dc: maximum operating current', '65 A'],
      ['DC input port dc: maximum operating power', '1560 W'],
      ['DC operating service load at port dc: service type', 'Draws from the circuit'],
      ['DC operating service load at port dc: operating voltage', '23 to 25 VDC'],
      ['DC operating service load at port dc: maximum receiving current', '65 A'],
      ['AC inversion path invert', 'From dc to output'],
      ...[
        ['equipment role', 'inverter'],
        ['output port', 'output'],
        ['dc port', 'dc'],
        ['voltage range', '112 to 126 VAC'],
        ['frequency range', '59 to 61 Hz'],
        ['ambient temperature', '0 to 40 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '990 W'],
        ['continuous apparent power', '990 VA'],
        ['continuous RMS current', '16 A'],
      ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
      ['Inverter: path', 'invert'],
      ['Inverter: continuous rating', '990 W, 990 VA, 16 A RMS'],
      ['Inverter: battery voltage', '23 to 25 VDC'],
      ['Inverter: maximum battery current', '65 A'],
      ['Inverter: fixed efficiency', '90%'],
      ['AC inverter: regulated output voltage', '120 to 120 VAC'],
      ['AC inverter: regulated output frequency', '60 to 60 Hz'],
      [
        'AC inverter: timed output',
        '1380 W, 1740 VA, 14.5 A RMS for 2 s; minimum repeat interval 60 s',
      ],
      [
        'AC inverter: timed battery input',
        '23.25 to 24.5 VDC; minimum efficiency 90%; maximum current 60 A',
      ],
      ['Split AC supply: connection', 'Split phase'],
      ['Split AC supply: phase relationship', '180 degrees'],
      ['Split AC supply: line-to-line voltage', '240 to 240 VAC'],
      ['Split AC supply: line 1 current', '16 A RMS'],
      ['Split AC supply: line 2 current', '16 A RMS'],
      ['Split AC supply: neutral current', '16 A RMS'],
      [
        'Split AC inverter: timed line duty',
        '16 A RMS on line 1; 16 A RMS on line 2; 16 A RMS on neutral for 2 s; minimum repeat interval 60 s',
      ],
      ...['l1 to neutral', 'l2 to neutral', 'line to line'].flatMap((pair) => [
        [
          'Split AC port output pair ' + pair + ': voltage',
          pair === 'line to line' ? '225 to 255 VAC' : '110 to 130 VAC',
        ],
        ['Split AC port output pair ' + pair + ': frequency', '59 to 61 Hz'],
      ]),
      [
        'Conductive contact bond',
        'Connection point output.ac_neutral to connection point output.protective_earth',
      ],
      ['AC connection service: bond relationship', 'bond'],
      ...outputPoints.flatMap(([id, generic, specific]) => [
        ['Connection point ' + id + ' on port output', 'Field conductor terminal'],
        ['Terminal ' + id + ': conductor role', generic],
        ['Split AC port output: ' + specific + ' terminal', id],
        ...(generic === 'Protective earth'
          ? []
          : [['Terminal ' + id + ': continuous AC current', '60 A RMS']]),
        ['Terminal ' + id + ': working AC voltage', '300 VAC'],
        ['Terminal ' + id + ': AC fault energy withstand', '900 A²s'],
      ]),
      ...['positive', 'negative'].flatMap((role) => [
        ['Connection point dc.' + role + ' on port dc', 'Field conductor terminal'],
        ['Terminal dc.' + role + ': conductor role', role],
        ['Terminal dc.' + role + ': working DC voltage', '60 VDC'],
        ['Terminal dc.' + role + ': continuous DC current', '95 A'],
        ['Terminal dc.' + role + ': DC fault energy withstand', '900 A²s'],
      ]),
      ...[...outputPoints.map(([id]) => id), 'dc.positive', 'dc.negative'].flatMap((id) => [
        ['Terminal ' + id + ': terminal mating family', 'fictional compression terminal'],
        ['Terminal ' + id + ': conductor material', 'Copper'],
        ['Terminal ' + id + ': conductor area', '1 to 25 mm²'],
        ['Terminal ' + id + ': insulation type', 'fictional jacket'],
        ['Terminal ' + id + ': operating ambient temperature', '0 to 40 °C'],
        ['Terminal ' + id + ': terminal rating temperature', '75 °C'],
        ['Terminal ' + id + ': maximum conductor temperature', '90 °C'],
        ['Connection point ' + id + ' tightening torque', '1 to 2 N·m'],
      ]),
    ] as readonly (readonly [string, string])[];
    const prepared = await prepareHtmlProduct(
      'Kestrel Dual Line Converter',
      'KT-1500',
      rows,
      'Fictional Kestrel Equipment',
      'metadata',
      'engineering-ingestion-contract.v4',
    );
    const root = await mkdtemp(join(tmpdir(), 'fitted-timed-inverter-source-'));
    try {
      const ordinary = await admitTestProduct(prepared, root, {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'capabilities',
          'power_paths',
          'conductive_relationships',
          'ac_equipment',
        ],
        category: 'other',
        product_role: 'inverter',
      });
      expect(ordinary.verified.ac_equipment?.split_phase?.timed_inversion).toMatchObject({
        l1_a: 16,
        l2_a: 16,
        neutral_a: 16,
        duration_s: 2,
        minimum_repeat_interval_s: 60,
      });
      const reference = aboveContinuousNativeReference();
      const origin = reference.catalog.find(
        ({ ac_equipment }) => ac_equipment?.role === 'inverter',
      )!;
      const { catalog, ...project } = reference;
      // Only the exact selected product identity changes. The independently
      // defined occurrences, wire measurements and project source studies
      // retain their original values.
      const selected = JSON.parse(
        JSON.stringify(project, (_key, value) =>
          value === origin.id ? ordinary.verified.id : value,
        ),
      ) as Omit<DcDesignInput, 'catalog'>;
      const result = evaluated({
        ...selected,
        catalog: catalog.map((item) => (item.id === origin.id ? ordinary.verified : item)),
      });
      const occurrence = result.candidate.scenarios?.find(
        ({ demand }) => demand.ac?.requested_w === 1020,
      );
      const passport = occurrence?.recommendation.options[0]?.passport;
      expect(passport, JSON.stringify(result.issues)).toBeDefined();
      expect(decision(passport!, fittedId)).toMatchObject({ status: 'satisfied' });
      expect(decision(passport!, 'installed-ac:startup-dc.basis')).toMatchObject({
        status: 'satisfied',
      });
      expect(
        decision(passport!, 'installed-ac:startup-dc.receiving-voltage.ac.inverter'),
      ).toMatchObject({
        status: 'satisfied',
      });
      const pending = replay(passport!, undefined, (product) =>
        product.id === ordinary.verified.id ? ordinary.unverified : product,
      );
      expect(decision(pending, fittedId)?.status).not.toBe('satisfied');
      captureEngineeringProof('ordinary-fitted-timed-inversion', {
        source: rows,
        review: ordinary.review,
        passport,
        pre_verification_fitted_energy: decision(pending, fittedId),
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 240_000);
  it('qualifies the exact unequal pair with independent and joint fault envelopes', () => {
    const { candidate, issues } = evaluated(qualifiedParallelReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const row = candidate.scenarios![0]!;
    const passport = row.recommendation.options[0]!.passport;
    expect(row.demand.ac?.coordinated_inverters?.map((unit) => unit.ac_output_w)).toEqual([
      expect.closeTo(288.07, 2),
      expect.closeTo(192.04, 2),
    ]);
    const sites = inputsOf(passport, faultId).receipt.sites;
    expect(sites).toHaveLength(36);
    expect(
      sites.every(
        (site) =>
          site.status === 'satisfied' &&
          site.parallel_contributions.every(
            (contributor) => contributor.protection.status === 'satisfied',
          ),
      ),
    ).toBe(true);
    expect(sites.some((site) => site.exposures.some((part) => part.zone === 'shared'))).toBe(true);
    const missing = replay(passport, (system) =>
      editFaults(system, (basis) => ({ ...basis, parallel_output_studies: [] })),
    );
    expect(decision(missing, faultId)?.status).toBe('unresolved');
    const omittedUnit = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((study) => ({
          ...study,
          contributors: study.contributors.map(() => study.contributors[0]!),
        })),
      })),
    );
    expect(decision(omittedUnit, faultId)?.status).toBe('unresolved');
    const overlapOnly = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((entry) => {
          const { let_through: _missing, ...study } = entry.study;
          return { ...entry, study };
        }),
      })),
    );
    expect(decision(overlapOnly, faultId)?.status).toBe('unresolved');
    const stale = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        cables: basis.cables.map((cable) => ({
          ...cable,
          resistance_ohm_per_m: range(
            cable.resistance_ohm_per_m.min * 2,
            cable.resistance_ohm_per_m.max * 2,
          ),
        })),
      })),
    );
    expect(decision(stale, faultId)?.status).toBe('unresolved');
    const wrongSite = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        parallel_output_studies: basis.parallel_output_studies!.map((study, index) =>
          index === 0
            ? { ...study, scope_digest: basis.parallel_output_studies![1]!.scope_digest }
            : study,
        ),
      })),
    );
    expect(decision(wrongSite, faultId)?.status).toBe('unresolved');
    const limitedWithstand = replay(passport, (system) => ({
      ...system,
      leads: system.leads.map((lead) =>
        lead.id === 'ac.main-feeder.ac_line'
          ? {
              ...lead,
              leg: { ...lead.leg, thermal: { ...lead.leg.thermal!, withstand_a2s: 100 } },
            }
          : lead,
      ),
    }));
    const failed = inputsOf(limitedWithstand, faultId).receipt.sites;
    expect(
      failed.some(
        (site) =>
          site.exposures.some(
            (part) =>
              part.id === 'ac.main-feeder.ac_line' &&
              part.zone === 'shared' &&
              part.status === 'unresolved',
          ) && site.parallel_contributions.every((unit) => unit.protection.status === 'satisfied'),
      ),
    ).toBe(true);
    const noSourceCoverage = replay(passport, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        sources: basis.sources.map((row) => {
          if (row.source_instance_id !== 'ac.inverter.secondary') return row;
          const { upstream_protection: _missing, ...withoutProtection } = row;
          return withoutProtection;
        }),
      })),
    );
    expect(decision(noSourceCoverage, faultId)?.status).toBe('unresolved');
    const badShare = replay(passport, (system) => ({
      ...system,
      flow: {
        ...system.flow,
        coordinated_inverters: system.flow.coordinated_inverters!.map((unit) => ({
          ...unit,
          ac_output_a: 2,
        })),
      },
    }));
    expect(decision(badShare, 'installed-ac:dispatch')?.status).toBe('blocked');
    const noLink = replay(passport, (system) => {
      const point = {
        ...system.point,
        coordination: { ...system.point.coordination!, secondary: 'unavailable' as const },
      };
      return { ...system, point, points: [...system.points, point] };
    });
    expect(decision(noLink, 'installed-ac:coordination-authority')?.status).toBe('blocked');
  }, 240_000);

  it('operates above continuous output only with applicable native timed evidence', () => {
    const { candidate, issues } = evaluated(aboveContinuousNativeReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const events = candidate.scenarios!.filter((row) => row.demand.ac?.requested_w === 1020);
    expect(events).toHaveLength(2);
    expect(events.reduce((sum, row) => sum + row.demand.hours * 60, 0)).toBeCloseTo(120 / 3600);
    const passport = events[0]!.recommendation.options[0]!.passport;
    const editInverter = (
      record: ComponentLibraryRecord,
      variant: 'missing' | 'power' | 'duration',
    ) => {
      const profile = record.ac_equipment;
      if (!profile?.split_phase?.timed_inversion || !profile.inversion?.timed) return record;
      const { timed_inversion, ...phase } = profile.split_phase;
      return revisedFixture(record, {
        ac_equipment: {
          ...profile,
          split_phase: variant === 'missing' ? phase : { ...phase, timed_inversion },
          inversion: {
            ...profile.inversion,
            timed: {
              ...profile.inversion.timed,
              ...(variant === 'power' ? { real_w: 1000 } : {}),
              ...(variant === 'duration' ? { duration_s: 0.5 } : {}),
            },
          },
        },
      });
    };
    for (const variant of ['missing', 'power', 'duration'] as const) {
      const proof = replay(passport, undefined, (record) => editInverter(record, variant));
      expect(decision(proof, fittedId)?.status).not.toBe('satisfied');
    }
  }, 240_000);

  it('runs an ordinary verified opposed inverter pair on both timed fitted DC routes', async () => {
    const manufacturer = 'Fictional Linden Power';
    const group = 'fictional-opposed-inverter-pair';
    const productRows = (role: 'primary' | 'secondary') => {
      const primary = role === 'primary';
      const steady = primary ? 630 : 380;
      const efficiency = primary ? 90 : 85;
      const terminals = [
        ['ac_line', 'line 1', 'Line'],
        ['ac_line_2', 'line 2', 'Line'],
        ['ac_neutral', 'neutral', 'Neutral'],
        ['protective_earth', 'protective earth', 'Protective earth'],
      ];
      return [
        ['AC output power port output', '110 to 130 VAC'],
        ['DC input power port dc', '23 to 25 VDC'],
        ['DC input port dc: maximum operating current', '85 A'],
        ['DC input port dc: maximum operating power', '1900 W'],
        ['Signal connection point sync', 'Mating connector'],
        ['AC inversion path invert', 'From dc to output'],
        ...[
          ['equipment role', 'inverter'],
          ['output port', 'output'],
          ['dc port', 'dc'],
          ['voltage range', '110 to 130 VAC'],
          ['frequency range', '59 to 61 Hz'],
          ['ambient temperature', '0 to 45 °C'],
          ['waveform', 'Sinusoidal'],
          ['continuous real power', steady + ' W'],
          ['continuous apparent power', '950 VA'],
          ['continuous RMS current', '10 A'],
        ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
        ['Inverter: path', 'invert'],
        ['Inverter: continuous rating', steady + ' W, 950 VA, 10 A RMS'],
        ['Inverter: battery voltage', '23 to 25 VDC'],
        ['Inverter: maximum battery current', '80 A'],
        ['Inverter: fixed efficiency', efficiency + '%'],
        ['AC inverter: regulated output voltage', '120 to 120 VAC'],
        ['AC inverter: regulated output frequency', '60 to 60 Hz'],
        [
          'AC inverter: timed output',
          '800 W, 800 VA, 8 A RMS for 2 s; minimum repeat interval 60 s',
        ],
        [
          'AC inverter: timed battery input',
          '23.25 to 24.5 VDC; minimum efficiency ' + efficiency + '%; maximum current 80 A',
        ],
        ['Split AC supply: connection', 'Split phase'],
        ['Split AC supply: phase relationship', '180 degrees'],
        ['Split AC supply: line-to-line voltage', '240 to 240 VAC'],
        ['Split AC supply: line 1 current', '10 A RMS'],
        ['Split AC supply: line 2 current', '10 A RMS'],
        ['Split AC supply: neutral current', '10 A RMS'],
        ...['l1 to neutral', 'l2 to neutral', 'line to line'].flatMap((pair) => [
          [
            'Split AC port output pair ' + pair + ': voltage',
            pair === 'line to line' ? '220 to 260 VAC' : '110 to 130 VAC',
          ],
          ['Split AC port output pair ' + pair + ': frequency', '59 to 61 Hz'],
        ]),
        ...terminals.flatMap(([point, phase, conductor]) => [
          ['Connection point output.' + point + ' on port output', 'Field conductor terminal'],
          ['Terminal output.' + point + ': conductor role', conductor],
          ['Split AC port output: ' + phase + ' terminal', 'output.' + point],
          ['Terminal output.' + point + ': continuous AC current', '45 A RMS'],
          ['Terminal output.' + point + ': working AC voltage', '300 VAC'],
          ['Terminal output.' + point + ': AC fault energy withstand', '900 A²s'],
        ]),
        ...['positive', 'negative'].flatMap((pole) => [
          ['Connection point dc.' + pole + ' on port dc', 'Field conductor terminal'],
          ['Terminal dc.' + pole + ': conductor role', pole],
          ['Terminal dc.' + pole + ': continuous DC current', '95 A'],
          ['Terminal dc.' + pole + ': working DC voltage', '60 VDC'],
          ['Terminal dc.' + pole + ': DC fault energy withstand', '900 A²s'],
        ]),
        ...[...terminals.map(([point]) => 'output.' + point), 'dc.positive', 'dc.negative'].flatMap(
          (point) => [
            ['Terminal ' + point + ': terminal mating family', 'fictional compression terminal'],
            ['Terminal ' + point + ': conductor material', 'Copper'],
            ['Terminal ' + point + ': conductor area', '1 to 25 mm²'],
            ['Terminal ' + point + ': insulation type', 'fictional jacket'],
            ['Terminal ' + point + ': operating ambient temperature', '0 to 45 °C'],
            ['Terminal ' + point + ': terminal rating temperature', '75 °C'],
            ['Terminal ' + point + ': maximum conductor temperature', '90 °C'],
            ['Connection point ' + point + ' tightening torque', '1 to 2 N·m'],
          ],
        ),
        ...(primary
          ? [
              [
                'Conductive contact bond',
                'Connection point output.ac_neutral to connection point output.protective_earth',
              ],
              ['AC connection service: bond relationship', 'bond'],
            ]
          : []),
        ...[
          ['configuration designation', group],
          ['role', role],
          ['arrangement', 'Opposed split phase'],
          ['phase', primary ? '0 degrees' : '180 degrees'],
          ['compatible firmware revisions', 'fictional-fw-1'],
          ['communication accessory manufacturer', manufacturer],
          ['communication accessory part number', 'LN-35'],
          ['inverter communication point', 'sync'],
          ['accessory communication point', role + '-end'],
          ['synchronization', 'Requires communication'],
          ['unavailable peer response', 'Group service unavailable'],
          ['maximum group real power', '985 W'],
          ['maximum group apparent power', '985 VA'],
          ['peer companion manufacturer', manufacturer],
          ['peer companion part number', primary ? 'LN-34' : 'LN-33'],
          [
            'timed group service',
            'l1 to neutral, l2 to neutral, line to line; 1300 W, 1300 VA for 2 s; minimum repeat interval 60 s',
          ],
        ].map(([key, value]) => ['AC coordination opposed: ' + key, value]),
      ] as [string, string][];
    };
    const root = await mkdtemp(join(tmpdir(), 'fitted-ordinary-opposed-inverters-'));
    try {
      const publish = async (role: 'primary' | 'secondary') => {
        const sources = await prepareHtmlProduct(
          'Linden Opposed Inverter ' + role,
          role === 'primary' ? 'LN-33' : 'LN-34',
          productRows(role),
          manufacturer,
          'table',
          'engineering-ingestion-contract.v4',
        );
        return admitTestProduct(sources, root, {
          approved_fields: [
            'ports',
            'connection_points',
            'physical_connection_model',
            'capabilities',
            'power_paths',
            'ac_equipment',
            ...(role === 'primary' ? ['conductive_relationships'] : []),
          ],
          category: 'other',
          product_role: 'inverter',
        });
      };
      const primary = await publish('primary');
      const secondary = await publish('secondary');
      const link = await admitTestProduct(
        await prepareHtmlProduct(
          'Linden Timing Link',
          'LN-35',
          [
            ['Signal connection point primary-end', 'Mating connector'],
            ['Signal connection point secondary-end', 'Mating connector'],
          ],
          manufacturer,
          'metadata',
          'engineering-ingestion-contract.v4',
        ),
        root,
        { approved_fields: ['connection_points'], category: 'other', product_role: 'other' },
      );
      const replacements = new Map([
        ['fixture.aster.e6d-primary-inverter', primary],
        ['fixture.aster.e6d-secondary-inverter', secondary],
        ['fixture.aster.e6d-coordination-link', link],
      ]);
      const { candidate, issues } = evaluated(coordinatedTimedReference());
      const occurrences = candidate.scenarios!.filter((row) => row.demand.ac?.requested_w === 1020);
      expect(occurrences, JSON.stringify(issues)).toHaveLength(2);
      const receipts = occurrences.map((row) => {
        const baseline = row.recommendation.options[0]!.passport;
        // Product identities replace the selected fixture records. Scheduled duty,
        // the fitted communication link and the two measured DC routes stay fixed.
        const input = JSON.parse(
          JSON.stringify(baseline.input, (_key, value) =>
            typeof value === 'string' ? (replacements.get(value)?.verified.id ?? value) : value,
          ),
        ) as EngineeringPassport['input'];
        const catalog = baseline.component_bindings.map(
          ({ record }) => replacements.get(record.id)?.verified ?? record,
        );
        const passport = evaluateInstalledSystem(input, catalog);
        const pending = evaluateInstalledSystem(
          input,
          catalog.map((record) =>
            record.id === secondary.verified.id ? secondary.unverified : record,
          ),
        );
        expect(
          decision(passport, fittedId)?.status,
          JSON.stringify(
            passport.decisions
              .filter(({ id, status }) => id.startsWith('installed-ac:') && status !== 'satisfied')
              .map(({ id, status, message }) => [id, status, message]),
          ),
        ).toBe('satisfied');
        for (const inverter of ['ac.inverter', 'ac.inverter.secondary']) {
          expect(
            decision(passport, 'installed-ac:startup-dc.receiving-voltage.' + inverter)?.status,
          ).toBe('satisfied');
        }
        expect(decision(pending, fittedId)?.status).not.toBe('satisfied');
        return { passport, pending_secondary_fitted_energy: decision(pending, fittedId) };
      });
      captureEngineeringProof('ordinary-fitted-timed-opposed-inverters', {
        primary: primary.review,
        secondary: secondary.review,
        link: link.review,
        passport: receipts[0]!.passport,
        occurrences: receipts.map(({ passport, pending_secondary_fitted_energy }, index) => ({
          ...(index === 0 ? {} : { input: passport.input }),
          identity: passport.passport_digest,
          decisions: passport.decisions.filter(
            ({ id }) => id === fittedId || id.startsWith('installed-ac:startup-dc.'),
          ),
          pending_secondary_fitted_energy,
        })),
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 420_000);

  it('uses both timed coordinated DC routes and withholds a short shared recovery', () => {
    const { candidate, issues } = evaluated(coordinatedTimedReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const events = candidate.scenarios!.filter((row) => row.demand.ac?.requested_w === 1020);
    expect(events).toHaveLength(2);
    for (const row of events) {
      const proof = row.recommendation.options[0]!.passport;
      expect(row.demand.ac?.coordinated_inverters).toHaveLength(2);
      expect(
        decision(proof, 'installed-ac:startup-dc.receiving-voltage.ac.inverter.secondary')?.status,
      ).toBe('satisfied');
    }
    const invalid = evaluated(coordinatedTimedReference(40));
    expect(invalid.candidate.status).not.toBe('satisfied');
    const ordinary = candidate.scenarios![0]!;
    const passport = ordinary.recommendation.options[0]!.passport;
    const secondary = ordinary.demand.ac!.coordinated_inverters![1]!;
    const favorableNominal = secondary.dc_input_w / 24;
    const actual = ordinary
      .fitted_operation!.domains.flatMap((domain) => domain.terminals ?? [])
      .find((terminal) => terminal.id === 'ac.inverter.secondary.dc');
    expect(actual?.current_a).toBeGreaterThan(favorableNominal);
    const next = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      return record.id === 'fixture.aster.e6d-secondary-inverter' && profile?.inversion
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              inversion: {
                ...profile.inversion,
                maximum_dc_a: (actual!.current_a + favorableNominal) / 2,
              },
            },
          })
        : record;
    });
    const boundary = next.decisions.find(
      (row) =>
        row.id.startsWith('fitted-dc-operating:') &&
        JSON.stringify(row.inputs).includes('actual fitted inverter DC terminal duty'),
    );
    expect(boundary?.status).toBe('blocked');
    const withOverlap = replay(events[0]!.recommendation.options[0]!.passport, (system) => {
      const fitted = system.fitted_operating!;
      return {
        ...system,
        fitted_operating: {
          ...fitted,
          basis: {
            ...fitted.basis,
            scheduled_ac_events: [
              ...fitted.basis.scheduled_ac_events!,
              {
                load_id: 'l2-native',
                at_h: fitted.scheduled_event!.start_h + 0.5 / 3600,
              },
            ],
          },
        },
      };
    });
    expect(decision(withOverlap, fittedId)?.status).toBe('blocked');
    const missingRecovery = replay(events[0]!.recommendation.options[0]!.passport, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        loads: system.requirements.loads.map((load) => {
          if (load.startup?.kind !== 'event') return load;
          const { minimum_repeat_interval_s: _missing, ...startup } = load.startup;
          return { ...load, startup };
        }),
      },
    }));
    expect(decision(missingRecovery, fittedId)?.status).not.toBe('satisfied');
    expect(
      ordinary.fitted_ac?.sections?.some(
        (section) =>
          section.id.startsWith('ac.inverter.secondary') &&
          section.conductor === 'ac_neutral' &&
          section.rms_current_upper_a > 0,
      ),
    ).toBe(true);
    const noCommonTrip = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      if (!profile?.split_phase?.common_trip) return record;
      const { common_trip: _publication, ...split } = profile.split_phase;
      return revisedFixture(record, { ac_equipment: { ...profile, split_phase: split } });
    });
    expect(decision(noCommonTrip, faultId)?.status).not.toBe('satisfied');
    const base = coordinatedTimedReference();
    const first = base.operating_cases[0]!;
    const crossesSource = evaluated({
      ...base,
      operating_cases: [
        {
          ...first,
          changes: [{ offset_h: 0.05 + 0.5 / 3600, ac: { ...first.ac!, source: 'off' } }],
        },
      ],
    });
    expect(crossesSource.candidate.status).not.toBe('satisfied');
  }, 300_000);

  it('qualifies timed assist and rejects the widened effective input fault envelope', () => {
    const { candidate, issues } = evaluated(assistTimedReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const rows = candidate.scenarios!;
    expect(rows[0]!.demand.ac?.charger_input_w).toBeGreaterThan(0);
    expect(rows[1]!.demand.ac?.charger_input_w).toBe(0);
    expect(rows.slice(2).some((row) => (row.demand.ac?.charger_input_w ?? 0) > 0)).toBe(true);
    const events = rows.filter(
      (row) =>
        row.fitted_ac &&
        'incremental_event_w' in row.fitted_ac &&
        row.fitted_ac.incremental_event_w === 60,
    );
    expect(events).toHaveLength(2);
    const proof = events[0]!.recommendation.options[0]!.passport;
    expect(events[0]!.demand.ac?.power_assist?.split_lines?.[0]?.supplemental_a).toBeGreaterThan(
      5.03,
    );
    const sourceSite = inputsOf(proof, faultId).receipt.sites.find(
      (site) =>
        site.mode === 'shore' &&
        site.instance_id === 'ac.shore' &&
        site.site_id.includes('l1_neutral'),
    );
    expect(sourceSite?.automatic).toBeTruthy();
    const changed = replay(proof, (system) =>
      editFaults(system, (basis) => ({
        ...basis,
        explicit_studies: [
          ...(basis.explicit_studies ?? []),
          {
            site_id: sourceSite!.site_id,
            scope_digest: sourceSite!.scope_digest,
            electrical_conditions: sourceSite!.study_conditions,
            study: {
              ...fixtureAcFaultStudy(basis.assumption_id, sourceSite!.automatic!.working_voltage_v),
              prospective_a: { min: sourceSite!.automatic!.prospective_a.min, max: 1050 },
            },
          },
        ],
      })),
    );
    const isolation = decision(changed, 'installed-ac:assist-input-fault-isolation');
    expect(isolation?.status).toBe('blocked');
    expect(JSON.stringify(isolation?.inputs)).toContain('"max":1050');
    const lowAggregate = replay(proof, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        sources: {
          ...system.requirements.sources,
          shore: { ...system.requirements.sources.shore!, real_w: 2500 },
        },
      },
    }));
    expect(decision(lowAggregate, fittedId)?.status).toBe('blocked');
    // The nine-window fitted mission and source-removal projections took
    // 324 seconds with concurrent local historical replay.
  }, 420_000);

  it('accounts for the automatic break-before-make interruption and rechecks authority and capacity', () => {
    const { candidate, issues } = evaluated(automaticFallbackReference());
    expect(candidate.status, JSON.stringify(issues)).toBe('satisfied');
    const rows = candidate.scenarios!;
    const outage = rows.find((row) => row.demand.ac?.automatic_interruption);
    expect(outage?.demand.ac?.automatic_interruption?.requested_wh).toBeCloseTo(
      (480 * 18) / 3_600_000,
      10,
    );
    expect(outage?.demand.ac?.delivered_w).toBe(0);
    const continued = rows.find(
      (row) => row.demand.ac?.inverter_input_w && row.demand.ac.delivered_w === 480,
    )!;
    const passport = continued.recommendation.options[0]!.passport;
    const transition = 'installed-ac:transition.automatic-shore-loss';
    expect(decision(passport, transition)?.status).toBe('satisfied');
    const tightened = replay(passport, (system) => ({
      ...system,
      requirements: {
        ...system.requirements,
        loads: system.requirements.loads.map((load) => ({
          ...load,
          maximum_interruption_ms: 17,
        })),
      },
    }));
    expect(decision(tightened, transition)?.status).toBe('blocked');
    const noPublication = replay(passport, undefined, (record) => {
      const profile = record.ac_equipment;
      return profile?.transition_service
        ? revisedFixture(record, {
            ac_equipment: {
              ...profile,
              transition_service: profile.transition_service.filter(
                (row) => row.activation === 'scheduled',
              ),
            },
          })
        : record;
    });
    expect(decision(noPublication, transition)?.status).not.toBe('satisfied');
    const unavailable = replay(passport, undefined, undefined, (topology) => ({
      ...topology,
      dc_dispatch: { ...topology.dc_dispatch!, discharge_enabled: false },
    }));
    expect(decision(unavailable, transition)?.status).toBe('blocked');
  }, 240_000);
});

it('qualifies shared and contributor AC contact duties on the generated coordinated output', () => {
  const base = qualifiedParallelReference();
  const existing = base.catalog.find(
    (record) =>
      record.ac_equipment?.role === 'protection' && record.circuit_protection?.kind === 'breaker',
  )!;
  const spec = existing.circuit_protection!;
  if (spec.kind !== 'breaker') throw Error('Expected the fictional coordinated breaker.');
  const qualify = (id: string, first: number, last: number) =>
    revisedFixture(existing, {
      id,
      model: id,
      circuit_protection: {
        ...spec,
        applications: spec.applications.map((app) => {
          const endpoint = (time_s: number) => ({
            interpolation: 'linear' as const,
            points: [40, 990].map((current_a) => ({ current_a, time_s })),
          });
          return {
            ...app,
            time_current: {
              version: 'protective-device-time-current.v2',
              source_ref_ids: app.source_ref_ids,
              locator: 'Independent fictional AC timing tests for ' + id,
              thermal_state: 'throughout_application',
              conditions: app.interruption,
              earliest_operation: [endpoint(first)],
              latest_total_clearing: [endpoint(last)],
            },
          };
        }),
      },
    });
  const upstream = qualify(existing.id, 0.014, 0.021);
  const branch = qualify('fixture.e8-parallel-branch-breaker', 0.005, 0.009);
  const ac = base.ac!;
  const plan: DcDesignInput = {
    ...base,
    id: 'fictional-ac-coordinated-contact-duty',
    catalog: [...base.catalog.map((row) => (row.id === upstream.id ? upstream : row)), branch],
    ac: {
      ...ac,
      fixed_protection: Object.fromEntries(
        ac.loads.map(({ id }) => ['ac.branch-protection.' + id, branch.id]),
      ),
      protection_selectivity: {
        version: 'ac-protection-selectivity.v3',
        // Continuity on the load branches is a preference here. The source
        // terminal paths can feed through peer output breakers in either order.
        kind: 'advisory',
        assumption_id: base.installation.assumption_id,
      },
    },
    automatic_ac_fault_basis: {
      ...base.automatic_ac_fault_basis!,
      parallel_output_studies: [],
      passive_paths: [
        ...base.automatic_ac_fault_basis!.passive_paths,
        ...base
          .automatic_ac_fault_basis!.passive_paths.filter(
            ({ component_id }) => component_id === existing.id,
          )
          .map((row) => ({ ...row, component_id: branch.id })),
      ],
    },
  };
  // Only the locator commitment is derived from the fit. The independent
  // synthetic study supplies both the aggregate and contributor envelopes.
  const provisional = designDcSystems({
    ...plan,
    fitted_operation: fittedBasis(plan),
  }).candidates[0]!;
  const held = provisional.scenarios![0]!.recommendation.options[0]!.passport;
  const sites = inputsOf(held, faultId).receipt.sites;
  const input: DcDesignInput = {
    ...plan,
    fitted_operation: fittedBasis(plan),
    automatic_ac_fault_basis: {
      ...plan.automatic_ac_fault_basis!,
      parallel_output_studies: sites.map((site) =>
        parallelStudyAt(base.installation.assumption_id, {
          site_id: site.site_id,
          scope_digest: site.scope_digest,
          electrical_conditions: site.study_conditions,
        }),
      ),
    },
  };
  const generated = designDcSystems(input);
  const candidate = generated.candidates[0]!;
  const proof = candidate.scenarios![0]!.recommendation.options[0]!.passport;
  const selectivity = decision(proof, 'installed-ac:protection-selectivity');
  expect(
    candidate.status,
    JSON.stringify(
      proof.decisions
        .filter(({ status }) => status !== 'satisfied')
        .map(({ id, status }) => [id, status]),
    ),
  ).toBe('satisfied');
  expect(selectivity).toMatchObject({
    status: 'satisfied',
    inputs: {
      sites: expect.arrayContaining([
        expect.objectContaining({
          coordination: expect.objectContaining({
            scope: 'exact_parallel_output_studies',
            comparisons: expect.arrayContaining([
              expect.objectContaining({
                status: 'satisfied',
                upstream_duty: expect.objectContaining({ prospective_a: range(150, 625) }),
                downstream_duty: expect.objectContaining({ prospective_a: range(300, 900) }),
              }),
            ]),
          }),
        }),
      ]),
    },
  });
  expect(parseDcDesign(JSON.stringify(generated)).result_digest).toBe(generated.result_digest);
  captureEngineeringProof('e8-v25-ac-parallel-selectivity', generated);
  const lost = replay(proof, (system) =>
    editFaults(system, (fitted) => ({
      ...fitted,
      parallel_output_studies: fitted.parallel_output_studies!.map((study) => ({
        ...study,
        contributors: study.contributors.map(() => study.contributors[0]!),
      })),
    })),
  );
  expect(decision(lost, faultId)?.status).toBe('unresolved');
  expect(decision(lost, 'installed-ac:protection-selectivity')?.inputs).toMatchObject({
    status: 'unresolved',
  });
}, 300_000);
