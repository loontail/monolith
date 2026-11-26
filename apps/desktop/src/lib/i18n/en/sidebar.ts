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
});
