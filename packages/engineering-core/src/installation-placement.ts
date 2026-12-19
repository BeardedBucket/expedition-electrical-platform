import type { ComponentLibraryRange } from './component-library.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import type { ChooseDesignOption } from './dc-system-design-search.js';
import { projectWitness } from './circuit-demand-evidence.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type {
  EquipmentInstallationPublication,
  InstallationBox,
  InstallationClearance,
  Millimetres3,
  ProposedEquipmentPlacement,
  ProposedInstallation,
} from './practical-installation-contracts.js';

export type PracticalStatus =
  'satisfied' | 'blocked' | 'unresolved' | 'inapplicable' | 'not_evaluated';
export type PracticalCategory =
  'placement' | 'thermal' | 'connection' | 'procurement' | 'configuration';

export interface PracticalFinding {
  readonly id: string;
  readonly subject_id: string;
  readonly category: PracticalCategory;
  readonly requirement: 'mandatory' | 'advisory';
  readonly status: PracticalStatus;
  readonly reason: string;
}

export function practicalStatus(findings: readonly PracticalFinding[]): PracticalStatus {
  const required = findings.filter(({ requirement }) => requirement === 'mandatory');
  if (required.some(({ status }) => status === 'blocked')) return 'blocked';
  if (required.some(({ status }) => status === 'unresolved')) return 'unresolved';
  if (required.some(({ status }) => status === 'not_evaluated')) return 'not_evaluated';
  return required.some(({ status }) => status === 'satisfied') ? 'satisfied' : 'inapplicable';
}

export type RecordPracticalFinding = (
  category: PracticalCategory,
  subject_id: string,
  check: string,
  status: PracticalStatus,
  reason: string,
  requirement?: PracticalFinding['requirement'],
) => void;

export const byKey = <T>(rows: readonly T[], key: (row: T) => string, scope: string) => {
  const index = new Map<string, T>();
  for (const row of rows) {
    const id = key(row);
    if (index.has(id)) throw new TypeError('Ambiguous ' + scope + ' identity: ' + id);
    index.set(id, row);
  }
  return index;
};

export function rangeApplies(
  available: ComponentLibraryRange,
  required: ComponentLibraryRange,
): PracticalStatus {
  if (available.min > available.max || required.min > required.max)
    throw new TypeError('Reversed range in installation evidence.');
  return available.min <= required.min && required.max <= available.max ? 'satisfied' : 'blocked';
}

const axes = [0, 1, 2] as const;
const vector = (coordinate: (axis: (typeof axes)[number]) => number): Millimetres3 => [
  coordinate(0),
  coordinate(1),
  coordinate(2),
];
const end = (box: InstallationBox, axis: (typeof axes)[number]) =>
  box.origin_mm[axis] + box.size_mm[axis];
const contains = (outer: InstallationBox, inner: InstallationBox) =>
  axes.every((i) => outer.origin_mm[i] <= inner.origin_mm[i] && end(inner, i) <= end(outer, i));
// Touching a face is allowed. The declared clearance box accounts for spacing.
const intersects = (a: InstallationBox, b: InstallationBox) =>
  axes.every((i) => a.origin_mm[i] < end(b, i) && b.origin_mm[i] < end(a, i));
const expanded = (box: InstallationBox, clearance: InstallationClearance): InstallationBox => ({
  origin_mm: vector((i) => box.origin_mm[i] - clearance.before_mm[i]),
  size_mm: vector((i) => box.size_mm[i] + clearance.before_mm[i] + clearance.after_mm[i]),
});
const samePlacement = (a: ProposedEquipmentPlacement, b: ProposedEquipmentPlacement) =>
  a.component_id === b.component_id &&
  a.location_id === b.location_id &&
  a.orientation_id === b.orientation_id &&
  axes.every((i) => a.origin_mm[i] === b.origin_mm[i]);

export function materializePlacement(
  input: DcDesignInput,
  plan: ProposedInstallation,
  instances: ReadonlyMap<string, string>,
  choose: ChooseDesignOption,
): ProposedInstallation {
  if (!plan.placement_search?.length) return plan;
  const explicit = new Set(
    [...plan.placements, ...plan.fixed_placements].map(({ instance_id }) => instance_id),
  );
  const placements = [...plan.placements];
  const catalog = new Map(input.catalog.map((record) => [record.id, record]));
  const placementBox = (placement: ProposedEquipmentPlacement) => {
    const product = catalog.get(placement.component_id);
    const body = product?.dimensions_mm;
    const dimensionOrder = product?.installation_requirements?.mounting?.orientations.find(
      ({ id }) => id === placement.orientation_id,
    )?.body_axis_order;
    if (!body || !dimensionOrder || !hasCurrentCanonicalVerification(product!)) return;
    const order = dimensionOrder.split('') as ('x' | 'y' | 'z')[];
    return { origin_mm: placement.origin_mm, size_mm: vector((i) => body[order[i]!]) };
  };
  for (const target of plan.placement_search) {
    if (explicit.has(target.instance_id)) continue;
    const componentId = instances.get(target.instance_id);
    const product = componentId && catalog.get(componentId);
    if (!product || !hasCurrentCanonicalVerification(product)) continue;
    const options: ProposedEquipmentPlacement[] = [];
    for (const location of plan.locations) {
      if (!target.allowed_location_ids.includes(location.id)) continue;
      const obstructions = [
        ...location.obstructions.map(({ volume }) => volume),
        ...[...placements, ...plan.fixed_placements].flatMap((placement) => {
          const box = placement.location_id === location.id ? placementBox(placement) : undefined;
          return box ? [box] : [];
        }),
      ];
      for (const orientation of product.installation_requirements?.mounting?.orientations ?? []) {
        if (!orientation.surface_kinds.includes(location.surface_kind)) continue;
        const mandatory = orientation.clearances.filter(
          ({ requirement }) => requirement === 'mandatory',
        );
        const margin = vector((i) =>
          Math.max(0, ...mandatory.map(({ before_mm }) => before_mm[i])),
        );
        // Restrict the generated search to the location origin and a single
        // translation onto each encountered obstacle's far face. An exhausted
        // list is not an exhaustive packing proof.
        const anchors = [
          location.volume.origin_mm,
          ...obstructions.flatMap((obstruction) =>
            axes.map((axis) =>
              vector((i) => (i === axis ? end(obstruction, i) : location.volume.origin_mm[i])),
            ),
          ),
        ];
        for (const anchor of anchors) {
          const placement = {
            instance_id: target.instance_id,
            component_id: product.id,
            location_id: location.id,
            orientation_id: orientation.id,
            origin_mm: vector((i) => anchor[i] + margin[i]),
          };
          const box = placementBox(placement);
          if (!box) continue;
          const fits = [box, ...mandatory.map((clearance) => expanded(box, clearance))].every(
            (envelope) =>
              contains(location.volume, envelope) &&
              !obstructions.some((obstruction) => intersects(obstruction, envelope)),
          );
          // A single admissible anchor represents this location and orientation.
          // Exact fit, access and interference are reconstructed in the Passport.
          if (fits) {
            options.push(placement);
            break;
          }
        }
      }
    }
    const selected = choose('installation:placement:' + target.instance_id, options, (option) =>
      JSON.stringify([option.location_id, option.orientation_id, option.origin_mm]),
    );
    if (selected) placements.push(selected);
    explicit.add(target.instance_id);
  }
  return { ...plan, placements };
}

export function evaluatePlacement(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
  products: ReadonlyMap<string, EquipmentInstallationPublication | undefined>,
  record: RecordPracticalFinding,
) {
  const locations = byKey(plan.locations, ({ id }) => id, 'installation location');
  const placements = byKey(plan.placements, ({ instance_id }) => instance_id, 'placement');
  const fixed = byKey(plan.fixed_placements, ({ instance_id }) => instance_id, 'fixed placement');
  const basis = projectWitness(context, plan.assumption_id);
  const bodies = new Map<string, { location: string; box: InstallationBox }>();
  const unmodeled = new Set<string>();
  const rows = [...products].map(([id, publication]) => {
    const placement = placements.get(id);
    const product = context.componentFor(id);
    const locked = fixed.get(id);
    const location = placement && locations.get(placement.location_id);
    const orientations = publication?.mounting?.orientations;
    const orientation =
      placement && orientations?.find(({ id }) => id === placement.orientation_id);
    const dimensions = context.consume(product, 'dimensions_mm', product.dimensions_mm, [], 'mm');
    const orientedKeys = orientation?.body_axis_order.split('') as
      readonly ('x' | 'y' | 'z')[] | undefined;
    const body =
      placement &&
      location &&
      dimensions &&
      orientedKeys &&
      orientedKeys.every((axis) => dimensions[axis] > 0)
        ? { origin_mm: placement.origin_mm, size_mm: vector((i) => dimensions[orientedKeys[i]!]) }
        : undefined;

    if (locked)
      record(
        'placement',
        id,
        'fixed',
        !basis || !placement
          ? 'unresolved'
          : samePlacement(locked, placement)
            ? 'satisfied'
            : 'blocked',
        'The exact location, orientation and position of retained fixed equipment govern this alternative.',
      );
    if (basis && placement && product.id !== placement.component_id)
      record(
        'placement',
        id,
        'identity',
        'blocked',
        'The placement names a different fitted product.',
      );
    if (!basis || !placement || !location || !orientations || !dimensions)
      record(
        'placement',
        id,
        'basis',
        'unresolved',
        'A project location, exact placement, reviewed body dimensions and mounting authority are required.',
      );
    if (basis && placement && location && orientations)
      record(
        'placement',
        id,
        'orientation',
        orientation?.surface_kinds.includes(location.surface_kind) ? 'satisfied' : 'blocked',
        'The publication governs the orientation and compatible mounting surface.',
      );
    if (body && location && basis && placement?.component_id === product.id) {
      bodies.set(id, { location: location.id, box: body });
    } else if (location) unmodeled.add(location.id);
    else if (!placement) {
      const permitted = plan.placement_search?.find(({ instance_id }) => instance_id === id);
      for (const locationId of permitted?.allowed_location_ids ?? locations.keys())
        unmodeled.add(locationId);
    }
    return {
      id,
      placement: placement ?? null,
      dimensions_mm: dimensions ?? null,
      location,
      orientation,
      body,
      publication,
    };
  });

  for (const [id, placement] of new Map([...placements, ...fixed])) {
    if (!products.has(id))
      record(
        'placement',
        id,
        'instance',
        basis ? 'blocked' : 'unresolved',
        'The named placement is absent from this exact fitted equipment inventory.',
      );
    if (placement.component_id !== context.instances.get(id)?.component_id && fixed.has(id))
      record(
        'placement',
        id,
        'retained_identity',
        basis ? 'blocked' : 'unresolved',
        'The fixed requirement retains its exact equipment identity.',
      );
  }

  const fits = (
    id: string,
    box: InstallationBox,
    location: NonNullable<(typeof rows)[number]['location']>,
  ) => {
    if (
      !contains(location.volume, box) ||
      location.obstructions.some(({ volume }) => intersects(volume, box)) ||
      [...bodies].some(
        ([otherId, other]) =>
          id !== otherId && other.location === location.id && intersects(other.box, box),
      )
    )
      return 'blocked';
    return unmodeled.has(location.id) ? 'unresolved' : 'satisfied';
  };

  const cooling = new Map<string, Map<string, { known_w: number; unresolved: boolean }>>();
  const thermalDuty = new Map<
    string,
    {
      mode_id: string;
      published_heat_bound_w: number | null;
      reconstructed_conversion_heat_w: number | null;
      reconstructed_output_w: number | null;
    }
  >();
  const ac = context.topology.ac_system;
  const acReconciled = context.decisions.some(
    ({ id, status }) => id === 'installed-ac:dispatch' && status === 'satisfied',
  );
  for (const { id, body, location, orientation, publication } of rows) {
    if (body && location && basis) {
      record(
        'placement',
        id,
        'body',
        fits(id, body, location),
        'The oriented equipment body must stay inside the location and avoid all applicable obstructions and fitted bodies.',
      );
      for (const clearance of byKey(
        orientation!.clearances,
        ({ id }) => id,
        'clearance',
      ).values()) {
        record(
          clearance.purpose === 'ventilation' ? 'thermal' : 'placement',
          id,
          'clearance:' + clearance.id,
          fits(id, expanded(body, clearance), location),
          'The independently declared clearance envelope must stay free for its stated purpose.',
          clearance.requirement,
        );
      }
    }
    const thermal = publication?.thermal;
    if (thermal === 'not_applicable') {
      record(
        'thermal',
        id,
        'applicability',
        'inapplicable',
        'The equipment publication excludes thermal installation requirements for this product.',
      );
      continue;
    }
    if (!thermal || !location?.thermal || !basis) {
      if (location) unmodeled.add(location.id);
      record(
        'thermal',
        id,
        'basis',
        'unresolved',
        'Reviewed equipment limits and a project thermal environment are required.',
      );
      continue;
    }
    const environment = location.thermal;
    const unstated = [
      ...(!thermal.operating_ambient_c ? ['operating ambient'] : []),
      ...(!thermal.allowed_airflow ? ['permitted airflow'] : []),
      ...(!thermal.allowed_enclosures ? ['permitted enclosures'] : []),
    ];
    if (
      unstated.length &&
      thermal.rating_environment_basis === 'published-installation-environment.v1'
    )
      context.warnings.push({
        code: 'published_rating_conditions_unstated',
        instance_id: id,
        message:
          'The installation publication leaves ' +
          unstated.join(', ') +
          ' unstated. Independent thermal and placement checks still apply.',
      });
    record(
      'thermal',
      id,
      'ambient',
      thermal.operating_ambient_c
        ? rangeApplies(thermal.operating_ambient_c, environment.ambient_c)
        : 'inapplicable',
      'The operating ambient interval must remain inside the equipment limit.',
    );
    if (thermal.storage_ambient_c)
      record(
        'thermal',
        id,
        'storage',
        environment.storage_ambient_c
          ? rangeApplies(thermal.storage_ambient_c, environment.storage_ambient_c)
          : 'unresolved',
        'The declared storage interval must remain inside the equipment limit.',
      );
    record(
      'thermal',
      id,
      'airflow_enclosure',
      !thermal.allowed_airflow && !thermal.allowed_enclosures
        ? 'inapplicable'
        : (!thermal.allowed_airflow || thermal.allowed_airflow.includes(environment.airflow)) &&
            (!thermal.allowed_enclosures ||
              thermal.allowed_enclosures.includes(environment.enclosure))
          ? 'satisfied'
          : 'blocked',
      'Airflow and enclosure applicability come from the equipment publication.',
    );
    const mode = context.topology.ac_system?.point.source ?? 'operating';
    const heat = thermal.heat_rejection?.find(({ mode_id }) => mode_id === mode);
    const coordinated = acReconciled
      ? ac?.flow.coordinated_inverters?.find(({ equipment_id }) => equipment_id === id)
      : undefined;
    const reconstructedHeat = coordinated?.conversion_loss_w;
    const paths = context.topology.edges.flatMap((edge) =>
      edge.kind === 'power_path' && edge.instance_id === id ? [edge.id] : [],
    );
    const outputs = paths.map((path) => {
      const decision = context.decisions.find(
        ({ id, status }) => status === 'satisfied' && id === 'operating-dispatch:' + path,
      );
      return (decision?.inputs as { required_output_w?: number } | undefined)?.required_output_w;
    });
    const dcOutput =
      outputs.length > 0 && outputs.every((power) => typeof power === 'number')
        ? (outputs as number[]).reduce((sum, power) => sum + power, 0)
        : undefined;
    const actualOutput = coordinated?.ac_output_w ?? dcOutput;
    thermalDuty.set(id, {
      mode_id: mode,
      published_heat_bound_w: heat?.maximum_w ?? null,
      reconstructed_conversion_heat_w: reconstructedHeat ?? null,
      reconstructed_output_w: actualOutput ?? null,
    });
    if (heat && reconstructedHeat !== undefined && reconstructedHeat > heat.maximum_w)
      record(
        'thermal',
        id,
        'heat_reconciliation',
        'blocked',
        'Reconstructed conversion heat alone exceeds the published total heat bound for these operating conditions.',
      );
    const modes = cooling.get(location.id) ?? new Map();
    const prior = modes.get(mode) ?? { known_w: 0, unresolved: false };
    modes.set(mode, {
      known_w: prior.known_w + Math.max(heat?.maximum_w ?? 0, reconstructedHeat ?? 0),
      unresolved: prior.unresolved || heat === undefined,
    });
    cooling.set(location.id, modes);
    if (thermal.output_limits) {
      const published = thermal.output_limits.filter(
        ({ ambient_c }) => rangeApplies(ambient_c, environment.ambient_c) === 'satisfied',
      );
      record(
        'thermal',
        id,
        'output_derating',
        published.length !== 1 || actualOutput === undefined
          ? 'unresolved'
          : actualOutput <= published[0]!.maximum_w
            ? 'satisfied'
            : 'blocked',
        'The exact electrical output must fit the published output limit across the proposed ambient interval.',
      );
    }
  }
  for (const [locationId, modes] of cooling)
    for (const [modeId, { known_w, unresolved }] of modes) {
      const capacities =
        locations
          .get(locationId)
          ?.thermal?.cooling_capacity?.filter(
            (row) => row.mode_id === modeId && projectWitness(context, row.assumption_id),
          ) ?? [];
      const capacity = capacities.length === 1 ? capacities[0] : undefined;
      record(
        'thermal',
        locationId,
        'cooling:' + modeId,
        capacity && known_w > capacity.maximum_w
          ? 'blocked'
          : !capacity || unresolved || unmodeled.has(locationId)
            ? 'unresolved'
            : 'satisfied',
        'Concurrent equipment heat bounds are evaluated against independently established cooling capacity for the same location and mode.',
      );
    }

  return rows.map(({ id, placement, dimensions_mm, body, orientation }) => ({
    instance_id: id,
    placement,
    dimensions_mm,
    body: body ?? null,
    thermal_duty: thermalDuty.get(id) ?? null,
    clearance_envelopes:
      body && orientation
        ? orientation.clearances.map((row) => ({ ...row, volume: expanded(body, row) }))
        : [],
  }));
}
