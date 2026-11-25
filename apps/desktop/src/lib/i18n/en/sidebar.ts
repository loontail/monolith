// English UI strings for the sidebar: projects and their chat rows.

import { area } from './area';

// The key prefixes this area owns.
export const sidebar = area(['sidebar.', 'project.', 'chat.state.'], {
  'sidebar.label': 'Sidebar',
  'sidebar.newChat': 'New chat',
  'sidebar.search': 'Search chats',
  'sidebar.projects': 'Projects',
  'sidebar.addProject': 'Add project',
  'sidebar.addProjectHint': 'Add a project folder',
  'sidebar.background': 'Background',
  'sidebar.archived': 'Archived',

  'project.newChat': 'New chat in {name}',
  'project.actions': 'Actions for {name}',
  'project.missing': 'Folder not found',
  'project.noChats': 'No chats yet',
  'project.working': '{count} working',
  'project.waiting': '{count} need you',
  'project.failed': '{count} failed',
  'project.showAll': 'Show all ({count})',
  'project.showFewer': 'Show fewer',
  'project.reveal': 'Open in Explorer',
  'project.rename': 'Rename',
  'project.renameLabel': 'Project name',
  'project.showArchived': 'Show archived chats',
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

  'chat.state.working': 'Working',
  'chat.state.attention': 'Needs you',
  'chat.state.error': 'Error',
  'chat.state.interrupted': 'Interrupted',
  'chat.state.interruptedHint': 'Interrupted: Monolith closed during its turn. Your next message resumes it.',
  'chat.state.result': 'New result',
  'chat.state.idle': 'Idle',
});
