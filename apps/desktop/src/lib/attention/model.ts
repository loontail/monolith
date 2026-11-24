// Attention (W3-11; docs/design/attention.md): what the status bar, the taskbar count and the
// Windows notifications show, as pure functions. Limits and expiry only inform: nothing here
// picks, suggests or names another account (C5), and nothing answers a card (brief 8.4).

import type { RateLimit } from '$lib/chat/events';
import { isPast } from '$lib/chat/usage';
import type { SessionListItem } from '$lib/ipc/client';
import type { CliInfo, ProfileView } from '$lib/runtime/types';

const DAY = 24 * 60 * 60 * 1000;
/** The login can end up to this long before `loginExpiresAt` (B2 CLN-13). */
export const LOGIN_EARLY_MS = 3 * DAY;
/** The warning starts this long before `loginExpiresAt` (B2 CLN-13, brief 5.2). */
export const LOGIN_WARN_MS = 10 * DAY;

/** The cards that wait for the user: the Inbox's count, the taskbar's and the title bar's. */
export function needsYouCount(
  cards: readonly { request: { sessionId: string } }[],
  chats: readonly Pick<SessionListItem, 'session' | 'openInteractions'>[],
): number {
  // Chats with open cards this run has not read yet (not attached) count their stored number.
  const withCards = new Set(cards.map((c) => c.request.sessionId));
  let waiting = 0;
  for (const chat of chats)
    if (!chat.session.archived && chat.openInteractions > 0 && !withCards.has(chat.session.id))
      waiting += chat.openInteractions;
  return cards.length + waiting;
}

/**
 * Where a login is (B2 CLN-13): `unknown` without a value (null or absent) or while not
 * signed in; `ok`; `warning` from 10 days before `loginExpiresAt`; `urgent` once the earlier
 * date (`loginExpiresAt` minus 3 days, "sign in again by") has passed; `expired` after
 * `loginExpiresAt`.
 */
export type ExpiryLevel = 'unknown' | 'ok' | 'warning' | 'urgent' | 'expired';

export interface LoginExpiry {
  level: ExpiryLevel;
  /** The earlier end, "sign in again by" (null when unknown). */
  earliest: number | null;
  /** The latest expected end, `loginExpiresAt` (null when unknown). */
  latest: number | null;
}

export function loginExpiry(
  view: Pick<ProfileView, 'loginExpiresAt' | 'signIn' | 'removed'>,
  now: number,
): LoginExpiry {
  const latest = typeof view.loginExpiresAt === 'number' ? view.loginExpiresAt : null;
  if (view.removed || view.signIn !== 'signedIn' || latest === null)
    return { level: 'unknown', earliest: null, latest: null };
  const earliest = latest - LOGIN_EARLY_MS;
  const level: ExpiryLevel =
    now >= latest ? 'expired' : now >= earliest ? 'urgent' : now >= latest - LOGIN_WARN_MS ? 'warning' : 'ok';
  return { level, earliest, latest };
}

/** The level the status bar shows a warning for. */
export const warns = (level: ExpiryLevel): boolean =>
  level === 'warning' || level === 'urgent' || level === 'expired';

/** Whether version `a` is newer than `b`, part by part; unreadable ones count as newer. */
function newer(a: string, b: string): boolean {
  const parts = (v: string) => (/^\d+(\.\d+)*$/u.test(v) ? v.split('.').map(Number) : null);
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return a !== b;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/**
 * "Claude Code updated: re-verify" (brief 8.2; W2-04): the version Dardanus finds is newer
 * than the one it was verified with, and the user has not dismissed the note for it. It shows
 * once per version. An older version the gate admits has nothing to re-verify (F1).
 */
export function cliNotice(
  info: Pick<CliInfo, 'version'> & { verifiedVersion?: string | null },
  seen: string | null,
): { version: string; verified: string } | null {
  const version = info.version ?? null;
  const verified = info.verifiedVersion ?? null;
  if (!version || !verified || !newer(version, verified) || version === seen) return null;
  return { version, verified };
}

/**
 * The window the status bar names for an account: one that refused, else the fullest one that
 * has not reset since it was reported. A window without a figure ("allowed") is not named.
 */
export function headlineWindow(windows: readonly RateLimit[] | null, now: number): RateLimit | null {
  const live = (windows ?? []).filter((w) => !isPast(w, now));
  const rejected = live.find((w) => w.status === 'rejected');
  if (rejected) return rejected;
  let best: RateLimit | null = null;
  for (const w of live)
    if (w.usedPercent !== null && (best === null || w.usedPercent > (best.usedPercent ?? -1))) best = w;
  return best;
}

/** How full a window reads: `limit` refused, `near` from 90 %, else `ok`. */
export function windowTone(w: RateLimit): 'ok' | 'near' | 'limit' {
  if (w.status === 'rejected') return 'limit';
  if ((w.usedPercent ?? 0) >= 90 || w.status === 'allowed_warning') return 'near';
  return 'ok';
}

/** The short name of a window in the status bar ("5h", "7d"); others as named. */
export function windowShort(w: Pick<RateLimit, 'window' | 'label'>): string {
  switch (w.window) {
    case 'five_hour':
      return '5h';
    case 'seven_day':
      return '7d';
    case 'seven_day_opus':
      return '7d Opus';
    case 'seven_day_sonnet':
      return '7d Sonnet';
    case 'model_scoped':
      return `7d ${w.label ?? ''}`.trim();
    default:
      return w.window.replace(/_/gu, ' ');
  }
}

/** What a toast click may do: open the chat and, for a card, show it. Nothing else. */
export interface ToastTarget {
  sessionId: string;
  requestId: string | null;
}
