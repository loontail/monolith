// Numbers as the chat shows them: durations, token counts, cost.

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '';
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s % 60);
  if (m < 60) return rest ? `${m}m ${rest}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/u, '')}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/u, '')}M`;
}

/** An API-equivalent estimate (brief 8.6): never presented as what a subscription bills. */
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

/**
 * A moment that may be on another day: "20:15" today, "Fri 20:15" up to six days away, else
 * "24 Dec" (docs/design/redesign/agents-inbox.md 2.0; the UI is English, ui-v2 R12).
 */
export function formatMoment(ts: number, now = Date.now()): string {
  const days = Math.abs(dayOf(ts) - dayOf(now));
  const text = (options: Intl.DateTimeFormatOptions) =>
    new Date(ts).toLocaleString('en-GB', options).replace(',', '');
  if (days === 0) return text(TIME);
  return days <= 6 ? text({ weekday: 'short', ...TIME }) : text({ day: 'numeric', month: 'short' });
}
