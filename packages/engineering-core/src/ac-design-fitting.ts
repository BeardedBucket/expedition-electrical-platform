import type {
  AcArrangement,
  AcDesignRequirements,
  AcEquipmentRole,
  FittedAcEquipment,
  FittedAcLead,
  FittedAcCoordinationLink,
  FittedAcConductor,
  AcLoadConnection,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import type { ComponentLibraryRecord } from './component-library.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import {
  usesAutomaticAcFaults,
  usesCompleteAcFaults,
  usesPracticalAc,
  usesCompletedPracticalAc,
  usesBroaderAc,
  usesExactBroaderAc,
  usesCurrentAc,
  type DcDesignInput,
} from './dc-system-design-contracts.js';
import type { ChooseDesignOption } from './dc-system-design-search.js';
import { applyPhysicalRoute, declaredPhysicalRoute } from './physical-route.js';
import { acEnvironmentalStatus, acPointInventory } from './ac-design-operating.js';
import { circuitTerminationChecks } from './installed-circuit.js';
import { logicalElectricalConnections } from './physical-connections.js';
import { coordinatedInverterIds, coordinationLinkId } from './ac-inverter-coordination.js';
import {
  designTerminalRating,
  legacyTerminalRow,
  type TerminalRatingResolver,
} from './terminal-rating-applicability.js';

export const acConductors = ['ac_line', 'ac_neutral', 'protective_earth'] as const;

export type AcEnd = { instance: string; port: string };
type End = AcEnd;
type Segment = {
  id: string;
  from: End;
  to: End;
  length: number;
  duty:
    | 'shore'
    | 'generator'
    | 'inverter'
    | 'charger'
    | 'external'
    | 'service'
    | 'coordinated_primary'
    | 'coordinated_secondary'
    | 'coordinated_primary_return'
    | 'coordinated_secondary_return'
    | { branch: string };
  source_exposure: boolean;
};
type Role = { id: string; kind: AcEquipmentRole };
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function fixedAcEquipment(design: AcDesignRequirements, role: Role) {
  if (role.id === 'ac.inverter.secondary')
    return design.coordinated_inverters?.secondary.component_id;
  const position =
    role.kind === 'protection' && Object.hasOwn(design.fixed_protection ?? {}, role.id)
      ? design.fixed_protection![role.id]
      : undefined;
  return position ?? design.fixed_equipment?.[role.kind];
}

export function fixedAcProtectionMatchesInventory(
  design: AcDesignRequirements,
  roles: readonly Role[],
) {
  return Object.entries(design.fixed_protection ?? {}).every(
    ([id, component]) =>
      roles.some((role) => role.id === id && role.kind === 'protection') &&
      (!design.fixed_equipment?.protection || design.fixed_equipment.protection === component),
  );
}

export function acInstallationInventory(design: AcDesignRequirements, arrangement: AcArrangement) {
  const roles: Role[] = [];
  const segments: Segment[] = [];
  const { installation: basis } = design;
  const add = (name: string, kind: AcEquipmentRole) => {
    const id = 'ac.' + name;
    roles.push({ id, kind });
    return (port: string): End => ({ instance: id, port });
  };
  const lead = (
    id: string,
    from: End,
    to: End,
    length: number,
    duty: Segment['duty'],
    source_exposure = false,
  ) => segments.push({ id: 'ac.' + id, from, to, length, duty, source_exposure });
  const addBranches = (supply: End) => {
    const panel = add('panel', 'panel');
    lead('main-feeder', supply, panel('input'), basis.feeder_m, 'service');
    for (const [index, load] of design.loads.entries()) {
      const breaker = add('branch-protection.' + load.id, 'protection');
      const outlet = add('outlet.' + load.id, 'outlet');
      const duty = { branch: load.id };
      lead(
        'branch.' + load.id + '.input',
        panel('branch.' + String(index + 1)),
        breaker('input'),
        basis.source_to_protector_m,
        duty,
      );
      lead(
        'branch.' + load.id + '.output',
        breaker('output'),
        outlet('input'),
        load.lead_length_m,
        duty,
      );
    }
  };
  if (design.coordinated_inverters) {
    const group = add('coordination-panel', 'panel');
    const opposed = design.coordinated_inverters.arrangement === 'opposed_split_phase';
    // The opposed sources have distinct winding returns. Their live
    // conductors use the same physical common-trip device so interruption
    // of a line-to-line fault does not rely on two unrelated breaker trips.
    const common = opposed ? add('coordination-trip', 'protection') : undefined;
    for (const [index, slot] of (['primary', 'secondary'] as const).entries()) {
      const unit = slot === 'primary' ? 'inverter' : 'inverter.secondary';
      const source = add(unit, 'inverter');
      const protection = common ?? add(unit + '-protection', 'protection');
      const branch = group('branch.' + (index + 1));
      const duty = slot === 'primary' ? 'coordinated_primary' : 'coordinated_secondary';
      lead(
        unit + '.exposure',
        source('output'),
        protection('input'),
        basis.source_to_protector_m,
        duty,
        true,
      );
      lead(unit + '.group', protection('output'), branch, basis.equipment_lead_m, duty);
      if (opposed)
        lead(
          unit + '.return',
          source('output'),
          branch,
          basis.equipment_lead_m,
          slot === 'primary' ? 'coordinated_primary_return' : 'coordinated_secondary_return',
        );
    }
    addBranches(group('input'));
    return { roles, segments };
  }
  if (design.conversion) {
    const { inverter: inversion, charger: charging } = design.conversion;
    const sources = (['shore', 'generator'] as const).filter((source) => design.sources[source]);
    const selector = sources.length === 2 ? add('selector', 'selector') : undefined;
    let external = selector?.('output');
    for (const source of sources) {
      const input = add(source, source);
      const breaker = add(source + '-protection', 'protection');
      lead(
        source + '.exposure',
        input('source'),
        breaker('input'),
        basis.source_to_protector_m,
        source,
        true,
      );
      if (selector)
        lead(
          source + '.selected',
          breaker('output'),
          selector(source),
          basis.source_lead_m,
          source,
        );
      else external = breaker('output');
    }
    if (arrangement === 'combined' && external) {
      const combined = add('combined', 'combined');
      const main = add('main-protection', 'protection');
      lead('external', external, combined('input'), basis.equipment_lead_m, 'external');
      lead(
        'service.exposure',
        combined('output'),
        main('input'),
        basis.source_to_protector_m,
        'service',
        true,
      );
      addBranches(main('output'));
      return { roles, segments };
    }
    if (charging && external) {
      const charger = add('charger', 'charger');
      if (design.loads.length) {
        const panel = add('input-panel', 'panel');
        const breaker = add('charger-protection', 'protection');
        lead('external', external, panel('input'), basis.equipment_lead_m, 'external');
        lead(
          'charger.feed',
          panel('branch.2'),
          breaker('input'),
          basis.equipment_lead_m,
          'charger',
        );
        lead(
          'charger.input',
          breaker('output'),
          charger('input'),
          basis.equipment_lead_m,
          'charger',
        );
        external = panel('branch.1');
      } else {
        lead('charger.input', external, charger('input'), basis.equipment_lead_m, 'charger');
        external = undefined;
      }
    }
    let service = external;
    if (inversion) {
      const inverter = add('inverter', 'inverter');
      const breaker = add('inverter-protection', 'protection');
      lead(
        'inverter.exposure',
        inverter('output'),
        breaker('input'),
        basis.source_to_protector_m,
        'inverter',
        true,
      );
      service = breaker('output');
      if (external) {
        const transfer = add('transfer', 'transfer');
        const main = add('main-protection', 'protection');
        lead(
          'external.transfer',
          external,
          transfer('external'),
          basis.equipment_lead_m,
          'service',
        );
        lead('inverter.output', service, transfer('inverter'), basis.equipment_lead_m, 'inverter');
        lead(
          'transfer.output',
          transfer('output'),
          main('input'),
          basis.equipment_lead_m,
          'service',
        );
        service = main('output');
      }
    }
    if (service && design.loads.length) addBranches(service);
    return { roles, segments };
  }
  const selector = add('selector', 'selector');
  for (const source of ['shore', 'generator'] as const) {
    const input = add(source, source);
    const breaker = add(source + '-protection', 'protection');
    lead(
      source + '.exposure',
      input('source'),
      breaker('input'),
      basis.source_to_protector_m,
      source,
      true,
    );
    lead(source + '.selected', breaker('output'), selector(source), basis.source_lead_m, source);
  }
  const main = add('main-protection', 'protection');
  if (arrangement === 'combined') {
    const combined = add('combined', 'combined');
    lead('external', selector('output'), combined('input'), basis.equipment_lead_m, 'external');
    lead(
      'service.exposure',
      combined('output'),
      main('input'),
      basis.source_to_protector_m,
      'service',
      true,
    );
  } else {
    const inverter = add('inverter', 'inverter');
    const inverterBreaker = add('inverter-protection', 'protection');
    const charger = add('charger', 'charger');
    const chargerBreaker = add('charger-protection', 'protection');
    const transfer = add('transfer', 'transfer');
    const inputPanel = add('input-panel', 'panel');
    lead('external', selector('output'), inputPanel('input'), basis.equipment_lead_m, 'external');
    lead(
      'external.transfer',
      inputPanel('branch.1'),
      transfer('external'),
      basis.equipment_lead_m,
      'service',
    );
    lead(
      'charger.feed',
      inputPanel('branch.2'),
      chargerBreaker('input'),
      basis.equipment_lead_m,
      'charger',
    );
    lead(
      'charger.input',
      chargerBreaker('output'),
      charger('input'),
      basis.equipment_lead_m,
      'charger',
    );
    lead(
      'inverter.exposure',
      inverter('output'),
      inverterBreaker('input'),
      basis.source_to_protector_m,
      'inverter',
      true,
    );
    lead(
      'inverter.output',
      inverterBreaker('output'),
      transfer('inverter'),
      basis.equipment_lead_m,
      'inverter',
    );
    lead('transfer.output', transfer('output'), main('input'), basis.equipment_lead_m, 'service');
  }
  addBranches(main('output'));
  return { roles, segments };
}

export function acSegmentConductors(
  design: AcDesignRequirements,
  duty: Segment['duty'],
  assignments?: Readonly<Record<string, AcLoadConnection>>,
  chargerAssignment?: AcLoadConnection,
): readonly FittedAcConductor[] {
  if (!design.split_phase) return acConductors;
  if (duty === 'coordinated_primary') return ['ac_line', 'protective_earth'];
  if (duty === 'coordinated_secondary') return ['ac_line_2'];
  if (duty === 'coordinated_primary_return') return ['ac_neutral'];
  if (duty === 'coordinated_secondary_return') return ['ac_neutral', 'protective_earth'];
  if (typeof duty === 'string' && (duty !== 'charger' || !design.split_phase.charger_connection))
    return ['ac_line', 'ac_line_2', 'ac_neutral', 'protective_earth'];
  const connection = typeof duty === 'string' ? chargerAssignment : assignments?.[duty.branch];
  return connection === 'l1_l2'
    ? ['ac_line', 'ac_line_2', 'protective_earth']
    : connection === 'l2_neutral'
      ? ['ac_line_2', 'ac_neutral', 'protective_earth']
      : connection === 'l1_neutral'
        ? acConductors
        : [];
}

export const acStockConductor = (conductor: FittedAcConductor) =>
  conductor === 'ac_line_2' ? 'ac_line' : conductor;

export function acPointConductor(record: ComponentLibraryRecord, point: string) {
  const profile = record.ac_equipment?.split_phase;
  if (!profile)
    return record.physical_connection_model?.terminals.find(({ point_id }) => point_id === point)
      ?.conductor;
  const roles = [
    ...new Set(
      Object.values(profile.terminals).flatMap((port) =>
        Object.entries(port)
          .filter(([, id]) => id === point)
          .map(([role]) => role as FittedAcConductor),
      ),
    ),
  ];
  return roles.length === 1 ? roles[0] : undefined;
}

export function qualifiedAcProfile(record: ComponentLibraryRecord | undefined) {
  const profile = record?.ac_equipment;
  return record &&
    profile &&
    hasCurrentCanonicalVerification(record) &&
    profile.source_ref_ids.length > 0 &&
    profile.source_ref_ids.every((id) => record.source_refs?.some((source) => source.id === id))
    ? profile
    : undefined;
}

export function acTerminal(
  record: ComponentLibraryRecord,
  port: string,
  conductor: FittedAcConductor,
) {
  const split = record.ac_equipment?.split_phase;
  if (split) {
    const point = split.terminals[port]?.[conductor];
    const model = record.physical_connection_model;
    if (
      !point ||
      acPointConductor(record, point) !== conductor ||
      !model?.groups.some(
        (group) =>
          group.port_id === port && group.domain === 'ac' && group.terminal_ids.includes(point),
      ) ||
      !model.terminals.some(
        (row) => row.point_id === point && row.conductor === acStockConductor(conductor),
      )
    )
      return;
    return record.connection_points?.find(
      (row) => row.id === point && row.connection_kind === 'field_conductor_terminal',
    );
  }
  if (conductor === 'ac_line_2') return;
  const view = logicalElectricalConnections(record).find(
    (entry) => entry.port_id === port && entry.domain === 'ac',
  );
  const pointId = view?.conductors.find(
    (entry) => entry.conductor === conductor,
  )?.physical_point_id;
  return record.connection_points?.find(
    (entry) => entry.id === pointId && entry.connection_kind === 'field_conductor_terminal',
  );
}

export function acTerminalRating(
  record: ComponentLibraryRecord,
  point?: ReturnType<typeof acTerminal>,
) {
  return legacyTerminalRow(record, point?.termination_rating);
}

export function fittedAcTermination(
  record: ComponentLibraryRecord,
  endpoint: End,
  lead: FittedAcLead['conductor'],
  resolveRating: TerminalRatingResolver = acTerminalRating,
  ambient?: number,
) {
  const port = record.ac_equipment?.ports[endpoint.port];
  const point = port === undefined ? undefined : acTerminal(record, port, lead);
  const rating = point && resolveRating(record, point, ambient);
  if (!point) return;
  return {
    endpoint_id: endpoint.instance,
    point_id: point.id,
    conductor: acStockConductor(lead),
    ...(rating?.torque_nm === undefined ? {} : { torque_nm: rating.torque_nm.min }),
    // The field proposal binds the published termination family. The
    // independent wire/rating checks establish whether that proposal fits.
    ...(rating?.mating_family
      ? { mating_family: rating.mating_family, mating_verified: true }
      : {}),
  };
}

export function fitAcSystem(
  input: DcDesignInput,
  arrangement: AcArrangement,
  converters: ReadonlyMap<string, ComponentLibraryRecord>,
  choose: ChooseDesignOption,
): Omit<InstalledAcSystem, 'point' | 'flow' | 'hours'> | undefined {
  const requirements = input.ac!;
  const currentTerminalRatings =
    input.published_rating_basis === 'published-rating-applicability.v2';
  const terminalRating = currentTerminalRatings ? designTerminalRating : acTerminalRating;
  const proposedTermination = (
    record: ComponentLibraryRecord,
    endpoint: End,
    lead: FittedAcLead['conductor'],
  ) =>
    fittedAcTermination(
      record,
      endpoint,
      lead,
      terminalRating,
      requirements.installation.ambient_c,
    );
  const phaseAssignments = new Map<string, AcLoadConnection>();
  if (requirements.split_phase) {
    for (const load of requirements.loads) {
      const permitted = load.connection?.fixed
        ? [load.connection.fixed]
        : (load.connection?.allowed ?? []);
      const chosen = choose('ac:line:' + load.id, permitted, (connection) => connection);
      if (!chosen) return;
      phaseAssignments.set(load.id, chosen);
    }
  }
  const chargerConnection = requirements.split_phase?.charger_connection;
  const chargerAssignment =
    chargerConnection &&
    choose(
      'ac:charger-input',
      chargerConnection.fixed ? [chargerConnection.fixed] : chargerConnection.allowed,
      (connection) => connection,
    );
  if (chargerConnection && !chargerAssignment) return;
  const assignments = Object.fromEntries(phaseAssignments);
  const inventory = acInstallationInventory(requirements, arrangement);
  if (!fixedAcProtectionMatchesInventory(requirements, inventory.roles)) return;
  const fitted = new Map<string, ComponentLibraryRecord>();
  const equipment: FittedAcEquipment[] = [];
  for (const role of inventory.roles) {
    const fixed = fixedAcEquipment(requirements, role);
    const minimumEnds = inventory.segments.flatMap((segment) =>
      [segment.from, segment.to]
        .filter((end) => end.instance === role.id)
        .map((end) => ({
          end,
          conductors: acSegmentConductors(
            requirements,
            segment.duty,
            assignments,
            chargerAssignment,
          ),
        })),
    );
    const options = input.catalog
      .filter(
        (record) => (!fixed || fixed === record.id) && record.ac_equipment?.role === role.kind,
      )
      .sort(byId)
      .map((record) => ({
        record,
        score:
          qualifiedAcProfile(record) &&
          acEnvironmentalStatus(requirements, record.ac_equipment) === 'satisfied' &&
          minimumEnds.every(({ end, conductors }) =>
            conductors.every((conductor) => proposedTermination(record, end, conductor)),
          )
            ? 0
            : 1,
      }))
      .sort((a, b) => a.score - b.score);
    const converter = converters.get(role.id);
    const record =
      converter ?? choose('ac:equipment:' + role.id, options, (entry) => entry.record.id)?.record;
    if (!record) return;
    fitted.set(role.id, record);
    equipment.push({ instance_id: role.id, component_id: record.id });
  }
  let coordinationLink: FittedAcCoordinationLink | undefined;
  if (requirements.coordinated_inverters) {
    const component_id = requirements.coordinated_inverters.communication_component_id;
    if (!input.catalog.some(({ id }) => id === component_id)) return;
    equipment.push({ instance_id: coordinationLinkId, component_id });
    const connections = coordinatedInverterIds.flatMap((id, i) => {
      const profile = qualifiedAcProfile(fitted.get(id));
      const matches = profile?.inverter_coordination?.filter(
        (row) =>
          row.configuration_id === requirements.coordinated_inverters?.configuration_id &&
          row.role === (i === 0 ? 'primary' : 'secondary'),
      );
      return matches?.length === 1
        ? [
            {
              inverter_instance_id: id,
              inverter_point_id: matches[0]!.communication_point_id,
              accessory_point_id: matches[0]!.communication_accessory_point_id,
            },
          ]
        : [];
    });
    if (connections.length === 2)
      coordinationLink = { equipment_id: coordinationLinkId, connections };
  }
  const leads: FittedAcLead[] = [];
  const stock = input.cables.filter((wire) => !wire.assembly_component_id).sort(byId);
  for (const segment of inventory.segments) {
    const from = fitted.get(segment.from.instance)!;
    const to = fitted.get(segment.to.instance)!;
    const mapped = acSegmentConductors(
      requirements,
      segment.duty,
      assignments,
      chargerAssignment,
    ).map((conductor) => ({
      conductor,
      from: proposedTermination(from, segment.from, conductor),
      to: proposedTermination(to, segment.to, conductor),
      route: declaredPhysicalRoute(input, segment.id + '.' + conductor),
    }));
    if (mapped.some((pair) => !pair.from || !pair.to)) return;
    const compatible = stock.filter(
      (wire) =>
        wire.cable.ac_impedance_ohm_per_m !== undefined &&
        wire.cable.insulation_voltage_v !== undefined &&
        wire.cable.insulation_voltage_v >=
          (requirements.split_phase?.line_to_line_v ?? requirements.voltage_v) &&
        mapped.every((pair) =>
          [
            { record: from, term: pair.from! },
            { record: to, term: pair.to! },
          ].every(({ record, term }) => {
            const rating = terminalRating(
              record,
              record.connection_points?.find((row) => row.id === term.point_id),
              requirements.installation.ambient_c,
            );
            const { conductor_function: _function, ...checks } = circuitTerminationChecks(
              applyPhysicalRoute({ ...wire.cable, length_m: segment.length }, pair.route),
              term,
              rating,
              requirements.split_phase?.line_to_line_v ?? requirements.voltage_v,
              'ac',
              requirements.installation.ambient_c,
              undefined,
              undefined,
              currentTerminalRatings,
            );
            return !Object.values(checks).includes('blocked');
          }),
        ),
    );
    // Keep one candidate for the installed evaluator when a known adverse
    // cable fails the screen. A wrong terminal or ampacity stays diagnosable.
    const cable = choose(
      'ac:cable:' + segment.id,
      compatible.length ? compatible : stock.slice(0, 1),
      (entry) => entry.id,
    );
    if (!cable) return;
    leads.push(
      ...mapped.map(({ conductor, from, to, route }) => ({
        id: segment.id + '.' + conductor,
        cable_id: cable.id,
        conductor,
        from: from!,
        to: to!,
        leg: applyPhysicalRoute({ ...cable.cable, length_m: segment.length }, route),
      })),
    );
  }
  return {
    version: usesPracticalAc(input)
      ? usesCompletedPracticalAc(input)
        ? 'installed-ac-system.v9'
        : 'installed-ac-system.v8'
      : usesCompleteAcFaults(input)
        ? 'installed-ac-system.v7'
        : usesAutomaticAcFaults(input)
          ? 'installed-ac-system.v6'
          : usesExactBroaderAc(input)
            ? 'installed-ac-system.v5'
            : usesBroaderAc(input)
              ? 'installed-ac-system.v4'
              : requirements.conversion
                ? 'installed-ac-system.v3'
                : usesCurrentAc(input)
                  ? 'installed-ac-system.v2'
                  : 'installed-ac-system.v1',
    arrangement,
    requirements,
    ...(usesAutomaticAcFaults(input) && input.automatic_ac_fault_basis
      ? { automatic_faults: { basis: input.automatic_ac_fault_basis } }
      : {}),
    ...(requirements.split_phase ? { phase_assignments: assignments } : {}),
    ...(chargerAssignment ? { charger_assignment: chargerAssignment } : {}),
    ...(coordinationLink ? { coordination_link: coordinationLink } : {}),
    equipment,
    leads,
    points: acPointInventory(input),
  };
}
