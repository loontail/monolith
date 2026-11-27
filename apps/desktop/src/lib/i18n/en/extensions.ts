// English UI strings for where a chat's servers, skills and agents come from (W3-02a, W3-02c;
// docs/design/extensions.md): the source words of the timeline's rows and of the `/` menu.
// Neutral words for sources (C6); nothing offers another account (C5).

import { area } from './area';

// The key prefixes this area owns.
export const extensions = area(['extensions.'], {
  'extensions.source.project': 'This project (shared)',
  'extensions.source.local': 'This project (yours)',
  'extensions.source.user': 'Your settings',
  'extensions.source.plugin': 'Plugin',
  'extensions.source.connector': 'Account connector',
  'extensions.source.organization': 'Organization',
  'extensions.source.chat': 'This chat',
  'extensions.source.agent': 'Agent',
  // W3-02c: the `/` menu's groups and the timeline's source chips.
  'extensions.chip.plugin': 'Plugin {name}',
  'extensions.chip.builtin': 'Built-in',
  'extensions.chip.project': 'This project',
  'extensions.chip.user': 'Yours',
  'extensions.chip.organization': 'Organization',
  'extensions.chip.chat': 'This chat',
  'extensions.chip.skill.plugin': '({name})',
  'extensions.chip.skill.account': '(your account)',
  'extensions.chip.skill.project': '(this project)',
  'extensions.chip.skill.user': '(yours)',
  'extensions.chip.skill.organization': '(your organization)',
});
