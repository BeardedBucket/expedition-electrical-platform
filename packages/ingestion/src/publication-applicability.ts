import {
  applicability,
  mayOverlap,
  type Constraint,
  type Axis,
  type Applicability,
} from '@expedition/engineering-core';

// This grammar recovers negative scope only. Keep the complete citation at the
// caller. An unrecognized fragment cannot supply a positive operating premise.
type Reading = { axis: Axis; value: number; start: number; end: number };
const units: Record<string, [Axis, number]> = {
  v: ['battery_voltage_v', 1],
  volts: ['battery_voltage_v', 1],
  volt: ['battery_voltage_v', 1],
  mv: ['battery_voltage_v', 0.001],
  kv: ['battery_voltage_v', 1000],
  m: ['altitude_m', 1],
  meters: ['altitude_m', 1],
  metres: ['altitude_m', 1],
  km: ['altitude_m', 1000],
  ft: ['altitude_m', 0.3048],
  feet: ['altitude_m', 0.3048],
  s: ['duration_s', 1],
  sec: ['duration_s', 1],
  seconds: ['duration_s', 1],
  second: ['duration_s', 1],
  min: ['duration_s', 60],
  minutes: ['duration_s', 60],
  h: ['duration_s', 3600],
  hours: ['duration_s', 3600],
  degc: ['ambient_temperature_c', 1],
  '°c': ['ambient_temperature_c', 1],
  '°f': ['ambient_temperature_c', 1],
  degf: ['ambient_temperature_c', 1],
};
const measured =
  /([+−-]?\d+(?:\.\d+)?)\s*(mV|kV|V|volts?|metres|meters|km|m|ft|feet|seconds?|sec|s|min|minutes|hours|h|deg[CF]|°[CF])\b/gi;
const voltage = 'battery_voltage_v';
function readings(text: string) {
  const found: Reading[] = [];
  for (const match of text.matchAll(measured)) {
    const unit = match[2]!.toLowerCase(),
      [axis, factor] = units[unit]!;
    const start = match.index!,
      end = start + match[0].length;
    // A hyphen between two endpoints is a separator, not a minus sign.
    const signed = match[1]!.replace('−', '-');
    const n = Number(start && /[\w.]/.test(text[start - 1]!) ? signed.replace(/^-/, '') : signed);
    const value = unit.endsWith('f') ? ((n - 32) * 5) / 9 : n * factor;
    found.push({ axis, value, start, end });
  }
  return found;
}
function lowerBound(word: string): Constraint['op'] | undefined {
  if (/^(?:above|over|beyond|after|greater than|more than|>)$/i.test(word)) return 'gt';
  if (/^(?:from|at least|starting at|>=|≥)$/i.test(word)) return 'ge';
  if (/^(?:below|under|before|less than|<)$/i.test(word)) return 'lt';
  if (/^(?:up to|at most|through|<=|≤)$/i.test(word)) return 'le';
}
function comparison(prefix: string) {
  const word =
    /(?:\b(?:above|over|beyond|after|greater than|more than|from|at least|starting at|below|under|before|less than|up to|at most|through)|[<>]=?|[≤≥])\s*$/i
      .exec(prefix)?.[0]
      .trim();
  return word && lowerBound(word);
}
const set = (axis: Axis, values: (number | string)[], exclude = false): Constraint => ({
  axis,
  op: exclude ? 'except' : 'in',
  values,
});
function designationRole(before: string, after: string) {
  if (
    /\bnominal battery(?: voltage)?\s*[:=]?\s*$/i.test(before) ||
    /^\s*(?:battery\s+)?class(?:es)?\b/i.test(after)
  )
    return 'nominal';
  if (
    /\b(?:input|array|pv|terminal|measured|output|mains|bus|open.circuit)(?:\s+voltage)?\s*[:=]?\s*$/i.test(
      before,
    ) ||
    /^\s*(?:array|input|pv|terminal|measured|bus|output voltage|open.circuit|mains)\b/i.test(after)
  )
    return 'other';
  return 'implicit';
}
function branch(text: string, unresolved: string[]) {
  const tests: Constraint[] = [];
  const terms = readings(text);
  const include: number[] = [],
    exclude: number[] = [];
  let excluded = false,
    other = false,
    invalid = false;
  const isExclusion = (s: string) => /\b(?:except|excluding|other than|but not|not for)\b/i.test(s);
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i]!,
      { axis, value } = t;
    const prefix = text.slice(i ? terms[i - 1]!.end : 0, t.start),
      suffix = text.slice(t.end, t.end + 48);
    if (!Number.isFinite(value) || (axis === voltage && value <= 0)) {
      unresolved.push('invalid ' + axis);
      if (axis === voltage) invalid = true;
      continue;
    }
    if (axis === voltage) {
      if (designationRole(prefix, suffix) === 'other') {
        other = true;
        continue;
      }
      excluded ||= isExclusion(prefix);
      // A list may carry a single printed unit on its last operand.
      const shared =
        /(?:^|\b(?:for|classes|battery|except|excluding)\s+)((?:\d+(?:\.\d+)?\s*(?:,|\/|and\b|or\b)\s*)+)$/i.exec(
          prefix,
        );
      if (shared) {
        const scale = value / Number(text.slice(t.start, t.end).match(/\d+(?:\.\d+)?/)?.[0]);
        for (const part of shared[1]!.match(/\d+(?:\.\d+)?/g) ?? [])
          (excluded ? exclude : include).push(Number(part) * scale);
      }
    }
    const next = terms[i + 1];
    if (
      next?.axis === axis &&
      /^\s*(?:through|to|[-–—]|until)\s*$/i.test(text.slice(t.end, next.start))
    ) {
      // A bare operating-voltage span is not a nominal-class designation.
      if (
        (axis === voltage && !/\bclass(?:es)?\b/i.test(text)) ||
        excluded ||
        next.value < value ||
        !Number.isFinite(next.value)
      ) {
        unresolved.push('ambiguous interval ' + axis);
        if (axis === voltage) invalid = true;
      } else {
        tests.push(
          { axis, op: /\bexclusive\b/i.test(text) ? 'gt' : 'ge', value },
          { axis, op: /\b(?:exclusive|until)\b/i.test(text) ? 'lt' : 'le', value: next.value },
        );
      }
      i++;
      continue;
    }
    const op = comparison(prefix);
    if (op && op !== 'in' && op !== 'except') {
      if (excluded) {
        unresolved.push('excluded bound');
        invalid = true;
      } else tests.push({ axis, op, value });
    } else if (axis === voltage) (excluded ? exclude : include).push(value);
    else if (/\bat\s*$/i.test(prefix)) tests.push(set(axis, [value]));
    else unresolved.push('unqualified ' + axis);
  }
  if (other && !include.length && !exclude.length) unresolved.push('voltage role');
  if (include.length) tests.push(set(voltage, include));
  if (exclude.length) tests.push(set(voltage, exclude, true));
  if (/\b(?:except|excluding)\s*(?:the\s+)?$/i.test(text)) {
    invalid = true;
    unresolved.push('incomplete exclusion');
  }
  for (const [axis, re] of [
    ['hardware_revision', /\bhardware(?:\s+(?:rev(?:ision)?\.?|version))?\s+([\w.-]+)/i],
    ['firmware_revision', /\bfirmware(?:\s+(?:rev(?:ision)?\.?|version))?\s+([\w.-]+)/i],
    ['part', /\b(?:part number|order code|variant)\s*[:=]?\s*([\w.-]+)/i],
  ] as const) {
    const m = re.exec(text);
    if (!m) continue;
    const id = m[1]!.replace(/\.$/, '');
    if (
      /\b(?:or|and|through|to|later|earlier|and above)\b|[/<>]/i.test(
        text
          .slice(m.index + m[0].length)
          .trim()
          .split(/[.,;]/)[0] ?? '',
      ) ||
      /^(?:only|unknown|above|below|all)$/i.test(id)
    )
      unresolved.push(axis);
    else tests.push(set(axis, [id], isExclusion(text.slice(0, m.index))));
  }
  // Unsupported list members must not become a smaller closed list.
  if (
    /\d\s*(?:mV|kV|V|volts?)\b\s*(?:and|or|,|\/)\s*(?:unknown|unspecified|other|additional|\?|\d+(?![\d.])\s+(?:and|or|rated|battery|class))/i.test(
      text,
    )
  ) {
    unresolved.push('incomplete list');
    invalid = true;
  }
  const modes = [...text.matchAll(/\b(solar|vehicle)\s+charg(?:e|ing)\b/gi)].map(
    (m) => m[1]!.toLowerCase() + '_charging',
  );
  if (modes.length && !/\b(?:solar|vehicle)\s+(?:and|or)\b/i.test(text))
    tests.push(set('mode', modes, isExclusion(text.split(/\b(?:solar|vehicle)\b/i)[0]!)));
  const duties = [...text.matchAll(/\b(continuous|peak|intermittent)\s+duty\b/gi)].map((m) =>
    m[1]!.toLowerCase(),
  );
  if (duties.length)
    tests.push(
      set('duty', duties, isExclusion(text.split(/\b(?:continuous|peak|intermittent)\b/i)[0]!)),
    );
  return invalid ? tests.filter((t) => t.axis !== voltage) : tests;
}
export function noticeScope(text: string): Applicability {
  const unresolved: string[] = [];
  // Expand a shared endpoint unit without treating a model suffix as an operand.
  text = text
    .replace(
      /(?<![\w.-])(\d+(?:\.\d+)?)\s*(through|to|[-–—])\s*(\d+(?:\.\d+)?)\s*(mV|kV|V|volts?|km|m|ft|s|min|deg[CF]|°[CF])\b/gi,
      '$1 $4 $2 $3 $4',
    )
    .replace(/(\d\s*(?:mV|kV|V|volts?|km|m|ft|s|min|deg[CF]|°[CF]))-(?=\d)/gi, '$1 to ');

  // 'or' joins predicates. Literal alternatives of one axis stay a set.
  const terms = text.split(/\s+or\s+/i);
  const groups =
    terms.length > 1 &&
    terms.some(
      (t) =>
        readings(t).some((r) => r.axis !== voltage) ||
        /\b(?:hardware|firmware|variant|duty|solar|vehicle)\b/i.test(t),
    ) &&
    !/\b(?:except|excluding|other than)\b/i.test(text)
      ? terms
      : [text];
  return applicability(
    groups.map((group) => {
      const tests = branch(group, unresolved);
      // Inconsistent limits cannot prove separation. Retain independent axes.
      const axes = new Set(tests.map((c) => c.axis));
      for (const axis of axes) {
        const domain = applicability([tests.filter((c) => c.axis === axis)]);
        if (!mayOverlap(domain, domain)) {
          unresolved.push('inconsistent ' + axis);
          axes.delete(axis);
        }
      }
      return tests.filter((c) => axes.has(c.axis));
    }),
    unresolved,
  );
}

export function scopedNotice(text: string) {
  const scope = noticeScope(text);
  const conditions = scope.any[0]!;
  const nominal = conditions.find((c) => c.axis === voltage && c.op === 'in');
  const value =
    nominal && 'values' in nominal && nominal.values.length === 1 && scope.any.length === 1
      ? nominal.values[0]
      : undefined;
  return { ...(typeof value === 'number' ? { nominal_v: value } : {}), scope };
}

// Split independent subjects and quantities, never a list of class values.
// A shared lead-in (e.g. mandatory bulletin) belongs to every dependent
// clause. An explicit sibling in one clause cannot suppress the next one.
export function noticeClauses(quote: string) {
  const result: { clause: string; sentence: string }[] = [];
  for (const sentence of quote.split(/(?<=[.!?])\s+|;\s*/)) {
    let start = 0;
    for (const split of sentence.matchAll(/\s+(?:and|or|but|while)\s+/gi)) {
      const left = sentence.slice(start, split.index),
        next = split.index! + split[0].length;
      if (
        /\b(?:power|current|row)\b/i.test(left) &&
        /\b(?:power|current|row)\b/i.test(sentence.slice(next))
      ) {
        result.push({ clause: left, sentence });
        start = next;
      }
    }
    if (sentence.slice(start).trim())
      result.push({ clause: sentence.slice(start).trim(), sentence });
  }
  return result;
}
export function noticeQuantity(text: string) {
  const load = /\b(?:discharge|discharging|load|accessor(?:y|ies))\b/i.test(text);
  const charging = /\bcharg(?:e|ing)\b/i.test(text);
  if (/\bpower\b|\d\s*(?:k?W|watts?)\b/i.test(text)) {
    // An input voltage can qualify output power. Only an input power
    // instruction is disjoint from the battery output.
    if (
      !charging &&
      (load || /\b(?:input|array|pv)\s+(?:rated\s+)?(?:power|limit|cap)\b/i.test(text))
    )
      return;
    return 'charge_power_limit';
  }
  if (load && /\bcurrent\b/i.test(text)) return 'rated_discharge_current';
  if (
    /\b(?:charg(?:e|ing)\s+(?:output\s+)?(?:current|row)|current\s+(?:when\s+)?charging)\b/i.test(
      text,
    )
  )
    return 'rated_charge_current';
}

export function ownsNotice(text: string, model: string, documentMatches: boolean) {
  const exact = (s: string) =>
    s.startsWith(model) && /^(?:$|[\s:,;]|\.(?:\s|$))/.test(s.slice(model.length));
  if (text.split(/\b(?:model|for)\s+/i).some(exact)) return true;
  // A whole hyphenated sibling designation is evidence against inheriting
  // the document subject. A bulletin identifier alone is not a model.
  const names = text.match(/\b[A-Za-z]+[\w]*-\w+\d\w*\b/g) ?? [];
  const stem = model.split('-')[0]!;
  if (
    names.some(
      (name) => name !== model && (name.startsWith(stem + '-') || text.includes('for ' + name)),
    )
  )
    return false;
  return documentMatches && !/\bmodel\s+\S+/i.test(text);
}
