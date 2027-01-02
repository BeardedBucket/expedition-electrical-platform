import contract from '../../../data/ingestion/observation-contract.json' with { type: 'json' };

// A task selects an envelope, never a catalogue of desired answers. Research
// keeps compact tuples and discovery keeps page/asset citations. Both are
// proposals. Only software can bind sites to an original or authorize use.
export const observationVersion = contract.version;
export const observationKinds: readonly string[] = contract.kinds;
export const observationCategories = Object.keys(contract.forms.checks);
export const measurementFields = Object.keys(contract.forms.measurement);
export const measurementScopes = contract.forms.measurement.scope.enum;
type Version = 'source-observations.v2' | 'source-observations.v3';
export function observationInstructions(
  task: 'research' | 'publication' | 'excerpt' | 'evidence' | 'benchmark',
  version: Version = 'source-observations.v3',
) {
  const current = version === contract.version;
  if (!current && version !== 'source-observations.v2') throw Error('Unknown observation contract');
  const labels = ['roles', 'comparisons', 'domains', 'directions', 'basis'] as const;
  const vocabulary = labels
    .filter((key) => task === 'benchmark' || (current && task === 'publication') || key !== 'roles')
    .map((key) => {
      const table = contract[key];
      return key + ' ' + (Array.isArray(table) ? table : Object.keys(table)).join(', ');
    });
  const profile =
    task === 'research' ? [contract.research, 'Kinds ' + contract.kinds.join(', ')] : [];
  return [
    version,
    ...contract.instructions,
    ...(current ? [...contract.language, contract.reading[task]] : []),
    contract.tasks[task],
    ...profile,
    'Preferred labels when applicable. ' + vocabulary.join(' | '),
    ...(current
      ? ['Preferred concepts include ' + Object.keys(contract.quantities).join(', ')]
      : []),
    ...contract.examples,
  ].join('\n');
}

type Shape = string | Shape[] | { enum: string[] } | { anyOf: Shape[] };
type Enums = { properties: string[]; evidence: string[] };
type Profile = 'original' | 'challenge' | 'publication' | 'excerpt' | 'evidence' | 'report';
export function observationForm(
  profile: Profile,
  bindings?: Enums,
  version: Version = 'source-observations.v3',
) {
  if (version !== contract.version && version !== 'source-observations.v2')
    throw Error('Unknown observation contract');
  const forms: Record<string, Record<string, Shape>> = contract.forms;
  function compile(form: Shape): Record<string, unknown> {
    if (Array.isArray(form)) return { type: 'array', items: compile(form[0]) };
    if (typeof form !== 'string')
      return 'enum' in form
        ? { type: 'string', enum: [...form.enum] }
        : { anyOf: form.anyOf.map(compile) };
    if (form === 'pages') return { type: 'string', enum: Object.keys(contract.pages) };
    if (form === '$properties' || form === '$evidence') {
      const values = form === '$properties' ? bindings?.properties : bindings?.evidence;
      if (!values?.length) throw Error('Missing observation vocabulary');
      return { type: 'string', enum: [...values] };
    }
    if (Object.hasOwn(forms, form)) return object(form);
    if (!['string', 'integer', 'boolean', 'number', 'null'].includes(form))
      throw Error('Unknown observation shape');
    return { type: form };
  }
  function object(name: string) {
    const properties = Object.fromEntries(
      Object.entries(forms[name])
        // Only the publication envelope added a field. Preserve the exact
        // insertion order of each previously bound v2 schema on replay.
        .filter(
          ([k]) =>
            version !== 'source-observations.v2' || name !== 'statement' || k !== 'interpretation',
        )
        .map(([k, v]) => [k, compile(v)]),
    );
    return {
      type: 'object',
      required: Object.keys(properties),
      additionalProperties: false,
      properties,
    };
  }
  return object(profile);
}

// Canonical display labels only. Never apply spelling changes to an
// identifier, quotation, arbitrary prose or underlying engineering value.
export function canonicalEngineeringTerm(label: string) {
  const token = space(label).toLowerCase();
  for (const [canonical, variations] of Object.entries(contract.terminology))
    if (token === canonical || variations.includes(token)) return canonical;
  return label;
}

const space = (s: string) => s.replaceAll('−', '-').trim().replace(/\s+/gu, ' ');
const thermal = (s: string) => /\b(?:temp|temperature)\b/iu.test(s.replaceAll('_', ' '));

// SI prefixes are case sensitive. Preserve unrecognized units as supplied
// rather than expanding an isolated C without a thermal quantity.
export function observationUnit(raw: string, quantity = '') {
  const word = space(raw);
  if (word === 'C' && thermal(quantity)) return '°C';
  for (const [key, aliases] of Object.entries(contract.units))
    if (key === word || aliases.some((x) => x.toLowerCase() === word.toLowerCase())) return key;
  return word;
}

const quoted = (s: string) => s.replace(/[.*+?^{}$()|[\]\\]/gu, '\\$&');
function aliases(text: string, table: Record<string, string[]>) {
  const pairs = Object.entries(table).flatMap(([name, list]) =>
    list.map((word) => ({ name, word })),
  );
  for (const { name, word } of pairs.sort((a, b) => b.word.length - a.word.length))
    text = /\p{L}/u.test(word)
      ? text.replace(
          new RegExp('(?<![\\p{L}\\d_])' + quoted(word) + '(?![\\p{L}\\d_])', 'giu'),
          () => name,
        )
      : text.replaceAll(word, name);
  return text;
}

export function observationCondition(text: string) {
  let value = aliases(aliases(space(text), contract.comparisons), contract.units);
  if (!/\b(?:battery|charge|discharge|rate|capacity|C-rate)\b/iu.test(value))
    value = value.replace(/(?<=\d)\s*C(?![\w/-])/gu, ' °C');
  return value.replace(/(?<=\d)\s*(°[CF])\b/gu, ' $1');
}

const scalar = /^(<=|>=|≈|<|>|=)?\s*([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(.*)$/u;
const previousScalar = /^(<=|>=|≈|<|>|=)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(.*)$/u;
// A reader identifies a closed range. This checks the two signed magnitudes
// independently of the connector's language. An explicit mathematical
// inequality or a second symbol cannot disappear into the connector.
export function observationInterval(literal: string) {
  const numbers = [...literal.matchAll(/[+−-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)/gu)];
  if (numbers.length !== 2 || numbers[0]!.index !== 0) return;
  const [a, b] = numbers as [RegExpMatchArray, RegExpMatchArray];
  const join = literal.slice(a[0].length, b.index).trim();
  const suffix = literal.slice(b.index! + b[0].length).trim();
  if (!/^(?:\p{L}+|–|…|〜)$/u.test(join) || Object.hasOwn(contract.units, observationUnit(join)))
    return;
  const normalized = (s: string) => Number(s.replace('−', '-').replace(',', '.'));
  const min = normalized(a[0]),
    max = normalized(b[0]);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return;
  return { min, max, suffix };
}

export function observeScalar(
  literal: string,
  quantity: string,
  requested: string | undefined,
  headings: string[],
  primary: string[] = [],
  version: Version = 'source-observations.v3',
) {
  const previous = version === 'source-observations.v2';
  const range = !previous && thermal(quantity) ? observationInterval(literal) : undefined;
  const parsed = (previous ? previousScalar : scalar).exec(
    aliases(space(range ? String(range.min) + range.suffix : literal), contract.comparisons),
  );
  if (!parsed) return undefined;
  const [, op, value, printed] = parsed;
  const domain = /\b(AC|DC)$/u.exec(printed);
  const suffix = printed.slice(0, domain?.index).trim();
  const thermalSource = thermal(quantity) && [...headings, ...primary].some(thermal);
  const symbol = (raw: string) => observationUnit(raw, thermalSource ? quantity : '');
  const headingSymbols = new Set(
    headings.flatMap((text) => {
      if (/(?<!\w)\d+(?:\.\d+)?\s*[°%\w]/u.test(text)) return [];
      return (
        aliases(text, contract.units).match(/°\s*[CF]|[\p{L}\d-]+(?:[·³/][\p{L}\d-]+)*|%/gu) ?? []
      )
        .map(symbol)
        .filter((word) => Object.hasOwn(contract.units, word));
    }),
  );
  const attached = new Set(
    primary.flatMap((text) =>
      [
        ...text.matchAll(
          new RegExp(
            '(?<![\\d.,−+<>=-])' + quoted(literal) + '\\s*([°%\\p{L}][\\p{L}\\d·³/\\-]*)',
            'gu',
          ),
        ),
      ]
        .map((match) => symbol(match[1]))
        .filter((word) => Object.hasOwn(contract.units, word)),
    ),
  );
  // The reader may omit the normalized unit too. Do not infer one from
  // a quantity alone, a neighbouring circuit, a model or prevailing use.
  const words = quantity.toLowerCase().split(/[\s_]+/u);
  const compatible = (candidate: string) =>
    Object.entries(contract.dimensions).some(
      ([dimension, units]) => words.includes(dimension) && units.includes(candidate),
    );
  const context = [...headingSymbols];
  const scope = words.concat(headings.join(' ').toLowerCase().split(/\W+/u));
  const mixedScope =
    (scope.includes('input') && scope.includes('output')) ||
    (scope.includes('ac') && scope.includes('dc'));
  const inferred =
    !suffix && !requested && !mixedScope && context.length === 1 && compatible(context[0])
      ? context[0]
      : '';
  const unit = symbol(requested || suffix || inferred);
  // Only an explicit unit in the cell or a cited governing heading may
  // settle it. A unit in a nearby numerical observation is not a heading.
  const issue =
    !previous &&
    suffix &&
    headingSymbols.size &&
    (headingSymbols.size > 1 || !headingSymbols.has(unit))
      ? 'conflicting unit headings'
      : suffix && symbol(suffix) !== unit
        ? 'unit differs from literal'
        : !suffix && !attached.size && mixedScope
          ? 'conflicting heading scope'
          : !suffix && attached.size && (attached.size > 1 || !attached.has(unit))
            ? 'unit differs from literal'
            : !suffix && !attached.size && headingSymbols.size > 1
              ? 'conflicting unit headings'
              : unit && !suffix && !attached.size && !headingSymbols.has(unit)
                ? 'missing unit heading'
                : !Object.hasOwn(contract.units, unit)
                  ? 'unit unknown or unsupported'
                  : '';
  return {
    literal,
    value: range ? range.min + '–' + range.max : value.replace(',', '.'),
    comparator: op ?? '=',
    unit: suffix ? symbol(suffix) : unit,
    domain: domain?.[1].toLowerCase() ?? '',
    issue,
  };
}
