import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { publishedProtectionEnvironment } from './published-rating-applicability.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import {
  circuitLegResistance,
  circuitTerminationChecks,
  type ConductorLeg,
  type Termination,
  type TerminalRating,
} from './installed-circuit.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { statusOf } from './nominal-domain-semantics.js';
import { batteryAssemblyPermission, batteryPureAxisPermission } from './conditional-engineering.js';
import { missionBatteryLimit, type MissionBatteryPoint } from './mission-storage.js';

export type StorageMemberDischargePoint = Pick<
  MissionBatteryPoint,
  'soc' | 'bms_discharge_permission' | 'cell_temperature_c'
> & { readonly assumption_id: string };

export interface StorageFaultEnvelope {
  readonly assumption_id: string;
  readonly prospective_a: { readonly min: number; readonly max: number };
  readonly working_voltage_v: { readonly min: number; readonly max: number };
  readonly dc_time_constant_ms: number;
  readonly maximum_clearing_s: number;
}

export interface InstalledStorageAssembly {
  readonly version: 'installed-storage-assembly.v1';
  readonly bank_binding_id: string;
  readonly rail_binding_id: string;
  readonly assumption_id: string;
  readonly maximum_string_drop_v: number;
  readonly matching: 'required' | 'unestablished';
  readonly ambient_c: number;
  readonly member_fault?: StorageFaultEnvelope;
  readonly string_fault?: StorageFaultEnvelope;
  readonly combined_fault?: StorageFaultEnvelope;
  readonly overload?: {
    readonly current_a: StorageFaultEnvelope['prospective_a'];
    readonly maximum_clearing_s: number;
  };
  readonly strings: readonly {
    readonly id: string;
    readonly members: readonly { readonly instance_id: string; readonly port_id: string }[];
    readonly protector?: {
      readonly instance_id: string;
      readonly relationship_id: string;
      readonly line_port_id: string;
      readonly load_port_id: string;
      readonly closed_configuration_id?: string;
      readonly open_configuration_id?: string;
    };
    readonly wires: readonly {
      readonly id: string;
      readonly cable_id: string;
      readonly leg: ConductorLeg;
      readonly from: Termination;
      readonly to: Termination;
    }[];
  }[];
  readonly point: {
    readonly active_string_ids: readonly string[];
    readonly open_string_ids: readonly string[];
    readonly terminal_voltage_v: number;
    /** Positive is discharge. Nominal bank duty is checked against this exact operating point. */
    readonly current_a: number;
    readonly maximum_string_fraction?: number;
    readonly member_discharge?: StorageMemberDischargePoint;
  };
}

const compare = (value: boolean | undefined): PassportStatus =>
  value === undefined ? 'unresolved' : value ? 'satisfied' : 'blocked';
const spans = (
  a: StorageFaultEnvelope['working_voltage_v'],
  b: StorageFaultEnvelope['working_voltage_v'],
) => a.min <= b.min && a.max >= b.max;
const within = (range: StorageFaultEnvelope['working_voltage_v'], n: number) =>
  range.min <= n && n <= range.max;

/** Physical battery terminals are different potentials within a string. The
 * series midpoint joins the positive terminal of one unit to the negative
 * terminal of its successor. The bank rail is the only external attachment. */
export function evaluateInstalledStorageAssembly(context: InstalledSystemContext) {
  const proof = context.topology.storage_assembly;
  if (!proof) return;
  const { decide, consume, componentFor, bindings, banksByInstance, edges, request } = context;
  const factIds: string[] = [];
  const logical = bindings.get(proof.bank_binding_id);
  const rail = bindings.get(proof.rail_binding_id);
  const bank = logical && banksByInstance.get(logical.instance_id);
  if (
    !logical ||
    !rail ||
    !bank ||
    logical.id === rail.id ||
    logical.domain_id !== rail.domain_id ||
    [...edges.values()].some((edge) => edge.from === rail.id || edge.to === rail.id) ||
    !request.requirements.operating_point ||
    proof.strings.length !== bank.parallel_count ||
    proof.strings.some((string) => string.members.length !== bank.series_count)
  )
    throw TypeError(
      'Installed storage assembly requires its exact logical bank and physical rail.',
    );
  const allIds = proof.strings.flatMap((string) => [
    string.id,
    ...string.members.map((member) => member.instance_id),
    ...string.wires.map((wire) => wire.id),
    ...(string.protector ? [string.protector.instance_id] : []),
  ]);
  if (
    new Set(allIds).size !== allIds.length ||
    allIds.includes(rail.instance_id) ||
    allIds.includes(logical.instance_id) ||
    [...bindings.values()].some((binding) => allIds.includes(binding.instance_id)) ||
    [...edges.keys()].some((id) => allIds.includes(id))
  )
    throw TypeError(
      'Assembly members, protectors and wires must have distinct physical ownership.',
    );
  const railRecord = componentFor(rail.instance_id);
  const unit = componentFor(logical.instance_id);
  const rule = consume(unit, 'conditional_engineering', unit.conditional_engineering, factIds);
  const publishedSeries = consume(
    unit,
    'battery.allowed_series_count',
    unit.battery?.allowed_series_count,
    factIds,
  );
  const publishedParallel = consume(
    unit,
    'battery.allowed_parallel_count',
    unit.battery?.allowed_parallel_count,
    factIds,
  );
  const pure = unit.battery?.pure_axis_permissions
    ? consume(unit, 'battery.pure_axis_permissions', unit.battery.pure_axis_permissions, factIds)
    : undefined;
  const permitted =
    rule?.kind === 'battery_bank'
      ? batteryAssemblyPermission(rule, bank.series_count, bank.parallel_count)
      : unit.battery?.pure_axis_permissions
        ? pure
          ? batteryPureAxisPermission(pure, bank.series_count, bank.parallel_count).status
          : 'unresolved'
        : (publishedSeries && !within(publishedSeries, bank.series_count)) ||
            (publishedParallel && !within(publishedParallel, bank.parallel_count))
          ? 'blocked'
          : publishedSeries &&
              publishedParallel &&
              (bank.series_count === 1 || bank.parallel_count === 1)
            ? 'satisfied'
            : 'unresolved';
  const assumption = projectWitness(context, proof.assumption_id);
  const baseVolts = context.endpointDomain(logical.id).nominal_voltage_v;
  const unitVolts = consume(
    unit,
    'electrical.nominal_voltage_v',
    unit.electrical?.nominal_voltage_v,
    factIds,
  );
  const faultKnown = (fault: StorageFaultEnvelope | undefined) =>
    fault &&
    projectWitness(context, fault.assumption_id) &&
    fault.prospective_a.min > 0 &&
    fault.prospective_a.min <= fault.prospective_a.max &&
    fault.working_voltage_v.min <= fault.working_voltage_v.max;
  const memberFault = faultKnown(proof.member_fault) ? proof.member_fault : undefined;
  const stringFault = faultKnown(proof.string_fault) ? proof.string_fault : undefined;
  const combinedFault = faultKnown(proof.combined_fault) ? proof.combined_fault : undefined;
  const expectedIds = new Set(proof.strings.map((string) => string.id));
  const active = new Set(proof.point.active_string_ids);
  const open = new Set(proof.point.open_string_ids);
  if (
    active.size !== proof.point.active_string_ids.length ||
    open.size !== proof.point.open_string_ids.length ||
    [...active, ...open].some((id) => !expectedIds.has(id)) ||
    [...open].some((id) => active.has(id))
  )
    throw TypeError('Assembly operating point references inconsistent string states.');
  const fraction = proof.point.maximum_string_fraction;
  const bankCurrent = Math.abs(proof.point.current_a);
  const branchCurrent =
    bankCurrent === 0 ? 0 : fraction === undefined ? undefined : bankCurrent * fraction;
  const bankState = statusOf([
    permitted,
    compare(assumption || undefined),
    compare(proof.matching === 'required' ? true : undefined),
    compare(
      baseVolts !== undefined && typeof unitVolts === 'number'
        ? baseVolts === unitVolts * bank.series_count &&
            proof.point.terminal_voltage_v === baseVolts
        : undefined,
    ),
    compare(
      bankCurrent === 0
        ? true
        : active.size === 0
          ? false
          : fraction === undefined
            ? undefined
            : fraction * active.size >= 1,
    ),
  ]);
  decide(
    'storage-layout:' + logical.id,
    bankState,
    'installed_storage_assembly',
    'Exact homogeneous assembly permission, bank voltage, membership and current-sharing premise.',
    proof.point,
    factIds,
    [proof.assumption_id],
  );

  const occupied = new Set<string>();
  // Opposite directed views of the same external wire consume one physical
  // rail position. The same position cannot also receive a string conductor.
  const outsidePoints = new Map<string, Set<string>>();
  for (const run of [
    ...(context.topology.fitted_conductors ?? []),
    ...(context.topology.installed_circuits ?? []).flatMap((circuit) => circuit.runs),
  ]) {
    const edge = edges.get(run.wire_edge_id);
    for (const term of [...(run.terminations ?? []), ...(run.return_terminations ?? [])]) {
      if (term.endpoint_id !== logical.id && term.endpoint_id !== rail.id) continue;
      if (!term.point_id) continue;
      const owners = outsidePoints.get(term.point_id) ?? new Set<string>();
      owners.add(edge ? [edge.from, edge.to].sort().join('/') : run.wire_edge_id);
      outsidePoints.set(term.point_id, owners);
    }
  }
  for (const point of outsidePoints.keys()) occupied.add(JSON.stringify([rail.instance_id, point]));
  const railTerminals = new Map<'positive' | 'negative', Set<string>>([
    ['positive', new Set()],
    ['negative', new Set()],
  ]);
  for (const point of outsidePoints.keys()) {
    const polarity = railRecord.physical_connection_model?.terminals.find(
      (term) => term.point_id === point,
    )?.conductor;
    if (polarity === 'positive' || polarity === 'negative') railTerminals.get(polarity)!.add(point);
  }
  const stringStates: PassportStatus[] = [];
  const clearingTimes: number[] = [];
  const protectorRatings: number[] = [];
  for (const string of proof.strings) {
    const ids: string[] = [];
    const fromMember = string.members[0]!;
    const lastMember = string.members.at(-1)!;
    const protector = string.protector;
    const device = protector && componentFor(protector.instance_id);
    const spec = device && consume(device, 'circuit_protection', device.circuit_protection, ids);
    const control = device && consume(device, 'switching', device.switching, ids);
    const relationships =
      device && consume(device, 'conductive_relationships', device.conductive_relationships, ids);
    const relationship = relationships?.find((entry) => entry.id === protector?.relationship_id);
    const target =
      device &&
      consume(device, 'protection', device.protection, ids)?.instances.find(
        (entry) =>
          spec?.kind === 'breaker' &&
          entry.id === spec.protection_id &&
          entry.application === 'external_circuit' &&
          entry.target?.kind === 'conductive_relationship' &&
          entry.target.id === protector?.relationship_id,
      );
    const knownContact =
      !!relationship &&
      relationships?.length === 1 &&
      relationship.participants.length === 2 &&
      [protector?.line_port_id, protector?.load_port_id].every((id) =>
        relationship.participants.some((entry) => entry.kind === 'port' && entry.id === id),
      );
    const closed = control?.configurations.find(
      (row) => row.id === protector?.closed_configuration_id,
    );
    const opened = control?.configurations.find(
      (row) => row.id === protector?.open_configuration_id,
    );
    const isolation = compare(
      control && protector && knownContact
        ? control.controlled_relationship_ids.includes(protector.relationship_id) &&
            closed?.active_relationship_ids.includes(protector.relationship_id) === true &&
            opened !== undefined &&
            !opened.active_relationship_ids.includes(protector.relationship_id) &&
            protector.closed_configuration_id !== protector.open_configuration_id
        : undefined,
    );
    const fault = stringFault && combinedFault;
    const validFault = (
      rating: StorageFaultEnvelope['prospective_a'],
      voltage: StorageFaultEnvelope['working_voltage_v'],
      time: StorageFaultEnvelope['working_voltage_v'] | undefined,
      includeFaultCurrent = true,
    ) =>
      !!fault &&
      !!stringFault &&
      !!combinedFault &&
      !!time &&
      [stringFault, combinedFault].every(
        (row) =>
          (!includeFaultCurrent || spans(rating, row.prospective_a)) &&
          spans(voltage, row.working_voltage_v) &&
          within(time, row.dc_time_constant_ms),
      );
    const applications =
      spec?.kind === 'breaker' && protector && target && knownContact
        ? spec.applications.filter(
            (row) =>
              row.domain === 'dc' &&
              row.use === 'primary' &&
              row.breaker?.poles_in_series === 1 &&
              row.breaker.direction === 'bidirectional' &&
              (!row.breaker.polarity || row.breaker.polarity === 'positive') &&
              row.breaker.line_port_id === protector.line_port_id &&
              (context.currentTerminalRatings || row.rating_environment_basis
                ? publishedProtectionEnvironment(row, assumption ? proof.ambient_c : undefined)
                    .status === 'applicable'
                : row.ambient_c &&
                  within(row.ambient_c, proof.ambient_c) &&
                  !row.additional_conditions?.length) &&
              row.source_ref_ids.every((id) =>
                device?.source_refs?.some((source) => source.id === id),
              ),
          )
        : [];
    const qualified = applications.find(
      (row) =>
        fault &&
        row.total_clearing &&
        row.working_voltage_v >=
          Math.max(stringFault!.working_voltage_v.max, combinedFault!.working_voltage_v.max) &&
        validFault(
          row.interruption.prospective_a,
          row.interruption.voltage_v,
          row.interruption.dc_time_constant_ms,
        ) &&
        validFault(
          row.total_clearing.prospective_a,
          row.total_clearing.voltage_v,
          row.total_clearing.dc_time_constant_ms,
        ) &&
        row.total_clearing.maximum_s <=
          Math.min(stringFault!.maximum_clearing_s, combinedFault!.maximum_clearing_s) &&
        (branchCurrent === undefined ||
          !active.has(string.id) ||
          branchCurrent <= row.continuous_a),
    );
    const overload = proof.overload;
    const overloadClearing = qualified?.overload_clearing;
    const overloadState = compare(
      overload && overloadClearing && fault
        ? spans(overloadClearing.prospective_a, overload.current_a) &&
            validFault(
              overloadClearing.prospective_a,
              overloadClearing.voltage_v,
              overloadClearing.dc_time_constant_ms,
              false,
            ) &&
            overloadClearing.maximum_s <= overload.maximum_clearing_s &&
            (branchCurrent === undefined || branchCurrent < overload.current_a.min)
        : undefined,
    );
    const protection = statusOf([
      compare(fault && spec && target ? !!qualified : undefined),
      overloadState,
    ]);
    const availability = active.has(string.id)
      ? 'satisfied'
      : open.has(string.id)
        ? isolation
        : 'unresolved';
    const appliedA = active.has(string.id) ? branchCurrent : 0;
    const memberStates = string.members.map((member) => {
      const record = componentFor(member.instance_id);
      if (record.id !== unit.id || member.port_id !== logical.port_id)
        throw TypeError(
          'Installed storage members must be physically distinct examples of the exact selected model and port.',
        );
      const port = consume(
        record,
        'ports.' + member.port_id,
        record.ports?.find((candidate) => candidate.id === member.port_id),
        ids,
      );
      const integral = consume(
        record,
        'integral_source_protection',
        record.integral_source_protection,
        ids,
      )?.find((rating) => rating.port_id === member.port_id && rating.domain === 'dc');
      const memberProtection = compare(
        integral && memberFault && stringFault
          ? integral.working_voltage_v >=
              Math.max(memberFault.working_voltage_v.max, stringFault.working_voltage_v.max) &&
              memberFault.prospective_a.max <= integral.maximum_fault_a &&
              memberFault.dc_time_constant_ms <= (integral.dc_time_constant_max_ms ?? 0) &&
              integral.maximum_clearing_s <= memberFault.maximum_clearing_s
          : undefined,
      );
      const powerPort = compare(
        port ? port.direction === 'bidirectional' && port.domain === 'dc' : undefined,
      );
      const portA = typeof port?.current_a === 'number' ? port.current_a : port?.current_a?.max;
      const uses =
        request.requirements.functional_engineering?.uses.filter(
          (use) => use.instance_id === member.instance_id,
        ) ?? [];
      const use = uses.length === 1 ? uses[0] : undefined;
      const declared = proof.point.member_discharge;
      const currentService =
        record.battery_discharge_service?.fitted_limit_version &&
        proof.point.current_a > 0 &&
        active.has(string.id);
      // The ordinary canonical source contract can establish a duty for the
      // proposed actual string current without a second authored function
      // draft. The terminal, wire and fault checks below still own physical fit.
      const memberLimit =
        currentService &&
        declared &&
        typeof unitVolts === 'number' &&
        declared.soc.min <= declared.soc.max &&
        projectWitness(context, declared.assumption_id)
          ? missionBatteryLimit(record, {
              ...declared,
              port_id: member.port_id,
              nominal_bank_voltage_v: unitVolts,
              series_count: 1,
              active_strings: 1,
              maximum_feeder_drop_v: 0,
            })
          : undefined;
      if (currentService)
        consume(record, 'battery_discharge_service', record.battery_discharge_service, ids);
      if (!use)
        for (const warning of memberLimit?.rating_applicability?.warnings ?? [])
          context.warnings.push({ ...warning, instance_id: member.instance_id });
      const duty =
        currentService && !use
          ? !memberLimit || memberLimit.status !== 'satisfied' || appliedA === undefined
            ? memberLimit?.status === 'blocked'
              ? 'blocked'
              : 'unresolved'
            : compare(memberLimit.member_a !== null && appliedA <= memberLimit.member_a)
          : appliedA === 0
            ? 'satisfied'
            : appliedA === undefined || !use
              ? 'unresolved'
              : compare(
                  use.series_count === 1 &&
                    use.parallel_count === 1 &&
                    use.direction === (proof.point.current_a < 0 ? 'reverse' : 'forward') &&
                    use.input_voltage_v === unitVolts &&
                    use.output_voltage_v === unitVolts &&
                    use.current_a !== undefined &&
                    use.current_a >= appliedA,
                );
      const exceedsAbsolutePort =
        !!memberLimit?.rating_applicability &&
        memberLimit.logical_port_ceiling_a !== undefined &&
        appliedA !== undefined &&
        appliedA > memberLimit.logical_port_ceiling_a;
      const state = statusOf([
        powerPort,
        memberProtection,
        exceedsAbsolutePort ? 'blocked' : duty,
        compare(
          appliedA === 0 || (currentService && !use)
            ? true
            : portA === undefined || appliedA === undefined
              ? undefined
              : appliedA <= portA,
        ),
      ]);
      decide(
        'storage-member:' + member.instance_id,
        state,
        'installed_storage_member',
        'The installed unit owns an applicable terminal and independent integral source interruption.',
        {
          member,
          string_id: string.id,
          member_fault: memberFault ?? null,
          current_a: appliedA ?? null,
          ...(currentService && !use ? { member_discharge_service: memberLimit ?? null } : {}),
        },
        ids,
        currentService && !use && declared
          ? [proof.assumption_id, declared.assumption_id]
          : [proof.assumption_id],
      );
      return { status: state, integral };
    });
    const terminal = (instance_id: string, port_id: string, polarity: 'positive' | 'negative') => ({
      instance_id,
      port_id,
      polarity,
    });
    const expected = [
      [
        terminal(fromMember.instance_id, fromMember.port_id, 'negative'),
        terminal(rail.instance_id, rail.port_id, 'negative'),
      ],
      ...string.members
        .slice(1)
        .map((member, i) => [
          terminal(string.members[i]!.instance_id, string.members[i]!.port_id, 'positive'),
          terminal(member.instance_id, member.port_id, 'negative'),
        ]),
      ...(protector
        ? [
            [
              terminal(lastMember.instance_id, lastMember.port_id, 'positive'),
              terminal(protector.instance_id, protector.line_port_id, 'positive'),
            ],
            [
              terminal(protector.instance_id, protector.load_port_id, 'positive'),
              terminal(rail.instance_id, rail.port_id, 'positive'),
            ],
          ]
        : [
            [
              terminal(lastMember.instance_id, lastMember.port_id, 'positive'),
              terminal(rail.instance_id, rail.port_id, 'positive'),
            ],
          ]),
    ];
    if (expected.length !== string.wires.length)
      throw TypeError(
        'Assembly conductors must realize every series, rail and protector attachment exactly once.',
      );
    const continuous = qualified?.continuous_a;
    const memberClearing = memberStates.map(({ integral }) => integral?.maximum_clearing_s);
    const maxClearing =
      qualified?.total_clearing && memberClearing.every((time) => time !== undefined)
        ? Math.max(qualified.total_clearing.maximum_s, ...memberClearing.map((time) => time!))
        : undefined;
    const faultEnergy =
      maxClearing !== undefined && fault && memberFault
        ? Math.max(
            combinedFault!.prospective_a.max ** 2 * maxClearing,
            memberFault.prospective_a.max ** 2 * maxClearing,
            stringFault!.prospective_a.max ** 2 * maxClearing,
            qualified!.total_clearing!.maximum_a2s,
            overloadClearing?.maximum_a2s ?? 0,
          )
        : undefined;
    const workingV = Math.max(baseVolts ?? 0, combinedFault?.working_voltage_v.max ?? 0);
    const wireStates = string.wires.map((wire, index) => {
      const { leg } = wire;
      const physical = [wire.from, wire.to].map((end, endpointIndex) => {
        const desired = expected[index]![endpointIndex]!;
        if (end.endpoint_id !== desired.instance_id || end.conductor !== desired.polarity)
          throw TypeError(
            'Assembly conductor reverses or bypasses an exact terminal or protector.',
          );
        const owner = componentFor(desired.instance_id);
        const model = consume(
          owner,
          'physical_connection_model',
          owner.physical_connection_model,
          ids,
        );
        const point = consume(
          owner,
          'connection_points.' + end.point_id,
          owner.connection_points?.find((entry) => entry.id === end.point_id),
          ids,
        );
        const mapped =
          model?.groups.some(
            (group) =>
              group.port_id === desired.port_id &&
              group.terminal_ids.some((id) => id === end.point_id),
          ) &&
          model.terminals.some(
            (entry) => entry.point_id === end.point_id && entry.conductor === desired.polarity,
          );
        if (end.point_id) {
          const key = JSON.stringify([desired.instance_id, end.point_id]);
          if (occupied.has(key)) return 'blocked' as const;
          occupied.add(key);
          if (desired.instance_id === rail.instance_id)
            railTerminals.get(desired.polarity)!.add(end.point_id);
        }
        const raw = point?.termination_rating;
        const rating: TerminalRating | undefined =
          context.currentTerminalRatings && point
            ? context.qualifyTerminal(
                owner,
                `connection_points.${point.id}.termination_rating`,
                raw,
                proof.ambient_c,
                ids,
              )?.rating
            : raw?.additional_conditions?.length
              ? undefined
              : raw;
        return statusOf([
          compare(point && model ? mapped : undefined),
          ...Object.values(
            circuitTerminationChecks(
              leg,
              end,
              rating,
              workingV,
              'dc',
              proof.ambient_c,
              faultEnergy,
              appliedA,
              context.currentTerminalRatings,
            ),
          ),
        ]);
      });
      const thermal = leg.thermal;
      const ampacity = correctedConductorAmpacity(
        leg,
        (id) => projectWitness(context, id),
        proof.ambient_c,
      );
      const rated =
        thermal &&
        projectWitness(context, thermal.assumption_id) &&
        thermal.ambient_c === proof.ambient_c;
      const minimum = Math.max(
        appliedA ?? 0,
        continuous ?? 0,
        ...memberStates.map(({ integral }) => integral?.protected_conductor_minimum_a ?? 0),
      );
      const state = statusOf([
        ...physical,
        compare(
          leg.insulation_voltage_v === undefined ? undefined : leg.insulation_voltage_v >= workingV,
        ),
        compare(
          rated && ampacity !== undefined && faultEnergy !== undefined && maxClearing !== undefined
            ? (leg.parallel_count ?? 1) === 1 &&
                ampacity >= minimum &&
                thermal!.withstand_a2s >= faultEnergy &&
                thermal!.maximum_clearing_s >=
                  Math.max(maxClearing, overloadClearing?.maximum_s ?? 0)
            : undefined,
        ),
      ]);
      decide(
        'storage-wire:' + wire.id,
        state,
        'installed_storage_conductor',
        'Exact terminal ownership, conductor thermal envelope and combined clearing duty.',
        { wire, maximum_current_a: minimum, fault_a2s: faultEnergy ?? null },
        ids,
        [proof.assumption_id],
      );
      return state;
    });
    const resistances = string.wires.map(({ leg }) =>
      circuitLegResistance(leg, (id) => Boolean(projectWitness(context, id))),
    );
    const voltageDrop =
      appliedA !== undefined && resistances.every((value) => value !== undefined)
        ? appliedA * resistances.reduce<number>((total, value) => total + value!, 0)
        : undefined;
    const state = statusOf([
      availability,
      isolation,
      protection,
      ...memberStates.map(({ status }) => status),
      ...wireStates,
      compare(voltageDrop === undefined ? undefined : voltageDrop <= proof.maximum_string_drop_v),
    ]);
    decide(
      'storage-string:' + string.id,
      state,
      'installed_storage_string',
      'The complete series return and alternate-feed cut use the same independently qualified bidirectional string protector and exact switching configurations.',
      {
        string_id: string.id,
        active: active.has(string.id),
        open: open.has(string.id),
        protection,
        isolation,
        voltage_drop_v: voltageDrop ?? null,
        continuous_a: continuous ?? null,
        maximum_current_a: appliedA ?? null,
        member_fault: memberFault ?? null,
        string_fault: stringFault ?? null,
        combined_fault: combinedFault ?? null,
      },
      ids,
      [proof.assumption_id],
    );
    stringStates.push(state);
    if (maxClearing !== undefined) clearingTimes.push(maxClearing);
    if (continuous !== undefined) protectorRatings.push(continuous);
  }
  const railStates = [...railTerminals].map(([pole, points]) => {
    const contacts = consume(
      railRecord,
      'conductive_relationships',
      railRecord.conductive_relationships,
      factIds,
    );
    const fit = contacts?.find(
      (entry) =>
        entry.participants.every(
          (p) =>
            p.kind === 'connection_point' &&
            railRecord.physical_connection_model?.terminals.some(
              (t) => t.point_id === p.id && t.conductor === pole,
            ),
        ) && [...points].every((id) => entry.participants.some((p) => p.id === id)),
    );
    const current = fit?.constraints?.find(
      (row) =>
        row.kind === 'continuous_rating' &&
        row.quantity === 'current' &&
        row.unit === 'A' &&
        row.domain === 'dc' &&
        !row.conditions?.length,
    )?.value;
    const voltage = fit?.constraints?.find(
      (row) =>
        row.kind === 'absolute_maximum' &&
        row.quantity === 'voltage' &&
        row.unit === 'V' &&
        row.domain === 'dc' &&
        !row.conditions?.length,
    )?.value;
    return statusOf([
      compare(points.size >= 2 ? true : undefined),
      compare(current === undefined ? undefined : bankCurrent <= current),
      compare(
        voltage === undefined
          ? undefined
          : (combinedFault?.working_voltage_v.max ?? baseVolts ?? 0) <= voltage,
      ),
    ]);
  });
  const railLayout = consume(
    railRecord,
    'physical_connection_model',
    railRecord.physical_connection_model,
    factIds,
  );
  const railContacts = consume(
    railRecord,
    'conductive_relationships',
    railRecord.conductive_relationships,
    factIds,
  );
  const railState = statusOf([
    ...railStates,
    compare([...outsidePoints.values()].every((owners) => owners.size === 1)),
    compare(
      railLayout && railContacts
        ? railContacts.every(
            (contact) =>
              new Set(
                contact.participants.map(
                  (participant) =>
                    railLayout.terminals.find((terminal) => terminal.point_id === participant.id)
                      ?.conductor,
                ),
              ).size === 1 &&
              contact.participants.every(
                (participant) =>
                  participant.kind === 'connection_point' &&
                  railLayout.terminals.some((terminal) => terminal.point_id === participant.id),
              ),
          )
        : undefined,
    ),
  ]);
  decide(
    'storage-rail:' + rail.id,
    railState,
    'installed_storage_aggregate_rail',
    'Rated physical rails join the explicit string ends to the external storage pair with unique terminal occupancy.',
    {
      rail_binding_id: rail.id,
      terminals: [...railTerminals].map(([pole, ids]) => ({ pole, point_ids: [...ids] })),
    },
    factIds,
    [proof.assumption_id],
  );
  return {
    status: statusOf([bankState, railState, ...stringStates]),
    open_string_ids: proof.strings
      .filter((row, i) => open.has(row.id) && stringStates[i] === 'satisfied')
      .map((row) => row.id),
    maximum_clearing_s:
      clearingTimes.length === proof.strings.length ? Math.max(...clearingTimes) : undefined,
    // Under a combined fault the total feed is bounded by the qualified
    // project loop. Continuous sizing remains the feasible coincident duty.
    protected_conductor_minimum_a:
      protectorRatings.length === proof.strings.length
        ? protectorRatings.reduce((total, value) => total + value, 0)
        : undefined,
    fault: stringFault,
    evidence: factIds,
  };
}
