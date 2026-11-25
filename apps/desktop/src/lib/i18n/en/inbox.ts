// English UI strings of the Inbox (docs/design/redesign/agents-inbox.md 2.3): its groups, their
// states, what a waiting chat asks in one line, and the question of "Stop all".

import { area } from './area';

// The key prefixes this area owns.
export const inbox = area(['inbox.'], {
  'inbox.needsYou': 'Needs you',
  'inbox.running': 'Running',
  'inbox.empty': 'No chat needs you',
  'inbox.nothingRuns': 'Nothing is running',
  'inbox.failed': 'The chats did not load',

  // What a waiting chat asks (line 1 of its row).
  'inbox.ask.run': 'Run {command}?',
  'inbox.ask.edit': 'Edit {file}?',
  'inbox.ask.write': 'Write {file}?',
  'inbox.ask.read': 'Read {file}?',
  'inbox.ask.open': 'Open {host}?',
  'inbox.ask.webSearch': 'Search the web?',
  'inbox.ask.webSearchFor': 'Search the web for {query}?',
  'inbox.ask.agent': 'Start agent {title}?',
  'inbox.ask.workflow': 'Run workflow {name}?',
  'inbox.ask.mcp': 'Use {tool} of {server}?',
  'inbox.ask.use': 'Use {tool}?',
  'inbox.ask.questions': '{count} questions',
  'inbox.ask.questionsAbout': '{count} questions about {header}',
  'inbox.ask.plan': 'Approve the plan?',
  'inbox.ask.input': '{server} asks for your input',
  'inbox.count.2': 'Two',
  'inbox.count.3': 'Three',
  'inbox.count.4': 'Four',

  // "Stop all".
  'inbox.stopAll.title': 'Stop all running work?',
  'inbox.stopAll.keepsCommands': 'its turn cannot stop without ending its background commands',
  'inbox.stopAll.busy': 'the chat is busy with another request',
  'inbox.stopAll.gone': 'the chat is not open any more',
});
