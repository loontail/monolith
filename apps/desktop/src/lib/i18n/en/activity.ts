// Background work (docs/design/activity.md): the notes about held and evicted chats, the
// "finishing background work" refusal's action, the Activity tab and its rows, workflow rows
// and the Scheduled section with "Ask to cancel".

import { area } from './area';

export const activity = area(['activity.'], {
  'activity.stop.failed': 'Could not stop it: {message}',

  'activity.kind.agent': 'Agent',
  'activity.kind.shell': 'Command',
  'activity.kind.workflow': 'Workflow',
  'activity.kind.monitor': 'Watcher',
  'activity.kind.mcp': 'MCP task',
  'activity.kind.remote': 'Cloud session',
  'activity.kind.other': 'Task',
  'activity.kind.wakeup': 'Wakeup',
  'activity.kind.cron': 'Scheduled job',
  'activity.untitled': 'Untitled',

  'activity.held.schedule': 'A loop is scheduled: this chat stays open past its idle time.',
  'activity.held.watcher': 'A watcher is running: this chat stays open past its idle time.',
  'activity.held.background': 'Background work is running: this chat stays open past its idle time.',
  'activity.held.cliBusy': 'Claude Code still reports work: this chat stays open past its idle time.',
  'activity.evicted':
    'Closed to make room for “{chat}”. Approvals you gave in this chat will be asked again.',
  'activity.evicted.untitled':
    'Closed to make room for a new chat. Approvals you gave in this chat will be asked again.',

  'activity.tab.running': 'Running',
  'activity.tab.scheduled': 'Scheduled',
  'activity.tab.finished': 'Finished',
  'activity.tab.stopAll': 'Stop all',
  'activity.tab.stopAll.hint': 'Stop every background task of this chat (asks first)',
  'activity.tab.empty':
    'Commands, agents, workflows and watchers Claude Code runs in this chat show here, each with a Stop.',
  'activity.tab.idle': 'Nothing runs right now.',

  'activity.line.runInBackground': 'Run in background',
  'activity.line.runInBackground.hint': 'Let it run on in the background while the chat goes on',

  'activity.tools.one': '1 tool',
  'activity.tools': '{count} tools',
  'activity.tokens': '{tokens} tokens',
  'activity.count.agent.one': '1 agent',
  'activity.count.agent': '{count} agents',
  'activity.count.workflow.one': '1 workflow',
  'activity.count.workflow': '{count} workflows',
  'activity.count.shell.one': '1 command',
  'activity.count.shell': '{count} commands',
  'activity.count.monitor.one': '1 watcher',
  'activity.count.monitor': '{count} watchers',
  'activity.count.mcp.one': '1 MCP task',
  'activity.count.mcp': '{count} MCP tasks',
  'activity.count.remote.one': '1 cloud session',
  'activity.count.remote': '{count} cloud sessions',
  'activity.count.other.one': '1 task',
  'activity.count.other': '{count} tasks',
  'activity.count.scheduled.one': '1 scheduled',
  'activity.count.scheduled': '{count} scheduled',

  'activity.row.foreground': 'In this turn',
  'activity.row.stopsAt': 'stops {time}',
  'activity.row.stopsAt.hint':
    'Claude Code stops a background command that runs without a terminal after 30 minutes, or at its own longer time limit.',
  'activity.row.output': 'Output',
  'activity.row.output.empty': 'No output yet.',
  'activity.row.output.loading': 'Reading the output…',
  'activity.row.output.truncated': 'The last {size} of {total}',
  'activity.row.output.failed': 'The output could not be read: {message}',
  'activity.row.showInChat': 'Show in chat',
  'activity.row.stop': 'Stop',
  'activity.row.stopping': 'Stopping…',
  'activity.row.stop.hint': 'Stop {name}',
  'activity.row.confirm.agent': 'Stop this agent? What it did so far stays in the chat.',
  'activity.row.confirm.workflow': 'Stop this workflow? The results it saved stay.',
  'activity.row.confirm.remote': 'Stop this cloud session?',
  'activity.row.confirm.children.one': 'The agent it started stops too.',
  'activity.row.confirm.children': 'The {count} agents it started stop too.',
  'activity.row.confirm.cancel': 'Cancel',
  'activity.row.lastTool': 'last: {tool}',
  'activity.status.completed': 'Done',
  'activity.status.failed': 'Failed',
  'activity.status.stopped': 'Stopped',
  'activity.status.ended': 'Ended',
  'activity.job.at': 'at {time}',
  'activity.job.next': 'next {time}',
  'activity.job.until': 'until {date}',
  'activity.job.once': 'once',
  'activity.job.askToCancel': 'Ask to cancel',
  'activity.job.askToCancel.hint':
    'Puts a message in the box that asks Claude to cancel this. Nothing is sent until you send it.',
  'activity.job.asked': 'The message is in the box. Send it to ask Claude.',

  'activity.workflow.phases': 'Planned phases',
  'activity.workflow.phases.more': 'and {count} more',
  'activity.workflow.phases.none': 'Phases: not in the request',
  'activity.workflow.progressNote': 'Progress per phase is not reported yet.',
});
