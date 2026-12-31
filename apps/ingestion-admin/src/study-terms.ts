// Decimal digits are authority, not a floating-point suggestion. Reject
// extra precision rather than silently rounding a permission upward.
export function allowance(raw: string, ceiling: number) {
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  const n = Number(whole + frac.padEnd(6, '0'));
  return Number.isSafeInteger(n) && n >= 1 && n <= ceiling ? n : null;
}
export function dollars(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) return 'Unavailable';
  const s = String(n).padStart(7, '0');
  return '$' + s.slice(0, -6) + '.' + s.slice(-6, -4) + s.slice(-4).replace(/0+$/, '');
}
// Evaluate all offsets on either side of a local transition, including
// half-hour shifts. Neither a spring gap nor a repeated hour is consent.
export function wallTime(s: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(s)) return null;
  const t = Date.parse(s + 'Z');
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 16) !== s.slice(0, 16)) return null;
  const offsets = new Set([-36, 0, 36].map((h) => new Date(t + h * 3600000).getTimezoneOffset()));
  const matches = [...offsets]
    .map((o) => t + o * 60000)
    .filter((u) => u - new Date(u).getTimezoneOffset() * 60000 === t);
  return matches.length === 1 ? matches[0] : null;
}
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// datetime-local uses the machine's wall clock. Subtract the offset at
// the selected instant, which may differ from today's daylight offset.
export function localMinute(instant: number) {
  const date = new Date(instant);
  return new Date(instant - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// A prefilled minute is a display of an existing bound. Reopening the
// screen or editing only money must not change the exact plan or saved
// instant. An explicit edit means the beginning of that minute. A blank
// edit never falls back to broader permission.
export function runLimits(
  cap: number,
  original: number,
  expires: number,
  amount?: string,
  until?: string,
) {
  const amountText = amount ?? dollars(original).slice(1);
  const timeText = until ?? localMinute(expires);
  const requested = allowance(amountText, cap);
  const end = until === undefined ? expires : until.length === 16 ? wallTime(until) : null;
  return { amountText, timeText, requested, end };
}

export function minuteLabel(t: number) {
  return new Date(t).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}
export function deadline(t: number, now = Date.now()) {
  const minutes = Math.ceil((t - now) / 60000);
  return (
    new Date(t).toLocaleString(undefined, { timeZoneName: 'short' }) +
    ' · ' +
    zone() +
    ' · ' +
    (minutes <= 0 ? 'expired' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min left') +
    ' (' +
    new Date(t).toISOString() +
    ')'
  );
}
