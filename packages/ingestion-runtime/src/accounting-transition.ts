import { assertActiveStorage } from '@expedition/ingestion';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { mkdir, lstat, open, readFile, link, realpath, readdir } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import { AccountingBook, sha, binding, type Reservation, type Settlement } from './accounting.js';
import { filePilotLedger } from './accounting-journal.js';

export type SealedPurchase = {
  reservation: Reservation;
  time: number;
  usage: Settlement;
  original: string;
  receipt: string;
  raw: string;
  wire: string;
};
// Non-exported rehearsal module (no runtime entry point). The caller owns
// independent authentication of sealed provider replies. This function checks
// conservation and identity only. Never point it at an installation ledger.
// One fixed destination per private simulation. The v1 and v2 readers both
// refuse a directory containing the transition seal. No second writable tree.
export async function rehearseTransition(
  root: string,
  records: SealedPurchase[],
  interrupt?: 'preserved' | 'prepared',
) {
  const path = resolve(root);
  if (
    basename(path) !== 'isolated-transition' ||
    (await realpath(path)) !== path ||
    (await lstat(path)).isSymbolicLink() ||
    !records.length
  )
    throw Error('Requires an isolated rehearsal directory');
  const pinned = new Map<string, string>();
  const book = new AccountingBook();
  const events = [];
  for (const { reservation: r, time, usage, original, receipt, raw, wire } of records) {
    const before = JSON.parse(original),
      prior = JSON.parse(receipt),
      provider = JSON.parse(raw);
    if (
      before.attempts !== 1 ||
      ![
        'key',
        'product',
        'run',
        'plan',
        'policy',
        'permission',
        'expires',
        'amount',
        'payload_sha256',
      ].every((k) => before[k] === r[k as keyof Reservation]) ||
      prior.plan !== r.plan ||
      prior.events?.length !== 1 ||
      usage.response_sha256 !== sha(raw) ||
      usage.provider_id_sha256 !== sha(provider.id) ||
      r.payload_sha256 !== sha(wire) ||
      usage.input_tokens !== provider.usage.input_tokens ||
      usage.output_tokens !== provider.usage.output_tokens ||
      usage.input_tokens !== prior.events[0].input_tokens ||
      usage.output_tokens !== prior.events[0].output_tokens
    )
      throw Error('Unmatched historical purchase');
    const commands = [
      { kind: 'reserve' as const, time, entry: r },
      {
        ...binding(r),
        kind: 'dispatch' as const,
        time,
        nonce_sha256: sha('expired rehearsal ' + r.key),
      },
      usage,
    ];
    for (const event of commands) {
      if (book.apply(event) !== 'ok') throw Error('Inconsistent receipt history');
      events.push(event);
    }
    if (book.report().transactions.at(-1)?.recognized !== prior.events[0].estimated_micro_usd)
      throw Error('Settlement mismatch');
    for (const [suffix, value] of [
      ['.reserve', original],
      ['.usage', receipt],
      ['.0.sent', ''],
    ] as const)
      pinned.set(r.key + suffix, value);
  }
  const original = book.report();
  // A single stable path, not a caller-supplied migration target. Check
  // every legacy byte on restart before making a pending snapshot visible.
  assertActiveStorage(path);
  const copy = join(path, 'legacy');
  try {
    await mkdir(copy);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  if ((await realpath(copy)) !== copy) throw Error('Redirected copy');
  async function publish(dir: string, name: string, body: string) {
    const file = join(dir, name);
    // Keep unfinished staging in the parent, outside the one writer's
    // journal. Only publish a synced inode. A torn suffix never becomes
    // the sealed transition and an abandoned staging name is inert.
    const temporary = join(path, randomUUID() + '.pending');
    const fd = await open(temporary, 'wx', 0o600);
    try {
      try {
        await fd.writeFile(body);
        await fd.sync();
      } finally {
        await fd.close();
      }
      try {
        await link(temporary, file);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    } finally {
      await unlink(temporary);
    }
    if (!(await lstat(file)).isFile() || (await readFile(file, 'utf8')) !== body)
      throw Error('Divergent historical snapshot');
  }
  for (const [name, body] of pinned) await publish(copy, name, body);
  if (
    (await readdir(copy)).some(
      (n) => !pinned.has(n) && n !== 'reconciled' && !/^[1-9][0-9]*\.event$/.test(n),
    )
  )
    throw Error('Unknown historical liability');
  const legacy = filePilotLedger(copy);
  if (interrupt === 'preserved') throw Error('Interrupted before preparation');
  const serialized = JSON.stringify({
    path: sha(path),
    members: Array.from(pinned, ([k, v]) => [k, sha(v)]),
    events,
  });
  await publish(path, 'shadow', serialized);
  if (interrupt === 'prepared') throw Error('Interrupted before cutover');
  try {
    await link(join(path, 'shadow'), join(copy, 'reconciled'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  if (
    !(await lstat(join(copy, 'reconciled'))).isFile() ||
    (await readFile(join(copy, 'reconciled'), 'utf8')) !== serialized
  )
    throw Error('Conflicting cutover');
  if ((await legacy.status()).status !== 'ledger_unavailable')
    throw Error('Legacy writer still enabled');
  const replay = new AccountingBook();
  for (const event of JSON.parse(serialized).events)
    if (replay.apply(event) !== 'ok') throw Error('Unprovable history');
  const duplicates = records.map(({ time, reservation }) =>
    replay.apply({ kind: 'reserve', time, entry: reservation }),
  );
  if (
    duplicates.some((x) => x !== 'duplicate') ||
    JSON.stringify(original) !== JSON.stringify(replay.report())
  )
    throw Error('Unsafe transition');
  const successor = filePilotLedger(copy, sha(serialized));
  for (const x of records)
    if ((await successor.reserve(x.reservation)) !== 'duplicate')
      throw Error('Historical identity not protected');
  const current = await successor.accounting();
  if (!('transactions' in current)) throw Error('Cannot reopen successor');
  return {
    current,
    seal: sha(serialized),
    duplicates,
    statement: replay.report(),
    legacy_writable: false,
    activation: false,
  };
}

// Prepare bytes only. Reconcile an authenticated, quiescent six-member
// inventory before requesting a separate owner decision. No directory read,
// migration endpoint or installation state is implied by this projection.
export function transitionProposal(
  target: string,
  rehearsal: string,
  seal: string,
  inventory: ReadonlyArray<readonly [string, string]>,
) {
  const path = resolve(target);
  if (basename(path) !== 'ingestion-usage-v1' || path !== target || sha(rehearsal) !== seal)
    throw Error('Unbound historical transition');
  const { members, events } = JSON.parse(rehearsal) as {
    members: [string, string][];
    events: Parameters<AccountingBook['apply']>[0][];
  };
  const expected = new Map(inventory);
  if (
    !expected.size ||
    expected.size !== inventory.length ||
    members.length !== expected.size ||
    new Set(members.map(([k]) => k)).size !== members.length ||
    members.some(([k, v]) => !expected.has(k) || expected.get(k) !== v)
  )
    throw Error('Historical inventory mismatch');
  const book = new AccountingBook();
  for (const e of events) if (book.apply(e) !== 'ok') throw Error('Unsafe historical prefix');
  const statement = book.report();
  if (
    statement.status !== 'available' ||
    statement.reservations * 3 !== members.length ||
    !statement.transactions.every((t) =>
      ['.reserve', '.usage', '.0.sent'].every((s) => expected.has(t.id + s)),
    )
  )
    throw Error('Unsettled history');
  const content = JSON.stringify({ path: sha(path), members, events });
  return { content, digest: sha(content), statement, activated: false };
}
