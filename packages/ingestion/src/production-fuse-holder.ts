import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';
import { protectiveQuantity, protectiveRange } from './production-fuse-application.js';
import {
  composeTerminalConstraints,
  hasTerminalConstraintLabel,
} from './production-terminal-constraints.js';

export const FUSE_HOLDER_COMPOSITION_REVISION = 'production-fuse-holder.v1';
const formLabel = /^fuse holder: form factor$/i;
const assemblyLabel = /^(dc|ac) fuse holder assembly ([a-z0-9][a-z0-9._-]*): (.+)$/i;
const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const raw = (fact: QualifiedFactArtifact) =>
  fact.metadata.source_unit ? undefined : String(fact.metadata.raw_value).trim();
export const holderAssemblyMember = (fact: QualifiedFactArtifact) => {
  const match = assemblyLabel.exec(label(fact).toLowerCase());
  return match && { group: match[1] + '/' + match[2], member: match[3] };
};
export const isFuseHolderFact = (fact: QualifiedFactArtifact) =>
  formLabel.test(label(fact)) || !!holderAssemblyMember(fact);
type Holder = Extract<
  NonNullable<ComponentLibraryRecord['circuit_protection']>,
  { kind: 'fuse_holder' }
>;

export function composeFuseHolder(
  facts: readonly QualifiedFactArtifact[],
  source: string,
  owned: (fact: QualifiedFactArtifact) => boolean,
): Holder | undefined {
  const forms = new Set<string | undefined>();
  const assemblies = new Map<string, Map<string, QualifiedFactArtifact>>();
  for (const fact of facts) {
    if (!owned(fact)) return undefined;
    if (formLabel.test(label(fact))) {
      forms.add(raw(fact)?.toLowerCase());
      continue;
    }
    const row = holderAssemblyMember(fact);
    if (!row) return undefined;
    const { group, member } = row;
    const members = assemblies.get(group) ?? new Map();
    const previous = members.get(member);
    if (
      previous &&
      deterministicSerialize(previous.metadata) !== deterministicSerialize(fact.metadata)
    )
      return undefined;
    members.set(member, fact);
    assemblies.set(group, members);
  }
  const [form_factor] = forms;
  if (forms.size !== 1 || !form_factor || !assemblies.size) return undefined;
  const rated: Holder['assemblies'][number][] = [];
  for (const [id, members] of [...assemblies].sort(([a], [b]) => a.localeCompare(b))) {
    const row = readAssembly(id.startsWith('dc/') ? 'dc' : 'ac', members, source);
    if (!row) return undefined;
    rated.push(row);
  }
  return { kind: 'fuse_holder', form_factor, assemblies: rated };
}

function readAssembly(
  domain: 'dc' | 'ac',
  members: Map<string, QualifiedFactArtifact>,
  source: string,
): Holder['assemblies'][number] | undefined {
  const read = <T>(name: string, parse: (fact: QualifiedFactArtifact) => T) => {
    const fact = members.get(name);
    members.delete(name);
    return fact === undefined ? undefined : parse(fact);
  };
  const quantity = (name: string, unit: string) =>
    read(name, (fact) => protectiveQuantity(fact, unit));
  const range = (name: string, unit: string, floor = Number.MIN_VALUE) =>
    read(name, (fact) => protectiveRange(fact, unit, floor));
  const voltageUnit = domain === 'dc' ? 'vdc' : 'vac';
  const manufacturer = read('fuse manufacturer', raw);
  const part = read('fuse part number', raw);
  const mounting = read('mounting arrangement', raw)?.toLowerCase();
  const occupied_poles = Number(read('occupied poles', raw));
  const standard = read('standard or test method', raw);
  const ambient_c = range('operating ambient', '°c', -Infinity);
  const working_voltage_v = quantity('working voltage', voltageUnit);
  const continuous_a = quantity('continuous current', 'a');
  const assembly_sccr_a = quantity('assembly short-circuit rating', 'a');
  const phases = domain === 'ac' ? Number(read('phases', raw)) : undefined;
  const frequency_hz = domain === 'ac' ? range('frequency', 'hz') : undefined;

  // SCCR marks the pair. It does not establish where a short-circuit study
  // applies without the publication's own voltage, current and dynamics bands.
  const hasFault = [...members.keys()].some((key) => key.startsWith('short circuit '));
  const prospective_a = range('short circuit prospective current', 'a');
  const voltage_v = range('short circuit voltage', voltageUnit);
  const dc_time_constant_ms =
    domain === 'dc' ? range('short circuit dc time constant', 'ms', 0) : undefined;
  const ac_power_factor = domain === 'ac' ? range('short circuit power factor', 'pf') : undefined;
  const dynamics =
    domain === 'ac' ? read('short circuit test basis', raw)?.toLowerCase() : undefined;
  const short_circuit =
    prospective_a &&
    voltage_v &&
    (dc_time_constant_ms ||
      (ac_power_factor &&
        ac_power_factor.max <= 1 &&
        dynamics === 'published rms power-factor test'))
      ? {
          prospective_a,
          voltage_v,
          ...(dc_time_constant_ms
            ? { dc_time_constant_ms }
            : {
                ac_power_factor,
                ac_fault_dynamics: 'published_rms_pf_test_conditions' as const,
              }),
        }
      : undefined;

  // These ratings own both assembly terminations in this scope. Catalog lug
  // specifications outside the assembly do not fill its missing conditions.
  const terminalRows = [...members.keys()]
    .filter((key) => key.startsWith('termination ') && key !== 'termination continuous ac current')
    .map((key) =>
      read(key, (fact) => ({
        ...fact,
        metadata: {
          ...fact.metadata,
          source_label: 'Terminal assembly: ' + key.slice('termination '.length),
        },
      }))!,
    );
  const hasTorque = members.has('tightening torque');
  const torque_nm = range('tightening torque', 'n·m');
  // AC current is RMS and belongs to the paired holder terminations. Keep it
  // in this assembly grammar so ordinary AC connection-point replay is stable.
  const hasAcCurrent = members.has('termination continuous ac current');
  const acTerminalCurrent =
    domain === 'ac'
      ? read('termination continuous ac current', (fact) => {
          const match = /^(\d+(?:\.\d+)?)\s*(?:A RMS|Arms)$/i.exec(raw(fact) ?? '');
          const value = Number(match?.[1]);
          return Number.isFinite(value) && value > 0 ? value : undefined;
        })
      : undefined;
  const termination = terminalRows.every(hasTerminalConstraintLabel)
    ? composeTerminalConstraints(
        { id: 'assembly', connection_kind: 'field_terminal' },
        source,
        terminalRows,
        () => true,
      )
    : undefined;
  if (
    !manufacturer ||
    !part ||
    !/[a-z0-9]/i.test(manufacturer) ||
    !/[a-z0-9]/i.test(part) ||
    !mounting ||
    !standard ||
    !Number.isSafeInteger(occupied_poles) ||
    occupied_poles < 1 ||
    !ambient_c ||
    !working_voltage_v ||
    !continuous_a ||
    !assembly_sccr_a ||
    (domain === 'ac' && (!phases || ![1, 2, 3].includes(phases) || !frequency_hz)) ||
    (hasFault && !short_circuit) ||
    (hasTorque && !torque_nm) ||
    (hasAcCurrent && !acTerminalCurrent) ||
    !termination ||
    termination.mating ||
    (termination.rating.domain && termination.rating.domain !== domain) ||
    members.size
  )
    return undefined;
  return {
    source_ref_ids: [source],
    domain,
    ambient_c,
    working_voltage_v,
    continuous_a,
    standard,
    ...(frequency_hz && phases ? { frequency_hz, phases } : {}),
    fuse_component_id: canonicalIdForIdentity({
      manufacturer,
      model: part,
      manufacturer_part_number: part,
    }),
    mounting,
    occupied_poles,
    assembly_sccr_a,
    ...(short_circuit ? { short_circuit } : {}),
    termination: {
      source_ref_ids: [source],
      ...termination.rating,
      ...(acTerminalCurrent ? { continuous_a: acTerminalCurrent, domain: 'ac' as const } : {}),
      ...(torque_nm ? { torque_nm } : {}),
    },
  };
}
