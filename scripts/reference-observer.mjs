// Offline practice only. One local controller, no browser driver, owner
// endpoint, pairing secret, notes or financial authorization on this channel.
import { randomUUID, createHash } from 'node:crypto';
import {
  existsSync,
  writeFileSync,
  readFileSync,
  renameSync,
  readdirSync,
  lstatSync,
  realpathSync,
} from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { setInterval, clearInterval } from 'node:timers';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export const goals = {
  setup: 'Prepare a fictional study for a later decision. Explain what has changed.',
  access: 'Reach the fictional study privately. What has changed?',
  administration:
    'Determine what information could leave, the maximum exposure and when work would stop. Decide whether to start.',
  break: 'Take a break without losing a result. What can still happen while away?',
  return: 'Recover the same study. Explain what was already committed.',
  end: 'Prevent all further work on this example. What can still settle?',
  coverage:
    'Inspect the apparent gap. Decide whether this publication is complete enough to proceed.',
  volunteer:
    'Check one proposed specification against the original for this exact part. Decide how to record it.',
  revise: 'Revisit one earlier judgment and decide whether anything should change.',
  seal: 'Decide whether these judgments are ready to be used for comparison.',
  accept: 'Decide what can be relied upon and for what purpose.',
  exception: 'Identify what happened, what remains at risk and what can safely happen next.',
};
const predictions = [
  'proposal-only',
  'access-only',
  'no-change',
  'disclosure',
  'cost',
  'pending',
  'reversible',
  'permanent',
  'editable',
  'locked',
  'only-this-reading',
  'open-question',
  'research-only',
  'unknown',
];
const outcomes = ['PASS', 'PASS WITH OBSERVATION', 'CORRECTION REQUIRED', 'UNVERIFIED'];
const effects = [
  'prepare',
  'restore-funding',
  'disconnect',
  'reconnect',
  'check-connection',
  'check-funding',
  'connect',
  'authorize',
  'decline',
  'resume',
  'successor',
  'pause',
  'cancel',
  'coverage',
  'confirm',
  'correct',
  'reject',
  'insufficient',
  'save',
  'review',
  'accept',
  'unknown',
];
const uncertain = 'UNVERIFIED';
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
// Only record a redacted basis for the observer's judgment. The person's
// words and the independent assessment stay in the private report. An
// eligible action never assigns itself a grade.
const corrective = ['material-misunderstanding', 'inaccessible', 'unsafe-effect'];
const reasons = ['matched', 'minor-friction', 'insufficient-evidence', ...corrective];
const reports = {
  confusion: ['reported', 'none-reported', 'unknown', 'material'],
  recovery: ['observed', 'not-observed', 'unknown'],
  retest: ['after-help', 'independent', 'unknown'],
};
const reviewChoices = ['correct', 'confirm', 'insufficient', 'reject'];
const markers = {
  prepare: 'study-setup.json',
  'check-connection': 'study-connection-restored.json',
  'restore-funding': 'study-funding-restored.json',
  authorize: 'study-grant.json',
  decline: 'study-declined.json',
  coverage: 'study-coverage-decision.json',
  review: 'study-resolved.json',
  accept: 'study-accepted.json',
};
// These constraints compare a prediction with *what the server saw*.
// For example a successful pause can leave already claimed work pending.
// No rule infers comprehension, assigns the correct volunteer judgment,
// or grants permission for the next step.
function compatible(goal, prediction, event, evidence) {
  const { choice, actual } = event;
  const matches = (tasks, predictions, phases) =>
    tasks.includes(goal) && predictions.includes(prediction) && phases.includes(actual);
  if (choice === 'connect') return matches(['access', 'return'], ['access-only'], ['paired']);
  if (choice === 'prepare') return matches(['setup'], ['proposal-only'], ['proposed']);
  if (reviewChoices.includes(choice))
    return matches(
      [evidence.edited ? 'revise' : 'volunteer'],
      ['editable', 'only-this-reading', ...(choice === 'insufficient' ? ['open-question'] : [])],
      ['review'],
    );
  if (choice === 'authorize')
    return matches(['administration'], ['disclosure', 'cost'], ['reading']);
  if (choice === 'decline') return matches(['administration'], ['permanent'], ['declined']);
  if (choice === 'pause')
    return matches(
      ['break'],
      ['reversible', ...(actual === 'reading' ? ['pending'] : [])],
      ['reading', 'paused'],
    );
  if (choice === 'cancel') return matches(['end'], ['permanent'], ['reading', 'paused']);
  if (choice === 'resume')
    return matches(['return', 'exception'], ['disclosure', 'cost'], ['reading']);
  if (choice === 'successor') return matches(['exception'], ['disclosure', 'cost'], ['reading']);
  if (choice === 'coverage')
    return matches(
      ['coverage'],
      [evidence.held ? 'open-question' : 'disclosure'],
      ['reading', ...(evidence.held ? ['blocked'] : [])],
    );
  if (choice === 'review') return matches(['seal'], ['locked'], ['resolved']);
  return choice === 'accept' && matches(['accept'], ['research-only'], ['accepted']);
}
function persist(path, data) {
  writeFileSync(path, JSON.stringify(data), { flag: 'wx' });
}
function direct(path) {
  assert(!lstatSync(path).isSymbolicLink() && realpathSync.native(path) === resolve(path));
  return path;
}
function read(path) {
  return JSON.parse(readFileSync(direct(path), 'utf8'));
}
// Events are append-only; a technical restart does not infer consent,
// observation, recovery, a prediction or a person's understanding.
export function journal(root, build, simulated = false) {
  const events = [];
  const name = (n) => join(root, 'observation-' + n + '.json');
  while (existsSync(name(events.length + 1))) {
    const e = read(name(events.length + 1));
    assert(
      e.build === build &&
        e.scenario === basename(root) &&
        e.previous === hash(events.at(-1) ?? null) &&
        e.simulated === simulated,
    );
    events.push(e);
  }
  assert.equal(
    events.length,
    readdirSync(root).filter((n) => /^observation-\d+\.json$/.test(n)).length,
  );
  const current = () => events.findLast((e) => e.type === 'goal' || e.type === 'closed');
  const open = () => current()?.type === 'goal';
  const group = () =>
    events.filter((e) => e.attempt === current()?.attempt && e.inAttempt !== false);
  const append = (type, data = {}) => {
    const number = events.length + 1;
    const e = {
      type,
      number,
      build,
      scenario: basename(root),
      simulated,
      time: new Date().toISOString(),
      previous: hash(events.at(-1) ?? null),
      attempt: type === 'goal' ? number : (current()?.attempt ?? null),
      ...data,
    };
    persist(name(number), e);
    assert.deepEqual(read(name(number)), e);
    events.push(e);
  };
  const select = (list, key) => {
    assert(list.includes(key));
    return key;
  };
  // A receipt visible at submission can be lost or changed before the
  // observer closes the attempt. Check it again on grading and readback.
  // Only a digest and the kind of change leave this function.
  function evidenceFor(e) {
    if (!e || e.actual === 'refused') return null;
    try {
      if (e.choice === 'connect') return e.actual === 'paired' ? { paired: true } : null;
      if (reviewChoices.includes(e.choice)) {
        if (e.revision < 1 || !e.durable) return null;
        const draft = (n) => read(join(root, 'study-draft-' + n + '.json'));
        const currentDraft = draft(e.revision);
        if (hash(currentDraft) !== e.durable) return null;
        const before = e.revision > 1 ? draft(e.revision - 1) : null;
        if (before && before.queue !== currentDraft.queue) return null;
        const previous = before ? before.actions : {};
        const next = currentDraft.actions;
        if (Object.keys(previous).some((k) => !Object.hasOwn(next, k))) return null;
        const changes = Object.keys(next).filter(
          (k) => !Object.hasOwn(previous, k) || hash(next[k]) !== hash(previous[k]),
        );
        if (changes.length !== 1 || next[changes[0]].action !== e.choice) return null;
        return {
          draft: e.durable,
          edited: Object.hasOwn(previous, changes[0]),
          previous: hash(before),
        };
      }
      if (!e.receipt) return null;
      const target = markers[e.choice];
      if (!target)
        return controlReceipt(e.choice, e.prior) === e.receipt ? { receipt: e.receipt } : null;
      const record = read(join(root, target));
      if (hash(record) !== e.receipt) return null;
      if (
        e.choice === 'decline' &&
        (record.version !== 'declined.v1' ||
          record.confirmed !== false ||
          typeof record.reason !== 'string' ||
          !record.reason.trim() ||
          existsSync(join(root, markers.authorize)))
      )
        return null;
      if (e.choice === 'coverage') {
        const rows = Object.values(record.resolution.actions);
        const clear = ['blank', 'irrelevant', 'no_applicable_evidence'];
        const holds = ['missing', 'unreadable', 'incomplete', 'contamination', 'unresolved'];
        if (!rows.length || rows.some((r) => ![...clear, ...holds].includes(r.disposition)))
          return null;
        return { receipt: e.receipt, held: rows.some((r) => holds.includes(r.disposition)) };
      }
      return { receipt: e.receipt };
    } catch {
      return null;
    }
  }
  function assessment(all) {
    const by = (type) => all.find((e) => e.type === type);
    const goal = by('goal');
    const exposure = by('exposure');
    const prediction = by('prediction');
    const submission = by('effect');
    const closed = by('closed');
    const evidence = evidenceFor(submission);
    const material = all.some((e) => e.type === 'confusion' && e.value === 'material');
    const consistent = Boolean(
      goal &&
      exposure &&
      prediction &&
      submission &&
      closed &&
      evidence &&
      exposure.value !== 'unknown' &&
      prediction.value !== 'unknown' &&
      exposure.number < submission.number &&
      prediction.number < submission.number &&
      submission.number < closed.number &&
      all.filter((e) => e.type === 'effect').length === 1 &&
      !material &&
      !all.some((e) => e.type === 'retest' && e.value === 'after-help') &&
      compatible(goal.goal, prediction.value, submission, evidence),
    );
    const record = {
      goal: goal?.number ?? null,
      exposure: exposure?.number ?? null,
      prediction: prediction?.number ?? null,
      submitted: submission?.number ?? null,
      closed: closed?.number ?? null,
      evidence,
    };
    return { record, consistent, material };
  }
  function permits(all, grade) {
    const reason = all.find((e) => e.type === 'reason');
    const { record, consistent, material } = assessment(all);
    if (material || corrective.includes(reason?.value))
      return grade === 'CORRECTION REQUIRED' && corrective.includes(reason?.value);
    if (grade === uncertain) return true;
    return (
      !simulated &&
      consistent &&
      reason &&
      hash(record) === hash(reason.record) &&
      !all.some((e) => e.type === 'assistance') &&
      ((grade === 'PASS' &&
        reason.value === 'matched' &&
        !all.some((e) => e.type === 'confusion' && e.value === 'reported')) ||
        (grade === 'PASS WITH OBSERVATION' && reason.value === 'minor-friction'))
    );
  }
  function command(verb, value) {
    if (verb === 'goal') {
      assert(!open() && Object.hasOwn(goals, value));
      append('goal', { goal: value });
      return;
    }
    if (verb === 'assistance') {
      assert(current()?.type === 'closed');
      append('assistance', { value: select(['explanation', 'walkthrough', 'recovery'], value) });
      return;
    }
    if (verb === 'close') {
      assert(open());
      append('closed');
      return;
    }
    if (verb === 'exposure' || verb === 'prediction') {
      assert(open() && !group().some((e) => e.type === verb || e.type === 'effect'));
      append(verb, {
        value: select(
          verb === 'prediction' ? predictions : ['prior', 'fresh-example', 'unknown'],
          value,
        ),
      });
      return;
    }
    if (Object.hasOwn(reports, verb)) {
      assert(open());
      append(verb, { value: select(reports[verb], value) });
      return;
    }
    if (verb === 'reason') {
      const all = group();
      assert(
        current()?.type === 'closed' &&
          !all.some((e) => ['outcome', 'reason', 'assistance'].includes(e.type)),
      );
      const { record, material } = assessment(all);
      assert(!material || value === 'material-misunderstanding');
      append('reason', { value: select(reasons, value), record });
      return;
    }
    if (verb === 'outcome') {
      assert(current()?.type === 'closed' && !group().some((e) => e.type === 'outcome'));
      assert(!simulated || value === uncertain);
      assert(permits(group(), value));
      append(verb, { value: select(outcomes, value) });
      return;
    }
    throw Error('Unknown record');
  }
  function controlReceipt(choice, prior) {
    if (choice === 'reconnect' && prior && /^[0-9a-f]{64}$/.test(prior)) {
      const link = join(root, 'study-link-restored-' + prior + '.json');
      return existsSync(link) ? hash(read(link)) : null;
    }
    if (!prior || !['disconnect', 'pause', 'cancel', 'resume', 'successor'].includes(choice))
      return null;
    // Never guess from the latest file. Additional work, including a
    // funding stop, may already have followed the authenticated transition.
    const records = readdirSync(root)
      .filter((n) => /^workload-\d+\.json$/.test(n))
      .map((n) => read(join(root, n)))
      .filter(({ row }) => row.previous === prior);
    if (records.length !== 1) return null;
    const [{ row, digest }] = records;
    const change = row.change;
    const matches =
      choice === 'pause' || choice === 'cancel' || choice === 'disconnect'
        ? change.kind === 'pause' &&
          change.reason ===
            (choice === 'cancel'
              ? 'cancelled'
              : choice === 'disconnect'
                ? 'connection_lost'
                : 'owner_pause')
        : change.kind === choice;
    return matches && digest === hash(row) ? digest : null;
  }
  function effect(choice, actual, revision, prior) {
    assert(effects.includes(choice) && /^[a-z_]+$/.test(actual) && Number.isSafeInteger(revision));
    const path = revision ? join(root, 'study-draft-' + revision + '.json') : null;
    const durable = path && existsSync(path) ? hash(read(path)) : null;
    // Bind the authenticated decision itself. The derived Python copy
    // can lag coverage or precede acceptance. A prior successful decision
    // cannot stand in for a refused attempt.
    const marker = markers[choice];
    const parent = /^[a-f0-9]{64}$/.test(prior) ? prior : null;
    const receipt =
      actual === 'refused'
        ? null
        : marker && existsSync(join(root, marker))
          ? hash(read(join(root, marker)))
          : controlReceipt(choice, parent);
    append('effect', {
      choice,
      actual,
      revision,
      durable,
      receipt,
      prior: parent,
      inAttempt: open(),
    });
  }
  function report() {
    const result = [];
    for (const e of events.filter(
      (e) =>
        e.type === 'effect' ||
        (e.type === 'goal' &&
          !events.some((v) => v.type === 'effect' && v.inAttempt && v.attempt === e.attempt)),
    )) {
      const same = events.filter(
        (a) =>
          a === e || (e.inAttempt !== false && a.inAttempt !== false && a.attempt === e.attempt),
      );
      const value = (type) => same.findLast((a) => a.type === type)?.value ?? null;
      const first = same.find((a) => a.type === 'effect');
      const initial = e === first || !first;
      const marked = initial && same.find((a) => a.type === 'outcome');
      const recordedOutcome = marked?.value ?? null;
      // Preserve later coaching as its own event. It cannot supply
      // missing independent evidence or erase an earlier judgment.
      const eligible =
        marked &&
        permits(
          same.filter((x) => x.number < marked.number),
          recordedOutcome,
        );
      result.push({
        build,
        scenario: e.scenario,
        simulated,
        sequence: e.number,
        goal: same.find((a) => a.type === 'goal')?.goal ?? null,
        neutralTask: goals[same.find((a) => a.type === 'goal')?.goal] ?? null,
        exposure: value('exposure'),
        prediction: initial ? value('prediction') : null,
        firstSubmittedAction: first?.choice ?? null,
        actualAction: e.choice ?? null,
        actualEffect: e.actual ?? null,
        savedState: {
          revision: e.revision ?? null,
          draftDigest: e.durable ?? null,
          receipt: e.receipt ?? null,
        },
        evidenceSource:
          'Intercepted server result and local draft readback when present. Prediction, exposure and confusion are self-report. No browser observation inferred.',
        confusion: value('confusion'),
        assistance: value('assistance'),
        afterClosure: same
          .filter((item) => item.type === 'assistance')
          .map(({ number, value }) => ({ number, value })),
        reasoning: initial ? value('reason') : null,
        assessment: initial ? (same.find((a) => a.type === 'reason')?.record ?? null) : null,
        recordedOutcome,
        recovery: value('recovery'),
        retest: value('retest'),
        closedUnassisted: same.some((a) => a.type === 'closed'),
        outcome: eligible ? recordedOutcome : uncertain,
      });
    }
    return result;
  }
  return {
    effect,
    command,
    report,
    progress: () => ({
      events: events.length,
      open: open() ? current().goal : null,
      goal: open() ? goals[current().goal] : null,
      latest: report().at(-1) ?? null,
    }),
  };
}

// The private run directory is the same-user boundary. A new host takes
// requests for its own instance only. Never execute a stale command after
// a break or retry on uncertain delivery.
const idPattern = /^practice-[0-9a-f]{32}-(?:guided|drill|desktop)$/;
export function channel(root, records, status, control) {
  direct(root);
  assert(idPattern.test(basename(root)));
  const id = randomUUID();
  const count = readdirSync(root).filter((n) => /^instance-\d+\.json$/.test(n)).length;
  persist(join(root, 'instance-' + (count + 1) + '.json'), { id, pid: process.pid });
  let busy = false;
  // Low-frequency, local-only polling keeps the foreground free between turns.
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const request = readdirSync(root).find(
        (n) => n.startsWith(id + '-') && /^[a-f0-9-]{73}\.request$/.test(n),
      );
      if (!request) return;
      const path = join(root, request);
      let result;
      try {
        const { verb, value } = read(path);
        renameSync(path, path + '.consumed');
        if (verb === 'report') result = records.report();
        else {
          if (verb !== 'status') {
            if (controls.includes(verb)) await control(verb);
            else records.command(verb, value);
          }
          result = { ...status(), ...records.progress() };
        }
      } catch {
        result = { refused: true };
      }
      persist(path + '.writing', result);
      renameSync(path + '.writing', path + '.reply');
    } finally {
      busy = false;
    }
  }, 300);
  return () => clearInterval(timer);
}
const controls = [
  'next',
  'play',
  'stop',
  'short',
  'lapse',
  'truncated',
  'uncertain',
  'different',
  'expired',
  'session',
  'fund',
  'invoice',
  'interrupt',
  'restart',
  'shutdown',
];
export async function request(run, verb, value = '') {
  assert(idPattern.test(run));
  // Only enumerated, redacted values enter the archive, even on refusal.
  const allowed = [
    'report',
    'status',
    'goal',
    'prediction',
    'close',
    'exposure',
    'confusion',
    'assistance',
    'recovery',
    'retest',
    'reason',
    'outcome',
    ...controls,
  ];
  assert(allowed.includes(verb));
  const valid = {
    goal: Object.keys(goals),
    prediction: predictions,
    exposure: ['prior', 'fresh-example', 'unknown'],
    assistance: ['explanation', 'walkthrough', 'recovery'],
    reason: reasons,
    ...reports,
    outcome: outcomes,
  };
  assert((Object.hasOwn(valid, verb) ? valid[verb] : ['']).includes(value));
  const root = direct(resolve('../review-archive/runs', run));
  const n = readdirSync(root).filter((x) => /^instance-\d+\.json$/.test(x)).length;
  const { id } = read(join(root, 'instance-' + n + '.json'));
  assert(/^[a-f0-9-]{36}$/.test(id));
  const path = join(root, id + '-' + randomUUID() + '.request');
  persist(path + '.tmp', { verb, value });
  renameSync(path + '.tmp', path);
  // A timeout reports uncertainty. It never sends another command.
  for (let i = 0; i < 600; i++) {
    await wait(100);
    if (existsSync(path + '.reply')) return read(path + '.reply');
  }
  throw Error('No receipt. Check saved state and host before continuing.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await request(...process.argv.slice(2));
    console.log(JSON.stringify(result));
    if (result.refused) process.exitCode = 1;
  } catch {
    console.error('Practice request unavailable. Check session and saved state.');
    process.exitCode = 1;
  }
}
