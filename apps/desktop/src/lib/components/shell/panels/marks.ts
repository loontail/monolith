// What the button of the Agents panel shows, from what the chat has already said, until its area
// says it (AI-2). The Context panel's is `contextMark` ($lib/context/model).

import { isAgentWork } from '$lib/chat/events';
import type { PanelContext, PanelMark } from '../registry';

/** Agents: an agent, a workflow, a cloud session or a command of the chat runs. */
export function agentsMark({ session }: PanelContext): PanelMark {
  const runs = session?.parts.activity.liveTasks.some((t) => isAgentWork(t.kind) || t.kind === 'shell');
  return runs ? 'working' : null;
}
