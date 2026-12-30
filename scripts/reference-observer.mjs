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
  'connect',
  'authorize',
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
    if (['confusion', 'recovery', 'retest'].includes(verb)) {
      assert(open());
      append(verb, {
        value: select(
          [
            'reported',
            'none-reported',
            'unknown',
            'observed',
            'not-observed',
            'after-help',
            'independent',
          ],
          value,
        ),
      });
      return;
    }
    if (verb === 'outcome') {
      assert(current()?.type === 'closed' && !group().some((e) => e.type === 'outcome'));
      assert(!simulated || value === uncertain);
      if (value.startsWith('PASS')) {
        const all = group();
        const submitted = all.find((e) => e.type === 'effect');
        assert(
          submitted &&
            (submitted.choice === 'connect' ||
              (['correct', 'confirm', 'insufficient', 'reject'].includes(submitted.choice)
                ? submitted.durable
                : submitted.receipt)) &&
            all.some((e) => e.type === 'prediction' && e.value !== 'unknown') &&
            all.some((e) => e.type === 'exposure' && e.value !== 'unknown') &&
            all.filter((e) => e.type === 'effect').length === 1 &&
            !all.some(
              (e) => e.type === 'assistance' || (e.type === 'effect' && e.actual === 'refused'),
            ),
        );
      }
      append(verb, { value: select(outcomes, value) });
      return;
    }
    throw Error('Unknown record');
  }
  function controlReceipt(choice, prior) {
    if (!prior || !['pause', 'cancel', 'resume', 'successor'].includes(choice)) return null;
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
      choice === 'pause' || choice === 'cancel'
        ? change.kind === 'pause' &&
          change.reason === (choice === 'cancel' ? 'cancelled' : 'owner_pause')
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
    const marker = {
      authorize: 'study-grant.json',
      coverage: 'study-coverage-decision.json',
      review: 'study-resolved.json',
      accept: 'study-accepted.json',
    }[choice];
    const receipt =
      actual === 'refused'
        ? null
        : marker && existsSync(join(root, marker))
          ? hash(read(join(root, marker)))
          : controlReceipt(choice, prior);
    append('effect', { choice, actual, revision, durable, receipt, inAttempt: open() });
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
      result.push({
        build,
        scenario: e.scenario,
        simulated,
        sequence: e.number,
        goal: same.find((a) => a.type === 'goal')?.goal ?? null,
        exposure: value('exposure'),
        prediction: initial ? value('prediction') : null,
        firstChoice: first?.choice ?? null,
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
        recovery: value('recovery'),
        retest: value('retest'),
        closedUnassisted: same.some((a) => a.type === 'closed'),
        outcome: initial ? (value('outcome') ?? uncertain) : uncertain,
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
const idPattern = /^practice-[0-9a-f]{32}-(?:guided|drill)$/;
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
    'outcome',
    ...controls,
  ];
  assert(allowed.includes(verb));
  const valid = {
    goal: Object.keys(goals),
    prediction: predictions,
    exposure: ['prior', 'fresh-example', 'unknown'],
    assistance: ['explanation', 'walkthrough', 'recovery'],
    outcome: outcomes,
  };
  const categories = [
    'reported',
    'none-reported',
    'unknown',
    'observed',
    'not-observed',
    'after-help',
    'independent',
  ];
  assert(
    (Object.hasOwn(valid, verb)
      ? valid[verb]
      : ['confusion', 'recovery', 'retest'].includes(verb)
        ? categories
        : ['']
    ).includes(value),
  );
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
