/** These prompts index the retained text for a reviewer. A match supplies no
 * model identity, qualifier ownership, engineering interpretation or approval.
 * Read individual source text and cells. Serialized parser structures and a
 * flattened table are duplicate representations with no single claim boundary.
 */
export function sourceReviewQuestions(kind: string, text: string): string[] {
  if (!['paragraph', 'list_item', 'text_block', 'heading', 'header', 'data'].includes(kind))
    return [];
  const questions: string[] = [];
  if (/\b(?:chemistr\w*|LiFePO4|lead[ -]acid|AGM|NiCd)\b/i.test(text))
    questions.push(
      'Does this identify the product’s own chemistry or constrain which battery it can charge? Which profiles or settings apply?',
    );
  if (/\b(?:intermittent|duty cycle|runtime|recovery interval|continuous duty)\b/i.test(text))
    questions.push(
      'What on-time, repetition or recovery does this edition allow, and for which load and operating conditions?',
    );
  if (
    /\b(?:clipp\w*|nominal (?:max(?:imum)?\.?\s+)?(?:operating|output) power|input power can exceed)\b/i.test(
      text,
    )
  )
    questions.push(
      'Which battery class and port own this power reference, and which separate input limits still apply during clipping?',
    );
  if (
    (/\b(?:input|output|supply|operating)\b/i.test(text) &&
      /\b(?:voltage|frequency|power factor)\b/i.test(text)) ||
    /\b(?:VAC|VDC|Hz)\s*±/i.test(text)
  )
    questions.push(
      'Which model, port and active mode does this rating cover? Do the heading, footnotes or another applicable statement change its scope?',
    );
  if (
    /\b(?:maximum|continuous|rated|peak)\s+(?:(?:ac|dc)\s+)?(?:output|input)\s+current\b/i.test(
      text,
    )
  )
    questions.push(
      'Which model, port and mode own this current rating? Is it a ceiling, a continuous rating or a timed rating, and which reference conditions apply?',
    );
  if (
    /\b(?:operating (?:ambient )?temperature range|ambient (?:operating )?temperature|rated for operation at temperatures)\b/i.test(
      text,
    )
  )
    questions.push(
      'Does this specify an operating interval, a full-rating limit or a test reference? Which rows, measurement point and modes does it cover?',
    );
  if (/\b(?:capacity|amp[- ]hours?|energy capacity|reserve capacity)\b/i.test(text))
    questions.push(
      'Which model, test rate and temperature own this capacity? Is it nominal or measured at a stated discharge rate?',
    );
  if (/\b(?:pmax|vmp|voc|isc|imp|STC|NMOT)\b/i.test(text))
    questions.push(
      'Which model column and reference condition own this PV value? Which footnotes and separate absolute limits apply?',
    );
  if (
    /\b(?:interrupt(?:ing|ion)|breaking capacity|short[- ]circuit|fault current|time[- ]current)\b/i.test(
      text,
    )
  )
    questions.push(
      'Is this a fault interruption rating, a protection behavior, or an operating limit? Which voltage, current basis and installation apply?',
    );
  if (/\b(?:shunt|load current|motor|power consumption|power assist|transfer switch)\b/i.test(text))
    questions.push(
      'Which interface and operating state own this value? What demand, measurement or installation evidence remains separate?',
    );
  return questions;
}
