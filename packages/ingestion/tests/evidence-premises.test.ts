// @vitest-environment node
import { it, expect } from 'vitest';
import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
import {
  artifactDigest,
  authoredEvidenceDisputes,
  authoredReviewSnapshot,
  authoredSourceInventory,
  composePreparedConsumerDraft,
  documentReplay,
  expectedPublications,
  makeAuthoredReviewEvent,
  productReviewPlan,
  reconcileAuthoredEngineeringScope,
  reconciledEngineeringEvidence,
  reconcilePublications,
  validateVisualDecision,
  type AuthoredDraftImport,
  type AuthoredFactReviewEvent,
  type DiscoveryFinding,
  type VisualEvent,
  type VisualDecision,
} from '../src/index.js';
import { prepared, model, reading } from './fixtures/document-discovery.js';
import { visualNominations } from './fixtures/visual-publication.js';
import { visualPremises } from '../src/evidence-premises.js';

// Isolate the dispute rule. These illustrative nominations exercise the
// ordinary packet and event readers without granting visual rating authority.
// Separate built-operator tests exercise rendering, admission and consumption.
async function visual(rows: Observation[]) {
  const { p } = await prepared(reading, ['Manual', 'Additional notes', 'Restriction']);
  const pub = expectedPublications(p)[0]!;
  const capture = pub.binding.source;
  function cell(concept: string, y: number, x: number): DiscoveryFinding {
    const row = visualNominations(capture)[0]!;
    row.subject = model;
    row.concept = concept;
    row.visual!.nature = 'example';
    const [value, heading] = row.visual!.regions;
    value!.box = [x, y, 0.2, 0.05];
    heading!.box = [x, 0.11, 0.2, 0.05];
    row.citations[0]!.region = value!.box.join(',');
    return row;
  }
  const packets = pub.sections.map(({ id }, i) => ({
    id,
    revision: 0,
    previous: null,
    coverage: 'complete' as const,
    omissions: [],
    findings: i
      ? []
      : [cell('power', 0.2, 0.3), cell('current', 0.4, 0.3), cell('voltage', 0.5, 0.4)],
  }));
  const input = documentReplay(p, packets);
  const packet = artifactDigest({ capture: input.capture, response: input.response });
  let history: VisualEvent[] = [];
  const cases = () =>
    productReviewPlan(p, { replay: { ...input, visual_reviews: history } }).interpretation!
      .visuals!;
  const find = (name: string) => cases().find((c) => c.finding.concept === name)!;
  function decide(
    id: string,
    decision: Pick<VisualDecision, 'action' | 'issue' | 'independent' | 'inspected'>,
  ) {
    const e = {
      id,
      ...decision,
      actor: 'Fictional reviewer',
      time: 'test',
      expected_job_version: 'fixture',
      previous: history.at(-1)?.digest ?? artifactDigest([]),
      packet,
      rationale: '',
    };
    history.push({ ...e, digest: artifactDigest(e) });
  }
  const owner = find('current').id;
  const peer = find('power').id;
  const separate = find('voltage').id;
  const observed = (id: string) => {
    const row = find('power');
    const held = row.disputes?.some((d) => d.id === owner);
    rows.push({
      scenario: 'visual',
      id,
      result: held ? 'withheld' : 'clear',
      evidence: [row.id, owner, packet, artifactDigest(history)],
    });
    expect(find('voltage').disputes).toBeUndefined();
  };
  expect(find('current').relatedByIssue?.column).toEqual([peer]);
  expect(find('current').relatedByIssue?.restriction?.sort()).toEqual([peer, separate].sort());
  const positive = { action: 'confirm' as const, inspected: ['fictional inspection'] };
  const disputed = { action: 'hold' as const, issue: 'column' as const };
  // Untyped historical decisions do not prove a local reading error.
  decide(owner, { action: 'reject' });
  expect(find('power').disputes).toContainEqual({ id: owner, issue: 'applicability' });
  expect(find('voltage').disputes).toBeUndefined();
  history = [];
  decide(peer, positive);
  decide(owner, disputed);
  observed('forward');
  history = [];
  decide(owner, disputed);
  decide(peer, positive);
  observed('reverse');
  decide(owner, { action: 'reject', issue: 'measurement' });
  observed('local');
  decide(owner, {
    ...disputed,
    independent: { [peer]: 'Power also has its own labelled model line.' },
  });
  observed('independent');
  decide(owner, disputed);
  observed('withdrawn');
  decide(owner, positive);
  observed('restored');
  expect(find('current').history).toHaveLength(5);
  decide(owner, { action: 'hold', issue: 'restriction' });
  expect(find('voltage').disputes).toContainEqual({ id: owner, issue: 'restriction' });
  const linked = cases();
  const second = linked.find((row) => row.id === separate)!;
  const companion = { ...p.captures[0]!, content_digest: artifactDigest('different publication') };
  second.finding.visual.regions.find((r) => r.role === 'restriction')!.capture =
    artifactDigest(companion);
  expect(
    visualPremises({ ...p, captures: [...p.captures, companion] }, linked, []).has(separate),
  ).toBe(false);
  // A second citation can cross from a visual reading on another page to
  // a machine-owned header. A page number and repeated quote alone cannot.
  const automatic = reconciledEngineeringEvidence(p).ratings;
  const typed = automatic.find((r) => r.meaning.quantity === 'rated_charge_current')!;
  const witness = typed.evidence.find((e) => e.role === 'subject')!;
  const heading = linked
    .find((v) => v.id === peer)!
    .finding.visual.regions.find((r) => r.role === 'variant')!;
  heading.page = 1;
  const citation = { location: 'page:1', quote: witness.text!, region: heading.box.join(',') };
  const target = linked.find((v) => v.id === peer)!;
  target.finding.citations.push(citation);
  visualPremises(p, linked, automatic);
  expect(target.relatedByIssue?.column ?? []).not.toContain(typed.id);
  citation.location = witness.locator!.path!;
  visualPremises(p, linked, automatic);
  expect(target.relatedByIssue?.column).toContain(typed.id);
  expect(target.relatedByIssue?.condition ?? []).not.toContain(typed.id);
}

async function authored(rows: Observation[]) {
  const { p } = await prepared();
  const group = productReviewPlan(p).groups.find((g) => g.role === 'solar_charge_controller')!;
  const proposal = composePreparedConsumerDraft(
    p,
    {
      group_id: group.id,
      expected_job_version: artifactDigest(group),
      rating_ids: group.ratings.map((r) => r.id),
      port_ids: group.ports.map((r) => r.id),
      rationale: 'Fictional controller',
      withheld_reason: 'Out of test scope',
    },
    authoredSourceInventory([p]),
  );
  const version = 'b'.repeat(64);
  const entry: AuthoredDraftImport = {
    version: 'authored-draft-import.v2',
    proposal,
    proposal_digest: artifactDigest(proposal),
    preparation_digest: artifactDigest(p),
    base_job_version: version,
    recorded_at: 'test',
    authority: 'codex_prepared_unreviewed',
    supporting_preparations: [p],
  };
  const facts = proposal.draft.facts;
  const owner = facts.find((f) => f.normalized.value === 320)!;
  const peer = facts.find((f) => f.normalized.value === 640)!;
  expect(owner.locator).not.toBe(peer.locator);
  const current = facts.find((f) => f.quantity === 'rated_charge_current')!;
  const history: AuthoredFactReviewEvent[] = [];
  for (const issue of ['column', 'measurement'] as const) {
    history.push(
      makeAuthoredReviewEvent(
        'fixture',
        entry,
        history,
        {
          version: 'authored-fact-review-request.v2',
          expected_job_version: version,
          expected_snapshot: authoredReviewSnapshot('fixture', entry, history),
          proposal_digest: entry.proposal_digest,
          actor_label: 'Fictional reviewer',
          decisions: [owner, peer, current].map((f) => ({
            fact_id: f.id,
            outcome: f === owner ? 'reject' : 'accept',
            applicability:
              f === owner ? 'not_applicable' : f.conditions.length ? 'conditional' : 'exact_model',
            prior_decision_digest:
              history.at(-1)?.items.find((x) => x.decision.fact_id === f.id)?.decision_digest ??
              null,
            rationale: '',
            ...(f === owner ? { issue } : {}),
          })),
        },
        issue,
        'test',
      ),
    );
    const scope = reconcileAuthoredEngineeringScope(entry, structuredClone(history));
    const result = scope.rows.find((x) => x.fact_id === peer.id)!;
    expect(scope.rows.find((x) => x.fact_id === current.id)!.engineering_use).toBe(
      result.engineering_use,
    );
    const disputes = authoredEvidenceDisputes(entry, history);
    expect(disputes.some((d) => d.locator === peer.locator)).toBe(issue === 'column');
    const review = reconciledEngineeringEvidence(p, undefined, false, [
      { ...reconciledEngineeringEvidence(p).inventory, disputes },
    ]);
    expect(review.ratings.some((r) => r.meaning.value === 640)).toBe(issue === 'measurement');
    rows.push({
      scenario: 'authored',
      id: issue === 'column' ? 'common' : 'separate',
      result: result.engineering_use,
      evidence: [owner.locator, peer.locator, current.locator, artifactDigest(disputes)],
    });
  }
}

it('replays shared and independent premises by exact citation and current engineering scope [visual-premise-reconciliation]', async ({
  task,
}) => {
  const rows: Observation[] = [];
  await visual(rows);
  await authored(rows);
  for (const [id, sentence] of [
    ['applicable', 'Mandatory safety cap for ' + model + ' only. Never exceed 700 W at 48 V.'],
    ['sibling', 'Mandatory safety cap for ' + model + 'S only. Never exceed 700 W at 48 V.'],
    ['conflict', model + ' PV rated charge power 210W/12V'],
  ]) {
    const { p } = await prepared(reading, [sentence]);
    const { result, ratings } = reconciledEngineeringEvidence(p);
    const affected = result.decisions.find((d) =>
      d.members.some((m) => m.nominal_v === (id === 'conflict' ? 12 : 48)),
    )!;
    rows.push({
      scenario: 'ceiling',
      id,
      result: affected.disposition,
      evidence: [
        result.digest,
        ...affected.members.map((m) => m.locator),
        ...affected.issues.map((e) => e.quote),
      ],
    });
    expect(ratings.some((r) => r.meaning.value === 320)).toBe(id !== 'conflict');
    expect(ratings.some((r) => r.meaning.value === 640)).toBe(true);
    expect(ratings.some((r) => r.meaning.value === 25)).toBe(true);
  }
  expect(() => verifyObservations('visual-premise-reconciliation', rows.slice(1))).toThrow();
  expect(() =>
    verifyObservations(
      'visual-premise-reconciliation',
      rows.map((r) => ({ ...r, result: 'clear' })),
    ),
  ).toThrow();
  recordProof(task, 'visual-premise-reconciliation', rows);
});

it('rejects an explanation without a dispute and empty independent evidence', () => {
  const sample = {
    expected_job_version: 'test',
    id: 'row',
    action: 'hold' as const,
    rationale: '',
  };
  expect(() => validateVisualDecision({ ...sample, independent: { other: 'notice' } })).toThrow();
  expect(() =>
    validateVisualDecision({ ...sample, issue: 'model', independent: { other: ' ' } }),
  ).toThrow();
  expect(() =>
    validateVisualDecision({ ...sample, action: 'confirm', inspected: ['page'], issue: 'model' }),
  ).toThrow();
});

it('requires the still-active visual receipt and exact point at current-use reconciliation', async () => {
  const { p } = await prepared();
  const { inventory } = reconciledEngineeringEvidence(p);
  const observation = inventory.observations.find((r) => r.nominal_v === 12)!;
  const approved = {
    ...observation,
    source: 'approved' as const,
    locator: 'visual.v1/test/event/' + artifactDigest('earlier review'),
    capture: inventory.publications.find((c) => c.capture === observation.capture)!.digest!,
  };
  const support = {
    digest: approved.capture,
    locator: approved.locator,
    point: approved.point,
    value: approved.value,
  };
  const stale = (visual_support: (typeof support)[]) =>
    reconcilePublications([{ ...inventory, visual_support }], [approved])
      .decisions.flatMap((d) => d.members)
      .find((m) => m.source === 'approved')?.stale_visual;
  expect(stale([])).toBe(true);
  expect(stale([support])).toBeUndefined();
  for (const change of [
    { value: 333 },
    { locator: 'visual.v1/test/event/new' },
    { point: 'other class' },
    { digest: 'different edition' },
  ])
    expect(stale([{ ...support, ...change }])).toBe(true);
  expect(stale([support])).toBeUndefined();
});
