// Fixture-only observer. Both Edge rehearsal and the human console use this
// exact barrier. It cannot authorize, submit judgments or select a store.
import { setTimeout as wait } from 'node:timers/promises';
export function observer(notify) {
  let pending,
    automatic = false,
    delay = 2000,
    after = 'ok';
  const status = () => ({ automatic, delay, waiting: pending?.stage ?? null, after });
  function command(action) {
    if (action === 'stop') {
      automatic = false;
      return;
    }
    if (action === 'slow') {
      delay = 8000;
      return;
    }
    if (action === 'normal') {
      delay = 2000;
      return;
    }
    if (action === 'play') automatic = true;
    if (['truncated', 'uncertain', 'different', 'expired', 'short', 'lapse'].includes(action)) {
      if (pending?.stage !== 'generate') throw Error('Wait for a held generation');
      after = action;
    } else if (!['next', 'play'].includes(action)) throw Error('Unknown observer action');
    if (!pending && action === 'next') throw Error('No simulation waiting');
    pending?.resolve();
    pending = undefined;
  }
  return {
    command,
    status,
    async gate(stage) {
      if (pending) throw Error('Concurrent simulation');
      if (!automatic)
        await new Promise((resolve) => {
          pending = { stage, resolve };
          notify(status());
        });
      const result = after;
      after = 'ok';
      await wait(delay);
      return result;
    },
  };
}
export const guide = `
PRIVATE OFFLINE PRACTICE   No live access. All activity is fictional.
Use a private Edge window. Paste the address directly. Leave this terminal
open. Press Enter here only when ready for a fresh five-minute pairing code.
Enter again to replace it. Pairing only connects the monitor.
Observer commands (each followed by Enter)
  status     show current barrier     next     finish ONE operation
  play       release and auto-run      stop     hold from next operation
  slow       eight second delay        normal   two second delay
  code       expire pairing code       session  expire browser session
At a held GENERATE, choose instead of next to release with a fault
  truncated  charged partial output    uncertain  unknown delivery
  different  meter mismatch            expired    advance clock 11 minutes
  short      reduce next funding       lapse      expire next funding
For expired set an initial operator deadline about ten minutes ahead.
Once paused or stopped, use restart to reopen the same installation.
  fund       refresh fictional allocation at a settled pause
  interrupt  interrupt derived settlement at pause and reopen
  invoice    insert conflicting fictional invoice at pause and reopen
  reset      exit and start an entirely fresh fictional installation
  quit       stop this practice console. Files remain isolated.
Wait for a visible pause, hold or terminal result before restart or reset.
Use help to repeat this list. No owner time or approval is recorded.`;
