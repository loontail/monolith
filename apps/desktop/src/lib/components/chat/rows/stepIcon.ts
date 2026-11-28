// The sign a step of work stands on its line with: one per kind of step, the same that names the
// concept elsewhere (a server, a skill, an agent). A step that failed or was denied, or that runs or
// waits, shows its state there instead (StepRow).

import type { Component } from 'svelte';
import type { Step } from '$lib/chat/steps';
import type { ToolKind } from '$lib/chat/events';
import {
  AlarmClock,
  Bell,
  Booklet,
  Bot,
  Brain,
  FileText,
  FilePen,
  FilePlus,
  FolderGit2,
  Globe,
  ListChecks,
  ListTodo,
  MessageSquare,
  ScrollText,
  Search,
  Servers,
  ShieldX,
  Stop,
  Terminal,
  Workflow,
  Wrench,
} from '$lib/components/ui/icons';

const BY_KIND: Readonly<Partial<Record<ToolKind, Component>>> = {
  read: FileText,
  edit: FilePen,
  write: FilePlus,
  bash: Terminal,
  search: Search,
  web: Globe,
  task: Bot,
  todo: ListTodo,
  checklist: ListChecks,
  mcp: Servers,
  workflow: Workflow,
  skill: Booklet,
  message: MessageSquare,
  schedule: AlarmClock,
  worktree: FolderGit2,
  agents: Bot,
  notify: Bell,
  findings: ScrollText,
};

export function stepIcon(step: Step): Component {
  switch (step.kind) {
    case 'thought':
      return Brain;
    case 'page':
      return Globe;
    case 'agent':
      return Bot;
    case 'denial':
      return ShieldX;
    case 'group':
      return step.group === 'explore' ? Search : FilePen;
    case 'call':
      // Stopping a background task runs no command of its own.
      if (step.item.toolKind === 'bash' && step.item.name === 'TaskStop') return Stop;
      return BY_KIND[step.item.toolKind] ?? Wrench;
  }
}
