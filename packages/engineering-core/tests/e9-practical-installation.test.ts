import { describe, expect, it } from 'vitest';
import { designDcSystems, parseDcDesign, type DcDesignInput } from '../src/dc-system-design.js';
import { evaluateInstalledSystem, parseEngineeringPassport } from '../src/engineering-passport.js';
import { passportDigest } from '../src/passport-integrity.js';
import type { EngineeringPassport } from '../src/engineering-passport-contracts.js';
import type { ProposedInstallation } from '../src/practical-installation-contracts.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';
import {
  bundledPvAlternative,
  compactPanelAlternative,
  controlOutgoing,
  e9AcReference,
  e9PvReference,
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

function replay(passport: EngineeringPassport, plan: ProposedInstallation) {
  const { architecture } = passport.input;
  return evaluateInstalledSystem(
    {
      ...passport.input,
      architecture: {
        ...architecture,
        power_topology: { ...architecture.power_topology, proposed_installation: plan },
      },
    },
    passport.component_bindings.map(({ record }) => record),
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
      expect(design.schema_version).toBe('dc-system-design-result.v26');
      expect(passport.evaluator_revision).toBe('installed-system-proof/1.30.0');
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
      captureEngineeringProof('e9-b-ac-installation', design);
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
      captureEngineeringProof('e9-d-adverse-installed', changed);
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
      captureEngineeringProof('e9-a-c-dc-pv-kit-installation', design);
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
      captureEngineeringProof('e9-d-equipment-alternative', alternate.design);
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
        assumption_id: premise,
        reference: 'Fictional physical inspection schedule',
        proposed_installation_digest: receipt.proposed_installation_digest,
      };
      const reviewed = replay(passport, {
        ...plan,
        commissioning: [evidence],
      }).practical_installation!;
      expect(
        reviewed.commissioning.find(
          ({ subject_id, check }) => subject_id === primary && check === 'orientation',
        )?.status,
      ).toBe('verified');
      expect(reviewed.status.actual_installation_verification).toBe('unresolved');
      const adverseReading = replay(passport, {
        ...plan,
        commissioning: [
          { ...evidence, check: 'measurement' as const, measurement: { value: 126, unit: 'V' } },
        ],
      }).practical_installation!;
      expect(adverseReading.status.actual_installation_verification).toBe('blocked');
      const shifted = replay(passport, {
        ...plan,
        commissioning: [evidence],
        placements: plan.placements.map((row) =>
          row.instance_id === primary
            ? { ...row, origin_mm: [row.origin_mm[0] + 1, row.origin_mm[1], row.origin_mm[2]] }
            : row,
        ),
      }).practical_installation!;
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
      captureEngineeringProof('e9-d-bounded-design', held);
    },
  );
});
