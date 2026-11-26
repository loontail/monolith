// English UI strings the pages over an account's settings files share (docs/design/redesign/
// context-tools.md 2.7-2.9, 5): whose a row is, why a file cannot be read or written, and the question
// before the user's own setup is changed.

import { area } from './area';

// The key prefixes this area owns.
export const tools = area(['tools.'], {
  'tools.account': 'Account',
  'tools.scope.all': 'All projects',
  'tools.locked': 'Set by your organization',

  // A settings file, as a sentence names it.
  'tools.file.of': '{file} of {project}',
  'tools.file.invalid': '{file} is not valid JSON, line {line}',
  'tools.file.notJson': '{file} is not valid JSON',
  'tools.file.duplicate': '{file} has the same key twice',
  'tools.file.tooLarge': '{file} is too large',
  'tools.file.readOnly': '{file} is marked read-only',
  'tools.file.link': '{file} is a link',
  'tools.file.busy': '{file} is open in another program',
  'tools.file.denied': '{file} cannot be opened here',
  'tools.file.changed': 'The file changed. Try again.',
  'tools.file.verify': 'The change could not be checked. Nothing was written.',
  'tools.file.gone': 'It is not there any more',
  'tools.file.notShown': 'The folder could not be opened',
  'tools.file.open': 'Open',
  'tools.file.showInFolder': 'Show in folder',

  'tools.ownSetup.title': 'Change your own {program} setup?',
  'tools.ownSetup.text': 'This account uses the setup of your own {program} on this computer.',
  'tools.ownSetup.change': 'Change',
});
