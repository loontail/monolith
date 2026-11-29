// English UI strings for the names at a commit of the Git graph: their whole list under the pointer,
// their menus beyond those of the refs, the chats in a worktree beside its pill, and how a branch's
// pill says it stands with its upstream.

import { area } from './area';

// The key prefixes this area owns.
export const gitRefs = area(['git.refs.'], {
  'git.refs.names': 'Names at this commit',
  'git.refs.forwardTo': 'Fast-forward {branch} to this',
  'git.refs.branch': 'Branch {name}',
  'git.refs.chats': 'Chats in this worktree',
  'git.refs.chat': '{title}, {account}',
  'git.refs.ahead': '{n} to push to {upstream}',
  'git.refs.behind': '{n} to pull from {upstream}',
  'git.refs.both': '{ahead} to push to {upstream}, {behind} to pull',
  'git.refs.even': 'In sync with {upstream}',
});
