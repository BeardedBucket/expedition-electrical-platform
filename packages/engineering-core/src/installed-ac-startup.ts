import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { acDemand, coversAcRange } from './ac-design-operating.js';
import { qualifiedAcProfile } from './ac-design-fitting.js';
import { installedTerminalRating } from './terminal-rating-applicability.js';
import { acPredicate } from './ac-rating-applicability.js';
import { projectWitness } from './circuit-demand-evidence.js';
import {
  qualifyCircuitServiceEvent,
  type CircuitLimit,
  type ServiceEvent,
} from './circuit-sizing.js';
import type { ComponentLibraryRecord, ComponentLibraryRange } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { eventServiceInterval } from './scheduled-service-occurrence.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import {
  batteryDischargePortLimits,
  dischargeBmsPermission,
  dischargeRatingApplicability,
} from './mission-storage.js';
import type { evaluateInstalledStorageAssembly } from './installed-storage-assembly.js';
import { storagePhysicalBinding } from './installed-power-topology.js';
import { circuitLegResistance, type ConductorLeg, type Termination } from './installed-circuit.js';
import { publishedProtectionEnvironment } from './published-rating-applicability.js';
import { statusOf } from './nominal-domain-semantics.js';
import type { RoutePower } from './routed-current.js';

const contains = ({ min, max }: ComponentLibraryRange, value: number) =>
  min <= value && value <= max;
const secondsPerHour = 3600;

export function evaluateInstalledAcStartup(
  context: InstalledSystemContext,
  assemblyProof: ReturnType<typeof evaluateInstalledStorageAssembly>,
  powers: readonly RoutePower[],
) {
  const { topology, request, decide, derive, componentFor, consume, edges } = context;
  const ac = topology.ac_system;
  if (!ac || ac.version === 'installed-ac-system.v1') return;
  const completed = ac.version === 'installed-ac-system.v9';
  const assisted = completed && !!ac.flow.power_assist && ac.point.source !== 'inverter';
  if (ac.point.source !== 'inverter' && !assisted) return;
  const load = ac.requirements.loads.find((entry) => entry.id === ac.point.startup_load_id);
  const startup = load?.startup;
  if (!load || startup?.kind !== 'event' || startup.real_w <= load.running_w) return;
  const premise = startup.dc_supply;
  const scope = (
    id: string,
    status: PassportStatus,
    message: string,
    inputs: unknown,
    facts: string[] = [],
  ) =>
    decide(
      'installed-ac:startup-dc.' + id,
      status,
      'installed_ac_startup_dc',
      message,
      inputs,
      facts,
      premise ? [premise.assumption_id] : [],
    );
  const profileId = ac.arrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const inverter = componentFor(profileId);
  const inverterFacts: string[] = [];
  const profile = consume(inverter, 'ac_equipment', qualifiedAcProfile(inverter), inverterFacts);
  const timed = profile?.inversion?.timed_dc;
  const assembly = topology.storage_assembly;
  const inventory = ac.startup_storage;
  const demand = acDemand(ac.requirements, ac.point);
  const dcDispatch = topology.dc_dispatch;
  scope(
    'basis',
    statusOf([
      acPredicate(premise && projectWitness(context, premise.assumption_id) ? true : undefined),
      acPredicate(premise?.contribution === 'battery_only' || undefined),
      acPredicate(startup.minimum_repeat_interval_s !== undefined || undefined),
      acPredicate(timed !== undefined || undefined),
      assemblyProof?.status ?? 'unresolved',
      acPredicate(inventory !== undefined || undefined),
      acPredicate(dcDispatch?.discharge_enabled),
    ]),
    'A reviewed inverter transient, repeating event, fitted available battery inventory and explicit battery-only contribution establish this service envelope.',
    { premise: premise ?? null, selected_timed_rating: timed ?? null, storage: inventory ?? null },
    inverterFacts,
  );
  if (
    !timed ||
    !demand ||
    !assembly ||
    !inventory ||
    !dcDispatch ||
    !premise ||
    premise.contribution !== 'battery_only' ||
    !projectWitness(context, premise.assumption_id)
  )
    return;
  const units = (completed ? ac.flow.coordinated_inverters : undefined) ?? [
    {
      equipment_id: profileId,
      dc_input_w: completed
        ? ac.flow.inverter_input_w
        : (demand.real_w + startup.real_w - load.running_w) / timed.minimum_efficiency,
    },
  ];
  const unitDuties = units.map(({ equipment_id, dc_input_w }) => {
    const rating =
      equipment_id === profileId
        ? timed
        : qualifiedAcProfile(componentFor(equipment_id))?.inversion?.timed_dc;
    return {
      equipment_id,
      dc_input_w,
      rating,
      current_a: rating ? dc_input_w / rating.voltage_v.min : undefined,
    };
  });
  const receivingFloor = Math.min(
    ...unitDuties.map(({ rating }) => rating?.voltage_v.min ?? timed.voltage_v.min),
  );
  const peakAcW = demand.real_w + startup.real_w - load.running_w;
  const inverterW = units.reduce((sum, row) => sum + row.dc_input_w, 0);
  const inverterA = unitDuties.reduce((sum, row) => sum + (row.current_a ?? 0), 0);
  const house = request.requirements.house_domain_id;
  const ordinary = powers.filter(
    (route) =>
      route.source_endpoint_id === house &&
      (completed
        ? !unitDuties.some(({ equipment_id }) => route.demand_endpoint_id === equipment_id + '.dc')
        : route.route_id !== 'ac.coupling.inversion'),
  );
  const servicePaths = request.requirements.supplies;
  const otherLoads = ordinary.flatMap((route) => {
    if (!route.watts) return [];
    const physicalRoute = servicePaths.find((s) => s.id === route.route_id);
    const allowed = premise.dc_load_voltage_v?.[route.demand_endpoint_id.replace(/^demand[.]/, '')];
    const direct =
      physicalRoute && physicalRoute.edge_ids.every((id) => edges.get(id)?.kind !== 'power_path');
    return [
      {
        route,
        physicalRoute,
        allowed,
        current:
          direct && allowed ? route.watts / Math.min(receivingFloor, allowed.min) : undefined,
      },
    ];
  });
  const handled =
    ordinary.every(({ watts }) => watts !== null) &&
    otherLoads.every(({ current }) => current !== undefined);
  const dcLoadW = ordinary.reduce((sum, source) => sum + (source.watts ?? 0), 0);
  const bankA = inverterA + otherLoads.reduce((sum, load) => sum + (load.current ?? 0), 0);
  const interval = eventServiceInterval(
    startup.minimum_repeat_interval_s,
    ac.fitted_operating?.scheduled_event,
  );
  const event = (current_a: number): ServiceEvent => ({
    current_a,
    duration_s: startup.duration_s,
    kind: 'repeating',
    ...(interval === undefined ? {} : { minimum_interval_s: interval }),
  });
  const sharing = premise.current_sharing;
  const share = sharing?.maximum_string_fraction;
  const active = assembly.strings.filter(({ id }) => assembly.point.active_string_ids.includes(id));
  scope(
    'duty',
    statusOf([
      acPredicate(handled || undefined),
      ...unitDuties.map(({ current_a, rating }) =>
        acPredicate(current_a === undefined ? undefined : current_a <= rating!.maximum_input_a),
      ),
      acPredicate(active.length > 0),
      acPredicate(
        share === undefined
          ? undefined
          : sharing?.available_strings === active.length &&
              share * active.length >= 1 &&
              share <= 1,
      ),
    ]),
    'Transient inverter conversion and the coincident DC paths are bounded independently; the battery alone supplies the full event.',
    {
      ac_real_w: peakAcW,
      inverter_dc_w: inverterW,
      inverter_dc_a: inverterA,
      dc_load_w: dcLoadW,
      bank_a: bankA,
      receiving_floor_v: receivingFloor,
      available_strings: active.length,
      maximum_string_fraction: share ?? null,
      ...(completed
        ? {
            units: unitDuties.map(({ equipment_id, dc_input_w, current_a }) => ({
              equipment_id,
              dc_input_w,
              current_a: current_a ?? null,
            })),
          }
        : {}),
    },
    inverterFacts,
  );
  const availableWh = Math.min(inventory.starting_wh, inventory.ending_wh) - inventory.reserve_wh;
  const validState =
    inventory.accessible_capacity_wh > 0 &&
    Math.max(inventory.starting_wh, inventory.ending_wh, inventory.reserve_wh) <=
      inventory.accessible_capacity_wh;
  derive(
    'installed-ac:startup-inverter-power',
    completed
      ? 'sum of fitted inverter DC input power during the occurrence'
      : 'coincident AC peak W / minimum qualified timed efficiency',
    { real_w: peakAcW, minimum_efficiency: timed.minimum_efficiency },
    inverterW,
    'W',
    inverterFacts,
    [premise.assumption_id],
  );

  const physical = (endpoint: string) =>
    storagePhysicalBinding(context, endpoint) ??
    context.bindings.get(
      topology.source_protection?.physical_endpoints?.find((row) => row.endpoint_id === endpoint)
        ?.binding_id ?? '',
    );
  const termRating = (term: Termination, ambient: number | undefined) => {
    const binding = physical(term.endpoint_id);
    const record = binding
      ? componentFor(binding.instance_id)
      : context.instances.has(term.endpoint_id)
        ? componentFor(term.endpoint_id)
        : undefined;
    const point = record?.connection_points?.find((item) => item.id === term.point_id);
    const rating =
      record &&
      context.canUse(record, 'connection_points.' + term.point_id) &&
      term.mating_verified === true
        ? installedTerminalRating(context, record, point, ambient)
        : undefined;
    return rating;
  };
  const termLimit = (term: Termination, ambient: number | undefined): CircuitLimit => {
    const rating = termRating(term, ambient);
    return {
      owner: term.endpoint_id + '/' + (term.point_id ?? '?'),
      evidence_id: rating?.source_ref_ids.join(',') ?? 'unestablished',
      current_a: rating?.continuous_a ?? null,
      ...(rating?.service_transient ? { service_transient: rating.service_transient } : {}),
    };
  };
  const legLimit = (id: string, leg: ConductorLeg): CircuitLimit => {
    const rated =
      leg.thermal && projectWitness(context, leg.thermal.assumption_id) ? leg.thermal : undefined;
    return {
      owner: id,
      current_a: rated
        ? (correctedConductorAmpacity(leg, (id) => projectWitness(context, id)) ?? null)
        : null,
      evidence_id: rated?.assumption_id ?? 'unestablished',
      ...(rated?.service_transient ? { service_transient: rated.service_transient } : {}),
    };
  };
  const resistance = (leg: ConductorLeg) =>
    circuitLegResistance(leg, (id) => projectWitness(context, id));
  const breaker = (
    device: ComponentLibraryRecord,
    port: string,
    ambient: number,
    voltage: number,
    ambientAssumption: string,
  ) => {
    const spec = context.canUse(device, 'circuit_protection')
      ? device.circuit_protection
      : undefined;
    const rows =
      spec?.kind === 'breaker'
        ? spec.applications.filter(
            (row) =>
              row.domain === 'dc' &&
              row.use === 'primary' &&
              row.working_voltage_v >= voltage &&
              (context.currentTerminalRatings || row.rating_environment_basis
                ? publishedProtectionEnvironment(
                    row,
                    projectWitness(context, ambientAssumption) ? ambient : undefined,
                  ).status === 'applicable'
                : row.ambient_c &&
                  contains(row.ambient_c, ambient) &&
                  !row.additional_conditions?.length) &&
              row.breaker?.line_port_id === port &&
              row.source_ref_ids.length > 0 &&
              row.source_ref_ids.every((id) => device.source_refs?.some((ref) => ref.id === id)),
          )
        : [];
    return rows.length === 1 ? rows[0] : undefined;
  };
  const memberRanges: ComponentLibraryRange[] = [];
  const stringDrops: number[] = [];
  if (share !== undefined)
    for (const string of active) {
      const currentA = bankA * share;
      let min = 0,
        max = 0;
      let completeMembers = true;
      for (const member of string.members) {
        const record = componentFor(member.instance_id);
        const ids: string[] = [];
        const row = consume(
          record,
          'battery_discharge_service',
          record.battery_discharge_service,
          ids,
        );
        const usable =
          row &&
          row.source_ref_ids.length &&
          row.source_ref_ids.every((id) => record.source_refs?.some((ref) => ref.id === id))
            ? row
            : undefined;
        const memberTemps = request.requirements.functional_engineering?.uses.find(
          (use) => use.instance_id === member.instance_id,
        )?.temperature_c;
        const declared = assembly.point.member_discharge;
        const statedMemberTemp =
          usable?.fitted_limit_version &&
          declared &&
          projectWitness(context, declared.assumption_id)
            ? declared.cell_temperature_c
            : undefined;
        const fittedTemp = memberTemps ?? statedMemberTemp;
        const modeledSoc = {
          min:
            Math.min(inventory.starting_wh, inventory.ending_wh) / inventory.accessible_capacity_wh,
          max:
            Math.max(inventory.starting_wh, inventory.ending_wh) / inventory.accessible_capacity_wh,
        };
        const applicability =
          usable?.condition_basis && validState
            ? dischargeRatingApplicability(usable, {
                soc: modeledSoc,
                cell_temperature_c: fittedTemp,
              })
            : undefined;
        const conditions =
          usable &&
          !usable.condition_basis &&
          validState &&
          inventory.cell_temperature_c !== undefined
            ? contains(usable.cell_temperature_c, inventory.cell_temperature_c) &&
              coversAcRange(usable.soc, modeledSoc)
            : undefined;
        for (const warning of applicability?.warnings ?? [])
          context.warnings.push({ ...warning, instance_id: member.instance_id });
        const temperatureWitness = usable?.condition_basis
          ? usable.cell_temperature_c
            ? fittedTemp === undefined || inventory.cell_temperature_c === undefined
              ? undefined
              : fittedTemp === inventory.cell_temperature_c &&
                (statedMemberTemp === undefined || statedMemberTemp === fittedTemp)
            : true
          : fittedTemp === undefined
            ? undefined
            : fittedTemp === inventory.cell_temperature_c &&
              (statedMemberTemp === undefined || statedMemberTemp === fittedTemp);
        const proof = qualifyCircuitServiceEvent(event(currentA), [
          {
            owner: member.instance_id,
            current_a: usable?.continuous_a ?? null,
            evidence_id: ids.join(','),
            ...(usable?.timed ? { service_transient: usable.timed } : {}),
          },
        ]);
        const fittedLimits =
          usable?.fitted_limit_version === 'battery-discharge-fitted-limits.v1'
            ? batteryDischargePortLimits(record, usable, {
                duration_s: startup.duration_s,
                ...(interval === undefined ? {} : { minimum_repeat_interval_s: interval }),
              })
            : undefined;
        if (usable?.fitted_limit_version) consume(record, 'ports', record.ports, ids);
        const fittedPortStatus: PassportStatus = !usable?.fitted_limit_version
          ? 'satisfied'
          : !fittedLimits
            ? 'unresolved'
            : fittedLimits.absolute_a !== undefined && currentA > fittedLimits.absolute_a
              ? 'blocked'
              : fittedLimits.circuit_duty_unestablished ||
                  (fittedLimits.circuit_a !== undefined && currentA > fittedLimits.circuit_a)
                ? 'unresolved'
                : 'satisfied';
        const occurrence = ac.fitted_operating?.scheduled_event;
        const observations = usable?.fitted_limit_version
          ? inventory.member_discharge_observations?.filter(
              (item) =>
                (occurrence
                  ? occurrence.status === 'satisfied' &&
                    occurrence.load_id === load.id &&
                    item.start_h === occurrence.start_h
                  : item.start_h === undefined) &&
                item.load_id === load.id &&
                item.duration_s === startup.duration_s &&
                item.minimum_repeat_interval_s === interval &&
                item.source === ac.point.source &&
                item.bank_binding_id === assembly.bank_binding_id &&
                item.instance_id === member.instance_id &&
                item.port_id === member.port_id &&
                projectWitness(context, item.assumption_id),
            )
          : undefined;
        const observedPermission = usable?.fitted_limit_version
          ? observations?.length === 1
            ? observations[0]!.permission
            : undefined
          : inventory.bms_discharge_permission;
        scope(
          'member.' + member.instance_id,
          statusOf([
            acPredicate(
              usable
                ? usable.port_id === member.port_id &&
                    !(usable.condition_basis && observedPermission === 'inhibited') &&
                    dischargeBmsPermission(usable.bms, observedPermission)
                : undefined,
            ),
            usable?.condition_basis
              ? applicability?.status === 'applicable'
                ? 'satisfied'
                : 'unresolved'
              : acPredicate(conditions),
            acPredicate(temperatureWitness),
            usable?.additional_conditions?.length ? 'unresolved' : 'satisfied',
            fittedPortStatus,
            proof.status,
          ]),
          'Every conducting member and its BMS must independently support its bounded string current, loading voltage, SOC, temperature, duration and recovery.',
          {
            proof,
            published: usable ?? null,
            modeled_soc_wh: [inventory.starting_wh, inventory.ending_wh],
            ...(applicability ? { rating_applicability: applicability } : {}),
            ...(usable?.fitted_limit_version
              ? {
                  fitted_port: fittedLimits ?? null,
                  discharge_permission_observations: observations ?? [],
                }
              : {}),
          },
          ids,
        );
        if (usable) {
          min += usable.terminal_voltage_v.min;
          max += usable.terminal_voltage_v.max;
        } else completeMembers = false;
      }
      if (completeMembers && min > 0 && max >= min) memberRanges.push({ min, max });
      const cableProofs = string.wires.map((wire) =>
        qualifyCircuitServiceEvent(event(currentA), [
          legLimit(wire.id, wire.leg),
          termLimit(wire.from, assembly.ambient_c),
          termLimit(wire.to, assembly.ambient_c),
        ]),
      );
      const dropOhms = string.wires.map((wire) => resistance(wire.leg));
      const drop = dropOhms.every((row) => row !== undefined)
        ? currentA * dropOhms.reduce((sum, row) => sum + row!, 0)
        : undefined;
      if (drop !== undefined) stringDrops.push(drop);
      const protective = string.protector;
      const protector =
        protective &&
        qualifyCircuitServiceEvent(event(currentA), [], {
          application: breaker(
            componentFor(protective.instance_id),
            protective.line_port_id,
            assembly.ambient_c,
            max,
            assembly.assumption_id,
          ),
        });
      scope(
        'string.' + string.id,
        statusOf([
          ...cableProofs.map(({ status }) => status),
          protector?.status ?? 'unresolved',
          acPredicate(drop === undefined ? undefined : drop <= assembly.maximum_string_drop_v),
        ]),
        'The fitted string conductors, two-ended terminations and exact protective device each carry their own transient duty.',
        { current_a: currentA, drop_v: drop ?? null, cableProofs, protector: protector ?? null },
      );
    }

  const runs = new Map(
    [
      ...(topology.fitted_conductors ?? []),
      ...(topology.installed_circuits ?? []).flatMap((circuit) => circuit.runs),
    ].map((run) => [run.wire_edge_id, run]),
  );
  const storageRoute = servicePaths.find(
    (route) =>
      route.id === 'storage.supply' &&
      route.from === assembly.bank_binding_id &&
      route.to === house,
  );
  const inverterRoutes = unitDuties.map((unit) => ({
    ...unit,
    route: servicePaths.find(
      (route) =>
        (completed || route.id === 'ac.coupling.inversion') &&
        route.from === house &&
        route.to === unit.equipment_id + '.dc',
    ),
  }));
  const routedA = new Map<string, number>();
  const include = (ids: readonly string[], current: number) => {
    for (const id of ids) routedA.set(id, (routedA.get(id) ?? 0) + current);
  };
  if (storageRoute) include(storageRoute.edge_ids, bankA);
  for (const { route, current_a } of inverterRoutes)
    if (route && current_a !== undefined) include(route.edge_ids, current_a);
  for (const load of otherLoads)
    if (load.physicalRoute && load.current !== undefined)
      include(load.physicalRoute.edge_ids, load.current);
  const batteryMin =
    memberRanges.length === active.length && active.length > 0
      ? Math.min(...memberRanges.map((row) => row.min))
      : undefined;
  const batteryMax =
    memberRanges.length === active.length && active.length > 0
      ? Math.max(...memberRanges.map((row) => row.max))
      : undefined;
  // The source-side product of bounded current and maximum loaded terminal
  // voltage conservatively includes headroom for the modeled feeder drop.
  // This hypothetical reserve test leaves the steady trajectory unchanged.
  const segmentEnergyWh =
    batteryMax === undefined || !handled
      ? undefined
      : (batteryMax * bankA * startup.duration_s) / secondsPerHour / inventory.discharge_efficiency;
  scope(
    'reserve',
    statusOf([
      acPredicate(validState && availableWh >= 0),
      acPredicate(
        segmentEnergyWh === undefined
          ? undefined
          : ac.fitted_operating?.scheduled_event
            ? availableWh >= 0
            : availableWh >= segmentEnergyWh,
      ),
    ]),
    ac.fitted_operating?.scheduled_event
      ? 'The chronological event already debits the battery. Check the actual start and end reserve.'
      : 'The full hypothetical event is checked at the lower stored-energy endpoint of the actual steady trajectory interval.',
    {
      available_above_reserve_wh: availableWh,
      event_withdrawal_wh: segmentEnergyWh ?? null,
      energy_accounting: ac.fitted_operating?.scheduled_event ? 'chronological' : 'envelope_only',
      scheduled_occurrences: ac.fitted_operating?.scheduled_event ? 1 : null,
    },
  );
  const drops = new Map<string, number>();
  for (const [id, current] of routedA) {
    const edge = edges.get(id);
    if (edge?.kind === 'conductive') {
      const app = breaker(
        componentFor(edge.instance_id),
        context.bindings.get(edge.from)?.port_id ?? '',
        assembly.ambient_c,
        batteryMax ?? timed.voltage_v.max,
        assembly.assumption_id,
      );
      const proof = qualifyCircuitServiceEvent(event(current), [], { application: app });
      scope(
        'protector.' + id,
        proof.status,
        'Exact required DC path protector must remain suitable for its service current and repetition.',
        proof,
      );
      continue;
    }
    const run = runs.get(id);
    // The E6B single-pole approach and downstream negative leg belong to
    // one exact protected branch. Qualify the positive approach here and
    // leave the shared return duty and resistance on its owning section.
    const sharedReturn =
      (dcDispatch.version === 'installed-dc-dispatch.v4' ||
        dcDispatch.version === 'installed-dc-dispatch.v5') &&
      run?.fault_return_wire_edge_id;
    const bridged =
      sharedReturn &&
      runs.get(sharedReturn)?.return_link_ids?.length &&
      routedA.get(sharedReturn) === current;
    const pair = run?.return_leg
      ? [run.outgoing, run.return_leg]
      : run && bridged
        ? [run.outgoing]
        : undefined;
    const terms = [...(run?.terminations ?? []), ...(run?.return_terminations ?? [])];
    const ambientAt = (term: Termination) => {
      const thermal = (term.conductor === 'negative' ? run?.return_leg : run?.outgoing)?.thermal;
      return thermal && projectWitness(context, thermal.assumption_id)
        ? thermal.ambient_c
        : undefined;
    };
    const proof = qualifyCircuitServiceEvent(event(current), [
      ...(pair ? pair.map((leg, index) => legLimit(id + '.' + index, leg)) : []),
      ...terms.map((term) => termLimit(term, ambientAt(term))),
    ]);
    const ohms = pair && pair.map(resistance);
    if (ohms && ohms.every((value) => value !== undefined))
      drops.set(id, current * ohms.reduce((sum, value) => sum + value!, 0));
    scope(
      'feeder.' + id,
      statusOf([
        acPredicate(
          pair &&
            (bridged ? terms.length === 2 : terms.length === 4 && run?.return_link_ids?.length)
            ? true
            : undefined,
        ),
        proof.status,
        ...terms.map((term) => {
          const rating = termRating(term, ambientAt(term));
          return acPredicate(
            rating?.working_voltage_v === undefined || batteryMax === undefined
              ? undefined
              : rating.domain === 'dc' && rating.working_voltage_v >= batteryMax,
          );
        }),
        ...(pair && batteryMax !== undefined
          ? pair.map((leg) =>
              acPredicate(
                leg.insulation_voltage_v === undefined
                  ? undefined
                  : leg.insulation_voltage_v >= batteryMax,
              ),
            )
          : ['unresolved' as const]),
      ]),
      'Exact DC outgoing and return conductors and two-ended terminals carry the path-specific event current.',
      { edge_id: id, proof, drop_v: drops.get(id) ?? null },
    );
  }
  const rail = physical(assembly.bank_binding_id);
  const rails = rail && componentFor(rail.instance_id);
  const railRatings =
    rails && context.canUse(rails, 'conductive_relationships')
      ? (rails.conductive_relationships
          ?.filter((row) => row.participants.length > 1)
          .map((row) => ({
            owner: row.id,
            current_a:
              row.constraints?.find(
                (rating) =>
                  rating.kind === 'continuous_rating' &&
                  rating.domain === 'dc' &&
                  rating.quantity === 'current' &&
                  !rating.conditions?.length,
              )?.value ?? null,
            evidence_id: rails.id,
          })) ?? [])
      : [];
  scope(
    'bank-rail',
    railRatings.length >= 2
      ? qualifyCircuitServiceEvent(event(bankA), railRatings).status
      : 'unresolved',
    'The common positive and negative battery rail must support the aggregate transient.',
    { current_a: bankA, railRatings },
  );

  const wireDrop = (route: typeof storageRoute) => {
    const wires = route?.edge_ids.filter((id) => edges.get(id)?.kind === 'wire');
    return wires?.length && wires.every((id) => drops.has(id))
      ? wires.reduce((sum, id) => sum + drops.get(id)!, 0)
      : undefined;
  };
  const firstDrop = wireDrop(storageRoute);
  const supplyMin =
    batteryMin !== undefined && stringDrops.length === active.length && firstDrop !== undefined
      ? batteryMin - Math.max(...stringDrops) - firstDrop
      : undefined;
  for (const { route, physicalRoute, allowed } of otherLoads) {
    const branchDrop = wireDrop(physicalRoute);
    const voltage =
      batteryMin !== undefined &&
      stringDrops.length === active.length &&
      firstDrop !== undefined &&
      branchDrop !== undefined &&
      batteryMax !== undefined
        ? { min: batteryMin - Math.max(...stringDrops) - firstDrop - branchDrop, max: batteryMax }
        : undefined;
    scope(
      'concurrent-load.' + route.route_id,
      acPredicate(voltage && allowed ? coversAcRange(allowed, voltage) : undefined),
      'The concurrent constant-power DC load retains its own loaded receiving range.',
      { receiving_voltage_v: voltage ?? null, allowed_voltage_v: allowed ?? null },
    );
  }
  for (const { equipment_id, rating, route } of inverterRoutes) {
    const lastDrop = wireDrop(route);
    // Preserve the historical subtraction order. The v8 proof and its
    // portable digests retain the exact binary64 operation sequence.
    const actualMin =
      supplyMin !== undefined && lastDrop !== undefined ? supplyMin - lastDrop : undefined;
    scope(
      completed ? 'receiving-voltage.' + equipment_id : 'receiving-voltage',
      acPredicate(
        rating && actualMin !== undefined && batteryMax !== undefined
          ? coversAcRange(rating.voltage_v, { min: actualMin, max: batteryMax }) &&
              actualMin >= rating.voltage_v.min
          : undefined,
      ),
      'The inverter receiving interval subtracts the fitted worst string, storage feeder and inversion-pair drop from the loaded member publication.',
      {
        required_range_v: rating?.voltage_v ?? null,
        receiving_min_v: actualMin ?? null,
        receiving_max_v: batteryMax ?? null,
        storage_feeder_drop_v: firstDrop ?? null,
        inverter_pair_drop_v: lastDrop ?? null,
      },
    );
  }
}
