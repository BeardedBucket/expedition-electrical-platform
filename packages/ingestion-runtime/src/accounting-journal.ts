import { assertActiveStorage } from '@expedition/ingestion';
import type { FundingCheck, BudgetPosition } from './incremental-budget.js';
import { referencePolicy } from './reference-policy.js';
import { randomBytes } from 'node:crypto';
import { open, mkdir, readFile, readdir, realpath, lstat, link, unlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  AccountingBook,
  binding,
  pilotMaximum,
  sha,
  type Event,
  type Reservation,
  type Decision,
  type Statement,
  type Billing,
  type Settlement,
} from './accounting.js';

export type Ticket = {
  key: string;
  attempt: 0;
  reservation: number;
  dispatch: number;
  nonce: string;
  transaction: string;
};
export type Ledger = {
  countClaim?(key: string, digest: string, create: boolean): Promise<boolean>;
  record?(key: string): Promise<ReturnType<AccountingBook['record']>>;
  prefix?(digest: string): Promise<Statement | undefined>;
  inspect?(entry: Reservation, check: FundingCheck): Promise<BudgetPosition>;
  reserve(entry: Reservation, check?: FundingCheck): Promise<Decision>;
  begin(entry: Reservation, check?: FundingCheck): Promise<Decision | Ticket>;
  append(
    event: Billing | Settlement | Extract<Event, { kind: 'cancel' | 'uncertain' }>,
  ): Promise<Decision>;
};
export type AccountingReport =
  | Statement
  | { status: 'ledger_unavailable' }
  | {
      status: 'legacy';
      reservations: number;
      reserved_micro_usd: number;
      held_micro_usd: number;
      available_micro_usd: number;
      authorized_micro_usd: 0;
    };
const member = (n: number) => n + '.event';
const temporary = /^[a-f0-9]{64}\.pending$/;
const sent = /^[a-f0-9]{64}\.0\.sent$/;
const legacy = /^[a-f0-9]{64}\.(reserve|usage)$/;
const keyPattern = /^[a-f0-9]{64}$/;
type RecordLine = { previous: string; event: Event; checksum: string };
type Fold = {
  book: AccountingBook;
  last: string;
  size: number;
  positions: Map<string, number>;
  historical?: Statement;
  legacy?: Extract<AccountingReport, { status: 'legacy' }>;
};

// Only the trusted local installation owns this directory. A process with
// permission to replace or truncate history is outside the threat boundary.
// No PID lock recovery and no partial final record: publish a synced inode
// with a no-replace hard link. Each competing writer must reread and reduce
// the winning prefix before it can claim another sequence number.
export function filePilotLedger(path: string, rehearsalSeal?: string) {
  return journal(path, rehearsalSeal);
}
// Different purpose, different directory, same append-only transaction guards.
// A research book must never migrate or open a pilot ledger.
export function fileResearchLedger(path: string, channel?: 'included' | 'intercepted') {
  if (basename(resolve(path)) !== 'research-v3') throw Error('Dedicated research journal required');
  return journal(path, undefined, referencePolicy, channel);
}
function journal(
  path: string,
  rehearsalSeal?: string,
  study?: typeof referencePolicy,
  channel?: 'included' | 'intercepted',
) {
  const root = resolve(path);
  async function directory(create = true) {
    if (create) assertActiveStorage(root);
    let d = root;
    const chain = [];
    while (true) {
      chain.unshift(d);
      const parent = resolve(d, '..');
      if (d === parent) break;
      d = parent;
    }
    for (const [i, component] of chain.entries()) {
      if (create && i >= chain.length - 2)
        await mkdir(component).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
      const stat = await lstat(component).catch((e) => {
        if (!create && component === root && e.code === 'ENOENT') return undefined;
        throw e;
      });
      if (!stat) return false;
      if (
        stat.isSymbolicLink() ||
        !stat.isDirectory() ||
        resolve(await realpath(component)).toLowerCase() !== component.toLowerCase()
      )
        throw Error('Unsafe ledger path');
    }
    return true;
  }

  async function read(want?: string): Promise<Fold> {
    const state: Fold = {
      book: new AccountingBook(study),
      last: '',
      size: 0,
      positions: new Map(),
    };
    if (!(await directory(false))) {
      if (rehearsalSeal !== undefined) throw Error('Missing transition');
      return state;
    }
    let names = (await readdir(root)).filter((x) => !temporary.test(x));
    for (const n of names) if (!(await lstat(join(root, n))).isFile()) throw Error('Unsafe member');
    // A rehearsal uses exactly one root. The old writer refuses the
    // unknown seal member. The new writer must prove every original member
    // and the path-bound immutable prefix before each subsequent append.
    // Count claims have no monetary value. Keep them in the same protected
    // namespace as generation attempts, outside the financial hash chain.
    if (study) names = names.filter((n) => !/^[a-f0-9]{64}\.count$/.test(n));
    if (study && names.some((n) => !sent.test(n) && !/^\d+\.event$/.test(n)))
      throw Error('Invalid research journal');
    if (rehearsalSeal !== undefined) {
      if (!names.includes('reconciled') || !keyPattern.test(rehearsalSeal))
        throw Error('Incomplete transition');
      const bytes = await readFile(join(root, 'reconciled'), 'utf8');
      if (sha(bytes) !== rehearsalSeal) throw Error('Seal mismatch');
      const prefix = JSON.parse(bytes) as {
        path: string;
        members: [string, string][];
        events: Event[];
      };
      // Historical rehearsals are pinned to parent/legacy. The successor
      // contract also admits an exact installation leaf bound by its full
      // canonical path. A copied rehearsal seal must never activate it.
      const rehearsal =
        prefix.path === sha(resolve(root, '..')) && resolve(root, '..', 'legacy') === root;
      const installation =
        prefix.path === sha(root) && resolve(root, '..', 'ingestion-usage-v1') === root;
      if (!rehearsal && !installation) throw Error('Copied prefix');
      const ignore = new Set(['reconciled']);
      for (const [name, digest] of prefix.members) {
        if (
          !names.includes(name) ||
          !(legacy.test(name) || sent.test(name)) ||
          sha(await readFile(join(root, name), 'utf8')) !== digest
        )
          throw Error('Legacy member changed');
        ignore.add(name);
      }
      for (const event of prefix.events)
        if (state.book.apply(event) !== 'ok') throw Error('Invalid historical prefix');
      names = names.filter((n) => !ignore.has(n));
      if (names.some((n) => legacy.test(n))) throw Error('Unaccounted legacy member');
      state.last = rehearsalSeal;
    }
    if (names.some((n) => legacy.test(n))) {
      // Never upgrade a v1 installation in place or treat a text status
      // as evidence of actual charges. Its every reservation stays held.
      let amount = 0,
        count = 0;
      for (const n of names) {
        const key = n.split('.')[0]!;
        if (!(legacy.test(n) || sent.test(n)) || !names.includes(key + '.reserve'))
          throw Error('Mixed or damaged ledger');
        if (n.endsWith('.reserve')) {
          const row = JSON.parse(await readFile(join(root, n), 'utf8'));
          if (
            row.key !== key ||
            !Number.isSafeInteger(row.amount) ||
            row.amount <= 0 ||
            row.attempts !== 1 ||
            ![row.plan, row.run, row.product, row.policy, row.permission, row.payload_sha256].every(
              (v) => typeof v === 'string' && keyPattern.test(v),
            )
          )
            throw Error('Invalid original');
          amount += row.amount;
          count++;
        }
      }
      if (!Number.isSafeInteger(amount) || amount > pilotMaximum)
        throw Error('Invalid original total');
      state.legacy = {
        status: 'legacy',
        reservations: count,
        reserved_micro_usd: amount,
        held_micro_usd: amount,
        available_micro_usd: Math.max(0, pilotMaximum - amount),
        authorized_micro_usd: 0,
      };
      return state;
    }
    const events = names.filter((n) => !sent.test(n)).sort((a, b) => parseInt(a) - parseInt(b));
    // A pinned prefix may precede unrelated operations in the same pool.
    // Only expose a match after validating the complete journal.
    function checkpoint() {
      if (want && !state.historical) {
        const report = state.book.report();
        if (sha(JSON.stringify(report)) === want) state.historical = report;
      }
    }
    checkpoint();
    const dispatched = new Set<string>();
    for (const n of events) {
      if (n !== member(++state.size)) throw Error('Discontinuous ledger');
      const bytes = await readFile(join(root, n), 'utf8');
      const row: RecordLine = JSON.parse(bytes);
      const { previous, event, checksum } = row;
      if (study && event.kind === 'reserve' && event.entry.research?.channel !== channel)
        throw Error('Foreign research channel');
      if (
        previous !== state.last ||
        JSON.stringify({ previous, event, checksum }) !== bytes ||
        sha(JSON.stringify({ previous, event })) !== checksum
      )
        throw Error('Corrupt history');
      const decision = state.book.apply(event);
      if (!stored(event, decision)) throw Error('Invalid accounting sequence');
      if (event.kind === 'reserve') state.positions.set(event.entry.key, state.size);
      if (event.kind === 'dispatch') dispatched.add(event.key);
      state.last = checksum;
      checkpoint();
    }
    for (const n of names)
      if (sent.test(n) && (!dispatched.has(n.split('.')[0]!) || (await lstat(join(root, n))).size))
        throw Error('Unknown worker ticket');
    return state;
  }
  function stored(event: Event, decision: Decision) {
    return (
      decision === 'ok' ||
      (event.kind === 'usage' && (decision === 'conflict' || decision === 'overrun'))
    );
  }
  async function transact(
    input: Event,
    nonce?: string,
    check?: FundingCheck,
  ): Promise<Decision | Ticket> {
    const event = structuredClone(input);
    try {
      await directory();
      // Contention only: retries never invoke a provider. Bound the local
      // re-read work under a burst and fail closed after 32 competing wins.
      for (let i = 0; i < 32; i++) {
        const state = await read();
        if (state.legacy) return 'ledger_unavailable';
        if (event.kind === 'reserve' || event.kind === 'dispatch') {
          // A competing winner invalidates this observation. Sample again
          // against the winning history before trying the next sequence.
          if (check) event.funding = await check(sha(JSON.stringify(state.book.report())));
          event.time = Date.now();
        }
        const decision = state.book.apply(event);
        if (!stored(event, decision)) return decision;
        const previous = state.last;
        const checksum = sha(JSON.stringify({ previous, event }));
        const dest = join(root, member(state.size + 1));
        const staging = join(root, randomBytes(32).toString('hex') + '.pending');
        const file = await open(staging, 'wx', 0o600);
        try {
          try {
            await file.writeFile(JSON.stringify({ previous, event, checksum }));
            await file.sync();
          } finally {
            await file.close();
          }
          try {
            await link(staging, dest);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
            throw e;
          }
        } finally {
          await unlink(staging);
        }
        if (event.kind === 'dispatch')
          return {
            key: event.key,
            attempt: 0,
            nonce: nonce!,
            transaction: event.transaction,
            reservation: state.positions.get(event.key)!,
            dispatch: state.size + 1,
          };
        return decision;
      }
    } catch {
      /* Uncertain commit is recovered by rereading the journal, never by resending. */
    }
    return 'ledger_unavailable';
  }
  const ledger: Ledger = {
    async countClaim(key, digest, create) {
      if (!study || !keyPattern.test(key) || !keyPattern.test(digest) || !(await directory(create)))
        return false;
      const target = join(root, key + '.count');
      if (create) {
        // A partial marker is uncertain, never a retry opportunity.
        const f = await open(target, 'wx', 0o600);
        try {
          await f.writeFile(digest);
          await f.sync();
        } finally {
          await f.close();
        }
      }
      return (await lstat(target)).isFile() && (await readFile(target, 'utf8')) === digest;
    },
    async record(key) {
      return (await read()).book.record(key);
    },
    async prefix(digest) {
      return (await read(digest)).historical;
    },
    async inspect(entry, check) {
      const state = await read();
      if (state.legacy) throw Error('Legacy accounting');
      return state.book.position(
        entry,
        await check(sha(JSON.stringify(state.book.report()))),
        Date.now(),
      );
    },
    async reserve(entry, check) {
      if (study && entry.research?.channel !== channel) throw Error('Foreign reservation');
      return (await transact({ kind: 'reserve', entry, time: 0 }, undefined, check)) as Decision;
    },
    async begin(entry, check) {
      const nonce = randomBytes(32).toString('hex');
      return transact(
        { ...binding(entry), kind: 'dispatch', nonce_sha256: sha(nonce), time: 0 },
        nonce,
        check,
      );
    },
    async append(event) {
      if (!['usage', 'bill', 'cancel', 'uncertain'].includes(event.kind)) return 'invalid_receipt';
      return (await transact(event)) as Decision;
    },
  };
  async function accounting(): Promise<AccountingReport> {
    try {
      const s = await read();
      return s.legacy ?? s.book.report();
    } catch {
      return { status: 'ledger_unavailable' };
    }
  }
  return {
    ...ledger,
    accounting,
    async status() {
      try {
        assertActiveStorage(root);
      } catch {
        return { status: 'ledger_unavailable' as const };
      }
      const info = await accounting();
      if (info.status === 'ledger_unavailable') return info;
      return {
        status: info.status === 'available' ? ('available' as const) : ('reconcile' as const),
        reservations: info.reservations,
        reserved_micro_usd: info.reserved_micro_usd,
        remaining_micro_usd: info.status === 'available' ? info.available_micro_usd : 0,
      };
    },
  };
}
