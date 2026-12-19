import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { qualifyCircuitServiceEvent } from './circuit-sizing.js';
import { projectWitness } from './circuit-demand-evidence.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { circuitTerminationChecks, type FittedConductorRun } from './installed-circuit.js';
import { storagePhysicalBinding, type InstalledPowerBinding } from './installed-power-topology.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { statusOf } from './nominal-domain-semantics.js';
import { appliesToParallelStock, parallelPoleBounds } from './parallel-conductor-bounds.js';

const poles = ['positive', 'negative'] as const;

const limit = (demand: number, rating?: number): PassportStatus =>
  rating === undefined ? 'unresolved' : demand <= rating ? 'satisfied' : 'blocked';

export function parallelPhysicalBinding(
  context: InstalledSystemContext,
  aliases: ReadonlyMap<string, string>,
  endpoint: string,
) {
  const external = context.topology.source_protection?.external_source_bindings?.find(
    ({ domain_id }) => domain_id === endpoint,
  );
  return storagePhysicalBinding(context, aliases.get(endpoint) ?? external?.binding_id ?? endpoint);
}

function publication(
  context: InstalledSystemContext,
  binding: InstalledPowerBinding,
  sourceRef: string,
) {
  const record = context.componentFor(binding.instance_id);
  return (
    context.canUse(record, 'physical_connection_model') &&
    record.source_refs?.some(
      ({ id, content_hash }) =>
        id === sourceRef &&
        typeof content_hash === 'string' &&
        /^sha256:[a-f0-9]{64}$/.test(content_hash),
    )
  );
}

export function parallelPoles(
  context: InstalledSystemContext,
  run: FittedConductorRun,
  aliases: ReadonlyMap<string, string>,
  evidence: string[],
) {
  const extrasByPole = run.parallel_feeder?.additional_legs ?? [];
  const bindingFor = (id: string) => parallelPhysicalBinding(context, aliases, id);
  return poles.map((conductor) => {
    const primary = conductor === 'positive' ? run.outgoing : run.return_leg;
    const baseTerms = (conductor === 'positive' ? run.terminations : run.return_terminations) ?? [];
    const extras = extrasByPole.filter((row) => row.conductor === conductor);
    const legs = primary ? [primary, ...extras.map(({ leg }) => leg)] : [];
    const terms = [baseTerms, ...extras.map(({ terminations }) => terminations)];
    const bindings = baseTerms.map(({ endpoint_id }) => bindingFor(endpoint_id));
    const points = bindings.map((binding) => {
      const selected = terms.map((list) =>
        list.find(({ endpoint_id }) => bindingFor(endpoint_id)?.id === binding?.id),
      );
      const ids = selected.map((term) => term?.point_id);
      const record = binding && context.componentFor(binding.instance_id);
      const model =
        record &&
        context.consume(
          record,
          'physical_connection_model',
          record.physical_connection_model,
          evidence,
        );
      if (!binding || !record || !model || ids.some((id) => !id)) {
        return { binding, selected, ratings: [], status: 'unresolved' as const };
      }
      const group = model.groups.find(({ port_id }) => port_id === binding.port_id);
      const ratings = selected.map((term, index) => {
        const point = record.connection_points?.find(({ id }) => id === term?.point_id);
        if (!point) return;
        const owned = context.consume(record, 'connection_points.' + point.id, point, evidence);
        if (!context.currentTerminalRatings) return owned?.termination_rating;
        const thermal = legs[index]?.thermal;
        return context.qualifyTerminal(
          record,
          `connection_points.${point.id}.termination_rating`,
          owned?.termination_rating,
          thermal && projectWitness(context, thermal.assumption_id) ? thermal.ambient_c : undefined,
          evidence,
        )?.rating;
      });
      if (
        new Set(ids).size !== ids.length ||
        selected.some((term) => term?.conductor !== conductor) ||
        !ids.every(
          (id) =>
            group?.terminal_ids.includes(id!) &&
            model.terminals.some((t) => t.point_id === id && t.conductor === conductor),
        )
      )
        return { binding, selected, ratings, status: 'blocked' as const };
      if (!extras.length) return { binding, selected, ratings, status: 'satisfied' as const };
      const approvals =
        model.parallel_dc_connections?.filter(
          (row) =>
            row.port_id === binding.port_id &&
            row.conductor === conductor &&
            ids.every((id) => row.point_ids.includes(id!)) &&
            publication(context, binding, row.source_ref_id),
        ) ?? [];
      const permission = approvals[0];
      const relationship =
        permission &&
        context
          .consume(record, 'conductive_relationships', record.conductive_relationships, evidence)
          ?.find(({ id }) => id === permission.relationship_id);
      return {
        binding,
        selected,
        ratings,
        permission,
        relationship,
        status:
          approvals.length > 1 || permission?.disposition === 'prohibited'
            ? ('blocked' as const)
            : !relationship
              ? ('unresolved' as const)
              : ids.every((id) =>
                    relationship.participants.some(
                      (p) => p.kind === 'connection_point' && p.id === id,
                    ),
                  )
                ? ('satisfied' as const)
                : ('blocked' as const),
      };
    });
    return { conductor, legs, terms, points };
  });
}

export function qualifiedSharedCurrent(
  context: InstalledSystemContext,
  run: FittedConductorRun,
  aliases: ReadonlyMap<string, string>,
  evidence: string[],
) {
  const fitted = run.parallel_feeder!;
  const sharing = fitted.shared_current;
  const hasBasis = (id: string) => projectWitness(context, id);
  if (!sharing || !hasBasis(fitted.assumption_id)) return { status: 'unresolved' as const };
  const {
    aggregate_current_a: aggregate,
    sending_voltage_v: sending,
    maximum_drop_v: budget,
  } = sharing;
  if (!run.return_leg || run.fault_return_wire_edge_id || sending <= budget || aggregate < 0)
    return { status: 'blocked' as const };

  const wire = context.edges.get(run.wire_edge_id);
  const envelope = wire && context.endpointDomain(wire.from);
  const ends = wire && [wire.from, wire.to];
  if (!ends || envelope?.kind === 'ac' || envelope?.nominal_voltage_v !== sending)
    return { status: 'blocked' as const };
  const ports = ends.map((id) => parallelPhysicalBinding(context, aliases, id));
  const equipment =
    sharing.equipment_binding_id && ends.includes(sharing.equipment_binding_id)
      ? parallelPhysicalBinding(context, aliases, sharing.equipment_binding_id)
      : undefined;
  const acRoute = context.request.requirements.supplies.find(
    ({ id, edge_ids }) =>
      (id === 'ac.coupling.inversion' || id === 'ac.coupling.charge') &&
      edge_ids.includes(run.wire_edge_id),
  );
  const exactPower =
    sharing.equipment_binding_id === 'storage.dc'
      ? context.topology.dc_dispatch &&
        Math.abs(context.topology.dc_dispatch.storage_current_a) * sending
      : equipment && acRoute
        ? acRoute.id === 'ac.coupling.inversion' && wire?.to === sharing.equipment_binding_id
          ? context.topology.ac_system?.flow.inverter_input_w
          : context.topology.ac_system?.flow.charger_output_w
        : undefined;
  const operatingCurrent: PassportStatus =
    exactPower === undefined
      ? 'unresolved'
      : limit(exactPower / (sending - budget), aggregate + Number.EPSILON * Math.max(1, aggregate));
  const shutdown =
    equipment &&
    context
      .componentFor(equipment.instance_id)
      .physical_connection_model?.parallel_dc_shutdown?.find(
        (row) =>
          row.port_id === equipment.port_id && publication(context, equipment, row.source_ref_id),
      );
  const intervention =
    shutdown && sharing.loss_of_leg_assumption_id && hasBasis(sharing.loss_of_leg_assumption_id)
      ? shutdown
      : undefined;
  const response: PassportStatus = !intervention
    ? 'unresolved'
    : limit(aggregate, intervention.maximum_current_a);
  const details = parallelPoles(context, run, aliases, evidence).map(
    ({ conductor, legs, terms, points }) => {
      const thermalRange = sharing.conductor_temperature_c;
      const bounds =
        hasBasis(sharing.resistance_assumption_id) &&
        legs.every(
          (leg) =>
            appliesToParallelStock(leg, sharing.conductor_profile) &&
            leg.thermal?.ambient_c === sharing.ambient_c,
        )
          ? parallelPoleBounds(
              legs,
              conductor === 'positive' ? sharing.positive_contacts : sharing.negative_contacts,
              sharing.conductor_temperature_c,
              hasBasis,
            )
          : undefined;
      const currents = bounds?.fractions.map((fraction) => fraction * aggregate);
      const pointStatus = points.map((point) => {
        const { relationship, ratings } = point;
        const rating = (kind: 'continuous_rating' | 'absolute_maximum', unit: 'A' | 'V') =>
          relationship?.constraints?.find(
            (row) =>
              row.kind === kind &&
              row.unit === unit &&
              row.domain === 'dc' &&
              row.quantity === (unit === 'A' ? 'current' : 'voltage') &&
              !row.conditions?.length &&
              typeof row.value === 'number',
          )?.value as number | undefined;
        return statusOf([
          point.status,
          ...(legs.length === 2
            ? [
                limit(aggregate, rating('continuous_rating', 'A')),
                limit(sending, rating('absolute_maximum', 'V')),
              ]
            : []),
          ...point.selected.map((term, index) => {
            if (!term || !legs[index]) return 'unresolved' as const;
            const checks = circuitTerminationChecks(
              { ...legs[index], conductor_temperature_c: thermalRange?.max },
              term,
              ratings[index],
              sending,
              'dc',
              sharing.ambient_c,
              undefined,
              currents?.[index],
              context.currentTerminalRatings,
            );
            return statusOf([
              ...Object.entries(checks).flatMap(([kind, status]) =>
                kind === 'fault_withstand' ? [] : [status],
              ),
              ...(ratings[index]?.additional_conditions?.length ? ['unresolved' as const] : []),
            ]);
          }),
        ]);
      });
      const timed =
        legs.length === 2 &&
        intervention &&
        qualifyCircuitServiceEvent(
          {
            current_a: aggregate,
            duration_s: intervention.maximum_response_s,
            kind: 'single_event',
          },
          legs.flatMap((leg, i) => [
            {
              owner:
                i === 0
                  ? 'primary'
                  : fitted.additional_legs.find((item) => item.conductor === conductor)!.id,
              evidence_id: leg.thermal?.assumption_id ?? '',
              current_a: correctedConductorAmpacity(leg, hasBasis) ?? null,
              service_transient: leg.thermal?.service_transient?.source.locator
                ? leg.thermal.service_transient
                : undefined,
            },
            ...points.map((point) => ({
              owner: point.selected[i]?.point_id ?? '',
              evidence_id: point.binding?.id ?? '',
              current_a: point.ratings[i]?.continuous_a ?? null,
              service_transient: point.ratings[i]?.service_transient,
            })),
          ]),
        );
      const survived = timed
        ? { event: timed.event, equipment: timed.equipment, status: timed.status }
        : null;
      return {
        conductor,
        terminal_positions: terms.map((list) =>
          list.map(({ endpoint_id, point_id }) => ({ endpoint_id, point_id: point_id ?? null })),
        ),
        contact_resistance:
          (conductor === 'positive' ? sharing.positive_contacts : sharing.negative_contacts) ??
          null,
        maximum_equivalent_ohm: bounds?.maximum_equivalent_ohm ?? null,
        maximum_surviving_leg_ohm: bounds?.maximum_single_leg_ohm ?? null,
        maximum_fractions: bounds?.fractions ?? null,
        continuous_duty_a: currents ?? null,
        continuous_ampacity_a: legs.map((leg) => correctedConductorAmpacity(leg, hasBasis) ?? null),
        loss_of_leg: survived,
        status: statusOf([
          points.length !== 2 ||
          points.some(({ binding }) => !binding) ||
          ports.some((port) => !port)
            ? 'unresolved'
            : ports.every((port) => points.some(({ binding }) => binding?.id === port?.id))
              ? 'satisfied'
              : 'blocked',
          legs.length === terms.length && legs.length <= 2 ? 'satisfied' : 'unresolved',
          ...pointStatus,
          ...legs.map((leg, i) =>
            leg.thermal && hasBasis(leg.thermal.assumption_id) && currents
              ? statusOf([
                  limit(currents[i]!, correctedConductorAmpacity(leg, hasBasis)),
                  limit(sending, leg.insulation_voltage_v),
                ])
              : ('unresolved' as const),
          ),
          ...(legs.length === 2 ? [survived?.status ?? 'unresolved'] : []),
        ]),
      };
    },
  );
  const drop = details.every((pole) => pole.maximum_equivalent_ohm !== null)
    ? aggregate * details.reduce((sum, pole) => sum + pole.maximum_equivalent_ohm!, 0)
    : null;
  const [positive, negative] = details;
  // Size the surviving conductor at the same constant-power drop budget
  // through interruption. Losing either pole's second leg is a single event.
  const lossOfLegDrop =
    drop === null
      ? null
      : aggregate *
        Math.max(
          positive!.maximum_surviving_leg_ohm! + negative!.maximum_equivalent_ohm!,
          positive!.maximum_equivalent_ohm! + negative!.maximum_surviving_leg_ohm!,
        );
  const receiving = drop === null ? null : sending - drop;
  const devices = ports.map((binding, index) => {
    const record = binding && context.componentFor(binding.instance_id);
    const port =
      record &&
      context.consume(
        record,
        'ports.' + binding!.port_id,
        record.ports?.find(({ id }) => id === binding?.port_id),
        evidence,
      );
    if (!port || receiving === null)
      return { binding_id: binding?.id ?? null, status: 'unresolved' as const };
    // A scalar DC nominal value does not specify a lower operating voltage.
    const voltage = port.voltage_v;
    const operatingEnvelope = port.circuit_operating_envelopes?.find(
      (row) =>
        row.use === (index === 1 ? 'load' : 'source') &&
        row.source_ref_ids.every((id) => record?.source_refs?.some((ref) => ref.id === id)),
    );
    const minimum =
      typeof voltage === 'object' && voltage ? voltage.min : operatingEnvelope?.voltage_v.min;
    const maximum =
      typeof voltage === 'object' && voltage ? voltage.max : operatingEnvelope?.voltage_v.max;
    const current =
      typeof port.current_a === 'object' ? port.current_a?.max : (port.current_a ?? undefined);
    // A reversible installation must support the same worst receiving voltage
    // at whichever end is receiving in the modeled directed view.
    const requiredVoltage = index === 1 ? sending - Math.max(drop!, lossOfLegDrop!) : sending;
    return {
      binding_id: binding!.id,
      receiving_voltage_v: requiredVoltage,
      minimum_voltage_v: minimum ?? null,
      maximum_current_a: current ?? null,
      status: statusOf([
        limit(aggregate, current),
        limit(requiredVoltage, maximum),
        minimum === undefined ? 'unresolved' : requiredVoltage < minimum ? 'blocked' : 'satisfied',
      ]),
    };
  });
  return {
    status: statusOf([
      response,
      operatingCurrent,
      drop === null ? 'unresolved' : limit(drop, budget),
      lossOfLegDrop === null ? 'unresolved' : limit(lossOfLegDrop, budget),
      ...details.map(({ status }) => status),
      ...devices.map(({ status }) => status),
    ]),
    aggregate_current_a: aggregate,
    independently_routed_current_a:
      exactPower === undefined ? null : exactPower / (sending - budget),
    receiving_voltage_v: receiving,
    maximum_loop_drop_v: drop,
    maximum_loss_of_leg_drop_v: lossOfLegDrop,
    conductor_temperature_c: sharing.conductor_temperature_c ?? null,
    ambient_c: sharing.ambient_c,
    poles: details,
    devices,
    shutdown: intervention
      ? {
          binding_id: equipment!.id,
          mode: intervention.mode,
          source_ref_id: intervention.source_ref_id,
          maximum_response_s: intervention.maximum_response_s,
          post_event_current_a: 0,
          availability: 'unavailable_until_reset',
        }
      : null,
  };
}

/** A fault is allowed to concentrate in either leg. Thermal sharing is
 * evaluated independently of the continuous resistance distribution. */
export function parallelFaultWithstand(
  context: InstalledSystemContext,
  run: FittedConductorRun,
  aliases: ReadonlyMap<string, string>,
  exposure: { voltage: number; seconds: number; energy: number; timeConstantMs: number },
  evidence: string[],
) {
  const { voltage, seconds, energy, timeConstantMs } = exposure;
  return parallelPoles(context, run, aliases, evidence).map(({ conductor, legs, points }) => ({
    conductor,
    legs: legs.map((leg, index) => ({
      ampacity_a: correctedConductorAmpacity(leg, (id) => projectWitness(context, id)) ?? null,
      withstand_a2s: leg.thermal?.withstand_a2s ?? null,
      maximum_clearing_s: leg.thermal?.maximum_clearing_s ?? null,
      status: statusOf([
        limit(voltage, leg.insulation_voltage_v),
        leg.thermal && projectWitness(context, leg.thermal.assumption_id)
          ? statusOf([
              limit(seconds, leg.thermal.maximum_clearing_s),
              limit(energy, leg.thermal.withstand_a2s),
            ])
          : 'unresolved',
        ...points.map((point) =>
          statusOf([
            limit(voltage, point.ratings[index]?.working_voltage_v),
            limit(energy, point.ratings[index]?.withstand_a2s),
          ]),
        ),
      ]),
    })),
    terminations: points.map(({ binding, permission, relationship, selected, status }) => ({
      binding_id: binding?.id ?? null,
      point_ids: selected.map((item) => item?.point_id ?? null),
      relationship_id: relationship?.id ?? null,
      relationship_fault: permission?.fault ?? null,
      status:
        legs.length === 1
          ? status
          : statusOf([
              status,
              limit(voltage, permission?.fault?.working_voltage_v),
              limit(seconds, permission?.fault?.maximum_s),
              limit(energy, permission?.fault?.maximum_a2s),
              limit(timeConstantMs, permission?.fault?.maximum_dc_time_constant_ms),
            ]),
    })),
  }));
}
