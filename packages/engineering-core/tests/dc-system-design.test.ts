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
  designPanel,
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
    expect(system.physical_configuration_digest).toBe(driving!.physical_configuration_digest);
    expect(parked!.physical_configuration_digest).toBe(driving!.physical_configuration_digest);
    const parkedTopology =
      parked!.recommendation.options[0]!.passport.input.architecture.power_topology;
    const physical = ({ fitted_route_realization, ...rest }: typeof topology) => ({
      ...rest,
      segments: fitted_route_realization?.segments,
    });
    expect(physical(parkedTopology)).toEqual(physical(topology));
    for (const allocation of driving!.attachment_decisions) {
      const points = allocation.attachments.map((attachment) => attachment.point_id);
      expect(new Set(points).size).toBe(points.length);
      expect(allocation.status).toBe('satisfied');
      if (points.length > 1) expect(allocation.relationship_id).toBeTruthy();
    }
    const feeder = driving!.proposed.find((wire) => wire.wire.to === 'domain.distribution.house');
    expect(feeder).toMatchObject({ current_a: 78 / 24, watts: 78, cable_id: 'fictional-copper-4' });
    expect(feeder?.drop_v).toBeCloseTo((78 / 24) * 2 * 1 * (0.018 / 4));
    expect(feeder?.design_current_a).toBeCloseTo(
      78 / (24 - requirements.installation.maximum_drop_v),
    );
    expect(feeder?.case_currents_a).toEqual(
      [78, 30].map((watts) => watts / (24 - requirements.installation.maximum_drop_v)),
    );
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

  it('continues past role-eligible equipment whose fitted terminal rating is too low', () => {
    const lower = designConverter(24, 12, 'dc_to_dc_conversion', {
      id: 'aaa-low-terminal',
      terminal_a: 1,
    });
    const request = {
      ...requirements,
      max_design_attempts: 4,
      operating_cases: requirements.operating_cases.slice(0, 1),
      cables: requirements.cables.slice(-1),
      catalog: [...requirements.catalog, lower],
    };
    const design = designDcSystems(request).candidates[0]!;
    expect(design.search?.attempts.map((attempt) => attempt.status)).toEqual([
      'blocked',
      'satisfied',
    ]);
    expect(design.search?.state).toBe('qualified');
    const caseInput = proposed(design)[0]!.recommendation.input.sources[0]!;
    const eligible = caseInput.selection.roles
      .filter(({ role }) => role.function === 'dc_conversion')
      .flatMap((row) => row.candidates)
      .find((candidate) => candidate.component_id === lower.id);
    expect(eligible?.bindings.some((binding) => binding.status === 'ELIGIBLE')).toBe(true);
    expect(
      proposed(design)[0]!.recommendation.options[0]!.choice.bindings.some(
        (binding) => binding.component_id === lower.id,
      ),
    ).toBe(false);
    const held = designDcSystems({ ...request, max_design_attempts: 1 }).candidates[0]!;
    expect(held.status).toBe('unresolved');
    expect(held.search).toMatchObject({ state: 'incomplete', limit: 1 });
    expect(
      held.search?.pending.some((pending) => pending.remaining[0]!.key.startsWith('role:')),
    ).toBe(true);
    const fixed = designDcSystems({
      ...request,
      fixed_equipment: [{ role: 'conversion', load_id: 'light', component_id: lower.id }],
    }).candidates[0]!;
    expect(fixed.status).toBe('blocked');
    expect(fixed.search?.state).toBe('exhausted');
  }, 150_000);

  it('replaces a physically inadequate rail and rejects an exhausted low-capacity distribution inventory', () => {
    const lowRail = designPanel(12, { id: 'aaa-low-rail', positions: 2, rail_a: 1 });
    const request = {
      ...requirements,
      cables: requirements.cables.slice(-1),
      max_design_attempts: 4,
      operating_cases: requirements.operating_cases.slice(0, 1),
      catalog: [...requirements.catalog, lowRail],
    };
    const result = designDcSystems(request).candidates[0]!;
    expect(result.status).toBe('satisfied');
    expect(result.search?.attempts[0]!.status).toBe('blocked');
    expect(
      proposed(result)[0]!.attachment_decisions.some(
        (row) =>
          row.binding_id.startsWith('anchor.domain.load-group') &&
          row.component_id.endsWith('terminal-12'),
      ),
    ).toBe(true);
    const noFit = designDcSystems({
      ...request,
      catalog: request.catalog.filter((record) => record.id !== 'fixture.aster.terminal-12'),
    }).candidates[0]!;
    expect(noFit.status).toBe('blocked');
    expect(noFit.search?.state).toBe('exhausted');
    expect(
      proposed(noFit)[0]!.attachment_decisions.some(
        (row) =>
          row.component_id === lowRail.id &&
          row.rating_a === 1 &&
          row.aggregate_a > 1 &&
          row.status === 'blocked',
      ),
    ).toBe(true);
  }, 150_000);

  it('requires adjacent fits, internal tie evidence, and a declared case and combined-fault envelope', () => {
    const request = {
      ...requirements,
      cables: requirements.cables.slice(-1),
      max_design_attempts: 2,
      operating_cases: requirements.operating_cases.slice(0, 1),
    };
    const withoutTies = designPanel(12, { relationships: false });
    const held = designDcSystems({
      ...request,
      catalog: request.catalog.map((record) =>
        record.id === withoutTies.id ? withoutTies : record,
      ),
    }).candidates[0]!;
    expect(held.status).toBe('unresolved');
    expect(proposed(held)[0]!.attachment_decisions).toContainEqual(
      expect.objectContaining({
        component_id: withoutTies.id,
        relationship_id: null,
        status: 'unresolved',
      }),
    );
    const {
      operating_case_limit: _,
      combined_fault_basis_id: __,
      ...installation
    } = request.installation;
    const unsupported = designDcSystems({ ...request, installation }).candidates[0]!;
    expect(unsupported.status).toBe('unresolved');
    expect(proposed(unsupported)[0]!.operating_envelope_status).toBe('unresolved');
    expect(proposed(unsupported)[0]!.recommendation.options[0]!.passport.decisions).toContainEqual(
      expect.objectContaining({ code: 'source_derived_protection', status: 'unresolved' }),
    );
  }, 120_000);

  it('rejects a rail that meets nominal feeder current but fails the receiving-voltage design envelope', () => {
    const limit = 3.28;
    const lightRail = designPanel(24, { rail_a: limit });
    const design = designDcSystems({
      ...requirements,
      cables: requirements.cables.slice(-1),
      operating_cases: requirements.operating_cases.slice(0, 1),
      catalog: requirements.catalog.map((record) =>
        record.id === lightRail.id ? lightRail : record,
      ),
    }).candidates[0]!;
    const proposal = proposed(design)[0]!;
    const feeder = proposal.proposed.find((wire) => wire.wire.to === 'domain.distribution.house')!;
    expect(feeder.current_a).toBeLessThan(limit);
    expect(feeder.design_current_a).toBeGreaterThan(limit);
    expect(proposal.attachment_decisions).toContainEqual(
      expect.objectContaining({
        binding_id: 'anchor.domain.distribution.house',
        conductor: 'positive',
        aggregate_a: feeder.design_current_a,
        rating_a: limit,
        status: 'blocked',
      }),
    );
    expect(design.status).toBe('blocked');
  }, 90_000);

  it('cannot use another supply to settle an over-limit bank fault obligation', () => {
    const fault = { ...requirements.installation.fault!, prospective_a: { min: 35, max: 55 } };
    const result = designDcSystems({
      ...requirements,
      cables: requirements.cables.slice(-1),
      operating_cases: requirements.operating_cases.slice(0, 1),
      installation: { ...requirements.installation, fault },
    }).candidates[0]!;
    expect(result.status).toBe('blocked');
    expect(proposed(result)[0]!.recommendation.options[0]!.passport.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'source-protection:storage.dc', status: 'blocked' }),
        expect.objectContaining({
          id: 'functional:designed-storage-duty.bms_installation',
          status: 'blocked',
        }),
      ]),
    );
  }, 120_000);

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
