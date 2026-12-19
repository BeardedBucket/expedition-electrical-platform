import { deriveNativeBatteryUnit } from './battery-power.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  batteryAssemblyPermission,
  batteryPureAxisPermission,
  type InstalledBatteryBasis,
} from './conditional-engineering.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import type { StorageAssemblyIntent } from './product-selection-contracts.js';

export function storageUnit(record: ComponentLibraryRecord) {
  const voltage = record.electrical?.nominal_voltage_v;
  const capacity = record.battery?.nominal_capacity_ah;
  const energy = record.battery?.nominal_energy_wh;
  if (
    !hasCurrentCanonicalVerification(record) ||
    typeof voltage !== 'number' ||
    typeof capacity !== 'number'
  )
    return;
  const unit = deriveNativeBatteryUnit({
    nominalVoltageV: voltage,
    nominalCapacityAh: capacity,
    ...(typeof energy === 'number' ? { nominalEnergyWh: energy } : {}),
  });
  return unit.ok ? unit.value : undefined;
}

/** Phase 5 already supplies the minimum-energy homogeneous candidate. These
 * alternatives let the DC producer consider a larger documented parallel
 * count when the first candidate cannot serve the current duty. The design
 * cap bounds the physical membership and exact fitted-proof expansion. */
export function storageAlternatives(input: DcDesignInput, volts: number) {
  const cap = input.storage.assembly?.maximum_units ?? 1;
  return input.catalog.flatMap((record) => {
    if (!record.battery) return [];
    const unit = storageUnit(record);
    if (!unit) return [];
    const series_count = volts / unit.nominalVoltageV;
    if (!Number.isSafeInteger(series_count) || series_count < 1 || series_count > cap) return [];
    const conditional = record.conditional_engineering;
    const manufacturerMax =
      conditional?.kind === 'battery_bank'
        ? conditional.max_parallel
        : (record.battery.allowed_parallel_count?.max ??
          (series_count === 1 && record.battery.pure_axis_permissions?.parallel
            ? record.battery.pure_axis_permissions.parallel.max
            : undefined));
    const maximum = Math.min(Math.floor(cap / series_count), manufacturerMax ?? 1);
    const minimum = Math.max(
      2,
      record.battery.allowed_parallel_count?.min ?? 1,
      Math.ceil(input.storage.minimum_nominal_energy_wh / unit.nominalEnergyWh / series_count),
    );
    return Array.from({ length: Math.max(0, 1 + maximum - minimum) }, (_, offset) => ({
      role_id: 'storage',
      kind: 'homogeneous' as const,
      component_id: record.id,
      series_count,
      parallel_count: minimum + offset,
    }));
  });
}

export function planDcStorageAssembly(
  input: DcDesignInput,
  record: ComponentLibraryRecord,
  storagePortId: string | undefined,
  assembly: StorageAssemblyIntent | undefined,
) {
  const series = assembly?.series_count ?? 1;
  const parallel = assembly?.parallel_count ?? 1;
  if (series === 1 && parallel === 1) return;
  const premise = input.storage.assembly;
  const assumption_id = premise?.assumption_id ?? input.installation.assumption_id;
  const project = input.assumptions.some(
    (row) => row.id === assumption_id && row.origin === 'project' && row.statement.trim(),
  );
  const unit = storageUnit(record);
  const model = record.physical_connection_model;
  const group = model?.groups.find((candidate) => candidate.port_id === storagePortId);
  const point = (pole: 'positive' | 'negative') =>
    model?.terminals.find(
      (terminal) => group?.terminal_ids.includes(terminal.point_id) && terminal.conductor === pole,
    )?.point_id;
  // Each string is a series chain. Its first negative and last positive
  // terminate at separately named bank rails. There is no cross-string
  // intermediate tie or implicit parallel path around these cables.
  const strings = Array.from({ length: parallel }, (_, branch) => {
    const id = 'storage.string-' + (branch + 1);
    const members = Array.from({ length: series }, (_, position) => ({
      unit_id: id + '.unit-' + (position + 1),
      component_id: record.id,
      port_id: storagePortId ?? null,
      positive_point_id: point('positive') ?? null,
      negative_point_id: point('negative') ?? null,
    }));
    const terminals = (member: (typeof members)[number], polarity: 'positive' | 'negative') => ({
      owner_id: member.unit_id,
      point_id: polarity === 'positive' ? member.positive_point_id : member.negative_point_id,
    });
    return {
      id,
      ordinal: branch + 1,
      members,
      proposed_conductors: [
        {
          id: id + '.return',
          from: terminals(members[0]!, 'negative'),
          to: { owner_id: 'storage.bank-return', point_id: null },
        },
        ...members.slice(1).map((member, index) => ({
          id: id + '.series-link-' + (index + 1),
          from: terminals(members[index]!, 'positive'),
          to: terminals(member, 'negative'),
        })),
        {
          id: id + '.outgoing',
          from: terminals(members[series - 1]!, 'positive'),
          to: { owner_id: 'storage.bank-positive', point_id: null },
        },
      ],
    };
  });
  const conditional = record.conditional_engineering;
  const basis: InstalledBatteryBasis = {
    assumption_id,
    instance_id: 'storage',
    members: strings.flatMap((string) =>
      string.members.map((member) => ({
        unit_id: member.unit_id,
        component_id: member.component_id,
      })),
    ),
  };
  const permission =
    conditional?.kind === 'battery_bank' && unit
      ? batteryAssemblyPermission(conditional, series, parallel)
      : unit && record.battery?.pure_axis_permissions
        ? batteryPureAxisPermission(record.battery.pure_axis_permissions, series, parallel).status
        : unit
          ? [
              [series, record.battery?.allowed_series_count],
              [parallel, record.battery?.allowed_parallel_count],
            ].some(
              ([count, range]) =>
                typeof count === 'number' &&
                typeof range === 'object' &&
                range !== null &&
                (count < range.min || count > range.max),
            )
            ? ('blocked' as const)
            : (series > 1 && parallel > 1) ||
                !record.battery?.allowed_series_count ||
                !record.battery.allowed_parallel_count
              ? ('unresolved' as const)
              : ('satisfied' as const)
          : ('unresolved' as const);
  return {
    schema_version: 'dc-storage-proposal.v1' as const,
    component_id: record.id,
    series_count: series,
    parallel_count: parallel,
    nominal_voltage_v: unit === undefined ? null : unit.nominalVoltageV * series,
    nominal_energy_wh: unit === undefined ? null : unit.nominalEnergyWh * series * parallel,
    usable_energy_wh:
      unit === undefined
        ? null
        : unit.nominalEnergyWh *
          series *
          parallel *
          input.storage.usable_fraction *
          (input.storage.maximum_soc - input.storage.minimum_soc),
    strings,
    basis,
    permission,
    matching: premise?.matching ?? 'unestablished',
    quantity_status:
      !premise || !project
        ? ('unresolved' as const)
        : series * parallel > premise.maximum_units
          ? ('blocked' as const)
          : ('satisfied' as const),
    // Compound-internal conductor fit, isolation and separately qualified
    // member/string feeds require their own installed graph authority.
    internal_fit_status: 'unresolved' as const,
  };
}

export function storageAssemblyDuty(
  proposal: NonNullable<ReturnType<typeof planDcStorageAssembly>>,
  input: DcDesignInput,
  currentA: number,
  unavailable: readonly number[],
  isolated: readonly number[] = [],
) {
  const active = proposal.strings.filter((string) => !unavailable.includes(string.ordinal));
  const count = active.length;
  const isCharge = currentA < 0;
  const sharing = input.storage.assembly?.sharing?.find((row) => row.available_strings === count);
  const fraction =
    count === 1
      ? 1
      : isCharge
        ? sharing?.maximum_charge_fraction
        : sharing?.maximum_discharge_fraction;
  const amperes = fraction === undefined || count === 0 ? null : Math.abs(currentA) * fraction;
  const status =
    unavailable.some((ordinal) => !proposal.strings.some((string) => string.ordinal === ordinal)) ||
    (count === 0 && currentA !== 0) ||
    (fraction !== undefined && fraction * count < 1)
      ? ('blocked' as const)
      : unavailable.some((ordinal) => !isolated.includes(ordinal)) ||
          (fraction === undefined && currentA !== 0)
        ? ('unresolved' as const)
        : ('satisfied' as const);
  return {
    direction: isCharge ? ('charge' as const) : ('discharge' as const),
    available_string_ids: active.map((string) => string.id),
    unavailable_string_ids: proposal.strings
      .filter((string) => unavailable.includes(string.ordinal))
      .map((string) => string.id),
    maximum_branch_fraction: fraction ?? null,
    maximum_member_current_a: amperes,
    status,
  };
}
