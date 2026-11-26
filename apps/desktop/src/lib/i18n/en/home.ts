// English UI strings for New chat (docs/design/redesign/chat.md 2.1; its first steps are the
// shell's, `shell.first.*`).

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
  'home.locate': 'Locate',
  'home.notLocated': 'Not located: {reason}',
  'home.modelDropped': '{account} has no {model}',
});
