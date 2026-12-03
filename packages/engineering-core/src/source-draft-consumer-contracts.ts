/** Shared quantity/unit vocabulary of the bounded installed-source consumer.
 * This module is inert and browser-safe: exporting a descriptor must not load
 * the Node-only passport/hash/scenario evaluator through the public barrel.
 * Presence here declares a consumer contract, never source applicability or
 * product/installation eligibility. The evaluator still owns all predicates. */
import { qualifiedEngineeringProperties } from './qualified-engineering-properties.js';
// Preserve the v1 evaluator's exact historical vocabulary. New conditional
// properties use compareEngineeringProperty, not an expanded v1 replay meaning.
export const installedSourceDraftQuantityUnits: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    qualifiedEngineeringProperties
      .filter((p) => p.legacy_installed)
      .flatMap((p) => p.quantities.map((q) => [q, p.unit])),
  ),
);
