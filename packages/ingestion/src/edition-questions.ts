import { artifactDigest, type DocumentBlock } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

type Passage = { locator: string; text: string; content_digest: string };
interface Question {
  model: string;
  question: string;
  passages: Passage[];
}

// These are comparisons, deliberately outside automatic qualification. A
// similar identifier, a URL directory or a shared numerical stem cannot
// transfer a model, edition, duty or verification between retained captures.
export function editionQuestions(p: ProductionIngestWorkflowResult): Question[] {
  if (p.status !== 'review_ready') return [];
  // Unresolved extracted facts often are the very reason a cross-reference
  // is needed. Only a proved identity in this capture settles that question.
  const model = p.intake.product_model;
  const documents = p.document_extractions.flatMap((doc) => {
    const capture = p.captures.find((c) => artifactDigest(c) === doc.source_capture.digest);
    if (
      !capture?.content_digest ||
      capture.disposition !== 'authoritative' ||
      doc.status !== 'extracted'
    )
      return [];
    const content_digest = capture.content_digest;
    const passage = (b: DocumentBlock): Passage => ({
      content_digest,
      text: b.content!,
      locator: b.locator.path!,
    });
    return [{ doc, capture, passage, content_digest }];
  });
  const questions: Question[] = [];
  for (const { doc, capture, passage, content_digest } of documents) {
    const exactHere = p.qualified_facts.some(
      (f) =>
        f.source_capture.digest === doc.source_capture.digest &&
        f.document_extraction?.digest === artifactDigest(doc) &&
        f.metadata.applicability.kind === 'exact_product' &&
        f.metadata.applicability.value === model,
    );
    const pdf = doc.blocks.filter(
      (b) => b.kind === 'text_block' && b.content && b.locator.kind === 'pdf' && b.locator.path,
    );
    // A footer may be split at glyph boundaries. Preserve the original
    // fragments and every competing marker. Reading order alone cannot
    // authorize concatenation, assign the revision to this variant or
    // establish an issuer. A bare drawing code is not a release label.
    for (const [index, marker] of pdf.entries()) {
      if (
        !/^rev(?:ision)?\.?\s*[-.:]?\s*[a-z0-9]+(?:\.[a-z0-9]+)*$/i.test(marker.content!) ||
        !/\d/.test(marker.content!)
      )
        continue;
      const page = marker.locator.page;
      const fragments = [marker];
      const adjacent = (offset: number) => {
        const block = pdf[index + offset];
        return page !== undefined && block?.locator.page === page ? block : undefined;
      };
      const tail = adjacent(1);
      const split = adjacent(-1);
      const code = adjacent(split && /^\d+$/.test(split.content!) ? -2 : -1);
      // Only surface the uncertain split case. Complete declarations have a
      // separate, versioned resolution path in the immutable preparation.
      if (!code || !/^(?=.*[a-z])(?=.*\d)[a-z0-9._-]+$/i.test(code.content!)) continue;
      if (split && split !== code) fragments.unshift(split);
      fragments.unshift(code);
      if (tail && /^\d+$/.test(tail.content!)) fragments.push(tail);
      if (fragments.length > 2)
        questions.push({
          model,
          question:
            'Do the separate printed fragments form one document identifier and revision for this exact model? Check the page layout and variant scope before joining them.',
          passages: fragments.map(passage),
        });
    }
    const base = p.intake.manufacturer_part_number ?? model.match(/^(.+)-[A-Z]{2}$/)?.[1];
    if (!exactHere && base && model.startsWith(base + '-') && /\d/.test(base)) {
      const code = pdf.find((b) => b.content === base);
      const edition = pdf.find((b) =>
        b.content!.split('/').some((part) => part.startsWith(base + '-')),
      );
      if (code && !pdf.some((b) => b.content!.includes(model))) {
        questions.push({
          model,
          question:
            'Does a manufacturer cross-reference bind this exact order suffix to the printed code and edition? Keep the listed variants separate until confirmed.',
          passages: [...(edition ? [passage(edition)] : []), passage(code)],
        });
      }
    }
    // A registration card can identify a base family, without establishing
    // the voltage or order suffix of the device being specified.
    const registration = pdf.findIndex(
      (b, i) =>
        /^\*?model number\s*:?$/i.test(b.content!) &&
        pdf[i + 1]?.locator.page === b.locator.page &&
        /^\d+$/.test(pdf[i + 1]?.content ?? '') &&
        model.startsWith(pdf[i + 1].content!) &&
        model !== pdf[i + 1].content,
    );
    if (
      !exactHere &&
      registration >= 0 &&
      pdf.some(
        (b) =>
          b.locator.page === pdf[registration].locator.page && /\bregistration\b/i.test(b.content!),
      )
    )
      questions.push({
        model,
        question:
          'Which order-code schedule binds this registration model to the requested voltage variant and its input rating?',
        passages: pdf.slice(registration, registration + 2).map(passage),
      });
    const switchLabel = /^(.+ switch) on\/off (\d+\s*A)$/i.exec(model);
    if (!exactHere && switchLabel) {
      const title = pdf.find(
        (b) =>
          b.content!.toLowerCase().replace(/\s/g, '') ===
          (switchLabel[1] + switchLabel[2]).toLowerCase().replace(/\s/g, ''),
      );
      const label = pdf.find((b) => /^max(?:imum|\.)? continuous current$/i.test(b.content!));
      const amount = label && pdf[pdf.indexOf(label) + 1];
      if (
        title &&
        label &&
        amount &&
        title.locator.page === label.locator.page &&
        amount.locator.page === label.locator.page &&
        /^\d+\s*A$/.test(amount.content!)
      )
        questions.push({
          model,
          question:
            'Which printed code binds the requested switch configuration to this continuous carry rating? The magnitude alone cannot identify the switch or its interrupting duty.',
          passages: [title, label, amount].map(passage),
        });
    }
    // Compare full model lists against abbreviated columns only within the
    // same acquired manual directory. Require a bijection of all printed
    // identifiers. A missing edition link keeps even a unique match on hold.
    if (!capture.final_uri || !/^https?:/.test(capture.final_uri)) continue;
    const group = doc.blocks.filter(
      (b) =>
        b.kind === 'list_item' &&
        (b.locator.kind === 'html' ||
          (b.locator.kind === 'generic' &&
            /\/main\[\d+\]\/.*\/ul\[\d+\]\/li\[\d+\]$/.test(b.locator.path ?? ''))) &&
        b.locator.path &&
        /\bScope$/i.test(b.locator.section ?? ''),
    );
    if (group.length < 2 || !group.some((b) => b.content === model)) continue;
    for (const other of documents) {
      if (
        other.doc === doc ||
        other.doc.source_acquisition?.digest !== doc.source_acquisition?.digest ||
        !other.capture.final_uri ||
        !/^https?:/.test(other.capture.final_uri) ||
        new URL('.', other.capture.final_uri).href !== new URL('.', capture.final_uri).href
      )
        continue;
      for (const block of other.doc.blocks) {
        if (
          block.kind !== 'table' ||
          !block.cells ||
          !/\btechnical specifications$/i.test(block.locator.section ?? '')
        )
          continue;
        const cells = block.cells,
          head = cells.filter((c) => c.row === 1);
        const family = head[0]?.value;
        if (!family || head.length !== group.length + 1 || typeof family !== 'string') continue;
        const columns = head.slice(1).map((c) => {
          const code = /^(\d+(?:\/\d+)+)\s*[-–]\s*(\d+V)$/.exec(String(c.value));
          const matches = code
            ? group.filter((b) => {
                const first = family + ' ' + code[1] + '-';
                return (
                  b.content?.startsWith(first) &&
                  b.content.slice(first.length).split(/\s+/)[1] === code[2]
                );
              })
            : [];
          return matches.length === 1 ? matches[0] : undefined;
        });
        if (columns.includes(undefined) || new Set(columns).size !== group.length) continue;
        const idx = columns.findIndex((b) => b?.content === model);
        const cell = head[idx + 1],
          entry = columns[idx];
        if (!entry || !cell?.source_location?.path) continue;
        const pair = (c: typeof cell) => ({
          content_digest: other.content_digest,
          locator: c.source_location!.path!,
          text: String(c.value),
        });
        const points = cells.flatMap((label) => {
          if (
            label.column !== 1 ||
            !label.source_location?.path ||
            !/^cont(?:inuous|\.) output power at .+°C\b/i.test(String(label.value))
          )
            return [];
          const values = cells.filter((c) => c.row === label.row);
          const selected = values.find((c) => c.column === cell.column);
          return values.length === head.length &&
            selected?.source_location?.path &&
            /^\d+(\.\d+)?\s*W$/i.test(String(selected.value))
            ? [pair(label), pair(selected)]
            : [];
        });
        if (points.length)
          questions.push({
            model,
            question:
              'Do the scope chapter and the abbreviated column describe this exact model in the same edition? Check temperature meaning and AC output ownership before using any watt point.',
            passages: [{ ...passage(entry), content_digest }, pair(cell), ...points],
          });
      }
    }
  }
  return questions;
}
