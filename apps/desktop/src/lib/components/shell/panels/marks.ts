// What the buttons of the Agents and Context panels show, from what the chat has already said, until
// their areas say it (AI-2, CT-1).

import { isAgentWork } from '$lib/chat/events';
import { serverRows } from '$lib/extensions/model';
import type { PanelContext, PanelMark } from '../registry';

/** Agents: an agent, a workflow, a cloud session or a command of the chat runs. */
export function agentsMark({ session }: PanelContext): PanelMark {
  const runs = session?.parts.activity.liveTasks.some((t) => isAgentWork(t.kind) || t.kind === 'shell');
  return runs ? 'working' : null;
}

/** Context: a server wants a sign-in; a server or a plugin failed. */
export function contextMark({ session }: PanelContext): PanelMark {
  if (!session) return null;
  const part = session.parts.extensions;
  const rows = serverRows(session.init?.mcpServers ?? [], part, part.choices).filter((r) => !r.offInChat);
  if (rows.some((r) => r.status === 'needs-auth')) return 'needsYou';
  const plugins = part.loaded?.pluginErrors.length ?? 0;
  return plugins > 0 || rows.some((r) => r.status === 'failed') ? 'failed' : null;
}
