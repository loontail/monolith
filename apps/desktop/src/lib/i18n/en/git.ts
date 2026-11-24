// English UI strings for the Git view (W4-04; docs/design/ide-layout.md §6): the panel's
// repository list, a repository's tab with its commit graph, details and diffs, the commit
// box, branches and the hooks dialog.

import { area } from './area';

// The key prefixes this area owns.
export const git = area(['git.'], {
  'git.detached': 'detached at {id}',
  'git.ahead': '{count} ahead of the upstream (local refs)',
  'git.behind': '{count} behind the upstream (local refs)',
  'git.unreadable': 'status unreadable',
  'git.openTab': 'Open {name} in a tab',
  'git.history': 'History',
  'git.clean': 'No changes',
  'git.retry': 'Retry',

  'git.kind.nested': 'nested',
  'git.kind.submodule': 'submodule',
  'git.kind.worktree': 'worktree',
  'git.kind.cliWorktree': 'CLI worktree',
  'git.kind.external': 'external worktree',

  'git.panel.count': 'Repositories: {count} in {folder}',
  'git.panel.loading': 'Looking for repositories…',
  'git.panel.failed': 'The repositories could not be listed',
  'git.panel.refresh': 'Refresh (local only)',
  'git.panel.none': 'No git repository in this folder.',
  'git.refused.dataRoot':
    "This repository is inside Monolith's data folder, so Monolith shows nothing of it.",
  'git.refused.denied':
    'Monolith does not open this repository, so it shows nothing of it. The repository is protected, or it links to a place Monolith does not read.',
  'git.refused.unavailable': 'This repository is gone or could not be read, so Monolith shows nothing of it.',
  'git.panel.clean': 'Clean: {count}',
  'git.panel.more': 'and {count} more',

  'git.changes.conflicts': 'Conflicts',
  'git.changes.staged': 'Staged',
  'git.changes.unstaged': 'Changes',
  'git.changes.stageAll': 'Stage all',
  'git.changes.unstageAll': 'Unstage all',
  'git.changes.stage': 'Stage {name}',
  'git.changes.unstage': 'Unstage {name}',
  'git.changes.byChat': 'Changed by this chat',
  'git.changes.untracked': 'Untracked',
  'git.changes.more': '{count} more in this group',
  'git.changes.hidden': '{count} more files not listed',
  'git.changes.count': 'Changed files: {count}',

  'git.commit.placeholder': 'Commit message',
  'git.commit.amendPlaceholder': 'New message for the last commit',
  'git.commit.message': 'Commit message',
  'git.commit.button': 'Commit',
  'git.commit.amend': 'Amend',
  'git.commit.options': 'Commit options',
  'git.commit.amendToggle': 'Amend last commit',
  'git.commit.nothingStaged': 'Stage changes first',

  'git.hooks.title': '{action} runs git hooks',
  'git.hooks.body':
    'These hooks of {repo} run as programs on your computer. Nothing runs until you choose to.',
  'git.hooks.untrusted': 'This folder is not trusted yet. Review it first; nothing runs from the review.',
  'git.hooks.outside':
    'This folder is outside the project, so Monolith cannot run its hooks. Use your own terminal.',
  'git.hooks.review': 'Review folder…',
  'git.hooks.run': 'Run with these hooks',
  'git.hooks.action.stage': 'Staging',
  'git.hooks.action.unstage': 'Unstaging',
  'git.hooks.action.commit': 'Committing',
  'git.hooks.action.amend': 'Amending',
  'git.hooks.action.switch': 'Switching branch',
  'git.hooks.action.branchCreate': 'Creating a branch',

  'git.diff.pick': 'Pick a file to see its diff.',
  'git.diff.loading': 'Reading the diff…',
  'git.diff.binary': 'Binary file: no lines to show.',
  'git.diff.empty': 'No line changes.',
  'git.diff.truncated': 'The diff is cut here (4 MiB).',

  'git.graph.label': 'Commits',
  'git.age.now': 'now',
  'git.age.minutes': '{count} min ago',
  'git.age.hours': '{count} h ago',
  'git.age.yesterday': 'yesterday',
  'git.age.days': '{count} days ago',
  'git.age.date': '{date}',

  'git.details.loading': 'Reading the commit…',
  'git.details.branchHere': 'New branch here…',
  'git.details.author': 'Author',
  'git.details.committer': 'Committer',
  'git.details.id': 'Commit',
  'git.details.copy': 'Copy the commit id',
  'git.details.parents': 'Parents',
  'git.details.files': 'Files: {count}',
  'git.details.filesLabel': 'Changed files',
  'git.details.filesTruncated': 'More files changed; the first 3000 are listed.',

  'git.branch.title': 'New branch',
  'git.branch.at': 'Starts at {at}. No upstream is set; nothing is pushed.',
  'git.branch.placeholder': 'feature/name',
  'git.branch.name': 'Branch name',
  'git.branch.switch': 'Switch to it',
  'git.branch.create': 'Create branch',

  'git.refs.branches': 'Branches',
  'git.refs.remotes': 'Remote branches',
  'git.refs.tags': 'Tags',
  'git.refs.worktrees': 'Worktrees',
  'git.refs.gone': 'upstream gone',
  'git.refs.switch': 'Switch',
  'git.refs.inWorktree': 'in a worktree',

  'git.scope.all': 'All branches and tags',
  'git.scope.local': 'Local branches',
  'git.scope.head': 'Current branch only',

  'git.tab.loading': 'Reading the repository…',
  'git.tab.gone': '{path} is no longer a repository of this project.',
  'git.tab.branchMenu': 'Switch branch',
  'git.tab.newBranch': 'New branch…',
  'git.tab.toPush': '{count} to push',
  'git.tab.filter': 'Filter commits',
  'git.tab.clearFilter': 'Clear the filter',
  'git.tab.scope': 'Which branches',
  'git.tab.loadingLog': 'Reading the history…',
  'git.tab.noMatches': 'No commit matches.',
  'git.tab.noCommits': 'No commits yet.',
  'git.tab.working': 'Uncommitted changes · {count} files',
  'git.tab.showing': 'The latest {count} commits.',
  'git.tab.more': 'Show {count} more',
  'git.tab.divider': 'Resize the details',
  'git.tab.closeDetails': 'Close the details',

  'git.switch.title': 'Switch to {branch}?',
  'git.switch.dirty':
    'Changed files: {count}. git carries them to the branch when it can, and refuses (changing nothing) when they would be overwritten.',
  'git.switch.confirm': 'Switch',
});
