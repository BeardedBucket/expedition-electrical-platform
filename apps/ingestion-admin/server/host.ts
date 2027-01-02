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

type Run = {
  digest: string;
  intercept: Interception;
};
import { intakeRequest, type IntakeScope, type Original } from './ingestion-research.js';
export type PracticeCollection = {
  intake?: { folder(index: number): string; publications(): Original[] };
  size: () => number;
  catalog: (change?: { scopes: string[]; label: string | null; replacing?: string }) => {
    revision: string;
    labels: Record<string, string>;
    retired: Set<string>;
  };
  original: (index: number, number: string) => Buffer;
  assignment: (
    index: number,
    scenario?: string,
    copy?: number,
    preview?: boolean,
    requester?: string,
  ) => undefined | { scenario: string; requestId: string; requester?: string; scope: string };
  open: (index: number, fresh: boolean) => Promise<Run>;
};
type Hosted = {
  study: Awaited<ReturnType<typeof windowsExecution>>;
  practiceEvent?: Interception['practiceEvent'];
};

// The session authenticates once. Every request still names its study and
// every action still has to match that installation's plan, setup and revision.
// Never switch a shared "current study" underneath a stale tab or iframe.
export function practiceDirectory(repository: string, primary: Hosted, source: PracticeCollection) {
  const studies = [primary];
  let locked = false;
  const writing = new Set<number>();
  function removable(state: ReturnType<Hosted['study']['snapshot']>) {
    return state.phase !== 'reading' && (state.phase !== 'paused' || state.reason === 'cancelled');
  }
  const running = () => studies.some((x) => x.study.snapshot().phase === 'reading');
  async function open(index: number, fresh = false) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= source.size() + Number(fresh))
      throw Error();
    if (studies[index] && !fresh) return studies[index]!;
    if (locked || (fresh && running())) throw Error();
    locked = true;
    try {
      for (let i = studies.length; i <= index; i++) {
        const { digest, intercept } = await source.open(i, fresh && i === index);
        if (!intercept.administration) throw Error();
        const study = await windowsExecution(repository, digest, intercept);
        intercept.observe?.(() => study.snapshot().phase);
        const first = primary.study.snapshot(),
          next = study.snapshot();
        if (
          next.plan.scope.terms.mode !== 'intercepted' ||
          !next.administration ||
          next.plan.digest !== digest ||
          studies.some((x) => x.study.snapshot().plan.digest === digest) ||
          next.plan.scope.terms.pin !== first.plan.scope.terms.pin
        )
          throw Error();
        studies.push({ study, practiceEvent: intercept.practiceEvent });
      }
      return studies[index]!;
    } finally {
      locked = false;
    }
  }
  async function origin(
    index: number,
    row: ReturnType<PracticeCollection['assignment']>,
    create = false,
  ) {
    if (!source.intake || !row) return;
    const input = row as typeof row & IntakeScope;
    if (
      input.scope !== studies[index]?.study.snapshot().plan.digest ||
      JSON.stringify(input.sources) !== JSON.stringify(source.intake.publications())
    )
      throw Error('Changed source list');
    return intakeRequest(
      source.intake.folder(index),
      input,
      (n) => source.original(index, n),
      create,
    );
  }
  function available(index: number) {
    const key = studies[index]?.study.snapshot().plan.digest;
    if (!key || source.catalog().retired.has(key)) throw Error('Inactive scenario');
  }
  return {
    open,
    available,
    async write<T>(slot: number, operation: () => Promise<T>) {
      // Retirement and a save must never cross. An instructor can still
      // interrupt the running coordinator after its launch request returns.
      if (locked || writing.has(slot)) throw Error();
      available(slot);
      writing.add(slot);
      try {
        return await operation();
      } finally {
        writing.delete(slot);
      }
    },
    manage(intent: unknown, revision: unknown, scopes: unknown, label: unknown) {
      const catalog = source.catalog();
      if (
        locked ||
        writing.size ||
        revision !== catalog.revision ||
        !Array.isArray(scopes) ||
        !scopes.length ||
        new Set(scopes).size !== scopes.length ||
        !['rename', 'delete', 'reset'].includes(String(intent))
      )
        throw Error();
      const active = studies.filter(
        (x, i) => source.assignment(i) && !catalog.retired.has(x.study.snapshot().plan.digest),
      );
      const selected = active.filter((x) => scopes.includes(x.study.snapshot().plan.digest));
      if (
        selected.length !== scopes.length ||
        (intent === 'reset' ? active.length !== scopes.length : scopes.length !== 1)
      )
        throw Error();
      if (intent === 'rename') {
        if (typeof label !== 'string' || !label.trim() || label.trim().length > 80) throw Error();
        source.catalog({ scopes, label: label.trim() });
      } else {
        // Queue removal never cancels running or resumable work implicitly.
        for (const item of selected) {
          const state = item.study.snapshot();
          if (!removable(state)) throw Error();
        }
        source.catalog({ scopes, label: null });
      }
      return { changed: scopes.length };
    },
    original(index: number, number: string) {
      if (!source.assignment(index) || !/^[12]$/.test(number)) throw Error();
      return source.original(index, number);
    },
    async verifyOrigin(index: number) {
      available(index);
      return origin(index, source.assignment(index));
    },
    assigned(index: number) {
      available(index);
      const row = source.assignment(index);
      if (!row || row.scope !== studies[index]?.study.snapshot().plan.digest)
        throw Error('No request at this study');
      return row;
    },
    // A single intercepted dispatch lane protects a shared workstation.
    // Polling, reading and revisiting saved evidence don't take that lane.
    async exclusive<T>(fn: () => Promise<T>) {
      if (locked || running()) throw Error();
      locked = true;
      try {
        return await fn();
      } finally {
        locked = false;
      }
    },
    async list(simulator = false) {
      await open(source.size() - 1);
      const catalog = source.catalog();
      const intakes: Awaited<ReturnType<typeof origin>>[] = [];
      // Reopen one retained request at a time. A browser never supplies an
      // identity, locator, storage path, result or authority token here.
      for (let i = 0; i < studies.length; i++) intakes.push(await origin(i, source.assignment(i)));
      return studies.map(({ study }, index) => {
        const s = study.snapshot();
        const request = source.assignment(index);
        if (
          request &&
          (request.scope !== s.plan.digest ||
            (s.administration?.setup && s.administration.setup.scenario !== request.scenario))
        )
          throw Error('Wrong request');
        const retired = catalog.retired.has(s.plan.digest);
        return {
          index,
          request: retired ? undefined : request,
          originals: !simulator && index === 0 ? source.intake?.publications() : undefined,
          intake: retired || simulator ? undefined : intakes[index],
          comparison:
            !retired && !simulator && s.phase === 'accepted' && s.summary
              ? {
                  reference: s.summary.reference,
                  assertions: s.summary.assertions,
                  held: s.summary.held,
                }
              : undefined,
          simulation: simulator
            ? {
                label: catalog.labels[s.plan.digest],
                revision: catalog.revision,
                control: s.control,
                setup: s.administration?.digest,
                task: s.steps.find((t) => !t.seal)?.state,
                stop: s.pendingStop,
                down: s.administration?.linkDown,
                amount: s.budget?.recognized,
                held: s.budget?.runHeld,
                limit: s.authorization,
              }
            : undefined,
          restore: !simulator
            ? undefined
            : request?.scenario === 'recovery' && s.administration?.setup
              ? s.phase === 'proposed' && !s.administration.connectionRestored
                ? 'check-connection'
                : s.phase === 'paused' &&
                    s.reason === 'insufficient_funding' &&
                    !s.administration.fundsRestored
                  ? 'restore-funding'
                  : undefined
              : undefined,
          name: s.administration?.setup?.name,
          scenario: s.administration?.setup?.scenario,
          phase: s.phase,
          reason: s.reason,
          sealed: s.steps.filter((t) => t.seal).length,
          saved: Object.keys(s.draft?.actions ?? {}).length,
          total: s.queue?.pending,
          digest: s.plan.digest,
        };
      });
    },
    async allocate(
      cursor: unknown,
      scenario: unknown,
      from: unknown,
      label?: unknown,
      revision?: unknown,
      replacing?: unknown,
      intake?: { selected: unknown; owner: string },
    ) {
      const catalog = source.catalog();
      // An instructor label is display metadata only. The 80-character
      // display bound keeps the card readable without limiting request identity.
      if (
        label !== undefined &&
        (revision !== catalog.revision ||
          typeof label !== 'string' ||
          !label.trim() ||
          label.length > 80)
      )
        throw Error();
      // Duplicate clicks, interrupted replies and stale tabs must recover
      // the existing blank slot or reload the list. No automatic retries.
      if (
        cursor !==
          studies.filter(
            (x, i) => source.assignment(i) && !catalog.retired.has(x.study.snapshot().plan.digest),
          ).length ||
        source.size() !== studies.length ||
        writing.size ||
        locked ||
        running()
      )
        throw Error();
      const copy =
        typeof from === 'number' && Number.isSafeInteger(from) && from >= 0 && from < studies.length
          ? from
          : undefined;
      if (
        from !== undefined &&
        (copy === undefined ||
          scenario !== undefined ||
          !studies[copy]?.study.snapshot().administration?.setup)
      )
        throw Error();
      if (copy !== undefined) available(copy);
      if (
        intake &&
        (!source.intake ||
          copy !== undefined ||
          scenario !== 'standard' ||
          JSON.stringify(intake.selected) !==
            JSON.stringify(source.intake.publications().map((r) => r.source)))
      )
        throw Error('Select the exact complete source set');
      const choice = copy === undefined ? scenario : source.assignment(copy)?.scenario;
      if (
        typeof choice !== 'string' ||
        !['standard', 'recovery', 'count-refused', 'uncertain'].includes(choice)
      )
        throw Error();
      // Reset always allocates a brand new identity. Retire the old scope
      // only after the fresh request is durable. Failure leaves the old
      // evidence recoverable and no grant attached to the new request.
      if (replacing !== undefined) {
        const old = studies.findIndex((x) => x.study.snapshot().plan.digest === replacing);
        available(old);
        if (
          typeof replacing !== 'string' ||
          copy !== undefined ||
          typeof label !== 'string' ||
          !removable(studies[old]!.study.snapshot()) ||
          source.assignment(old)?.scenario !== choice
        )
          throw Error();
      }
      let index = studies.findIndex((_, i) => !source.assignment(i));
      if (index < 0) {
        index = studies.length;
        await open(index, true);
      }
      if (source.intake) {
        const pending = source.assignment(index, choice, copy, true, intake?.owner);
        if (!pending) throw Error('Missing upstream scope');
        locked = true;
        try {
          await origin(index, pending, true);
          source.assignment(index, choice, copy, false, intake?.owner);
        } finally {
          locked = false;
        }
      } else source.assignment(index, choice, copy);
      if (typeof label === 'string')
        source.catalog({
          scopes: [studies[index]!.study.snapshot().plan.digest],
          label: label.trim(),
          ...(typeof replacing === 'string' ? { replacing } : {}),
        });
      return { index };
    },
  };
}
// An installation can supply a trusted same-origin session and a fresh
// included-credit check. Never derive either from JSON sent by the browser.
// Default startup has neither and never opens a study or its journal.
export async function createAdminHost(
  config: ReturnType<typeof operatorConfiguration>,
  research?: {
    options: StudyOptions;
    exercises?: PracticeCollection;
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
        exercises: undefined as ReturnType<typeof practiceDirectory> | undefined,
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
  if (scope && research?.exercises) {
    if (
      !('execution' in research.session) ||
      !research.session.interception?.administration ||
      research.options.terms.mode !== 'intercepted' ||
      !scope.study.snapshot().administration
    )
      throw Error('Practice only');
    scope.exercises = practiceDirectory(config.repositoryRoot, scope, research.exercises);
    // Resume any work authorized in the previous local host even before a
    // browser connects. Each study independently proves its own authority.
    await scope.exercises.list();
  }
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
