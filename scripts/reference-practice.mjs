// Fixture-only observer. Both Edge rehearsal and the human console use this
// exact barrier. It cannot authorize, submit judgments or select a store.
import { setTimeout as wait } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { setTimeout, clearTimeout } from 'node:timers';

// Two full weekly opportunities to return to the same offline exercise
// accommodate a missed weekend without indefinite authority. This is
// fictional fixture data only. The plan, release and allocation refer to
// one immutable expiry, including after restart. Earlier limits (including
// explicit expiry trials, count freshness and user limits) still win.
export function practiceValidity(issued) {
  const expires = issued + 14 * 24 * 3600_000;
  return { starts: issued, ends: expires, expires };
}

// The value is input on a private pipe only. No process arguments, event
// logs, output messages or files contain the value. The same form is used
// by the human desktop and by an automated test on a separate, never
// activated Windows desktop. A failed isolation step must stop the test.
const presentation = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Threading;
public static class PrivatePractice {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, int access, IntPtr security);
    [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    public static void Show(string value, bool isolated) {
        if(value == null || value.Length != 32 || !Environment.UserInteractive) return;
        IntPtr desktop = IntPtr.Zero;
        // A fresh thread has no window handles on the user's desktop.
        // The test asks for window creation and object access only.
        // No input-desktop activation or keyboard/mouse injection.
        Thread work = new Thread(delegate() {
            try {
                if(isolated) {
                    desktop = CreateDesktop("Practice-" + Guid.NewGuid().ToString("N"), IntPtr.Zero, IntPtr.Zero, 0, 0x83, IntPtr.Zero);
                    if(desktop == IntPtr.Zero || !SetThreadDesktop(desktop)) return;
                }
                using(Form f = new Form())
                using(System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer())
                using(Font font = new Font(FontFamily.GenericMonospace, isolated ? 20f : 16f)) {
                    f.Text = "Fictional practice";
                    f.StartPosition = FormStartPosition.CenterScreen;
                    f.FormBorderStyle = FormBorderStyle.FixedDialog;
                    f.AutoSize = true;
                    f.AutoSizeMode = AutoSizeMode.GrowAndShrink;
                    f.MaximizeBox = false;
                    f.MinimizeBox = false;
                    var box = new FlowLayoutPanel { AutoSize=true, FlowDirection=FlowDirection.TopDown, WrapContents=false, Padding=new Padding(15) };
                    var label = new Label { Text=value, Font=font, AutoSize=true };
                    box.Controls.Add(new Label { Text="Private pairing for your local tab. Never share this value.", AutoSize=true });
                    box.Controls.Add(label);
                    box.Controls.Add(new Label { Text="Valid for five minutes from request. Close when finished.", AutoSize=true });
                    var button = new Button { Text="Close", AutoSize=true };
                    button.Click += delegate { f.Close(); };
                    box.Controls.Add(button);
                    f.Controls.Add(box);
                    f.Shown += delegate {
                        // STARTUPINFO hides the shell. Some WinForms hosts
                        // inherit that first-show flag even though managed
                        // Visible is true. SW_SHOWNOACTIVATE shows only this
                        // requested form, without taking the user's focus.
                        bool inheritedHidden = !IsWindowVisible(f.Handle);
                        if(inheritedHidden) ShowWindow(f.Handle, 4);
                        f.Refresh();
                        if(!IsWindowVisible(f.Handle) || !label.Visible || label.Text != value ||
                           !box.ClientRectangle.Contains(label.Bounds) || !f.ClientRectangle.Contains(box.Bounds)) {
                            f.Close();
                            return;
                        }
                        Console.WriteLine(inheritedHidden ? "SHOWN" : "READY");
                        Console.Out.Flush();
                        // The server owns the actual deadline. Clear an
                        // abandoned display locally within five minutes.
                        timer.Interval = isolated ? 200 : 300000;
                        timer.Tick += delegate { f.Close(); };
                        timer.Start();
                    };
                    Application.Run(f);
                }
            } catch { /* No raw exception or user data leaves this process. */ }
        });
        work.SetApartmentState(ApartmentState.STA);
        work.Start();
        work.Join();
        if(desktop != IntPtr.Zero) CloseDesktop(desktop);
    }
}
'@
[PrivatePractice]::Show([Console]::ReadLine(), $isolated)
`;

export function privatePresenter(isolated) {
  let current;
  function dismiss() {
    if (current && current.exitCode === null && !current.killed) current.kill();
    current = undefined;
  }
  async function show(value) {
    if (!/^[a-f0-9]{32}$/.test(value) || typeof isolated !== 'boolean')
      throw Error('Invalid display');
    dismiss();
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$isolated = ' + (isolated ? '$true' : '$false') + '\n' + presentation,
      ],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    current = child;
    // Keep the acknowledgement for the supervised desktop check. Only
    // layout and visibility cross this boundary, never the displayed text.
    return new Promise((resolve, reject) => {
      let output = '';
      let complete = false;
      const finish = (ok) => {
        if (complete) return;
        complete = true;
        clearTimeout(timeout);
        if (ok)
          resolve({ inheritedHidden: output.trim() === 'SHOWN', visible: true, layout: true });
        else {
          if (current === child) dismiss();
          reject(Error('Private display unavailable'));
        }
      };
      // A stalled GUI helper must leave time to explain and recover.
      // This startup budget does not change the five-minute server limit.
      const timeout = setTimeout(() => finish(false), 30000);
      child.on('error', () => finish(false));
      child.on('close', () => finish(false));
      child.stdin.on('error', () => finish(false));
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('\n')) finish(['READY', 'SHOWN'].includes(output.trim()));
      });
      child.stdin.end(value + '\n');
    });
  }
  return { show, dismiss };
}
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
open. Request a private five-minute pairing code in the browser when ready.
Pairing only connects the monitor for eight hours.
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
