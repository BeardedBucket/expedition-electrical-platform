import type { ComponentLibraryRecord } from './component-library.js';
import {
  assertAuthenticatedCanonicalRecord,
  assertOwnerVerificationDeployment,
  type OwnerVerificationAuthority,
  type OwnerVerificationEnvelope,
} from './owner-verification-authority.js';
import {
  bindProductSelection,
  evaluateProductSelection,
  replayProductSelection,
  serializeProductSelection,
} from './product-selection.js';
import {
  evaluateInstalledOperationalAlternatives,
  evaluateInstalledSystem,
  WHOLE_SYSTEM_EVALUATOR_REVISION,
} from './whole-system-evaluator.js';
import { replayEngineeringPassport, serializeEngineeringPassport } from './engineering-passport.js';
import { evaluateCanonicalBatteryChargeAcceptance } from './canonical-battery-charge.js';
import { serializePassportValue } from './portable-json.js';
import type { ProjectPolicyAuthority } from './project-policy-authority.js';

type Envelopes = Readonly<Record<string, OwnerVerificationEnvelope>>;

/** Node-only composition for a signed-only release. The owner capability is
 * supplied at startup, separately from catalog records, envelopes and request
 * JSON. All underlying production consumers see an identical screened status,
 * including consumers that read verification directly instead of path gates. */
export function createAuthenticatedCatalogDeployment(
  authority: OwnerVerificationAuthority,
  projectPolicyAuthority?: ProjectPolicyAuthority,
) {
  assertOwnerVerificationDeployment(authority, WHOLE_SYSTEM_EVALUATOR_REVISION);
  function screen(record: ComponentLibraryRecord, envelopes: Envelopes): ComponentLibraryRecord {
    try {
      if (Object.hasOwn(envelopes, record.id)) {
        assertAuthenticatedCanonicalRecord(authority, record, envelopes[record.id]!);
        return record;
      }
    } catch {
      // Description survives an absent, revoked, stale or invalid receipt.
    }
    return { ...record, verification_status: 'unverified' };
  }
  const catalog = (records: readonly ComponentLibraryRecord[], envelopes: Envelopes) =>
    records.map((record) => screen(record, envelopes));
  return {
    evaluateProductSelection(
      input: Parameters<typeof evaluateProductSelection>[0],
      envelopes: Envelopes,
      policy?: Parameters<typeof evaluateProductSelection>[1],
    ) {
      return evaluateProductSelection(
        { ...input, corpus: catalog(input.corpus, envelopes) },
        policy,
      );
    },
    bindProductSelection(
      result: Parameters<typeof bindProductSelection>[0],
      choices: Parameters<typeof bindProductSelection>[1],
      envelopes: Envelopes,
      options: Omit<
        NonNullable<Parameters<typeof bindProductSelection>[2]>,
        'evaluation_context'
      > = {},
    ) {
      const { evaluation_context: _, ...trustedOptions } = options as Parameters<
        typeof bindProductSelection
      >[2] & {
        evaluation_context?: unknown;
      };
      const input = { ...result.input, corpus: catalog(result.input.corpus, envelopes) };
      const replayed = replayProductSelection(result, input, result.policy);
      return bindProductSelection(replayed, choices, {
        ...trustedOptions,
        ...(options.pv_modules && {
          pv_modules: options.pv_modules.map((module) => ({
            ...module,
            record: screen(module.record, envelopes),
          })),
        }),
      });
    },
    evaluateInstalledSystem(
      input: Parameters<typeof evaluateInstalledSystem>[0],
      records: Parameters<typeof evaluateInstalledSystem>[1],
      envelopes: Envelopes,
    ) {
      return evaluateInstalledSystem(
        input,
        catalog(records, envelopes),
        undefined,
        projectPolicyAuthority,
      );
    },
    evaluateInstalledOperationalAlternatives(
      input: Parameters<typeof evaluateInstalledOperationalAlternatives>[0],
      records: Parameters<typeof evaluateInstalledOperationalAlternatives>[1],
      plans: Parameters<typeof evaluateInstalledOperationalAlternatives>[2],
      envelopes: Envelopes,
    ) {
      return evaluateInstalledOperationalAlternatives(
        input,
        catalog(records, envelopes),
        plans,
        undefined,
        projectPolicyAuthority,
      );
    },
    replayEngineeringPassport(
      passport: Parameters<typeof replayEngineeringPassport>[0],
      records: Parameters<typeof replayEngineeringPassport>[1],
      envelopes: Envelopes,
    ) {
      return replayEngineeringPassport(
        passport,
        catalog(records, envelopes),
        undefined,
        projectPolicyAuthority,
      );
    },
    serializeEngineeringPassport(
      passport: Parameters<typeof serializeEngineeringPassport>[0],
      envelopes: Envelopes,
    ) {
      const embedded = passport.component_bindings.map((binding) => binding.record);
      if (serializePassportValue(embedded) !== serializePassportValue(catalog(embedded, envelopes)))
        throw new TypeError('Embedded records do not reproduce under the signed-only deployment.');
      return serializeEngineeringPassport(passport, undefined, projectPolicyAuthority);
    },
    serializeProductSelection(
      result: Parameters<typeof serializeProductSelection>[0],
      envelopes: Envelopes,
    ) {
      const input = { ...result.input, corpus: catalog(result.input.corpus, envelopes) };
      return serializeProductSelection(replayProductSelection(result, input, result.policy));
    },
    evaluateCanonicalBatteryChargeAcceptance(
      input: Parameters<typeof evaluateCanonicalBatteryChargeAcceptance>[0],
      envelopes: Envelopes,
    ) {
      return evaluateCanonicalBatteryChargeAcceptance({
        ...input,
        component: screen(input.component, envelopes),
      });
    },
  };
}
