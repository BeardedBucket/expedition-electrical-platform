import type { ComponentLibraryRecord } from './component-library.js';

export const PV_OPERATING_BASIS_EVIDENCE = 'pv-operating-voltage-basis.v1';

/** The name identifies a tracker and the row identifies the exact operating
 * quantity. A generic MPPT range or absolute input ceiling has no upper-basis
 * semantics here. An explicit unit on either endpoint scopes the full range. */
export function readPublishedPvOperatingBasis(label: string) {
  const heading = /^(?:(?:pv )?tracker|mppt)\s+#?([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*(.+)$/i.exec(
    label.trim(),
  );
  if (!heading?.[1] || !heading[2]) return;
  const description = heading[2].trim();
  const explicit =
    /^(voc|vmp) (?:operating voltage range|operating range|tracking voltage window)$/i.exec(
      description,
    ) ??
    /^(?:operating voltage (?:range|window)|tracking voltage (?:range|window))\s*(?:\((voc|vmp)\)|(?:based on|at) (voc|vmp))$/i.exec(
      description,
    );
  const quantity = (explicit?.[1] ?? explicit?.[2])?.toLowerCase();
  if (!quantity) return;
  return {
    tracker: heading[1].toLowerCase(),
    basis: quantity === 'voc' ? ('voc_envelope' as const) : ('vmp_envelope' as const),
  };
}

export function readPublishedPvOperatingVoltage(label: string, raw: unknown, sourceUnit?: string) {
  const scope = readPublishedPvOperatingBasis(label);
  if (!scope || typeof raw !== 'string') return;
  const values =
    /^(\d+(?:\.\d+)?)\s*(V(?:DC)?)?\s*(?:to|[–-])\s*(\d+(?:\.\d+)?)\s*(V(?:DC)?)?$/i.exec(
      raw.trim(),
    );
  if (
    !values ||
    !(values[2] || values[4] || sourceUnit) ||
    (sourceUnit && !/^V(?:DC)?$/i.test(sourceUnit))
  )
    return;
  const min = Number(values[1]);
  const max = Number(values[3]);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || min >= max) return;
  return {
    ...scope,
    min,
    max,
  };
}

export const isPvTrackerSpecificationHeading = (value: unknown) =>
  typeof value === 'string' &&
  /^(?:pv (?:input|tracker) specifications|electrical specifications)$/i.test(value);

export const hasPublishedPvOperatingBasis = (record: ComponentLibraryRecord | undefined) =>
  record?.engineering_profile?.trackers?.some(
    (tracker) => tracker.operating_max_basis_evidence === PV_OPERATING_BASIS_EVIDENCE,
  ) === true;
