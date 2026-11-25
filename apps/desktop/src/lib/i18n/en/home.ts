// English UI strings for New chat (docs/design/redesign/chat.md 2.1).

import { area } from './area';

// The key prefixes this area owns.
export const home = area(['home.'], {
  'home.title': 'What should we build?',
  'home.placeholder': 'Describe a task, or ask anything…',
  'home.composer': 'Task',
  'home.send': 'Send',
  'home.project': 'Project',
  'home.project.chip': 'Project: {project}',
  'home.project.find': 'Find a project',
  'home.project.missing': 'Missing',
  'home.project.newWorktree': 'New worktree',
  'home.project.add': 'Add project',
  'home.why.project': 'Choose a project first',
  'home.why.missing': 'The project’s folder is missing',
  'home.why.account': 'Link an AI account first',
  'home.missing': 'The folder of {project} was moved or deleted',
  'home.modelDropped': '{account} has no {model}',
  'home.step.account': 'Chats run under AI accounts you sign in to yourself',
  'home.step.account.action': 'Link an AI account',
  'home.step.project': 'Chats run in a project folder on this computer',
  'home.step.project.action': 'Add project',
});
