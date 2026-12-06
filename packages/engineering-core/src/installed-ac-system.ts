import type { AcOperatingState, InstalledAcSystem } from './ac-design-contracts.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  acConductors,
  acInstallationInventory,
  acTerminalRating,
  fittedAcTermination,
  qualifiedAcProfile,
} from './ac-design-fitting.js';
import { acEnvironmentalStatus, coversAcRange, planAcPoint } from './ac-design-operating.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { acFaultQualification, circuitTerminationChecks } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';
import { evaluateCircuitServiceEvent, type CircuitLimit } from './circuit-sizing.js';
import { serializePassportValue } from './portable-json.js';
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
  const charger = plan.available_charger_input_w / (plan.charge.input_power_factor * voltage);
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
  const { arrangement, requirements: design, point, flow } = system;
  const basis = design.installation;
  const project = (id: string | undefined) => {
    const premise = id && assumptions.get(id);
    return !!(premise && premise.origin === 'project' && premise.statement.trim());
  };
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
  const expected = acInstallationInventory(design, arrangement);
  const records = new Map<string, ComponentLibraryRecord>();
  const selected = new Map(system.equipment.map((r) => [r.instance_id, r.component_id]));
  if (selected.size !== expected.roles.length || selected.size !== system.equipment.length)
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
    const fixed = design.fixed_equipment?.[role.kind];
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
    check(
      'equipment.' + role.id,
      statusOf([
        acEnvironmentalStatus(design, profile, source),
        compare(
          profile ? profile.role === role.kind && (!fixed || fixed === record.id) : undefined,
        ),
        source ? compare(project(source.assumption_id) || undefined) : 'satisfied',
      ]),
      'Exact fitted equipment must have applicable independently established AC and environmental ratings.',
      { component_id: record.id, profile: profile ?? null },
      facts,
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
        ['shore', 'generator'].every((mode) => system.points.some((p) => p.source === mode)) &&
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
  const inverterDc = topology.bindings.find((b) => b.id === inverterId + '.dc');
  const chargerDc = topology.bindings.find((b) => b.id === chargerId + '.dc');
  const volts = topology.domains.find((d) => d.id === inverterDc?.domain_id)?.nominal_voltage_v;
  check(
    'coupling',
    compare(
      inverter && charger && inverterDc && chargerDc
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
  const plan =
    volts === undefined ? undefined : planAcPoint(design, point, volts, inverter, charger);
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
  const efficiency = plan.charge.efficiency;
  check(
    'dispatch',
    compare(
      flow.unserved_wh === 0 &&
        near(flow.delivered_w, plan.demand.real_w) &&
        near(flow.requested_w, plan.demand.real_w) &&
        near(flow.requested_va, plan.demand.apparent_va) &&
        near(flow.load_a, plan.demand.rms_a) &&
        near(flow.inverter_input_a, plan.inverter_input_a) &&
        near(flow.inverter_input_w, plan.inverter_input_w) &&
        near(flow.delivered_inverter_input_w, plan.inverter_input_w) &&
        near(
          flow.inverter_loss_w,
          plan.inverter_input_w - (plan.inversion ? flow.delivered_w : 0),
        ) &&
        near(flow.available_charger_input_w, plan.available_charger_input_w) &&
        near(flow.available_charger_output_w, plan.available_charger_output_w) &&
        (flow.charger_input_w <= plan.available_charger_input_w ||
          near(flow.charger_input_w, plan.available_charger_input_w)) &&
        near(flow.charger_output_w, flow.charger_input_w * efficiency) &&
        near(flow.charger_loss_w, flow.charger_input_w - flow.charger_output_w) &&
        near(flow.charger_input_va, flow.charger_input_w / plan.charge.input_power_factor) &&
        near(
          flow.external_input_w,
          plan.inversion || plan.standby ? 0 : flow.delivered_w + flow.charger_input_w,
        ) &&
        near(
          flow.external_input_va,
          plan.inversion || plan.standby ? 0 : plan.demand.apparent_va + flow.charger_input_va,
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
    'conservative apparent VA / applicable RMS voltage',
    { point, apparent_va: plan.demand.apparent_va, rms_voltage_v: plan.rms_voltage_v },
    plan.demand.rms_a,
    'A',
    [],
    [basis.assumption_id],
  );
  derive(
    'installed-ac:inversion-input',
    'AC real watts / inverter path efficiency',
    { point, inverter },
    plan.inverter_input_w,
    'W',
    [],
    [basis.assumption_id],
  );
  const endpoint = (instance: string, port: string, conductor: (typeof acConductors)[number]) => {
    const record = records.get(instance);
    const term = record && fittedAcTermination(record, { instance, port }, conductor);
    return term?.point_id ? key(instance, term.point_id) : undefined;
  };
  const leads = new Map(system.leads.map((lead) => [lead.id, lead]));
  if (
    leads.size !== expected.segments.length * acConductors.length ||
    leads.size !== system.leads.length
  )
    throw new TypeError(
      'Installed AC leads must uniquely realize the bounded physical route inventory.',
    );
  const wires: Connection[] = [];
  const occupied = new Set<string>();
  const plans = system.points.map((state) => ({
    state,
    plan: planAcPoint(design, state, volts, inverter, charger),
  }));
  const sourceFault =
    point.source === 'inverter'
      ? design.inverter_fault
      : point.source === 'shore' || point.source === 'generator'
        ? design.sources[point.source]?.fault
        : undefined;
  const isFaultPoint = point.source !== 'off';
  const maxFaultVoltage = Math.max(
    design.voltage_v,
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
  const drop = new Map<string, number>();
  const fittedLimits = new Map<string, CircuitLimit[]>();
  for (const segment of expected.segments) {
    const duty = segment.duty;
    const continuous = Math.max(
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
    for (const conductor of acConductors) {
      const id = segment.id + '.' + conductor;
      const lead = leads.get(id);
      if (!lead) throw new TypeError('A fitted AC conductor is missing from the required run.');
      const from = endpoint(segment.from.instance, segment.from.port, conductor);
      const to = endpoint(segment.to.instance, segment.to.port, conductor);
      const mapped =
        from &&
        to &&
        from === key(lead.from.endpoint_id, lead.from.point_id ?? '') &&
        to === key(lead.to.endpoint_id, lead.to.point_id ?? '') &&
        lead.conductor === conductor &&
        lead.from.conductor === conductor &&
        lead.to.conductor === conductor &&
        lead.leg.length_m === segment.length;
      const fit = [lead.from, lead.to].flatMap((term) => {
        const record = records.get(term.endpoint_id);
        const rating =
          record &&
          acTerminalRating(
            record,
            record.connection_points?.find((p) => p.id === term.point_id),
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
        );
        return Object.values(checks);
      });
      const thermal = lead.leg.thermal;
      if (conductor !== 'protective_earth')
        currentLimits.push({
          owner: lead.id,
          evidence_id: thermal?.assumption_id ?? 'unestablished',
          current_a: thermal && project(thermal.assumption_id) ? thermal.ampacity_a : null,
          ...(thermal && project(thermal.assumption_id) && thermal.service_transient
            ? { service_transient: thermal.service_transient }
            : {}),
        });
      const carrying =
        thermal && project(thermal.assumption_id)
          ? thermal.ambient_c === basis.ambient_c &&
            thermal.ampacity_a >= (conductor === 'protective_earth' ? 0 : continuous)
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
      if (conductor === 'ac_line' && from) lineDuty.set(from, continuous);
      if (conductor !== 'protective_earth' && lead.leg.ac_impedance_ohm_per_m !== undefined)
        impedance.push(lead.leg.ac_impedance_ohm_per_m * segment.length);
    }
    const selectedDuty = duties(system, plan, point);
    const selectedAmps =
      typeof duty !== 'string'
        ? selectedDuty.branch(duty.branch)
        : duty === 'service'
          ? selectedDuty.service
          : duty === 'charger'
            ? selectedDuty.charger
            : duty === 'external' || (point.source === duty && duty !== 'inverter')
              ? selectedDuty.total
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
  const protectors: { instance: string; contact: Connection; input: string; output: string }[] = [];
  let contactsUnknown = false;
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
    const legTerm = (p: string | undefined) => p && physical.get(p);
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
        !acConductors.some((type) => type === a) ||
        !acConductors.some((type) => type === b)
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
      if (
        !profile ||
        !valid ||
        (controlled && !configuration?.active_relationship_ids.includes(relationship.id))
      )
        continue;
      const contact = {
        id: key(id, relationship.id),
        from: key(id, first.id),
        to: key(id, second.id),
      };
      if (bond) bonds.push(contact);
      else contacts.push(contact);
      if (kind === 'protection' && a === 'ac_line' && b === 'ac_line') {
        const input = endpoint(id, 'input', 'ac_line');
        const output = endpoint(id, 'output', 'ac_line');
        if (
          input &&
          output &&
          [contact.from, contact.to].includes(input) &&
          [contact.from, contact.to].includes(output)
        )
          protectors.push({ instance: id, contact, input, output });
      }
    }
  }
  const graph = wires.concat(contacts);
  const service = (conductor: (typeof acConductors)[number]) =>
    endpoint('ac.panel', 'input', conductor);
  const sourceEndpoints = [
    { mode: 'shore', id: 'ac.shore', port: 'source' },
    { mode: 'generator', id: 'ac.generator', port: 'source' },
    { mode: 'inverter', id: inverterId, port: 'output' },
  ] as const;
  const source = sourceEndpoints.find((entry) => entry.mode === point.source);
  const isExternal = point.source === 'shore' || point.source === 'generator';
  // In bypass, the combined device's output is a conductive continuation
  // of the selected external feed, not an independent energizing port.
  const independentInputs = sourceEndpoints.filter(
    (entry) =>
      !(
        arrangement === 'combined' &&
        point.source !== 'inverter' &&
        entry.mode === 'inverter' &&
        !contactsUnknown
      ),
  );
  const lineRoot = source && endpoint(source.id, source.port, 'ac_line');
  const neutralRoot = source && endpoint(source.id, source.port, 'ac_neutral');
  const line = reachable(lineRoot, graph);
  const neutral = reachable(neutralRoot, graph);
  const earth = reachable(service('protective_earth'), graph);
  const energizingPorts = independentInputs.filter((entry) =>
    reachable(service('ac_line'), graph).has(endpoint(entry.id, entry.port, 'ac_line') ?? ''),
  );
  const expectedReach = (value: boolean) =>
    compare(value ? true : contactsUnknown ? undefined : false);
  check(
    'transfer',
    expectedReach(
      isFaultPoint
        ? energizingPorts.length === 1 && energizingPorts[0]?.mode === point.source
        : energizingPorts.length === 0,
    ),
    'The service line has one selected source and no static reverse feed to an inactive source.',
    { point, energizingPorts },
  );
  const failure = design.loads.some((load) => {
    const outlet = 'ac.outlet.' + load.id;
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
  const sourceRating = qualifiedAcProfile(sourceModel)?.continuous;
  const supplyNeed = isExternal
    ? { w: flow.external_input_w, va: flow.external_input_va, a: flow.external_input_a }
    : { w: plan.demand.real_w, va: plan.demand.apparent_va, a: plan.demand.rms_a };
  check(
    'source',
    !isFaultPoint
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
  check(
    'fault',
    !isFaultPoint
      ? 'satisfied'
      : compare((sourceFault && project(sourceFault.assumption_id)) || undefined),
    'Fault current and clearing at this source must have a source-specific installation premise.',
    { fault: sourceFault ?? null },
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
  const matchingFault = sourceFault && project(sourceFault.assumption_id) ? sourceFault : undefined;
  for (const role of expected.roles.filter((r) => r.kind === 'protection')) {
    const fitted = protectors.filter(({ instance }) => instance === role.id);
    const p = fitted.length === 1 ? fitted[0] : undefined;
    const record = records.get(role.id)!;
    const spec = record.circuit_protection;
    const from = p && line.has(p.input);
    const reverse =
      p && line.has(p.output) && !reachable(lineRoot, graph, p.contact.id).has(p.input);
    const contactsEstablished =
      p &&
      record.protection?.instances.some(
        (row) =>
          row.id === (spec?.kind === 'breaker' ? spec.protection_id : undefined) &&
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
              coversAcRange(rating.frequency_hz, {
                min: design.frequency_hz,
                max: design.frequency_hz,
              }) &&
              rating.ambient_c.min <= basis.ambient_c &&
              rating.ambient_c.max >= basis.ambient_c &&
              !rating.additional_conditions?.length &&
              rating.source_ref_ids.length &&
              rating.source_ref_ids.every((id) => record.source_refs?.some((ref) => ref.id === id)),
          )
        : [];
    const row = rows.length === 1 ? rows[0] : undefined;
    const clearing = row?.total_clearing;
    const applicable =
      p && row?.breaker
        ? row.breaker.poles_in_series === 1 &&
          row.breaker.line_port_id === record.ac_equipment?.ports.input &&
          row.working_voltage_v >= maxFaultVoltage &&
          (!reverse || row.breaker.direction === 'bidirectional')
        : undefined;
    check(
      'protection.' + role.id,
      statusOf([
        compare(contactsEstablished || undefined),
        compare(applicable),
        compare(p && row ? (lineDuty.get(p.output) ?? 0) <= row.continuous_a : undefined),
        from ? acFaultQualification(row?.interruption, matchingFault) : 'satisfied',
        from ? acFaultQualification(clearing, matchingFault) : 'satisfied',
        from
          ? compare(
              clearing && matchingFault
                ? clearing.maximum_s <= matchingFault.maximum_clearing_s
                : undefined,
            )
          : 'satisfied',
      ]),
      'Independent application, interruption and total-clearing evidence apply to each exact line contact reachable from the selected source.',
      { fault: matchingFault ?? null, application: row ?? null },
    );
    if (
      p &&
      row &&
      from &&
      applicable &&
      contactsEstablished &&
      clearing &&
      matchingFault &&
      clearing.maximum_s <= matchingFault.maximum_clearing_s &&
      acFaultQualification(row.interruption, matchingFault) === 'satisfied' &&
      acFaultQualification(clearing, matchingFault) === 'satisfied'
    )
      protection.set(p.contact.id, {
        clearing: clearing.maximum_a2s,
        maximum_s: clearing.maximum_s,
        continuous: row.nominal_a ?? row.continuous_a,
        application: row,
      });
    if (role.id.startsWith('ac.branch-protection.')) {
      const residual = qualifiedAcProfile(record)?.residual;
      check(
        'residual.' + role.id,
        basis.branch_residual_protection === 'not_required'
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
  const loads = [
    ...point.active_load_ids.map((id) => ({ id, instance: 'ac.outlet.' + id, port: 'input' })),
    ...(flow.charger_input_w > 0 ? [{ id: 'charger', instance: chargerId, port: 'input' }] : []),
  ];
  for (const load of loads) {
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
    const startup = design.loads.find(
      (entry) => entry.id === load.id && entry.id === point.startup_load_id,
    )?.startup;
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
  for (const segment of expected.segments) {
    const terminal = endpoint(segment.from.instance, segment.from.port, 'ac_line');
    if (!terminal || !line.has(terminal)) continue;
    const upstream = protectors.filter(
      (p) => line.has(p.input) && !reachable(lineRoot, graph, p.contact.id).has(terminal),
    );
    const limits = upstream.flatMap((p) => {
      const rated = protection.get(p.contact.id);
      return rated ? [rated] : [];
    });
    const exposure =
      segment.source_exposure && upstream.length === 0 && project(basis.assumption_id);
    const sourceProtection = exposure ? matchingFault?.upstream_protection : undefined;
    const letThrough = limits.length
      ? Math.min(...limits.map((row) => row.clearing))
      : sourceProtection?.maximum_a2s;
    const maximumTime = limits.length
      ? Math.min(...limits.map((row) => row.maximum_s))
      : sourceProtection?.maximum_clearing_s;
    const protectionCeiling = limits.length ? Math.min(...limits.map((row) => row.continuous)) : 0;
    const withstand =
      letThrough === undefined || maximumTime === undefined
        ? 'unresolved'
        : statusOf(
            acConductors.flatMap((conductor) => {
              const lead = leads.get(segment.id + '.' + conductor)!;
              const thermal = lead.leg.thermal;
              const current = conductor === 'protective_earth' ? 0 : protectionCeiling;
              return [
                compare(
                  thermal
                    ? thermal.withstand_a2s >= letThrough &&
                        thermal.ampacity_a >= current &&
                        thermal.maximum_clearing_s >= maximumTime
                    : undefined,
                ),
                ...[lead.from, lead.to].flatMap((term) => {
                  const record = records.get(term.endpoint_id)!;
                  const rating = acTerminalRating(
                    record,
                    record.connection_points?.find((p) => p.id === term.point_id),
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
                  ? sourceProtection.maximum_clearing_s <= matchingFault.maximum_clearing_s
                  : undefined
                : true,
            ),
            withstand,
          ]);
    check(
      'coverage.' + segment.id,
      result,
      'Each energized section needs a qualified upstream protective contact and fault withstand, or an explicit source-proximate exposure premise.',
      {
        source: point.source,
        upstream: upstream.map((row) => row.instance),
        let_through_a2s: letThrough ?? null,
        maximum_clearing_s: maximumTime ?? null,
      },
    );
  }
}
