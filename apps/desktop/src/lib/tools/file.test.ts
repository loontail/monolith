// A settings file in words (docs/design/redesign/context-tools.md 5).

import { expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { FileProblem, ToolScopeKind } from '$lib/runtime/types';
import { fileName, problemText, refusalText } from './file';

const t = i18n.t;
const problem = (kind: ToolScopeKind, code: string, line: number | null = null): FileProblem => ({
  file: { kind: 'user' },
  scope: { kind, projectId: null, label: kind === 'user' || kind === 'managed' ? '' : 'atlas' },
  place: kind === 'managed' ? 'HKLM\\SOFTWARE\\x' : 'C:\\src\\atlas\\.claude\\settings.json',
  code,
  line,
});

it('names the file and its project', () => {
  expect(fileName(t, problem('user', ''))).toBe('settings.json');
  expect(fileName(t, problem('project', ''))).toBe('settings.json of atlas');
  expect(fileName(t, problem('managed', ''))).toBe('HKLM\\SOFTWARE\\x');
  const odd = {
    ...problem('project', ''),
    scope: { kind: 'project' as const, projectId: null, label: 'at\nl\u202eas' },
  };
  expect(fileName(t, odd)).toBe('settings.json of at⟨U+000A⟩l⟨U+202E⟩as');
});

it('says why a file cannot be read', () => {
  const said = [
    ['settingsInvalid', 'settings.json of atlas is not valid JSON, line 12'],
    ['settingsDuplicate', 'settings.json of atlas has the same key twice'],
    ['settingsTooLarge', 'settings.json of atlas is too large'],
    ['settingsLink', 'settings.json of atlas is a link'],
    ['settingsBusy', 'settings.json of atlas is open in another program'],
    ['denied', 'settings.json of atlas cannot be opened here'],
    ['unavailable', 'settings.json of atlas cannot be opened here'],
    ['something new', 'settings.json of atlas cannot be opened here'],
  ];
  for (const [code = '', words] of said) expect(problemText(t, problem('project', code, 12))).toBe(words);
  expect(problemText(t, problem('user', 'settingsInvalid'))).toBe('settings.json is not valid JSON');
});

it('says why a click did nothing', () => {
  const at = problem('local', '');
  const said = [
    ['settingsChanged', 'The file changed. Try again.'],
    ['settingsReadOnly', 'settings.json of atlas is marked read-only'],
    ['settingsLink', 'settings.json of atlas is a link'],
    ['settingsInvalid', 'settings.json of atlas is not valid JSON'],
    ['settingsVerify', 'The change could not be checked. Nothing was written.'],
    ['notShown', 'The folder could not be opened'],
    ['managed', 'Set by your organization'],
    ['notFound', 'It is not there any more'],
    ['signInRunning', 'as the core says it'],
  ];
  for (const [code = '', words] of said)
    expect(refusalText(t, at, { kind: 'refused', code, message: 'as the core says it' })).toBe(words);
});
