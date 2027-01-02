/** Printed group labels are independent declarations. A direction conflict or
 * a conditional exception applies to its own group, not the entire diagram.
 * Generic connector descriptions, fasteners and equipment to be connected
 * do not name a group. No phase, pin, size, rating or fitted use is inferred. */
export type InterfacePassage = { text: string; locator: string };
export type InterfaceHold = { reason: string; evidence: InterfacePassage[] };
const page = (line: InterfacePassage) => /^\/pdf\/page\/\d+\//.exec(line.locator)?.[0];
export const terms = (text: string): string[] =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
export const normalizedTitle = (text: string) => terms(text).join(' ');

const groups = [
  {
    id: 'charge_controller.input',
    label: 'PV terminals',
    direction: 'input',
    subjects: ['pv', 'photovoltaic', 'solar', 'panel', 'array'],
  },
  {
    id: 'charge_controller.battery',
    label: 'Battery terminals for charging',
    direction: 'output',
    subjects: ['battery', 'batt', 'bat'],
  },
  {
    id: 'charge_controller.load',
    label: 'Load terminals',
    direction: 'output',
    subjects: ['load', 'loads'],
  },
] as const;
type Group = (typeof groups)[number];
type Identified = { group: Group; evidence: InterfacePassage[]; name?: string; conflict?: string };

function subjects(words: string[]) {
  return groups.filter((g) => g.subjects.some((s) => words.includes(s)));
}
function controllerHeading(line: InterfacePassage) {
  // Product titles are complete nominal phrases. A paragraph mentioning a
  // connected controller or a title for an accessory does not own the role.
  const words = normalizedTitle(line.text)
    .replace(/\bmaximum power point tracking\b/g, 'mppt')
    .split(' ');
  return (
    !!page(line) &&
    words.some((w) => ['solar', 'photovoltaic', 'pv', 'mppt'].includes(w)) &&
    words.some((w) => ['charge', 'charging'].includes(w)) &&
    words.some((w) => ['controller', 'controllers', 'regulator', 'regulators'].includes(w)) &&
    words.every((w) =>
      [
        'solar',
        'photovoltaic',
        'pv',
        'mppt',
        'pwm',
        'continuous',
        'charge',
        'charging',
        'controller',
        'controllers',
        'regulator',
        'regulators',
        'with',
        'dc',
        'user',
        'manual',
        'installation',
        'guide',
      ].includes(w),
    )
  );
}

// Resolve the operator's subject separately from its object. "Only" narrows
// the set of owners when attached to a model. It does not assert that the
// other groups are absent. Unknown conditions cannot add a physical port.
const contact = /\b(?:terminals?|connectors?|ports?)\b/i;
const identifier = /(?<![\w-])(?=[\w.-]*[a-z])(?=[\w.-]*\d)[\w]+(?:[.-][\w]+)*(?![\w-])/gi;
const negative =
  /\b(?:no|without|absent|missing|lacks?|neither|nor|not|(?:does|do|is|are|has|have)n['’]t)\b/i;
const conditional =
  /\b(?:optional(?:ly)?|unless|if|when|depending|may|might|option|variant[- ]dependent)\b/i;
const predicate =
  /\b(?:has|have|includes?|provides?|features?|offers?|supports?|lacks?|comes? with|equipped with|fitted with)\b/i;

function declarationScope(text: string, model?: string) {
  const owners = text.match(identifier) ?? [];
  const exact = owners.some((m) => m === model);
  const exclusive = /\b(?:only|exclusive(?:ly)?|solely)\b/i.test(text);
  const except = /\b(?:except|excluding)\b/i.test(text);
  const denied = negative.test(text);
  if (
    // A case-only spelling can conflict with the intake, but cannot
    // establish a positive order-code match or license a sibling variant.
    owners.some((m) => m !== model && m.toLowerCase() === model?.toLowerCase()) ||
    conditional.test(text) ||
    (exclusive && (except || denied)) ||
    (!owners.length && (exclusive || except || /\b(?:models?|variants?)\b/i.test(text))) ||
    (owners.length && !model)
  )
    return 'uncertain';
  if (except) return exact ? 'excluded' : 'other';
  if (owners.length && !exact) return exclusive ? 'excluded' : 'other';
  if (denied) return 'excluded';
  return exact ? 'included' : 'common';
}

// A modal attached to wiring or use describes what an operator may do
// with a contact. Only a modal on existence or fitment limits ownership.
function operation(text: string) {
  // In a measurement clause the terminals are the location of a quantity.
  // A conditional threshold on that quantity cannot negate a diagram. Keep
  // explicit absence, options and exclusive ownership in the scope pass.
  const observed =
    /\b(?:voltage|current|temperature|power)\s+(?:measured\s+)?(?:at|across|through)\s+(?:the\s+)?(?:(?:dc|ac|input|output|supply|battery|load|pv)\s+)*(?:terminals?|ports?|connectors?)\b/i.exec(
      text,
    );
  if (
    observed &&
    !negative.test(text) &&
    !predicate.test(text.slice(0, observed.index)) &&
    !/\b(?:only|except|optional|fitted|present|equipped|excluding|solely|exclusive(?:ly)?)\b/i.test(
      text,
    ) &&
    /^(?:\s+of\s+the\s+[\w-]+)?\s+(?:(?:has|have|had)\s+)?(?:drops?|dropped|rises?|risen|falls?|fallen|increases?|decreases?|exceeds?|reaches?)\b/i.test(
      text.slice(observed.index + observed[0].length),
    )
  )
    return true;
  const modal =
    /\b(?:may|might|must|should|can|shall|cannot)\s+(?:not\s+)?(?:be\s+)?([a-z]+)/i.exec(text);
  if (!modal || /\b(?:except|only|without)\b/i.test(text)) return false;
  // Use the grammatical object of the action. Only a wiring verb followed
  // by a destination can qualify the use rather than the presence of a port.
  return (
    /^(?:wire|tie|connect|attach|link)(?:d|ed)?$/i.test(modal[1]!) &&
    /\b(?:to|with|across)\b/i.test(text.slice(modal.index + modal[0].length))
  );
}

// A complete polarity pair does not override a contrary model declaration
// elsewhere in the manual. Both power conversion roles use this same test.
export function contrarySide(
  lines: InterfacePassage[],
  model: string,
  direction: 'input' | 'output',
  domain: 'dc' | 'ac',
) {
  return lines.filter((line) => {
    return contactClauses(line.text).some(({ clause, owner, inherited }) => {
      const words = terms(clause);
      if (
        !contact.test(clause) ||
        operation(clause) ||
        words.includes(domain === 'dc' ? 'ac' : 'dc')
      )
        return false;
      if (
        !words.includes(direction) &&
        (!words.includes(domain) || words.includes(direction === 'input' ? 'output' : 'input'))
      )
        return false;
      const status = declarationScope(owner ? clause : inherited + ' ' + clause, model);
      return status === 'uncertain' || status === 'excluded';
    });
  });
}

// Expand only local grammatical ellipsis. The complement names the
// contacts, never their polarity, owner or permission. A recovered phrase
// may call a diagram into question but cannot create a terminal on its own.
function contactClauses(text: string) {
  let inherited = '',
    object = '';
  return text
    .split(
      /(?:[;!?]\s*|\.(?:\s+|$)|,\s*(?=(?:no|without)\b|[\w.-]*\d[\w.-]*\s+(?:does|do)\b)|\s+(?:but|whereas|while|however)\s+|,?\s+(?:and|or)\s+(?=(?:no|without|has|have|does|do|lacks?)\b|[\w-]*\d[\w-]*\s+(?:has|have|does|do|lacks?)\b))/i,
    )
    .map((original) => {
      const owner = original.match(identifier);
      if (owner) inherited = owner.join(' ');
      const predicateOnly = original.replace(identifier, ' ').trim();
      const elided =
        !!object &&
        !!owner &&
        /^(?:(?:model|variant|the)\s*)?(?:(?:does|do|has|have|is|are)(?:n['’]t)?(?:\s+not)?(?:\s+(?:have(?:\s+any)?|any))?|not)[,.]?$/i.test(
          predicateOnly,
        );
      const clause = elided ? original + ' ' + object : original;
      if (!elided) {
        const verb = predicate.exec(original);
        const noun = verb ? original.slice(verb.index + verb[0].length) : original;
        // Do not borrow the object from an unrelated intervening predicate.
        object =
          contact.test(noun) && !operation(original)
            ? noun
                .replace(identifier, ' ')
                .replace(/\b(?:no|not|without|only|except|exclusive(?:ly)?)\b/gi, ' ')
            : '';
      }
      return { clause, owner, inherited, elided };
    });
}

function terminalLabels(line: InterfacePassage, model?: string): Identified[] {
  if (!contact.test(line.text)) return [];
  // Conjunctions separating predicates start new clauses. Lists of groups
  // sharing one predicate keep its polarity and the complete source locator.
  return contactClauses(line.text).flatMap(({ clause, owner, inherited, elided }): Identified[] => {
    const words = terms(clause.replace(identifier, ' '));
    const selected = subjects(words);
    // A shared noun can enumerate distinct groups. Ambiguous combinations
    // such as "battery load terminals" still need an applicability decision.
    const enumerated =
      selected.length > 1 &&
      /(?:\band\b|[,&])/i.test(clause) &&
      !words.some((w) => ['in', 'out', 'input', 'output'].includes(w));
    if (!contact.test(clause) || !selected.length) return [];
    const standalone =
      !elided &&
      !owner &&
      !inherited &&
      words.every(
        (w, i) =>
          (i === 0 && /^\d+$/.test(w)) ||
          subjects([w]).length ||
          (enumerated && w === 'and') ||
          /^(?:dc|ac|in|out|input|output|charge|charging|bidirectional|power|terminals?|connectors?|ports?|block|connection|pair|positive|negative)$/.test(
            w,
          ),
      );
    const statement = owner ? clause : inherited + ' ' + clause;
    // Negating a wiring instruction does not negate the port. Bind a
    // restriction only to a possession clause, a noun phrase or a passive
    // availability predicate. A safety warning is not such a declaration.
    const declaration = statement.replace(identifier, ' ').trim();
    if (/^(?:do|never|please)\b/i.test(declaration) && !predicate.test(declaration)) return [];
    const status = declarationScope(statement, model);
    if (status === 'other' || operation(statement)) return [];
    // A prose mention alone is never affirmative evidence. Require an
    // exact subject followed by a possession predicate and a group noun.
    const verb = predicate.exec(clause);
    const head = verb ? clause.slice(0, verb.index).replace(identifier, '').trim() : '';
    const explicit =
      !elided &&
      status === 'included' &&
      verb &&
      owner &&
      /^(?:(?:only|model|the|and|or|variant)\b|[\s,/&:])*$/i.test(head) &&
      contact.test(clause.slice(verb.index + verb[0].length)) &&
      terms(clause.slice(verb.index + verb[0].length)).every(
        (w) =>
          subjects([w]).length ||
          /^(?:a|the|and|dc|ac|input|output|terminals?|ports?|connectors?|block)$/.test(w),
      );
    if (!standalone && !explicit && status !== 'excluded' && status !== 'uncertain') return [];
    return selected.map((group) => {
      const contradictory = words.some((w) =>
        [
          'ac',
          'bidirectional',
          ...(group.direction === 'input' ? ['out', 'output'] : ['in', 'input']),
        ].includes(w),
      );
      const conflict =
        status === 'excluded'
          ? 'The publication excludes this model from the terminal declaration.'
          : status === 'uncertain'
            ? 'The group has a conditional or variant restriction.'
            : (selected.length > 1 && !enumerated) || contradictory
              ? 'The declared domain, direction or connected subject conflicts with this charging function.'
              : words.includes('positive') || words.includes('negative')
                ? 'A single polarity is not the entire terminal group.'
                : undefined;
      return { group, evidence: [line], conflict };
    });
  });
}
function instruction(lines: InterfacePassage[], i: number): Identified[] {
  const line = lines[i]!,
    heading = lines[i - 1];
  if (!heading || page(heading) !== page(line)) return [];
  const body =
    /^\s*(?:connect|attach)\s+(?:the\s+)?([\w -]+?)\s+to\s+(?:the\s+)?([\w]+)\s*\+\s*(?:and|&|\/)\s*([\w]+)\s*[-−]\s+(?:terminals?|connectors?)\b[.]?(?:\s|$)/i.exec(
      line.text,
    );
  if (!body) return [];
  const target = terms(body[1]!);
  const recognized = subjects(target);
  const section = terms(heading.text);
  const owners = subjects(section);
  if (
    recognized.length !== 1 ||
    owners.length !== 1 ||
    recognized[0] !== owners[0] ||
    !target.every((t) => subjects([t]).length) ||
    !section.some((w) => ['connecting', 'connect', 'connection', 'connections'].includes(w)) ||
    !section.every(
      (w) =>
        subjects([w]).length ||
        ['the', 'a', 'to', 'connecting', 'connect', 'connection', 'connections'].includes(w),
    )
  )
    return [];
  return [
    {
      group: owners[0]!,
      evidence: [line, heading],
      name: body[2]!.toUpperCase(),
      conflict:
        body[2]!.toUpperCase() === body[3]!.toUpperCase()
          ? undefined
          : 'Positive and negative terminal designators disagree.',
    },
  ];
}

export function controllerTerminalScope(lines: InterfacePassage[], model?: string) {
  const headings = lines.filter(controllerHeading);
  const heading = headings[0];
  if (!heading) return;
  const cover = lines.filter((l) => page(l) === page(heading));
  const listed = cover.some((l) => normalizedTitle(l.text) === 'for models');
  const ownership: InterfacePassage[] = [];
  if (listed) {
    const identity = cover.filter((l) => l.text.trim().replace(/:$/, '') === model);
    const common = cover.find((l) => /\ball models\b/i.test(l.text));
    if (identity.length !== 1 || !common) return;
    ownership.push(identity[0]!, common);
  }
  const holds: InterfaceHold[] = [];
  const candidates: Identified[] = [];
  const restricted = lines.filter(
    (l) =>
      /(?:\b(?:models?|variants?)\b.*\bonly\b|\b(?:only for|except for|for (?:models?|variants?))\b|^(?:model|variant)\s*:?\s+\S+|^\s*[\w-]*\d[\w-]* only$)/i.test(
        l.text,
      ) &&
      !/\b(?:terminals?|connectors?|ports?)\b/i.test(l.text) &&
      !(listed && page(l) === page(heading) && normalizedTitle(l.text) === 'for models'),
  );
  for (const [i, line] of lines.entries()) {
    if (!page(line)) continue;
    const labels = [...terminalLabels(line, model), ...instruction(lines, i)];
    if (!labels.length) continue;
    const section = lines
      .slice(0, i)
      .reverse()
      .find((l) => page(l) === page(line) && restricted.includes(l));
    // A single unscoped figure may have a trailing applicability caption.
    // With multiple headings, only the nearest preceding section owns a label.
    const local = restricted.filter((l) => page(l) === page(line));
    const caption = section ?? (local.length === 1 ? local[0] : undefined);
    const restriction =
      caption && declarationScope(caption.text, model) !== 'included' ? caption : undefined;
    if (restriction) {
      holds.push({
        reason: 'A model-specific diagram needs a separate applicability decision.',
        evidence: [line, restriction],
      });
      continue;
    }
    if (caption) for (const label of labels) label.evidence.push(caption);
    candidates.push(...labels);
  }
  const terminals = groups.flatMap((group) => {
    const entries = candidates.filter((c) => c.group === group);
    if (!entries.length) return [];
    const evidence = entries.flatMap((e) => e.evidence);
    const conflict = entries.find((e) => e.conflict);
    if (conflict) {
      holds.push({
        reason:
          group.label +
          ' — ' +
          (entries.some((e) => !e.conflict) ? 'Competing terminal evidence. ' : '') +
          conflict.conflict,
        evidence,
      });
      return [];
    }
    const names = new Set(entries.flatMap((e) => (e.name ? [e.name] : [])));
    const collision = candidates.filter((c) => c.group !== group && c.name && names.has(c.name));
    if (names.size > 1 || collision.length) {
      holds.push({
        reason: 'The named terminals do not identify one distinct physical group.',
        evidence: [...evidence, ...collision.flatMap((e) => e.evidence)],
      });
      return [];
    }
    return [{ id: group.id, label: group.label, direction: group.direction, evidence }];
  });
  return { heading, ownership, terminals, holds };
}
