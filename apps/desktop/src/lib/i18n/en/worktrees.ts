// English UI strings for worktrees (docs/design/worktrees.md, docs/design/redesign/git.md 2.9): the
// home composer's Worktree chip, the dialog of a new worktree, and the removal dialog with its checks
// (BG-56).

import { area } from './area';

// The key prefixes this area owns.
export const worktrees = area(['worktree.'], {
  'worktree.chip': 'Worktree',
  'worktree.chip.on': 'New chat in a worktree: on',
  'worktree.chip.off': 'New chat in a worktree: off',
  'worktree.chip.hint': 'Runs the chat on a new branch in its own git worktree',
  'worktree.chip.loading': 'Reading the repository…',
  'worktree.chip.unavailable': 'Worktree unavailable: {reason}',
  'worktree.chip.ready': 'Starts in {branch}',
  'worktree.base': 'Base branch',
  'worktree.base.label': 'Base branch: {base}',
  'worktree.base.current': 'checked out',

  'worktree.problem.projectMissing': 'the project folder does not exist',
  'worktree.problem.notARepository': 'the project folder is not in a git repository',
  'worktree.problem.noCommits': 'the repository has no commit yet',
  'worktree.problem.gitMissing': 'git.exe was not found',
  'worktree.problem.gitTooOld': 'the installed git is too old',
  'worktree.problem.hooksUntrusted': 'the repository is outside the project, so nothing covers its hooks',
  'worktree.problem.other': 'git could not read the repository',

  'worktree.new.title': 'New worktree',
  'worktree.new.branch': 'Branch',
  'worktree.new.new': 'New',
  'worktree.new.existing': 'Existing',
  'worktree.new.name': 'Branch name',
  'worktree.new.from': 'From',
  'worktree.new.elsewhere': 'Checked out elsewhere',
  'worktree.new.taken': 'There is already a branch with this name',
  'worktree.new.badName': 'Not a valid name',
  'worktree.new.copies': 'Copies {files}',
  'worktree.new.runs': 'Runs',
  'worktree.new.none': 'No branch is free',
  'worktree.new.problem': 'No worktree can be made here: {reason}.',
  'worktree.new.create': 'Create',
  'worktree.new.untrusted': 'Trust the project folder first: git runs its hooks.',
  'worktree.new.review': 'Review folder…',
  'worktree.new.error': 'Not created: {message}',
  'worktree.created.warning': 'The worktree was made, but git reported a problem: {message}',

  'worktree.chat.removed': 'This chat’s worktree was removed',

  'worktree.remove.title': 'Remove the worktree {name}?',
  'worktree.remove.refused': 'It cannot be removed yet. Commit, move or delete the work listed below first.',
  'worktree.remove.checking': 'Checking the worktree',
  'worktree.remove.branchStays': 'The branch {branch} stays in the repository with its commits.',
  'worktree.remove.confirm': 'Remove',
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
  'worktree.check.unnamedCommits.ok': 'No commits without a branch',
  'worktree.check.unnamedCommits.blocks': 'Commits no branch holds: {count}',
  'worktree.check.unpushed.ok': 'No unpushed commits',
  'worktree.check.unpushed.warns': 'Commits no remote has: {count}. They stay on the branch.',
  'worktree.check.liveChats.ok': 'No chat runs in it',
  'worktree.check.liveChats.blocks': 'Chats running in it: {count}. Stop them first.',
  'worktree.check.cliWorktrees.ok': 'No Claude Code worktrees inside it',
  'worktree.check.cliWorktrees.blocks':
    'Claude Code worktrees inside it: {count}. Remove them in Claude Code first.',
  'worktree.check.outsideSessions.unknown':
    'Sessions started outside Monolith (a terminal, the agent view) cannot be seen. Close any that run in this folder.',
  'worktree.check.locked.ok': 'Not locked',
  'worktree.check.locked.blocks': 'Locked: unlock it first',
  'worktree.check.savedApprovals.warns': 'This worktree has saved approvals; they go with it',
  'worktree.check.chats.warns': 'Chats in this worktree: {count}. They can only be read afterwards.',
  'worktree.check.unknown': 'This check could not run: {detail}',
  'worktree.check.other': '{id}',
});
