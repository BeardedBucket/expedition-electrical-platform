import type { JsonValue } from './contracts.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

export const BATTERY_INTERFACE_COMPOSITION_REVISION = 'production-battery-interface.v1';
type BatteryInterfaceTarget = 'ports' | 'capabilities';
type OwnedRow = (fact: QualifiedFactArtifact, headings: RegExp) => boolean;

const headings = /^(?:general|battery specifications|voltage and capacity|current ratings)$/i;
const typeLabel = /^(?:battery type|product type|product role)$/i;
const rechargeableBattery =
  /^(?:(?:heated|bluetooth|deep[ -]cycle|rechargeable) )*(?:lifepo4|lithium iron phosphate|lithium[ -]ion|agm|gel|flooded lead[ -]acid) battery$/i;
const chargeLabel = /^(?:recommended|(?:maximum )?continuous) charg(?:e|ing) current$/i;
const dischargeLabel = /^(?:max(?:imum)? )?continuous discharge(?: current| amps)?$/i;
const rangeLabel = /^operating voltage range$/i;

const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const amount = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();

function member(fact: QualifiedFactArtifact, allowOwnedRow: OwnedRow) {
  if (
    fact.qualifier !== 'source-product-html' ||
    !allowOwnedRow(fact, headings) ||
    fact.metadata.source_unit
  )
    return;
  const name = label(fact);
  const raw = amount(fact);
  if (typeLabel.test(name) && rechargeableBattery.test(raw)) return { kind: 'battery' as const };
  const current =
    /^(\d+(?:\.\d+)?)\s*A(?:\s+recommended\s*\/\s*\d+(?:\.\d+)?% charge-rate guidance)?$/i.exec(
      raw,
    );
  if (current && Number.isFinite(Number(current[1])) && Number(current[1]) > 0) {
    if (chargeLabel.test(name)) return { kind: 'charging' as const };
    if (dischargeLabel.test(name) && /A$/i.test(raw)) return { kind: 'discharging' as const };
  }
  if (!rangeLabel.test(name)) return;
  const range =
    /^(\d+(?:\.\d+)?)\s*(?:V(?:DC)?\s*)?(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*V(?:DC)?$/i.exec(raw);
  if (!range) return;
  const min = Number(range[1]);
  const max = Number(range[2]);
  if (Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max)
    return { kind: 'voltage' as const, min, max };
}

/** A manufacturer's product-owned battery type, operating voltage and both
 * directions of current service can establish one logical DC storage
 * interface. These statements do not establish terminal hardware, a
 * charge-specific voltage window, any current rating or assembly permission.
 * A different edition or ambiguous sibling voltage needs explicit review. */
export function composeBatteryInterface(
  target: BatteryInterfaceTarget,
  facts: readonly QualifiedFactArtifact[],
  allowOwnedRow: OwnedRow,
): JsonValue | undefined {
  const owners = new Set(
    facts.map(({ metadata, document_extraction, source_capture }) =>
      JSON.stringify([
        source_capture.digest,
        document_extraction?.digest,
        metadata.applicability.kind,
        metadata.applicability.value,
      ]),
    ),
  );
  const members = facts.map((fact) => member(fact, allowOwnedRow));
  if (owners.size !== 1 || members.some((entry) => !entry)) return undefined;
  const kinds = new Set(members.map((entry) => entry?.kind));
  const voltage = members.find((entry) => entry?.kind === 'voltage');
  if (
    kinds.size !== 4 ||
    voltage?.kind !== 'voltage' ||
    members.some(
      (other) =>
        other?.kind === 'voltage' && (other.min !== voltage.min || other.max !== voltage.max),
    )
  )
    return undefined;
  return target === 'ports'
    ? [
        {
          id: 'battery',
          direction: 'bidirectional',
          domain: 'dc',
          voltage_v: { min: voltage.min, max: voltage.max },
        },
      ]
    : [{ id: 'storage.battery', type: 'energy_storage', port_ids: ['battery'] }];
}

/** Recover just the range witnesses used by a proven port composition.
 * Reuse the original member parser. In particular never treat nominal
 * class, a high cutoff, or a charge-specific window as an operating range. */
export function batteryVoltageMembers(facts: readonly QualifiedFactArtifact[], owned: OwnedRow) {
  return facts.filter((f) => member(f, owned)?.kind === 'voltage');
}

export function batteryInterfaceEvidence(
  facts: readonly QualifiedFactArtifact[],
  allowOwnedRow: OwnedRow,
): QualifiedFactArtifact[] {
  const groups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of facts) {
    if (!member(fact, allowOwnedRow)) continue;
    const key = fact.document_extraction?.digest;
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(fact);
    groups.set(key, group);
  }
  const complete = [...groups.values()].filter((rows) =>
    composeBatteryInterface('ports', rows, allowOwnedRow),
  );
  return complete.length === 1 ? complete[0] : [];
}
