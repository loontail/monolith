// English UI strings for worktree chats (W2-11; docs/design/worktrees.md): the home
// composer's Worktree chip, the create dialog, the branch in the header and the sidebar, and
// the removal dialog with its checks (BG-56).

import { area } from './area';

// The key prefixes this area owns.
export const worktrees = area(['worktree.'], {
  'worktree.chip': 'Worktree',
  'worktree.chip.on': 'New chat in a worktree: on',
  'worktree.chip.off': 'New chat in a worktree: off',
  'worktree.chip.hint': 'Runs the chat on a new branch in its own git worktree',
  'worktree.chip.loading': 'Reading the repository…',
  'worktree.chip.unavailable': 'Worktree unavailable: {reason}',
  'worktree.chip.ready': 'Starts in {branch}, made for the last refused start',
  'worktree.base': 'Base branch',
  'worktree.base.label': 'Base branch: {base}',
  'worktree.base.current': 'checked out',

  'worktree.problem.projectMissing': 'the project folder does not exist',
  'worktree.problem.notARepository': 'the project folder is not in a git repository',
  'worktree.problem.noCommits': 'the repository has no commit yet',
  'worktree.problem.gitMissing': 'git.exe was not found',
  'worktree.problem.gitTooOld': 'the installed git is too old',
  'worktree.problem.other': 'git could not read the repository',

  'worktree.create.title': 'New chat in a worktree',
  'worktree.create.body':
    'Dardanus makes a git worktree on a new branch and starts the chat there. The chat is not allowed to edit the project’s own checkout.',
  'worktree.create.loading': 'Reading the repository…',
  'worktree.create.branch': 'Branch',
  'worktree.create.fromBase': 'from',
  'worktree.create.folder': 'Folder',
  'worktree.create.ports': 'Ports',
  'worktree.create.portsValue': '{range} (PORT={start})',
  'worktree.create.git': 'git',
  'worktree.create.hooks': 'Hooks git will run',
  'worktree.create.hooksHint':
    '“git worktree add” runs these from the repository’s hooks folder, as your own git checkouts do.',
  'worktree.create.hooksPath': 'core.hooksPath is set to {value}',
  'worktree.create.noHooks': 'No hooks will run.',
  'worktree.create.hooksDir': 'Hooks folder: {dir}',
  'worktree.create.includes': 'Files copied from .worktreeinclude',
  'worktree.create.includesHint': 'Ignored files that match its patterns, so the worktree has them too.',
  'worktree.create.includesMore': 'and {count} more',
  'worktree.create.noIncludes': 'No .worktreeinclude files to copy.',
  'worktree.create.cli': 'Worktrees made by Claude Code',
  'worktree.create.cliHint':
    'These belong to Claude Code and are only listed here. Deleting one from its agent view removes its uncommitted changes.',
  'worktree.cli.locked': 'locked',
  'worktree.create.untrusted':
    'Trust the project folder first: creating the worktree runs the repository’s hooks, so nothing runs before you have reviewed the folder.',
  'worktree.create.review': 'Review folder…',
  'worktree.create.ownTrust': 'The new worktree’s folder asks for its own trust before the chat starts.',
  'worktree.create.confirm': 'Create and start',
  'worktree.create.error': 'Not created: {message}',
  'worktree.created.warning': 'The worktree was made, but git reported a problem: {message}',

  'worktree.badge': 'Worktree branch {branch}',
  'worktree.badge.removed': 'removed',
  'worktree.glyph': 'Worktree: {branch}',
  'worktree.glyph.removed': 'Worktree removed: {branch}',
  'worktree.openFolder': 'Open folder',
  'worktree.openFolderHint': 'The worktree in Explorer',
  'worktree.openFailed': 'The worktree folder could not be opened: {message}',
  'worktree.remove': 'Remove worktree…',
  'worktree.chat.removed': 'This chat’s worktree was removed',
  'worktree.removeHint': 'Checks for unsaved work first',

  'worktree.remove.title': 'Remove worktree {branch}?',
  'worktree.remove.body':
    'Dardanus deletes the worktree folder after these checks. Links inside it are removed as links; what they point to is never touched.',
  'worktree.remove.refused': 'It cannot be removed yet. Commit, move or delete the work listed below first.',
  'worktree.remove.cliHint':
    'Claude Code keeps a worktree it entered locked. Dardanus neither unlocks nor removes it: leave or remove it in Claude Code.',
  'worktree.remove.loading': 'Checking the worktree…',
  'worktree.remove.branchStays': 'The branch {branch} stays in the repository with its commits.',
  'worktree.remove.approvals': 'Approvals saved in this worktree’s settings go with it.',
  'worktree.remove.confirm': 'Remove worktree',
  'worktree.remove.ticked': 'Checked',
  'worktree.remove.error': 'Not removed: {message}',
  'worktree.remove.more': 'and {count} more',
  'worktree.removed': 'Worktree removed. The branch {branch} stays.',

  'worktree.check.changes.ok': 'No changed files',
  'worktree.check.changes.blocks': 'Changed files: {count}',
  'worktree.check.untracked.ok': 'No untracked files',
  'worktree.check.untracked.blocks': 'Untracked files: {count}',
  'worktree.check.submodules.ok': 'No uncommitted submodule work',
  'worktree.check.submodules.blocks': 'Submodules with uncommitted work: {count}',
  'worktree.check.commitsPastBase.ok': 'No commits past {base}',
  'worktree.check.commitsPastBase.warns': 'Commits past {base}: {count}. They stay on the branch.',
  'worktree.check.unpushed.ok': 'No unpushed commits',
  'worktree.check.unpushed.warns': 'Commits no remote has: {count}. They stay on the branch.',
  'worktree.check.liveChats.ok': 'No chat runs in it',
  'worktree.check.liveChats.blocks': 'Chats running in it: {count}. Stop them first.',
  'worktree.check.cliWorktrees.ok': 'No Claude Code worktrees inside it',
  'worktree.check.cliWorktrees.blocks':
    'Claude Code worktrees inside it: {count}. Remove them in Claude Code first.',
  'worktree.check.outsideSessions.unknown':
    'Sessions started outside Dardanus (a terminal, the agent view) cannot be seen. Close any that run in this folder.',
  'worktree.check.locked.ok': 'Not locked',
  'worktree.check.locked.blocks': 'Locked with “git worktree lock”: unlock it first',
  'worktree.check.savedApprovals.warns': 'This worktree has saved approvals; they go with it',
  'worktree.check.chats.warns': 'Chats in this worktree: {count}. They can only be read afterwards.',
  'worktree.check.unknown': 'This check could not run: {detail}',
  'worktree.check.other': '{id}',
});
