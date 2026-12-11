import { describe, expect, it } from 'vitest';
import {
  designHistoricalDcSystems as designDcSystems,
  evaluateHistoricalInstalledSystem as evaluateInstalledSystem,
} from './fixtures/historical-operating-evaluation.js';
import { parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { parseEngineeringPassport } from '../src/engineering-passport.js';
import { installationPreferenceFacts } from '../src/installation-recommendation.js';
import { passportDigest } from '../src/passport-integrity.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import type {
  CommissioningEvidence,
  ProposedInstallation,
} from '../src/practical-installation-contracts.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import {
  bundledPvAlternative,
  compactPanelAlternative,
  controlOutgoing,
  e9AcReference,
  e9MixedSplitReference,
  e9PvReference,
  publishedInstallationFixture,
  premise,
  primary,
  line,
  neutral,
  earth,
  location,
} from './fixtures/e9-installation-products.js';

function candidatePassport(input: DcDesignInput) {
  const design = designDcSystems(input);
  const candidate = design.candidates[0]!;
  if (!('scenarios' in candidate) || !candidate.scenarios)
    throw new Error('No fitted E9 candidate. ' + candidate.issue);
  const passport = candidate.scenarios[0]!.recommendation.options[0]!.passport;
  if (!passport.practical_installation)
    throw new Error('No independently evaluated practical installation.');
  return { design, candidate, passport, receipt: passport.practical_installation };
}

function replay(
  passport: EngineeringPassport,
  plan: ProposedInstallation,
  {
    topology = passport.input.architecture.power_topology,
    records = passport.component_bindings.map(({ record }) => record),
    attest = [] as readonly CommissioningEvidence[],
  } = {},
) {
  return evaluateInstalledSystem(
    {
      ...passport.input,
      assumptions: [
        ...passport.input.assumptions,
        ...attest.map((evidence) => ({
          id: evidence.assumption_id,
          origin: 'project' as const,
          statement: 'Fictional independent inspection assertion',
          commissioning_evidence_digest: passportDigest(evidence),
        })),
      ],
      architecture: {
        ...passport.input.architecture,
        power_topology: { ...topology, proposed_installation: plan },
      },
    },
    records,
  );
}

describe('E9 practical installed acceptance', () => {
  const buildIntegrated = () => {
    const { input, plan } = e9AcReference();
    const studyGeometry: ProposedInstallation = {
      ...plan,
      routes: plan.routes.map((route) =>
        route.conductor_id === line
          ? { ...route, length: { kind: 'proposed', one_way_m: 2 } }
          : route,
      ),
    };
    const blocked: ProposedInstallation = {
      ...studyGeometry,
      id: 'orientation-adverse',
      placements: plan.placements.map((row) =>
        row.instance_id === primary ? { ...row, orientation_id: 'prohibited' } : row,
      ),
    };
    const generated: ProposedInstallation = {
      ...studyGeometry,
      commissioning_criteria: [
        {
          subject_id: primary,
          check: 'measurement',
          assumption_id: premise,
          reference: 'Fictional commissioning voltage window',
          requirement: 'mandatory',
          measurement: { unit: 'V', accepted_range: { min: 119, max: 121 } },
        },
      ],
      placements: plan.placements.filter(({ instance_id }) => instance_id !== primary),
      placement_search: [{ instance_id: primary, allowed_location_ids: [location] }],
    };
    const fit = candidatePassport({
      ...input,
      max_design_attempts: 3,
      installation_alternatives: [
        blocked,
        { ...plan, id: 'ac-changed-fault-study-route' },
        generated,
      ],
    });
    return { ...fit, plan: fit.passport.input.architecture.power_topology.proposed_installation! };
  };
  let immutableReference: ReturnType<typeof buildIntegrated> | undefined;
  const integrated = () => (immutableReference ??= buildIntegrated());

  it(
    'reconstructs the actual AC routes and retains evaluated placement alternatives and inventory quantities',
    { timeout: 120_000 },
    () => {
      const { design, candidate, receipt, passport } = integrated();
      expect(design.schema_version).toBe('dc-system-design-result.v27');
      expect(passport.evaluator_revision).toBe('installed-system-proof/1.31.0');
      expect(candidate.search.attempts[0]?.practical).toMatchObject({
        plan_id: 'orientation-adverse',
        proposed_installation: 'blocked',
      });
      expect(candidate.search.attempts[1]?.practical).toMatchObject({
        plan_id: 'ac-changed-fault-study-route',
        electrical: 'unresolved',
        routed_conductors: expect.arrayContaining([
          expect.objectContaining({ id: line, one_way_m: 2.5 }),
        ]),
      });
      expect(candidate.status).toBe('satisfied');
      expect(receipt.status.placement).toBe('satisfied');
      expect(candidate.search.selected['installation:placement:' + primary]).toBeDefined();
      expect(receipt.status.thermal).toBe('satisfied');
      expect(receipt.status.configuration).toBe('satisfied');
      expect(receipt.status.actual_installation_verification).toBe('unresolved');
      expect(receipt.conductors.find(({ id }) => id === line)?.leg.length_m).toBe(2);
      expect(receipt.conductors.find(({ id }) => id === neutral)?.leg.length_m).toBe(2);
      expect(receipt.conductors.find(({ id }) => id === earth)?.conductor).toBe('protective_earth');
      expect(receipt.purchasing.inventory.find(({ id }) => id === line)).toMatchObject({
        installed_quantity: 2,
        purchase_quantity: 3,
      });
      expect(receipt.purchasing.inventory.find(({ id }) => id === 'storage')).toMatchObject({
        acquisition: 'retained',
        purchase_quantity: 0,
      });
      expect(receipt.purchasing.cost.complete).toBe(false);
      expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
      expect(parseEngineeringPassport(JSON.stringify(passport)).passport_digest).toBe(
        passport.passport_digest,
      );
      captureEngineeringProof('e9-complete-b-ac-installation', design);
    },
  );

  it(
    'reevaluates changed project and equipment premises and rejects a favorable forged report',
    { timeout: 120_000 },
    () => {
      const { passport, plan, receipt } = integrated();
      const changed = replay(passport, {
        ...plan,
        locations: plan.locations.map((row) => ({
          ...row,
          thermal: { ...row.thermal!, ambient_c: { min: 20, max: 60 } },
        })),
        routes: plan.routes.map((row) =>
          row.conductor_id === earth
            ? { ...row, length: { kind: 'proposed', one_way_m: 19 } }
            : row,
        ),
        terminations: plan.terminations.map((row) =>
          row.conductor_id === line ? { ...row, point_id: 'unapproved-termination-point' } : row,
        ),
        settings: plan.settings.map((row) =>
          row.instance_id === primary ? { ...row, proposed: 'secondary' } : row,
        ),
      });
      expect(changed.practical_installation?.status.thermal).toBe('blocked');
      expect(changed.practical_installation?.status.connection).toBe('blocked');
      expect(changed.practical_installation?.findings).toContainEqual(
        expect.objectContaining({
          subject_id: expect.stringContaining(line),
          id: expect.stringContaining('"termination"'),
          status: 'blocked',
        }),
      );
      expect(changed.practical_installation?.status.configuration).toBe('blocked');
      const warm = replay(passport, {
        ...plan,
        locations: plan.locations.map((row) => ({
          ...row,
          thermal: { ...row.thermal!, ambient_c: { min: 33, max: 37 } },
        })),
      });
      expect(warm.practical_installation?.findings).toContainEqual(
        expect.objectContaining({
          subject_id: primary,
          id: expect.stringContaining('output_derating'),
          status: 'blocked',
        }),
      );
      expect(
        changed.decisions.find(
          ({ id }) => id.startsWith('configured-premise:') && id.includes(primary),
        )?.status,
      ).toBe('blocked');
      const { passport_digest: _, ...body } = changed;
      const forged = { ...body, practical_installation: receipt };
      expect(() =>
        parseEngineeringPassport(
          JSON.stringify({ ...forged, passport_digest: passportDigest(forged) }),
        ),
      ).toThrow();
      captureEngineeringProof('e9-complete-d-adverse-installed', changed);
    },
  );

  it(
    'reconstructs the fitted DC and PV equipment, factory leads and exact kit purchase quantities',
    { timeout: 300_000 },
    () => {
      const { input, plan } = e9PvReference();
      const bundled = bundledPvAlternative(plan);
      const inadequateConduit: ProposedInstallation = {
        ...bundled,
        id: 'admissible-conduit-with-insufficient-ampacity',
        routes: bundled.routes.map((route) =>
          route.environment === 'fixture-conduit'
            ? { ...route, environment: 'fixture-insulated-conduit' }
            : route,
        ),
      };
      const { design, candidate, receipt, passport } = candidatePassport({
        ...input,
        max_design_attempts: 3,
        installation_alternatives: [plan, bundled, inadequateConduit],
      });
      expect(receipt.voltage_domains.some(({ kind }) => kind === 'pv_dc')).toBe(true);
      expect(candidate.practical?.electrical).toBe('satisfied');
      expect(receipt.status.thermal).toBe('satisfied');
      expect(receipt.status.practical).toBe('satisfied');
      expect(
        new Set(receipt.voltage_domains.map(({ nominal_voltage_v }) => nominal_voltage_v)).size,
      ).toBeGreaterThan(2);
      expect(
        receipt.equipment.some(({ instance_id }) => instance_id.startsWith('storage.string-')),
      ).toBe(true);
      expect(receipt.conductors.some(({ factory_assembly_id }) => factory_assembly_id)).toBe(true);
      expect(receipt.purchasing.kit).toContainEqual(
        expect.objectContaining({ used_quantity: 1, unused_quantity: 1 }),
      );
      expect(receipt.purchasing.inventory).toContainEqual(
        expect.objectContaining({
          component_id: 'fixture.aster.e9-extra-sleeve',
          installed_quantity: 2,
          purchase_quantity: 1,
        }),
      );
      expect(candidate.search.coverage).toBe('incomplete');
      const routed = candidate.search.attempts.map(({ practical }) => practical);
      expect(routed[1]).toMatchObject({
        plan_id: 'photovoltaic-conduit-installation',
        routed_conductors: expect.arrayContaining([
          expect.objectContaining({
            id: controlOutgoing,
            one_way_m: 2,
            area_mm2: 16,
            length_basis: 'measured',
          }),
        ]),
      });
      expect(routed[0]).toMatchObject({
        routed_conductors: expect.arrayContaining([
          expect.objectContaining({ id: controlOutgoing, area_mm2: 4, length_basis: 'proposed' }),
        ]),
      });
      expect(routed[2]).toMatchObject({
        plan_id: inadequateConduit.id,
        electrical: 'blocked',
        proposed_installation: 'satisfied',
      });
      const installed = passport.input.architecture.power_topology.proposed_installation!;
      const missing = replay(passport, {
        ...installed,
        fitted_parts: installed.fitted_parts.filter(
          ({ requirement_id }) => requirement_id !== 'clip',
        ),
      });
      expect(missing.practical_installation?.status.procurement).toBe('unresolved');
      expect(missing.practical_installation?.purchasing.kit[0]?.unused_quantity).toBe(2);
      const raw = JSON.stringify(design);
      expect(parseDcDesign(raw).result_digest).toBe(design.result_digest);
      const forged = JSON.parse(raw);
      const portableInventory =
        forged.candidates[0].scenarios[0].recommendation.options[0].passport.practical_installation
          .purchasing;
      portableInventory.kit.push(portableInventory.kit[0]);
      const { result_digest: _digest, ...body } = forged;
      expect(() =>
        parseDcDesign(JSON.stringify({ ...body, result_digest: passportDigest(body) })),
      ).toThrow();
      captureEngineeringProof('e9-complete-a-c-dc-pv-kit-installation', design);
      const compact = compactPanelAlternative(input, plan);
      const alternate = candidatePassport(compact.input);
      expect(
        alternate.candidate.status,
        JSON.stringify(
          alternate.candidate.search.attempts.map(({ choices, status }) => ({
            panel: choices['distribution:demand.controls'],
            status,
          })),
        ),
      ).toBe('satisfied');
      expect(alternate.candidate.search.attempts[0]?.status).toBe('unresolved');
      expect(
        alternate.receipt.equipment.find(({ instance_id }) => instance_id === compact.owner)
          ?.placement,
      ).toMatchObject({
        component_id: compact.compactPanelId,
        location_id: 'controls-access-pocket',
      });
      expect(parseDcDesign(JSON.stringify(alternate.design)).result_digest).toBe(
        alternate.design.result_digest,
      );
      captureEngineeringProof('e9-complete-d-equipment-alternative', alternate.design);
    },
  );

  it(
    'keeps service access and independently reviewed commissioning evidence scoped to the exact fit',
    { timeout: 120_000 },
    () => {
      const { passport, plan, receipt } = integrated();
      const locationPlan = plan.locations[0]!;
      const placement = plan.placements.find(({ instance_id }) => instance_id === primary)!;
      const blocked = replay(passport, {
        ...plan,
        locations: [
          {
            ...locationPlan,
            obstructions: [
              ...locationPlan.obstructions,
              {
                id: 'cover-removal-obstruction',
                volume: {
                  origin_mm: [placement.origin_mm[0], placement.origin_mm[1], 25],
                  size_mm: [5, 5, 5],
                },
              },
            ],
          },
        ],
      }).practical_installation!;
      expect(blocked.findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            subject_id: primary,
            id: expect.stringContaining('"body"'),
            status: 'satisfied',
          }),
          expect.objectContaining({
            subject_id: primary,
            id: expect.stringContaining('service-clearance'),
            status: 'blocked',
          }),
        ]),
      );
      const undersized = replay(passport, {
        ...plan,
        locations: [
          { ...locationPlan, volume: { ...locationPlan.volume, size_mm: [35, 100, 100] } },
        ],
      }).practical_installation!;
      expect(undersized.findings).toContainEqual(
        expect.objectContaining({
          subject_id: primary,
          id: expect.stringContaining('"body"'),
          status: 'blocked',
        }),
      );
      const fixed = plan.fixed_placements[0]!;
      const shiftedFixed = replay(passport, {
        ...plan,
        placements: plan.placements.map((row) =>
          row.instance_id === fixed.instance_id
            ? { ...row, origin_mm: [row.origin_mm[0] + 1, row.origin_mm[1], row.origin_mm[2]] }
            : row,
        ),
      }).practical_installation!;
      expect(shiftedFixed.findings).toContainEqual(
        expect.objectContaining({
          subject_id: fixed.instance_id,
          id: expect.stringContaining('"fixed"'),
          status: 'blocked',
        }),
      );
      const evidence = {
        subject_id: primary,
        check: 'orientation' as const,
        state: 'independently_verified' as const,
        assumption_id: 'fictional.actual-orientation',
        reference: 'Fictional physical inspection schedule',
        proposed_installation_digest: receipt.proposed_installation_digest,
      };
      const reviewed = replay(
        passport,
        {
          ...plan,
          commissioning: [evidence],
        },
        { attest: [evidence] },
      ).practical_installation!;
      expect(
        reviewed.commissioning.find(
          ({ subject_id, check }) => subject_id === primary && check === 'orientation',
        )?.status,
      ).toBe('verified');
      expect(reviewed.status.actual_installation_verification).toBe('unresolved');
      const measured = {
        ...evidence,
        check: 'measurement' as const,
        measurement: { value: 126, unit: 'V' },
      };
      const adverseReading = replay(
        passport,
        {
          ...plan,
          commissioning: [measured],
        },
        { attest: [measured] },
      ).practical_installation!;
      expect(adverseReading.status.actual_installation_verification).toBe('blocked');
      const shifted = replay(
        passport,
        {
          ...plan,
          commissioning: [evidence],
          placements: plan.placements.map((row) =>
            row.instance_id === primary
              ? { ...row, origin_mm: [row.origin_mm[0] + 1, row.origin_mm[1], row.origin_mm[2]] }
              : row,
          ),
        },
        { attest: [evidence] },
      ).practical_installation!;
      expect(
        shifted.commissioning.find(
          ({ subject_id, check }) => subject_id === primary && check === 'orientation',
        )?.status,
      ).toBe('reported');
    },
  );

  it(
    'withholds routed applicability and retains sizing guidance when an allowed route is unestablished',
    { timeout: 120_000 },
    () => {
      const { design, plan } = integrated();
      const alternative: ProposedInstallation = {
        ...plan,
        id: 'length-unestablished',
        routes: plan.routes.map((row) =>
          row.conductor_id === line ? { ...row, length: { kind: 'unestablished' } } : row,
        ),
      };
      const {
        design: held,
        candidate,
        receipt,
      } = candidatePassport({
        ...design.input,
        max_design_attempts: 1,
        installation_alternatives: [alternative, plan],
      });
      expect(candidate.search.coverage).toBe('incomplete');
      expect(receipt.status.connection).toBe('unresolved');
      expect(candidate.practical?.conductor_sizing_advisories).toContainEqual(
        expect.objectContaining({
          conductor_id: line,
          status: 'advisory_only',
          scope: 'one_way_single_physical_conductor',
          candidates: expect.arrayContaining([
            expect.objectContaining({ drop_v_per_m: expect.any(Number) }),
          ]),
        }),
      );
      captureEngineeringProof('e9-complete-d-bounded-design', held);
    },
  );
  it(
    'keeps missing required parts, route authority and unavailable items visible to purchasing comparisons',
    {
      timeout: 120_000,
    },
    () => {
      const { candidate, passport, receipt, plan } = integrated();
      const option = candidate.scenarios[0]!.recommendation.options[0]!;
      const completePlan: ProposedInstallation = {
        ...plan,
        fixed_placements: [
          ...plan.fixed_placements,
          plan.placements.find(({ instance_id }) => instance_id === primary)!,
        ],
        purchasing: receipt.purchasing.inventory.map(({ id, unit }) => ({
          item_id: id,
          source: { reference: 'Fictional complete purchase quote' },
          package: { unit, quantity: 1 },
          availability: 'available',
          price: { currency: 'USD', per_package: 2 },
          package_mass_kg: 0.1,
          installed_mass_per_unit_kg: 0.05,
        })),
      };
      const complete = replay(passport, completePlan).practical_installation!;
      expect(complete.purchasing.cost.complete).toBe(true);
      expect(complete.purchasing.installed_mass.total).toBeGreaterThan(0);
      expect(complete.purchasing.inventory.find(({ id }) => id === primary)?.acquisition).toBe(
        'new',
      );
      expect(installationPreferenceFacts(option, complete)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'purchase_cost', completeness: 'complete' }),
          expect.objectContaining({ kind: 'weight', completeness: 'complete' }),
        ]),
      );

      const instance = passport.input.architecture.installation.component_instances.find(
        ({ id }) => id === primary,
      )!;
      const records = passport.component_bindings.map(({ record }) =>
        record.id === instance.component_id
          ? publishedInstallationFixture(record, {
              installation_requirements: {
                ...record.installation_requirements!,
                required_parts: [{ id: 'unidentified-cover', kind: 'accessory', quantity: 1 }],
              },
            })
          : record,
      );
      const adverse = replay(passport, completePlan, { records });
      const purchasing = adverse.practical_installation!.purchasing;
      const outstandingId = 'part:' + JSON.stringify([primary, 'unidentified-cover']);
      expect(purchasing.outstanding_requirements).toContainEqual(
        expect.objectContaining({
          id: outstandingId,
          component_id: null,
          required_quantity: 1,
          installed_quantity: null,
          purchase_quantity: null,
        }),
      );
      expect(purchasing.cost.known_subtotals).toEqual(complete.purchasing.cost.known_subtotals);
      expect(purchasing.cost).toMatchObject({
        complete: false,
        unknown_item_ids: expect.arrayContaining([outstandingId]),
      });
      expect(purchasing.installed_mass).toMatchObject({
        total: null,
        known_subtotal: complete.purchasing.installed_mass.known_subtotal,
        unknown_item_ids: expect.arrayContaining([outstandingId]),
      });
      expect(purchasing.new_purchase_mass).toMatchObject({
        total: null,
        unknown_item_ids: expect.arrayContaining([outstandingId]),
      });
      expect(installationPreferenceFacts(option, adverse.practical_installation!)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'purchase_cost', completeness: 'incomplete' }),
          expect.objectContaining({ kind: 'weight', completeness: 'incomplete' }),
        ]),
      );

      const unavailablePlan: ProposedInstallation = {
        ...completePlan,
        routes: completePlan.routes.map((route) =>
          route.conductor_id === line
            ? { ...route, assumption_id: 'missing.route.witness' }
            : route.conductor_id === neutral
              ? { ...route, location_ids: ['unavailable-location'] }
              : route,
        ),
        purchasing: completePlan.purchasing.map((entry) =>
          entry.item_id === primary ? { ...entry, availability: 'unavailable' } : entry,
        ),
      };
      const unavailable = replay(passport, unavailablePlan).practical_installation!;
      for (const id of [line, neutral]) {
        expect(unavailable.purchasing.inventory.find((row) => row.id === id)).toMatchObject({
          installed_quantity: null,
          purchase_quantity: null,
          installed_mass_kg: null,
        });
      }
      expect(unavailable.purchasing.unavailable_item_ids).toContain(primary);
      expect(unavailable.status.procurement).toBe('blocked');

      const onlyUnavailable = candidatePassport({
        ...integrated().design.input,
        max_design_attempts: 1,
        installation_alternatives: [
          {
            ...completePlan,
            purchasing: unavailablePlan.purchasing,
          },
        ],
      }).design.practical_recommendation!;
      expect(onlyUnavailable.evaluated_options).toEqual([
        expect.objectContaining({
          electrical: 'satisfied',
          proposed_installation: 'satisfied',
          procurement: 'blocked',
          unavailable_item_ids: [primary],
        }),
      ]);
      expect(onlyUnavailable.preference_fronts).toEqual([]);

      const { passport_digest: _, ...body } = adverse;
      const forged = {
        ...body,
        practical_installation: {
          ...adverse.practical_installation!,
          purchasing: complete.purchasing,
        },
      };
      expect(() =>
        parseEngineeringPassport(
          JSON.stringify({ ...forged, passport_digest: passportDigest(forged) }),
        ),
      ).toThrow();
      captureEngineeringProof('e9-complete-purchasing-hold', adverse);
    },
  );

  it(
    'requires source-owned companion settings independently of proposal dependencies and installed observations',
    {
      timeout: 120_000,
    },
    () => {
      const { passport, plan, receipt } = integrated();
      const role = JSON.stringify([primary, 'coordination-role']);
      const setting = (proof: EngineeringPassport) =>
        proof.practical_installation!.settings.find(({ id }) => id === role);
      expect(setting(passport)).toMatchObject({
        status: 'satisfied',
        source_dependencies: [
          { setting_id: 'transfer-output', value: 'enabled', applicability: 'applicable' },
        ],
      });
      expect(receipt.commissioning.find(({ subject_id }) => subject_id === role)?.status).toBe(
        'planned',
      );
      const proposed = plan.settings.filter(
        ({ instance_id, setting_id }) =>
          instance_id !== primary || setting_id !== 'transfer-output',
      );
      expect(proposed.find(({ instance_id }) => instance_id === primary)?.requires).toBeUndefined();
      expect(setting(replay(passport, { ...plan, settings: proposed }))?.status).toBe('unresolved');
      const incompatible = replay(passport, {
        ...plan,
        settings: plan.settings.map((row) =>
          row.instance_id === primary && row.setting_id === 'transfer-output'
            ? { ...row, proposed: 'disabled' }
            : row,
        ),
      });
      expect(setting(incompatible)?.status).toBe('blocked');
      expect(
        incompatible.decisions.find(({ id }) => id === 'configured-premise:' + role)?.status,
      ).toBe('blocked');

      const component = plan.settings.find(
        ({ instance_id }) => instance_id === primary,
      )!.component_id;
      const records = passport.component_bindings.map(({ record }) => {
        if (record.id !== component) return record;
        const publication = record.installation_requirements!;
        return publishedInstallationFixture(record, {
          installation_requirements: {
            ...publication,
            settings: publication.settings!.map((row) =>
              row.id === 'coordination-role'
                ? {
                    ...row,
                    dependencies: [{ setting_id: 'transfer-output', value: 'disabled' }],
                  }
                : row,
            ),
          },
        });
      });
      const changed = replay(passport, plan, { records });
      expect(setting(changed)?.status).toBe('blocked');
      expect(changed.practical_installation!.proposed_installation_digest).not.toBe(
        receipt.proposed_installation_digest,
      );
    },
  );

  it(
    'binds inspections to stable protection and bonding scope and keeps independent quantities mandatory',
    {
      timeout: 120_000,
    },
    () => {
      const { passport, plan, receipt } = integrated();
      const topology = passport.input.architecture.power_topology;
      const ac = topology.ac_system!;
      const subject_id = 'ac-source-mode:inverter';
      const evidence: CommissioningEvidence = {
        subject_id,
        check: 'bonding_isolation',
        state: 'independently_verified',
        assumption_id: 'fictional.bond-inspection',
        reference: 'Fictional inspection sheet 12',
        proposed_installation_digest: receipt.proposed_installation_digest,
      };
      const inspect = (proof: EngineeringPassport, subject: string, check: string) =>
        proof.practical_installation!.commissioning.find(
          (task) => task.subject_id === subject && task.check === check,
        );
      expect(inspect(passport, 'ac.branch-protection.l1-native', 'protection')?.status).toBe(
        'planned',
      );
      const evidencePlan = { ...plan, commissioning: [evidence] };
      const simplyAsserted = replay(passport, {
        ...plan,
        commissioning: [{ ...evidence, assumption_id: premise }],
      });
      expect(inspect(simplyAsserted, subject_id, evidence.check)?.status).toBe('reported');
      const valid = replay(passport, evidencePlan, { attest: [evidence] });
      expect(inspect(valid, subject_id, evidence.check)?.status).toBe('verified');
      const changed = replay(passport, evidencePlan, {
        attest: [evidence],
        topology: {
          ...topology,
          ac_system: {
            ...ac,
            requirements: {
              ...ac.requirements,
              installation: {
                ...ac.requirements.installation,
                bonding: 'unresolved',
              },
            },
          },
        },
      });
      expect(changed.practical_installation!.conductors.map(({ id }) => id)).toEqual(
        receipt.conductors.map(({ id }) => id),
      );
      expect(inspect(changed, subject_id, evidence.check)?.status).toBe('reported');
      const changedCurrent = replay(passport, evidencePlan, {
        attest: [evidence],
        topology: {
          ...topology,
          ac_system: {
            ...ac,
            flow: { ...ac.flow, external_input_a: ac.flow.external_input_a + 1 },
          },
        },
      });
      expect(inspect(changedCurrent, subject_id, evidence.check)?.status).toBe('verified');

      const torque = receipt.commissioning.find(
        ({ check, independent_measurement }) => check === 'torque' && independent_measurement,
      )!;
      const range = torque.independent_measurement!.accepted_range;
      const loose = {
        ...plan,
        commissioning_criteria: [
          ...(plan.commissioning_criteria ?? []),
          {
            subject_id: torque.subject_id,
            check: 'torque' as const,
            requirement: 'advisory' as const,
            assumption_id: premise,
            reference: 'Fictional project criterion with a lower limit',
            measurement: { unit: 'N·m', accepted_range: { min: range.min / 2, max: range.max } },
          },
        ],
      };
      const looseDigest = replay(passport, loose).practical_installation!
        .proposed_installation_digest;
      const reading: CommissioningEvidence = {
        ...evidence,
        subject_id: torque.subject_id,
        check: 'torque',
        assumption_id: 'fictional.torque-inspection',
        proposed_installation_digest: looseDigest,
      };
      const measure = (m: CommissioningEvidence) =>
        inspect(
          replay(passport, { ...loose, commissioning: [m] }, { attest: [m] }),
          torque.subject_id,
          'torque',
        );
      expect(measure(reading)?.status).toBe('reported');
      expect(
        measure({ ...reading, measurement: { value: range.min, unit: 'lb-in' } })?.status,
      ).toBe('reported');
      expect(
        measure({ ...reading, measurement: { value: range.min / 2, unit: 'N·m' } }),
      ).toMatchObject({
        status: 'adverse',
        requirement: 'mandatory',
        governing_measurements: [
          expect.objectContaining({ authority: 'terminal_rating', accepted_range: range }),
          expect.objectContaining({ authority: 'project_criterion' }),
        ],
      });
      expect(measure({ ...reading, measurement: { value: range.min, unit: 'N·m' } })?.status).toBe(
        'verified',
      );
      const { passport_digest: _, ...body } = changed;
      const forged = { ...body, practical_installation: valid.practical_installation };
      expect(() =>
        parseEngineeringPassport(
          JSON.stringify({ ...forged, passport_digest: passportDigest(forged) }),
        ),
      ).toThrow();
    },
  );

  it(
    'uses physical 120 V and 240 V branch pairs in mixed split-phase conductor advisories',
    {
      timeout: 150_000,
    },
    () => {
      const { input, plan } = e9MixedSplitReference();
      const load120 = input.ac!.loads.find(
        ({ connection }) =>
          connection?.fixed === 'l1_neutral' || connection?.fixed === 'l2_neutral',
      )!;
      const load240 = input.ac!.loads.find(({ connection }) => connection?.fixed === 'l1_l2')!;
      expect(load120).toBeDefined();
      expect(load240).toBeDefined();
      const splitLines = [load120, load240].map(
        ({ id, connection }) =>
          'ac.branch.' +
          id +
          '.output.' +
          (connection!.fixed === 'l2_neutral' ? 'ac_line_2' : 'ac_line'),
      );
      const routeMissing = {
        ...plan,
        routes: plan.routes.map((row) =>
          splitLines.includes(row.conductor_id) || row.conductor_id === 'ac.main-feeder.ac_line'
            ? { ...row, length: { kind: 'unestablished' as const } }
            : row,
        ),
      };
      const { design, candidate } = candidatePassport({
        ...input,
        installation_alternatives: [routeMissing],
      });
      const rows = candidate.practical!.conductor_sizing_advisories;
      for (const [index, voltage] of [120, 240].entries()) {
        const row = rows.find(({ conductor_id }) => conductor_id === splitLines[index]);
        const related = index === 0 ? 'ac_neutral' : 'ac_line_2';
        expect(row).toMatchObject({
          voltage_v: voltage,
          status: 'advisory_only',
          advisory_inputs: 'established',
          current_a: expect.any(Number),
          related_fitted_conductor_ids: expect.arrayContaining([
            expect.stringMatching(new RegExp('[.]' + related + '$')),
          ]),
        });
        expect(row?.candidates[0]?.drop_v_per_m).toBeCloseTo(
          row!.current_a! * row!.candidates[0]!.ohm_per_m,
        );
      }
      expect(
        rows.find(({ conductor_id }) => conductor_id === 'ac.main-feeder.ac_line'),
      ).toMatchObject({
        advisory_inputs: 'unresolved',
        voltage_v: null,
        candidates: [],
      });
      expect(parseDcDesign(JSON.stringify(design)).result_digest).toBe(design.result_digest);
      captureEngineeringProof('e9-complete-mixed-split-phase-advisories', design);
    },
  );
});
