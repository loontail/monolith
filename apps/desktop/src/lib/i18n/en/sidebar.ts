// English UI strings for projects, and the state of a chat.

import { area } from './area';

// The key prefixes this area owns.
export const sidebar = area(['sidebar.', 'project.', 'chat.state.'], {
  'sidebar.newChat': 'New chat',

  'project.missing': 'Folder not found',
  'project.reveal': 'Open in Explorer',
  'project.rename': 'Rename',
  'project.renameLabel': 'Project name',
  'project.remove': 'Remove from Monolith',
  'project.removeBlocked': 'Has {count} chats; only empty projects can go',
  'project.removeTitle': 'Remove “{name}” from Monolith?',
  'project.removeBody': 'Monolith forgets this project. The folder and its files stay where they are.',
  'project.removeConfirm': 'Remove',
  'project.alreadyAdded': '“{name}” is already in your projects.',
  'project.error.picker': 'The folder picker could not open: {message}',
  'project.error.add': 'The folder could not be added: {message}',
  'project.error.rename': 'The project could not be renamed: {message}',
  'project.error.remove': 'The project could not be removed: {message}',
  'project.error.inUse': '“{name}” still has chats, so it stays.',
  'project.error.reveal': 'The folder could not be opened: {message}',

  'chat.state.interruptedHint': 'Interrupted: Monolith closed during its turn. Your next message resumes it.',
});
