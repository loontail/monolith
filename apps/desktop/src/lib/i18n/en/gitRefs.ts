// English UI strings for the names at a commit of the Git graph: their whole list under the pointer,
// their menus beyond those of the refs, and the chats in a worktree beside its pill.

import { area } from './area';

// The key prefixes this area owns.
export const gitRefs = area(['git.refs.'], {
  'git.refs.names': 'Names at this commit',
  'git.refs.forwardTo': 'Fast-forward {branch} to this',
  'git.refs.branch': 'Branch {name}',
  'git.refs.chats': 'Chats in this worktree',
  'git.refs.chat': '{title}, {account}',
});
