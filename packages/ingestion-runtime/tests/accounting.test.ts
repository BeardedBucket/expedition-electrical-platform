import { rehearseTransition, transitionProposal } from '../src/accounting-transition.js';
import { mkdir as makeDirectory, cp } from 'node:fs/promises';
// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { it, expect, afterEach } from 'vitest';
import { mkdtemp, readdir, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  AccountingBook,
  makeReservation,
  exposure,
  sha,
  binding,
  charge,
  type Reservation,
  type Settlement,
  type Billing,
} from '../src/accounting.js';
import { filePilotLedger } from '../src/accounting-journal.js';
import type { PilotGrant, ProviderPlan } from '../src/interpretation-provider.js';

const dirs: string[] = [];
async function directory() {
  const path = await mkdtemp(join(await realpath(tmpdir()), 'eep-accounting-'));
  dirs.push(path);
  return path;
}
afterEach(async () => {
  for (const path of dirs.splice(0)) await rm(path, { recursive: true, force: true });
});
function setup(
  index: number,
  change: Partial<PilotGrant> = {},
  now = Date.now(),
  product = 'sample',
) {
  const payload = JSON.stringify({ text: 'example ' + index, max: 100 });
  const units = Buffer.byteLength(payload);
  const p: ProviderPlan = {
    model: 'sim',
    provider: 'fictional',
    context: 10000,
    input_rate: 1000,
    output_rate: 2000,
    payload,
    output_limit: 100,
    input_bound: 100,
    meter: {
      wire_sha256: sha(payload),
      input_tokens: units,
      overhead_tokens: 100 - units,
      enforcement: 'provider_hard_limit',
      contract: 'sim.utf8',
    },
  };
  const g: PilotGrant = {
    run: 'fixture',
    project: 'isolated',
    credits_micro_usd: 5000,
    run_micro_usd: 4000,
    product_micro_usd: 3000,
    input_token_budget: 200,
    output_token_limit: 100,
    retries: 0,
    expires_utc: new Date(Date.UTC(new Date(now).getUTCFullYear() + 1, 1)).toISOString(),
    enabled: true,
    plan_sha256: sha(JSON.stringify(p)),
    permission_receipt_sha256: sha('permission' + index),
    included_only: true,
    pricing_confirmed: true,
    excerpt_permitted: true,
    project_key_confirmed: true,
    ...change,
  };
  const r = makeReservation(p, sha('key' + index), sha(product), g, now);
  return { p, g, r };
}
function receipt(r: Reservation): Settlement {
  return {
    ...binding(r),
    kind: 'usage',
    input_tokens: 50,
    output_tokens: 10,
    provider_id_sha256: sha('id' + r.key),
    response_sha256: sha('response' + r.key),
  };
}
function bill(r: Reservation, n = 1, amount = 90, previous: string | null = null): Billing {
  return { ...binding(r), kind: 'bill', amount, invoice_sha256: sha(r.key + 'bill' + n), previous };
}
const reserve = (book: AccountingBook, entry: Reservation, time = Date.now()) =>
  book.apply({ kind: 'reserve', entry, time });
const dispatch = (book: AccountingBook, r: Reservation, time = Date.now()) =>
  book.apply({ kind: 'dispatch', ...binding(r), time, nonce_sha256: sha('single') });
it('quotes the exact wire plus all bounded overhead or falls back to context', () => {
  const { p } = setup(1);
  expect(exposure(p)).toMatchObject({ amount: 300, input_limit: 100, basis: 'enforced_request' });
  expect(exposure({ ...p, meter: undefined })).toMatchObject({
    amount: 10200,
    input_limit: 10000,
    estimate_micro_usd: 300,
    basis: 'context_fallback',
  });
  for (const patch of [
    { payload: p.payload + ' ' },
    { context: 190 },
    { input_bound: 1 },
    { meter: { ...p.meter!, overhead_tokens: -1 } },
    { output_rate: 0 },
  ])
    expect(() => exposure({ ...p, ...patch })).toThrow();
  expect(charge({ input_rate: 750, output_rate: 4500 }, 754, 244)).toBe(1664);
  expect(() => charge(p, Number.MAX_SAFE_INTEGER, 40)).toThrow();
});
it('serializes simultaneous reservations, workers and duplicate settlements across reopened stores', async () => {
  const root = await directory();
  const r = [1, 2, 3, 4].map((i) => setup(i, { period_micro_usd: 600 }).r);
  const ledger = () => filePilotLedger(root);
  const results = await Promise.all(r.map((x) => ledger().reserve(x)));
  expect(results.filter((x) => x === 'ok')).toHaveLength(2);
  const chosen = r[results.indexOf('ok')]!;
  const calls = await Promise.all([ledger().begin(chosen), ledger().begin(chosen)]);
  expect(calls.filter((x) => typeof x === 'object')).toHaveLength(1);
  expect(calls).toContain('duplicate');
  const events = await Promise.all([
    ledger().append(receipt(chosen)),
    ledger().append(receipt(chosen)),
  ]);
  expect(events.sort()).toEqual(['duplicate', 'ok']);
  expect(await ledger().accounting()).toMatchObject({
    held_micro_usd: 300,
    recognized_micro_usd: 70,
    released_micro_usd: 230,
    authorized_micro_usd: 0,
  });
  expect(await ledger().reserve({ ...chosen, run: sha('different') })).toBe('duplicate');
  expect(await ledger().reserve(setup(7, { period_micro_usd: 600 }).r)).toBe('budget');
});
it('retains pre-dispatch and uncertain exposure across interruption and admits only an exact late receipt', async () => {
  const root = await directory(),
    ledger = () => filePilotLedger(root);
  const a = setup(1).r,
    b = setup(2).r;
  expect(await ledger().reserve(a)).toBe('ok');
  expect(await ledger().append(receipt(a))).toBe('invalid_receipt');
  expect(await ledger().accounting()).toMatchObject({ held_micro_usd: 300 });
  expect(await ledger().append({ ...binding(a), kind: 'cancel' })).toBe('ok');
  expect(await ledger().begin(a)).toBe('duplicate');
  expect(await ledger().reserve(a)).toBe('duplicate');
  expect(await ledger().reserve(b)).toBe('ok');
  expect(await ledger().begin(b)).toBeTypeOf('object');
  expect(await ledger().append({ ...binding(b), kind: 'cancel' })).toBe('duplicate');
  expect(await ledger().append({ ...binding(b), kind: 'uncertain' })).toBe('ok');
  await writeFile(join(root, sha('partial') + '.pending'), '{');
  const event = receipt(b);
  for (const patch of [
    { key: a.key },
    { payload_sha256: sha('mutated') },
    { pricing: sha('tomorrow') },
    { plan: a.plan },
    { transaction: sha('forged') },
    { attempt: 1 },
    { input_tokens: 1.2 },
    { output_tokens: -1 },
    { provider_id_sha256: '' },
  ]) {
    expect(await ledger().append({ ...event, ...patch } as Settlement)).toBe('invalid_receipt');
  }
  expect(await ledger().accounting()).toMatchObject({
    held_micro_usd: 300,
    committed_micro_usd: 300,
    unresolved: 1,
  });
  expect(await ledger().reserve(setup(4).r)).toBe('ledger_unavailable');
  expect(await ledger().append(event)).toBe('ok');
  expect(await ledger().append(event)).toBe('duplicate');
  expect(await ledger().begin(b)).toBe('duplicate');
  expect(await ledger().accounting()).toMatchObject({
    held_micro_usd: 0,
    recognized_micro_usd: 70,
    committed_micro_usd: 70,
  });
  const stored = await readFile(join(root, '1.event'), 'utf8');
  await writeFile(join(root, '1.event'), stored.slice(0, -1));
  expect(await ledger().accounting()).toEqual({ status: 'ledger_unavailable' });
});
it('reconciles a bill, conflicting receipt and successive absolute adjustments without restoring attempts', () => {
  const book = new AccountingBook(),
    r = setup(1).r;
  expect(reserve(book, r)).toBe('ok');
  expect(dispatch(book, r)).toBe('ok');
  expect(book.apply(receipt(r))).toBe('ok');
  expect(book.apply({ ...receipt(r), output_tokens: 11 })).toBe('conflict');
  expect(book.report()).toMatchObject({ held_micro_usd: 300, committed_micro_usd: 300 });
  const larger = { ...receipt(r), output_tokens: 300, provider_id_sha256: sha('alternate') };
  expect(book.apply(larger)).toBe('conflict');
  expect(book.apply(larger)).toBe('duplicate');
  expect(book.report().held_micro_usd).toBe(650);
  const first = bill(r);
  expect(book.apply(first)).toBe('ok');
  expect(book.apply(first)).toBe('duplicate');
  expect(book.apply(bill(r, 2, 20))).toBe('conflict');
  expect(book.apply(bill(r, 2, 20, first.invoice_sha256))).toBe('ok');
  expect(book.apply(first)).toBe('duplicate');
  expect(book.report()).toMatchObject({
    billed_micro_usd: 20,
    recognized_micro_usd: 70,
    committed_micro_usd: 20,
    released_micro_usd: 280,
    authorized_micro_usd: 0,
  });
  expect(dispatch(book, r)).toBe('duplicate');
});
it('withholds overrun and prevents reusing the same response across transactions', () => {
  const book = new AccountingBook(),
    x = setup(1).r,
    y = setup(2).r,
    z = setup(3).r;
  for (const r of [x, y, z]) {
    expect(reserve(book, r)).toBe('ok');
    expect(dispatch(book, r)).toBe('ok');
  }
  expect(book.apply(receipt(x))).toBe('ok');
  expect(book.apply({ ...receipt(y), provider_id_sha256: receipt(x).provider_id_sha256 })).toBe(
    'invalid_receipt',
  );
  expect(book.apply({ ...receipt(y), output_tokens: 101 })).toBe('overrun');
  expect(book.apply({ ...receipt(z), input_tokens: 420 })).toBe('overrun');
  expect(book.report()).toMatchObject({ held_micro_usd: 740, recognized_micro_usd: 70 });
  expect(reserve(book, setup(4).r)).toBe('ledger_unavailable');
  expect(book.apply(bill(z))).toBe('ok');
  expect(book.report().held_micro_usd).toBe(300);
});
it('enforces request, product, batch, credit, lifetime and UTC-period ceilings without reissuing consent', () => {
  for (const field of [
    'request_micro_usd',
    'product_micro_usd',
    'run_micro_usd',
    'period_micro_usd',
    'credits_micro_usd',
    'lifetime_micro_usd',
  ]) {
    const book = new AccountingBook(),
      x = setup(1, { [field]: 299 }).r;
    expect(reserve(book, x)).toBe('budget');
  }
  for (const field of [
    'product_micro_usd',
    'run_micro_usd',
    'period_micro_usd',
    'credits_micro_usd',
    'lifetime_micro_usd',
  ]) {
    const book = new AccountingBook();
    const limits = { [field]: 350 };
    const x = setup(1, limits).r,
      y = setup(2, limits).r;
    expect(reserve(book, x)).toBe('ok');
    expect(dispatch(book, x)).toBe('ok');
    expect(book.apply(receipt(x))).toBe('ok');
    expect(reserve(book, y)).toBe('budget');
  }
  const jan = Date.parse('2028-01-31T23:59:59Z'),
    feb = jan + 1000;
  const limits = { period_micro_usd: 600, lifetime_micro_usd: 900 };
  const x = setup(1, limits, jan).r,
    y = setup(2, limits, jan).r;
  const book = new AccountingBook();
  expect(reserve(book, x, jan)).toBe('ok');
  expect(dispatch(book, x, jan)).toBe('ok');
  expect(reserve(book, y, jan)).toBe('ok');
  expect(dispatch(book, y, feb)).toBe('expired');
  expect(reserve(book, setup(3, limits, feb).r, feb)).toBe('ok');
  expect(book.apply(receipt(x))).toBe('ok');
  expect(reserve(book, setup(4, limits, feb).r, feb)).toBe('budget');
  expect(reserve(book, setup(5, limits, jan).r, jan)).toBe('expired');
  expect(book.report().transactions[0]?.period).toBe('2028-01');
});
it('checks cumulative exposure again at dispatch after a billing correction', () => {
  const book = new AccountingBook();
  const scope = { run_micro_usd: 380 };
  const a = setup(1, scope).r,
    b = setup(2, scope).r;
  expect(reserve(book, a)).toBe('ok');
  expect(dispatch(book, a)).toBe('ok');
  expect(book.apply(receipt(a))).toBe('ok');
  expect(reserve(book, b)).toBe('ok');
  expect(book.apply(bill(a))).toBe('ok');
  expect(dispatch(book, b)).toBe('budget');
  expect(book.apply({ ...binding(b), kind: 'cancel' })).toBe('ok');
  expect(reserve(book, b)).toBe('duplicate');
  expect(book.report()).toMatchObject({ held_micro_usd: 0, committed_micro_usd: 90 });
});
it('treats legacy ledgers as immutable, even with an apparently accepted receipt', async () => {
  const root = await directory();
  const r = setup(1).r,
    original = JSON.stringify({ ...r, attempts: 1 });
  await writeFile(join(root, r.key + '.reserve'), original);
  const store = filePilotLedger(root);
  expect(await store.accounting()).toMatchObject({
    status: 'legacy',
    held_micro_usd: 300,
    authorized_micro_usd: 0,
  });
  expect(await store.reserve(setup(2).r)).toBe('ledger_unavailable');
  expect(await readdir(root)).toEqual([r.key + '.reserve']);
  expect(await readFile(join(root, r.key + '.reserve'), 'utf8')).toBe(original);
});

it('exercises the one-use Windows ticket guard in isolation without loading the worker', async () => {
  const file = fileURLToPath(new URL('../windows/Invoke-IngestionResponses.ps1', import.meta.url));
  const source = await readFile(file, 'utf8');
  const guard = source.slice(
    source.indexOf('function Test-InactiveRecovery'),
    source.indexOf('function Invoke-IngestionWorker'),
  );
  expect(guard).toContain('[IO.FileMode]::CreateNew');
  expect(guard).not.toMatch(
    /Import-Clixml|WebRequest|GetFolderPath|Net.Http|Invoke-IngestionWorker/,
  );
  if (process.platform !== 'win32') return;
  const root = await directory(),
    ledger = filePilotLedger(root);
  const { p, g } = setup(1);
  const payload = JSON.stringify({ max_output_tokens: 100 });
  const r = makeReservation(
    { ...p, meter: undefined, payload },
    sha('unique'),
    sha('fixture'),
    { ...g, run_micro_usd: 30000, credits_micro_usd: 30000, product_micro_usd: 30000 },
    Date.now(),
  );
  expect(await ledger.reserve(r)).toBe('ok');
  const ticket = await ledger.begin(r);
  if (typeof ticket === 'string') throw Error(ticket);
  const packet = { intent: 'reserved.responses.v2', payload, ticket, expires: r.expires };
  const invoke = (value: unknown) =>
    execFileSync(
      'pwsh',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `
 $ErrorActionPreference='Stop'
 $errors=$null;$tokens=$null
 $null=[System.Management.Automation.Language.Parser]::ParseFile('${file.replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
 if ($errors.Count) {throw 'Bad worker syntax'}
 ${guard}
 $inputData=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
 Confirm-AccountingTicket $inputData.root $inputData.packet
 `,
      ],
      { input: JSON.stringify({ root, packet: value }), encoding: 'utf8' },
    ).trim();
  expect(invoke({ ...packet, payload: payload + ' ' })).toBe('False');
  expect(invoke({ ...packet, ticket: { ...ticket, nonce: sha('wrong') } })).toBe('False');
  expect(invoke({ ...packet, expires: 1 })).toBe('False');
  const marker = join(root, '.expedition-recovery-inactive');
  await writeFile(marker, 'fictional', { flag: 'wx' });
  expect(invoke(packet)).toBe('False');
  await rm(marker);
  expect(invoke(packet)).toBe('True');
  expect(invoke(packet)).toBe('False');
  expect(await ledger.accounting()).toMatchObject({ held_micro_usd: 10200, unresolved: 1 });
}, 60000);

it('resumes one path-bound historical cutover and denies copied history and the previous writer', async () => {
  const root = join(await directory(), 'isolated-transition');
  await makeDirectory(root);
  const time = Date.now();
  const { p, r } = setup(18, {}, time);
  const raw = JSON.stringify({ id: 'fictional', usage: { input_tokens: 50, output_tokens: 10 } });
  const usage = { ...receipt(r), response_sha256: sha(raw), provider_id_sha256: sha('fictional') };
  const snapshot = {
    time,
    reservation: r,
    usage,
    raw,
    wire: p.payload,
    original: JSON.stringify({ ...r, attempts: 1 }),
    receipt: JSON.stringify({
      plan: r.plan,
      events: [{ input_tokens: 50, output_tokens: 10, estimated_micro_usd: 70 }],
    }),
  };
  for (const stop of ['preserved', 'prepared'] as const)
    await expect(rehearseTransition(root, [snapshot], stop)).rejects.toThrow('Interrupted');
  const path = join(root, 'legacy'),
    old = filePilotLedger(path);
  expect((await old.accounting()).status).toBe('legacy');
  const a = await rehearseTransition(root, [snapshot]);
  expect((await rehearseTransition(root, [snapshot])).seal).toBe(a.seal);
  expect(a.current).toMatchObject({
    available_micro_usd: 999930,
    recognized_micro_usd: 70,
    authorized_micro_usd: 0,
  });
  // Prove path binding with a fictional installation under the disposable
  // test directory. Planning never touches or creates its target.
  const mock = join(await directory(), 'ingestion-usage-v1');
  const seal = await readFile(join(path, 'reconciled'), 'utf8');
  const members = JSON.parse(seal).members;
  const preview = transitionProposal(mock, seal, a.seal, members);
  expect(preview.activated).toBe(false);
  await expect(readdir(mock)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(() => transitionProposal(mock, seal, a.seal, members.slice(1))).toThrow();
  await cp(path, mock, { recursive: true });
  expect((await filePilotLedger(mock, a.seal).accounting()).status).toBe('ledger_unavailable');
  await writeFile(join(mock, 'reconciled'), preview.content);
  expect(await filePilotLedger(mock, preview.digest).accounting()).toEqual(a.current);
  expect((await filePilotLedger(mock).accounting()).status).toBe('ledger_unavailable');
  const next = filePilotLedger(path, a.seal);
  expect(await next.reserve(r)).toBe('duplicate');
  const second = setup(19).r;
  expect(await old.reserve(second)).toBe('ledger_unavailable');
  expect(await next.reserve(second)).toBe('ok');
  expect(await next.reserve(second)).toBe('duplicate');
  expect((await rehearseTransition(root, [snapshot])).current).toMatchObject({
    held_micro_usd: 300,
  });
  const target = join(await directory(), 'legacy');
  await cp(path, target, { recursive: true });
  expect(await filePilotLedger(target, a.seal).reserve(setup(20).r)).toBe('ledger_unavailable');
  await expect(rehearseTransition(root, [{ ...snapshot, wire: 'changed' }])).rejects.toThrow(
    'Unmatched',
  );
});
