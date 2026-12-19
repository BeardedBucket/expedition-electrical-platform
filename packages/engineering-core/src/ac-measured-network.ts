import { correctedConductorAmpacity } from './conductor-ampacity.js';
import type { AcOperatingState, InstalledAcSystem } from './ac-design-contracts.js';
import { acPointConductor, acTerminalRating, qualifiedAcProfile } from './ac-design-fitting.js';
import { acContactRatingAt } from './ac-rating-applicability.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { ServiceTransientLimit } from './circuit-sizing.js';
import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { Termination } from './installed-circuit.js';
import type { TerminalRatingResolver } from './terminal-rating-applicability.js';

type Conductor = 'ac_line' | 'ac_line_2' | 'ac_neutral';
type Installation = Pick<InstalledAcSystem, 'equipment' | 'leads' | 'requirements'>;
const key = (end: Termination) => end.endpoint_id + '/' + end.point_id;

/** Common measured AC network for the supported operating regimes. Stock,
 * interfaces, passive paths and static modes retain their exact owners. */
export function measuredAcNetwork(
  system: Installation,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
  measurements: DcFittedOperationBasis,
  scheduled: boolean,
  timely: (rating: ServiceTransientLimit | undefined) => boolean,
  complete: boolean,
  terminalRating?: TerminalRatingResolver,
) {
  const design = system.requirements;
  const equipment = new Map(
    system.equipment.map(({ instance_id, component_id }) => [
      instance_id,
      catalog.get(component_id),
    ]),
  );
  const source =
    point.source === 'shore' || point.source === 'generator'
      ? design.sources[point.source]
      : undefined;
  const span = (value: number) => ({ min: value, max: value });
  const enclosure = (ranges: readonly ReturnType<typeof span>[]) => ({
    min: Math.min(...ranges.map(({ min }) => min)),
    max: Math.max(...ranges.map(({ max }) => max)),
  });
  const inverters =
    point.source === 'inverter'
      ? [...equipment.values()].flatMap((record) => {
          const profile = qualifiedAcProfile(record);
          return profile?.inversion ? [profile.inversion] : [];
        })
      : [];
  const supply =
    source?.voltage_v ??
    (inverters.length
      ? enclosure(inverters.map((row) => row.output_voltage_v ?? span(design.voltage_v)))
      : undefined);
  const frequency =
    source?.frequency_hz ??
    (inverters.length
      ? enclosure(inverters.map((row) => row.output_frequency_hz ?? span(design.frequency_hz)))
      : undefined);
  // Each solver checks its fitted drop independently. The source interval
  // expanded by that project budget bounds a potential on either side of an
  // energized line or its neutral before any contact rating can supply credit.
  const operating =
    supply && frequency && supply.min > design.installation.maximum_drop_v
      ? {
          voltage_v: {
            min: supply.min - design.installation.maximum_drop_v,
            max: supply.max + design.installation.maximum_drop_v,
          },
          frequency_hz: frequency,
        }
      : undefined;
  type Section = {
    id: string;
    from: string;
    to: string;
    conductor: Conductor;
    conductor_ohm?: number;
    contact_ohm?: number;
    passive_ohm?: number;
    impedance_ohm?: number;
    incompatible_resistance?: true;
    continuous_a?: number;
    timed_a?: number;
  };
  const sections: Section[] = [];
  const terminals = new Map<string, Conductor>();
  for (const lead of system.leads) {
    if (lead.conductor === 'protective_earth' || !lead.from.point_id || !lead.to.point_id) continue;
    terminals.set(key(lead.from), lead.conductor);
    terminals.set(key(lead.to), lead.conductor);
    const contacts = [lead.from, lead.to].map((term) =>
      measurements.field_contacts.filter(
        (c) =>
          term.mating_verified &&
          c.mating_family === term.mating_family &&
          c.material === lead.leg.material,
      ),
    );
    const cable = measurements.ac_cables?.filter((row) => row.cable_id === lead.cable_id);
    const cableR =
      cable?.length === 1 ? cable[0]!.real_resistance_ohm_per_m * lead.leg.length_m : undefined;
    const cableZ =
      lead.leg.ac_impedance_ohm_per_m === undefined
        ? undefined
        : lead.leg.ac_impedance_ohm_per_m * lead.leg.length_m;
    const contactR = contacts.every((rows) => rows.length === 1)
      ? contacts.reduce((sum, rows) => sum + rows[0]!.resistance_ohm, 0)
      : undefined;
    const ratings = [lead.from, lead.to].map((term) => {
      const record = equipment.get(term.endpoint_id);
      return (
        record &&
        (terminalRating ?? acTerminalRating)(
          record,
          record.connection_points?.find(({ id }) => id === term.point_id),
          design.installation.ambient_c,
        )
      );
    });
    // The measured network has no project witness resolver of its own.
    // A corrected rating stays unresolved here until that authority is passed.
    const ampacity = correctedConductorAmpacity(
      lead.leg,
      () => false,
      design.installation.ambient_c,
    );
    const continuous =
      ratings.every((rating) => rating && rating.continuous_a !== undefined) &&
      lead.leg.thermal?.ambient_c === design.installation.ambient_c &&
      ampacity !== undefined
        ? Math.min(ampacity, ...ratings.map((rating) => rating!.continuous_a!))
        : undefined;
    const timed =
      scheduled && continuous !== undefined
        ? Math.min(
            Math.max(
              ampacity!,
              timely(lead.leg.thermal!.service_transient)
                ? lead.leg.thermal!.service_transient!.maximum_a
                : 0,
            ),
            ...ratings.map((rating) =>
              Math.max(
                rating!.continuous_a!,
                timely(rating!.service_transient) ? rating!.service_transient!.maximum_a : 0,
              ),
            ),
          )
        : continuous;
    sections.push({
      id: lead.id,
      from: key(lead.from),
      to: key(lead.to),
      conductor: lead.conductor,
      ...(cableZ === undefined || cableR === undefined || contactR === undefined || cableR > cableZ
        ? {}
        : {
            conductor_ohm: cableR,
            contact_ohm: contactR,
            impedance_ohm: cableZ + contactR,
          }),
      ...(cableR !== undefined && cableZ !== undefined && cableR > cableZ
        ? { incompatible_resistance: true as const }
        : {}),
      ...(continuous === undefined ? {} : { continuous_a: continuous }),
      ...(timed === undefined ? {} : { timed_a: timed }),
    });
  }
  for (const [instance, record] of equipment) {
    const profile = qualifiedAcProfile(record);
    if (!record || !profile) continue;
    const controls = record.switching?.controlled_relationship_ids ?? [];
    const configuration = record.switching?.configurations.find(
      ({ id }) => id === profile.mode_configurations?.[point.source],
    );
    for (const contact of record.conductive_relationships ?? []) {
      if (
        controls.includes(contact.id) &&
        !configuration?.active_relationship_ids.includes(contact.id)
      )
        continue;
      const [a, b] = contact.participants;
      if (
        contact.participants.length !== 2 ||
        a?.kind !== 'connection_point' ||
        b?.kind !== 'connection_point'
      )
        continue;
      const from = instance + '/' + a.id;
      const to = instance + '/' + b.id;
      const conductor = design.split_phase ? acPointConductor(record, a.id) : terminals.get(from);
      if (
        (conductor !== 'ac_line' && conductor !== 'ac_line_2' && conductor !== 'ac_neutral') ||
        conductor !== (design.split_phase ? acPointConductor(record, b.id) : terminals.get(to))
      )
        continue;
      const resistance = measurements.passive_contacts?.filter(
        (row) => row.component_id === record.id && row.relationship_id === contact.id,
      );
      const measured = resistance?.length === 1 ? resistance[0]!.resistance_ohm : undefined;
      const contactRating = profile.contact_operating_ranges?.[contact.id];
      const applicable = terminalRating
        ? acContactRatingAt(contactRating, operating, design.installation.ambient_c, profile)
        : undefined;
      const limit = terminalRating
        ? applicable?.continuous_a
        : (contactRating?.continuous_a ?? profile.continuous.rms_a);
      const service = terminalRating
        ? applicable?.service_transient
        : contactRating?.service_transient;
      const transient =
        complete && service && timely(service)
          ? Math.max(limit ?? service.maximum_a, service.maximum_a)
          : limit;
      sections.push({
        id: instance + '/' + contact.id,
        from,
        to,
        conductor,
        ...(measured === undefined ? {} : { passive_ohm: measured, impedance_ohm: measured }),
        ...(limit === undefined ? {} : { continuous_a: limit }),
        ...(complete && transient !== undefined ? { timed_a: transient } : {}),
      });
    }
  }
  const pathFor = (from: string, to: string, polarity: Conductor, excluded?: string) => {
    const previous = new Map<string, { source: string; section: Section }>();
    const queue = [from];
    const seen = new Set(queue);
    for (const current of queue) {
      if (current === to) {
        const path: Section[] = [];
        let next = to;
        while (next !== from) {
          const via = previous.get(next)!;
          path.push(via.section);
          next = via.source;
        }
        return path;
      }
      for (const section of sections) {
        if (section.conductor !== polarity || section.id === excluded) continue;
        const next =
          section.from === current ? section.to : section.to === current ? section.from : undefined;
        if (!next || seen.has(next)) continue;
        seen.add(next);
        previous.set(next, { source: current, section });
        queue.push(next);
      }
    }
  };
  return { sections, pathFor };
}
