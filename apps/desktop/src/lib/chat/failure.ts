// The one line a turn that ended badly ends with (docs/design/redesign/chat.md 2.7): what happened in
// our words, the CLI's own sentence under it, and at most one thing to do. A limit has its time and
// nothing to do: no other account is ever offered.

import { formatMoment } from './format';
import type { T } from './steps';
import type { Failure } from './timeline.svelte';
import type { MessageKey } from '$lib/i18n/index.svelte';

export type LineAction = 'signIn' | 'retry' | 'compact' | 'model' | 'newChat' | 'handOff';

export interface TurnLine {
  icon: 'clock' | 'alert';
  text: string;
  /** The CLI's sentence, or ''. */
  says: string;
  /** What the process printed last, or ''. */
  details: string;
  action: LineAction | null;
}

export interface LineContext {
  t: T;
  now: number;
  /** The name of the chat's own account. */
  account: string;
  /** The model the chat asked for. */
  model: string;
  /** The account the chat was last continued in. */
  movedTo: string | null;
}

const WINDOW: Readonly<Record<string, 'five' | 'week' | 'opus' | 'sonnet'>> = {
  five_hour: 'five',
  seven_day: 'week',
  seven_day_opus: 'opus',
  seven_day_sonnet: 'sonnet',
};

function limitText({ limit }: Failure, { t, now }: LineContext): string {
  if (limit?.window === 'credits') return t('line.limit.credits');
  const window = WINDOW[limit?.window ?? ''] ?? 'five';
  if (limit?.resetsAt == null) return t(`line.limit.${window}`);
  return t(`line.limit.${window}.until`, { time: formatMoment(limit.resetsAt, now) });
}

const ACTION: Readonly<Partial<Record<Failure['cause'], LineAction>>> = {
  auth: 'signIn',
  overloaded: 'retry',
  contextFull: 'compact',
  modelNotFound: 'model',
  network: 'retry',
  exit: 'retry',
  other: 'retry',
};

export function lineOf(failure: Failure, ctx: LineContext): TurnLine {
  const { t } = ctx;
  const agent = t('line.agent');
  const line = (text: string, action: LineAction | null): TurnLine => ({
    icon: 'alert',
    text,
    says: failure.message,
    details: failure.details,
    action,
  });
  switch (failure.cause) {
    case 'limit':
      return { icon: 'clock', text: limitText(failure, ctx), says: '', details: '', action: null };
    case 'start':
      // What the CLI no longer has goes on as a summary, in the chat's own account (chat.md 2.7).
      if (failure.reason === 'conversationNotFound') return line(t('line.start.gone', { agent }), 'handOff');
      // A move the CLI refused was taken back (plan R11): what is left is a summary to that account.
      if (failure.subtype === 'continueFailed')
        return line(
          t('line.start.notContinued', {
            agent,
            account: failure.account?.name ?? ctx.movedTo ?? ctx.account,
          }),
          failure.account ? 'handOff' : null,
        );
      // A branch the CLI did not make has no conversation to go on with.
      return line(t('line.start', { agent }), failure.subtype === 'forkFailed' ? 'newChat' : 'retry');
    default:
      return line(
        t(`line.${failure.cause}` as MessageKey, { agent, account: ctx.account, name: ctx.model }),
        ACTION[failure.cause] ?? null,
      );
  }
}
