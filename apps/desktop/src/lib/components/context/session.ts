// The facts of a chat's session the Context panel shows: its account, model, effort, permissions,
// folders, Claude Code's version, when it started and where its settings came from. The Session page
// lists them; the home's Session row says the first four in one line.

import { EFFORT_LABEL, modeName } from '$lib/chat/composer';
import { isEffort, modelLabel } from '$lib/chat/models';
import { effortGap } from '$lib/chat/usage';
import { baseName, clock, type Translate } from '$lib/context/format';
import type { SessionListItem } from '$lib/ipc/client';
import { accounts, app } from '$lib/stores';
import { chipView } from '$lib/stores/options.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';

export interface SessionFact {
  key: string;
  name: string;
  value: string;
  /** The value in the home's line, where it is shorter there (the account without its plan). */
  short?: string;
}

/** The session's facts, in the Session page's order. */
export function sessionFacts(session: LiveSession, chat: SessionListItem, t: Translate): SessionFact[] {
  const part = session.parts.context;
  const view = chipView(session);
  const rows: SessionFact[] = [];
  const account = accounts.view(chat.session.profileId);
  if (account) {
    const plan = account.plan?.label ?? null;
    const label = account.profile.label;
    rows.push({
      key: 'account',
      name: t('ctx.session.account'),
      value: plan ? t('ctx.session.accountPlan', { label, plan }) : label,
      short: label,
    });
  }
  rows.push({
    key: 'model',
    name: t('ctx.session.model'),
    value: modelLabel(session.models ?? [], view.model, view.runningModel) ?? t('effort.default'),
  });
  const effective = session.parts.options.effective;
  const gap = effortGap(view.effort, view.ultracode, effective);
  const word = (level: string | null): string =>
    level === null
      ? t('effort.default')
      : level === 'ultracode'
        ? t('effort.ultracode')
        : isEffort(level)
          ? t(EFFORT_LABEL[level])
          : level;
  const picked = view.ultracode ? 'ultracode' : view.effort;
  rows.push(
    gap?.kind === 'capped'
      ? {
          key: 'effort',
          name: t('ctx.session.effort'),
          value: t('ctx.session.capped', { applied: word(gap.level), picked: word(picked) }),
          short: word(gap.level),
        }
      : { key: 'effort', name: t('ctx.session.effort'), value: word(effective?.effort ?? picked) },
  );
  rows.push({ key: 'mode', name: t('ctx.session.permissions'), value: modeName(view.mode, t) });
  const folder = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
  if (folder) rows.push({ key: 'folder', name: t('ctx.session.folder'), value: folder });
  rows.push({
    key: 'extra',
    name: t('ctx.session.extra'),
    value: part.addDirs.length > 0 ? part.addDirs.map(baseName).join(', ') : t('ctx.none'),
  });
  if (part.cliVersion) rows.push({ key: 'cli', name: t('ctx.program'), value: part.cliVersion });
  if (part.firstStart !== null) {
    const time = clock(part.firstStart);
    const n = part.resumes;
    rows.push({
      key: 'started',
      name: t('ctx.session.started'),
      value:
        n === 0
          ? time
          : n === 1
            ? t('ctx.session.resumedOnce', { time })
            : n === 2
              ? t('ctx.session.resumedTwice', { time })
              : t('ctx.session.resumedTimes', { time, count: n }),
    });
  }
  if (part.sources && part.sources.length > 0) {
    const WORD: Record<string, string> = {
      account: t('ctx.source.account'),
      project: t('ctx.source.project'),
      local: t('ctx.source.local'),
      organization: t('ctx.source.organization'),
      chat: t('ctx.source.chat'),
    };
    rows.push({
      key: 'sources',
      name: t('ctx.session.sources'),
      value: part.sources.map((s) => WORD[s] ?? s).join(', '),
    });
  }
  return rows;
}

/** The home's Session line: "Claude Personal · Opus 5.5 · Medium · Ask first". */
export function sessionLine(facts: readonly SessionFact[]): string {
  return facts
    .filter((f) => f.key === 'account' || f.key === 'model' || f.key === 'effort' || f.key === 'mode')
    .map((f) => f.short ?? f.value)
    .join(' · ');
}
