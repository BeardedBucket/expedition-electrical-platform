import { expect } from 'vitest';
import type { EngineeringPassport } from '../../src/engineering-passport-contracts.js';

/** Check that the nominal proof stands on its own and that absent fitted
 * evidence is the precise reason the whole installation remains unresolved. */
export function expectNominalProofWithProtectionHold(passport: EngineeringPassport) {
  expect(passport.result.status).toBe('unresolved');
  const holds = passport.decisions.filter((decision) => decision.status !== 'satisfied');
  expect(holds.length).toBeGreaterThan(0);
  for (const hold of holds)
    expect(hold).toMatchObject({
      code: 'source_derived_protection',
      status: 'unresolved',
      inputs: {
        inventory: 'partial',
        coverage: expect.arrayContaining([
          expect.objectContaining({ disposition: 'uncovered_fault_path', status: 'unresolved' }),
        ]),
      },
    });
}
