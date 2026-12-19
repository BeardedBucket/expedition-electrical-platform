import { describe, expect, it } from 'vitest';
import { solveAssistNetwork } from '../src/ac-assist-network.js';
import {
  designDcSystems,
  parseDcDesign,
  serializeDcDesign,
  type DcDesignInput,
} from '../src/dc-system-design.js';
import type { DcFittedOperationBasis } from '../src/dc-system-design-contracts.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  passportDigest,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import { solveFittedDcRadial } from '../src/fitted-operating-losses.js';
import {
  currentFittedOperatingModel,
  exactOperatingSnapshot,
} from '../src/fitted-operating-model.js';
import { missionBatteryLimit } from '../src/mission-storage.js';
import { replayRecommendation } from '../src/recommendation.js';
import { evaluateInstalledSnapshot } from '../src/whole-system-evaluator.js';
import { designCorrectedPvRequirements } from './fixtures/dc-design-products.js';
import { physicalPowerAssistReference } from './fixtures/e6c3-ac-products.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import { missionReference } from './fixtures/mission-design-products.js';
import { revisedFixture } from './fixtures/parallel-conductor-products.js';

function assistWithResistiveBypass(): DcDesignInput {
  const input = physicalPowerAssistReference();
  const basis = input.fitted_operation!;
  const combined = input.catalog.find((record) => !!record.ac_equipment?.power_assist)!;
  return {
    ...input,
    id: 'fictional-assist-with-voltage-limited-pass-through',
    catalog: input.catalog.map((record) =>
      record.battery
        ? revisedFixture(record, {
            ports: record.ports?.map((port) => ({
              ...port,
              current_a: 40,
              circuit_operating_envelopes: port.circuit_operating_envelopes?.map((range) =>
                range.use === 'source' ? { ...range, continuous_a: 40 } : range,
              ),
            })),
          })
        : record,
    ),
    fitted_operation: {
      ...basis,
      passive_contacts: basis.passive_contacts!.map((contact) =>
        contact.component_id === combined.id &&
        ['bypass.ac_line', 'bypass.ac_neutral'].includes(contact.relationship_id)
          ? { ...contact, resistance_ohm: 0.1 }
          : contact,
      ),
    },
  };
}

function converterReference(): DcDesignInput {
  const { source: _source, solar: _solar, ...base } = designCorrectedPvRequirements();
  const load = { ...base.loads.find(({ id }) => id === 'controls')!, running_power_w: 120 };
  const battery = missionReference({
    id: 'available-battery',
    horizon_h: 0.25,
    initialAboveReserveWh: 300,
  });
  const catalog = base.catalog.map((record) => {
    if (record.battery) return battery.catalog.find(({ battery }) => !!battery)!;
    if (record.id !== 'fixture.aster.dc_to_dc_conversion-24-12') return record;
    return revisedFixture(record, {
      ports: record.ports?.map((port) => ({
        ...port,
        voltage_v: port.id === 'in' ? { min: 23, max: 25 } : { min: 11, max: 13 },
      })),
    });
  });
  return {
    ...base,
    catalog,
    storage: battery.storage,
    fixed_equipment: battery.fixed_equipment,
    id: 'fictional-e10-installed-120-w-dc-converter',
    schema_version: 'dc-system-design.v13',
    loads: [load],
    mission: { horizon_h: 0.25 },
    operating_cases: [
      { id: 'steady', hours: 0.25, active_load_ids: [load.id], requested_charge_a: 0 },
    ],
    fitted_operation: {
      assumption_id: base.installation.assumption_id,
      field_contacts: [
        {
          mating_family: 'fictional compression terminal',
          material: 'copper',
          resistance_ohm: 0.0005,
        },
      ],
      passive_contacts: catalog.flatMap((record) =>
        (record.conductive_relationships ?? []).map(({ id }) => ({
          component_id: record.id,
          relationship_id: id,
          resistance_ohm: 0.00025,
        })),
      ),
      dc_loads: [
        { load_id: load.id, behaviour: 'constant_power', voltage_v: { min: 11, max: 13 } },
      ],
    },
  };
}

describe('E10 independent engineering validation', () => {
  it('bounds bank discharge by the independently limiting member port', () => {
    const record = physicalPowerAssistReference().catalog.find(({ battery }) => !!battery)!;
    const point = {
      port_id: record.battery_discharge_service!.port_id,
      cell_temperature_c: 20,
      soc: { min: 0.2, max: 0.6 },
      nominal_bank_voltage_v: 48,
      maximum_feeder_drop_v: 0,
      series_count: 2,
      active_strings: 2,
      maximum_string_fraction: 0.6,
    };
    expect(missionBatteryLimit(record, point)).toMatchObject({ member_a: 60, maximum_bank_a: 100 });
    // The limiting series member sees its string's full current. At the
    // published worst-case 60% share, a 30 A port bounds the bank at 50 A.
    expect(
      missionBatteryLimit(record, { ...point, enforce_port_current_limit: true }),
    ).toMatchObject({
      status: 'satisfied',
      member_a: 30,
      maximum_bank_a: 50,
      maximum_bus_w: 2400,
    });
  });

  it('keeps nominal converter sizing separate from fitted receiving voltage and current', () => {
    const root = { id: 'source', voltage_v: 24 };
    const leg = { conductor_ohm: 0.03125, contact_ohm: 0.0078125, maximum_current_a: 10 };
    const path = {
      positive: [{ ...leg, id: 'supply' }],
      return: [{ ...leg, id: 'return' }],
      passive_ohm: 0,
    };
    const edge = {
      id: 'converter-supply',
      from: 'source',
      to: 'converter-input',
      sections: [{ id: 'supply-loop', path }],
    };
    // The separate 12 V output delivers 120 W at 10 A. The 80%-efficient
    // converter needs 150 W at its input and dissipates 30 W internally.
    const outputW = 12 * 10;
    const inputW = outputW / 0.8;
    const receivingV = (24 + Math.sqrt(24 ** 2 - 4 * 0.078125 * inputW)) / 2;
    const inputA = inputW / receivingV;
    const demand = {
      behaviour: 'constant_power' as const,
      value: inputW,
      voltage_v: { min: 23, max: 25 },
    };
    const node = { id: 'converter-input', demand, current_max_a: 6.5 };
    const solved = solveFittedDcRadial(root, [edge], [node]);
    // The production stopping residual is relative to source voltage.
    // Propagate it through the fixed-point gain and d(P/V)/dV on the
    // independently established voltage band when comparing power.
    const currentSensitivity = inputW / demand.voltage_v.min ** 2;
    const voltageError = (1e-10 * root.voltage_v) / (1 - 0.078125 * currentSensitivity);
    const currentError = currentSensitivity * voltageError;
    const powerError = root.voltage_v * currentError;
    expect(solved.status).toBe('satisfied');
    expect(inputW / 24).toBe(6.25);
    expect(inputA).toBeGreaterThan(6.3);
    expect(solved.terminals?.[0]?.voltage_v).toBeCloseTo(receivingV, 9);
    expect(solved.terminals?.[0]?.current_a).toBeCloseTo(inputA, 9);
    expect(Math.abs(solved.root_w! - 24 * inputA)).toBeLessThanOrEqual(powerError);
    expect(solved.loss?.conductor_w).toBeCloseTo(inputA ** 2 * 0.0625, 9);
    expect(solved.loss?.contact_w).toBeCloseTo(inputA ** 2 * 0.015625, 9);
    expect(Math.abs(solved.balance_error_w!)).toBeLessThanOrEqual(powerError);
    const reversed = solveFittedDcRadial(root, [{ ...edge, from: edge.to, to: edge.from }], [node]);
    expect(reversed.status).toBe('satisfied');
    expect(reversed.root_w).toBe(solved.root_w);
    expect(Math.abs(reversed.circuits![0]!.current_a + inputA)).toBeLessThanOrEqual(currentError);
    expect(solveFittedDcRadial(root, [edge], [{ ...node, current_max_a: 6.3 }]).status).toBe(
      'blocked',
    );
    expect(
      solveFittedDcRadial(
        root,
        [edge],
        [{ ...node, demand: { ...demand, voltage_v: { min: 23.75, max: 25 } } }],
      ).status,
    ).toBe('blocked');
    expect(
      solveFittedDcRadial(
        root,
        [{ ...edge, sections: [{ id: 'supply-loop', path: { ...path, return: [] } }] }],
        [node],
      ).status,
    ).toBe('unresolved');
  });

  it('holds a capped operating point whose actual receiving voltage is below the declared floor', () => {
    const loads = [{ watts: 1800, sections: [{ id: 'branch-loop', resistance_ohm: 0.1 }] }];
    const historical = solveAssistNetwork(120, 111, 0.1, 0.5, 10, loads, 0);
    const corrected = solveAssistNetwork(
      120,
      111,
      0.1,
      0.5,
      10,
      loads,
      0,
      undefined,
      'fitted-operating-model.v2',
    );
    // The assisted output is 114 V at the 10 A source cap, giving a
    // 112.40 V high-voltage root for this independently specified branch.
    const branchV = (114 + Math.sqrt(114 ** 2 - 4 * 0.1 * 1800)) / 2;
    expect(historical).toBeUndefined();
    expect(corrected && 'service' in corrected && corrected.service?.volts[0]).toBeCloseTo(
      branchV,
      10,
    );
    expect(
      solveAssistNetwork(120, 113, 0.1, 0.5, 10, loads, 0, undefined, 'fitted-operating-model.v2'),
    ).toBeUndefined();
    expect(
      solveAssistNetwork(120, 111, 0.1, 0.5, 10, loads, 100, 1, 'fitted-operating-model.v2'),
    ).toMatchObject({ failure: 'charger dispatch exceeds the physically shared input' });
  });

  it('can supplement when driving the complete service through the bypass misses the voltage floor', () => {
    const input = assistWithResistiveBypass();
    expect(() => designDcSystems({ ...input, schema_version: 'dc-system-design.v16' })).toThrow(
      /exact common-output design contract/,
    );
    const result = designDcSystems(input);
    expect(input.fitted_operation!.operating_model).toBeUndefined();
    expect(result.schema_version).toBe('dc-system-design-result.v29');
    expect(result.input.fitted_operation!.operating_model).toBe(currentFittedOperatingModel);
    const service = result.candidates[0]!.scenarios?.find(
      ({ demand }) => demand.ac?.requested_w === 2400,
    );
    // The two fitted 100 mΩ bypass contacts carry the capped source current,
    // while the downstream branch currents include the local injection.
    const inputV = 120 - 15 * 0.0034;
    const outputV = inputV - 15 * 0.2;
    const demandedW = [300, 1740, 360];
    const branchesAt = (supplyV: number, upstreamR: number) => {
      // Solve each load's quadratic analytically and bracket the common
      // current using Kirchhoff's current law at the distribution junction.
      const receivingAt = (amps: number, watts: number) => {
        const junctionV = supplyV - upstreamR * amps;
        return (junctionV + Math.sqrt(junctionV ** 2 - 4 * 0.0096 * watts)) / 2;
      };
      let lower = 19;
      let upper = 23;
      // The two endpoint residuals bracket the root. Binary64 precision
      // limits further subdivision long before a displayed milliamp changes.
      for (let step = 0; step < 52; step++) {
        const trial = (lower + upper) / 2;
        const total = demandedW.reduce(
          (amps, watts) => amps + watts / receivingAt(trial, watts),
          0,
        );
        if (total > trial) lower = trial;
        else upper = trial;
      }
      const total = (lower + upper) / 2;
      return { total, receiving: demandedW.map((watts) => receivingAt(total, watts)) };
    };
    const independent = branchesAt(outputV, 0.0054);
    const unlimitedBypass = branchesAt(inputV, 0.2 + 0.0054);
    expect(Math.min(...independent.receiving)).toBeGreaterThan(116);
    expect(Math.min(...unlimitedBypass.receiving)).toBeLessThan(116);
    const flow = service?.demand.ac;
    const assist = flow?.power_assist;
    expect(service?.fitted_ac, JSON.stringify(service?.fitted_ac)).toMatchObject({
      status: 'satisfied',
    });
    expect(flow?.delivered_w).toBe(2400);
    expect(flow?.charger_input_w).toBe(0);
    expect(assist?.receiving_input_v).toBeCloseTo(inputV, 10);
    expect(assist?.external_input_a).toBe(15);
    expect(assist?.electrical_point).toMatchObject({ bypass_a: 15, charger_a: 0 });
    expect(assist?.electrical_point?.output_v).toBeCloseTo(outputV, 10);
    expect(assist?.electrical_point?.output_a).toBeCloseTo(independent.total, 10);
    expect(assist?.electrical_point?.supplement_a).toBeCloseTo(independent.total - 15, 10);
    expect(assist?.inverter_output_w).toBeCloseTo(outputV * (independent.total - 15), 9);
    expect(flow?.inverter_input_w).toBeCloseTo((outputV * (independent.total - 15)) / 0.9, 9);
    const candidate = result.candidates[0]!;
    expect(candidate.status).toBe('satisfied');
    const index = candidate.scenarios!.indexOf(service!);
    const energy = candidate.fitted_energy![index]!;
    expect(energy.useful_ac_wh).toBe(600);
    expect(energy.balance_status).toBe('satisfied');
    const batteryR = (2 * 1.5 * 0.018) / 16 + 8 * 0.0001;
    const inverterInputW = (outputV * (independent.total - 15)) / 0.9;
    const batteryA = (24 - Math.sqrt(24 ** 2 - 4 * batteryR * inverterInputW)) / (2 * batteryR);
    expect(energy.battery_discharge_terminal_wh).toBeCloseTo((24 * batteryA) / 4, 6);
    expect(
      energy.battery_delta_wh + energy.storage_loss_wh + energy.battery_terminal_wh!,
    ).toBeCloseTo(0, 6);
    expect(
      energy.dispatched_resource_wh -
        energy.useful_ac_wh! -
        energy.inverter_conversion_loss_wh -
        energy.conductor_loss_wh! -
        energy.contact_loss_wh! -
        energy.passive_loss_wh! -
        energy.storage_loss_wh -
        energy.battery_delta_wh,
    ).toBeCloseTo(0, 6);
    const passport = service!.recommendation.options[0]!.passport;
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.39.0');
    expect(passport.result.status).toBe('satisfied');
    const originalBattery = physicalPowerAssistReference().catalog.find(
      ({ battery }) => !!battery,
    )!;
    const records = passport.component_bindings.map(({ record }) => record);
    const topology = passport.input.architecture.power_topology;
    const acSystem = topology.ac_system!;
    const dcDispatch = topology.dc_dispatch!;
    expect(acSystem.fitted_operating!.basis.operating_model).toBe(currentFittedOperatingModel);
    expect(dcDispatch.fitted_operating!.basis!.operating_model).toBe(currentFittedOperatingModel);
    const basis = (
      original: DcFittedOperationBasis,
      model: DcFittedOperationBasis['operating_model'],
    ) => {
      const { operating_model: _prior, ...measurements } = original;
      return model === undefined ? measurements : { ...measurements, operating_model: model };
    };
    const withModels = (
      ac: DcFittedOperationBasis['operating_model'],
      dc: DcFittedOperationBasis['operating_model'],
    ) => ({
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: {
          ...topology,
          ac_system: {
            ...acSystem,
            fitted_operating: {
              ...acSystem.fitted_operating!,
              basis: basis(acSystem.fitted_operating!.basis, ac),
            },
          },
          dc_dispatch: {
            ...dcDispatch,
            fitted_operating: {
              ...dcDispatch.fitted_operating!,
              basis: basis(dcDispatch.fitted_operating!.basis!, dc),
            },
          },
        },
      },
    });
    const omitted = withModels(undefined, undefined);
    const limitedRecords = records.map((record) =>
      record.id === originalBattery.id ? originalBattery : record,
    );
    const limited = evaluateInstalledSystem(omitted, limitedRecords);
    expect(
      limited.decisions.find(({ id }) => id === 'mission-battery-discharge:storage'),
    ).toMatchObject({
      status: 'blocked',
      inputs: { limit: { member_a: 30, logical_port_ceiling_a: 30, maximum_bus_w: 720 } },
    });
    expect(limited.result.status).toBe('blocked');
    expect(limited.evaluator_revision).toBe('installed-system-proof/1.39.0');
    expect(evaluateInstalledSystem(omitted, records)).toEqual(passport);
    const recommendation = service!.recommendation;
    const oldSelectors = omitted.architecture.power_topology;
    expect(
      replayRecommendation(recommendation, {
        ...recommendation.input,
        sources: recommendation.input.sources.map((source) => ({
          ...source,
          handoff: {
            ...source.handoff,
            fitted_wiring: {
              ...source.handoff.fitted_wiring,
              ac_system: oldSelectors.ac_system,
              dc_dispatch: oldSelectors.dc_dispatch,
            },
          },
        })),
      }).result_digest,
    ).toBe(recommendation.result_digest);
    expect(() =>
      evaluateInstalledSystem(withModels(currentFittedOperatingModel, undefined), limitedRecords),
    ).toThrow(/operating models must agree/);
    expect(() =>
      evaluateInstalledSystem(
        withModels('fitted-operating-model.v2', currentFittedOperatingModel),
        limitedRecords,
      ),
    ).toThrow(/operating models must agree/);
    const { basis: _removedBasis, ...withoutDcBasis } = dcDispatch.fitted_operating!;
    expect(() =>
      evaluateInstalledSystem(
        {
          ...passport.input,
          architecture: {
            ...passport.input.architecture,
            power_topology: {
              ...topology,
              dc_dispatch: { ...dcDispatch, fitted_operating: withoutDcBasis },
            },
          },
        },
        limitedRecords,
      ),
    ).toThrow(/operating models must agree|requires its exact basis/);
    const v2Input = withModels('fitted-operating-model.v2', 'fitted-operating-model.v2');
    // The historical request predates the rating applicability selectors in the current handoff.
    const {
      directional_rating_basis: _laterRatingBasis,
      terminal_rating_basis: _laterTerminalRatings,
      ...v2Topology
    } = v2Input.architecture.power_topology;
    const { rating_applicability: _laterFunctionalRatings, ...v2Functional } =
      v2Input.requirements.functional_engineering!;
    const intermediate = evaluateInstalledSnapshot(
      {
        ...v2Input,
        architecture: { ...v2Input.architecture, power_topology: v2Topology },
        requirements: { ...v2Input.requirements, functional_engineering: v2Functional },
      },
      records,
    );
    expect(intermediate.evaluator_revision).toBe('installed-system-proof/1.32.0');
    const historical = parseEngineeringPassport(serializeEngineeringPassport(intermediate));
    expect(historical).toEqual(intermediate);
    expect(evaluateInstalledSystem(historical.input, records)).toEqual(passport);
    const changedRequest = {
      ...passport.input,
      architecture: {
        ...passport.input.architecture,
        power_topology: {
          ...topology,
          ac_system: {
            ...acSystem,
            flow: {
              ...acSystem.flow,
              power_assist: {
                ...acSystem.flow.power_assist!,
                electrical_point: {
                  ...acSystem.flow.power_assist!.electrical_point!,
                  bypass_a: 16,
                },
              },
            },
          },
        },
      },
    };
    const installed = evaluateInstalledSystem(changedRequest, records);
    expect(installed.decisions.find(({ id }) => id === 'installed-ac:dispatch')?.status).toBe(
      'blocked',
    );
    const { passport_digest: _digest, ...body } = passport;
    const downgrade = { ...body, input: omitted };
    expect(() =>
      parseEngineeringPassport(
        JSON.stringify({ ...downgrade, passport_digest: passportDigest(downgrade) }),
      ),
    ).toThrow(/Unsupported rule data snapshot/);
    const forged = { ...body, input: changedRequest };
    expect(() =>
      parseEngineeringPassport(
        JSON.stringify({ ...forged, passport_digest: passportDigest(forged) }),
      ),
    ).toThrow(/does not reproduce/);
    expect(parseDcDesign(serializeDcDesign(result)).result_digest).toBe(result.result_digest);
    captureEngineeringProof('e10-current-capped-bypass-assist', result);
    captureEngineeringProof('e10-current-capped-bypass-installed', passport);
    captureEngineeringProof('e10-current-battery-port-limited-installed', limited);
  }, 300_000);

  it('retains separate converter returns and withholds an unestablished aggregate', () => {
    const input = converterReference();
    const stored = designDcSystems(input, exactOperatingSnapshot);
    const prior = parseDcDesign(JSON.stringify(stored)).candidates[0]!.scenarios![0]!;
    const historicalPassport = prior.recommendation.options[0]!.passport;
    const topology = historicalPassport.input.architecture.power_topology;
    const runs = [
      ...topology.fitted_conductors!,
      ...topology.installed_circuits!.flatMap(({ runs }) => runs),
    ];
    const feeder = runs.find(({ wire_edge_id }) => wire_edge_id === 'e5')!;
    const approach = runs.find(
      ({ wire_edge_id }) => wire_edge_id === 'branch-protector.controls.in',
    )!;
    const load = runs.find(({ wire_edge_id }) => wire_edge_id === 'branch-protector.controls.out')!;
    expect(feeder.return_endpoints).toEqual(approach.return_endpoints);
    expect(feeder.return_link_ids).not.toEqual(approach.return_link_ids);
    expect(load.return_endpoints).toEqual([feeder.return_endpoints![0], 'anchor.demand.controls']);
    expect(
      prior.attachment_decisions.find(
        ({ binding_id, conductor }) =>
          conductor === 'negative' && binding_id === feeder.return_endpoints![0],
      ),
    ).toMatchObject({ status: 'blocked', aggregate_a: expect.closeTo((3 * 120) / 11.5) });
    expect(
      prior.fitted_operation?.domains?.find(({ root_id }) => root_id.endsWith('.output'))
        ?.terminals?.[0],
    ).toMatchObject({
      voltage_v: expect.closeTo(11.75239, 5),
      current_a: expect.closeTo(10.210688, 5),
    });

    const current = designDcSystems(input);
    const c = current.candidates[0]!;
    const scenario = c.scenarios![0]!;
    expect(c.status).toBe('unresolved');
    const attachment = scenario.attachment_decisions.find(
      ({ binding_id, conductor }) =>
        conductor === 'negative' && binding_id === feeder.return_endpoints![0],
    );
    expect(attachment).toMatchObject({ status: 'unresolved', aggregate_a: null });
    expect(attachment?.attachments).toHaveLength(3);
    expect(scenario.fitted_operation).toMatchObject({
      status: 'unresolved',
      reason: 'overlapping_fitted_return_runs',
    });
    const reevaluated = evaluateInstalledSystem(
      historicalPassport.input,
      historicalPassport.component_bindings.map(({ record }) => record),
    );
    expect(reevaluated.evaluator_revision).toBe('installed-system-proof/1.39.0');
    expect(reevaluated.input.architecture.power_topology.ac_system).toBeUndefined();
    expect(
      reevaluated.decisions.find(({ id }) => id === 'fitted-dc-operating:storage')?.status,
    ).toBe('unresolved');
    expect(parseDcDesign(JSON.stringify(current)).result_digest).toBe(current.result_digest);
    const { result_digest: _digest, ...body } = current;
    const downgrade = { ...body, input: stored.input };
    expect(() =>
      parseDcDesign(JSON.stringify({ ...downgrade, result_digest: passportDigest(downgrade) })),
    ).toThrow(/does not reproduce/);
    captureEngineeringProof('e10-current-converter-return-hold', current);
  }, 150_000);
});
