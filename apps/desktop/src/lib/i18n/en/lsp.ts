// English UI strings for the language-server manager (W4-12): Settings › Language servers and
// the first-open prompt.

import { area } from './area';

export const lsp = area(['lsp.'], {
  'lsp.section': 'Language servers',
  'lsp.section.body':
    'Code intelligence for the editor. Monolith downloads a server only when you click, from its publisher, and checks every file before it runs.',
  'lsp.unavailable': 'Language servers are managed by the desktop app.',
  'lsp.loading': 'Reading the language servers…',
  'lsp.loadFailed': 'The list could not be read: {message}',
  'lsp.retry': 'Try again',
  'lsp.noNetwork': 'Nothing is downloaded or checked until you click.',
  'lsp.checkUpdates': 'Check for updates',
  'lsp.checking': 'Checking…',
  'lsp.lastCheck': 'Last checked {when}.',
  'lsp.neverChecked': 'Never checked.',
  'lsp.diskUse': 'Downloaded servers use {size}.',
  'lsp.checkOnStart': 'Check for language-server updates when Monolith starts',
  'lsp.checkOnStartHint':
    'Off by default. At most once a day; a newer version still installs only when you click.',
  'lsp.servers': 'Servers',
  'lsp.runtimes': 'Runtimes',
  'lsp.runtimeFor': 'Runs the servers published on npm.',

  'lsp.status.notInstalled': 'Not installed',
  'lsp.status.installed': 'Installed',
  'lsp.status.downloading': 'Downloading {percent}%',
  'lsp.status.verifying': 'Verifying',
  'lsp.status.extracting': 'Unpacking',
  'lsp.status.installing': 'Installing with npm',
  'lsp.status.done': 'Finishing',
  'lsp.status.unavailable': 'No download for this platform',
  'lsp.status.update': '{version} available',
  'lsp.status.updateUnverified': '{version} available, cannot be verified',

  'lsp.download': 'Download',
  'lsp.downloadNamed': 'Download {name}',
  'lsp.remove': 'Remove',
  'lsp.removeNamed': 'Remove {name}',
  'lsp.reinstall': 'Reinstall',
  'lsp.cancel': 'Cancel',
  'lsp.cancelNamed': 'Cancel the download of {name}',
  'lsp.installUpdate': 'Install {version}',
  'lsp.useInstalled': 'Use installed',
  'lsp.inUse': 'In use',
  'lsp.notReviewed': 'Not in Monolith’s reviewed catalog; checked with the publisher’s own digest.',

  'lsp.downloadSize': '{size} download',
  'lsp.diskSize': '{size} on disk',
  'lsp.from': 'From {source}',
  'lsp.needs': 'Needs {runtime} {min} or later',
  'lsp.needsMissing': 'Needs {runtime} {min} or later, not set up yet',
  'lsp.checks': 'Verified with {checks}',
  'lsp.check.hash': 'the pinned hash',
  'lsp.check.githubDigest': 'GitHub’s digest',
  'lsp.check.sha256File': 'the publisher’s checksums',
  'lsp.check.minisign': 'the publisher’s signature',
  'lsp.check.npmRegistry': 'the npm registry',
  'lsp.check.npmLockfile': 'a reviewed lockfile',
  'lsp.found': 'Also installed {via}:',
  'lsp.via.path': 'on PATH',
  'lsp.via.folder': 'in its own folder',
  'lsp.via.rustup': 'with rustup',
  'lsp.via.npmGlobal': 'with npm',
  'lsp.offList':
    '{name} is licensed under {licence}, which is not one of the licences Monolith itself ships under. It is downloaded from {source} and runs as a separate program.',
  'lsp.offListDeps':
    '{name} brings dependencies licensed under {licences}, which is not one of the licences Monolith itself ships under. It is downloaded from {source} and runs as a separate program.',

  'lsp.installed': '{name} is installed.',
  'lsp.installFailed': '{name} was not installed: {message}',
  'lsp.removed': '{name} was removed ({size} freed).',
  'lsp.updatesFound': 'Newer versions found: {count}.',
  'lsp.upToDate': 'Every language server is up to date.',

  'lsp.prompt.label': 'Language server',
  'lsp.prompt.title': 'Install the {language} language server ({name}, {licence}, {size})?',
  'lsp.prompt.from':
    'From {source}. Monolith checks it before it runs; nothing is downloaded until you choose.',
  'lsp.prompt.found': 'Already installed:',
  'lsp.prompt.download': 'Download and use',
  'lsp.prompt.useInstalled': 'Use installed',
  'lsp.prompt.notNow': 'Not now',
  'lsp.prompt.never': 'Never for {language}',
  'lsp.prompt.close': 'Close',
});
