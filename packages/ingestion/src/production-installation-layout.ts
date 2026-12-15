import type { JsonValue } from './contracts.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';
import { canonicalIdForIdentity } from './product-canonical-identity.js';

export const INSTALLATION_LAYOUT_REVISION = 'production-installation-layout.v1';

const id = '[a-z0-9][a-z0-9._-]*';
const orientation = new RegExp(`^mounting (?:position|orientation) (${id})$`, 'i');
const clearance = new RegExp(`^clearance for (${id})\\s*[:–-]\\s*(.+)$`, 'i');
const kitItem = new RegExp(`^(?:kit includes|included (?:kit |package )?part) (${id})$`, 'i');
const massBasis = /^(?:kit|assembled) (?:weight|mass) basis$/i;

const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const value = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();
export const isMountingObservation = (fact: QualifiedFactArtifact) =>
  orientation.test(label(fact)) || clearance.test(label(fact));
export const isKitObservation = (fact: QualifiedFactArtifact) =>
  kitItem.test(label(fact)) || massBasis.test(label(fact));

const clearancePurpose: Readonly<Record<string, string>> = {
  ventilation: 'ventilation',
  airflow: 'ventilation',
  'cable entry': 'cable_entry',
  'terminal access': 'connection_access',
  'cover removal': 'cover_removal',
  'fuse replacement': 'fuse_replacement',
  'equipment removal': 'equipment_removal',
  'disconnect access': 'disconnect_access',
};

type ObservationOwner = (fact: QualifiedFactArtifact, heading: RegExp) => boolean;

function insert<T>(items: Map<string, T>, key: string, item: T) {
  if (items.has(key))
    return deterministicSerialize(items.get(key)) === deterministicSerialize(item);
  items.set(key, item);
  return true;
}

export function composeMounting(
  facts: readonly QualifiedFactArtifact[],
  owned: ObservationOwner,
): JsonValue | undefined {
  const positions = new Map<string, { body_axis_order: string; surface_kinds: string[] }>();
  const spaces = new Map<string, Map<string, JsonValue>>();
  const noExtraClearances = new Set<string>();
  const triple = '(\\d+(?:\\.\\d+)?),\\s*(\\d+(?:\\.\\d+)?),\\s*(\\d+(?:\\.\\d+)?)';
  const faces = new RegExp(
    `^before ${triple} mm; after ${triple} mm; (required|recommended)$`,
    'i',
  );
  for (const fact of facts) {
    if (
      !owned(fact, /^(?:mounting|installation)(?: instructions| requirements| clearances)?$/i) ||
      fact.metadata.source_unit
    )
      return;
    const position = orientation.exec(label(fact));
    const space = clearance.exec(label(fact));
    const text = value(fact);
    if (position?.[1]) {
      const match = /^body axes (xyz|xzy|yxz|yzx|zxy|zyx); permitted surfaces?\s*:\s*(.+)$/i.exec(
        text,
      );
      if (!match) return;
      const surfaces = match[2].toLowerCase().split(/\s*,\s*/);
      if (
        !surfaces.every((surface) => new RegExp(`^${id}$`).test(surface)) ||
        new Set(surfaces).size !== surfaces.length ||
        !insert(positions, position[1].toLowerCase(), {
          body_axis_order: match[1].toLowerCase(),
          surface_kinds: surfaces.sort(),
        })
      )
        return;
    } else if (space?.[1]) {
      const key = space[1].toLowerCase();
      const purpose = clearancePurpose[space[2].toLowerCase()];
      if (/^(?:additional clearance|all faces)$/i.test(space[2]) && /^none required$/i.test(text)) {
        noExtraClearances.add(key);
        continue;
      }
      const match = faces.exec(text);
      if (!purpose || !match) return;
      const data = match.slice(1, 7).map(Number);
      if (!data.every(Number.isFinite)) return;
      const rows = spaces.get(key) ?? new Map<string, JsonValue>();
      if (
        !insert(rows, purpose, {
          id: purpose,
          purpose,
          before_mm: data.slice(0, 3),
          after_mm: data.slice(3),
          requirement: /^required$/i.test(match[7]) ? 'mandatory' : 'advisory',
        })
      )
        return;
      spaces.set(key, rows);
    } else return;
  }
  // Empty clearance lists carry a published assertion. A heading, a drawing,
  // or missing clearance data cannot create that assertion automatically.
  if (
    !positions.size ||
    [...positions.keys()].some((key) => spaces.has(key) === noExtraClearances.has(key)) ||
    [...spaces.keys(), ...noExtraClearances].some((key) => !positions.has(key))
  )
    return;
  return {
    orientations: [...positions]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, position]) => ({
        id: key,
        ...position,
        clearances: [...(spaces.get(key) ?? [])]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, row]) => row),
      })),
  };
}

export function composeKit(
  facts: readonly QualifiedFactArtifact[],
  owned: ObservationOwner,
): JsonValue | undefined {
  const contents = new Map<string, JsonValue>();
  let accounting: 'assembly_includes_constituents' | 'assembly_excludes_constituents' | undefined;
  for (const fact of facts) {
    if (
      !owned(fact, /^(?:kit contents|package contents|items included|kit specifications)$/i) ||
      fact.metadata.source_unit
    )
      return;
    const part = kitItem.exec(label(fact));
    if (part?.[1]) {
      const count =
        /^(\d+)\s*(?:included|supplied|pieces?)(?:; manufacturer ([^;]+); model ([^;]+))?$/i.exec(
          value(fact),
        );
      const quantity = Number(count?.[1]);
      const component_id =
        count?.[2] && count[3]
          ? canonicalIdForIdentity({
              manufacturer: count[2].trim(),
              model: count[3].trim(),
              manufacturer_part_number: part[1],
            })
          : undefined;
      if (
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        (component_id && !/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(component_id)) ||
        !insert(contents, part[1], {
          id: part[1],
          quantity,
          kind: 'kit_part',
          ...(component_id ? { component_id } : {}),
        })
      )
        return;
    } else {
      const match =
        /^(includes|excludes) (?:all )?(?:included parts|constituents|kit contents)$/i.exec(
          value(fact),
        );
      if (!match || !massBasis.test(label(fact))) return;
      const basis = /^includes$/i.test(match[1])
        ? 'assembly_includes_constituents'
        : 'assembly_excludes_constituents';
      if (accounting && accounting !== basis) return;
      accounting = basis;
    }
  }
  if (!contents.size || !accounting) return;
  // The bare part code is a procurement observation. The catalog link needs
  // all three published identity terms and remains a distinct purchasing check.
  return {
    contents: [...contents].sort(([a], [b]) => a.localeCompare(b)).map(([, part]) => part),
    mass_basis: accounting,
  };
}
