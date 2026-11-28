// English UI strings for New chat (its first steps are the shell's, `shell.first.*`).

import { area } from './area';

// The key prefixes this area owns.
export const home = area(['home.'], {
  'home.title': 'What should we build?',
  // Under the title; `{at}` and `{slash}` show as code.
  'home.hint': 'Type {at} to mention a file, {slash} for commands.',
  'home.placeholder': 'Describe a task, or ask anything…',
  'home.composer': 'Task',
  'home.send': 'Send',
  // The header: "New chat in" the project and where in it.
  'home.in': 'in',
  'home.project': 'Project',
  'home.project.chip': 'Project: {project}',
  'home.start': 'Start {project} in',
  'home.start.chip': 'Starts in: {place}',
  'home.start.folder': 'The project folder',
  'home.start.worktree': 'Worktree · {folder}',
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
