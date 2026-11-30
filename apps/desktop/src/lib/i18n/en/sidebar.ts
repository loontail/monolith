// English UI strings for projects.

import { area } from './area';

// The key prefixes this area owns.
export const sidebar = area(['project.'], {
  'project.missing': 'Folder not found',
  'project.reveal': 'Open in Explorer',
  'project.rename': 'Rename',
  'project.renameLabel': 'Project name',
  'project.remove': 'Remove from Monolith',
  'project.alreadyAdded': '“{name}” is already in your projects.',
  'project.error.picker': 'The folder picker could not open: {message}',
  'project.error.add': 'The folder could not be added: {message}',
  'project.error.rename': 'The project could not be renamed: {message}',
  'project.error.reveal': 'The folder could not be opened: {message}',
  'project.error.meta': 'The project could not be changed: {message}',

  // A project just added: its card.
  'project.added.title': '{name} is added',
  'project.added.lead': 'Make it yours now, or later in Settings › Projects.',
  'project.added.name': 'Name',
  'project.added.account': 'AI account for new chats',
  'project.added.git': 'Git profile for commits',
  'project.added.browser': 'Browser profile',
  'project.added.trust':
    'Monolith does not trust the folder for you: before its first chat it shows what would run here (hooks, servers, settings) and waits for your Trust.',
  'project.added.later': 'Later',
  'project.added.done': 'Done',

  // A project in a new folder, or in a clone.
  'project.new.title': 'New folder',
  'project.new.lead': 'An empty folder, added as a project.',
  'project.new.name': 'Name',
  'project.new.place': 'In',
  'project.new.choose': 'Choose…',
  'project.new.nowhere': 'Choose the folder it goes in',
  'project.new.makes': 'Makes {path}',
  'project.new.create': 'Create',
  'project.new.typeName': 'Type a name',
  'project.new.choosePlace': 'Choose a folder',
  'project.new.nameBad': 'A folder name cannot hold \\ / : * ? " < > | or end with a dot or a space',
  'project.clone.title': 'Clone a repository',
  'project.clone.into': 'Into {path}',

  // How a project looks: the dialog of its icon.
  'project.look.title': 'Project icon',
  'project.look.change': 'Change icon…',
  'project.look.changeOf': 'Change the icon of {name}',
});
