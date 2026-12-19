import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentConnectionPoint, ComponentLibraryRecord } from './component-library.js';
import type { DcDesignFault, DcDesignInstallationBasis } from './dc-system-design-contracts.js';
import {
  circuitTerminationChecks,
  type ConductorLeg,
  type FittedConductorRun,
  type Termination,
} from './installed-circuit.js';
import type { InstalledPowerBinding } from './installed-power-topology.js';
import { statusOf } from './nominal-domain-semantics.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { FittedWiringHandoff } from './product-selection-handoff.js';
import type { ChooseDesignOption } from './dc-system-design-search.js';
import { overlappingFittedReturns } from './fitted-return-ownership.js';
import {
  applicableTerminalRating,
  terminalExpectedDomain,
} from './terminal-rating-applicability.js';

type Endpoint = {
  binding: InstalledPowerBinding;
  record: ComponentLibraryRecord;
  occupied_points?: ReadonlySet<string>;
};
type Lead = {
  wire: { id: string; from: string; to: string };
  voltage_v: number;
  design_current_a: number;
  positive_current_a?: number | null;
  negative_current_a?: number | null;
  parallel_owner_id?: string;
  independent_parallel_faults?: true;
  case_currents_a: readonly number[];
  physical_id: string;
  fault?: DcDesignFault;
  /** Extra legs are allocated and rated at full duty without double-counting
   * the common feeder's actual entering or outgoing aggregate. */
  excludes_aggregate?: true;
};
type Attachment = { term: Termination; lead: Lead; entering: boolean; leg: ConductorLeg };
type Decision = {
  binding_id: string;
  conductor: Termination['conductor'];
  component_id: string;
  status: PassportStatus;
  attachments: {
    physical_wire_id: string;
    point_id: string | null;
    current_a: number | null;
    status: PassportStatus;
  }[];
  aggregate_a: number | null;
  relationship_id: string | null;
  rating_a: number | null;
  reason: string;
};

function candidates(endpoint: Endpoint, conductor: Termination['conductor']) {
  const model = endpoint.record.physical_connection_model;
  const ids = model?.groups.find(
    (group) => group.port_id === endpoint.binding.port_id,
  )?.terminal_ids;
  return (endpoint.record.connection_points ?? [])
    .filter(
      (point) =>
        point.connection_kind !== 'cartridge_contact' &&
        ids?.includes(point.id) &&
        model?.terminals.some(
          (terminal) => terminal.point_id === point.id && terminal.conductor === conductor,
        ),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function attachmentCurrent(lead: Lead, conductor: Termination['conductor']) {
  const current = conductor === 'positive' ? lead.positive_current_a : lead.negative_current_a;
  return current === undefined ? lead.design_current_a : current;
}

function qualify(
  point: ComponentConnectionPoint,
  record: ComponentLibraryRecord,
  attachment: Attachment,
  basis: DcDesignInstallationBasis,
  verified: boolean,
  independentlyCheckedFault: boolean,
  currentTerminalRatings: boolean,
) {
  const rating = !verified
    ? undefined
    : currentTerminalRatings
      ? applicableTerminalRating(
          record,
          point.termination_rating,
          basis.ambient_c,
          () => true,
          terminalExpectedDomain(record, point),
        )?.rating
      : point.termination_rating;
  const { term, leg, lead } = attachment;
  const termination: Termination = {
    endpoint_id: term.endpoint_id,
    point_id: point.id,
    conductor: term.conductor,
    ...(rating?.torque_nm ? { torque_nm: (rating.torque_nm.min + rating.torque_nm.max) / 2 } : {}),
    ...(rating?.mating_family
      ? { mating_family: rating.mating_family, mating_verified: true }
      : {}),
  };
  const envelope = lead.fault ?? basis.fault;
  const fault = envelope && envelope.prospective_a.max ** 2 * envelope.maximum_clearing_s;
  const checks = circuitTerminationChecks(
    leg,
    termination,
    rating,
    lead.fault?.working_voltage_v.max ?? lead.voltage_v,
    'dc',
    basis.ambient_c,
    fault,
    attachmentCurrent(lead, term.conductor) ?? undefined,
    currentTerminalRatings,
  );
  const status = statusOf([
    ...Object.entries(checks).flatMap(([kind, state]) =>
      (independentlyCheckedFault || lead.independent_parallel_faults) && kind === 'fault_withstand'
        ? []
        : [state],
    ),
    ...(rating?.additional_conditions?.length ? ['unresolved' as const] : []),
  ]);
  return { termination, status };
}

/** Each physical conductor consumes one distinct field attachment. The two
 * directed views of the same storage cable consume the same attachment.
 * Exact point membership and a rated internal conductive relationship are
 * independent of sharing a logical port or nominal voltage. */
export function checkDcAttachments(
  handoff: FittedWiringHandoff,
  endpoints: ReadonlyMap<string, Endpoint>,
  bindings: readonly InstalledPowerBinding[],
  records: ReadonlyMap<string, ComponentLibraryRecord>,
  leads: ReadonlyMap<string, Lead>,
  basis: DcDesignInstallationBasis,
  choose: ChooseDesignOption,
  independentlyCheckedFault = false,
  requireExactReturnOwnership = false,
  currentTerminalRatings = false,
): { decisions: Decision[]; handoff: FittedWiringHandoff } {
  const overlappingReturns = requireExactReturnOwnership
    ? overlappingFittedReturns(handoff)
    : undefined;
  const allRuns = [
    ...(handoff.fitted_conductors ?? []),
    ...(handoff.installed_circuits ?? []).flatMap((circuit) => circuit.runs),
  ];
  const groups = new Map<string, { endpoint: Endpoint; rows: Attachment[] }>();
  for (const run of allRuns) {
    const original = leads.get(run.wire_edge_id)!;
    const current = run.fault_exposure?.scope === 'concurrent_feeds';
    const shared = run.parallel_feeder?.sharing_basis === 'bounded_resistance_sharing';
    // The installed source proof checks each primary terminal for shared and
    // single-conductor fits. The conservative full-duty path still relies on
    // the ordinary attachment withstand check for that primary terminal.
    const parent =
      shared || (current && !run.parallel_feeder)
        ? { ...original, independent_parallel_faults: true as const }
        : original;
    const parallel =
      run.parallel_feeder?.additional_legs.map(
        (extra) =>
          [
            extra.terminations,
            extra.leg,
            {
              ...parent,
              physical_id: extra.id,
              excludes_aggregate: true as const,
              ...(current ? { parallel_owner_id: parent.physical_id } : {}),
            },
          ] as const,
      ) ?? [];
    for (const [terms, leg, lead] of [
      ...(['positive', 'negative'] as const).map(
        (pole) =>
          [
            pole === 'positive' ? run.terminations : run.return_terminations,
            pole === 'positive' ? run.outgoing : run.return_leg,
            current &&
            run.parallel_feeder?.additional_legs.some(({ conductor }) => conductor === pole)
              ? { ...parent, parallel_owner_id: parent.physical_id }
              : parent,
          ] as const,
      ),
      ...parallel,
    ] as const) {
      for (const term of terms ?? []) {
        const binding = bindings.find((b) => b.id === term.endpoint_id);
        const record = binding && records.get(binding.instance_id);
        const endpoint =
          endpoints.get(term.endpoint_id) ?? (binding && record ? { binding, record } : undefined);
        if (!endpoint || !leg) continue;
        const key = JSON.stringify([
          endpoint.binding.instance_id,
          endpoint.binding.port_id,
          term.conductor,
        ]);
        if (!groups.has(key)) groups.set(key, { endpoint, rows: [] });
        const entering =
          term.conductor === 'negative'
            ? term.endpoint_id === run.return_endpoints?.[0]
            : term.endpoint_id === lead.wire.to;
        groups.get(key)!.rows.push({ term, lead, entering, leg });
      }
    }
  }
  const replacements = new Map<Termination, Termination>();
  const decisions: Decision[] = [];
  for (const { endpoint, rows } of groups.values()) {
    const conductor = rows[0]!.term.conductor;
    const verified = hasCurrentCanonicalVerification(endpoint.record);
    const points = candidates(endpoint, conductor);
    const physical = new Map<string, Attachment[]>();
    for (const row of rows) {
      const prior = physical.get(row.lead.physical_id) ?? [];
      physical.set(row.lead.physical_id, [...prior, row]);
    }
    const attachments = [...physical.values()];
    const ids = new Set(points.map((point) => point.id));
    const rails =
      endpoint.record.conductive_relationships?.filter(
        (r) =>
          r.participants.length >= 2 &&
          r.participants.every((p) => p.kind === 'connection_point' && ids.has(p.id)),
      ) ?? [];
    const rail =
      attachments.length > 1
        ? choose('rail:' + endpoint.binding.id + ':' + conductor, rails, (r) => r.id)
        : undefined;
    const available = rail
      ? points.filter(
          (point) =>
            rail.participants.some((p) => p.id === point.id) &&
            !endpoint.occupied_points?.has(point.id),
        )
      : points.filter((point) => !endpoint.occupied_points?.has(point.id));
    const byCurrent = rail?.constraints?.filter(
      (r) =>
        r.kind === 'continuous_rating' &&
        r.quantity === 'current' &&
        r.unit === 'A' &&
        r.domain === 'dc' &&
        !r.conditions?.length &&
        typeof r.value === 'number',
    );
    const rating = verified && byCurrent?.length === 1 ? byCurrent[0]!.value! : null;
    const byVoltage = rail?.constraints?.filter(
      (r) =>
        r.kind === 'absolute_maximum' &&
        r.quantity === 'voltage' &&
        r.unit === 'V' &&
        r.domain === 'dc' &&
        !r.conditions?.length &&
        typeof r.value === 'number',
    );
    const voltageRating = verified && byVoltage?.length === 1 ? byVoltage[0]!.value! : null;

    const maxVoltage = Math.max(
      ...rows.map(({ lead }) => lead.fault?.working_voltage_v.max ?? lead.voltage_v),
    );
    const unknownReturnDuty =
      conductor === 'negative' && rows.some(({ lead }) => overlappingReturns?.has(lead.wire.id));
    const aggregate = unknownReturnDuty
      ? null
      : Math.max(
          0,
          ...rows[0]!.lead.case_currents_a.map((_, index) =>
            Math.max(
              ...[true, false].map((entering) =>
                rows
                  .filter((row) => row.entering === entering && !row.lead.excludes_aggregate)
                  .reduce((sum, row) => sum + row.lead.case_currents_a[index]!, 0),
              ),
            ),
          ),
        );
    // Reserve the two explicitly permitted positions together. Ordinary
    // conductors can still take other points on the same rated relationship.
    const reserved = new Map<string, string>();
    const pairOwners = new Set(
      rows.flatMap(({ lead }) => (lead.parallel_owner_id ? [lead.parallel_owner_id] : [])),
    );
    if (verified && rail) {
      for (const owner of pairOwners) {
        const compatible =
          endpoint.record.physical_connection_model?.parallel_dc_connections?.filter(
            (row) =>
              row.port_id === endpoint.binding.port_id &&
              row.conductor === conductor &&
              row.disposition === 'permitted' &&
              row.relationship_id === rail.id &&
              row.point_ids.every((id) => !reserved.has(id) && available.some((p) => p.id === id)),
          ) ?? [];
        const pair = choose(
          'parallel-positions:' + endpoint.binding.id + ':' + conductor + ':' + owner,
          compatible,
          ({ point_ids }) => [...point_ids].sort().join('/'),
        );
        for (const id of pair?.point_ids ?? []) reserved.set(id, owner);
      }
    }
    const assignedOwners = new Set(reserved.values());
    const fitsReservation = (point: string, owner: string | undefined) => {
      const assigned = reserved.get(point);
      return assigned !== undefined ? assigned === owner : !owner || !assignedOwners.has(owner);
    };
    // Augmenting paths make allocation independent of first-fit terminal order.
    // Only published compatible placements are eligible for an affirmative match.
    const limits = attachments.map((items) =>
      available.map((point) => ({
        point,
        status: fitsReservation(point.id, items[0]!.lead.parallel_owner_id)
          ? statusOf(
              items.map(
                (item) =>
                  qualify(
                    point,
                    endpoint.record,
                    item,
                    basis,
                    verified,
                    independentlyCheckedFault,
                    currentTerminalRatings,
                  ).status,
              ),
            )
          : ('blocked' as const),
      })),
    );
    const assignment = new Map<number, number>();
    const place = (index: number, seen: Set<number>, optimistic: boolean): boolean => {
      for (const [point, result] of limits[index]!.entries()) {
        if (
          seen.has(point) ||
          (optimistic ? result.status === 'blocked' : result.status !== 'satisfied')
        )
          continue;
        seen.add(point);
        const other = assignment.get(point);
        if (other === undefined || place(other, seen, optimistic)) {
          assignment.set(point, index);
          return true;
        }
      }
      return false;
    };
    const complete = attachments.every((_, index) => place(index, new Set(), false));
    let placement: PassportStatus = complete ? 'satisfied' : 'unresolved';
    if (!complete && verified && (rail || available.length >= attachments.length)) {
      assignment.clear();
      if (!attachments.every((_, index) => place(index, new Set(), true))) placement = 'blocked';
    }
    const assignments = attachments.map((items, index) => {
      const point = available[[...assignment].find(([, i]) => i === index)?.[0] ?? -1];
      const qualifications = point
        ? items.map((item) =>
            qualify(
              point,
              endpoint.record,
              item,
              basis,
              verified,
              independentlyCheckedFault,
              currentTerminalRatings,
            ),
          )
        : [];
      for (const [i, item] of items.entries()) {
        const fitted = qualifications[i];
        replacements.set(
          item.term,
          fitted?.status === 'satisfied'
            ? fitted.termination
            : {
                endpoint_id: item.term.endpoint_id,
                conductor: item.term.conductor,
                ...(fitted?.termination.point_id ? { point_id: fitted.termination.point_id } : {}),
              },
        );
      }
      const currents = items.map(({ lead, term }) => attachmentCurrent(lead, term.conductor));
      return {
        physical_wire_id: items[0]!.lead.physical_id,
        point_id: point?.id ?? null,
        current_a: currents.some((current) => current === null)
          ? null
          : Math.max(...(currents as number[])),
        status: qualifications.length ? statusOf(qualifications.map((r) => r.status)) : placement,
      };
    });
    const port = verified
      ? endpoint.record.ports?.find((p) => p.id === endpoint.binding.port_id)
      : undefined;
    const absoluteCurrent =
      typeof port?.current_a === 'number' ? port.current_a : port?.current_a?.max;
    const portStatus =
      aggregate === null
        ? 'unresolved'
        : absoluteCurrent !== undefined && aggregate > absoluteCurrent
          ? 'blocked'
          : 'satisfied';
    const distribution =
      attachments.length < 2
        ? 'satisfied'
        : (rating !== null && aggregate !== null && aggregate > rating) ||
            (voltageRating !== null && maxVoltage > voltageRating)
          ? 'blocked'
          : rail && rating !== null && voltageRating !== null && aggregate !== null
            ? 'satisfied'
            : 'unresolved';
    decisions.push({
      binding_id: endpoint.binding.id,
      conductor,
      component_id: endpoint.record.id,
      status: statusOf([placement, distribution, portStatus]),
      attachments: assignments,
      aggregate_a: aggregate,
      relationship_id: rail?.id ?? null,
      rating_a: rating,
      reason: unknownReturnDuty
        ? 'Distinct return conductors share endpoints without an established radial current allocation.'
        : 'Independent rated terminals and, where shared, an exact rated internal conductive group.',
    });
  }
  const allocate = (run: FittedConductorRun) => ({
    ...run,
    ...(run.parallel_feeder
      ? {
          parallel_feeder: {
            ...run.parallel_feeder,
            additional_legs: run.parallel_feeder.additional_legs.map((extra) => ({
              ...extra,
              terminations: extra.terminations.map((term) => replacements.get(term) ?? term),
            })),
          },
        }
      : {}),
    ...(run.terminations
      ? { terminations: run.terminations.map((term) => replacements.get(term) ?? term) }
      : {}),
    ...(run.return_terminations
      ? {
          return_terminations: run.return_terminations.map(
            (term) => replacements.get(term) ?? term,
          ),
        }
      : {}),
  });
  const fitted_conductors = (handoff.fitted_conductors ?? []).map(allocate);
  const installed_circuits = (handoff.installed_circuits ?? []).map((circuit) => ({
    ...circuit,
    runs: circuit.runs.map(allocate),
  }));
  const connection_verifications = (handoff.connection_verifications ?? []).flatMap((row) => {
    const joined = fitted_conductors
      .flatMap((run) => run.terminations ?? [])
      .filter((term) => term.endpoint_id === row.binding_id);
    const terminal = joined.length === 1 ? joined[0] : undefined;
    if (!terminal?.point_id || !terminal.mating_verified) return [];
    return [
      {
        binding_id: row.binding_id,
        verification: {
          ...row.verification,
          assignments: [{ point_id: terminal.point_id, conductor: terminal.conductor }],
        },
      },
    ];
  });
  return {
    decisions,
    handoff: {
      ...handoff,
      fitted_conductors,
      installed_circuits,
      connection_verifications,
    },
  };
}
