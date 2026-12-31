import { readdir, readFile, open, link, unlink, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha } from './accounting.js';
import type { Mandate } from './incremental-budget.js';
export type PauseReason =
  | 'insufficient_funding'
  | 'authorization_exhausted'
  | 'hard_limit'
  | 'deferred'
  | 'owner_pause'
  | 'connection_lost'
  | 'cancelled'
  | 'expired_permission'
  | 'funding_expired'
  | 'pool_busy';
type Change<T> =
  | { kind: 'pause'; reason: PauseReason; view: T }
  | { kind: 'resume' }
  | { kind: 'successor'; authorization: number; until: number; confirmed: true }
  | { kind: 'advisory' };
type Row<T> = { previous: string; owner: string; at: number; change: Change<T> };
const hash = (o: unknown) => sha(JSON.stringify(o));

// Financial control history is separate from the immutable technical work.
// Inspection never appends or advances this chain. Competing commands based on
// the same revision cannot both publish. Only the backend owns the directory.
export function workloadControl<T>(
  root: string,
  owner: string,
  initial: Mandate,
  hard: number,
  expires: number,
) {
  const path = (n: number) => join(root, 'workload-' + n + '.json');
  function fold(rows: Row<T>[]) {
    let mandate = initial,
      previous = initial.receipt;
    let pause: Extract<Change<T>, { kind: 'pause' }> | undefined;
    let warned = false;
    for (const row of rows) {
      const c = row.change;
      if (
        pause?.reason === 'cancelled' ||
        row.previous !== previous ||
        row.owner !== owner ||
        !Number.isSafeInteger(row.at) ||
        row.at > Date.now()
      )
        throw Error('Changed control history');
      previous = hash(row);
      if (c.kind === 'pause') pause = c;
      else if (c.kind === 'resume' && pause) pause = undefined;
      else if (c.kind === 'advisory' && !warned) warned = true;
      else if (
        c.kind === 'successor' &&
        pause &&
        c.confirmed === true &&
        Number.isSafeInteger(c.authorization) &&
        c.authorization >= mandate.authorization &&
        c.authorization <= hard &&
        Number.isSafeInteger(c.until) &&
        c.until >= mandate.until &&
        c.until > row.at &&
        c.until <= expires &&
        (c.authorization > mandate.authorization || c.until > mandate.until)
      ) {
        mandate = { ...mandate, authorization: c.authorization, until: c.until, receipt: previous };
        pause = undefined;
      } else throw Error('Invalid workload transition');
    }
    return { mandate, revision: previous, warned, pause };
  }
  async function read() {
    const names = (await readdir(root)).filter(
      (n) => n.startsWith('workload-') && n.endsWith('.json'),
    );
    const rows: Row<T>[] = [];
    for (let i = 1; i <= names.length; i++) {
      const p = path(i);
      if (!(await lstat(p)).isFile()) throw Error('Unsafe control record');
      const { row, digest } = JSON.parse(await readFile(p, 'utf8'));
      if (digest !== hash(row)) throw Error('Altered control');
      rows.push(row);
    }
    return rows;
  }
  return {
    inspect: async () => fold(await read()),
    async append(previous: string, change: Change<T>) {
      const rows = await read();
      const row = { previous, owner, at: Date.now(), change };
      const state = fold([...rows, row]);
      const dest = path(rows.length + 1);
      const tmp = join(root, randomUUID() + '.pending');
      const f = await open(tmp, 'wx', 0o600);
      try {
        try {
          await f.writeFile(JSON.stringify({ row, digest: hash(row) }));
          await f.sync();
        } finally {
          await f.close();
        }
        await link(tmp, dest);
      } finally {
        await unlink(tmp);
      }
      return state;
    },
  };
}
