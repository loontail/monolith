// Background work (docs/design/activity.md): the end of a background task, keyed by its
// task id and, when known, the Agent call that launched it. W2-13's minimal contract
// (CU-05 = BT-13); W2-10 adds the other task events here.

import { str, text } from './read';
import type { EventParsers } from './registry';

/** How a background task ended (`system/task_notification`). */
export type TaskEndStatus = 'completed' | 'failed' | 'stopped';

export type TaskEvent = {
  type: 'taskEnded';
  taskId: string | null;
  /** The call that launched it (an Agent call's tool use id), when known. */
  toolUseId: string | null;
  status: TaskEndStatus;
  summary: string;
  /** A task of the CLI's own (not shown in activity). */
  ambient: boolean;
};

/** An unknown end is neither completed nor failed. */
function endStatus(v: unknown): TaskEndStatus {
  return v === 'completed' || v === 'failed' ? v : 'stopped';
}

export const taskParsers: EventParsers<TaskEvent> = {
  taskEnded: ({ p, base }) => {
    const taskId = str(p.taskId) || null;
    const toolUseId = str(p.toolUseId) || null;
    if (!taskId && !toolUseId) return null;
    return {
      ...base,
      type: 'taskEnded',
      taskId,
      toolUseId,
      status: endStatus(p.status),
      summary: text(p.summary).trim(),
      ambient: p.ambient === true,
    };
  },
};
