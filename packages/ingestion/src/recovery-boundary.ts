import { lstatSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Written before the first restored byte. Walk both the configured name and
// its physical parents, including a not-yet-created child under a junction.
// Never clear the marker in the application. ACLs and offline isolation still
// protect against an administrator moving files or running historical code.
export function assertActiveStorage(path: string) {
  const seen = new Set<string>();
  function inspect(start: string) {
    let at = start;
    let physical = false;
    while (!seen.has(at)) {
      seen.add(at);
      if (lstatSync(join(at, '.expedition-recovery-inactive'), { throwIfNoEntry: false }))
        throw Error('Inactive recovery copy. Reconcile before use.');
      if (!physical && lstatSync(at, { throwIfNoEntry: false })) {
        physical = true;
        inspect(realpathSync.native(at));
      }
      at = dirname(at);
    }
  }
  inspect(resolve(path));
  inspect(process.cwd());
}
