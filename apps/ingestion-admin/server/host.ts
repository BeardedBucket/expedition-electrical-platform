import { loadIntakeSuggestions } from './suggestions.js';
import { createOperatorApi } from './api.js';
import { createProductionOperatorService, operatorConfiguration } from './runtime.js';
import { LegacyReviewService, pilotAccounting } from '@expedition/ingestion-runtime';

import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  windowsReferenceStudy,
  windowsExecution,
  type Interception,
  type StudyOptions,
} from '@expedition/ingestion-runtime';

// An installation can supply a trusted same-origin session and a fresh
// included-credit check. Never derive either from JSON sent by the browser.
// Default startup has neither and never opens a study or its journal.
export async function createAdminHost(
  config: ReturnType<typeof operatorConfiguration>,
  research?: {
    options: StudyOptions;
    session:
      | Parameters<typeof windowsReferenceStudy>[1]
      | { owner: string; execution: string; interception?: Interception };
    // Bootstrapped by the trusted local host. Never send an owner ID or
    // reusable secret in a URL, JSON action, archive or local storage.
    sessionDigest: string;
    sessionExpires: number;
  },
) {
  const service = await createProductionOperatorService(config);
  if (
    research &&
    (config.host !== '127.0.0.1' ||
      config.repositoryRoot !== research.options.repository ||
      !/^[a-f0-9]{64}$/.test(research.sessionDigest) ||
      !Number.isSafeInteger(research.sessionExpires) ||
      (research.sessionExpires <= Date.now() &&
        !(
          'execution' in research.session &&
          research.session.interception &&
          research.sessionExpires === 0
        )))
  )
    throw Error('Invalid research installation');
  const scope = research
    ? {
        study:
          'execution' in research.session
            ? await windowsExecution(
                config.repositoryRoot,
                research.session.execution,
                research.session.interception,
              )
            : await windowsReferenceStudy(research.options, research.session),
        practiceEvent:
          'execution' in research.session
            ? research.session.interception?.practiceEvent
            : undefined,
        resolveOwner: (req: IncomingMessage) => {
          const found = (req.headers.cookie ?? '')
            .split(';')
            .map((x) => x.trim())
            .filter((x) => x.startsWith('research='));
          const now =
            'execution' in research.session && research.session.interception?.sessionTime
              ? research.session.interception.sessionTime()
              : Date.now();
          if (found.length !== 1 || now >= research.sessionExpires) return;
          const key = found[0]!.slice('research='.length);
          if (
            !/^[a-f0-9]{64}$/.test(key) ||
            !timingSafeEqual(
              Buffer.from(research.sessionDigest, 'hex'),
              createHash('sha256').update(key).digest(),
            )
          )
            return;
          return research.session.owner;
        },
      }
    : undefined;
  if (scope && research && 'execution' in research.session)
    research.session.interception?.observe?.(() => scope.study.snapshot().phase);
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
