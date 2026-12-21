import type {
  SourceGroundedDraft,
  SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import { artifactDigest, type DocumentBlock } from './production-contracts.js';
import { hasCompletePdfText } from './pdf-layout-structure.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';
import type { AuthoredSourceProof } from './source-grounded-authoring.js';

const modelToken = /^(?=[\w.-]*\d)[A-Z0-9][A-Z0-9.-]*$/i;
const inverterCharger = /^inverter\s*[/–-]\s*charger$/i;
const bondHeading =
  /^(?:\d+(?:\.\d+)*\s+)?(?:system grounding and )?(?:ac )?output neutral to (?:metal )?chassis(?: ground)? bond switching$/i;
const inversion =
  /^in ["“]?(?:inverting|inversion) mode["”]?\s*\(\s*default condition\s*\),?\s+the neutral of the ac output (?:of the unit )?(?:gets|is) bonded to the (?:metal )?chassis\b/i;
const charging =
  /^in ["“]?charging mode["”]?,?\s+the internal .*?\bdisconnects the neutral of the ac output(?: connection)? from the (?:metal )?chassis\b/i;
const disabled =
  /^disabling (?:output )?neutral to ground bond:.*?\boutput neutral\b.*?\bremain isolated from (?:the )?chassis\s*[/–-]\s*ground at all times\b.*?\b(?:output )?neutral to chassis(?: ground)? bond can be disabled\b/i;

const content = (block: DocumentBlock) => block.content?.trim() ?? '';
const textOf = (blocks: readonly DocumentBlock[]) => blocks.map(content).join(' ');

/** Recover one bounded, printed procedure from complete retained PDF text.
 * Its mode paragraphs and alternate configuration must be siblings in one
 * section. The exact covered model must be named on the cover. The returned
 * proposal still needs ordinary fact and applicability review. */
export function preparedAcNeutralBond(preparation: ProductionIngestWorkflowResult) {
  const { acquisition, intake } = preparation;
  if (preparation.status !== 'review_ready' || acquisition.artifact?.officiality !== 'official')
    return [];
  const captures = [
    acquisition.seed_capture,
    ...acquisition.candidates.flatMap(({ candidate, capture }) =>
      candidate.officiality === 'official' && capture ? [capture] : [],
    ),
  ];
  return captures.flatMap((capture) => {
    const { artifact, source: captured } = capture;
    if (
      capture.disposition !== 'authoritative' ||
      !captured?.media_type?.includes('pdf') ||
      artifact.retention_status !== 'retained' ||
      !artifact.content_digest ||
      !artifact.final_uri ||
      artifact.source_provenance?.publisher !== intake.manufacturer
    )
      return [];
    const captureDigest = artifactDigest(artifact);
    const doc = preparation.document_extractions.find(
      (d) => d.source_capture.digest === captureDigest,
    );
    if (!doc || !hasCompletePdfText(doc)) return [];
    const blocks = doc.blocks.filter((b) => b.kind === 'text_block' && b.locator.kind === 'pdf');
    const cover = blocks.filter((b) => b.locator.page === 1);
    const modelHeadings = cover.filter((b) => /^models?:$/i.test(content(b)));
    if (modelHeadings.length !== 1 || !cover.some((b) => inverterCharger.test(content(b))))
      return [];
    const models: DocumentBlock[] = [];
    for (const block of cover.slice(cover.indexOf(modelHeadings[0]!) + 1)) {
      if (!modelToken.test(content(block))) break;
      models.push(block);
    }
    const identities = models.filter((b) => content(b) === intake.product_model);
    if (
      identities.length !== 1 ||
      (intake.manufacturer_part_number && intake.manufacturer_part_number !== intake.product_model)
    )
      return [];
    const identity = identities[0]!;
    const firmwareLabels = cover.filter((b) => /^firmware(?: version)?:$/i.test(content(b)));
    const firmware = firmwareLabels[0] && cover[cover.indexOf(firmwareLabels[0]) + 1];
    const firmwareRevision =
      firmware && /^(?:rev(?:ision)?\.?\s+)?([\w]+(?:[.-][\w]+)+)$/i.exec(content(firmware))?.[1];
    if (firmwareLabels.length > 1 || (firmwareLabels.length && !firmwareRevision)) return [];
    const headings = blocks.filter((b) => bondHeading.test(content(b)));
    if (headings.length !== 1) return [];
    const heading = headings[0]!;
    const page = blocks.filter((b) => b.locator.page === heading.locator.page);
    const paragraphs: DocumentBlock[][] = [];
    for (const block of page.slice(page.indexOf(heading) + 1)) {
      if (/^\d+(?:\.\d+)+\s/.test(content(block))) break;
      if (/^[•●▪]$/.test(content(block))) paragraphs.push([]);
      else paragraphs.at(-1)?.push(block);
    }
    const statements = [inversion, charging, disabled].map((pattern) =>
      paragraphs.filter((p) => pattern.test(textOf(p))),
    );
    if (statements.some((matches) => matches.length !== 1)) return [];
    const [inverting, charge, alternate] = statements.map(([match]) => match!);
    if (!(
      paragraphs.indexOf(inverting!) < paragraphs.indexOf(charge!) &&
      paragraphs.indexOf(charge!) < paragraphs.indexOf(alternate!)
    ))
      return [];
    const source: SourceGroundedDraft['sources'][number] = {
      id: 'rating-source.' + artifactDigest({ capture: captureDigest }).slice(7, 31),
      url: artifact.final_uri,
      publisher: intake.manufacturer,
      model: intake.product_model,
      identity_locator: identity.locator.path!,
      retrieved_at: artifact.retrieved_at,
      content_digest: artifact.content_digest,
      document_revision: artifact.document_revision ?? null,
      rights: 'metadata_and_limited_facts_only',
      redistribution_grant: 'not_established',
    };
    const owned = [
      { mode: 'inversion', configured: true, statement: inverting!, state: 'Bond closes' },
      { mode: 'charging', configured: true, statement: charge!, state: 'Bond opens' },
      { mode: 'inversion', configured: false, statement: alternate!, state: 'Bond opens' },
      { mode: 'charging', configured: false, statement: alternate!, state: 'Bond opens' },
    ] as const;
    const facts: SourceGroundedFact[] = owned.map(({ mode, configured, statement, state }) => ({
      id: 'prepared-bond.' + artifactDigest({ captureDigest, mode, configured }).slice(7, 31),
      source_id: source.id,
      quantity: mode === 'inversion' ? 'neutral_bond_inverting' : 'neutral_bond_charging',
      basis: 'descriptive',
      mode,
      direction: 'output',
      electrical_domain: 'ac',
      locator: statement[0]!.locator.path!,
      context_digest: source.content_digest,
      original: {
        value: state,
        unit: 'text',
        presentation: 'authored_summary',
        source_literal: textOf(statement),
      },
      normalized: { value: state, unit: 'text' },
      normalization: 'identity',
      conditions: [
        { key: 'neutral_bond_configured', value: configured, unit: 'boolean' },
        ...(firmwareRevision
          ? [{ key: 'firmware_revision', value: firmwareRevision, unit: 'text' }]
          : []),
      ],
      unresolved_conditions: [],
      disposition: 'typed_consumer',
    }));
    const proofs: AuthoredSourceProof[] = [...new Set(facts.map((f) => f.locator))].map(
      (locator) => ({
        source_id: source.id,
        locator,
        context_digest: source.content_digest,
        start_byte: 0,
        end_byte: captured.body.bytes.length,
      }),
    );
    return [
      {
        source,
        facts,
        proofs,
        evidence: [
          identity,
          ...firmwareLabels,
          ...(firmware ? [firmware] : []),
          heading,
          ...inverting!,
          ...charge!,
          ...alternate!,
        ].map((b) => ({
          locator: b.locator,
          text: content(b),
        })),
      },
    ];
  });
}
