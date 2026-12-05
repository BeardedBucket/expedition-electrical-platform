import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadComponentLibraryFile } from '../src/component-library-loader.js';
import {
  designDcSystems,
  parseDcDesign,
  serializeDcDesign,
  type DcDesignInput,
} from '../src/dc-system-design.js';
import { bindProductSelection } from '../src/product-selection.js';
import { evaluateInstalledSystem } from '../src/engineering-passport.js';
import { parseRecommendation, serializeRecommendation } from '../src/recommendation.js';
import {
  designBreaker,
  designConverter,
  designRequirements,
} from './fixtures/dc-design-products.js';
import { verifySyntheticRecord } from './fixtures/verification.js';

type Candidate = ReturnType<typeof designDcSystems>['candidates'][number];
function proposed(candidate: Candidate) {
  if (!candidate.scenarios) throw Error(candidate.issue ?? 'No proposed design');
  return candidate.scenarios;
}

describe('requirements-driven DC design', () => {
  const requirements = designRequirements();

  it('qualifies the complete synthetic design and replays its independent energy and fitted electrical proofs', () => {
    const result = designDcSystems(requirements);
    const system = result.candidates[0]!;
    const [driving, parked] = proposed(system);
    expect(
      system.status,
      JSON.stringify(
        proposed(system).map((s) => ({
          id: s.demand.id,
          charging: s.charging.status,
          open: s.recommendation.options[0]?.passport.decisions
            .filter((d) => d.status !== 'satisfied')
            .map((d) => [d.id, d.status]),
          badWires: s.proposed
            .filter((w) => w.adequate !== true)
            .map((w) => [w.wire.id, w.adequate]),
          energy: system.energy?.complete,
        })),
      ),
    ).toBe('satisfied');
    expect(driving?.demand).toMatchObject({
      load_bus_w: 78,
      charge_output_w: 126,
      charger_input_w: 157.5,
      battery_current_a: -2,
    });
    expect(parked?.demand).toMatchObject({
      load_bus_w: 30,
      charge_output_w: 0,
      battery_current_a: 1.25,
    });
    expect(system.energy?.complete).toBe(true);
    if (system.energy?.complete) {
      expect(system.energy.demand_bus_wh).toBe(138);
      expect(system.energy.generation_bus_wh).toBe(126);
      expect(system.energy.ending_wh).toBeCloseTo(480 * 0.6 + 48 * 0.9 - 60 / 0.9);
    }
    const design = driving!.recommendation;
    const option = design.options[0]!;
    const passport = option.passport;
    expect(passport.result.installation_safety).toBe('not_evaluated');
    expect(driving!.pending_normative_decision_ids).toHaveLength(2);
    expect(driving!.physical_status).toBe('satisfied');
    const topology = passport.input.architecture.power_topology;
    expect(topology.installed_circuits).toHaveLength(2);
    expect(topology.return_links!.length).toBeGreaterThan(4);
    const feeder = driving!.proposed.find((wire) => wire.wire.to === 'domain.distribution.house');
    expect(feeder).toMatchObject({ current_a: 78 / 24, watts: 78, cable_id: 'fictional-copper-4' });
    expect(feeder?.drop_v).toBeCloseTo((78 / 24) * 2 * 1 * (0.018 / 4));
    for (const id of ['light', 'ventilation']) {
      expect(passport.decisions).toContainEqual(
        expect.objectContaining({
          id: 'circuit:branch-protector.' + id + '.device:clearing',
          status: 'satisfied',
        }),
      );
      expect(passport.decisions).toContainEqual(
        expect.objectContaining({
          id: 'installed-zone:branch-protector.' + id + '.device',
          status: 'satisfied',
        }),
      );
    }
    const source = design.input.sources[0]!;
    const direct = bindProductSelection(source.selection, option.choice.bindings, source.handoff);
    expect(evaluateInstalledSystem(direct.input, direct.catalog)).toEqual(passport);
    expect(parseRecommendation(serializeRecommendation(design))).toEqual(design);
    expect(parseDcDesign(serializeDcDesign(result))).toEqual(result);
  }, 90_000);

  it('recomputes feasible coincidence and separately reevaluates load removal under declared control', () => {
    const separated: DcDesignInput = {
      ...requirements,
      operating_cases: [
        { ...requirements.operating_cases[0]!, active_load_ids: ['ventilation'] },
        requirements.operating_cases[1]!,
        { ...requirements.operating_cases[0]!, id: 'charge-only', active_load_ids: [] },
      ],
    };
    const system = designDcSystems(separated).candidates[0]!;
    const [operating, , removed] = proposed(system);
    expect(
      operating!.proposed.find((wire) => wire.wire.to === 'domain.distribution.house')?.current_a,
    ).toBe(2);
    expect(operating!.demand.charge_output_w).toBe(96);
    expect(removed!.demand).toMatchObject({
      load_bus_w: 0,
      charge_output_w: 48,
      battery_current_a: -2,
    });
    expect(removed!.charging.status).toBe('satisfied');
  }, 60_000);

  it('retains fixed existing storage and distinguishes voltage alternatives that need different equipment', () => {
    const storage = requirements.catalog.find((r) => r.battery)!;
    const result = designDcSystems({
      ...requirements,
      house_voltages_v: [24, 12],
      fixed_equipment: [{ component_id: storage.id, role: 'storage' }],
      catalog: [...requirements.catalog, designConverter(12, 24, 'dc_to_dc_conversion')],
    });
    expect(result.candidates.map((c) => c.house_voltage_v)).toEqual([12, 24]);
    expect(result.candidates[0]!.status).toBe('blocked');
    expect(
      proposed(result.candidates[1]!)[0]!.recommendation.options[0]!.choice.bindings,
    ).toContainEqual(expect.objectContaining({ role_id: 'storage', component_id: storage.id }));
  }, 60_000);

  it('keeps insufficient supplied current and battery capacity adverse', () => {
    const system = designDcSystems({
      ...requirements,
      source: { ...requirements.source, maximum_current_a: 5 },
      storage: { ...requirements.storage, minimum_nominal_energy_wh: 1000 },
    }).candidates[0]!;
    const [drive] = proposed(system);
    expect(drive!.shortfall).toBe(true);
    expect(drive!.demand.charge_output_w).toBe(48);
    expect(system.status).toBe('blocked');
  }, 60_000);

  it('blocks explicitly inadequate conductors and unsuitable protective ratings', () => {
    const system = designDcSystems({
      ...requirements,
      cables: [requirements.cables[0]!],
      catalog: [
        ...requirements.catalog.filter((r) => r.product_role !== 'breaker'),
        designBreaker(12, 18),
        designBreaker(24, 18),
      ],
    }).candidates[0]!;
    expect(system.status).toBe('blocked');
    expect(proposed(system)[0]!.proposed.some((wire) => wire.adequate === false)).toBe(true);
  }, 60_000);

  it('preserves missing fault evidence as unresolved', () => {
    const { fault: _, ...installation } = requirements.installation;
    const system = designDcSystems({ ...requirements, installation }).candidates[0]!;
    expect(
      system.status,
      JSON.stringify(
        proposed(system)[0]
          ?.recommendation.options[0]?.passport.decisions.filter((d) => d.status === 'blocked')
          .map((d) => [d.id, d.inputs]),
      ),
    ).toBe('unresolved');
    expect(proposed(system)[0]!.recommendation.options[0]!.passport.decisions).toContainEqual(
      expect.objectContaining({ code: 'source_derived_protection', status: 'unresolved' }),
    );
  }, 60_000);

  it('retains the independent charger fault-feed obligations when its integral protection is unavailable', () => {
    const catalog = requirements.catalog.map((r) => {
      if (r.model !== 'dccharger') return r;
      const {
        integral_source_protection: _,
        engineering_verification_history: __,
        ...withoutProtection
      } = r;
      return verifySyntheticRecord(withoutProtection);
    });
    const system = designDcSystems({ ...requirements, catalog }).candidates[0]!;
    expect(system.status).not.toBe('satisfied');
    expect(proposed(system)[0]!.recommendation.options[0]!.passport.decisions).toContainEqual(
      expect.objectContaining({
        id: 'source-protection:charging.vehicle.dc',
        status: expect.stringMatching(/blocked|unresolved/),
      }),
    );
  }, 60_000);

  it('exercises exact real Epoch storage with synthetic supported surroundings and retains evidence limits', async () => {
    const path = resolve('data/components/epoch-batteries.b24100a-c.yaml');
    // Only the named accepted canonical snapshot enters this mixed regression.
    expect((await readFile(path, 'utf8')).length).toBeGreaterThan(0);
    const loaded = await loadComponentLibraryFile(path);
    if (!loaded.ok) throw Error('Expected exact permitted Epoch record');
    const bank = loaded.value;
    const result = designDcSystems({
      ...requirements,
      fixed_equipment: [{ component_id: bank.id, role: 'storage' }],
      catalog: [...requirements.catalog.filter((r) => !r.battery), bank],
    });
    expect(result.candidates[0]!.status).not.toBe('satisfied');
  }, 60_000);
});
