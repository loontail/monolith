// English UI strings for the home screen (its first steps are the shell's, `shell.first.*`).

import { area } from './area';

// The key prefixes this area owns.
export const home = area(['home.'], {
  'home.title': 'What should we build?',
  'home.placeholder': 'Describe a task, or ask anything…',
  'home.composer': 'Task description',
  'home.send': 'Start chat',
  'home.sendUnavailable': 'Choose a project and an account first',
  'home.project': 'Project',
  'home.chooseFolder': 'Choose folder…',
});
