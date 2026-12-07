// English UI strings for projects.

import { area } from './area';

// The key prefixes this area owns.
export const sidebar = area(['project.'], {
  'project.missing': 'Folder not found',
  'project.reveal': 'Open in Explorer',
  'project.rename': 'Rename',
  'project.renameLabel': 'Project name',
  'project.remove': 'Remove from Monolith…',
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
  'project.new.notCreated': 'Not created: {reason}',
  'project.new.nameBad': 'A folder name cannot hold \\ / : * ? " < > | or end with a dot or a space',
  'project.clone.title': 'Clone a repository',
  'project.clone.lead': 'Into a new folder, added as a project.',
  'project.clone.tabs': 'Where the repository comes from',
  'project.clone.yours': 'Your repositories',
  'project.clone.address': 'Address',
  'project.clone.from': 'from',
  'project.clone.name': 'Folder name',
  'project.clone.chooseFolder': 'Choose another folder…',
  'project.clone.intoEmpty': '{path}, an empty folder: the clone goes into it',
  'project.clone.hasFiles': '{path} already has files in it.',
  'project.clone.isFile': 'There is a file named {path}.',
  'project.clone.useFree': 'Use {name}',
  'project.clone.pickRepo': 'Pick a repository',
  'project.clone.typeAddress': 'Type an address',
  'project.clone.typeName': 'Type a folder name',
  'project.clone.otherName': 'Pick another name',
  'project.clone.noProfile.title': 'No Git profile yet',
  'project.clone.noProfile.text':
    'Make a Git profile in Settings and connect GitHub or GitLab to it, and its repositories show here.',
  'project.clone.noHosts.title': '{profile} has no integrations yet',
  'project.clone.noHosts.text':
    'Connect GitHub or GitLab to the Git profile {profile}, and its repositories show here.',
  'project.clone.gitOnly.title': '{profile} lists no repositories',
  'project.clone.gitOnly.text':
    'Its integrations sign in for Git only. Connect one with a sign-in to the host, and its repositories show here.',
  'project.clone.openSettings': 'Open Settings',
  'project.clone.enterAddress': 'Enter an address',
  'project.clone.hostsFailed': 'The integrations of {profile} could not be read: {reason}',

  // How a project looks: the dialog of its icon.
  'project.look.title': 'Project icon',
  'project.look.change': 'Change icon…',
  'project.look.changeOf': 'Change the icon of {name}',
});
