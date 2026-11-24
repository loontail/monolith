// The words of the activity line's state (ux-audit P0-2), shared by the line above the
// composer and the Activity tab's Now row: a label, what it acts on, and live facts.

import { formatElapsed, type LineState } from '$lib/activity/model';
import { formatTokens } from '$lib/chat/format';
import { toolView } from '$lib/chat/tools';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';

type T = (key: MessageKey, params?: Params) => string;

export interface LineText {
  label: string;
  /** What it acts on (a command, an agent type), or ''. */
  target: string;
  /** Its full form for the tooltip. */
  title: string;
  /** Live facts after it ("41s", "3 tools", "~2.3k tokens"). */
  facts: string[];
}

const since = (from: number | null, now: number): string[] =>
  from !== null && from > 0 && now - from >= 1000 ? [formatElapsed(now - from)] : [];

export function lineText(state: LineState, now: number, t: T, cwd: string | null): LineText {
  const text = (label: string, facts: string[] = [], target = '', title = target): LineText => ({
    label,
    target,
    title,
    facts,
  });
  switch (state.kind) {
    case 'waiting':
      return text(t('activity.line.waiting'), state.count > 1 ? [`+${state.count - 1}`] : [], state.tool);
    case 'tool': {
      const i = state.item;
      const view = toolView(
        {
          name: i.name,
          kind: i.toolKind,
          input: i.input,
          phase: i.phase,
          result: i.result,
          mcpServer: i.mcpServer,
        },
        cwd,
      );
      return text(t(view.verb), since(state.since, now), view.target, view.title);
    }
    case 'agent': {
      const a = state.item;
      const tools =
        a.toolCount > 0
          ? [t(a.toolCount === 1 ? 'activity.tools.one' : 'activity.tools', { count: a.toolCount })]
          : [];
      return text(
        t('activity.kind.agent'),
        [...tools, ...since(state.since, now)],
        a.agentType || a.description,
        [a.agentType, a.description].filter(Boolean).join(' · '),
      );
    }
    case 'thinking':
      return text(t('activity.line.thinking'), [
        ...since(state.since, now),
        ...(state.tokens ? [t('activity.line.tokensEstimate', { tokens: formatTokens(state.tokens) })] : []),
      ]);
    case 'writing':
      return text(
        t('activity.line.writing'),
        state.tokens > 0 ? [t('activity.line.output', { tokens: formatTokens(state.tokens) })] : [],
      );
    case 'compacting':
      return text(t('activity.line.compacting'));
    case 'retrying': {
      const label =
        state.attempt !== null && state.max !== null
          ? t('activity.line.retrying', { attempt: state.attempt, max: state.max })
          : t('activity.line.retryingPlain');
      const wait =
        state.at !== null && state.at > now
          ? [t('activity.line.retryIn', { time: formatElapsed(state.at - now + 999) })]
          : [];
      return text(label, wait);
    }
    case 'queued':
      return text(
        state.count === 1 ? t('activity.line.queued.one') : t('activity.line.queued', { count: state.count }),
      );
    case 'working':
      return text(t('activity.line.working'), [
        ...since(state.since, now),
        ...(state.tokens > 0 ? [t('activity.line.output', { tokens: formatTokens(state.tokens) })] : []),
      ]);
  }
}
