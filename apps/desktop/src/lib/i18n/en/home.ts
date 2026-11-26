// English UI strings for the home screen and its first steps.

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
  'home.step.account.title': 'Link an AI account',
  'home.step.account.body': 'Chats run under accounts you sign in to yourself, each with its own history.',
  'home.step.account.action': 'Link',
  'home.step.project.title': 'Choose a project folder',
  'home.step.project.body': 'Chats run in a folder on this computer. Monolith never moves or changes it.',
  'home.step.project.action': 'Choose folder',
});
