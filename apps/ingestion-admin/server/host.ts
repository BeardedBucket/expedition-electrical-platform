import { loadIntakeSuggestions } from './suggestions.js';
import { createOperatorApi } from './api.js';
import { createProductionOperatorService, operatorConfiguration } from './runtime.js';
import { LegacyReviewService, pilotAccounting } from '@expedition/ingestion-runtime';

import type { IncomingMessage } from 'node:http';
import { windowsReferenceStudy, type StudyOptions } from '@expedition/ingestion-runtime';

// An installation can supply a trusted same-origin session and a fresh
// included-credit check. Never derive either from JSON sent by the browser.
// Default startup has neither and never opens a study or its journal.
export async function createAdminHost(
  config: ReturnType<typeof operatorConfiguration>,
  research?: {
    options: StudyOptions;
    resolveOwner: (req: IncomingMessage) => Promise<string | undefined>;
    funding: () => Promise<number>;
  },
) {
  const service = await createProductionOperatorService(config);
  const scope = research
    ? {
        study: await windowsReferenceStudy(research.options, research.funding),
        resolveOwner: research.resolveOwner,
      }
    : undefined;
  return createOperatorApi(
    service,
    config.browserOrigin,
    () => loadIntakeSuggestions(config),
    config.canonicalRoot,
    config.legacyReviewRoot
      ? new LegacyReviewService(config.canonicalRoot, config.legacyReviewRoot)
      : undefined,
    undefined,
    pilotAccounting,
    scope,
  );
}
