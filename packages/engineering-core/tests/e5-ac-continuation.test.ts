import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign } from '../src/dc-system-design.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { bindProductSelection } from '../src/product-selection.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import type { DcDesignInput } from '../src/dc-system-design.js';
import {
  elevatedStartupReference,
  independentlyEnergizedAcReference,
} from './fixtures/ac-design-products.js';

function fitted(input: DcDesignInput) {
  const result = designDcSystems(input);
  const candidate = result.candidates[0]!;
  const open =
    'scenarios' in candidate
      ? candidate.scenarios.flatMap((scenario) =>
          scenario.recommendation.options[0]!.passport.decisions.filter(
            (d) => d.status !== 'satisfied' && d.code !== 'project_default_missing',
          ).map((row) => [row.id, row.status, row.id.includes('startup-dc') ? row.inputs : null]),
        )
      : [];
  expect(
    candidate.status,
    JSON.stringify({
      issue: candidate.issue,
      open: [...new Map(open.map((row) => [row[0], row])).values()],
    }),
  ).toBe('satisfied');
  if (!('scenarios' in candidate)) throw Error('Expected a fitted integrated candidate');
  return { result, candidate };
}

describe('E5 continuation production pipeline', () => {
  it('generates and independently proves an elevated real-power event on the installed battery and AC system', () => {
    const { result, candidate } = fitted(elevatedStartupReference());
    expect(result.schema_version).toBe('dc-system-design-result.v8');
    const scenario = candidate.scenarios.find((point) => point.demand.ac?.inverter_input_w)!;
    const option = scenario.recommendation.options[0]!;
    const passport = option.passport;
    const source = scenario.recommendation.input.sources[0]!;
    const wiring = source.handoff.fitted_wiring!;
    expect(source.selection.input.generation.generator_revision).toBe(
      'architecture-generation/2.5.0',
    );
    expect(() =>
      bindProductSelection(source.selection, option.choice.bindings, {
        ...source.handoff,
        fitted_wiring: {
          ...wiring,
          ac_system: { ...wiring.ac_system!, version: 'installed-ac-system.v1' },
        },
      }),
    ).toThrow(/must match its exact selected architecture/);
    const verdict = (id: string) => passport.decisions.find((row) => row.id === id);
    const startupW = (1100 + 120) / 0.85;
    const batteryW = startupW + 24;
    const current = batteryW / 23.25;
    const duty = verdict('installed-ac:startup-dc.duty');
    expect(duty?.status).toBe('satisfied');
    expect(duty?.inputs).toMatchObject({
      ac_real_w: 1220,
      inverter_dc_w: startupW,
      inverter_dc_a: startupW / 23.25,
      dc_load_w: 24,
      maximum_string_fraction: 0.6,
    });
    expect((duty?.inputs as { bank_a: number }).bank_a).toBeCloseTo(current);
    const reserve = verdict('installed-ac:startup-dc.reserve')?.inputs as {
      event_withdrawal_wh: number;
      energy_accounting: string;
    };
    expect(reserve.energy_accounting).toBe('envelope_only');
    expect(reserve.event_withdrawal_wh).toBeCloseTo((current * 24.5 * 1.25) / 3600 / 0.9);
    expect(
      passport.decisions.filter((row) => row.id.startsWith('installed-ac:startup-dc.member.')),
    ).toHaveLength(2);
    const string = verdict('installed-ac:startup-dc.string.storage.string-1');
    expect(string?.inputs).toMatchObject({ protector: { status: 'satisfied' } });
    expect((string?.inputs as { current_a: number }).current_a).toBeCloseTo(current * 0.6);
    expect(verdict('installed-ac:startup-dc.receiving-voltage')?.status).toBe('satisfied');
    const acService = verdict('installed-ac:service-event.service-tool');
    expect(acService?.status).toBe('satisfied');
    const sections = (
      acService?.inputs as { sections: { id: string; proof: { event: { current_a: number } } }[] }
    ).sections;
    expect(sections.find((row) => row.id === 'ac.main-feeder')?.proof.event.current_a).toBeCloseTo(
      1495 / 116,
    );
    expect(
      sections.find((row) => row.id === 'ac.branch.service-tool.output')?.proof.event.current_a,
    ).toBeCloseTo(1375 / 116);

    const records = passport.component_bindings.map(({ record }) => record);
    const editRecords = (
      predicate: (record: ComponentLibraryRecord) => boolean,
      edit: (record: ComponentLibraryRecord) => ComponentLibraryRecord,
    ) =>
      records.map((record) => {
        if (!predicate(record)) return record;
        const { engineering_verification_history: _, ...content } = structuredClone(record);
        return verifySyntheticRecord(edit(content));
      });
    const installed = (inputs = passport.input, catalog = records) =>
      evaluateInstalledSystem(inputs, catalog).decisions;
    const testStatus = (decisions: ReturnType<typeof installed>, id: string, status: string) =>
      expect(decisions.find((row) => row.id === id)?.status).toBe(status);
    const member = passport.decisions.find((row) => row.id.includes('startup-dc.member.'))!.id;
    const battery = (record: ComponentLibraryRecord) => !!record.battery_discharge_service;
    const inverter = (record: ComponentLibraryRecord) => record.ac_equipment?.role === 'combined';
    const timedBattery = editRecords(battery, (record) => ({
      ...record,
      battery_discharge_service: {
        ...record.battery_discharge_service!,
        timed: { ...record.battery_discharge_service!.timed!, maximum_a: 35 },
      },
    }));
    testStatus(installed(passport.input, timedBattery), member, 'blocked');
    const neutralContact = (maximum_a?: number) =>
      editRecords(
        (record) => Boolean(record.ac_equipment?.contact_operating_ranges?.['through.ac_neutral']),
        (record) => {
          const profile = record.ac_equipment!;
          const ranges = profile.contact_operating_ranges!;
          return {
            ...record,
            ac_equipment: {
              ...profile,
              contact_operating_ranges: {
                ...ranges,
                'through.ac_neutral': {
                  ...ranges['through.ac_neutral']!,
                  continuous_a: 8,
                  ...(maximum_a === undefined
                    ? {}
                    : {
                        service_transient: {
                          maximum_a,
                          maximum_s: 2,
                          minimum_repeat_interval_s: 60,
                        },
                      }),
                },
              },
            },
          };
        },
      );
    const serviceId = 'installed-ac:service-event.service-tool';
    testStatus(installed(passport.input, neutralContact()), serviceId, 'unresolved');
    testStatus(installed(passport.input, neutralContact(10)), serviceId, 'blocked');
    testStatus(installed(passport.input, neutralContact(15)), serviceId, 'satisfied');
    const stoppedBattery = editRecords(battery, (record) => ({
      ...record,
      battery_discharge_service: { ...record.battery_discharge_service!, bms: 'interrupts' },
    }));
    testStatus(installed(passport.input, stoppedBattery), member, 'blocked');
    const lowInverter = editRecords(inverter, (record) => ({
      ...record,
      ac_equipment: {
        ...record.ac_equipment!,
        inversion: {
          ...record.ac_equipment!.inversion!,
          timed: { ...record.ac_equipment!.inversion!.timed!, real_w: 1219 },
        },
      },
    }));
    testStatus(installed(passport.input, lowInverter), 'installed-ac:operating.startup', 'blocked');
    const limitedTerm = editRecords(inverter, (record) => ({
      ...record,
      connection_points: record.connection_points?.map((point) =>
        point.id === 'dc.positive'
          ? {
              ...point,
              termination_rating: {
                ...point.termination_rating!,
                continuous_a: 45,
                service_transient: { maximum_a: 50, maximum_s: 2, minimum_repeat_interval_s: 60 },
              },
            }
          : point,
      ),
    }));
    const equipmentFailures = installed(passport.input, limitedTerm);
    expect(
      equipmentFailures.some(
        (row) => row.id.includes('startup-dc.feeder.') && row.status === 'blocked',
      ),
    ).toBe(true);
    const protection = editRecords(
      (record) => record.id.endsWith('zz-string-protector-24-30'),
      (record) => {
        const spec = record.circuit_protection!;
        if (spec.kind !== 'breaker') throw Error('Expected the fixture breaker');
        return {
          ...record,
          circuit_protection: {
            ...spec,
            applications: spec.applications.map((row) => ({
              ...row,
              ride_through: { ...row.ride_through!, minimum_s: 1 },
            })),
          },
        };
      },
    );
    testStatus(
      installed(passport.input, protection),
      'installed-ac:startup-dc.string.storage.string-1',
      'blocked',
    );
    const higherMinimum = editRecords(inverter, (record) => ({
      ...record,
      ac_equipment: {
        ...record.ac_equipment!,
        inversion: {
          ...record.ac_equipment!.inversion!,
          timed_dc: {
            ...record.ac_equipment!.inversion!.timed_dc!,
            voltage_v: { min: 23.99, max: 25 },
          },
        },
      },
    }));
    testStatus(
      installed(passport.input, higherMinimum),
      'installed-ac:startup-dc.receiving-voltage',
      'blocked',
    );

    const changeStartup = (
      change: (event: NonNullable<DcDesignInput['ac']>['loads'][number]['startup']) => void,
    ) => {
      const inputs = structuredClone(passport.input);
      change(
        inputs.architecture.power_topology.ac_system!.requirements.loads.find(
          (load) => load.id === 'service-tool',
        )!.startup,
      );
      return installed(inputs);
    };
    testStatus(
      changeStartup((event) => Reflect.deleteProperty(event!, 'minimum_repeat_interval_s')),
      'installed-ac:startup-dc.basis',
      'unresolved',
    );
    testStatus(
      changeStartup((event) => {
        if (event?.kind === 'event')
          Object.assign(event.dc_supply!, { contribution: 'source_assistance_unestablished' });
      }),
      'installed-ac:startup-dc.basis',
      'unresolved',
    );
    const limitedReserve = structuredClone(passport.input);
    const energy = limitedReserve.architecture.power_topology.ac_system!.startup_storage!;
    Object.assign(energy, { ending_wh: energy.reserve_wh });
    testStatus(installed(limitedReserve), 'installed-ac:startup-dc.reserve', 'blocked');
    expect(
      new Set(candidate.scenarios.map((point) => point.physical_configuration_digest)).size,
    ).toBe(1);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
  }, 900_000);

  it('generates a separate conversion system with both external inputs independently energized', () => {
    const { candidate } = fitted(independentlyEnergizedAcReference('separate'));
    const first = candidate.scenarios[0]!.recommendation.options[0]!.passport;
    expect(first.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'installed-ac:availability.generator',
          status: 'satisfied',
          inputs: expect.objectContaining({ state: 'available', selected: false }),
        }),
        expect.objectContaining({
          id: 'installed-ac:coverage.ac.generator.selected.generator',
          status: 'satisfied',
        }),
        expect.objectContaining({
          id: 'installed-ac:isolation.shore.generator',
          status: 'satisfied',
        }),
      ]),
    );
    expect(
      first.decisions.some((row) => row.id === 'installed-ac:coverage.ac.main-feeder.generator'),
    ).toBe(false);
  }, 900_000);
});
