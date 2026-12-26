import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { DocumentBlock, QualifiedFactEvidence } from './production-contracts.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';

// A compact specification is one flat, complete identity/function block.
// Do not mine fragments out of a family schedule. Unknown continuations,
// competing statements and footnotes need a different scope proof.
export function compactSpecification(
  blocks: readonly DocumentBlock[],
  model: string,
  order?: string,
) {
  if (order && order !== model) return;
  const visible = blocks.filter((b) => b.content?.trim() && b.locator.path);
  const [id, title, ...body] = visible;
  if (
    !id ||
    !title ||
    id.kind !== 'heading' ||
    id.heading_level !== 1 ||
    id.content?.trim() !== model ||
    title.kind !== 'heading' ||
    title.heading_level !== 2 ||
    !title.content
  )
    return;
  const root = id.locator.path!.split('/h1[')[0];
  if (
    !root ||
    !root.endsWith('/main[1]') ||
    !title.locator.path?.startsWith(root + '/h2[') ||
    !body.every((b) => b.kind === 'paragraph' && b.locator.path?.startsWith(root + '/p['))
  )
    return;
  const roles: Record<string, ProductInterfaceScope['role']> = {
    'dc storage battery': 'battery',
    'dc-dc converter': 'dc_dc_converter',
    'single circuit on/off dc switch': 'disconnect',
    'circuit breaker': 'breaker',
    fuse: 'fuse',
    'fuse holder': 'fuse_holder',
  };
  const name = title.content.trim().toLowerCase();
  if (!Object.hasOwn(roles, name)) return;
  const role = roles[name]!;
  const protection = ['breaker', 'fuse', 'fuse_holder'].includes(role);
  const evidence = [title, id].map((b) => ({ locator: b.locator.path!, text: b.content! }));
  type Statement = {
    literal: string;
    locator: string;
    evidence: QualifiedFactEvidence[];
    meaning: ConsumerMeaning;
    question: string;
  };
  const statements: Statement[] = [];
  function add(
    b: DocumentBlock,
    quantity: string,
    value: ConsumerMeaning['value'],
    unit: string,
    basis: ConsumerMeaning['basis'],
    domain: ConsumerMeaning['domain'] = 'none',
    direction: ConsumerMeaning['direction'] = 'none',
    mode = 'all',
  ) {
    const meaning: ConsumerMeaning = {
      quantity,
      target: (protection ? 'protection.' : 'electrical.') + quantity,
      value,
      unit,
      basis,
      domain,
      direction,
      mode,
      conditions: basis === 'continuous' ? [{ key: 'duty', value: basis, unit: 'text' }] : [],
      ...(role === 'dc_dc_converter' && basis !== 'nominal'
        ? {
            review:
              basis === 'rated'
                ? ('converter_plate' as const)
                : direction === 'input'
                  ? ('converter_window' as const)
                  : ('converter_adjustment' as const),
            use: 'reference' as const,
          }
        : {}),
      ...(protection
        ? { review: 'protection_marking' as const, use: 'reference' as const }
        : quantity === 'max_contact_voltage'
          ? { review: 'switch_voltage' as const }
          : {}),
    };
    statements.push({
      literal: b.content!,
      locator: b.locator.path!,
      meaning,
      question: protection
        ? 'Confirm the stated device marking for this order code only. Application, interruption and installed contact assignments are separate.'
        : 'Confirm the stated ' +
          basis +
          ' ' +
          quantity.replaceAll('_', ' ') +
          ' on this exact ' +
          title!.content +
          '. No fitted observation follows.',
      evidence: [id!, title!, b].map((v, i) => ({
        role: i === 0 ? 'subject' : i === 1 ? 'label' : 'value',
        locator: v.locator,
        text: v.content!,
      })),
    });
  }
  if (protection) add(title, 'device_function', role, 'text', 'descriptive');
  for (const b of body) {
    const parts = /^([^:]+):\s*(.+)$/i.exec(b.content!.trim());
    if (!parts) return;
    const k = parts[1]!.trim().toLowerCase(),
      v = parts[2]!.trim();
    const scalar = /^(\d+(?:\.\d+)?)\s*(VDC|A|Ah|W)$/i.exec(v);
    const n = Number(scalar?.[1]),
      u = scalar?.[2]?.toLowerCase();
    if (scalar && (!Number.isFinite(n) || n <= 0)) return;
    const range = /^(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s*VDC$/i.exec(v);
    if (
      role === 'battery' &&
      k === 'operating voltage' &&
      range &&
      +range[1]! > 0 &&
      +range[2]! > +range[1]! &&
      Number.isFinite(+range[2]!)
    )
      add(
        b,
        'operating_voltage_range',
        { min: +range[1]!, max: +range[2]! },
        'V',
        'operating',
        'dc',
        'bidirectional',
      );
    else if (role === 'battery' && k === 'nominal voltage' && u === 'vdc')
      add(b, 'nominal_voltage', n, 'V', 'nominal', 'dc', 'bidirectional');
    else if (role === 'battery' && k === 'nominal capacity' && u === 'ah')
      add(b, 'capacity', n, 'Ah', 'nominal', 'dc');
    else if (role === 'battery' && k === 'continuous discharge current' && u === 'a')
      add(b, 'discharge_current', n, 'A', 'continuous', 'dc', 'output', 'discharge');
    else if (role === 'disconnect' && k === 'maximum contact voltage' && u === 'vdc')
      add(b, 'max_contact_voltage', n, 'V', 'absolute', 'dc', 'bidirectional');
    else if (role === 'dc_dc_converter' && k === 'nominal output voltage' && u === 'vdc')
      add(b, 'output_voltage_nominal', n, 'V', 'nominal', 'dc', 'output', 'dc_conversion');
    else if (
      role === 'dc_dc_converter' &&
      ((k === 'rated output power' && u === 'w') || (k === 'rated output current' && u === 'a'))
    )
      add(
        b,
        u === 'w' ? 'output_power' : 'output_current',
        n,
        u === 'w' ? 'W' : 'A',
        'rated',
        'dc',
        'output',
        'dc_conversion',
      );
    else if (
      role === 'dc_dc_converter' &&
      (k === 'input voltage range' || k === 'adjustable output range') &&
      range &&
      +range[1]! > 0 &&
      +range[2]! > +range[1]! &&
      Number.isFinite(+range[2]!)
    )
      add(
        b,
        k.startsWith('input') ? 'input_voltage_range' : 'output_voltage_range',
        { min: +range[1]!, max: +range[2]! },
        'V',
        'operating',
        'dc',
        k.startsWith('input') ? 'input' : 'output',
        'dc_conversion',
      );
    else if (protection && k === 'voltage rating' && u === 'vdc')
      add(b, 'voltage_rating', n, 'V', 'nominal', 'dc');
    else if (protection && k === 'nominal current' && u === 'a')
      add(b, 'nominal_current', n, 'A', 'nominal');
    else if (
      ((role === 'breaker' && /^(?:dc )?protected poles$/.test(k)) ||
        (role === 'fuse_holder' && k === 'occupied poles')) &&
      /^[1-9]\d*$/.test(v) &&
      Number.isSafeInteger(+v)
    )
      add(
        b,
        k.replace(/^dc /, '').replace(' ', '_'),
        +v,
        'count',
        'descriptive',
        k.startsWith('dc ') ? 'dc' : 'none',
      );
    else if (
      ((role === 'fuse' && k === 'fuse class') ||
        (role === 'fuse_holder' && k === 'holder geometry')) &&
      /^Class [A-Z]{1,3}$/i.test(v)
    )
      add(b, k.replace(' ', '_'), v, 'text', 'descriptive');
    else if (
      ((role === 'fuse' && k === 'fuse series') ||
        (role === 'fuse_holder' && k === 'recommended fuse series')) &&
      /^[A-Z][A-Z0-9-]*$/.test(v)
    )
      add(b, k.replaceAll(' ', '_'), v, 'text', 'descriptive');
    else return;
  }
  if (new Set(statements.map((s) => s.meaning.quantity)).size !== statements.length) return;
  return { role, evidence, statements, protection };
}
