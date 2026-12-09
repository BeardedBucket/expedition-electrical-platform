# E7 engineering performance

E7 retains the accepted E6D inputs, evaluator revisions, portable contracts and engineering verdicts. The baseline is main `e4afb615c06914d5a5829e4f240e03cf3e173178`. Its tree matches the accepted E6D PR head `c9b40765cdeeaaa155b65a4dd6803adfa5152d59`. Both [E6D pre-merge CI](https://github.com/BeardedBucket/expedition-electrical-platform/actions/runs/48345128738) and [exact-main CI](https://github.com/BeardedBucket/expedition-electrical-platform/actions/runs/48356773756) passed.

## Validation

Use the full sequential [contributor workflow](../CONTRIBUTING.md) for an integrated check. In a checkout with local corpus material, use `npm.cmd run validate:data -- --tracked-only`. Run the four schema mirror checks as part of engineering preservation.

```powershell
node scripts/generate-engineering-profile-schema.mjs --check
node scripts/generate-functional-engineering-schema.mjs --check
node scripts/generate-operational-plan-schema.mjs --check
node scripts/generate-source-grounded-draft-schema.mjs --check
```

During development, invoke only the relevant engineering files. Vitest runs the engineering-core tests in Node and uses jsdom for the other suites by default. The existing includes, hosted worker allocation, single required job and 45-minute job limit still apply.

```powershell
npm.cmd test -- --run packages/engineering-core/tests/portable-json.test.ts packages/engineering-core/tests/canonical-verification.test.ts
npm.cmd test -- --run --pool=forks --minWorkers=1 --maxWorkers=1 packages/engineering-core/tests/e6d-completion.test.ts packages/engineering-core/tests/e6d-practical-ac.test.ts
```

The complete E7 contributor run passed 4,120 tests across the same 197 files with six local fork workers. The two extra tests cover portable byte equivalence and immutable verification reuse. Vitest reported 518.06 seconds elapsed, 1,755.75 cumulative test seconds and 504.52 collection seconds. Tracked-data validation passed 36 files against 39 schemas. All four mirrors and both builds passed. The E6D focused baseline used one worker, so compare those with the paired application timings or compare full hosted runs under their respective workflow environments.

## Local benchmarks

Build the engineering core once per checkout. From the repository root, run the benchmark in a fresh process per operation and pass exactly the same fixtures, in the same order, on each revision.

```powershell
npm.cmd run build --workspace @expedition/engineering-core
node scripts/benchmark-engineering.mjs design 2 INPUT.json
node scripts/benchmark-engineering.mjs installed 2 RESULT.json.gz
node scripts/benchmark-engineering.mjs replay 2 RESULT.json.gz
```

Design accepts a plain input or the embedded input in a portable design. Installed evaluation takes the exact request and component bindings from a Passport or the first candidate's first scenario Passport. Independent evaluation starts from those inputs and compares the complete fresh Passport digest. Replay accepts a portable design and reconstructs it through the strict design parser. The benchmark reports preparation separately from operation time. Node CPU time is user plus system time. Peak RSS is the process high-water mark in KiB and includes initialization and earlier repetitions. `first_in_process` identifies the first operation after module startup. The timer starts after module startup and input preparation.

For sampling, run the same command under `node --cpu-prof --cpu-prof-dir DIR` with an explicit local output directory. Use the operation's stack in the CPU profile to exclude module-loading and schema-compilation samples from the hot path. For calls, Node Inspector precise coverage with `callCount: true` and `detailed: false` counts function entries in a separate process. Its instrumentation changes runtime, so use the ordinary benchmark for timing comparisons.

The public test fixtures include the battery-only and recurring PV mission in `mission-design-products.ts`, the same-phase, timed-assist and fallback variants in `e6d-completion-products.ts`, and the opposed fit in `e6d-ac-products.ts`. Use the recorded local result files for exact historical comparisons. Run builds, benchmarks and private replay sequentially when collecting comparable timings.

## Baseline measurements

The E6D pre-merge job 148449987980 ran on the hosted Ubuntu image with Node 22.23.5 and the pinned dependency tree. Dependency installation reported 45 seconds. Vitest reported 2,322.54 seconds elapsed, 5,923.95 seconds cumulative test execution and 693.28 seconds cumulative collection for 4,118 tests across 197 files. The complete job took about 41 minutes. Environment setup contributed 132.49 cumulative seconds. The independently run exact-main job took 2,419.21 test-runner seconds, 6,138.57 cumulative test seconds and 752.29 collection seconds. Its whole job took 42 minutes 52 seconds. Concurrent phase timings overlap. The two E6D files accounted for 1,691.75 cumulative test seconds.

The local baseline ran the same accepted tree on Windows 11 build 26300, Node 24.20.0, Vitest 2.1.9, Vite 6.4.3, TypeScript 5.9.3, jsdom 30.0.1 and Ajv 8.20.0. The host has a Ryzen 7 7840HS with 8 cores, 16 logical processors and 33.6 GB of installed memory. About 18 GB was free during benchmark startup. The two slowest files passed 16 tests using one fork worker and jsdom. They used 1,059.92 seconds of Vitest elapsed time, including 1,044.33 test seconds and 11.55 collection seconds. The wrapper took 1,061.11 seconds. Sampled worker peak RSS reached 1.63 GB. The engineering-core build took 1.80 seconds with installed dependencies. These measurements use separate local and hosted environments.

On the same-phase v22 workload, 1,513 of 2,151 sampled frames within design generation included portable encoding. At least one canonical verification call was on the stack for 810 samples. One design produced its one installed Passport after nine Phase 4 generations, two product-selection evaluations, seven selection bindings and six window preparations. The independent AC fault evaluator ran once for 36 fault sites and called the installed route tracer repeatedly. Those route searches occupied eight samples in the design. On combined bypass v21, portable encoding was on the stack for 104,782 of 109,964 samples within design and canonical verification for 71,047. The sample categories overlap.

## Like-for-like local comparison

Durations are seconds in the same Windows and Node 24 environment, with the same operation order and inputs. Rows with two measurements show the observed ranges. The combined-bypass measurement used the same CPU profiler on both revisions. Startup, input preparation and gzip loading are outside the operation timer. The standalone benchmark reports those setup costs separately. All expected design and Passport digests matched.

| Operation                        | Scenario                                       | E6D wall s | E7 wall s |
| -------------------------------- | ---------------------------------------------- | ---------: | --------: |
| Generate                         | Battery-only DC                                |  0.97–1.35 | 0.58–0.93 |
| Generate                         | Inverter-only AC                               |  4.23–4.57 | 1.71–1.86 |
| Generate                         | Recurring PV and storage                       |       8.37 |      5.18 |
| Generate                         | E6C1 fitted chronological mission              |     112.52 |     32.56 |
| Generate                         | E6C2 automatic DC fault sites                  |       3.15 |      1.38 |
| Generate                         | E6C4 native split-phase AC fault sites         |      15.34 |      6.61 |
| Generate                         | E6D opposed coordinated inversion              |  2.75–2.78 | 1.37–1.44 |
| Generate                         | E6D same-phase parallel joint fault response   |  2.65–2.72 | 1.49–1.52 |
| Generate                         | E6D combined bypass with projections, profiled |     179.89 |     60.45 |
| Generate                         | E6D timed split-phase assist and charging      |     212.95 |     84.01 |
| Generate                         | E6D automatic fallback                         |      72.49 |     23.56 |
| Independently evaluate installed | Same-phase, 218 decisions                      |  0.95–1.08 | 0.27–0.42 |
| Independently evaluate installed | Opposed, 272 decisions                         |  1.18–1.24 |      0.27 |
| Reconstruct portable             | Same-phase v22                                 |  2.92–3.51 | 1.62–2.24 |
| Reconstruct portable             | Opposed v21                                    |  3.14–3.26 | 1.62–1.65 |

CPU time fell from 220.39 to 90.22 seconds for timed assist and from 185.36 to 64.81 seconds for the profiled combined design. Combined process peak RSS fell from 2,356,636 to 2,215,764 KiB. The timed-assist batch high-water mark fell from 3,211,852 to 3,050,476 KiB. Large results still require substantial memory. The one-shot long workloads and shared Windows host limit precision. During the focused suite, host CPU readings ranged from 27% to 99%. The measurements exclude other project validation or replay running alongside the benchmarks.

The same-phase call trace retained nine architecture generations, two product selections, seven selection bindings, six window preparations, four projected window qualifications, one independently evaluated Passport, 36 full fault-site evaluations and 1,408 route calls. Full canonical verification fell from 598 to 227 calls, with 371 lookups satisfied by exact snapshot identity. Encodings fell from 5,587 to 2,335. The new validation-only walk ran 46 times. The retained candidate and operating-interval counts were identical on every timed design. The timed assist result still has nine intervals, and the automatic fallback still has three.

The optimized combined profile still spends most design samples on canonical encoding of full selection, installation and recommendation snapshots. Long missions and their source-removal projections can still take tens of seconds. The current samples favor reducing repeated exact handoff encoding and profile initialization costs. The installed route and fault-site computations account for a smaller share of this workload.

## Reuse and independent authority

The exact canonical publication snapshot contains the entire product record and verification chain. The encoder registers only the roots it has validated, copied and deeply frozen. Canonical verification memoizes the verdict for that exact root. Weak keys keep one result per live owned snapshot, so the lookup releases its entry when the snapshot is collected. A caller-owned or shallow-frozen record still receives fresh verification. A different snapshot establishes its own verdict even when it has the same product ID. Historical event policy versions remain in the record and evaluation follows the existing version-aware verifier.

The memo applies to canonical content verification. Each consumer independently applies its source and project authorities and verifies its actual installed topology, operating state, protection and fault evidence. Installed component indexing keeps one validated snapshot per catalog record. Each consuming instance retains its own binding and decisions. Sandbox grants still depend on their own catalog context and paths.

The portable validator shares the canonical encoder's descriptor and value checks and can discard formatting work before schema validation. The installed Passport hashes the same canonical text used to construct its output snapshot. The design codec independently rebuilds the full design and compares exact canonical bytes. One encoding of that reconstruction supplies both the comparison and the returned portable text.

## Regression coverage

| Existing assertion                                                                               | Retained coverage                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coordinated DC reference reproduces its complete result through the portable codec               | `dc-system-design-coordinated.test.ts` independently parses the complete generated value and still checks deep equality. Previously the serializer and parser each repeated the same reconstruction.                                                                                                                               |
| E6B shared-current fitted installation reproduces its complete result through the portable codec | `e6b-shared-conductors.test.ts` independently parses the complete generated value and still checks deep equality. The normal, adverse and unresolved fitted checks remain in the suite.                                                                                                                                            |
| Public design serializer and parser compose                                                      | `dc-system-design.test.ts` retains the existing end-to-end round trip through both public calls with the smaller requirements-driven reference.                                                                                                                                                                                    |
| Cold, repeated, changed and stale canonical authority                                            | `canonical-verification.test.ts` compares a cold original and repeated owned snapshot, altered manufacturer revision, corrupt event revision, mutated shallow freeze and independent Phase 5 results. Existing installed fault, topology, environment, timing and source-state mutations still run through their actual consumers. |
| Portable shape and byte identity                                                                 | `portable-json.test.ts` covers validation and encoded output, including cycles, descriptors, nonfinite values, key order, shared references and mutation between calls.                                                                                                                                                            |

Generate a complete fit once per unchanged scenario and let related assertions read an owned immutable reference. Copy any input or evidence that a test changes and invoke the relevant producer or installed verifier on that changed value. Use a new complete design for changes to search, fit, mission or other producer-owned inputs. Preserve a complete integration case wherever a focused mutation validates one layer.

## Private preservation

The preservation pass reads the accepted local manifests by explicit path. It verifies the compressed-byte hash and independently rebuilds each of the 34 named gzip files through the appropriate historical or current design interpretation, with one reconstruction per file. The E6C4 intermediate manifest rows duplicate files already in its byte-pinned list. Require the hash and expected result digest to agree before sharing that reconstruction. The other 11 retained historical commitments use the exact named fixtures and accepted source revisions. Generate those inputs with their accepted revisions and independently parse and reproduce their outputs with the E7 evaluator against the retained expected digests.

The sealed corpus pass checks the 18 raw canonical hashes, the 14 current verification histories, the 23 Phase 4 and Phase 5 digest pairs, and the 30 installed outcomes and source-protection traces against their named custody records. Hosted CI uses the repository regression suite. The private manifests and sealed inputs stay in local evidence storage.
