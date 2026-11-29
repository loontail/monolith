// An account's plan limits as the UI shows them:
// one state for the chip, the menus and New chat, the rows of Settings and the card at the head of a
// chat's account menu. Pure. Limits only
// inform: nothing here picks, sorts, hides or suggests an account (hard constraint 5). The core's
// limit watch (limits.rs, `blocked_until`) has the same table of cases.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { AccountLimits, PlanWindow } from '$lib/runtime/types';
import { clock, date, nearness, weekday } from './when';

export type LimitState =
  | { kind: 'unknown' }
  | { kind: 'ok' }
  /** The fullest window is over 80 %: what is left of it, and which window it is. */
  | { kind: 'low'; left: number; resetsAt: number | null; window: string }
  /** Nothing more until then; null: no time is known. */
  | { kind: 'reached'; until: number | null };

/** From here on a window is worth a word, %. */
export const LOW = 80;

/**
 * The windows of one model. `seven_day_overage_included` is the weekly bucket of the models extra usage
 * covers, which the CLI's own limit messages call the Fable limit (2.1.331); `model_scoped` names its
 * model in `label`.
 */
const OVERAGE_INCLUDED = 'seven_day_overage_included';
const MODEL_WINDOWS: ReadonlySet<string> = new Set([
  'seven_day_opus',
  'seven_day_sonnet',
  OVERAGE_INCLUDED,
  'model_scoped',
]);
/** What other programs use of the account: no chat waits for it. */
const APPS_WINDOW = 'seven_day_oauth_apps';
const isExtra = (w: Pick<PlanWindow, 'window'>): boolean => w.window.startsWith('overage');

/** A window of the whole account: neither a model's own, nor extra usage, nor other programs'. */
const isGeneral = (w: PlanWindow): boolean =>
  !isExtra(w) && !MODEL_WINDOWS.has(w.window) && w.window !== APPS_WINDOW;

/** The window has reset since it was reported: its figure says nothing any more. */
const isPast = (w: PlanWindow, now: number): boolean => w.resetsAt !== null && w.resetsAt <= now;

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
    return {
      kind: 'low',
      left: Math.max(1, Math.floor(100 - used)),
      resetsAt: fullest.resetsAt,
      window: fullest.window,
    };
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

/**
 * The same where nothing around it names the window: "Week: 9% left" (a row of another account in
 * the account menu). A limit reached keeps its words: until when is what counts there.
 */
export function limitWord(state: LimitState, now: number, t: Translate): string | null {
  if (state.kind !== 'low') return limitText(state, now, t);
  const window = windowName({ window: state.window, label: null }, t);
  return t('limit.leftOf', { window, percent: state.left });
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
const ORDER = [
  'five_hour',
  'seven_day',
  'seven_day_opus',
  'seven_day_sonnet',
  OVERAGE_INCLUDED,
  'model_scoped',
];

function rank(w: PlanWindow): number {
  if (isExtra(w)) return ORDER.length + 1;
  const at = ORDER.indexOf(w.window);
  return at < 0 ? ORDER.length : at;
}

function windowName(w: Pick<PlanWindow, 'window' | 'label'>, t: Translate): string {
  switch (w.window) {
    case 'five_hour':
      return t('limit.window.fiveHours');
    case 'seven_day':
      return t('limit.window.week');
    case 'seven_day_opus':
      return t('limit.window.weekOf', { name: 'Opus' });
    case 'seven_day_sonnet':
      return t('limit.window.weekOf', { name: 'Sonnet' });
    case OVERAGE_INCLUDED:
      return t('limit.window.weekOf', { name: 'Fable' });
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Under a day away: the clock names it alone, and how long is left is worth saying. */
const soon = (ts: number, now: number): boolean => ts - now < DAY;

/** "2 h 14 min", "45 min", "1 min": how long until `ts`, by whole minutes up. */
function timeLeft(ts: number, now: number, t: Translate): string {
  const minutes = Math.max(1, Math.ceil((ts - now) / MINUTE));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return t('limit.left.minutes', { minutes: rest });
  return rest === 0 ? t('limit.left.hours', { hours }) : t('limit.left.both', { hours, minutes: rest });
}

/**
 * When a window resets: "Resets at 21:00, in 2 h 14 min", past midnight "Resets tomorrow at 03:00,
 * in 4 h" (under a day away the time left counts most), "Resets on Friday at 09:00", "Resets on Dec 3".
 */
function resets(ts: number, now: number, t: Translate): string {
  const near = nearness(ts, now);
  if (soon(ts, now)) {
    const words = { time: clock(ts), left: timeLeft(ts, now, t) };
    return near === 'today' ? t('limit.resetsAtIn', words) : t('limit.resetsTomorrowAtIn', words);
  }
  if (near === 'week') return t('limit.resetsOnAt', { day: weekday(ts, 'long'), time: clock(ts) });
  return t('limit.resetsOn', { day: date(ts, now) });
}

/** A figure that is not all never reads as all. */
const percentText = (used: number): string =>
  `${used < 100 ? Math.min(99, Math.round(used)) : Math.round(used)}%`;

/** What is used of a window that did not reset since it was reported; null: no figure. */
const usedOf = (w: PlanWindow): number | null => w.usedPercent ?? (refuses(w) ? 100 : null);

/** One row per window, each with when it resets, where that is known. */
export function windowRows(limits: AccountLimits, now: number, t: Translate): WindowRow[] {
  return [...limits.windows]
    .sort((a, b) => rank(a) - rank(b))
    .map((w): WindowRow => {
      const row = { id: `${w.window}:${w.label ?? ''}`, label: windowName(w, t) };
      if (w.resetsAt !== null && isPast(w, now)) {
        const detail = moment(w.resetsAt, now, 'limit.resetAt', 'limit.resetOn', t);
        return { ...row, percent: null, value: '-', detail };
      }
      const used = usedOf(w);
      return {
        ...row,
        percent: used,
        value: used === null ? '-' : percentText(used),
        detail: w.resetsAt === null ? null : resets(w.resetsAt, now, t),
      };
    });
}

/** When an account's newest figure was reported; null: none was. */
export function seenAt(limits: AccountLimits | null): number | null {
  const at = (limits?.windows ?? []).map((w) => w.at);
  return at.length > 0 ? Math.max(...at) : null;
}

/** The four sentences of when the figures came: just now, minutes ago, at a time, on a day. */
interface SeenWords {
  now: MessageKey;
  ago: MessageKey;
  at: MessageKey;
  on: MessageKey;
}

function seen(limits: AccountLimits, now: number, t: Translate, words: SeenWords): string | null {
  const at = seenAt(limits);
  if (at === null) return null;
  if (now - at < MINUTE) return t(words.now);
  if (now - at < HOUR) return t(words.ago, { minutes: Math.floor((now - at) / MINUTE) });
  return moment(at, now, words.at, words.on, t);
}

/** "Updated just now", "Updated 4 min ago", "Updated at 14:20", "Updated on Friday"; null: none was reported. */
export const updated = (limits: AccountLimits, now: number, t: Translate): string | null =>
  seen(limits, now, t, {
    now: 'limit.updatedNow',
    ago: 'limit.updatedAgo',
    at: 'limit.updatedAt',
    on: 'limit.updatedOn',
  });

// ---- The card at the head of a chat's account menu ----

export interface CardWindow {
  id: string;
  label: string;
  /** Null: no figure, the bar is empty. */
  percent: number | null;
  value: string;
  /**
   * When it resets, in the words a column holds: "until 21:00" while the CLI refuses it, else
   * "resets 21:00" under a day away (past midnight too), "resets Sat", "resets Dec 3"; null: not
   * known, or it did.
   */
  resets: string | null;
  /** The CLI refuses it until it resets: its words are amber. */
  reached: boolean;
  /** The same in a sentence: "Resets at 21:00, in 2 h 14 min". */
  resetsText: string | null;
}

/** "21:00" under a day away (past midnight too), "Sat" within the week, else "Dec 3". */
function shortMoment(ts: number, now: number): string {
  if (soon(ts, now)) return clock(ts);
  return nearness(ts, now) === 'week' ? weekday(ts, 'short') : date(ts, now);
}

/**
 * The account's own windows and its models' (not extra usage, nor other programs'), in as few
 * letters as the card of the account's menu has. Only that account's: the menu shows no other's
 * figures. One row per name: the stream's Fable week and a check's model-scoped Fable are one limit
 * (limits.rs `LimitKind`), and the newer figure stands.
 */
export function cardWindows(limits: AccountLimits, now: number, t: Translate): CardWindow[] {
  const byName = new Map<string, PlanWindow>();
  for (const w of [...limits.windows].sort((a, b) => rank(a) - rank(b))) {
    if (!isGeneral(w) && !MODEL_WINDOWS.has(w.window)) continue;
    const name = windowName(w, t);
    const had = byName.get(name);
    if (!had || w.at > had.at) byName.set(name, w);
  }
  return [...byName].map(([label, w]): CardWindow => {
    const id = `${w.window}:${w.label ?? ''}`;
    if (w.resetsAt !== null && isPast(w, now))
      return { id, label, percent: null, value: '-', resets: null, reached: false, resetsText: null };
    const used = usedOf(w);
    const at = w.resetsAt;
    // Where extra usage goes on, a window used up refuses nothing.
    const reached = !limits.usingExtra && refuses(w);
    const time = at === null ? null : shortMoment(at, now);
    return {
      id,
      label,
      percent: used,
      value: used === null ? '-' : percentText(used),
      resets: time === null ? null : t(reached ? 'limit.card.until' : 'limit.card.resets', { time }),
      reached,
      resetsText: at === null ? null : resets(at, now, t),
    };
  });
}

/** Under the card's windows: "Used of each limit · updated 4 min ago"; null: none was reported. */
export const cardFoot = (limits: AccountLimits, now: number, t: Translate): string | null =>
  seen(limits, now, t, {
    now: 'limit.card.updatedNow',
    ago: 'limit.card.updatedAgo',
    at: 'limit.card.updatedAt',
    on: 'limit.card.updatedOn',
  });
