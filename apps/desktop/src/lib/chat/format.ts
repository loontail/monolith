// Numbers as the chat shows them: durations, token counts, cost.

/**
 * How long a step or a turn took, in whole seconds: "8s", "42s", "1m 34s", "1h 2m"; '' under half a
 * second, which says nothing. Never a clock: "0:13" is a time since the turn began (formatSpan).
 */
export function formatTook(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 500) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) return rest ? `${m}m ${rest}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/u, '')}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/u, '')}M`;
}

/** An API-equivalent estimate: never presented as what a subscription bills. */
export function formatCost(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd)) return '';
  if (usd === 0) return '$0';
  if (usd < 0.01) return '<$0.01';
  return usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd)}`;
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Local midnight of `ts`, as a day's number (the length of a day does not matter). */
const dayOf = (ts: number): number => {
  const d = new Date(ts);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
};
const TIME = { hour: '2-digit', minute: '2-digit' } as const;

const time = (ts: number): string => new Date(ts).toLocaleTimeString('en-GB', TIME);
/** "Dec 24" */
const date = (ts: number): string =>
  new Date(ts).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

/**
 * A moment that may be on another day: "20:15" today, "Fri 20:15" up to six days away, else
 * "Dec 24" (the UI is English).
 */
export function formatMoment(ts: number, now = Date.now()): string {
  const days = Math.abs(dayOf(ts) - dayOf(now));
  if (days === 0) return time(ts);
  if (days > 6) return date(ts);
  return `${new Date(ts).toLocaleDateString('en-GB', { weekday: 'short' })} ${time(ts)}`;
}

/** When something happened: "19:42" today, else "Dec 23, 19:42". */
export function formatStamp(ts: number, now = Date.now()): string {
  return dayOf(ts) === dayOf(now) ? time(ts) : `${date(ts)}, ${time(ts)}`;
}

/** A date and its time: "Nov 26, 19:30", with the year when it is another: "Dec 23, 2025, 19:42". */
export function formatDateTime(ts: number, now = Date.now()): string {
  const year = new Date(ts).getFullYear();
  const day = year === new Date(now).getFullYear() ? date(ts) : `${date(ts)}, ${year}`;
  return `${day}, ${time(ts)}`;
}

/** How long something took, as a clock: "0:14", "1:02", "1:00:05". */
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60);
  return m < 60 ? `${m}:${s}` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}`;
}
