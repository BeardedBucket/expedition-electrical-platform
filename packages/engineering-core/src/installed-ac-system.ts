import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { planWithFittedAcLoss } from './ac-fitted-operation.js';
import { eventServiceInterval, verifyOccurrence } from './scheduled-service-occurrence.js';
import { projectWitness } from './circuit-demand-evidence.js';
import type {
  AcOperatingState,
  FittedAcConductor,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  acInstallationInventory,
  acPointConductor,
  acSegmentConductors,
  acStockConductor,
  fittedAcTermination,
  fixedAcEquipment,
  fixedAcProtectionMatchesInventory,
  qualifiedAcProfile,
} from './ac-design-fitting.js';
import {
  installedTerminalRating,
  type TerminalRatingResolver,
} from './terminal-rating-applicability.js';
import { splitSignals } from './ac-split-phase.js';
import {
  coordinatedInverterIds,
  coordinationLinkId,
  qualifyAcCoordination,
} from './ac-inverter-coordination.js';
import {
  acEnvironmentalStatus,
  acOperatingFlow,
  coversAcRange,
  planAcPoint,
} from './ac-design-operating.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { acFaultQualification, circuitTerminationChecks } from './installed-circuit.js';
import {
  publishedAmbientApplicability,
  publishedProtectionEnvironment,
} from './published-rating-applicability.js';
import { evaluateStandardsSizing } from './standards-policy.js';
import {
  acContactRatingAt,
  acOperatingRangeStatus,
  acRange,
  acResidualStatus,
  type AcElectricalRange,
} from './ac-rating-applicability.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  evaluateCircuitServiceEvent,
  qualifyCircuitServiceEvent,
  type CircuitLimit,
} from './circuit-sizing.js';
import { passportDigest, serializePassportValue } from './portable-json.js';
import { acFaultBandContains } from './ac-fault-arithmetic.js';
import {
  evaluateInstalledAcFaults,
  portableAcFaultReceipt,
  qualifyAcAssistBlocking,
  type AcFaultFeed,
  type AcFaultProtection,
} from './installed-ac-faults.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

type Connection = { id: string; from: string; to: string };
const compare = (value: boolean | undefined): PassportStatus =>
  value === undefined ? 'unresolved' : value ? 'satisfied' : 'blocked';
const key = (instance: string, point: string) => instance + '/' + point;
const equals = (a: unknown, b: unknown) => serializePassportValue(a) === serializePassportValue(b);

function reachable(
  start: string | undefined,
  connections: readonly Connection[],
  exclude?: string,
) {
  const seen = new Set<string>();
  if (!start) return seen;
  seen.add(start);
  const visit = [start];
  for (const node of visit)
    for (const edge of connections) {
      if (edge.id === exclude) continue;
      const other = edge.from === node ? edge.to : edge.to === node ? edge.from : undefined;
      if (other && !seen.has(other)) {
        seen.add(other);
        visit.push(other);
      }
    }
  return seen;
}

/** Follow the exact energized conductor graph. Each edge is visited at most
 * once per endpoint and source state. No PE or bond appears in a load route. */
function traceRoute(
  start: string | undefined,
  end: string | undefined,
  graph: readonly Connection[],
) {
  if (!start || !end) return;
  const back = new Map<string, Connection>();
  const queue = [start];
  const seen = new Set(queue);
  for (const node of queue) {
    if (node === end) {
      const route: Connection[] = [];
      let cursor = node;
      while (cursor !== start) {
        const via = back.get(cursor)!;
        route.push(via);
        cursor = via.from === cursor ? via.to : via.from;
      }
      return route.reverse();
    }
    for (const edge of graph) {
      const other = edge.from === node ? edge.to : edge.to === node ? edge.from : undefined;
      if (!other || seen.has(other)) continue;
      seen.add(other);
      back.set(other, edge);
      queue.push(other);
    }
  }
}

function ownedPath(
  record: ComponentLibraryRecord | undefined,
  id: string | undefined,
  capability: 'inversion' | 'charging' | 'ac_transfer',
  from: string | undefined,
  to: string | undefined,
) {
  return !!record?.power_paths?.some(
    (p) =>
      p.id === id &&
      p.from_port === from &&
      p.to_port === to &&
      record.capabilities?.some(
        (c) =>
          c.id === p.capability_id &&
          c.type === capability &&
          (!c.port_ids || (c.port_ids.includes(p.from_port) && c.port_ids.includes(p.to_port))),
      ),
  );
}

function duties(
  system: InstalledAcSystem,
  plan: NonNullable<ReturnType<typeof planAcPoint>>,
  point: AcOperatingState,
) {
  const design = system.requirements;
  const ac =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  const voltage = ac?.voltage_v.min ?? design.voltage_v;
  const charger = plan.charge
    ? plan.available_charger_input_w / (plan.charge.input_power_factor * voltage)
    : 0;
  const startup = design.loads.find((load) => load.id === point.startup_load_id)?.startup;
  const startLoad = design.loads.find((load) => load.id === point.startup_load_id);
  const extra =
    startup?.kind === 'event' && startLoad?.power_factor
      ? Math.max(0, startup.apparent_va - startLoad.running_w / startLoad.power_factor) / voltage
      : 0;
  const branch = (id: string) => {
    const load = design.loads.find((entry) => entry.id === id);
    return point.active_load_ids.includes(id) && load?.power_factor
      ? load.running_w / load.power_factor / voltage
      : 0;
  };
  return {
    voltage,
    charger,
    extra,
    branch,
    service: plan.demand.rms_a,
    total: plan.demand.rms_a + charger,
  };
}

/** Evaluate exact selected terminal contacts. Switch rows own only controlled
 * contacts. PE must stay physically continuous in every static configuration. */
export function evaluateInstalledAcSystem(context: InstalledSystemContext) {
  const { topology, componentFor, instances, assumptions, decide, request, consume, derive } =
    context;
  const system = topology.ac_system;
  if (!system) return;
  const exact = system.version !== 'installed-ac-system.v1';
  const completed = system.version === 'installed-ac-system.v9';
  const practical = completed || system.version === 'installed-ac-system.v8';
  const completeFaults = practical || system.version === 'installed-ac-system.v7';
  const automaticFaults = completeFaults || system.version === 'installed-ac-system.v6';
  const exactBroader = automaticFaults || system.version === 'installed-ac-system.v5';
  const broader = system.version === 'installed-ac-system.v4' || exactBroader;
  const flexible = system.version === 'installed-ac-system.v3' || broader;
  const { arrangement, requirements: design, point, flow, phase_assignments: assignments } = system;
  if (
    !practical &&
    (design.coordinated_inverters ||
      design.transitions ||
      system.coordination_link ||
      system.charger_assignment ||
      design.split_phase?.charger_connection)
  )
    throw new TypeError('Practical AC relationships require their versioned installed proof.');
  const split = broader && design.split_phase;
  const assist = broader && design.power_assist;
  const conductorsFor = (
    duty: ReturnType<typeof acInstallationInventory>['segments'][number]['duty'],
  ) => acSegmentConductors(design, duty, assignments, system.charger_assignment);
  const basis = design.installation;
  const project = (id: string | undefined) => {
    const premise = id && assumptions.get(id);
    return !!(premise && premise.origin === 'project' && premise.statement.trim());
  };
  const terminalRating: TerminalRatingResolver = (record, point, ambient) =>
    installedTerminalRating(
      context,
      record,
      point,
      project(basis.assumption_id) ? ambient : undefined,
    );
  const check = (
    id: string,
    status: PassportStatus,
    reason: string,
    inputs: object = {},
    facts: string[] = [],
  ) =>
    decide(
      'installed-ac:' + id,
      status,
      'installed_ac_' + id.split('.')[0],
      reason,
      inputs,
      facts,
      [basis.assumption_id],
    );
  if (broader || design.split_phase || design.power_assist)
    check(
      'architecture',
      compare(
        broader &&
          (automaticFaults ? practical || !(split && assist) : Boolean(split) !== Boolean(assist)),
      ),
      'The exact broader AC proof owns one supported operating architecture.',
    );
  if (split)
    check(
      'phase-assignments',
      statusOf([
        compare(project(split.assumption_id) || undefined),
        compare(
          assignments &&
            Object.keys(assignments).length === design.loads.length &&
            design.loads.every(({ id, connection }) => {
              const assigned = assignments[id];
              return (
                assigned &&
                connection?.allowed.includes(assigned) &&
                (!connection.fixed || connection.fixed === assigned)
              );
            }),
        ),
      ]),
      'Every fitted branch preserves its exact permitted and fixed line configuration.',
      { assignments },
    );
  if (practical && split) {
    const expected = split.charger_connection;
    const chosen = system.charger_assignment;
    check(
      'charger-assignment',
      compare(
        design.conversion?.charger
          ? expected &&
              chosen &&
              expected.allowed.includes(chosen) &&
              (!expected.fixed || expected.fixed === chosen)
          : !expected && !chosen,
      ),
      'The fitted charger input preserves its allowed and fixed physical line assignments.',
      { expected: expected ?? null, chosen: chosen ?? null },
    );
  }
  if (assist)
    check(
      'assist-authority',
      statusOf([
        compare(project(assist.assumption_id) || undefined),
        compare(
          arrangement === 'combined' &&
            design.conversion?.inverter === true &&
            design.conversion.charger,
        ),
      ]),
      'The selected project mode must belong to the fitted combined inverter, charger and bypass.',
    );
  const expected = acInstallationInventory(design, arrangement);
  if (design.fixed_protection)
    check(
      'fixed-protection',
      compare(fixedAcProtectionMatchesInventory(design, expected.roles)),
      'Each retained protector must match an exact protective position and the project equipment requirements.',
      { fixed_protection: design.fixed_protection },
    );
  const records = new Map<string, ComponentLibraryRecord>();
  const selected = new Map(system.equipment.map((r) => [r.instance_id, r.component_id]));
  if (
    selected.size !== expected.roles.length + Number(Boolean(design.coordinated_inverters)) ||
    selected.size !== system.equipment.length
  )
    throw new TypeError(
      'Installed AC equipment identities do not match the generated role inventory.',
    );
  for (const role of expected.roles) {
    const instance = instances.get(role.id);
    if (!instance || instance.component_id !== selected.get(role.id))
      throw new TypeError(
        'Installed AC equipment must match the exact selected installation instance.',
      );
    const record = componentFor(role.id);
    records.set(role.id, record);
    const facts: string[] = [];
    const profile = consume(record, 'ac_equipment', qualifiedAcProfile(record), facts);
    const source =
      role.kind === 'shore' || role.kind === 'generator' ? design.sources[role.kind] : undefined;
    const fixed = fixedAcEquipment(design, role);
    const extent = basis.equipment_extent_mm?.[role.kind];
    const dimensions = record.dimensions_mm;
    if (extent)
      check(
        'space.' + role.id,
        compare(
          profile && dimensions?.x && dimensions.y && dimensions.z
            ? dimensions.x <= extent.x && dimensions.y <= extent.y && dimensions.z <= extent.z
            : undefined,
        ),
        'The reviewed equipment bounding box fits the independently reserved mounting space.',
        { extent, dimensions: dimensions ?? null },
        facts,
      );
    const environment = acEnvironmentalStatus(design, profile, source);
    check(
      'equipment.' + role.id,
      statusOf([
        environment,
        compare(
          profile ? profile.role === role.kind && (!fixed || fixed === record.id) : undefined,
        ),
        source ? compare(project(source.assumption_id) || undefined) : 'satisfied',
        split ? compare(Boolean(profile?.split_phase) || undefined) : 'satisfied',
      ]),
      'Exact fitted equipment must have applicable independently established AC and environmental ratings.',
      { component_id: record.id, profile: profile ?? null },
      facts,
    );
    if (
      profile?.rating_environment_basis === 'published-ac-service-environment.v1' &&
      !profile.ambient_c &&
      environment === 'satisfied'
    )
      context.warnings.push({
        code: 'published_rating_conditions_unstated',
        instance_id: role.id,
        message:
          'The applicable AC service publication does not state an ambient temperature range. Actual capability can depend on operating or installation conditions.',
      });
  }
  let qualifiedParallel = false;
  if (design.coordinated_inverters) {
    const link = instances.get(coordinationLinkId);
    if (link?.component_id !== selected.get(coordinationLinkId) || !link)
      throw new TypeError(
        'Installed coordination must retain the exact communication accessory instance.',
      );
    records.set(coordinationLinkId, componentFor(coordinationLinkId));
    const group = qualifyAcCoordination(
      system,
      point,
      new Map([...records.values()].map((record) => [record.id, record])),
    );
    check(
      'coordination-authority',
      statusOf([
        compare(project(design.coordinated_inverters.assumption_id) || undefined),
        group?.status ?? 'unresolved',
      ]),
      'Both exact inverter models, firmware, phase roles and operating communication must independently support the selected group.',
      {
        primary: group?.primary.authority ?? null,
        secondary: group?.secondary.authority ?? null,
        communication: group?.communication ?? null,
        maximum_group_w: group?.maximum_group_w ?? null,
        maximum_group_va: group?.maximum_group_va ?? null,
      },
    );
    qualifiedParallel =
      completed &&
      group?.status === 'satisfied' &&
      system.coordination_link !== undefined &&
      design.coordinated_inverters.arrangement === 'same_phase_parallel';
    if (
      (!completed || !qualifiedParallel) &&
      design.coordinated_inverters.arrangement !== 'opposed_split_phase'
    )
      check(
        'coordination-fault-response',
        'unresolved',
        'The installed common-output fault contribution and interruption of a same-phase coordinated pair require a separate jointly applicable study.',
      );
  }
  check(
    'project',
    compare(project(basis.assumption_id) || undefined),
    'Routing, environment, grounding and source exposure require an explicit project premise.',
  );
  check(
    'inventory',
    compare(
      system.points.some((p) => equals(p, point)) &&
        (!design.autonomous_required || system.points.some((p) => p.source === 'inverter')) &&
        (flexible ||
          ['shore', 'generator'].every((mode) => system.points.some((p) => p.source === mode))) &&
        design.loads.every((load) =>
          system.points.some((p) =>
            load.startup?.kind === 'event'
              ? p.startup_load_id === load.id
              : p.active_load_ids.includes(load.id),
          ),
        ),
    ),
    'The exact operating inventory includes this state and required autonomous operation.',
    { point },
  );
  const inverterId = arrangement === 'combined' ? 'ac.combined' : 'ac.inverter';
  const chargerId = arrangement === 'combined' ? 'ac.combined' : 'ac.charger';
  const inverterRecord = records.get(inverterId);
  const chargerRecord = records.get(chargerId);
  const inverter = qualifiedAcProfile(inverterRecord);
  const charger = qualifiedAcProfile(chargerRecord);
  if (practical) {
    // A transition is an optional or required *capability* of this fit.
    // Chronological dispatch remains driven by the explicit source schedule.
    const supports = (mode: AcOperatingState['source'], ids: readonly string[]) =>
      system.points.some(
        (state) =>
          state.source === mode &&
          (mode === 'inverter' ||
            state.available_sources?.includes(mode as 'shore' | 'generator')) &&
          ids.every((id) => state.active_load_ids.includes(id)),
      );
    for (const transition of design.transitions ?? []) {
      const { id, from, to, activation, load_ids: ids } = transition;
      const automatic = completed && activation === 'automatic_on_source_loss';
      const applications = [...records].flatMap(([instance, record]) => {
        const profile = qualifiedAcProfile(record);
        if (
          !profile ||
          !record.switching ||
          !['combined', 'selector', 'transfer'].includes(profile.role)
        )
          return [];
        return (profile.transition_service ?? [])
          .filter(
            (entry) =>
              entry.from === from &&
              entry.to === to &&
              entry.activation === activation &&
              entry.switching === 'break_before_make' &&
              (!automatic ||
                (entry.automatic_control?.trigger === 'selected_external_source_lost' &&
                  entry.automatic_control.readiness === 'battery_and_inverter_ready' &&
                  entry.automatic_control.restoration === 'explicit_selection' &&
                  entry.automatic_control.open_configuration === profile.mode_configurations?.off &&
                  entry.automatic_control.inversion_path_id === profile.inversion?.path_id &&
                  entry.automatic_control.inverter_separation === 'physical_open_inverter_output' &&
                  record.switching?.configurations.some(
                    (config) =>
                      config.id === entry.automatic_control!.open_configuration &&
                      !config.active_relationship_ids.length,
                  ))) &&
              entry.from_configuration !== entry.to_configuration &&
              entry.from_configuration === profile.mode_configurations?.[from] &&
              entry.to_configuration === profile.mode_configurations?.[to] &&
              [entry.from_configuration, entry.to_configuration].every((configuration) =>
                record.switching?.configurations.some(({ id }) => id === configuration),
              ),
          )
          .map((entry) => ({ instance, maximum_interruption_ms: entry.maximum_interruption_ms }));
      });
      const tolerances = ids.map(
        (id) => design.loads.find((load) => load.id === id)?.maximum_interruption_ms,
      );
      const span = applications.length === 1 ? applications[0]!.maximum_interruption_ms : undefined;
      const occurrence = point.automatic_fallback;
      const projectAutomatic = transition.automatic_operation;
      const authorizedSpan = projectAutomatic?.maximum_interruption_ms;
      const automaticStates = automatic
        ? system.points.filter((state) => state.automatic_fallback?.transition_id === id)
        : [];
      const interrupting = automaticStates.filter(
        (state) => state.automatic_fallback?.phase === 'interruption',
      );
      const served = automaticStates.filter(
        (state) => state.automatic_fallback?.phase === 'inverter',
      );
      const triggerEstablished = Boolean(
        from !== 'inverter' &&
        to === 'inverter' &&
        authorizedSpan !== undefined &&
        authorizedSpan > 0 &&
        projectAutomatic?.readiness === 'battery_and_inverter_ready' &&
        projectAutomatic.restoration === 'explicit_selection' &&
        interrupting.length > 0 &&
        served.length > 0 &&
        interrupting.every((state) => {
          const witness = state.automatic_fallback!;
          return (
            state.source === 'off' &&
            state.active_load_ids.length === 0 &&
            state.available_sources &&
            !state.available_sources.includes(from) &&
            witness.prior_available_sources.includes(from) &&
            witness.interruption_ms === authorizedSpan &&
            served.some(
              (other) =>
                other.source === to &&
                !other.charge_enabled &&
                other.automatic_fallback?.triggered_h === witness.triggered_h &&
                other.automatic_fallback.interruption_ms === authorizedSpan &&
                other.active_load_ids.length === ids.length &&
                ids.every((load) => other.active_load_ids.includes(load)),
            )
          );
        }),
      );
      const missed = flow.automatic_interruption;
      const expectedWatts = design.loads
        .filter(({ id: load }) => ids.includes(load))
        .reduce((sum, load) => sum + load.running_w, 0);
      const interruptingPoint =
        occurrence?.transition_id === id && occurrence.phase === 'interruption';
      // The authored interruption can be subdivided by energy accounting.
      // Comparing the window length allows one binary64 subtraction unit at
      // the time origin without relaxing the equipment's interruption bound.
      const dutyMatches = interruptingPoint
        ? !!missed &&
          system.hours > 0 &&
          system.hours <= (authorizedSpan ?? 0) / 3_600_000 + Number.EPSILON &&
          missed.triggered_h === occurrence.triggered_h &&
          missed.interrupted_h === system.hours &&
          missed.requested_wh === expectedWatts * system.hours &&
          flow.delivered_w === 0 &&
          flow.inverter_input_w === 0 &&
          flow.external_input_w === 0
        : missed === undefined || occurrence?.transition_id !== id;
      const status = statusOf([
        compare(project(transition.assumption_id) || undefined),
        ...(automatic
          ? [
              compare(triggerEstablished || undefined),
              compare(
                span !== undefined && authorizedSpan !== undefined
                  ? span > 0 && span <= authorizedSpan
                  : undefined,
              ),
              compare(
                tolerances.some((ms) => ms === undefined) || authorizedSpan === undefined
                  ? undefined
                  : tolerances.every((ms) => authorizedSpan <= ms!),
              ),
              compare(dutyMatches),
              ...(occurrence?.transition_id === id && occurrence.phase === 'inverter'
                ? [compare(topology.dc_dispatch?.discharge_enabled)]
                : []),
            ]
          : []),
        compare(supports(from, ids) && supports(to, ids)),
        compare(
          span === undefined || tolerances.some((ms) => ms === undefined)
            ? undefined
            : tolerances.every((ms) => span <= ms!),
        ),
      ]);
      const premises = {
        transition,
        applications,
        tolerance_ms: tolerances.map((ms) => ms ?? null),
        ...(automatic
          ? {
              trigger_established: triggerEstablished,
              occurrence: occurrence ?? null,
              missed: missed ?? null,
            }
          : {}),
      };
      if (transition.required || (automatic && automaticStates.length > 0))
        check(
          'transition.' + id,
          status,
          'The exact fitted transfer configuration must meet the interruption tolerance of every named load.',
          premises,
        );
      else
        derive(
          'installed-ac:transition.' + id,
          'qualified transfer interruption bound compared with every load interruption tolerance',
          premises,
          { status },
          'status',
          [],
          [transition.assumption_id],
        );
    }
  }
  const inverterDc = topology.bindings.find((b) => b.id === inverterId + '.dc');
  const chargerDc = topology.bindings.find((b) => b.id === chargerId + '.dc');
  const volts = topology.domains.find(
    (d) => d.id === (flexible ? request.requirements.house_domain_id : inverterDc?.domain_id),
  )?.nominal_voltage_v;
  const exactCoupling = (mode: 'inversion' | 'charging') => {
    const inverting = mode === 'inversion';
    const instance = inverting ? inverterId : chargerId;
    const binding = inverting ? inverterDc : chargerDc;
    const equipment = inverting ? inverter : charger;
    const path = inverting ? equipment?.inversion?.path_id : equipment?.charging?.path_id;
    if (!binding || !equipment) return undefined;
    const house = request.requirements.house_domain_id;
    return (
      binding.port_id === equipment.ports.dc &&
      binding.domain_id === house &&
      ownedPath(
        records.get(instance),
        path,
        mode,
        equipment.ports[inverting ? 'dc' : 'input'],
        equipment.ports[inverting ? 'output' : 'dc'],
      ) &&
      request.requirements.supplies.some(
        (route) =>
          route.id === (inverting ? 'ac.coupling.inversion' : 'ac.coupling.charge') &&
          route.from === (inverting ? house : binding.id) &&
          route.to === (inverting ? binding.id : house) &&
          route.required_power_w ===
            (inverting
              ? (flow.coordinated_inverters?.[0]?.dc_input_w ?? flow.inverter_input_w)
              : flow.charger_output_w),
      )
    );
  };
  check(
    'coupling',
    compare(
      flexible
        ? design.conversion &&
            (!design.conversion.inverter || exactCoupling('inversion')) &&
            (!design.conversion.charger || exactCoupling('charging')) &&
            (arrangement !== 'combined' ||
              ownedPath(
                inverterRecord,
                inverter?.passthrough?.path_id,
                'ac_transfer',
                inverter?.ports.input,
                inverter?.ports.output,
              ))
        : inverter && charger && inverterDc && chargerDc
          ? inverterDc.port_id === inverter.ports.dc &&
            chargerDc.port_id === charger.ports.dc &&
            inverterDc.domain_id === chargerDc.domain_id &&
            ownedPath(
              inverterRecord,
              inverter.inversion?.path_id,
              'inversion',
              inverter.ports.dc,
              inverter.ports.output,
            ) &&
            ownedPath(
              chargerRecord,
              charger.charging?.path_id,
              'charging',
              charger.ports.input,
              charger.ports.dc,
            ) &&
            (arrangement === 'separate' ||
              ownedPath(
                inverterRecord,
                inverter.passthrough?.path_id,
                'ac_transfer',
                inverter.ports.input,
                inverter.ports.output,
              )) &&
            inverterDc.domain_id === request.requirements.house_domain_id &&
            request.requirements.supplies.some(
              (s) =>
                s.id === 'ac.coupling.inversion' &&
                s.from === inverterDc.domain_id &&
                s.to === inverterDc.id &&
                s.required_power_w === flow.inverter_input_w,
            ) &&
            request.requirements.supplies.some(
              (s) =>
                s.id === 'ac.coupling.charge' &&
                s.from === chargerDc.id &&
                s.to === chargerDc.domain_id &&
                s.required_power_w === flow.charger_output_w,
            )
          : undefined,
    ),
    'Conversion paths must own the exact selected ports and the common DC dispatch must retain their powers.',
    { flow },
  );
  const nominalPlan =
    volts === undefined
      ? undefined
      : planAcPoint(
          design,
          point,
          volts,
          inverter,
          charger,
          exact,
          topology.dc_dispatch?.normal_ac_dispatch,
        );
  const fitted = system.fitted_operating;
  const completeAc =
    fitted?.version ===
    (exactBroader
      ? 'fitted-ac-operating.v4'
      : broader
        ? 'fitted-ac-operating.v3'
        : 'fitted-ac-operating.v2');
  const adjusted =
    nominalPlan &&
    fitted &&
    planWithFittedAcLoss(
      system,
      point,
      new Map([...records.values()].map((row) => [row.id, row])),
      fitted.basis,
      nominalPlan,
      fitted.scheduled_event,
      flow.charger_input_w,
      completeAc,
      volts,
      topology.dc_dispatch?.normal_ac_dispatch === 'charging_disabled',
      context.currentTerminalRatings ? terminalRating : undefined,
    );
  const plan = adjusted || nominalPlan;
  if (fitted) {
    const event = fitted.scheduled_event;
    const service =
      event && system.requirements.loads.find(({ id }) => id === event.load_id)?.startup;
    const occurrence = completeAc
      ? verifyOccurrence(
          event,
          fitted.basis.scheduled_ac_events,
          service?.kind === 'event' ? service.duration_s : undefined,
        )
      : (event?.status ?? 'satisfied');
    check(
      'fitted-energy',
      topology.dc_dispatch?.version === 'installed-dc-dispatch.v5' && !completeAc
        ? 'blocked'
        : projectWitness(context, fitted.basis.assumption_id)
          ? statusOf([adjusted?.fitted_ac.status ?? 'unresolved', occurrence])
          : 'unresolved',
      'The active line and neutral routes establish fitted real loss, voltage and the scheduled operating point.',
      adjusted?.fitted_ac ?? {},
    );
  } else if (
    topology.dc_dispatch?.version === 'installed-dc-dispatch.v4' ||
    topology.dc_dispatch?.version === 'installed-dc-dispatch.v5'
  ) {
    check(
      'fitted-energy',
      'unresolved',
      'Loss-inclusive DC operation requires its corresponding AC fitted loss proof.',
      {},
    );
  }
  if (!plan || volts === undefined) {
    check(
      'operating',
      'unresolved',
      'AC demand needs an exact power factor and independently applicable conversion ratings.',
    );
    return;
  }
  for (const [id, status] of Object.entries(plan.checks))
    check(
      'operating.' + id,
      status,
      'Static operating duty and controls must fit the exact selected equipment and source envelope.',
      { point, flow },
    );
  const near = (a: number, b: number) =>
    Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 4;
  // The equality audit allows four relative binary64 rounding units for
  // round-trip conversion and summing the independently computed flows.
  const fittedLossW =
    adjusted && 'fitted_ac_loss_w' in adjusted ? (adjusted.fitted_ac_loss_w ?? 0) : 0;
  const fittedLossVa =
    adjusted && 'fitted_ac_apparent_va' in adjusted ? (adjusted.fitted_ac_apparent_va ?? 0) : 0;
  const inverterEfficiency =
    adjusted && 'fitted_ac_efficiency' in adjusted
      ? (adjusted.fitted_ac_efficiency ?? inverter?.inversion?.efficiency ?? 0)
      : (inverter?.inversion?.efficiency ?? 0);
  const deliveredLossW =
    plan.inversion && plan.inverter_input_w > 0
      ? (fittedLossW * flow.delivered_inverter_input_w) / plan.inverter_input_w
      : 0;
  const expectedChargedW = plan.charge ? flow.charger_input_w * plan.charge.efficiency : 0;
  const expectedChargedVa = plan.charge ? flow.charger_input_w / plan.charge.input_power_factor : 0;
  const dispatch = topology.dc_dispatch;
  const dispatchDeficit = dispatch && dispatch.requested_load_w - dispatch.delivered_load_w;
  if (broader)
    check(
      'dispatch-measurements',
      compare(
        dispatch?.version === 'installed-dc-dispatch.v5' &&
          fitted &&
          dispatch.fitted_operating?.basis &&
          equals(fitted.basis, dispatch.fitted_operating.basis),
      ),
      'The DC and AC operating proofs must use the same independently established installed measurements.',
    );
  const exactBroadDispatch =
    (split || assist || design.coordinated_inverters) &&
    adjusted &&
    ('split_phase' in adjusted ||
      'power_assist' in adjusted ||
      'coordinated_inverters' in adjusted) &&
    dispatchDeficit !== undefined
      ? acOperatingFlow(
          adjusted,
          {
            delivered_input_w: flow.charger_input_w,
            delivered_output_w: expectedChargedW,
            conversion_loss_w: flow.charger_input_w - expectedChargedW,
          },
          dispatchDeficit,
          system.hours,
        )
      : undefined;
  check(
    'dispatch',
    exactBroadDispatch
      ? compare(
          flow.delivered_inverter_input_w >= 0 &&
            flow.delivered_inverter_input_w <= plan.inverter_input_w &&
            flow.charger_input_w >= 0 &&
            flow.charger_input_w <= plan.available_charger_input_w &&
            Object.entries(exactBroadDispatch).every(([id, value]) => {
              const submitted = flow[id as keyof typeof flow];
              return typeof value === 'number' && typeof submitted === 'number'
                ? near(value, submitted)
                : equals(value, submitted);
            }) &&
            Boolean(flow.split_phase) === Boolean(exactBroadDispatch.split_phase) &&
            Boolean(flow.power_assist) === Boolean(exactBroadDispatch.power_assist),
        )
      : compare(
          (flexible || flow.unserved_wh === 0) &&
            (flexible
              ? flow.delivered_w >= 0 &&
                flow.delivered_w <= plan.demand.real_w &&
                near(flow.unserved_wh, (plan.demand.real_w - flow.delivered_w) * system.hours) &&
                (!plan.standby || flow.delivered_w === 0)
              : near(flow.delivered_w, plan.demand.real_w)) &&
            near(flow.requested_w, plan.demand.real_w) &&
            near(flow.requested_va, plan.demand.apparent_va) &&
            near(flow.load_a, plan.demand.rms_a) &&
            near(flow.inverter_input_a, plan.inverter_input_a) &&
            near(flow.inverter_input_w, plan.inverter_input_w) &&
            (flexible
              ? flow.delivered_inverter_input_w >= 0 &&
                flow.delivered_inverter_input_w <= plan.inverter_input_w &&
                (!plan.inversion ||
                  near(
                    flow.delivered_w,
                    flow.delivered_inverter_input_w * inverterEfficiency - deliveredLossW,
                  ))
              : near(flow.delivered_inverter_input_w, plan.inverter_input_w)) &&
            near(
              flow.inverter_loss_w,
              (flexible ? flow.delivered_inverter_input_w : plan.inverter_input_w) -
                (plan.inversion ? flow.delivered_w + deliveredLossW : 0),
            ) &&
            near(flow.available_charger_input_w, plan.available_charger_input_w) &&
            near(flow.available_charger_output_w, plan.available_charger_output_w) &&
            (flow.charger_input_w <= plan.available_charger_input_w ||
              near(flow.charger_input_w, plan.available_charger_input_w)) &&
            near(flow.charger_output_w, expectedChargedW) &&
            near(flow.charger_loss_w, flow.charger_input_w - flow.charger_output_w) &&
            near(flow.charger_input_va, expectedChargedVa) &&
            near(
              flow.external_input_w,
              plan.inversion || plan.standby
                ? 0
                : flow.delivered_w + flow.charger_input_w + fittedLossW,
            ) &&
            near(
              flow.external_input_va,
              plan.inversion || plan.standby
                ? 0
                : plan.demand.apparent_va + flow.charger_input_va + fittedLossVa,
            ) &&
            near(flow.rms_voltage_v, plan.rms_voltage_v) &&
            near(flow.external_input_a, flow.external_input_va / plan.rms_voltage_v),
        ),
    'AC delivery, conversion losses and external consumption reconcile independently of the common storage trajectory.',
    { flow },
  );

  derive(
    'installed-ac:apparent-demand',
    'sum(P_i / PF_i) over coincident loads',
    { point, loads: design.loads },
    plan.demand.apparent_va,
    'VA',
    [],
    [basis.assumption_id],
  );
  derive(
    'installed-ac:rms-demand',
    split
      ? 'maximum of the independent fitted L1 and L2 RMS current bounds'
      : 'conservative apparent VA / applicable RMS voltage',
    {
      point,
      apparent_va: plan.demand.apparent_va,
      rms_voltage_v: plan.rms_voltage_v,
      ...(split ? { current_bounds: flow.split_phase ?? null } : {}),
    },
    plan.demand.rms_a,
    'A',
    [],
    [basis.assumption_id],
  );
  derive(
    'installed-ac:inversion-input',
    flow.power_assist
      ? 'supplemental AC real watts / inverter path efficiency'
      : 'AC real watts / inverter path efficiency',
    {
      point,
      inverter: inverter ?? null,
      ...(flow.power_assist ? { supplemental_output_w: flow.power_assist.inverter_output_w } : {}),
    },
    plan.inverter_input_w,
    'W',
    [],
    [basis.assumption_id],
  );
  const endpoint = (instance: string, port: string, conductor: FittedAcConductor) => {
    const record = records.get(instance);
    const term =
      record &&
      fittedAcTermination(
        record,
        { instance, port },
        conductor,
        context.currentTerminalRatings ? terminalRating : undefined,
        basis.ambient_c,
      );
    return term?.point_id ? key(instance, term.point_id) : undefined;
  };
  const leads = new Map(system.leads.map((lead) => [lead.id, lead]));
  if (
    leads.size !==
      expected.segments.reduce((count, { duty }) => count + conductorsFor(duty).length, 0) ||
    leads.size !== system.leads.length
  )
    throw new TypeError(
      'Installed AC leads must uniquely realize the bounded physical route inventory.',
    );
  const wires: Connection[] = [];
  const occupied = new Set<string>();
  const plans = system.points.map((state) => ({
    state,
    plan: planAcPoint(design, state, volts, inverter, charger, exact),
  }));
  const sourceFault =
    point.source === 'inverter'
      ? design.inverter_fault
      : point.source === 'shore' || point.source === 'generator'
        ? design.sources[point.source]?.fault
        : undefined;
  const isFaultPoint = point.source !== 'off';
  const maxFaultVoltage = Math.max(
    split ? split.line_to_line_v : design.voltage_v,
    design.sources.shore?.voltage_v.max ?? design.voltage_v,
    design.sources.generator?.voltage_v.max ?? design.voltage_v,
  );
  const lineDuty = new Map<string, number>();
  check(
    'receiving-voltage',
    compare(
      Math.min(
        design.voltage_v,
        design.sources.shore?.voltage_v.min ?? design.voltage_v,
        design.sources.generator?.voltage_v.min ?? design.voltage_v,
      ) > basis.maximum_drop_v,
    ),
    'The route drop premise must leave a positive minimum receiving voltage.',
  );
  const broadSections =
    adjusted?.fitted_ac && 'sections' in adjusted.fitted_ac
      ? (adjusted.fitted_ac.sections ?? [])
      : [];
  const drop = new Map<string, number>();
  const sectionImpedance = new Map<string, number>();
  const fittedLimits = new Map<string, CircuitLimit[]>();
  for (const segment of expected.segments) {
    const duty = segment.duty;
    const estimatedContinuous = Math.max(
      0,
      ...plans.flatMap(({ state, plan }) => {
        if (!plan) return [];
        const value = duties(system, plan, state);
        const receiving = value.voltage - basis.maximum_drop_v;
        if (receiving <= 0) return [];
        const factor = value.voltage / receiving;
        if (typeof duty !== 'string') return [value.branch(duty.branch) * factor];
        if (duty === 'service') return [value.service * factor];
        if (duty === 'external') return [value.total * factor];
        if (duty === 'charger') return [value.charger * factor];
        return [
          state.source === duty ? (duty === 'inverter' ? value.service : value.total) * factor : 0,
        ];
      }),
    );
    const impedance: number[] = [];
    const currentLimits: CircuitLimit[] = [];
    fittedLimits.set(segment.id, currentLimits);
    for (const conductor of conductorsFor(duty)) {
      const id = segment.id + '.' + conductor;
      const lead = leads.get(id);
      if (!lead) throw new TypeError('A fitted AC conductor is missing from the required run.');
      const route = context.topology.proposed_installation?.routes.find(
        ({ conductor_id }) => conductor_id === id,
      );
      const routeLength =
        route && project(route.assumption_id) && route.length.kind !== 'unestablished'
          ? route.length.one_way_m
          : segment.length;
      const continuous =
        split ||
        design.coordinated_inverters ||
        (assist &&
          (exactBroader ||
            (typeof duty === 'string' && ['external', 'shore', 'generator'].includes(duty))))
          ? (broadSections.find((row) => row.id === id)?.rms_current_upper_a ?? 0)
          : estimatedContinuous;
      const from = endpoint(segment.from.instance, segment.from.port, conductor);
      const to = endpoint(segment.to.instance, segment.to.port, conductor);
      const mapped =
        from &&
        to &&
        from === key(lead.from.endpoint_id, lead.from.point_id ?? '') &&
        to === key(lead.to.endpoint_id, lead.to.point_id ?? '') &&
        lead.conductor === conductor &&
        lead.from.conductor === acStockConductor(conductor) &&
        lead.to.conductor === acStockConductor(conductor) &&
        lead.leg.length_m === routeLength;
      const fit = [lead.from, lead.to].flatMap((term) => {
        const record = records.get(term.endpoint_id);
        const rating =
          record &&
          terminalRating(
            record,
            record.connection_points?.find((p) => p.id === term.point_id),
            basis.ambient_c,
          );
        if (conductor !== 'protective_earth')
          currentLimits.push({
            owner: term.endpoint_id + '/' + term.point_id,
            evidence_id: rating?.source_ref_ids.join(',') ?? 'unestablished',
            current_a: rating?.continuous_a ?? null,
            ...(rating?.service_transient ? { service_transient: rating.service_transient } : {}),
          });
        const {
          conductor_function: _function,
          fault_withstand: _fault,
          ...checks
        } = circuitTerminationChecks(
          lead.leg,
          term,
          rating,
          maxFaultVoltage,
          'ac',
          basis.ambient_c,
          undefined,
          conductor === 'protective_earth' ? 0 : continuous,
          context.currentTerminalRatings,
        );
        return Object.values(checks);
      });
      const thermal = lead.leg.thermal;
      const ampacity = correctedConductorAmpacity(lead.leg, project, basis.ambient_c);
      if (conductor !== 'protective_earth')
        currentLimits.push({
          owner: lead.id,
          evidence_id: thermal?.assumption_id ?? 'unestablished',
          current_a: thermal && project(thermal.assumption_id) ? (ampacity ?? null) : null,
          ...(thermal && project(thermal.assumption_id) && thermal.service_transient
            ? { service_transient: thermal.service_transient }
            : {}),
        });
      const carrying =
        thermal && ampacity !== undefined && project(thermal.assumption_id)
          ? thermal.ambient_c === basis.ambient_c &&
            ampacity >= (conductor === 'protective_earth' ? 0 : continuous)
          : undefined;
      check(
        'wire.' + id,
        statusOf([
          compare(!from || !to ? undefined : !!mapped && !occupied.has(from) && !occupied.has(to)),
          compare(carrying),
          compare(
            lead.leg.insulation_voltage_v === undefined
              ? undefined
              : lead.leg.insulation_voltage_v >= maxFaultVoltage,
          ),
          ...fit,
        ]),
        'Exact two-ended field terminations, occupancy, voltage and thermal duty apply to this conductor.',
        { lead, continuous_a: conductor === 'protective_earth' ? 0 : continuous },
      );
      if (mapped && from && to) {
        wires.push({ id, from, to });
        occupied.add(from);
        occupied.add(to);
      }
      if ((conductor === 'ac_line' || conductor === 'ac_line_2') && from)
        lineDuty.set(from, continuous);
      if (conductor !== 'protective_earth' && lead.leg.ac_impedance_ohm_per_m !== undefined)
        impedance.push(lead.leg.ac_impedance_ohm_per_m * lead.leg.length_m);
    }
    const selectedDuty = duties(system, plan, point);
    if (impedance.length === 2)
      sectionImpedance.set(
        segment.id,
        impedance.reduce((sum, value) => sum + value, 0),
      );
    // Proposed wire sizing uses the available charge envelope above. The
    // selected operating path uses the charger input actually dispatched.
    const chargeA = exact ? flow.charger_input_va / selectedDuty.voltage : selectedDuty.charger;
    const selectedAmps =
      typeof duty !== 'string'
        ? selectedDuty.branch(duty.branch)
        : duty === 'service'
          ? selectedDuty.service
          : duty === 'charger'
            ? chargeA
            : duty === 'external' || (point.source === duty && duty !== 'inverter')
              ? assist
                ? flow.external_input_a
                : selectedDuty.service + chargeA
              : point.source === 'inverter' && duty === 'inverter'
                ? selectedDuty.service
                : 0;
    const receiving = selectedDuty.voltage - basis.maximum_drop_v;
    if (impedance.length === 2 && receiving > 0)
      drop.set(
        segment.id,
        ((selectedAmps * selectedDuty.voltage) / receiving) *
          impedance.reduce((sum, value) => sum + value, 0),
      );
  }

  const bonds: Connection[] = [],
    contacts: Connection[] = [];
  const openedContacts: Connection[] = [];
  const protectors: {
    instance: string;
    pole: 'ac_line' | 'ac_line_2';
    contact: Connection;
    input: string;
    output: string;
  }[] = [];
  let contactsUnknown = false;
  const confirmedSwitches = new Set<string>();
  for (const { id, kind } of expected.roles) {
    const record = records.get(id)!;
    const profile = qualifiedAcProfile(record);
    const controls = record.switching?.controlled_relationship_ids ?? [];
    const configuration = record.switching?.configurations.find(
      (config) => config.id === profile?.mode_configurations?.[point.source],
    );
    const switched = ['selector', 'transfer', 'combined'].includes(kind);
    const isolated =
      !switched || (configuration && profile?.reverse_feed_isolation === 'confirmed');
    if (!profile || !isolated) contactsUnknown = true;
    if (isolated && switched) confirmedSwitches.add(id);
    const maximumDuty = Math.max(
      0,
      ...Array.from(lineDuty, ([terminal, current]) =>
        terminal.startsWith(id + '/') ? current : 0,
      ),
    );
    check(
      'carry.' + id,
      compare(profile ? profile.continuous.rms_a >= maximumDuty : undefined),
      'The equipment current limit must cover maximum feasible circuit duty across the installed operating inventory.',
      { maximum_continuous_a: maximumDuty },
    );
    if (switched)
      check(
        'switch.' + id,
        compare(isolated || undefined),
        'A static exact configuration and source isolation evidence are required.',
        { configuration: configuration?.id ?? null },
      );
    const physical = new Map(
      record.physical_connection_model?.terminals.map((t) => [t.point_id, t.conductor]),
    );
    const legTerm = (p: string | undefined) =>
      p && (split ? acPointConductor(record, p) : physical.get(p));
    for (const relationship of record.conductive_relationships ?? []) {
      const [first, second] = relationship.participants;
      if (
        !first ||
        !second ||
        relationship.participants.length !== 2 ||
        first.kind !== 'connection_point' ||
        second.kind !== 'connection_point'
      )
        continue;
      const a = legTerm(first.id),
        b = legTerm(second.id);
      if (
        !a ||
        !b ||
        !['ac_line', 'ac_line_2', 'ac_neutral', 'protective_earth'].includes(a) ||
        !['ac_line', 'ac_line_2', 'ac_neutral', 'protective_earth'].includes(b)
      )
        continue;
      const controlled = controls.includes(relationship.id);
      const bond = relationship.id === profile?.bond_relationship_id;
      const joinsEarth = [a, b].includes('protective_earth');
      const valid = bond ? [a, b].includes('ac_neutral') && joinsEarth : a === b;
      const neutralConsistent =
        !switched ||
        !['ac_neutral'].includes(a) ||
        bond ||
        (profile?.switched_neutral !== undefined && profile.switched_neutral === controlled);
      check(
        'contact.' + id + '.' + relationship.id,
        statusOf([
          compare(valid && (!controlled || !joinsEarth || bond)),
          compare(neutralConsistent),
        ]),
        'Static contact rows preserve conductor function. Switched PE is outside this installation model.',
      );
      if (!profile || !valid) continue;
      const contact = {
        id: key(id, relationship.id),
        from: key(id, first.id),
        to: key(id, second.id),
      };
      if (controlled && !configuration?.active_relationship_ids.includes(relationship.id)) {
        if (completeFaults && switched && isolated && neutralConsistent && !bond && !joinsEarth)
          openedContacts.push(contact);
        continue;
      }
      if (bond) bonds.push(contact);
      else contacts.push(contact);
      if (kind === 'protection' && (a === 'ac_line' || a === 'ac_line_2') && a === b) {
        const input = endpoint(id, 'input', a);
        const output = endpoint(id, 'output', a);
        if (
          input &&
          output &&
          [contact.from, contact.to].includes(input) &&
          [contact.from, contact.to].includes(output)
        )
          protectors.push({ instance: id, pole: a, contact, input, output });
      }
    }
  }
  const graph = wires.concat(contacts);
  const service = (conductor: FittedAcConductor) =>
    endpoint(flexible && !design.loads.length ? chargerId : 'ac.panel', 'input', conductor);
  const sourceEndpoints = [
    { mode: 'shore', id: 'ac.shore', port: 'source' },
    { mode: 'generator', id: 'ac.generator', port: 'source' },
    { mode: 'inverter', id: inverterId, port: 'output' },
  ] as const;
  const activeInventory = flexible
    ? sourceEndpoints.filter((entry) => records.has(entry.id))
    : sourceEndpoints;
  const source = activeInventory.find((entry) => entry.mode === point.source);
  const coordinatedSplit =
    practical && design.coordinated_inverters?.arrangement === 'opposed_split_phase';
  if (exact) {
    const supplemental = [...records].flatMap(([instance, record]) => {
      const profile = qualifiedAcProfile(record);
      const assigned = sourceEndpoints.find((entry) => entry.id === instance);
      const declared = assigned
        ? profile?.ports[assigned.port]
        : design.coordinated_inverters && instance === coordinatedInverterIds[1]
          ? profile?.ports.output
          : undefined;
      return (record.ports ?? []).flatMap((port) => {
        if (port.domain !== 'ac' || port.id === declared) return [];
        const potential = record.capabilities?.some(
          (cap) =>
            (cap.type === 'generation' || cap.type === 'inversion') &&
            (cap.port_ids?.includes(port.id) ||
              record.power_paths?.some(
                (path) => path.capability_id === cap.id && path.to_port === port.id,
              )),
        );
        return potential ? [{ instance, port: port.id }] : [];
      });
    });
    check(
      'source-inventory',
      supplemental.length ? 'unresolved' : 'satisfied',
      'Published supplying ports outside the bounded source inventory need their own isolation and fault proof.',
      { additional_ports: supplemental },
    );
  }
  const exactAssist =
    exactBroader && adjusted && 'power_assist' in adjusted
      ? adjusted.power_assist?.electrical_point
      : undefined;
  const exactSplitAssist =
    practical && adjusted && 'power_assist' in adjusted && adjusted.power_assist?.split_lines;
  const isExternal = point.source === 'shore' || point.source === 'generator';
  const bypassIsolation =
    practical && isExternal && split && !assist
      ? inverter?.split_phase?.passthrough?.inverter_isolation?.filter(
          (entry) =>
            entry.mode === point.source &&
            entry.configuration_id === inverter.mode_configurations?.[point.source] &&
            entry.inversion_path_id === inverter.inversion?.path_id &&
            entry.separation === 'physical_open_inverter_output',
        )
      : undefined;
  // The contained conversion source may be omitted from bypass fault duty
  // only where the exact installed configuration independently establishes
  // physical disconnection. Its output terminal and downstream routes
  // still retain the complete external-source fault obligations.
  // In bypass, the combined device's output is a conductive continuation
  // of the selected external feed, not an independent energizing port.
  const offTransition =
    completed && point.source === 'off' && point.automatic_fallback?.phase === 'interruption'
      ? design.transitions?.find(
          (row) =>
            row.id === point.automatic_fallback!.transition_id &&
            row.activation === 'automatic_on_source_loss',
        )
      : undefined;
  const offIsolation =
    offTransition &&
    project(offTransition.assumption_id) &&
    inverter?.transition_service?.filter(
      (row) =>
        row.activation === 'automatic_on_source_loss' &&
        row.from === offTransition.from &&
        row.to === offTransition.to &&
        row.automatic_control?.open_configuration === inverter.mode_configurations?.off &&
        row.automatic_control?.inversion_path_id === inverter.inversion?.path_id &&
        row.automatic_control?.inverter_separation === 'physical_open_inverter_output' &&
        inverterRecord?.switching?.configurations.some(
          (config) =>
            config.id === row.automatic_control!.open_configuration &&
            !config.active_relationship_ids.length,
        ),
    );
  const independentInputs = activeInventory.filter(
    (entry) =>
      !(
        arrangement === 'combined' &&
        point.source !== 'inverter' &&
        entry.mode === 'inverter' &&
        (!automaticFaults ||
          bypassIsolation?.length === 1 ||
          (offIsolation && offIsolation.length === 1) ||
          (assist &&
            isExternal &&
            (exactAssist || exactSplitAssist || flow.power_assist?.state === 'supplementing'))) &&
        (exact ? confirmedSwitches.has(inverterId) : !contactsUnknown)
      ),
  );
  const lineRoot = source && endpoint(source.id, source.port, 'ac_line');
  const neutralRoot = source && endpoint(source.id, source.port, 'ac_neutral');
  const line2Root =
    split && source
      ? endpoint(
          coordinatedSplit && source.mode === 'inverter' ? coordinatedInverterIds[1] : source.id,
          source.port,
          'ac_line_2',
        )
      : undefined;
  const line = reachable(lineRoot, graph);
  const line2 = reachable(line2Root, graph);
  const neutral = reachable(neutralRoot, graph);
  const earth = reachable(service('protective_earth'), graph);
  const energizingPorts = independentInputs.filter((entry) =>
    reachable(service('ac_line'), graph).has(endpoint(entry.id, entry.port, 'ac_line') ?? ''),
  );
  const sourceTerm = (feed: (typeof sourceEndpoints)[number], conductor: FittedAcConductor) =>
    endpoint(
      coordinatedSplit && feed.mode === 'inverter' && conductor === 'ac_line_2'
        ? coordinatedInverterIds[1]
        : feed.id,
      feed.port,
      conductor,
    );
  if (exact)
    for (const [index, left] of independentInputs.entries()) {
      const leftTerminal = sourceTerm(left, 'ac_line');
      const leftSecondary = split ? sourceTerm(left, 'ac_line_2') : undefined;
      const reachableLine = reachable(leftTerminal, graph);
      const reachableSecondary = reachable(leftSecondary, graph);
      for (const right of independentInputs.slice(index + 1)) {
        const rightTerminal = sourceTerm(right, 'ac_line');
        const secondary = split ? sourceTerm(right, 'ac_line_2') : undefined;
        const connected = [rightTerminal, secondary].some(
          (terminal) =>
            terminal && (reachableLine.has(terminal) || reachableSecondary.has(terminal)),
        );
        check(
          'isolation.' + left.mode + '.' + right.mode,
          compare(
            connected
              ? false
              : leftTerminal && rightTerminal && !contactsUnknown
                ? true
                : undefined,
          ),
          'Each independent source must be isolated from the other source terminals at this exact static configuration.',
          { left: leftTerminal ?? null, right: rightTerminal ?? null },
        );
      }
    }
  const expectedReach = (value: boolean) =>
    compare(value ? true : contactsUnknown ? undefined : false);
  check(
    'transfer',
    expectedReach(
      isFaultPoint
        ? energizingPorts.length === 1 &&
            energizingPorts[0]?.mode === point.source &&
            (!split ||
              (!line.has(line2Root ?? '') &&
                !neutral.has(lineRoot ?? '') &&
                !neutral.has(line2Root ?? '') &&
                !earth.has(lineRoot ?? '') &&
                !earth.has(line2Root ?? '') &&
                independentInputs.every(
                  (entry) =>
                    entry.mode === point.source ||
                    !reachable(service('ac_line_2'), graph).has(
                      sourceTerm(entry, 'ac_line_2') ?? '',
                    ),
                )))
        : energizingPorts.length === 0 ||
            (flexible &&
              point.available_sources !== undefined &&
              energizingPorts.every(
                (entry) =>
                  entry.mode !== 'inverter' && !point.available_sources!.includes(entry.mode),
              )),
    ),
    'The service line has one selected source and no static reverse feed to an inactive source.',
    { point, energizingPorts },
  );
  const failure = design.loads.some((load) => {
    const outlet = 'ac.outlet.' + load.id;
    if (split) {
      if (!isFaultPoint || !point.active_load_ids.includes(load.id)) return false;
      const relation = assignments?.[load.id];
      const isolated = { ac_line: line, ac_line_2: line2, ac_neutral: neutral };
      return (
        !relation ||
        splitSignals[relation].some(
          (signal) => !isolated[signal].has(endpoint(outlet, 'input', signal) ?? ''),
        )
      );
    }
    const lineTerm = endpoint(outlet, 'input', 'ac_line');
    const neutralTerm = endpoint(outlet, 'input', 'ac_neutral');
    return isFaultPoint && (!line.has(lineTerm ?? '') || !neutral.has(neutralTerm ?? ''));
  });
  check(
    'return',
    expectedReach(!failure),
    'Each branch has a distinct continuous line and normal-current neutral return in a powered state.',
  );
  const peTerminals = system.leads
    .filter((lead) => lead.conductor === 'protective_earth')
    .flatMap((lead) =>
      [lead.from, lead.to].map((term) => key(term.endpoint_id, term.point_id ?? '')),
    );
  check(
    'earth',
    expectedReach(peTerminals.every((term) => earth.has(term))),
    'Protective earth remains connected through all selected and inactive equipment independently of neutral.',
  );
  const activeBonds = bonds.filter(
    (bond) =>
      (neutral.has(bond.from) && earth.has(bond.to)) ||
      (neutral.has(bond.to) && earth.has(bond.from)),
  );
  const declaration = isExternal
    ? design.sources[point.source as 'shore' | 'generator']?.bonding
    : undefined;
  const sourceBond = source && records.get(source.id)?.ac_equipment?.bond_relationship_id;
  const sourceMatch = !isExternal
    ? true
    : declaration === undefined
      ? undefined
      : (declaration === 'bonded') === !!sourceBond;
  check(
    'bond',
    statusOf([
      compare(sourceMatch),
      compare(basis.external_grounding === 'within_declared_source_basis' || undefined),
      !isFaultPoint
        ? 'satisfied'
        : basis.bonding === 'unresolved'
          ? 'unresolved'
          : expectedReach(activeBonds.length === 1),
    ]),
    'The explicit project grounding premise requires exactly one reachable neutral-to-PE bond in each powered mode.',
    { declaration: declaration ?? null, active_bonds: activeBonds },
  );

  const sourceModel = source && records.get(source.id);
  const physicalSourceProfile = qualifiedAcProfile(sourceModel);
  const sourceRating =
    completed &&
    !isExternal &&
    point.source === 'inverter' &&
    fitted?.scheduled_event?.status === 'satisfied' &&
    adjusted?.fitted_ac.status === 'satisfied' &&
    'split_phase_transient' in adjusted.checks &&
    adjusted.checks.split_phase_transient === 'satisfied'
      ? physicalSourceProfile?.inversion?.timed
      : physicalSourceProfile?.continuous;
  const supplyNeed = isExternal
    ? { w: flow.external_input_w, va: flow.external_input_va, a: flow.external_input_a }
    : { w: plan.demand.real_w, va: plan.demand.apparent_va, a: plan.demand.rms_a };
  check(
    'source',
    !isFaultPoint || (design.coordinated_inverters && Boolean(flow.coordinated_inverters))
      ? 'satisfied'
      : compare(
          sourceRating
            ? supplyNeed.w <= sourceRating.real_w &&
                supplyNeed.va <= sourceRating.apparent_va &&
                supplyNeed.a <= sourceRating.rms_a
            : undefined,
        ),
    'The physical interface rating and independent external source premise each constrain the source.',
    supplyNeed,
  );
  if (!automaticFaults)
    check(
      'fault',
      !isFaultPoint
        ? 'satisfied'
        : compare((sourceFault && project(sourceFault.assumption_id)) || undefined),
      'Fault current and clearing at this source must have a source-specific installation premise.',
      { fault: sourceFault ?? null },
    );

  const feedVoltage = (mode: AcOperatingState['source']): AcElectricalRange | undefined => {
    if (mode === 'inverter') {
      const voltage_v = inverter?.inversion?.output_voltage_v;
      const frequency_hz = inverter?.inversion?.output_frequency_hz;
      return voltage_v && frequency_hz ? { voltage_v, frequency_hz } : undefined;
    }
    const external = (mode === 'shore' || mode === 'generator') && design.sources[mode];
    return external
      ? { voltage_v: external.voltage_v, frequency_hz: external.frequency_hz }
      : undefined;
  };
  const rangeAt = (
    mode: AcOperatingState['source'],
    root: string | undefined,
    terminal: string | undefined,
  ) => {
    const envelope = feedVoltage(mode);
    const path = envelope && traceRoute(root, terminal, graph);
    if (!envelope || !path) return;
    // The selected service graph owns the normal load and charger drop. An
    // isolated incoming source has no credited load, but retains its full
    // published source range and independent fault exposure.
    if (split)
      return terminal === root
        ? envelope
        : {
            voltage_v: {
              min: envelope.voltage_v.min - basis.maximum_drop_v,
              max: envelope.voltage_v.max + basis.maximum_drop_v,
            },
            frequency_hz: envelope.frequency_hz,
          };
    if (exactAssist && mode === point.source) {
      const [instance, point] = terminal!.split('/') as [string, string];
      const model = records.get(instance)?.physical_connection_model;
      const group = model?.groups.find(
        (candidate) => candidate.domain === 'ac' && candidate.terminal_ids.includes(point),
      );
      const peer = model?.terminals.find(
        (candidate) =>
          candidate.conductor === 'ac_neutral' && group?.terminal_ids.includes(candidate.point_id),
      );
      const returnPath = peer && traceRoute(neutralRoot, key(instance, peer.point_id), graph);
      if (!returnPath) return;
      const delta = [...path, ...returnPath].reduce(
        (sum, { id }) =>
          sum + (broadSections.find((section) => section.id === id)?.drop_upper_v ?? 0),
        0,
      );
      const volts = envelope.voltage_v.min - delta;
      return { voltage_v: { min: volts, max: volts }, frequency_hz: envelope.frequency_hz };
    }
    const sectionDrops =
      mode === point.source
        ? path
            .filter(({ id }) => leads.has(id))
            .map(({ id }) => drop.get(id.slice(0, -'.ac_line'.length)))
        : [];
    if (sectionDrops.some((value) => value === undefined)) return;
    const lower =
      envelope.voltage_v.min - sectionDrops.reduce<number>((sum, value) => sum + value!, 0);
    return {
      voltage_v: { min: lower, max: envelope.voltage_v.max },
      frequency_hz: envelope.frequency_hz,
    };
  };
  const exactFeeds = independentInputs.flatMap((entry) => {
    const mode = entry.mode;
    const external = mode === 'shore' || mode === 'generator';
    const inactive =
      external && point.available_sources !== undefined && !point.available_sources.includes(mode);
    const root = sourceTerm(entry, 'ac_line');
    const fault = mode === 'inverter' ? design.inverter_fault : design.sources[mode]?.fault;
    const state: AcFaultFeed['state'] = inactive
      ? 'unavailable'
      : flexible && external && point.available_sources === undefined
        ? 'potential'
        : point.source === mode || (external && point.available_sources?.includes(mode))
          ? 'available'
          : 'potential';
    return [{ ...entry, root, fault, state }];
  });
  if (exact)
    for (const feed of exactFeeds) {
      const { mode, root, fault, state } = feed;
      check(
        'availability.' + mode,
        compare(root !== undefined || undefined),
        'Availability is distinct from source selection. A connected unknown input is checked as a possible feed.',
        { state, selected: mode === point.source, terminal: root ?? null },
      );
      if (state === 'unavailable' && mode !== point.source) continue;
      const envelope = feedVoltage(mode);
      if (!automaticFaults)
        check(
          'fault.' + mode,
          statusOf([
            compare((fault && project(fault.assumption_id)) || undefined),
            compare(
              fault && envelope
                ? coversAcRange(fault.working_voltage_v, envelope.voltage_v)
                : undefined,
            ),
          ]),
          'The source-specific prospective fault premise must span its energized operating voltage range.',
          { envelope: envelope ?? null, fault: fault ?? null },
        );
      const secondaryRoot = split ? sourceTerm(feed, 'ac_line_2') : undefined;
      const externalPhase = mode === 'inverter' ? undefined : design.sources[mode]?.split_phase;
      const secondary =
        externalPhase?.connection === 'l1_only' ? [] : [...reachable(secondaryRoot, graph)];
      const primary = reachable(root, graph);
      const activeLine = new Set([...primary, ...secondary]);
      const origin = (terminal: string) => (primary.has(terminal) ? root : secondaryRoot);
      for (const terminal of activeLine) {
        const [instance, pointId] = terminal.split('/');
        const record = records.get(instance!);
        if (!record) continue;
        const profile = qualifiedAcProfile(record);
        const group = record.physical_connection_model?.groups.filter(
          (row) => row.domain === 'ac' && row.terminal_ids.includes(pointId!),
        );
        const port =
          group?.length === 1
            ? record.ports?.find((row) => row.id === group[0]!.port_id)
            : undefined;
        const actual = rangeAt(mode, origin(terminal), terminal);
        check(
          'envelope.' + mode + '.' + instance + '.' + pointId,
          statusOf([
            acOperatingRangeStatus(
              actual,
              profile?.voltage_v,
              profile?.frequency_hz,
              profile?.additional_conditions,
            ),
            acOperatingRangeStatus(actual, acRange(port?.voltage_v), acRange(port?.frequency_hz)),
          ]),
          'The complete applicable voltage and frequency interval reaches each exact fitted equipment port.',
          { port_id: port?.id ?? null, actual: actual ?? null },
        );
      }
      const neutralLineTwin = (terminal: string) => {
        if (activeLine.has(terminal)) return terminal;
        const [instance, pointId] = terminal.split('/');
        const model = records.get(instance!)?.physical_connection_model;
        const group = model?.groups.find(
          (row) => row.domain === 'ac' && row.terminal_ids.includes(pointId!),
        );
        const peer =
          group &&
          model?.terminals.find(
            (row) => group.terminal_ids.includes(row.point_id) && row.conductor === 'ac_line',
          )?.point_id;
        return peer ? key(instance!, peer) : undefined;
      };
      const activeNeutral = reachable(sourceTerm(feed, 'ac_neutral'), graph);
      for (const contact of contacts.filter(
        (row) =>
          (activeLine.has(row.from) && activeLine.has(row.to)) ||
          (activeNeutral.has(row.from) && activeNeutral.has(row.to)),
      )) {
        const [instance, id] = contact.id.split('/');
        const profile = qualifiedAcProfile(records.get(instance!));
        const rated = profile?.contact_operating_ranges?.[id!];
        const lineFrom = neutralLineTwin(contact.from);
        const lineTo = neutralLineTwin(contact.to);
        if (!lineFrom || !lineTo || !activeLine.has(lineFrom) || !activeLine.has(lineTo)) continue;
        const first = rangeAt(mode, origin(lineFrom), lineFrom);
        const last = rangeAt(mode, origin(lineTo), lineTo);
        const duty =
          split || assist
            ? (broadSections.find((section) => section.id === contact.id)?.rms_current_upper_a ?? 0)
            : Math.max(0, lineDuty.get(lineFrom) ?? 0, lineDuty.get(lineTo) ?? 0);
        const voltage = first &&
          last && {
            voltage_v: {
              min: Math.min(first.voltage_v.min, last.voltage_v.min),
              max: Math.max(first.voltage_v.max, last.voltage_v.max),
            },
            frequency_hz: first.frequency_hz,
          };
        const applicability = context.currentTerminalRatings
          ? acContactRatingAt(
              rated,
              voltage,
              project(basis.assumption_id) ? basis.ambient_c : undefined,
              profile,
            )
          : undefined;
        const limit = context.currentTerminalRatings
          ? applicability?.continuous_a
          : rated?.continuous_a;
        check(
          'contact-rating.' + mode + '.' + instance + '.' + id,
          statusOf([
            acOperatingRangeStatus(
              voltage,
              rated?.voltage_v,
              rated?.frequency_hz,
              rated?.additional_conditions,
            ),
            compare(limit === undefined ? undefined : duty <= limit),
          ]),
          'An energized contact retains its own rated voltage, frequency and carry envelope.',
          {
            actual: voltage ?? null,
            rated: rated ?? null,
            current_a: duty,
            ...(applicability
              ? {
                  current_applicability: applicability.continuous,
                  applicable_limit_a: limit ?? null,
                }
              : {}),
          },
        );
      }
      if (mode === point.source && isExternal) {
        const input = endpoint(chargerId, 'input', 'ac_line');
        const actual = rangeAt(mode, root, input);
        const charge = charger?.charging;
        const bypass = inverter?.passthrough;
        // The split-phase proof derives the charger's voltage across its
        // installed pair, including L2 or a two-line return.
        if (point.charge_enabled && !(practical && split))
          check(
            'path-rating.charge',
            acOperatingRangeStatus(actual, charge?.input_voltage_v, charge?.input_frequency_hz),
            'The exact charger path must span the fitted AC input point.',
          );
        if (arrangement === 'combined')
          check(
            'path-rating.bypass',
            acOperatingRangeStatus(actual, bypass?.input_voltage_v, bypass?.input_frequency_hz),
            'The exact bypass path must span the fitted AC input point.',
          );
      }
    }

  const splitFeed = (mode: AcOperatingState['source']) => {
    const external = mode === 'shore' || mode === 'generator' ? design.sources[mode] : undefined;
    const publication =
      mode === 'inverter'
        ? coordinatedSplit && split
          ? {
              connection: 'split_phase' as const,
              phase_angle_degrees: 180,
              line_to_line_v: { min: split.line_to_line_v, max: split.line_to_line_v },
            }
          : inverter?.split_phase?.supply
        : external?.split_phase;
    return {
      dual: publication?.connection === 'split_phase',
      single: publication?.connection === 'l1_only',
      phase_angle_degrees: publication?.phase_angle_degrees,
      line_to_line_v: publication?.line_to_line_v,
      line_2_fault:
        mode === 'inverter' && split ? split.inverter_line_2_fault : external?.line_2_fault,
      line_to_line_fault:
        mode === 'inverter' && split
          ? split.inverter_line_to_line_fault
          : external?.line_to_line_fault,
    };
  };
  const faultProtection = new Map<string, AcFaultProtection>();
  function evaluateFeedProtection(
    mode: AcOperatingState['source'],
    root: string | undefined,
    possibleLine: ReadonlySet<string>,
    fault: typeof sourceFault,
    pole: 'ac_line' | 'ac_line_2' = 'ac_line',
    outputStudy = false,
  ) {
    const feedCheck: typeof check = (id, status, reason, details, facts) =>
      check(
        exact
          ? id +
              '.' +
              mode +
              (split ? '.' + pole : '') +
              (outputStudy && (!split || practical) ? '.assist-output' : '')
          : id,
        status,
        reason,
        details,
        facts,
      );
    const protection = new Map<
      string,
      {
        clearing: number;
        maximum_s: number;
        continuous: number;
        application: import('./installed-circuit.js').InterruptingApplication;
      }
    >();
    const envelope = exact ? feedVoltage(mode) : undefined;
    const phase = split ? splitFeed(mode) : undefined;
    const lineToLine = phase?.line_to_line_fault;
    const matchingLineToLine =
      phase?.line_to_line_v &&
      lineToLine &&
      project(lineToLine.assumption_id) &&
      coversAcRange(lineToLine.working_voltage_v, phase.line_to_line_v)
        ? lineToLine
        : undefined;
    const matchingFault =
      fault &&
      project(fault.assumption_id) &&
      (!exact || (envelope && coversAcRange(fault.working_voltage_v, envelope.voltage_v)))
        ? fault
        : undefined;
    for (const role of expected.roles.filter((r) => r.kind === 'protection')) {
      const fitted = protectors.filter(
        ({ instance, pole: installedPole }) => instance === role.id && pole === installedPole,
      );
      const p = fitted.length === 1 ? fitted[0] : undefined;
      const record = records.get(role.id)!;
      const spec = record.circuit_protection;
      const from = p && (possibleLine.has(p.input) || (exact && possibleLine.has(p.output)));
      if (
        split &&
        !from &&
        [endpoint(role.id, 'input', pole), endpoint(role.id, 'output', pole)].some(
          (terminal) => terminal && possibleLine.has(terminal),
        )
      )
        feedCheck(
          'protection-contact.' + role.id,
          'blocked',
          'The energized line needs the exact applicable controlled protective contact.',
          { pole },
        );
      if (exact && !from) continue;
      const counterpart =
        phase?.dual && protectors.find((row) => row.instance === role.id && row.pole !== pole);
      const existingFeed = sourceEndpoints.find((feed) => feed.mode === mode);
      const otherRoot = counterpart && existingFeed && sourceTerm(existingFeed, counterpart.pole);
      const twoLive = !!(
        counterpart &&
        otherRoot &&
        reachable(otherRoot, graph).has(counterpart.input)
      );
      const commonTrip = record.ac_equipment?.split_phase?.common_trip;
      const joints =
        p && counterpart
          ? [p.contact.id, counterpart.contact.id].map((id) => id.slice(role.id.length + 1))
          : [];
      const matchedTrip =
        commonTrip &&
        joints.every((id) => commonTrip.includes(id)) &&
        new Set(commonTrip).size === 2;
      if (
        split &&
        typeof twoLive === 'boolean' &&
        role.id.startsWith('ac.branch-protection.') &&
        assignments?.[role.id.slice('ac.branch-protection.'.length)] === 'l1_l2' &&
        !twoLive
      )
        feedCheck(
          'two-pole.' + role.id,
          'blocked',
          'A line-to-line branch needs distinct protective contacts on both live poles.',
          { pole },
        );
      const reverse =
        p && possibleLine.has(p.output) && !reachable(root, graph, p.contact.id).has(p.input);
      const contactsEstablished =
        p &&
        record.protection?.instances.some(
          (row) =>
            (split || row.id === (spec?.kind === 'breaker' ? spec.protection_id : undefined)) &&
            row.function === 'overcurrent' &&
            row.application === 'external_circuit' &&
            row.target?.kind === 'conductive_relationship' &&
            key(role.id, row.target.id) === p.contact.id,
        );
      const rows =
        spec?.kind === 'breaker' && qualifiedAcProfile(record)
          ? spec.applications.filter(
              (rating) =>
                rating.domain === 'ac' &&
                rating.phases === 1 &&
                rating.use === 'primary' &&
                rating.frequency_hz &&
                coversAcRange(
                  rating.frequency_hz,
                  envelope?.frequency_hz ?? { min: design.frequency_hz, max: design.frequency_hz },
                ) &&
                (context.currentTerminalRatings || rating.rating_environment_basis
                  ? publishedProtectionEnvironment(
                      rating,
                      projectWitness(context, basis.assumption_id) ? basis.ambient_c : undefined,
                    ).status === 'applicable'
                  : rating.ambient_c &&
                    rating.ambient_c.min <= basis.ambient_c &&
                    rating.ambient_c.max >= basis.ambient_c &&
                    !rating.additional_conditions?.length) &&
                rating.source_ref_ids.length &&
                rating.source_ref_ids.every((id) =>
                  record.source_refs?.some((ref) => ref.id === id),
                ),
            )
          : [];
      const row = rows.length === 1 ? rows[0] : undefined;
      const clearing = row?.total_clearing;
      const lineToLineStatus = twoLive
        ? automaticFaults && !outputStudy
          ? compare(matchedTrip)
          : statusOf([
              compare(matchedTrip),
              compare(
                row && matchingLineToLine
                  ? row.working_voltage_v >= matchingLineToLine.working_voltage_v.max
                  : undefined,
              ),
              acFaultQualification(row?.interruption, matchingLineToLine),
              acFaultQualification(clearing, matchingLineToLine),
              compare(
                clearing && matchingLineToLine
                  ? clearing.maximum_s <= matchingLineToLine.maximum_clearing_s
                  : undefined,
              ),
            ])
        : 'satisfied';
      const applicable =
        p && row?.breaker
          ? row.breaker.poles_in_series === 1 &&
            row.breaker.line_port_id === record.ac_equipment?.ports.input &&
            row.working_voltage_v >=
              (exact
                ? Math.max(
                    envelope?.voltage_v.max ?? design.voltage_v,
                    (automaticFaults && !outputStudy ? undefined : fault?.working_voltage_v.max) ??
                      0,
                  )
                : maxFaultVoltage) &&
            (!reverse || row.breaker.direction === 'bidirectional')
          : undefined;
      feedCheck(
        'protection.' + role.id,
        statusOf([
          compare(contactsEstablished || undefined),
          compare(applicable),
          lineToLineStatus,
          ...(exact && from
            ? [
                compare(
                  spec?.kind === 'breaker'
                    ? spec.applications.some(
                        (entry) => entry.domain === 'ac' && entry.use === 'primary',
                      )
                    : undefined,
                ),
                compare(
                  envelope &&
                    spec?.kind === 'breaker' &&
                    spec.applications.some((entry) => entry.domain === 'ac' && entry.frequency_hz)
                    ? rows.length > 0
                    : undefined,
                ),
              ]
            : []),
          compare(p && row ? (lineDuty.get(p.output) ?? 0) <= row.continuous_a : undefined),
          from && !automaticFaults
            ? acFaultQualification(row?.interruption, matchingFault)
            : 'satisfied',
          from && !automaticFaults ? acFaultQualification(clearing, matchingFault) : 'satisfied',
          from && !automaticFaults
            ? compare(
                clearing && matchingFault
                  ? clearing.maximum_s <= matchingFault.maximum_clearing_s
                  : undefined,
              )
            : 'satisfied',
        ]),
        'Independent application, interruption and total-clearing evidence apply to each exact line contact reachable from the selected source.',
        {
          fault: matchingFault ?? null,
          application: row ?? null,
          ...(split
            ? {
                pole,
                common_trip: commonTrip ?? null,
                line_to_line_fault: twoLive ? (matchingLineToLine ?? null) : null,
              }
            : {}),
        },
      );
      if (automaticFaults && p && row && from && applicable && contactsEstablished)
        faultProtection.set([mode, p.contact.id, outputStudy].join('/'), {
          instance_id: role.id,
          contact_id: p.contact.id,
          application: row,
          common_trip: !!matchedTrip,
        });
      if (
        p &&
        row &&
        from &&
        applicable &&
        contactsEstablished &&
        lineToLineStatus === 'satisfied' &&
        clearing &&
        (automaticFaults ||
          (matchingFault &&
            clearing.maximum_s <= matchingFault.maximum_clearing_s &&
            acFaultQualification(row.interruption, matchingFault) === 'satisfied' &&
            acFaultQualification(clearing, matchingFault) === 'satisfied'))
      )
        protection.set(p.contact.id, {
          clearing: clearing.maximum_a2s,
          maximum_s: clearing.maximum_s,
          continuous: row.nominal_a ?? row.continuous_a,
          application: row,
        });
      if (
        !outputStudy &&
        (!exact || mode === point.source) &&
        role.id.startsWith('ac.branch-protection.') &&
        (!split || assignments?.[role.id.slice('ac.branch-protection.'.length)] !== 'l1_l2')
      ) {
        const profile = qualifiedAcProfile(record);
        const residual =
          pole === 'ac_line_2' ? profile?.split_phase?.line_2_residual : profile?.residual;
        check(
          'residual.' + role.id + (split ? '.' + pole : ''),
          exact
            ? (() => {
                const lineTerm = p && {
                  relationship_id: p.contact.id.slice(role.id.length + 1),
                  input_point_id: p.input.slice(role.id.length + 1),
                };
                const nInput = endpoint(role.id, 'input', 'ac_neutral');
                const nOutput = endpoint(role.id, 'output', 'ac_neutral');
                const pEarth = endpoint(role.id, 'input', 'protective_earth');
                const links = contacts.filter(
                  (edge) =>
                    [edge.from, edge.to].includes(nInput!) &&
                    [edge.from, edge.to].includes(nOutput!),
                );
                const isolatedNeutral =
                  nOutput && links.length === 1
                    ? reachable(nOutput, graph, links[0]!.id)
                    : undefined;
                const downstreamBond =
                  isolatedNeutral &&
                  bonds.some(
                    (bond) =>
                      (isolatedNeutral.has(bond.from) && earth.has(bond.to)) ||
                      (isolatedNeutral.has(bond.to) && earth.has(bond.from)),
                  );
                const nRange =
                  nInput && nOutput
                    ? {
                        point_id: nInput.slice(role.id.length + 1),
                        relationship_ids: links.map((edge) => edge.id.slice(role.id.length + 1)),
                        connected:
                          reachable(neutralRoot, graph).has(nInput) &&
                          reachable(neutralRoot, graph).has(nOutput) &&
                          isolatedNeutral?.has(nInput) === false &&
                          !downstreamBond &&
                          p !== undefined &&
                          !reachable(p.output, graph, p.contact.id).has(p.input),
                      }
                    : undefined;
                return acResidualStatus(
                  basis,
                  record,
                  profile && { ...profile, residual },
                  lineTerm,
                  nRange,
                  rangeAt(mode, root, p?.input),
                  p ? (lineDuty.get(p.output) ?? 0) : 0,
                  pEarth && nInput
                    ? earth.has(pEarth) && !reachable(nInput, graph).has(pEarth)
                    : undefined,
                  context.currentTerminalRatings || residual?.application?.continuous_conditions
                    ? { ambient_c: project(basis.assumption_id) ? basis.ambient_c : undefined }
                    : undefined,
                );
              })()
            : basis.branch_residual_protection === 'not_required'
              ? 'satisfied'
              : basis.branch_residual_protection === 'unresolved'
                ? 'unresolved'
                : compare(
                    residual &&
                      p &&
                      basis.residual_limit_ma !== undefined &&
                      residual.source_ref_ids.length > 0 &&
                      residual.source_ref_ids.every((id) =>
                        record.source_refs?.some((ref) => ref.id === id),
                      )
                      ? key(role.id, residual.relationship_id) === p.contact.id &&
                          residual.maximum_trip_current_ma <= basis.residual_limit_ma
                      : undefined,
                  ),
          'Residual-current protection is a separate function on the exact branch and requires its own applicable project premise and source evidence.',
          { residual: residual ?? null },
        );
      }
    }
    function evaluateCoverage() {
      for (const segment of expected.segments) {
        if (!conductorsFor(segment.duty).includes(pole)) continue;
        const terminal = endpoint(segment.from.instance, segment.from.port, pole);
        if (!terminal || !possibleLine.has(terminal)) continue;
        const upstream = protectors.filter(
          (p) =>
            (possibleLine.has(p.input) || (exact && possibleLine.has(p.output))) &&
            !reachable(root, graph, p.contact.id).has(terminal),
        );
        const limits = upstream.flatMap((p) => {
          const rated = protection.get(p.contact.id);
          return rated ? [rated] : [];
        });
        const exposure =
          segment.source_exposure && upstream.length === 0 && project(basis.assumption_id);
        if (automaticFaults) {
          // Fault energy is owned by the exact fault receipt. Preserve the
          // separate ceiling on the rated protected circuit with normal
          // service still below the protective device's nominal current.
          const ceilings = upstream.flatMap(({ contact }) => {
            const application = faultProtection.get(
              [mode, contact.id, outputStudy].join('/'),
            )?.application;
            return application ? [application.nominal_a ?? application.continuous_a] : [];
          });
          const ceiling = ceilings.length ? Math.min(...ceilings) : undefined;
          const status: PassportStatus = exposure
            ? 'satisfied'
            : !upstream.length
              ? 'blocked'
              : ceiling === undefined
                ? 'unresolved'
                : statusOf(
                    conductorsFor(segment.duty)
                      .filter((conductor) => conductor === pole || conductor === 'ac_neutral')
                      .flatMap((conductor) => {
                        const lead = leads.get(segment.id + '.' + conductor)!;
                        const ampacity = correctedConductorAmpacity(
                          lead.leg,
                          project,
                          basis.ambient_c,
                        );
                        return [
                          compare(ampacity === undefined ? undefined : ampacity >= ceiling),
                          ...[lead.from, lead.to].map((term) => {
                            const record = records.get(term.endpoint_id)!;
                            const rating = terminalRating(
                              record,
                              record.connection_points?.find(({ id }) => id === term.point_id),
                              basis.ambient_c,
                            );
                            return compare(
                              rating?.continuous_a === undefined
                                ? undefined
                                : rating.continuous_a >= ceiling,
                            );
                          }),
                        ];
                      }),
                  );
          feedCheck(
            'coverage.' + segment.id,
            status,
            'The exact fitted line and neutral must carry the applicable upstream protective current ceiling. Source-proximate fault exposure is separately reconstructed.',
            {
              source: mode,
              upstream: upstream.map(({ instance }) => instance),
              protective_current_ceiling_a: ceiling ?? null,
            },
          );
          continue;
        }
        const sourceProtection = exposure ? matchingFault?.upstream_protection : undefined;
        const dualExposure = !!(
          exposure &&
          phase?.dual &&
          conductorsFor(segment.duty).includes('ac_line') &&
          conductorsFor(segment.duty).includes('ac_line_2')
        );
        const llProtection = dualExposure ? matchingLineToLine?.upstream_protection : undefined;
        const letThrough = limits.length
          ? Math.min(...limits.map((row) => row.clearing))
          : sourceProtection && (!dualExposure || llProtection)
            ? Math.max(sourceProtection.maximum_a2s, llProtection?.maximum_a2s ?? 0)
            : undefined;
        const maximumTime = limits.length
          ? Math.min(...limits.map((row) => row.maximum_s))
          : sourceProtection && (!dualExposure || llProtection)
            ? Math.max(sourceProtection.maximum_clearing_s, llProtection?.maximum_clearing_s ?? 0)
            : undefined;
        const protectionCeiling = limits.length
          ? Math.min(...limits.map((row) => row.continuous))
          : 0;
        const withstand =
          letThrough === undefined || maximumTime === undefined
            ? 'unresolved'
            : statusOf(
                conductorsFor(segment.duty)
                  .filter(
                    (leg) => leg === pole || leg === 'ac_neutral' || leg === 'protective_earth',
                  )
                  .flatMap((conductor) => {
                    const lead = leads.get(segment.id + '.' + conductor)!;
                    const thermal = lead.leg.thermal;
                    const current = conductor === 'protective_earth' ? 0 : protectionCeiling;
                    const ampacity = correctedConductorAmpacity(lead.leg, project, basis.ambient_c);
                    return [
                      compare(
                        thermal && ampacity !== undefined
                          ? thermal.withstand_a2s >= letThrough &&
                              ampacity >= current &&
                              thermal.maximum_clearing_s >= maximumTime
                          : undefined,
                      ),
                      ...[lead.from, lead.to].flatMap((term) => {
                        const record = records.get(term.endpoint_id)!;
                        const rating = terminalRating(
                          record,
                          record.connection_points?.find((p) => p.id === term.point_id),
                          basis.ambient_c,
                        );
                        return [
                          compare(
                            rating?.withstand_a2s === undefined
                              ? undefined
                              : rating.withstand_a2s >= letThrough,
                          ),
                          compare(
                            rating?.continuous_a === undefined
                              ? undefined
                              : rating.continuous_a >= current,
                          ),
                        ];
                      }),
                    ];
                  }),
              );
        const result =
          upstream.length === 0 && !exposure
            ? 'blocked'
            : statusOf([
                compare(
                  exposure
                    ? sourceProtection && matchingFault
                      ? sourceProtection.maximum_clearing_s <= matchingFault.maximum_clearing_s &&
                        (!dualExposure ||
                          (llProtection &&
                            matchingLineToLine &&
                            llProtection.maximum_clearing_s <=
                              matchingLineToLine.maximum_clearing_s))
                      : undefined
                    : true,
                ),
                withstand,
              ]);
        feedCheck(
          'coverage.' + segment.id,
          result,
          'Each energized section needs a qualified upstream protective contact and fault withstand, or an explicit source-proximate exposure premise.',
          {
            source: mode,
            upstream: upstream.map((row) => row.instance),
            let_through_a2s: letThrough ?? null,
            maximum_clearing_s: maximumTime ?? null,
          },
        );
      }
    }
    return { protection, evaluateCoverage };
  }
  // The per-terminal envelope above is line-to-neutral. A live L-L route
  // additionally spans both exact physical points at every fitted port and
  // both conducting contacts. Their ordinary AC scope has its own publication.
  function checkLineToLineApplications(loadId: string, outlet = 'ac.outlet.' + loadId) {
    const routes = (['ac_line', 'ac_line_2'] as const).map((pole, index) =>
      traceRoute(index === 0 ? lineRoot : line2Root, endpoint(outlet, 'input', pole), graph),
    );
    if (routes.some((path) => !path?.length)) {
      check(
        'pair-path.' + loadId,
        expectedReach(false),
        'Both energized lines need a complete route to the fitted line-to-line branch.',
      );
      return;
    }
    const measured =
      adjusted?.fitted_ac &&
      'sections' in adjusted.fitted_ac &&
      adjusted.fitted_ac.status === 'satisfied';
    const phase = splitFeed(point.source);
    const hz = feedVoltage(point.source)?.frequency_hz;
    const drops = new Map(broadSections.map((section) => [section.id, section.drop_upper_v]));
    const activePorts = routes.map((path, index) => {
      const pole = index === 0 ? 'ac_line' : 'ac_line_2';
      const found = new Map<string, { instance: string; port: string; drop: number | undefined }>();
      const contactDrops = new Map<string, { before: string; after: string }>();
      let last = index === 0 ? lineRoot! : line2Root!;
      let drop: number | undefined = 0;
      const bind = (terminal: string) => {
        const [instance, point] = terminal.split('/') as [string, string];
        const equipment = qualifiedAcProfile(records.get(instance));
        const owned = Object.entries(equipment?.split_phase?.terminals ?? {}).filter(
          ([, points]) => points[pole] === point,
        );
        if (owned.length !== 1) return;
        const port = owned[0]![0];
        const id = key(instance, port);
        found.set(id, { instance, port, drop });
        return id;
      };
      let complete = bind(last) !== undefined;
      for (const edge of path!) {
        const from = bind(last);
        last = edge.from === last ? edge.to : edge.from;
        // An energized branch with no scheduled demand carries zero modeled
        // operating current on its otherwise unused sections.
        const contribution = drops.get(edge.id) ?? (measured ? 0 : undefined);
        drop = drop === undefined || contribution === undefined ? undefined : drop + contribution;
        const to = bind(last);
        complete = complete && from !== undefined && to !== undefined;
        if (from && to && !leads.has(edge.id))
          contactDrops.set(edge.id, { before: from, after: to });
      }
      return { found, contactDrops, complete };
    });
    const first = activePorts[0]!,
      second = activePorts[1]!;
    check(
      'pair-map.' + loadId,
      compare((first.complete && second.complete) || undefined),
      'Each section of the two-line path needs a unique independently identified operating port.',
    );
    const rangeForPair = (id: string) => {
      const a = first.found.get(id)?.drop,
        b = second.found.get(id)?.drop;
      return phase.line_to_line_v && hz && a !== undefined && b !== undefined
        ? {
            voltage_v: {
              min: phase.line_to_line_v.min - a - b,
              max: phase.line_to_line_v.max + a + b,
            },
            frequency_hz: hz,
          }
        : undefined;
    };
    const qualify = (
      applications:
        readonly import('./ac-design-contracts.js').AcPairOperatingApplication[] | undefined,
      range: AcElectricalRange | undefined,
    ): PassportStatus => {
      const ll = applications?.filter((row) => row.connection === 'l1_l2');
      return !ll
        ? 'unresolved'
        : !ll.length
          ? 'blocked'
          : ll.some(
                (row) =>
                  acOperatingRangeStatus(range, row.voltage_v, row.frequency_hz) === 'satisfied',
              )
            ? 'satisfied'
            : range &&
                ll.every(
                  (row) =>
                    row.voltage_v.min > range.voltage_v.max ||
                    row.voltage_v.max < range.voltage_v.min ||
                    row.frequency_hz.min > range.frequency_hz.max ||
                    row.frequency_hz.max < range.frequency_hz.min,
                )
              ? 'blocked'
              : 'unresolved';
    };
    const beforeWindingPair = (id: string) =>
      coordinatedSplit &&
      (id.startsWith('ac.inverter/') ||
        id.startsWith('ac.inverter.secondary/') ||
        id.startsWith('ac.inverter-protection/') ||
        id.startsWith('ac.inverter.secondary-protection/') ||
        id.startsWith('ac.coordination-panel/branch.'));
    for (const id of new Set([...first.found.keys(), ...second.found.keys()])) {
      if (beforeWindingPair(id) && (!first.found.has(id) || !second.found.has(id))) continue;
      const row = first.found.get(id) ?? second.found.get(id)!;
      const profile = qualifiedAcProfile(records.get(row.instance))?.split_phase;
      const actual = rangeForPair(id);
      check(
        'pair-port.' + loadId + '.' + id,
        qualify(profile?.port_operating_applications?.[row.port], actual),
        'The independently published ordinary operating application must cover the voltage between the two fitted line terminals.',
        {
          actual: actual ?? null,
          applications: profile?.port_operating_applications?.[row.port] ?? null,
        },
      );
    }
    for (const [relationship, { before, after }] of [
      ...first.contactDrops,
      ...second.contactDrops,
    ]) {
      if (
        (beforeWindingPair(before) || beforeWindingPair(after)) &&
        (!rangeForPair(before) || !rangeForPair(after))
      )
        continue;
      const [instance, id] = relationship.split('/') as [string, string];
      const applications = qualifiedAcProfile(records.get(instance))?.split_phase
        ?.contact_operating_applications?.[id];
      const a = rangeForPair(before),
        b = rangeForPair(after);
      const actual = a &&
        b && {
          voltage_v: {
            min: Math.min(a.voltage_v.min, b.voltage_v.min),
            max: Math.max(a.voltage_v.max, b.voltage_v.max),
          },
          frequency_hz: a.frequency_hz,
        };
      check(
        'pair-contact.' + loadId + '.' + relationship,
        qualify(applications, actual),
        'Each exact conducting contact must have ordinary operating authority for its energized line pair.',
        { actual: actual ?? null, applications: applications ?? null },
      );
    }
  }

  const selectedFeed = evaluateFeedProtection(point.source, lineRoot, line, sourceFault);
  const circuitScopes = design.standards_circuits ?? [];
  for (const binding of circuitScopes) {
    const plan = request.requirements.standards_plan;
    const scope = plan?.circuits.find(({ id }) => id === binding.circuit_id);
    const matched = protectors.filter(
      ({ instance, pole }) => instance === binding.protection_instance_id && pole === 'ac_line',
    );
    const cut = matched.length === 1 ? matched[0] : undefined;
    const role = cut && expected.roles.find(({ id }) => id === cut.instance);
    const branch = role?.id.startsWith('ac.branch-protection.');
    const physicalScope = branch
      ? 'branch'
      : role?.id === 'ac.shore-protection'
        ? 'shore'
        : role?.id === 'ac.generator-protection'
          ? 'generator_output'
          : 'feeder';
    const routeToPanel = traceRoute(lineRoot, service('ac_line'), graph);
    const branchRoute = (id: string) =>
      traceRoute(lineRoot, endpoint('ac.outlet.' + id, 'input', 'ac_line'), graph);
    const connected = cut
      ? design.loads.flatMap((load) => {
          const route = branchRoute(load.id);
          const index = route?.findIndex(({ id }) => id === cut.contact.id) ?? -1;
          return route && index >= 0 ? [{ load, route, index }] : [];
        })
      : [];
    const placementRoute = traceRoute(lineRoot, cut?.input, graph);
    const placementLead = placementRoute && leads.get(placementRoute.at(-1)?.id ?? '');
    const sourceRange = feedVoltage(point.source);
    const receivingV = sourceRange && sourceRange.voltage_v.min - basis.maximum_drop_v;
    const applicable = !!(
      exact &&
      !split &&
      !assist &&
      !design.coordinated_inverters &&
      cut &&
      role?.kind === 'protection' &&
      scope?.domain === 'ac' &&
      scope.scope === binding.scope &&
      (binding.scope === physicalScope || (!branch && binding.scope === 'feeder')) &&
      (branch || routeToPanel?.some(({ id }) => id === cut.contact.id)) &&
      (scope.phases === undefined || scope.phases === 1) &&
      (scope.nominal_voltage_v === undefined || scope.nominal_voltage_v === design.voltage_v) &&
      (scope.frequency_hz === undefined || scope.frequency_hz === design.frequency_hz) &&
      (scope.ambient_c === undefined || scope.ambient_c === basis.ambient_c)
    );
    const app =
      cut &&
      (selectedFeed.protection.get(cut.contact.id)?.application ??
        faultProtection.get([point.source, cut.contact.id, false].join('/'))?.application);
    // Stop at each next protective boundary so that a smaller qualified
    // branch conductor cannot become the feeder's continuous or device ceiling.
    const downstream = new Set(
      connected.flatMap(({ route, index }) => {
        const ids: string[] = [];
        for (const { id } of route.slice(index + 1)) {
          if (protectors.some(({ contact }) => contact.id === id)) break;
          if (leads.has(id)) ids.push(id.replace(/\.ac_line$/, ''));
        }
        return ids;
      }),
    );
    const limits = [...downstream].flatMap((id) => fittedLimits.get(id) ?? []);
    const conductors = limits.filter(({ owner }) => leads.has(owner));
    const terminals = limits.filter(({ owner }) => !leads.has(owner));
    const minimum = (rows: readonly CircuitLimit[]) =>
      rows.length && rows.every((row) => row.current_a !== null)
        ? Math.min(...rows.map(({ current_a }) => current_a!))
        : null;
    const demand =
      receivingV &&
      receivingV > 0 &&
      connected.length &&
      (branch || !design.conversion?.charger) &&
      connected.every(({ load }) => load.power_factor !== undefined && load.power_factor > 0)
        ? connected.map(({ load }) => ({
            current_a: load.running_w / (load.power_factor! * receivingV),
            duty: 'unknown' as const,
          }))
        : null;
    const sizing =
      applicable && plan && scope
        ? evaluateStandardsSizing(
            plan,
            {
              circuit: {
                ...scope,
                nominal_voltage_v: design.voltage_v,
                phases: 1,
                frequency_hz: design.frequency_hz,
                ambient_c: basis.ambient_c,
              },
              cases: demand ? [{ id: 'connected-ac-envelope', loads: demand }] : null,
              corrected_ampacity_a: minimum(conductors),
              protected_ceiling_a: minimum(limits),
              selected_ocpd_a: app?.continuous_a ?? null,
              selected_nominal_ocpd_a: app?.nominal_a ?? null,
              selected_ocpd_voltage_v: app?.working_voltage_v ?? null,
              ...(placementLead ? { measured_takeoff_length_m: placementLead.leg.length_m } : {}),
              terminal_limits_a: terminals.map(({ current_a }) => current_a),
              terminal_applicability: terminals.length ? 'applicable' : 'unresolved',
            },
            project,
            undefined,
            context.projectPolicyAuthority,
          )
        : undefined;
    decide(
      'installed-ac:standards:' + binding.circuit_id,
      sizing?.status ?? 'unresolved',
      'installed_ac_standards_policy',
      'The exact fitted cut and its protected line and neutral segments establish scope for selected standards sizing.',
      {
        binding,
        mode: point.source,
        contact_id: cut?.contact.id ?? null,
        protected_segments: [...downstream],
        scope_matches: applicable,
      },
      [],
      [basis.assumption_id],
      sizing,
    );
  }
  if (split) {
    const phase = splitFeed(point.source);
    if (phase.dual)
      evaluateFeedProtection(
        point.source,
        line2Root,
        line2,
        phase.line_2_fault,
        'ac_line_2',
      ).evaluateCoverage();
    if (exactBroader && !plan.standby && phase.dual)
      for (const { id } of design.loads)
        if (assignments?.[id] === 'l1_l2') checkLineToLineApplications(id);
    if (
      practical &&
      isExternal &&
      phase.dual &&
      !plan.standby &&
      system.charger_assignment === 'l1_l2'
    )
      checkLineToLineApplications('charger-input', chargerId);
    for (const id of point.active_load_ids.filter((id) => assignments?.[id] === 'l1_l2')) {
      const role = 'ac.branch-protection.' + id;
      const record = records.get(role)!;
      const profile = qualifiedAcProfile(record);
      const residual = profile?.split_phase?.residual;
      const trip = basis.residual_trip;
      const ports = protectors.filter((row) => row.instance === role);
      const identities = ports.flatMap(({ input, contact }) => [
        { point: input.slice(role.length + 1), contact: contact.id.slice(role.length + 1) },
      ]);
      const protectiveEarth = endpoint(role, 'input', 'protective_earth');
      const exactSensing =
        residual &&
        ports.length === 2 &&
        residual.sensing === 'differential_two_lines' &&
        residual.conductor_points.length === 2 &&
        residual.relationship_ids.length === 2 &&
        identities.every(
          ({ point, contact }) =>
            residual.conductor_points.includes(point) &&
            residual.relationship_ids.includes(contact),
        ) &&
        ports.every(
          ({ input, output, contact }) => !reachable(output, graph, contact.id).has(input),
        );
      const frequency = feedVoltage(point.source)?.frequency_hz;
      const operating =
        phase.line_to_line_v && frequency
          ? { voltage_v: phase.line_to_line_v, frequency_hz: frequency }
          : undefined;
      const rangeStatus = acOperatingRangeStatus(
        operating,
        residual?.voltage_v,
        residual?.frequency_hz,
      );
      const carryScope =
        (context.currentTerminalRatings || residual?.continuous_conditions) && residual
          ? publishedAmbientApplicability(
              [profile, residual.continuous_conditions],
              project(basis.assumption_id) ? basis.ambient_c : undefined,
              false,
            )
          : undefined;
      check(
        'residual.' + role,
        basis.branch_residual_protection === 'not_required'
          ? 'satisfied'
          : basis.branch_residual_protection === 'unresolved'
            ? 'unresolved'
            : statusOf([
                compare(residual ? exactSensing : undefined),
                compare(
                  protectiveEarth
                    ? earth.has(protectiveEarth) &&
                        !line.has(protectiveEarth) &&
                        !line2.has(protectiveEarth)
                    : undefined,
                ),
                rangeStatus,
                compare(
                  residual && basis.residual_limit_ma !== undefined
                    ? residual.maximum_trip_current_ma <= basis.residual_limit_ma
                    : undefined,
                ),
                compare(
                  residual && trip
                    ? residual.test_waveform === trip.waveform &&
                        coversAcRange(residual.test_current_ma, trip.test_current_ma) &&
                        residual.maximum_trip_s <= trip.maximum_trip_s
                    : undefined,
                ),
                compare(
                  residual &&
                    (!carryScope ||
                      (rangeStatus === 'satisfied' && carryScope.status === 'applicable'))
                    ? ports.every(
                        ({ output }) => (lineDuty.get(output) ?? 0) <= residual.continuous_a,
                      )
                    : undefined,
                ),
              ]),
        'Residual-current sensing covers the actual two live conductors without borrowing a neutral or PE path.',
        automaticFaults
          ? {
              residual: residual ?? null,
              ...(carryScope ? { carry_applicability: carryScope } : {}),
            }
          : { residual },
      );
    }
  }
  const assistActive =
    assist && (flow.power_assist?.state === 'supplementing' || exactAssist || exactSplitAssist);
  function evaluateIndependentProtection() {
    if (exact)
      for (const feed of exactFeeds) {
        if (feed.mode !== point.source && feed.state !== 'unavailable') {
          if (split && splitFeed(feed.mode).dual) {
            const root = sourceTerm(feed, 'ac_line_2');
            evaluateFeedProtection(
              feed.mode,
              root,
              reachable(root, graph),
              splitFeed(feed.mode).line_2_fault,
              'ac_line_2',
            ).evaluateCoverage();
          }
          evaluateFeedProtection(
            feed.mode,
            feed.root,
            reachable(feed.root, graph),
            feed.fault,
          ).evaluateCoverage();
        }
      }
  }
  if (automaticFaults) evaluateIndependentProtection();
  const faultPort = (
    instance_id: string,
    port_role: string,
    poles: readonly FittedAcConductor[],
  ) => ({
    instance_id,
    port_role,
    ...(completeFaults ? { expected_conductors: poles } : {}),
    points: Object.fromEntries(
      poles.flatMap((pole) => {
        const terminal = endpoint(instance_id, port_role, pole);
        return terminal ? [[pole, terminal]] : [];
      }),
    ),
  });
  const faultPoles: readonly FittedAcConductor[] = [
    'ac_line',
    'ac_line_2',
    'ac_neutral',
    'protective_earth',
  ];
  const faultPorts = new Map<string, ReturnType<typeof faultPort>>();
  if (automaticFaults)
    for (const segment of expected.segments)
      for (const end of [segment.from, segment.to]) {
        const port = faultPort(end.instance, end.port, conductorsFor(segment.duty));
        const id = key(end.instance, end.port);
        const prior = faultPorts.get(id);
        faultPorts.set(
          id,
          prior
            ? {
                ...port,
                points: { ...prior.points, ...port.points },
                ...(completeFaults
                  ? {
                      expected_conductors: [
                        ...new Set([
                          ...(prior.expected_conductors ?? []),
                          ...(port.expected_conductors ?? []),
                        ]),
                      ],
                    }
                  : {}),
              }
            : port,
        );
      }
  const asFaultFeed = (
    entry: {
      mode: (typeof sourceEndpoints)[number]['mode'];
      id: string;
      port: 'output' | 'source';
    },
    state: AcFaultFeed['state'],
  ): AcFaultFeed => {
    const member =
      completed && entry.id === coordinatedInverterIds[1]
        ? qualifiedAcProfile(records.get(entry.id))?.inversion
        : undefined;
    const { voltage_v, frequency_hz } = member
      ? { voltage_v: member.output_voltage_v, frequency_hz: member.output_frequency_hz }
      : (feedVoltage(entry.mode) ?? {});
    const phase = splitFeed(entry.mode);
    const primary = faultPort(
      entry.id,
      entry.port,
      phase.dual || (completeFaults && split && !phase.single)
        ? faultPoles
        : faultPoles.filter((pole) => pole !== 'ac_line_2'),
    );
    const peerRecord =
      coordinatedSplit && entry.mode === 'inverter' && records.get(coordinatedInverterIds[1]);
    if (peerRecord && design.coordinated_inverters) {
      const peerPort = faultPort(coordinatedInverterIds[1], 'output', [
        'ac_line_2',
        'ac_neutral',
        'protective_earth',
      ]);
      const peerProfile = qualifiedAcProfile(peerRecord);
      return {
        ...primary,
        points: { ...primary.points, ac_line_2: peerPort.points.ac_line_2 },
        mode: entry.mode,
        component_id: records.get(entry.id)!.id,
        port_id: qualifiedAcProfile(records.get(entry.id))?.ports[entry.port],
        state,
        voltage_v,
        frequency_hz,
        line_to_line_v: phase.line_to_line_v,
        supports_second_line: true,
        coordinated_peer: {
          configuration_id: design.coordinated_inverters.configuration_id,
          primary_firmware_id: design.coordinated_inverters.primary.firmware_id,
          secondary_firmware_id: design.coordinated_inverters.secondary.firmware_id,
          communication_component_id: design.coordinated_inverters.communication_component_id,
          feed: {
            ...peerPort,
            mode: entry.mode,
            component_id: peerRecord.id,
            port_id: peerProfile?.ports.output,
            state,
            voltage_v: peerProfile?.inversion?.output_voltage_v,
            frequency_hz: peerProfile?.inversion?.output_frequency_hz,
            supports_second_line: true,
          },
        },
      };
    }
    return {
      ...faultPort(
        entry.id,
        entry.port,
        phase.dual || (completeFaults && split && !phase.single)
          ? faultPoles
          : faultPoles.filter((pole) => pole !== 'ac_line_2'),
      ),
      mode: entry.mode,
      component_id: records.get(entry.id)!.id,
      port_id: qualifiedAcProfile(records.get(entry.id))?.ports[entry.port],
      state,
      voltage_v,
      frequency_hz,
      line_to_line_v: phase.dual ? phase.line_to_line_v : undefined,
      ...(completeFaults ? { supports_second_line: !!split && !phase.single } : {}),
    };
  };
  let automatic: ReturnType<typeof evaluateInstalledAcFaults> | undefined;
  const fittedFaults = system.automatic_faults;
  const runAutomatic = (joint?: Parameters<typeof evaluateInstalledAcFaults>[0]['assist']) => {
    if (!automaticFaults || !fittedFaults || automatic) return;
    automatic = evaluateInstalledAcFaults({
      basis: fittedFaults.basis,
      graph,
      bonds,
      ports: [...faultPorts.values()],
      feeds: exactFeeds.map((feed) => asFaultFeed(feed, feed.state)),
      leads,
      records,
      ...(context.currentTerminalRatings ? { terminal_rating: terminalRating } : {}),
      protective_contacts: new Set(protectors.map(({ contact }) => contact.id)),
      selectivity: design.protection_selectivity,
      protection: (mode, id, combined) => faultProtection.get([mode, id, combined].join('/')),
      line_pair: (mode) => {
        const angle = splitFeed(mode).phase_angle_degrees;
        return compare(angle === undefined ? undefined : angle === 180);
      },
      project,
      route: traceRoute,
      frequency_hz: design.frequency_hz,
      ambient_c: basis.ambient_c,
      ...(completeFaults
        ? {
            active_mode: point.source,
            open_contacts: !contactsUnknown && wires.length === leads.size ? openedContacts : [],
          }
        : {}),
      ...(qualifiedParallel &&
      point.source === 'inverter' &&
      design.coordinated_inverters &&
      system.coordination_link &&
      project(design.coordinated_inverters.assumption_id) &&
      records.has(coordinatedInverterIds[1])
        ? {
            parallel: {
              configuration: design.coordinated_inverters,
              link: system.coordination_link,
              primary_id: inverterId,
              peer: asFaultFeed(
                { mode: 'inverter', id: coordinatedInverterIds[1], port: 'output' },
                'available',
              ),
            },
          }
        : {}),
      assist: joint,
    });
  };
  if (assistActive) {
    const output = endpoint(inverterId, 'output', 'ac_line');
    const input = endpoint(inverterId, 'input', 'ac_line');
    const cut = contacts.filter(
      (contact) =>
        [contact.from, contact.to].includes(output!) && [contact.from, contact.to].includes(input!),
    );
    const downstream = cut.length === 1 ? reachable(output, graph, cut[0]!.id) : new Set<string>();
    const outputL2 = practical && split ? endpoint(inverterId, 'output', 'ac_line_2') : undefined;
    const inputL2 = practical && split ? endpoint(inverterId, 'input', 'ac_line_2') : undefined;
    const cutL2 =
      inputL2 && outputL2
        ? contacts.filter(
            (contact) =>
              [contact.from, contact.to].includes(outputL2) &&
              [contact.from, contact.to].includes(inputL2),
          )
        : [];
    if (automaticFaults && outputL2 && cutL2.length === 1)
      evaluateFeedProtection(
        point.source,
        outputL2,
        reachable(outputL2, graph, cutL2[0]!.id),
        undefined,
        'ac_line_2',
        true,
      ).evaluateCoverage();
    if (automaticFaults)
      evaluateFeedProtection(
        point.source,
        output,
        downstream,
        undefined,
        'ac_line',
        true,
      ).evaluateCoverage();
    if (exactBroader) {
      const publication = inverter?.power_assist?.input_fault_isolation;
      const neutralIn = endpoint(inverterId, 'input', 'ac_neutral');
      const neutralOut = endpoint(inverterId, 'output', 'ac_neutral');
      const neutralCut = contacts.filter(
        (contact) =>
          [contact.from, contact.to].includes(neutralIn!) &&
          [contact.from, contact.to].includes(neutralOut!),
      );
      const envelope = feedVoltage(point.source);
      const supplemental = sourceEndpoints.find(
        (entry) => entry.mode === 'inverter' && records.has(entry.id),
      );
      if (
        automaticFaults &&
        supplemental &&
        (point.source === 'shore' || point.source === 'generator')
      )
        runAutomatic({
          input: faultPort(inverterId, 'input', faultPoles),
          output: faultPort(inverterId, 'output', faultPoles),
          bypass: [...cut, ...cutL2, ...neutralCut],
          ...(practical && split ? { bypass_poles: 3 as const } : {}),
          supplemental: asFaultFeed(supplemental, 'available'),
          external_mode: point.source,
          ...(completeFaults ? { blocking_publication: publication } : {}),
        });
      const auto = automatic as ReturnType<typeof evaluateInstalledAcFaults> | undefined;
      const blocking =
        completeFaults && publication ? qualifyAcAssistBlocking(publication, auto) : undefined;
      const explicit =
        sourceFault &&
        assist.combined_fault &&
        project(sourceFault.assumption_id) &&
        project(assist.combined_fault.assumption_id);
      const ids = [...cut, ...cutL2, ...neutralCut].map(({ id }) =>
        id.slice(inverterId.length + 1),
      );
      check(
        'assist-input-fault-isolation',
        !publication
          ? 'unresolved'
          : statusOf([
              compare(
                publication.response === 'blocks_output_fault_current_at_input' &&
                  publication.bypass_path_id === inverter?.passthrough?.path_id &&
                  cut.length === 1 &&
                  neutralCut.length === 1 &&
                  new Set(publication.relationship_ids).size === (practical && split ? 3 : 2) &&
                  (!(practical && split) ||
                    !!(
                      inputL2 &&
                      outputL2 &&
                      cutL2.length === 1 &&
                      !reachable(outputL2, graph, cutL2[0]!.id).has(inputL2)
                    )) &&
                  ids.every((id) => publication.relationship_ids.includes(id)),
              ),
              compare(
                neutralIn && neutralOut && neutralCut.length === 1
                  ? !reachable(neutralOut, graph, neutralCut[0]!.id).has(neutralIn)
                  : undefined,
              ),
              ...(completeFaults
                ? [
                    blocking?.status ?? 'unresolved',
                    compare(!contactsUnknown || undefined),
                    compare(
                      input && output && cut.length === 1
                        ? !reachable(output, graph, cut[0]!.id).has(input)
                        : undefined,
                    ),
                  ]
                : [
                    compare(
                      automaticFaults
                        ? auto?.combined_fault && auto.input_faults.length && envelope
                          ? coversAcRange(publication.frequency_hz, envelope.frequency_hz) &&
                            acFaultBandContains(
                              publication.voltage_v,
                              auto.combined_fault.working_voltage_v,
                            ) &&
                            acFaultBandContains(
                              publication.output_prospective_a,
                              auto.combined_fault.prospective_a,
                            ) &&
                            publication.maximum_clearing_s >=
                              auto.combined_fault.maximum_clearing_s &&
                            auto.input_faults.every(
                              (fault) =>
                                acFaultBandContains(
                                  publication.voltage_v,
                                  fault.working_voltage_v,
                                ) &&
                                acFaultBandContains(
                                  publication.input_prospective_a,
                                  fault.prospective_a,
                                ) &&
                                publication.maximum_clearing_s >= fault.maximum_clearing_s,
                            )
                          : undefined
                        : explicit && envelope && sourceFault && assist.combined_fault
                          ? coversAcRange(publication.voltage_v, sourceFault.working_voltage_v) &&
                            coversAcRange(
                              publication.voltage_v,
                              assist.combined_fault.working_voltage_v,
                            ) &&
                            coversAcRange(publication.frequency_hz, envelope.frequency_hz) &&
                            coversAcRange(
                              publication.input_prospective_a,
                              sourceFault.prospective_a,
                            ) &&
                            coversAcRange(
                              publication.output_prospective_a,
                              assist.combined_fault.prospective_a,
                            ) &&
                            publication.maximum_clearing_s >=
                              Math.max(
                                sourceFault.maximum_clearing_s,
                                assist.combined_fault.maximum_clearing_s,
                              )
                          : undefined,
                    ),
                  ]),
            ]),
        'Synchronized operation requires independently established fault-current blocking on the exact line and return bypass contacts within both applicable fault studies.',
        {
          publication: publication ?? null,
          contact_ids: ids,
          ...(completeFaults
            ? {
                effective_input_faults: blocking?.requirements ?? auto?.input_requirements ?? [],
                output_blocking_status: blocking?.output_status ?? 'unresolved',
              }
            : {}),
          input_fault: sourceFault ?? null,
          output_fault: automaticFaults
            ? (auto?.combined_fault ?? null)
            : (assist.combined_fault ?? null),
        },
      );
    }
    if (!automaticFaults)
      check(
        'assist-output-fault',
        statusOf([
          compare(
            (assist.combined_fault && project(assist.combined_fault.assumption_id)) || undefined,
          ),
          compare(downstream.size > 0 && (input ? !downstream.has(input) : false)),
        ]),
        'Supplemental operation needs an independent combined fault study on the exact protected output side.',
      );
    if (!automaticFaults)
      evaluateFeedProtection(
        point.source,
        output,
        downstream,
        assist.combined_fault,
        'ac_line',
        true,
      ).evaluateCoverage();
  }
  const { protection } = selectedFeed;
  if (!automaticFaults) evaluateIndependentProtection();
  if (automaticFaults) {
    if (!assistActive) runAutomatic();
    const result = automatic as ReturnType<typeof evaluateInstalledAcFaults> | undefined;
    const receipt = result ? portableAcFaultReceipt(result.receipt) : null;
    const digest = result && passportDigest(receipt);
    check(
      'automatic-faults',
      !fittedFaults || !result
        ? 'unresolved'
        : fittedFaults.expected_receipt_digest && fittedFaults.expected_receipt_digest !== digest
          ? 'blocked'
          : result.status,
      'The installed source, fault connection, return, protection and withstand evidence own every automatic AC fault premise.',
      {
        receipt,
        receipt_digest: digest ?? null,
        expected_receipt_digest: fittedFaults?.expected_receipt_digest ?? null,
      },
    );
  }
  const selectivity = design.protection_selectivity;
  if (selectivity) {
    const result = automatic as ReturnType<typeof evaluateInstalledAcFaults> | undefined;
    const sites =
      result?.receipt.sites.flatMap((site) =>
        site.time_current_coordination
          ? [
              {
                site_id: site.site_id,
                mode: site.mode,
                coordination: site.time_current_coordination,
              },
            ]
          : [],
      ) ?? [];
    const authorized = project(selectivity.assumption_id);
    const obligations = result?.receipt.coordination_obligations;
    const status =
      authorized && result && result.receipt.inventory_status === 'satisfied'
        ? selectivity.version !== 'ac-protection-selectivity.v1'
          ? obligations?.length
            ? statusOf(obligations.map((row) => row.status))
            : 'unresolved'
          : statusOf(sites.map(({ coordination }) => coordination.status))
        : 'unresolved';
    decide(
      'installed-ac:protection-selectivity',
      selectivity.kind === 'advisory' ? 'satisfied' : status,
      'installed_ac_protection_selectivity',
      'Project selectivity is evaluated against the reconstructed fault sites and exact protective contacts.',
      {
        requirement: selectivity,
        authority_established: authorized,
        status,
        sites,
        ...(selectivity.version !== 'ac-protection-selectivity.v1'
          ? { obligations: obligations ?? [] }
          : {}),
      },
      [],
      [selectivity.assumption_id],
    );
  }
  const timedEvent = fitted?.scheduled_event;
  const serviceLoad =
    timedEvent && design.loads.find((load) => load.id === timedEvent.load_id)?.startup;
  const measuredSections =
    adjusted && 'sections' in adjusted.fitted_ac ? adjusted.fitted_ac.sections : undefined;
  if (
    completed &&
    split &&
    timedEvent?.status === 'satisfied' &&
    serviceLoad?.kind === 'event' &&
    measuredSections &&
    point.source !== 'off'
  ) {
    const interval = eventServiceInterval(serviceLoad.minimum_repeat_interval_s, timedEvent);
    const protectedContacts = new Set(protectors.map(({ contact }) => contact.id));
    const serviceProofs = measuredSections
      .filter((section) => section.rms_current_upper_a > 0 && protectedContacts.has(section.id))
      .map((section) => {
        const application =
          faultProtection.get([point.source, section.id, false].join('/'))?.application ??
          (assistActive
            ? faultProtection.get([point.source, section.id, true].join('/'))?.application
            : undefined);
        return {
          id: section.id,
          ...qualifyCircuitServiceEvent(
            {
              current_a: section.rms_current_upper_a,
              duration_s: timedEvent.duration_s,
              kind: 'repeating',
              ...(interval === undefined ? {} : { minimum_interval_s: interval }),
            },
            [],
            { application },
          ),
        };
      });
    check(
      'split-phase-service-protection',
      statusOf([
        serviceProofs.length ? 'satisfied' : 'unresolved',
        ...serviceProofs.map((row) => row.status),
      ]),
      'Each energized protective contact uses its own fitted coincident current, duration and recovery.',
      { serviceProofs },
    );
  }
  const loads = [
    ...point.active_load_ids.map((id) => ({ id, instance: 'ac.outlet.' + id, port: 'input' })),
    ...(flow.charger_input_w > 0 ? [{ id: 'charger', instance: chargerId, port: 'input' }] : []),
  ];
  for (const load of split ? [] : loads) {
    const circuit = traceRoute(lineRoot, endpoint(load.instance, load.port, 'ac_line'), graph);
    const neutralCircuit = traceRoute(
      neutralRoot,
      endpoint(load.instance, load.port, 'ac_neutral'),
      graph,
    );
    const lines = circuit
      ?.filter((row) => leads.has(row.id))
      .map(({ id }) => id.replace(/\.ac_line$/, ''));
    const neutrals = neutralCircuit
      ?.filter((row) => leads.has(row.id))
      .map(({ id }) => id.replace(/\.ac_neutral$/, ''));
    const complete =
      lines && neutrals && equals(lines, neutrals) && lines.every((id) => drop.has(id));
    const total = complete ? lines.reduce((sum, id) => sum + drop.get(id)!, 0) : undefined;
    check(
      'drop.' + load.id,
      compare(total === undefined ? undefined : total <= basis.maximum_drop_v),
      'The exact line and matching neutral runs carry coincident duty and bound this endpoint voltage drop.',
      { sections: lines ?? [], drop_v: total ?? null },
    );
    const requirement = design.loads.find((entry) => entry.id === load.id);
    if (exact && requirement) {
      const actual = rangeAt(point.source, lineRoot, endpoint(load.instance, load.port, 'ac_line'));
      check(
        'load-envelope.' + load.id,
        statusOf([
          compare(complete ? true : undefined),
          acOperatingRangeStatus(
            actual,
            requirement.operating_voltage_v,
            requirement.operating_frequency_hz,
          ),
        ]),
        'The usable receiving voltage includes the exact fitted loop drop and the source frequency interval.',
        { actual: actual ?? null, allowed: requirement.operating_voltage_v ?? null },
      );
    }
    const startup = load.id === point.startup_load_id ? requirement?.startup : undefined;
    if (startup?.kind !== 'event' || !circuit || !lines) continue;
    const start = duties(system, plan, point);
    const event = {
      kind: 'repeating' as const,
      current_a: start.service + start.extra,
      duration_s: startup.duration_s,
      ...(startup.minimum_repeat_interval_s === undefined
        ? {}
        : { minimum_interval_s: startup.minimum_repeat_interval_s }),
    };
    if (exact) {
      const baseline = feedVoltage(point.source);
      const receiving = baseline && baseline.voltage_v.min - basis.maximum_drop_v;
      const charge = flow.charger_input_va / start.voltage;
      const currentFor = (id: string) => {
        const zone = expected.segments.find((row) => row.id === id)?.duty;
        if (!zone || !receiving || receiving <= 0) return;
        const continuous =
          typeof zone !== 'string'
            ? start.branch(zone.branch)
            : zone === 'service' || zone === 'inverter'
              ? start.service
              : start.service + charge;
        return ((continuous + start.extra) * start.voltage) / receiving;
      };
      const results = lines.map((id) => {
        const current = currentFor(id);
        return {
          id,
          proof:
            current === undefined
              ? undefined
              : qualifyCircuitServiceEvent(
                  { ...event, current_a: current },
                  fittedLimits.get(id) ?? [],
                ),
        };
      });
      const transientDrops = new Map(
        results.flatMap(({ id, proof }) => {
          const impedance = sectionImpedance.get(id);
          return proof && impedance !== undefined ? [[id, proof.event.current_a * impedance]] : [];
        }),
      );
      // Line and neutral contacts carry their exact downstream route duty.
      // Their service rating is independent of the line protector's nonoperation.
      const contacts = [circuit, neutralCircuit ?? []].flatMap((route) =>
        route.flatMap(({ id }, index) => {
          if (leads.has(id)) return [];
          const [instance, relationship] = id.split('/');
          const profile = qualifiedAcProfile(records.get(instance!));
          const rating = profile?.contact_operating_ranges?.[relationship!];
          const nearby =
            route.slice(index + 1).find((row) => leads.has(row.id)) ??
            route
              .slice(0, index)
              .reverse()
              .find((row) => leads.has(row.id));
          const segmentId = ({ id }: Connection) => id.replace(/\.ac_(line|neutral)$/, '');
          const current = nearby && currentFor(segmentId(nearby));
          const upstreamDrops = route
            .slice(0, index)
            .filter((row) => leads.has(row.id))
            .map((row) => transientDrops.get(segmentId(row)));
          const operating =
            baseline && complete && upstreamDrops.every((v) => v !== undefined)
              ? {
                  voltage_v: {
                    min:
                      baseline.voltage_v.min -
                      upstreamDrops.reduce<number>((sum, v) => sum + v!, 0),
                    max: baseline.voltage_v.max,
                  },
                  frequency_hz: baseline.frequency_hz,
                }
              : undefined;
          const protector = protectors.some((row) => row.contact.id === id);
          const applicable = context.currentTerminalRatings
            ? acContactRatingAt(
                rating,
                operating,
                project(basis.assumption_id) ? basis.ambient_c : undefined,
                profile,
              )
            : undefined;
          const limit = context.currentTerminalRatings
            ? applicable?.continuous_a
            : rating?.continuous_a;
          const service = context.currentTerminalRatings
            ? applicable?.service_transient
            : rating?.service_transient;
          return [
            {
              id,
              protector,
              operating: operating ?? null,
              range_status: acOperatingRangeStatus(
                operating,
                rating?.voltage_v,
                rating?.frequency_hz,
                rating?.additional_conditions,
              ),
              proof:
                current === undefined
                  ? undefined
                  : qualifyCircuitServiceEvent(
                      { ...event, current_a: current },
                      [
                        {
                          owner: id,
                          evidence_id: profile?.source_ref_ids.join(',') ?? 'unestablished',
                          current_a: limit ?? null,
                          ...(service ? { service_transient: service } : {}),
                        },
                      ],
                      protector ? { application: protection.get(id)?.application } : undefined,
                    ),
            },
          ];
        }),
      );
      const dropV =
        transientDrops.size === results.length
          ? [...transientDrops.values()].reduce((total, drop) => total + drop, 0)
          : undefined;
      check(
        'service-event.' + load.id,
        statusOf([
          ...results.map(({ proof }) => proof?.status ?? ('unresolved' as const)),
          ...contacts.flatMap(({ proof, range_status }) => [
            proof?.status ?? 'unresolved',
            range_status,
          ]),
          compare((complete && contacts.some((row) => row.protector)) || undefined),
          compare(dropV === undefined ? undefined : dropV <= basis.maximum_drop_v),
          acOperatingRangeStatus(
            dropV === undefined || !baseline
              ? undefined
              : {
                  voltage_v: { min: baseline.voltage_v.min - dropV, max: baseline.voltage_v.max },
                  frequency_hz: baseline.frequency_hz,
                },
            requirement?.operating_voltage_v,
            requirement?.operating_frequency_hz,
          ),
        ]),
        'Each starting-load segment, line and neutral contact and protector uses its own coincident transient current, including charging on shared supply wires.',
        { event, sections: results, contacts, drop_v: dropV ?? null },
      );
      continue;
    }
    const limits = lines.flatMap((id) => fittedLimits.get(id) ?? []);
    const applicable = circuit.filter((row) => protection.has(row.id));
    const results = applicable.map((row) =>
      evaluateCircuitServiceEvent(event, limits, protection.get(row.id)!.application),
    );
    check(
      'service-event.' + load.id,
      results.length ? statusOf(results.map((row) => row.status)) : 'unresolved',
      'The existing circuit service-event check applies to each fitted protector, conductor and terminal on the starting branch.',
      { event, results },
    );
  }
  selectedFeed.evaluateCoverage();
}
