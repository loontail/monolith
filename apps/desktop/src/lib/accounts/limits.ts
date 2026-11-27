// An account's plan limits as the UI shows them (docs/design/redesign/accounts-settings.md 2.5,
// 2.10): one state for the chip, the menus and New chat, and the rows of Settings. Pure. Limits only
// inform: nothing here picks, sorts, hides or suggests an account (hard constraint 5). The core's
// limit watch (limits.rs, `blocked_until`) has the same table of cases.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { AccountLimits, PlanWindow } from '$lib/runtime/types';
import { clock, date, nearness, weekday } from './when';

export type LimitState =
  | { kind: 'unknown' }
  | { kind: 'ok' }
  /** The fullest window is over 80 %: what is left of it. */
  | { kind: 'low'; left: number; resetsAt: number | null }
  /** Nothing more until then; null: no time is known. */
  | { kind: 'reached'; until: number | null };

/** From here on a window is worth a word, %. */
export const LOW = 80;
/** Figures this old are said to be, ms. */
export const OLD_MS = 6 * 60 * 60 * 1000;

const MODEL_WINDOWS: ReadonlySet<string> = new Set(['seven_day_opus', 'seven_day_sonnet', 'model_scoped']);
/** What other programs use of the account: no chat waits for it. */
const APPS_WINDOW = 'seven_day_oauth_apps';
const isExtra = (w: PlanWindow): boolean => w.window.startsWith('overage');

/** A window of the whole account: neither a model's own, nor extra usage, nor other programs'. */
const isGeneral = (w: PlanWindow): boolean =>
  !isExtra(w) && !MODEL_WINDOWS.has(w.window) && w.window !== APPS_WINDOW;

/** The window has reset since it was reported: its figure says nothing any more. */
export const isPast = (w: PlanWindow, now: number): boolean => w.resetsAt !== null && w.resetsAt <= now;

/** The CLI refuses: it said so, or an answer without a status says that all is used. */
export const refuses = (w: PlanWindow): boolean =>
  w.status === null ? w.usedPercent !== null && w.usedPercent >= 100 : w.status === 'rejected';

/** What an account's limits come to at `now`. */
export function limitState(limits: AccountLimits | null, now: number): LimitState {
  if (!limits) return { kind: 'unknown' };
  const live = limits.windows.filter((w) => isGeneral(w) && !isPast(w, now));
  const reached = limits.usingExtra ? [] : live.filter(refuses);
  if (reached.length > 0) {
    const ends = reached.map((w) => w.resetsAt).filter((at) => at !== null);
    return { kind: 'reached', until: ends.length < reached.length ? null : Math.max(...ends) };
  }
  // Where a window is used up, extra usage goes on: it is neither low nor reached.
  const counted = live.filter((w) => w.usedPercent !== null && !(limits.usingExtra && w.usedPercent >= 100));
  const fullest = counted.sort((a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0))[0];
  const used = fullest?.usedPercent ?? 0;
  if (fullest && used > LOW)
    return { kind: 'low', left: Math.max(1, Math.floor(100 - used)), resetsAt: fullest.resetsAt };
  return { kind: live.some((w) => w.usedPercent !== null || w.status !== null) ? 'ok' : 'unknown' };
}

type Translate = (key: MessageKey, params?: Params) => string;

/** "Limit until 21:00", "9% left"; null: nothing to say. */
export function limitText(state: LimitState, now: number, t: Translate): string | null {
  if (state.kind === 'low') return t('limit.left', { percent: state.left });
  if (state.kind !== 'reached') return null;
  const until = state.until;
  if (until === null) return t('limit.reached');
  const near = nearness(until, now);
  if (near === 'today') return t('limit.until', { time: clock(until) });
  if (near === 'week') return t('limit.until', { time: `${weekday(until, 'short')} ${clock(until)}` });
  return t('limit.until', { time: date(until, now) });
}

// ---- The rows of Settings ----

export interface WindowRow {
  id: string;
  label: string;
  /** Null: no figure, the bar is empty. */
  percent: number | null;
  value: string;
  detail: string | null;
}

/** The order windows are listed in; others come after, extra usage last. */
const ORDER = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'model_scoped'];

function rank(w: PlanWindow): number {
  if (isExtra(w)) return ORDER.length + 1;
  const at = ORDER.indexOf(w.window);
  return at < 0 ? ORDER.length : at;
}

function windowName(w: PlanWindow, t: Translate): string {
  switch (w.window) {
    case 'five_hour':
      return t('limit.window.fiveHours');
    case 'seven_day':
      return t('limit.window.week');
    case 'seven_day_opus':
      return t('limit.window.weekOf', { name: 'Opus' });
    case 'seven_day_sonnet':
      return t('limit.window.weekOf', { name: 'Sonnet' });
    case 'model_scoped':
      return t('limit.window.weekOf', { name: w.label ?? '?' });
    case APPS_WINDOW:
      return t('limit.window.weekApps');
    default: {
      if (isExtra(w)) return t('limit.window.extra');
      const words = w.window.replace(/_/gu, ' ').trim();
      return words.charAt(0).toUpperCase() + words.slice(1);
    }
  }
}

/** A moment as one of two sentences: with the clock today, else with the day. */
function moment(ts: number, now: number, at: MessageKey, on: MessageKey, t: Translate): string {
  const near = nearness(ts, now);
  if (near === 'today') return t(at, { time: clock(ts) });
  return t(on, { day: near === 'week' ? weekday(ts, 'long') : date(ts, now) });
}

/** A figure that is not all never reads as all. */
const percentText = (used: number): string =>
  `${used < 100 ? Math.min(99, Math.round(used)) : Math.round(used)}%`;

/** One row per window; what it says besides its figure only when it matters. */
export function windowRows(limits: AccountLimits, now: number, t: Translate): WindowRow[] {
  return [...limits.windows]
    .sort((a, b) => rank(a) - rank(b))
    .map((w): WindowRow => {
      const row = { id: `${w.window}:${w.label ?? ''}`, label: windowName(w, t) };
      if (w.resetsAt !== null && isPast(w, now)) {
        const detail = moment(w.resetsAt, now, 'limit.resetAt', 'limit.resetOn', t);
        return { ...row, percent: null, value: '-', detail };
      }
      const full = refuses(w);
      const used = w.usedPercent ?? (full ? 100 : null);
      const matters = full || (used !== null && used > LOW);
      return {
        ...row,
        percent: used,
        value: used === null ? '-' : percentText(used),
        detail:
          matters && w.resetsAt !== null
            ? moment(w.resetsAt, now, 'limit.resetsAt', 'limit.resetsOn', t)
            : null,
      };
    });
}

/** When an account's newest figure was reported; null: none was. */
export function seenAt(limits: AccountLimits | null): number | null {
  const at = (limits?.windows ?? []).map((w) => w.at);
  return at.length > 0 ? Math.max(...at) : null;
}

/** "Last seen at 19:40", when the figures are old or one has reset since; null: they are fresh. */
export function lastSeen(limits: AccountLimits, now: number, t: Translate): string | null {
  const at = seenAt(limits);
  if (at === null) return null;
  if (now - at <= OLD_MS && !limits.windows.some((w) => isPast(w, now))) return null;
  return moment(at, now, 'limit.seenAt', 'limit.seenOn', t);
}
