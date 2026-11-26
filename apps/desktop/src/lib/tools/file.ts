// A settings file in words (docs/design/redesign/context-tools.md 2.7, 5): which one, and why it cannot
// be read or written.

import { visibleLine } from '$lib/cards/visibleText';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { CommandError, FileProblem, RuleRow } from '$lib/runtime/types';

type Translate = (key: MessageKey, params?: Params) => string;
/** A file with whose it is. */
type Named = Pick<FileProblem, 'place' | 'scope'> | Pick<RuleRow, 'place' | 'scope'>;

/** "settings.json of atlas"; the organization's by its whole place. */
export function fileName(t: Translate, { place, scope }: Named): string {
  if (scope.kind === 'managed') return visibleLine(place);
  const file = visibleLine(place.split(/[\\/]/u).at(-1) ?? place);
  return scope.label === '' ? file : t('tools.file.of', { file, project: visibleLine(scope.label) });
}

const REASONS: Readonly<Record<string, MessageKey>> = {
  settingsDuplicate: 'tools.file.duplicate',
  settingsTooLarge: 'tools.file.tooLarge',
  settingsReadOnly: 'tools.file.readOnly',
  settingsLink: 'tools.file.link',
  settingsBusy: 'tools.file.busy',
  denied: 'tools.file.denied',
  // A project's folder that did not answer in time (a share whose server is gone).
  unavailable: 'tools.file.denied',
};

/** Why a file cannot be read. */
export function problemText(t: Translate, problem: FileProblem): string {
  const file = fileName(t, problem);
  if (problem.code === 'settingsInvalid') {
    return problem.line === null
      ? t('tools.file.notJson', { file })
      : t('tools.file.invalid', { file, line: problem.line });
  }
  return t(REASONS[problem.code] ?? 'tools.file.denied', { file });
}

/** Why a change of a file did nothing. */
export function refusalText(t: Translate, named: Named, error: CommandError): string {
  switch (error.code) {
    case 'settingsChanged':
      return t('tools.file.changed');
    case 'settingsVerify':
      return t('tools.file.verify');
    case 'settingsInvalid':
      return t('tools.file.notJson', { file: fileName(t, named) });
    case 'notFound':
      return t('tools.file.gone');
    case 'notShown':
      return t('tools.file.notShown');
    case 'managed':
      return t('tools.locked');
    default: {
      const reason = REASONS[error.code ?? ''];
      return reason ? t(reason, { file: fileName(t, named) }) : error.message;
    }
  }
}
