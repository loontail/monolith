// English UI strings for New chat (its first steps are the shell's, `shell.first.*`).

import { area } from './area';

// The key prefixes this area owns.
export const home = area(['home.'], {
  'home.title': 'What should we build?',
  // The empty field says what `@` and `/` do: it goes with the first letter.
  'home.placeholder': 'Describe a task, or ask anything. @ adds a file, / runs a command',
  'home.composer': 'Task',
  'home.send': 'Send',
  // The plate of where in the project the chat starts, first at the card's foot, and its list.
  'home.start': 'Start {project} in',
  'home.start.chip': 'Starts in: {place}',
  'home.start.folder': 'The project folder',
  'home.start.repositoryOne': '1 repository in it',
  'home.start.repositories': '{count} repositories in it',
  'home.start.worktree': 'Worktree · {folder}',
  'home.project.newWorktree': 'New worktree',
  'home.why.project': 'Choose a project first',
  'home.why.missing': 'The project’s folder is missing',
  'home.why.account': 'Link an AI account first',
  'home.missing': 'The folder of {project} was moved or deleted',
  'home.locate': 'Locate',
  'home.notLocated': 'Not located: {reason}',
  'home.modelDropped': '{account} has no {model}',
});
