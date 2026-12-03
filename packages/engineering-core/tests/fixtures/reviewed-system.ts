import type { ComponentLibraryRecord } from '../../src/component-library.js';
import type { WholeSystemEvaluationInput } from '../../src/engineering-passport-contracts.js';
import {
  evaluateInstalledSystem as productionEvaluation,
  replayEngineeringPassport as productionReplay,
} from '../../src/engineering-passport.js';
import { verifySyntheticRecord } from './verification.js';

/** Explicit test-author review of complete project-authored numerical fixtures,
 * after each test's edits. The existing verifier refuses production IDs and
 * preserves supplied stale/invalid events. This pure adapter does not mutate
 * caller fixtures, change calculations, or authorize manufacturer proposals.
 * Tests of untrusted status labels call the production API directly instead. */
const reviewed = (catalog: readonly ComponentLibraryRecord[]) =>
  catalog.map(
    (record) =>
      verifySyntheticRecord(
        record as unknown as Record<string, unknown>,
      ) as unknown as ComponentLibraryRecord,
  );

export const evaluateInstalledSystem = (
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
) => productionEvaluation(input, reviewed(catalog));

export const replayEngineeringPassport = (
  passport: Parameters<typeof productionReplay>[0],
  catalog: readonly ComponentLibraryRecord[],
  rules?: Parameters<typeof productionReplay>[2],
) => productionReplay(passport, reviewed(catalog), rules);
