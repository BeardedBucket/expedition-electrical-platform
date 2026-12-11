import { describe, expect, it } from 'vitest';
import { solveAssistNetwork } from '../src/ac-assist-network.js';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  passportDigest,
} from '../src/engineering-passport.js';
import { solveFittedDcRadial } from '../src/fitted-operating-losses.js';
import { missionBatteryLimit } from '../src/mission-storage.js';
import { physicalPowerAssistReference } from './fixtures/e6c3-ac-products.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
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
      operating_model: 'fitted-operating-model.v2',
      passive_contacts: basis.passive_contacts!.map((contact) =>
        contact.component_id === combined.id &&
        ['bypass.ac_line', 'bypass.ac_neutral'].includes(contact.relationship_id)
          ? { ...contact, resistance_ohm: 0.1 }
          : contact,
      ),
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
    const result = designDcSystems(input);
    expect(result.schema_version).toBe('dc-system-design-result.v28');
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
    expect(passport.evaluator_revision).toBe('installed-system-proof/1.32.0');
    expect(passport.result.status).toBe('satisfied');
    const originalBattery = physicalPowerAssistReference().catalog.find(
      ({ battery }) => !!battery,
    )!;
    const records = passport.component_bindings.map(({ record }) => record);
    const limited = evaluateInstalledSystem(
      passport.input,
      records.map((record) => (record.id === originalBattery.id ? originalBattery : record)),
    );
    expect(
      limited.decisions.find(({ id }) => id === 'mission-battery-discharge:storage'),
    ).toMatchObject({
      status: 'blocked',
      inputs: { limit: { member_a: 30, logical_port_ceiling_a: 30, maximum_bus_w: 720 } },
    });
    const topology = passport.input.architecture.power_topology;
    const acSystem = topology.ac_system!;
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
    const forged = { ...body, input: changedRequest };
    expect(() =>
      parseEngineeringPassport(
        JSON.stringify({ ...forged, passport_digest: passportDigest(forged) }),
      ),
    ).toThrow(/does not reproduce/);
    expect(parseDcDesign(JSON.stringify(result)).result_digest).toBe(result.result_digest);
    captureEngineeringProof('e10-capped-bypass-assist', result);
    captureEngineeringProof('e10-capped-bypass-installed', passport);
  }, 300_000);
});
