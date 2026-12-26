import type {
  DocumentExtractionArtifact,
  QualifiedFactArtifact,
  QualifiedFactEvidence,
} from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import {
  breakerLegend,
  protectionNameplateMeaning,
  ORDER_MARKING,
} from './protection-nameplate.js';

type Piece = { text: string; path: string; page?: number };
type Observation = {
  meaning: ConsumerMeaning;
  literal: string;
  locator: string;
  evidence: QualifiedFactEvidence[];
  question: string;
};
const only = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
/** The ordinary order/nameplate validator owns the exact SKU and ampere
 * cell. Extra rows are independently cited proposals from that extraction.
 * A family heading alone does not scope another page, a sibling current,
 * a fuse combination or the neighboring accessory column. */
export function protectionObservations(
  doc: DocumentExtractionArtifact,
  anchor: QualifiedFactArtifact,
): Observation[] {
  const mark = protectionNameplateMeaning(anchor);
  const model = anchor.metadata.raw_identifier;
  const rows: Observation[] = [];
  if (
    !mark ||
    !model ||
    !anchor.evidence ||
    anchor.source_capture.digest !== doc.source_capture.digest
  )
    return [];
  const pieces: Piece[] = doc.blocks.flatMap((b) =>
    b.content && b.locator.path && (b.kind === 'text_block' || b.locator.kind === 'html')
      ? [
          {
            text: b.content.trim().replace(/\s+/g, ' '),
            path: b.locator.path,
            page: b.locator.page,
          },
        ]
      : [],
  );
  const add = (
    quantity: string,
    value: ConsumerMeaning['value'],
    unit: string,
    at: Piece,
    question: string,
    context: Piece[] = [],
    domain: ConsumerMeaning['domain'] = 'none',
    basis: ConsumerMeaning['basis'] = 'descriptive',
  ) => {
    const evidence: QualifiedFactEvidence[] = [
      ...anchor.evidence!,
      ...[at, ...context].map((x, i) => ({
        role: i ? ('context' as const) : ('value' as const),
        text: x.text,
        locator: x.page
          ? { kind: 'pdf' as const, page: x.page, path: x.path }
          : { kind: 'html' as const, path: x.path },
        source_reference: doc.source_capture,
      })),
    ];
    rows.push({
      meaning: {
        target: 'protection.' + quantity,
        quantity,
        value,
        unit,
        basis,
        mode: 'all',
        direction: 'none',
        domain,
        conditions: [],
        review: 'protection_marking',
        use: 'reference',
      },
      literal: at.text,
      locator: at.path,
      evidence,
      question,
    });
  };
  // Keep folio-wide revision markings as literal observations. They
  // do not settle distribution, issuer, a local date format or identity
  // with an earlier publication of the same model.
  if (doc.status === 'extracted' && doc.page_count && doc.page_count > 1) {
    const folios = pieces.filter(
      (p) =>
        p.page && /^(?:revised:\s*\d{1,2}\/\d{1,2}\/\d{4}|rev\.?\s+\d+(?:\.\d+)*)$/i.test(p.text),
    );
    if (folios.length === doc.page_count && folios.every((p, i) => p.page === i + 1)) {
      for (const mark of new Set(folios.map((p) => p.text))) {
        const first = folios.find((x) => x.text === mark)!;
        const prior = pieces[pieces.indexOf(first) - 1];
        const date =
          prior?.page === first.page && /^\d{1,2}-[A-Za-z]{3}-\d{2,4}$/.test(prior.text)
            ? [prior]
            : [];
        add(
          'printed_revision',
          mark,
          'text',
          first,
          'Confirm this printed revision before binding a publication. Preserve disagreements and keep earlier editions separate.',
          date,
        );
      }
      if (new Set(folios.map((p) => p.text)).size !== 1) return rows;
    }
  }
  const voltage = (x: Piece, v: string, domain: 'dc' | 'ac', context: Piece[]) => {
    if (Number.isFinite(+v) && +v > 0)
      add(
        'voltage_rating',
        +v,
        'V',
        x,
        'Does this ' +
          domain.toUpperCase() +
          ' marking apply to the exact device? Do not use it as an interruption or installed rating.',
        context,
        domain,
        'nominal',
      );
  };
  const title = (kind: string, x: Piece, ctx: Piece[]) =>
    add(
      'device_function',
      kind,
      'text',
      x,
      'Confirm the device type only. Proposed pole paths do not establish polarity, line/load, external coordination or installed duty.',
      ctx,
    );
  if (mark.kind === 'circuit_breaker') {
    const table = anchor.qualifier_version === ORDER_MARKING;
    const heading = only(
      anchor.evidence.filter((e) => e.role === (table ? 'value' : 'applicability')),
    );
    const line = only(
      pieces.filter((p) => p.path === heading?.locator?.path && (table || p.text === heading.text)),
    );
    if (!line) return [];
    const type = 'breaker';
    // A box, accessory or option menu can carry an ampere marking.
    // It does not assert installed breaker contacts.
    const detail = breakerLegend(line.text);
    if (!detail || Number(detail[3]) !== mark.value) return rows;
    title(type, line, []);
    // A second, contradictory electrical description in the same product
    // section precludes a unique interpretation. Never cherry-pick the title.
    if (
      !table &&
      pieces.some(
        (p) =>
          p.text !== line.text &&
          /\b(?:[1-9]\d*\s*P|(?:no|not|only|except)\b.*(?:AC|DC)|\d+\s*V(?:AC|DC))\b/i.test(p.text),
      )
    )
      return rows;
    const domain = detail[2]!.toLowerCase() as 'dc' | 'ac';
    voltage(line, detail[1]!, domain, []);
    add(
      'protected_poles',
      +detail[4]!,
      'count',
      line,
      'Does P identify this pole count? This supplies no series connection, line/load, switching or polarity permission.',
      [],
      domain,
    );
    add(
      'trip_characteristic',
      detail[5]!,
      'text',
      line,
      'Confirm the curve designation. No clearing time or interrupting capacity follows.',
      [],
      domain,
    );
    return rows;
  }
  if (anchor.qualifier_version !== ORDER_MARKING) return [];
  const subject = only(pieces.filter((p) => p.text === model));
  if (!subject?.page || doc.diagnostics?.some((d) => d.code.endsWith('limit_reached'))) return [];
  const page = pieces.filter((p) => p.page === subject.page);
  const one = (parts: Piece[], re: RegExp) => only(parts.filter((p) => re.test(p.text)));
  const cell = (parts: Piece[], key: RegExp) => {
    const h = one(parts, key);
    return h ? parts[parts.indexOf(h) + 1] : undefined;
  };
  const row = page.indexOf(subject);
  if (mark.kind === 'fuse_holder') {
    const poles = page[row - 1];
    const column = one(page.slice(0, row), /^class [a-z]+ ordering number$/i);
    const label = one(page.slice(0, row), /^fuse blocks and holders$/i);
    const header = one(page.slice(0, row), /\bfuse blocks$/i);
    if (!poles || !label || !column || !header || !/^[1-4]$/.test(poles.text)) return [];
    // Only the first explicitly populated class column is supported by
    // the upstream ordering validator. Do not fill blank cells down.
    const geometry = column.text.split(' ').slice(0, 2).join(' ');
    const prefix = page.slice(0, row);
    const specs = one(prefix, /^specifications$/i);
    if (!specs || prefix.indexOf(specs) < prefix.indexOf(header)) return [];
    title('fuse_holder', header, [column, subject]);
    add(
      'holder_geometry',
      geometry,
      'text',
      column,
      'Confirm the fuse class of this ordering column, excluding the adjacent column.',
      [subject],
    );
    add(
      'occupied_poles',
      +poles.text,
      'count',
      poles,
      'Confirm holder positions, not occupied poles observed on site.',
      [column, subject],
    );
    const v = cell(prefix, /^voltage rating$/i);
    const rated = v && /^(\d+(?:\.\d+)?)\s*V\s*(ac|dc)(?:\s*\/\s*(ac|dc))?$/i.exec(v.text);
    const family = prefix.filter(
      (x) =>
        x.text.toLowerCase().includes(geometry.toLowerCase() + ': ') &&
        x.text.endsWith(' ' + mark.value + ' A'),
    );
    // Catalog family symbols can omit the ampere field embedded in
    // ordering numbers. Bind the named family through its table title,
    // the class column and the exact row rather than inferring SKU syntax.
    const order = one(prefix.slice(prefix.indexOf(specs) + 1), /^ordering information$/i);
    const caption = order && prefix[prefix.indexOf(order) + 1];
    if (
      v &&
      rated &&
      family.length === 1 &&
      caption &&
      caption.text.startsWith('(' + family[0]!.text.split(':')[0] + ' ') &&
      prefix.indexOf(caption) < prefix.indexOf(column)
    ) {
      for (const domain of new Set(rated.slice(2).filter(Boolean)))
        voltage(v, rated[1]!, domain.toLowerCase() as 'dc' | 'ac', [
          header,
          specs,
          family[0]!,
          caption,
          column,
        ]);
    }
    const withstand = one(prefix, /^withstand rating$/i);
    const approvals = one(prefix, /^approvals$/i);
    if (withstand && approvals) {
      const familyRows = prefix.slice(prefix.indexOf(withstand) + 1, prefix.indexOf(approvals));
      const code = only(
        familyRows.filter(
          (p) => /^[A-Z0-9.-]+:$/.test(p.text) && model.startsWith(p.text.slice(0, -1)),
        ),
      );
      const value = code && familyRows[familyRows.indexOf(code) + 1];
      const basis = code && familyRows[familyRows.indexOf(code) + 2];
      if (
        code &&
        value &&
        basis &&
        /^\d+(?:\.\d+)?\s*kA$/i.test(value.text) &&
        /^\(SCCR\)$/i.test(basis.text)
      )
        add(
          'family_withstand_marking',
          value.text,
          'text',
          value,
          'Does this family SCCR apply to the ordered suffix and intended combination? Retain as context only.',
          [withstand, code, basis, subject],
        );
    }
    const recommended = one(prefix, /^recommended fuses$/i);
    const block = one(
      prefix.filter((x) => x.text.toLowerCase() === geometry.toLowerCase() + ' blocks'),
      /blocks$/i,
    );
    const index = block ? prefix.indexOf(block) : -1;
    const list = prefix[index + 2];
    if (
      recommended &&
      block &&
      index > prefix.indexOf(recommended) &&
      prefix[index + 1]?.text === ':' &&
      list &&
      /^[A-Z0-9.-]+(?:,\s*[A-Z0-9.-]+)*$/.test(list.text)
    )
      add(
        'recommended_fuse_series',
        list.text,
        'text',
        list,
        'Confirm the recommended families for this class. A specific installed pairing and SCCR still need validation.',
        [recommended, block, column],
      );
    // The local, complete ordering row bounds the mechanical observations.
    const [connector, torque, , wire, material, strand] = page.slice(row + 4, row + 10);
    const nm = torque && /^(\d+(?:\.\d+)?)\s*N[-·]m$/i.exec(torque.text);
    const awg = wire && /^(\d+)[–-](\d+) AWG$/i.exec(wire.text);
    if (
      connector &&
      torque &&
      wire &&
      nm &&
      awg &&
      +awg[1]! <= +awg[2]! &&
      material &&
      strand &&
      /^(?:CU|AL) Only$/i.test(material.text) &&
      /solid|stranded/i.test(strand.text)
    ) {
      const ctx = [column, subject, connector, material, strand];
      add(
        'terminal_torque',
        +nm[1]!,
        'N·m',
        torque,
        'Check the connector, conductor and torque basis. No fitted torque is recorded.',
        ctx,
        'none',
        'installation',
      );
      add(
        'terminal_wire_awg',
        { min: +awg[1]!, max: +awg[2]! },
        'AWG',
        wire,
        'Confirm the conductor gauge interval, material and strand restrictions for this exact row.',
        ctx,
        'none',
        'installation',
      );
    }
  } else {
    const heading = one(page, /^class [a-z]+ fuses$/i);
    if (!heading) return [];
    title('fuse', heading, [subject]);
    add(
      'fuse_class',
      heading.text.replace(/ fuses$/i, ''),
      'text',
      heading,
      'Confirm the cartridge class. Holder fit and interrupting performance remain separate.',
      [subject],
    );
    const series = one(page, /^[a-z0-9.-]+ series$/i);
    if (!series) return rows;
    const family = series.text.split(' ')[0]!;
    if (
      !model.startsWith(family) ||
      !anchor.evidence.some((x) => x.role === 'context' && x.text?.startsWith(family + ' '))
    )
      return rows;
    add(
      'fuse_series',
      family,
      'text',
      series,
      'Confirm the fuse family printed with this exact order code.',
      [heading, subject],
    );
    const specs = only(pieces.filter((p) => /^voltage rating$/i.test(p.text)));
    if (!specs) return rows;
    const lines = pieces.filter((p) => p.page === specs.page);
    const shared = one(lines, /^[a-z0-9.-]+ series$/i);
    const section = one(lines, /^specifications$/i);
    if (
      !shared ||
      shared.text !== series.text ||
      !section ||
      lines.indexOf(section) > lines.indexOf(specs) ||
      !only(lines.filter((x) => x.text === heading.text))
    )
      return rows;
    const window = lines.slice(lines.indexOf(specs) + 1);
    const end = window.findIndex((x) => /^amperage range$/i.test(x.text));
    const values = window.slice(0, end);
    const rating = /^(ac|dc):\s*(\d+(?:\.\d+)?)\s*V$/i;
    if (end < 1 || !values.every((x) => rating.test(x.text))) return rows;
    const ctx = [shared, section, specs, series, subject];
    const application = one(lines, /^applications$/i);
    const example =
      application &&
      lines
        .slice(lines.indexOf(application) + 1, lines.indexOf(section))
        .filter((p) => /\w/.test(p.text));
    if (application && example?.length === 1)
      add(
        'application_example',
        example[0]!.text,
        'text',
        example[0]!,
        'Is the proposed application covered? An example grants no blanket primary circuit eligibility.',
        [shared, application],
      );
    const timed = one(lines, /^time-delay$/i);
    if (timed)
      add(
        'time_characteristic',
        timed.text,
        'text',
        timed,
        'Confirm the descriptive delay only. Require an applicable curve before a clearing-time check.',
        [shared],
      );
    for (const line of values) {
      const [, domain, value] = rating.exec(line.text)!;
      voltage(line, value!, domain!.toLowerCase() as 'dc' | 'ac', ctx);
    }
    const interrupt = one(lines, /^interrupting ratings$/i);
    if (interrupt) {
      for (const line of lines.slice(lines.indexOf(interrupt) + 1)) {
        const match = /^(ac|dc):\s*(\d{1,3}(?:,\d{3})+|\d+)\s*A\s+(.+)$/i.exec(line.text);
        if (!match) break;
        add(
          'published_interrupt_marking',
          Number(match[2]!.replace(/,/g, '')),
          'A',
          line,
          'Retain the exact certification or test qualifier. Which voltage and clearing conditions apply? No interrupting credit.',
          [...ctx, interrupt],
          match[1]!.toLowerCase() as 'dc' | 'ac',
          'protection',
        );
      }
    }
  }
  return rows;
}
