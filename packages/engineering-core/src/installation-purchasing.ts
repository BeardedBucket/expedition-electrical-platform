import { projectWitness } from './circuit-demand-evidence.js';
import { byKey, type RecordPracticalFinding } from './installation-placement.js';
import type { evaluatePracticalConnections } from './installation-connections.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type {
  EquipmentInstallationPublication,
  InstallationPartRequirement,
  InstallationPurchaseBasis,
  ProposedInstallation,
} from './practical-installation-contracts.js';

interface InventoryItem {
  readonly id: string;
  readonly owner_id: string;
  readonly component_id: string | null;
  readonly acquisition: 'retained' | 'new' | 'included';
  readonly unit: 'each' | 'm';
  readonly installed_quantity: number;
  readonly known_install_mass_kg?: number;
  readonly covered_by_assembly_mass?: true;
}

const pair = (owner: string, id: string) => JSON.stringify([owner, id]);
const nullableTotal = (rows: readonly { id: string; value: number | null }[]) => {
  const unknown_item_ids = rows.filter(({ value }) => value === null).map(({ id }) => id);
  const known_subtotal = rows.reduce((sum, { value }) => sum + (value ?? 0), 0);
  return {
    known_subtotal,
    total: unknown_item_ids.length ? null : known_subtotal,
    unknown_item_ids,
  };
};

export function installationPurchasing(
  context: InstalledSystemContext,
  plan: ProposedInstallation,
  publications: ReadonlyMap<string, EquipmentInstallationPublication | undefined>,
  conductors: ReturnType<typeof evaluatePracticalConnections>,
  record: RecordPracticalFinding,
) {
  const current = plan.version === 'proposed-installation.v2';
  const retained = new Set(
    current
      ? projectWitness(context, plan.assumption_id)
        ? (plan.retained_instance_ids ?? [])
        : []
      : [
          ...plan.fixed_placements.map(({ instance_id }) => instance_id),
          ...(plan.retained_instance_ids ?? []),
        ],
  );
  const outstanding: {
    id: string;
    owner_id: string;
    kind: 'parts_publication' | 'required_part' | 'kit_constituent' | 'kit_allocation';
    status: 'blocked' | 'unresolved';
    component_id: string | null;
    required_quantity: number | null;
    installed_quantity: null;
    purchase_quantity: 0 | null;
    installed_mass_kg: null;
    new_purchase_mass_kg: 0 | null;
    basis: InstallationPurchaseBasis | null;
  }[] = [];
  function outstandingPart(
    id: string,
    owner_id: string,
    kind: (typeof outstanding)[number]['kind'],
    status: 'blocked' | 'unresolved',
    part?: InstallationPartRequirement,
  ) {
    outstanding.push({
      id,
      owner_id,
      kind,
      status,
      component_id: part?.component_id ?? null,
      required_quantity: part?.quantity ?? null,
      installed_quantity: null,
      purchase_quantity: kind === 'kit_constituent' ? 0 : null,
      installed_mass_kg: null,
      new_purchase_mass_kg: kind === 'kit_constituent' ? 0 : null,
      basis: bases.get(id) ?? null,
    });
  }
  const bases = byKey(plan.purchasing, ({ item_id }) => item_id, 'purchase item claim');
  const requirements = new Map<string, { owner: string; part: InstallationPartRequirement }>();
  const constituents = new Map<
    string,
    { owner: string; part: InstallationPartRequirement; includedMass: boolean }
  >();
  const consumed = new Map<string, number>();
  const uses = byKey(
    plan.fitted_parts,
    (row) => pair(row.owner_instance_id, row.requirement_id),
    'fitted part requirement',
  );
  const exactFittedUses = new Map<string, string>();
  const supplemental: InventoryItem[] = [];
  function addRequirement(owner: string, part: InstallationPartRequirement) {
    const id = pair(owner, part.id);
    if (requirements.has(id)) throw new TypeError('Ambiguous installation part requirement: ' + id);
    requirements.set(id, { owner, part });
  }
  for (const [owner, publication] of publications) {
    const product = context.componentFor(owner);
    const asserted = publication?.required_parts;
    if (!asserted)
      record(
        'procurement',
        owner,
        'required_parts',
        'unresolved',
        'The complete required hardware and accessory publication is missing.',
      );
    if (current && !asserted)
      outstandingPart('parts-publication:' + owner, owner, 'parts_publication', 'unresolved');
    for (const part of asserted ?? []) addRequirement(owner, part);
    for (const [i, requirement] of (product.required_accessories ?? []).entries()) {
      const component_id = typeof requirement === 'string' ? requirement : requirement.id;
      if (component_id && asserted?.some((row) => row.component_id === component_id)) continue;
      const exactHolder = (context.topology.installed_circuits ?? []).some((circuit) => {
        const device = context.edges.get(circuit.protective_edge_id);
        return (
          device?.kind === 'conductive' &&
          device.instance_id === owner &&
          circuit.holder &&
          context.instances.get(circuit.holder.instance_id)?.component_id === component_id
        );
      });
      if (!exactHolder)
        addRequirement(owner, {
          id: 'canonical-accessory-' + i,
          ...(component_id ? { component_id } : {}),
          quantity: 1,
          kind: 'accessory',
        });
    }
    for (const [key, part] of byKey(
      publication?.kit?.contents ?? [],
      ({ id }) => id,
      'kit constituent',
    )) {
      const id = pair(owner, key);
      constituents.set(id, {
        owner,
        part,
        includedMass: publication?.kit?.mass_basis === 'assembly_includes_constituents',
      });
      if (current && !part.component_id)
        outstandingPart('kit:' + id, owner, 'kit_constituent', 'unresolved', part);
      if (!part.component_id)
        record(
          'procurement',
          owner,
          'kit:' + key,
          'unresolved',
          'The constituent identity remains unknown.',
        );
    }
  }
  for (const conductor of conductors)
    for (const terminal of conductor.endpoints)
      for (const part of terminal.installation_requirements?.required_fasteners ?? [])
        addRequirement(terminal.instance_id, {
          ...part,
          id: conductor.id + ':' + terminal.endpoint_id + ':' + part.id,
        });

  for (const [id, { owner, part }] of requirements) {
    const use = uses.get(id);
    const included =
      use?.included_from &&
      pair(use.included_from.owner_instance_id, use.included_from.constituent_id);
    const constituent = included ? constituents.get(included) : undefined;
    const matchingPhysical = use?.fitted_instance_id
      ? context.instances.get(use.fitted_instance_id)
      : undefined;
    let status: 'satisfied' | 'unresolved' | 'blocked' =
      !part.component_id || !use ? 'unresolved' : 'satisfied';
    if (
      use &&
      ((!!part.component_id && use.component_id !== part.component_id) ||
        use.quantity !== part.quantity ||
        (included && (!constituent || constituent.part.component_id !== use.component_id)) ||
        (use.fitted_instance_id &&
          (!matchingPhysical ||
            matchingPhysical.component_id !== use.component_id ||
            use.quantity !== 1)) ||
        (use.fitted_instance_id && exactFittedUses.has(use.fitted_instance_id)))
    )
      status = 'blocked';
    record(
      'procurement',
      owner,
      'part:' + part.id,
      status,
      'The independently required part must have one exact fitted identity, quantity and acquisition source.',
    );
    if (status !== 'satisfied' || !use) {
      if (current)
        outstandingPart(
          'part:' + id,
          owner,
          'required_part',
          status === 'blocked' ? 'blocked' : 'unresolved',
          part,
        );
      continue;
    }
    if (included) consumed.set(included, (consumed.get(included) ?? 0) + use.quantity);
    if (use.fitted_instance_id) {
      if (included) exactFittedUses.set(use.fitted_instance_id, included);
      else exactFittedUses.set(use.fitted_instance_id, '');
    } else if (!included) {
      supplemental.push({
        id: 'part:' + id,
        owner_id: owner,
        component_id: use.component_id,
        acquisition: 'new',
        unit: 'each',
        installed_quantity: use.quantity,
      });
    }
  }
  for (const [id, used] of consumed) {
    const constituent = constituents.get(id)!;
    if (used <= constituent.part.quantity) continue;
    if (current)
      outstandingPart('overallocated:' + id, constituent.owner, 'kit_allocation', 'blocked', {
        ...constituent.part,
        quantity: used - constituent.part.quantity,
      });
    record(
      'procurement',
      constituent.owner,
      'overallocated:' + id,
      'blocked',
      'A kit can supply no more than its independently established constituent quantity.',
    );
  }
  for (const [id, use] of uses)
    if (!requirements.has(id))
      record(
        'procurement',
        use.owner_instance_id,
        'unbound:' + use.requirement_id,
        'blocked',
        'The proposed part is not linked to a requirement of this exact installation.',
      );
  const kit = [...constituents].map(([id, { owner, part, includedMass }]) => ({
    id,
    owner_id: owner,
    part,
    mass_included_in_assembly: includedMass,
    used_quantity: consumed.get(id) ?? 0,
    unused_quantity: Math.max(0, part.quantity - (consumed.get(id) ?? 0)),
  }));
  const partialAssemblies = new Set(
    kit
      .filter(
        ({ mass_included_in_assembly, unused_quantity }) =>
          mass_included_in_assembly && unused_quantity > 0,
      )
      .map(({ owner_id }) => owner_id),
  );
  const items: InventoryItem[] = [
    ...[...publications].map(([id]) => {
      const product = context.componentFor(id);
      const inclusion = exactFittedUses.get(id);
      const mass = context.consume(product, 'weight_kg', product.weight_kg, [], 'kg');
      return {
        id,
        owner_id: id,
        component_id: product.id,
        acquisition: inclusion
          ? ('included' as const)
          : retained.has(id)
            ? ('retained' as const)
            : ('new' as const),
        unit: 'each' as const,
        installed_quantity: context.instances.get(id)?.quantity ?? 1,
        // A kit weight covering unused pieces cannot provide fitted assembly
        // mass unless an exact installed mass is independently supplied.
        ...(mass === undefined || partialAssemblies.has(id) ? {} : { known_install_mass_kg: mass }),
        ...(inclusion && constituents.get(inclusion)?.includedMass
          ? { covered_by_assembly_mass: true as const }
          : {}),
      };
    }),
    ...supplemental,
    ...conductors.map(({ id, owner_id, leg, cable_id, factory_assembly_id }) => ({
      id,
      owner_id,
      component_id: cable_id ?? null,
      acquisition: factory_assembly_id ? ('included' as const) : ('new' as const),
      unit: 'm' as const,
      installed_quantity: leg.length_m,
      ...(factory_assembly_id ? { covered_by_assembly_mass: true as const } : {}),
    })),
    ...[...constituents].flatMap(([id, { owner, part, includedMass }]) => {
      const individuallyCounted = [...exactFittedUses.values()].filter((key) => key === id).length;
      const used = Math.min(part.quantity, consumed.get(id) ?? 0) - individuallyCounted;
      if (used <= 0) return [];
      return [
        {
          id: 'kit:' + id,
          owner_id: owner,
          component_id: part.component_id ?? null,
          acquisition: 'included' as const,
          unit: 'each' as const,
          installed_quantity: used,
          ...(includedMass ? { covered_by_assembly_mass: true as const } : {}),
        },
      ];
    }),
  ];
  const indexed = byKey(items, ({ id }) => id, 'installation inventory entry');
  const outstandingIds = new Set(outstanding.map(({ id }) => id));
  for (const id of bases.keys())
    if (!indexed.has(id) && !outstandingIds.has(id))
      record(
        'procurement',
        id,
        'purchase_basis',
        'blocked',
        'A purchase claim must reference an exact derived inventory entry.',
      );
  const eligibleBasis = (row: InstallationPurchaseBasis | undefined, unit: InventoryItem['unit']) =>
    row?.package?.unit === unit && row.package.quantity > 0 && !!row.source.reference.trim();
  const conductorById = new Map(conductors.map((conductor) => [conductor.id, conductor]));
  const inventory = items.map((item) => {
    const basis = bases.get(item.id);
    const allowance = item.unit === 'm' ? (basis?.cut_allowance_m ?? 0) : 0;
    const knownLength =
      item.unit !== 'm' ||
      (current
        ? conductorById.get(item.id)?.route_status === 'satisfied'
        : conductors.some(
            ({ id, route }) => id === item.id && route && route.length.kind !== 'unestablished',
          ));
    const purchase_quantity =
      item.acquisition !== 'new'
        ? 0
        : knownLength && eligibleBasis(basis, item.unit)
          ? Math.ceil((item.installed_quantity + allowance) / basis!.package!.quantity)
          : null;
    if (item.acquisition === 'new')
      record(
        'procurement',
        item.id,
        'purchase_quantity',
        basis?.availability === 'unavailable'
          ? 'blocked'
          : purchase_quantity === null
            ? 'unresolved'
            : 'satisfied',
        'Install quantities and explicit cut allowance determine commercial pack quantities only when a purchase unit is established.',
      );
    const installed_mass_kg = item.covered_by_assembly_mass
      ? 0
      : item.known_install_mass_kg !== undefined
        ? item.known_install_mass_kg * item.installed_quantity
        : basis?.installed_mass_per_unit_kg !== undefined &&
            knownLength &&
            (!current || basis.source.reference.trim())
          ? basis.installed_mass_per_unit_kg * item.installed_quantity
          : null;
    const new_purchase_mass_kg =
      purchase_quantity === 0
        ? 0
        : purchase_quantity !== null && basis?.package_mass_kg !== undefined
          ? purchase_quantity * basis.package_mass_kg
          : null;
    const price =
      purchase_quantity !== null && purchase_quantity > 0 && basis?.price
        ? { currency: basis.price.currency, extended: purchase_quantity * basis.price.per_package }
        : null;
    return {
      ...item,
      installed_quantity: current && !knownLength ? null : item.installed_quantity,
      installed_quantity_established: knownLength,
      basis: basis ?? null,
      purchase_quantity,
      installed_mass_kg,
      new_purchase_mass_kg,
      price,
    };
  });
  const priceCurrencies = [
    ...new Set(inventory.flatMap(({ price }) => (price ? [price.currency] : []))),
  ].sort();
  const unknown_price_item_ids = inventory.flatMap(({ id, purchase_quantity, price }) =>
    purchase_quantity !== 0 && !price ? [id] : [],
  );
  // Outstanding obligations count against completeness even when no physical
  // row can be emitted. An unavailable quote can still explain a known price.
  if (current)
    unknown_price_item_ids.push(
      ...outstanding.flatMap(({ id, purchase_quantity }) =>
        purchase_quantity === null ? [id] : [],
      ),
    );
  const unavailableIds = [
    ...new Set([
      ...inventory.flatMap(({ id, acquisition, basis }) =>
        acquisition === 'new' && basis?.availability === 'unavailable' ? [id] : [],
      ),
      ...outstanding.flatMap(({ id, purchase_quantity, basis }) =>
        purchase_quantity !== 0 && basis?.availability === 'unavailable' ? [id] : [],
      ),
    ]),
  ];
  if (current)
    for (const id of unavailableIds)
      if (outstandingIds.has(id))
        record(
          'procurement',
          id,
          'availability',
          'blocked',
          'A required purchase is reported unavailable.',
        );
  const terms = byKey(
    plan.commercial_terms ?? [],
    ({ currency }) => currency,
    'commercial currency terms',
  );
  const priced = priceCurrencies.map((currency) => ({
    currency,
    amount: inventory.reduce(
      (sum, { price }) => sum + (price?.currency === currency ? price.extended : 0),
      0,
    ),
  }));
  return {
    inventory,
    kit,
    ...(current
      ? { outstanding_requirements: outstanding, unavailable_item_ids: unavailableIds }
      : {}),
    installed_mass: nullableTotal([
      ...inventory.map(({ id, installed_mass_kg }) => ({ id, value: installed_mass_kg })),
      ...outstanding.map(({ id }) => ({ id, value: null })),
    ]),
    retained_mass: nullableTotal(
      inventory
        .filter(({ acquisition }) => acquisition === 'retained')
        .map(({ id, installed_mass_kg }) => ({ id, value: installed_mass_kg })),
    ),
    new_purchase_mass: nullableTotal([
      ...inventory.map(({ id, new_purchase_mass_kg }) => ({ id, value: new_purchase_mass_kg })),
      ...outstanding.map(({ id, new_purchase_mass_kg }) => ({ id, value: new_purchase_mass_kg })),
    ]),
    cost: {
      known_subtotals: priced,
      unknown_item_ids: unknown_price_item_ids,
      complete: unknown_price_item_ids.length === 0 && (!current || unavailableIds.length === 0),
      commercial_terms: [...terms.values()],
      totals_with_tax_and_shipping: priced.map(({ currency, amount }) => {
        const basis = terms.get(currency);
        return {
          currency,
          amount:
            !unknown_price_item_ids.length &&
            (!current || unavailableIds.length === 0) &&
            basis?.source_reference.trim() &&
            basis.shipping !== undefined &&
            basis.tax !== undefined
              ? amount + basis.shipping + basis.tax
              : null,
        };
      }),
    },
  };
}
