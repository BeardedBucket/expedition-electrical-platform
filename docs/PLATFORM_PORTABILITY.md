# Platform portability inventory

This is a development inventory for draft PR #91. It records the baseline at
`f15440fc` and the new offline rehearsal. It does not select a target OS,
authorize an installation or move any data. Ordinary development, engineering
and the existing acceptance gate continue independently.

## What has run on Linux

- The [CI workflow](../.github/workflows/ci.yml) runs on `ubuntu-latest` with
  Node 22. The baseline [run 53073050450](https://github.com/BeardedBucket/expedition-electrical-platform/actions/runs/53073050450)
  passed. Its sequence includes clean npm installation, formatting, lint,
  data validation, Python handoff tests, workspace and embed builds and
  Vitest. Check each later revision's own CI record. A hosted pass covers
  the tests actually enabled there. For example, the Windows observer and
  native worker tests have OS guards.
- The private first visual investigation reports Linux application stages
  at `fed7f049` and `cc2a9d0e`. The integrated Linux investigation at
  `f15440fc` reports 30 installed fictional cases, research queue snapshots,
  37 focused tests across four files and 31 portable comparison vectors.
  Its application stages ran individually. The combined Bash wrapper received
  a syntax check. The harness used workspace-linked Linux dependencies,
  Node 24.22.3, Python 3.12, Poppler 26.05.0, PyMuPDF 1.26.6 and Pillow 13.
  The harness also depends on GNU timeout, setsid, Git, tar, a writable
  scratch area and loopback. Keep these dependencies of that investigation
  separate from ordinary package requirements.
- The original manifests, reports, commands, inventory, failures and Linux
  validation ledger stay with the private consolidated evidence. Portable
  readback can faithfully reproduce a defect. Several installed outcomes were
  unsafe. A complete simulation, checksum match or successful readback
  establishes neither corrected behavior nor operator acceptance.
- No evidence here validates the full signed Windows installation on Linux,
  native interactive practice, unattended restart, the live worker, protected
  financial state, actual secrets, backup deployment or a recovery cutover.
  The tested cloud processes used neither a participant nor a funded grant.

## Dependencies and proof still needed

| Surface | Portable portion and current adapter | Linux proof still needed |
| --- | --- | --- |
| Toolchain and build | Root npm workspaces, TypeScript, Vite, ESLint and Vitest use Node. The lockfile currently pins TypeScript 5.9.3, Vite 6.4.3, Vitest 2.1.9 and React 18.3.1. PowerShell uses `npm.cmd`. CI uses `npm` and `python3`. The research coordinator already selects a platform Python command. | Pin the target image, Node patch level, npm, Python and locale. Reinstall the lock on the target and compare portable artifacts and behavior. Verify case-sensitive paths, line endings, UTF-8, long names and spaces. Keep the historical frozen builds intact. |
| Native binaries and rendering | The lockfile pins esbuild 0.25.12, Rollup 4.63.1, PDF.js 5.4.149, parse5 8.0.1 and optional `@napi-rs/canvas` 0.1.100. The native dependency graph includes OS, CPU and libc variants. PDF.js drives [document extraction](../packages/ingestion/src/document-extraction.ts), [visual evidence](../packages/ingestion/src/visual-evidence.ts) and the [page survey](../scripts/reference-page.mjs). Research also uses Poppler. The benchmark uses pdfinfo and pdftoppm. | Install the correct target binaries instead of copying Windows dependencies. Check actual selected binaries, shared libraries, fonts, missing glyphs, warning recovery, rotations, crop boxes, clipping, invisible text and image-only content. Compare normalized locations, source meaning and actual consumer outcomes. Preserve original pixel hashes and treat changed renders as new evidence requiring review of any consequential differences. |
| Core, ingestion and administration | Deterministic TypeScript calculations, schema validation, matching, React views, static embed and Node services work independently of the optional worker. [Admin configuration](../apps/ingestion-admin/server/runtime.ts) defaults to loopback, a working-directory-relative repository, local jobs and batches and a canonical destination. Snapshot retention requires an explicit absolute path. | Recreate the ordered build and verify both UI distributions, loopback origins, paired sessions, isolated job and batch roots, scoped approval, persisted verification, reopening and installed decisions under the intended user. Set every root explicitly in tests. No fallback to a live default. Compare decision IDs and affected and unaffected inputs, including withdrawals. |
| Operator startup and recovery | [Practice launcher](../scripts/Start-ReferencePractice.ps1) uses PowerShell and `node.exe` with Windows process controls. [Private display](../scripts/reference-practice.mjs) uses Windows PowerShell, .NET Windows Forms and Windows desktop facilities. The study installation also binds owner, platform, absolute pool path, mode, root integrity and financial history in [reference execution](../packages/ingestion-runtime/src/reference-execution.ts). | An equivalent launcher needs an owner-only private display, no code in arguments or logs, reliable focus, explicit operator and administrator separation, a protected service lifetime and recovery after terminal exit, restart, logout and suspend. Recheck same-scope persistence and changed authority. A new path or account cannot silently inherit a grant. |
| Browser rehearsal | [Reference](../scripts/reference-browser.mjs) and [benchmark](../scripts/benchmark-browser.mjs) drivers use an installed Windows Edge path, a new private profile, local DevTools control and process cleanup. The benchmark page itself is offline HTML with native disclosures. Vitest and jsdom do not validate native focus or real rendering. | Verify browser discovery, supported version, ordinary sandbox, private session boundaries, loopback and file URL behavior, accessibility, contrast, PDF rendering, compact layouts and child cleanup. Exercise the separate native display and recovery. Keep intercepted requests isolated. No browser profile in a handoff. |
| Filesystem and archive paths | [Archive boundary](../scripts/project-review-archive.mjs) checks physical checkout, sibling archive, directory types and redirects. [Recovery](../scripts/recovery.py) checks file identity and redirects, using Windows handle metadata or filesystem block counts. Windows device names, reparse points and case aliases differ from Linux case sensitivity, symlinks, mount points and hard links. | Recheck containment, Unicode and case collisions, traversal, reserved names on round-trip, symlink and bind-mount escape, ownership, permissions, file identities, hard-link topology and allocated versus logical bytes. Verify extraction and readback from a fresh independent directory. Do not reuse absolute Windows paths as Linux identities. |
| Locking, atomic replacement and accounting | [Job storage](../packages/ingestion-runtime/src/job-store.ts) uses version and publication guards. [Replacement](../packages/ingestion-runtime/src/file-replacement.ts) creates exclusive temporary files, syncs before no-replace hard-link publication and retries only selected busy or permission failures on rename. [Accounting](../packages/ingestion-runtime/src/accounting-journal.ts) links a synced file, refolds competing prefixes and retains exclusive count claims. | Test concurrent writers, read-after-rename, interrupted writes, hard-link support, same-filesystem requirements, full disks, stale locks, permission changes and process death. Demonstrate durable directory entries after interruption on the selected filesystem. A successful rename does not establish power-loss durability. Verify the shared pool, one outstanding liability, exact settlement and safe recovery. Keep mutable stores off sync, network and unqualified layered filesystems. |
| Credentials and restricted operations | [Backend selection](../packages/ingestion-runtime/src/openai-interpretation.ts) requires Windows and a trusted PowerShell 7 installation. The [worker](../packages/ingestion-runtime/windows/Invoke-IngestionResponses.ps1) confines the current-account SecureString/CLIXML import to an authorized request. The PowerShell legacy transfer and [receipt checks](../packages/ingestion-runtime/src/legacy-verification-receipt.ts) depend on local account identity, SIDs, ACLs and absolute drive paths. | Keep these operations unavailable without a separately assessed host adapter. Prove owner-only access, process isolation, replacement and expiry, least privilege, principal checks, redaction, replay guards and failure behavior with fictional credentials only. Never copy a Windows encrypted export as a fallback or replace it with plaintext. Ordinary offline design must stay available. |
| Git, SSH and release identity | Git objects, signed commits and server signature results are portable evidence. The consolidated checkout's [standing preflight](../AGENTS.md) depends on a private PowerShell script, registered fingerprint, Windows SSH agent service and disposable signature verification before authorized publication. | Independently approve any future signing environment. Prove agent isolation, signer identity, local verification, permitted fast-forward publication and exact remote checks without exporting private keys or relaxing policy. Keep current signing procedures until that evidence exists. |
| Private recovery and OneDrive | [Recovery policy](PRIVATE_RECOVERY.md) separates quiesced consistency points, encrypted packages, independent witnesses, disconnected protection and inactive restores. The preferred initial delivery path relies on the existing OneDrive desktop application for eligible daily exports only. It is a proposed Windows convenience. | Assess a permitted transfer host and scheduler separately. Validate interruption, retention, encrypted object readback, version rollback, inactive markers, account separation and full disconnected restore against independent history. Do not synchronize live stores or infer a Linux sync client, deployment, permission, grant or recovery guarantee. |
| Resource controls | The workstation rule uses physical memory, commit headroom, paging, disk pressure, CPU and surviving workers. Cloud scripts used Linux cgroup v2 measurements and bounded sequential jobs. | Verify host and cgroup limits, memory and swap availability, pressure events, disk saturation and process groups together. Rehearse orderly stopping, saved receipts and recovery. A cloud worker limit cannot be copied to a shared interactive host without fresh measurements. |

## Suggested sequence if a migration is later authorized

1. Inventory the target hardware, OS, filesystems, runtime and exact native
   dependencies. Pin a disposable offline environment, separate accounts and
   a resource budget. Keep the current Windows installation authoritative.
2. Reproduce CI and independent standalone receipt checks. Compare general
   and embedded builds, rendering counterexamples and installed decisions
   against signed baselines. Preserve both failures and legitimate differences.
3. Prove custody and storage semantics using disposable fixtures. Include
   competing writers, process interruption, reboot recovery, power-loss
   assumptions and independent inactive restore before considering real data.
4. Rehearse the operator, administration, browser and recovery end to end
   with provider-free fictional inputs. Keep legacy transfer, signing,
   spending, credentials and backup inactive until their separate controls
   are independently demonstrated. Require targeted human assessment where
   the new interaction materially changes consequences.
5. Produce a witnessed reconciliation and rollback plan. Any adoption,
   protected data movement, deployment, credentials, signing change, backup
   activation or cutover requires separate owner direction. There is no
   migration step in this development round.
