import { assertEngineeringTargetMeaning } from '@expedition/engineering-core';
import { parseExactUnitValue, resolveUnit } from './units.js';
import type { JsonValue } from './contracts.js';
// Lexical unit parsing is an ingestion responsibility. The backend owns target
// dimensions, direction/domain/basis meaning; the UI does not duplicate it.
export function assertSemanticTargetMeaning(
  target: string,
  value: JsonValue,
  unit: string | undefined,
  label: string,
  wording: string,
  _targetDimension: string,
) {
  const sourceUnit =
    parseExactUnitValue(value, unit)?.unit ?? (unit ? resolveUnit(unit) : undefined);
  assertEngineeringTargetMeaning(target, value, sourceUnit?.dimension, label, wording);
}
