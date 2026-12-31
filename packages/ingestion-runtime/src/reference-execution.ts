import { checkRelease, checks, studyBuild } from './reference-release.js';
import { assertActiveStorage } from '@expedition/ingestion';
import { spawn } from 'node:child_process';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { lstat, readFile, realpath, open } from 'node:fs/promises';
import { sha, type Statement } from './accounting.js';
import { fileResearchLedger, type Ticket } from './accounting-journal.js';
import { countedPolicy, referencePolicy, selected } from './reference-policy.js';
import type { StudyOptions } from './reference-coordinator.js';
import { uniqueResponse } from './interpretation-provider.js';

const hash = (x: unknown) => sha(JSON.stringify(x));
const hex = (s: string) => /^[a-f0-9]{64}$/.test(s);
const runs = (repository: string) => resolve(repository, '../review-archive/runs');
const livePool = 'reference-included-v1';
function requireScope(ok: unknown): asserts ok {
  if (!ok) throw Error('Unbound Windows research installation, permission or funding');
}
async function direct(file: string) {
  requireScope((await realpath(file)) === file && !(await lstat(file)).isSymbolicLink());
  return file;
}
async function content(file: string) {
  return readFile(await direct(file), 'utf8');
}
// The intercepted boundary is always a different Windows action, grant,
// workspace, accounting channel and receipt. It can never select a provider.
export type Interception = {
  // Only the installed fictional host can stage a failure or restore its own
  // simulated allocation. The browser never supplies a balance or a URI.
  administration?: {
    select: (scenario: 'standard' | 'recovery' | 'count-refused' | 'uncertain') => void;
    restore: () => Promise<void>;
  };
  afterReceipt?: () => Promise<void>;
  // Only a read-only status callback crosses to the isolated observer.
  // Intercepted practice only. No raw request, note, credential, session
  // handle or executable capability may cross into the observation channel.
  practiceEvent?: (choice: string, effect: string, revision: number, prior?: string) => void;
  presentLocally?: (oneUse: string) => void | Promise<void>;
  observe?: (phase: () => string) => void;
  release?: string;
  sessionTime?: () => number;
  pool: string;
  respond: (wire: string, stage: 'count' | 'generate') => Promise<{ status: number; body: string }>;
};
type Operation = { operation: string; slot: string; plan: string; grant: string; until: number };
type Mode = 'intercepted' | 'included';
function poolPath(repository: string, interception?: Interception) {
  if (interception) requireScope(/^[a-zA-Z0-9_-]+-intercept$/.test(interception.pool));
  return join(runs(repository), interception ? interception.pool : livePool);
}
async function installation(repository: string, interception?: Interception) {
  requireScope(process.platform === 'win32' && resolve(repository) === repository);
  const mode: Mode = interception ? 'intercepted' : 'included';
  const pool = await direct(poolPath(repository, interception));
  assertActiveStorage(pool);
  const raw = await content(join(pool, 'installation.json'));
  const spec = uniqueResponse(raw);
  requireScope(
    spec.mode === mode &&
      spec.operator === (interception ? 'Fictional operator' : userInfo().username) &&
      spec.operator.trim() &&
      /^[a-zA-Z0-9_-]+$/.test(spec.run) &&
      spec.run !== livePool &&
      hex(spec.pin) &&
      /^proj_[a-zA-Z0-9_-]+$/.test(spec.project) &&
      spec.tariff === referencePolicy &&
      (spec.policy === 'strict' || spec.policy === countedPolicy) &&
      new Date(spec.expires).toISOString() === spec.expires &&
      hex(spec.accounting),
  );
  const root = await direct(join(runs(repository), spec.run));
  requireScope(root !== pool);
  assertActiveStorage(root);
  const options: StudyOptions = {
    repository,
    root,
    terms: {
      inventory: 'observations.v1',
      mode,
      project: spec.project,
      expires: spec.expires,
      pin: spec.pin,
      accounting: spec.accounting,
      models: selected,
      transition: sha(pool),
      installation: {
        operator: spec.operator,
        configuration: sha(raw),
        protocol: 'windows-reference.v1',
      },
      ...(spec.policy === countedPolicy
        ? {
            counting: 'provider',
            countedRisk: { policy: countedPolicy, paddingPercent: spec.paddingPercent },
          }
        : {}),
    },
  };
  return { options, pool, mode };
}

export async function windowsStudyPosition(repository: string) {
  const pool = await direct(poolPath(repository));
  assertActiveStorage(pool);
  const statement = await fileResearchLedger(join(pool, 'research-v3'), 'included').accounting();
  requireScope('transactions' in statement);
  return { prefix: hash(statement), statement };
}

export async function prepareWindowsExecution(repository: string, interception?: Interception) {
  return (await installation(repository, interception)).options;
}

// A dedicated, externally ring-fenced included allocation must be observed at
// a settled journal prefix. Debit subsequent net charges, leaving active holds
// to financialPosition exactly once. A new observation cannot renew a grant.
export function allocationBalance(
  f: Record<string, unknown>,
  snapshot: Statement,
  base: Statement,
  now: number,
  reportExpiry = false,
) {
  const { available, observed, starts, ends, expires, period } = f;
  requireScope(
    f.exclusive === true &&
      f.includedOnly === true &&
      f.paidOverflowBlocked === true &&
      typeof period === 'string' &&
      period.trim() &&
      typeof available === 'number' &&
      typeof observed === 'number' &&
      typeof starts === 'number' &&
      typeof ends === 'number' &&
      typeof expires === 'number' &&
      [available, observed, starts, ends, expires, now].every(
        (x) => Number.isSafeInteger(x) && x >= 0,
      ) &&
      starts <= observed &&
      observed <= now &&
      observed < expires &&
      (reportExpiry || now < expires) &&
      expires <= ends &&
      base.status === 'available' &&
      f.prefix === hash(base) &&
      base.transactions.every((t, i) => snapshot.transactions[i]?.id === t.id),
  );
  // Do not spend a correction as extra credit without a new observation.
  const debit = Math.max(
    0,
    snapshot.committed_micro_usd - snapshot.held_micro_usd - base.committed_micro_usd,
  );
  return {
    available: Math.max(0, available - debit),
    asOf: now,
    period,
    starts,
    ends,
    expires,
    reflected: hash(snapshot),
  };
}

async function worker(repository: string, mode: Mode, packet: unknown) {
  return new Promise<string>((resolve, reject) => {
    const fail = () => reject(Error('Windows research dispatch unconfirmed'));
    const child = spawn(
      'pwsh',
      [
        '-NoProfile',
        '-NoLogo',
        '-NonInteractive',
        '-File',
        'packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1',
        '-Action',
        mode === 'included' ? 'ExecuteStudy' : 'InterceptStudy',
      ],
      { cwd: repository, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let result = '';
    child.stdout.setEncoding('utf8').on('data', (x) => {
      result += x;
    });
    child.stdin.on('error', fail);
    child.on('error', fail);
    child.on('close', (code) => {
      // Only a 200 response crosses this boundary as a provider receipt. Even a
      // successful HTTP status still needs content, meter and page validation.
      if (code !== 0 || !result.startsWith('received:')) return fail();
      resolve(result.slice('received:'.length));
    });
    child.stdin.end(JSON.stringify(packet));
  });
}

export async function openWindowsExecution(
  repository: string,
  digest: string,
  interception?: Interception,
) {
  // Release gate. Interception proves function only. Human task verification
  // of this materially changed surface remains outstanding.
  if (!interception) throw Error('Live study disabled pending offline usability verification');
  const { options, pool, mode } = await installation(repository, interception);
  const { terms } = options,
    principal = terms.installation!.operator;
  const configuration = terms.installation!.configuration;
  const ledger = fileResearchLedger(join(pool, 'research-v3'), mode);
  requireScope(hex(digest));
  const installedBuild = await studyBuild(repository);
  const ready = async (purpose: 'recover' | 'dispatch') =>
    checkRelease(
      {
        mode,
        scope: digest,
        operator: principal,
        configuration,
        pin: terms.pin,
        accounting: terms.accounting,
        expires: Date.parse(terms.expires),
        build: purpose === 'dispatch' ? await studyBuild(repository) : installedBuild,
      },
      await content(join(pool, 'readiness.json')),
      interception.release ?? '',
      Object.fromEntries(
        await Promise.all(
          checks.map(async (c) => [c, await content(join(pool, 'assessment-' + c + '.json'))]),
        ),
      ),
      Date.now(),
      purpose,
    );
  await ready('recover');
  const admission = async (owner: string) => {
    await ready('recover');
    assertActiveStorage(pool);
    requireScope(
      owner === principal && sha(await content(join(pool, 'installation.json'))) === configuration,
    );
  };
  async function allocation() {
    await admission(principal);
    const raw = await content(join(pool, 'allocation.json'));
    const f = uniqueResponse(raw);
    requireScope(
      f.mode === mode &&
        f.project === terms.project &&
        f.scope === digest &&
        f.configuration === configuration &&
        f.tariff === referencePolicy &&
        f.operator === principal &&
        f.modelsEnabled === true &&
        f.processingPermitted === true &&
        (!terms.counting || f.countNoCharge === true),
    );
    const current = await ledger.accounting();
    requireScope('transactions' in current);
    const base = f.prefix === hash(current) ? current : await ledger.prefix?.(f.prefix);
    requireScope(base);
    return { funds: allocationBalance(f, current, base, Date.now(), true), witness: sha(raw) };
  }
  let lastAllocation: string | undefined;
  const funding = async (checkpoint: string) => {
    const { funds, witness } = await allocation();
    lastAllocation = witness;
    requireScope(funds.reflected === checkpoint);
    return funds;
  };
  const attest = async (
    operation: string,
    stage: 'count' | 'generate',
    payload: string,
    raw: string,
  ) => {
    const receipt = await content(join(pool, operation + '.' + stage + '.received'));
    requireScope(receipt === hash([mode, digest, stage, sha(payload), sha(raw)]));
  };
  async function post(
    payload: string,
    stage: 'count' | 'generate',
    operation: Operation & { claim?: string; ticket?: Ticket },
  ) {
    await ready('dispatch');
    const { funds, witness } = await allocation();
    requireScope(witness === lastAllocation);
    const grant = await content(join(options.root, 'study-grant.json'));
    requireScope(
      Date.now() < funds.expires &&
        sha(grant) === operation.grant &&
        uniqueResponse(grant).digest === digest &&
        Date.now() < operation.until &&
        hex(operation.operation),
    );
    const authorization = {
      release: interception?.release,
      mode,
      scope: digest,
      configuration,
      allocation: witness,
      stage,
      operation: operation.operation,
      plan: operation.plan,
      slot: operation.slot,
      grant: operation.grant,
      until: operation.until,
      body: sha(payload),
      reflected: funds.reflected,
    };
    // Durable installation witness is required even for the free count. A crash
    // here leaves the one-shot claim quarantined rather than allowing a resend.
    const destination = join(pool, operation.operation + '.' + stage);
    const out = await open(destination + '.authority', 'wx', 0o600);
    try {
      await out.writeFile(JSON.stringify(authorization));
      await out.sync();
    } finally {
      await out.close();
    }
    const fixture = await interception?.respond(payload, stage);
    await ready('dispatch');
    requireScope((await studyBuild(repository)) === installedBuild);
    const raw = await worker(repository, mode, {
      ...operation,
      root: pool,
      payload,
      expires: Date.parse(terms.expires),
      stage,
      authorization: hash(authorization),
      intent: mode + '.research.v1',
      ...(interception ? { fixture } : {}),
    });
    const receipt = await open(destination + '.received', 'wx', 0o600);
    try {
      await receipt.writeFile(hash([mode, digest, stage, sha(payload), sha(raw)]));
      await receipt.sync();
    } finally {
      await receipt.close();
    }
    await interception?.afterReceipt?.();
    return raw;
  }
  return {
    options,
    principal,
    ledger,
    funding,
    transport: {
      // Only this private installation can supply a prior authenticated decision.
      // Binding by run prevents a changed plan from looking like a fresh start.
      decisionPath: join(pool, 'decision-' + sha(options.root) + '.json'),
      admission,
      attest,
      count: (body: string, a: Operation & { claim: string }) => post(body, 'count', a),
      generate: (body: string, a: Operation & { ticket: Ticket }) => post(body, 'generate', a),
    },
  };
}
