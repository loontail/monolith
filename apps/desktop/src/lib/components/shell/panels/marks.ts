// What the button of the Context panel shows, from what the chat has already said, until its area
// says it (CT-1). The Agents panel's is its own (lib/agents/model.ts `agentsBusy`).

import { serverRows } from '$lib/extensions/model';
import type { PanelContext, PanelMark } from '../registry';

/** Context: a server wants a sign-in; a server or a plugin failed. */
export function contextMark({ session }: PanelContext): PanelMark {
  if (!session) return null;
  const part = session.parts.extensions;
  const rows = serverRows(session.init?.mcpServers ?? [], part, part.choices).filter((r) => !r.offInChat);
  if (rows.some((r) => r.status === 'needs-auth')) return 'needsYou';
  const plugins = part.loaded?.pluginErrors.length ?? 0;
  return plugins > 0 || rows.some((r) => r.status === 'failed') ? 'failed' : null;
}
