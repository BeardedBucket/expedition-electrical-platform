# Manufacturer qualification automation

The comparison uses accepted main `1984cd173933256399d718922f4b606649c499c0`
and the unchanged [PR #83 inventory](manufacturer-coverage-inventory.json).
The intake, acquisition, extraction, reconciliation, candidate assembly and
review flows are the existing production flows. Fresh preparation uses PDF
qualification 2.0.0, native model qualification 3.0.0, the versioned
`html-supply-applicability.v1` qualification pass, and semantic bridge v13.
The explicit `manufacturer-reconciliation.v1` preparation revision reuses
the original PDF and native qualification and semantic v7/bridge v12. Saved
preparations keep their stored facts, proposals and review history. Review
reconstruction dispatches to the recorded bridge revision.
`qualification-automation.v1` explicitly replays the initially reviewed
PR #84 behavior. `qualification-automation.v2` applies the scope pass to
fresh supply observations. The original qualifier versions and semantic
grammar remain available for replay.

| Capability                                                                | Change                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production acquisition, capture, document extraction and review authority | Reuse. Byte, time and parser limits, the approval/CAS workflow, and canonical admission boundaries continue to apply.                                                                                                                                                                                                                                                     |
| Open PDF layout qualification                                             | Correct. A literal name on a model axis cannot also establish a page-wide model title. The full extraction retains other variant values. A source-ruled, exact model-and-code row can own a bounded run of specification rows. Its application conditions still require review.                                                                                           |
| Native HTML model grid                                                    | Extend. Preserve complete model spans through identified device interface sections. Leave partial spans and subsequent accessory sections in source evidence. Accept an explicit detached note row and bind unique markers back to the referencing cell. Retain the containing table for review.                                                                          |
| Source context and semantics                                              | Extend. A derating note cross-referenced by the exact model's voltage range and corroborated by the publication's output-derating caption can hold the nominal power claim. The existing qualified input-range representation carries a whole, exact DC supply row into the candidate.                                                                                    |
| Candidate conflicts, human review and engineering                         | Reuse. The accepted direct-conflict withholding runs before derivation. The supply adapter rebinds the exact projected candidate and feeds the existing installed source-draft comparator. The adapter grants provisional input-range authority only.                                                                                                                     |
| Audit execution                                                           | Correct. A replay must match an independently declared source locus, literal, value, units, conditions, mode, direction, domain, model/order code and installed requirement. Automatic credit additionally requires the actual preparation and reproduction of its projected candidate's complete provisional draft. Independent receipts retain their own replay origin. |

## Supply applicability completion

The reviewed head projected the unrestricted range in synthetic captures with
a qualifying caption, nested list note, table-wide condition, general note
attached to a different row, or duplicate note definitions. Both the ordinary
model-owned table path and native order-code path reproduced the caption
counterexample. The downstream mapper and candidate builder accepted the
qualifiers they received. Fresh qualification now evaluates the shared
source scope before either path can grant an unconditional projection.

| Source relationship                                                                                         | Result                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicable caption, nested note, table-wide condition, or ambiguous note                                    | Preserve the source row and the relevant or unresolved scope. Hold automatic projection and execution.                                                                            |
| Unique note on a different quantity, or an independently designated accessory section                       | Preserve that source context without applying it to the supply row. Exact printed note markers stay distinct from unit exponents.                                                 |
| Exact model with a different or identically spelled requested order code                                    | Preserve model-level provisional authority. The candidate fact and provisional draft grant order-code authority only when that scope was independently read from the publication. |
| Exact source-attested order code                                                                            | Bind that order code in the draft and the installed record. The caller separately supplies the project instance ID.                                                               |
| Mismatched locator, model/order code, value, mode, direction, domain, qualifiers, conditions or requirement | Withhold automatic credit. A separately replayable draft with the same source digest and value cannot stand in for reproduction from the audited preparation.                     |

The scope pass uses the captured HTML and the ordinary extractor's source
coordinates. It retains the existing input and extraction limits. Linked
context outside the selected scope, unresolved source roles, and ambiguous
note relationships retain a hold. The pass does not interpret the operating
meaning of a restriction. It records its revision on the exact qualified
fact and leaves the original source and prior preparations available.

## Accepted inventory and pinned comparisons

These measures have distinct denominators. The accepted column includes the
saved preparations, the earlier Epoch and Blue Sea source replays, and seven
independent engineering receipts. The paired columns rerun three revisions
with the same retained publications and preparation conditions. Cerbo's saved
preparation had zero exact facts. Its isolated old revision already recovered
two of the five inventory observations, so two further gains belong to the
qualification change. The new audit uses a stronger execution witness, which
prevents combining its results with the historical seven.

| Measure                                            | PR #83 accepted | Paired PR #83 | Reviewed PR #84 | Completed PR #84 |
| -------------------------------------------------- | --------------: | ------------: | --------------: | ---------------: |
| Required publication acquisition                   |            9/10 |          9/10 |            9/10 |             9/10 |
| Exact acquired publication identity                |             9/9 |           9/9 |             9/9 |              9/9 |
| Extracted observations                             |           39/41 |         39/41 |           39/41 |            39/41 |
| Exact model ownership                              |           11/41 |         13/41 |           15/41 |            15/41 |
| Material restrictions bound by the fixed inventory |             3/6 |           3/6 |             3/6 |              3/6 |
| Semantic interpretation present                    |            9/30 |         10/30 |           12/30 |            12/30 |
| Expected DC supply normalization                   |             0/2 |           0/2 |             2/2 |              1/2 |
| Expected candidate projection                      |             1/3 |           1/3 |             3/3 |              2/3 |

PR #83 credited seven replayed checks under its earlier audit. Reviewed
PR #84 exercised two automatic supply claims with its original adapter.
The completion audit verifies one automatic claim among the same 30
consumer-facing observations. Positive and adverse executions of that
one claim count as one observation.

The paired runs cover all 41 observations. The alternative Cerbo PDF is a
separate edition and preparation with no exact facts. The full RV5 manual
remains unavailable in the fixed baseline. The Epoch page now serves
different bytes, and the older Blue Sea hostname did not resolve during this
run. Both comparisons used the original archived bytes whose digests and
publication URLs are bound by the preserved source records. Epoch retained
61 facts and 17 projections in both runs. Blue Sea retained six facts and
zero projections in both runs. The unchanged inventory credits only its
exact inventoried loci.

- MEAN WELL `DDR-120B-12` qualification retains the model-owned 12 V output.
  The mixed six-variant observation loses exact authority and sibling text
  remains in the original extraction. The 120 W row retains the publication's
  low-input derating note. The dependent power proposal remains unresolved
  because the curve and operating applicability are unparsed. The fixed
  inventory asks for the chart's 21.6 V threshold. This change binds the
  printed note and earns no threshold credit. [DDR-120 specification](https://www.meanwell.com/Upload/PDF/DDR-120/DDR-120-SPEC.PDF)
- Newpowa's bounded `NPA200S-12J` electrical-characteristics table now
  produces nine model-owned observations, including published 24.34 V Voc
  and −0.36 %/K. The appended order code stays literal evidence. The fixed
  inventory uses different source-label or unit formatting and earns no
  added ownership credit. These rows still need measurement-context
  qualification before automatic projection. The Samlex manual and ProStar
  manual exceeded the shared PDF supplemental structure budget. Their raw
  observations remain available for review. [Newpowa product](https://www.newpowa.com/new-200w-12v-monocrystalline-solar-panel/) · [Samlex manual](https://samlexamerica.com/wp-content/uploads/2025/02/11025-EVO-2212-3012-2224-4024-0326-Lrez.pdf)
- Cerbo `BPP900450110` gains exact-owned interface evidence under the
  independently selected order code. The VE.Direct row that partially
  overlaps a sibling header stays unresolved. Connector wording alone
  supplies no peer, firmware, operating mode or link-loss evidence.
  [Cerbo specifications](https://www.victronenergy.com/media/pg/Cerbo_GX/en/technical-specifications.html)

## Automatic installed supply comparison

Ekrano GX's `8 - 70V DC` row retains `{min: 8, max: 70}` in volts and DC
domain. The relay note is bound to the relay row. The same digit in a
display-area exponent supplies no competing note reference. The audit
reproduced the qualified source cell, exact fact, projected proposal,
candidate facts and installed draft for the positive and adverse supply
checks. The project separately supplied the instance and fictional test
voltage.

| Fictional Ekrano case              | Replayed check |
| ---------------------------------- | -------------- |
| 12 V DC, supply                    | Eligible       |
| 72 V DC, supply                    | Blocked        |
| 12 V, communications-mode selector | Unresolved     |

The eligible supply check leaves the installed assessment unresolved.
Installation safety remains `not_evaluated`. The Cerbo GX MK2
`BPP900450110` supply row still has exact order-code ownership and retains
its published range. The untyped GX Touch divider rows share its table and
do not independently establish which context can be excluded. This keeps
the Cerbo projection and automatic execution on hold. The earlier Cerbo
production replay and manually authored comparisons remain historical
evidence. [Ekrano specifications](https://www.victronenergy.com/media/pg/Ekrano_GX/en/technical-specifications.html) · [Cerbo specifications](https://www.victronenergy.com/media/pg/Cerbo_GX/en/technical-specifications.html)

## Independent transfer cohort

Morningstar ProStar MPPT was selected for its four explicit order codes,
different 25 A and 40 A siblings, a compact exact-model-listed operation
manual, and an optional RM-1 monitoring peer. The separate
[edition-bound inventory](manufacturer-qualification-prostar-inventory.json)
was established before measured extraction. Three draft-only jobs retained
the official bytes in the local store. Final read-only replays used the same
three digests.

| Measure                                 | Old → current |
| --------------------------------------- | ------------: |
| Acquired and exact publications         |     3/3 → 3/3 |
| Extracted observations                  |     8/8 → 8/8 |
| Exact model ownership                   |     0/8 → 5/8 |
| Bound material context in the inventory |     0/1 → 1/1 |
| Interpretation present                  |     0/8 → 5/8 |
| Expected consumer execution             |     0/8 → 0/8 |

All four inventoried HTML rows acquired exact ownership. The 25 A charge
rating and 120 V PV open-circuit limit reached qualified candidate
representation. The same candidate retained the separately labeled 98% peak
efficiency as a qualified fraction of 0.98. The battery range and the 350 W, 12 V battery, 45 °C
operating point remain unresolved. The power row retains its matching
manufacturer note about input oversizing and current limiting. The comparison
found no value or variant mismatch at the inventoried HTML loci. The three
manual observations remain extracted without established exact model ownership.
The RM-1 accessory's 8 V minimum is retained separately from its RJ-11
monitoring connection. The manual documents the optional peer and the
MeterBus setting. The retained evidence establishes neither a firmware
minimum nor link-loss behavior. No control or installed interoperability
claim was executed. [Family table](https://www.morningstarcorp.com/products/prostar-mppt/) · [Operation manual](https://www.morningstarcorp.com/wp-content/uploads/operation-manual-prostar-mppt-en.pdf) · [RM-1](https://www.morningstarcorp.com/products/remote-meter/)

## Throughput and remaining work

The offline completion replays took about 0.24 s for the ProStar family HTML,
1.48 s for the manual and 0.10 s for the accessory page. These are one-run
measurements on the local checkout. Manual work included selecting the
publications, pinning the independent inventory, choosing the fictional
engineering premises and auditing the retained evidence. Manual review time
was not instrumented. Qualification, proposal assembly, candidate assembly,
and the demonstrated supply comparison ran automatically after those inputs.

The completion ran a GET-only integration check over the 14 original job
details and the existing batch with its three linked children. All 27
envelope hashes matched, including the original 24 and the three ProStar
drafts. The paired comparisons read the existing drafts and retained source
bytes without saving any preparation. The archive check matched 74 unique
compressed bytes and embedded result identities, 18 live canonical raw
identities and 14 verification histories. The sealed receipts account for
all 23 Phase 4/5 pairs and 30 installed outcomes and protection traces.
Fresh replay of the seven exact System C requests produced six blocked and
one unresolved result, including the previously recorded adverse projection
for the peer battery feed. The 11 historical fixture commitments remain
retained, including the documented fresh-v11 invocation exception.

Prioritize bounded partial PDF qualification with explicit page/table
completeness and separate source-condition holds for the Samlex and ProStar
manual shapes. Add a source-attested derating-curve representation that can
bind the applicable axes, model and operating domain before calculating a
reduced rating. Extend execution witnesses to portable PV checks through
specific property and tracker relationships. Define typed exact peers,
protocol/settings and failure behavior before monitoring or control
observations influence installed decisions. Wider corpus work can then use
the same intake, evidence, review and immutable canonical-admission workflow.

## Review readiness preparation

Fresh production preparation and explicit `review-readiness.v1` runs use the
existing intake, extraction, qualification, candidate and review contracts.
The three earlier explicit revisions retain their accepted rules. Stored jobs
continue to use their stored preparations.

PDF extraction retains ordinary text first and admits whole pages of generated
supplements within the same item, geometry-record and UTF-16 code unit
budgets. Specification headings have priority, followed by publication order.
A raw page or text cutoff still withholds supplemental processing. A partial
document may establish the wording and model column of a retained row, while
publication-wide restrictions remain unresolved. The existing semantic bridge
holds those facts from automatic projection. Repeated segmented rules support
wrapped summary labels and distinct printed model columns. The scope of their
footnotes still requires review. Per-page parsing, PDF.js cleanup and
transport limits are unchanged.

Input-voltage derating evidence follows a printed note and both model-owned
input-range endpoints to a uniquely matching type axis. The qualifier retains literal axis ticks,
the load axis and PDF item locators. Three increasing ticks distinguish an
axis from an isolated value or endpoint pair. The existing thermal-curve
contract uses ambient temperature. A voltage-axis available-power comparison
requires source-owned curve points, proof of how they relate to the applicable
rating and a converter input-voltage axis contract. The nominal power hold
remains in effect.

The PV reference pass attaches a unique standard-test statement to an exact
electrical section. The statement has to span the table, with indentation
limited to one footer glyph height and no intervening table text. This tests
page scope and supplies no engineering tolerance. Coefficients require a
separate validity range. The existing PV array consumer additionally requires
an independently evidenced controller input relationship. The candidate's
maximum PV voltage and battery charge current leave tracker, load-port and
startup claims to their own evidence.

The HTML supply scope pass accepts a separate display divider after a
subsequent display-resolution row repeats every named model before the next
divider. The supply lineage retains both source locators. General notes,
references and ambiguous dividers still hold supply. Interface and accessory
evidence requires separate qualification for peers, firmware and control.
