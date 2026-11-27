// Why a change of Settings, Tools did nothing, in the app's words (context-tools.md 2.7, 2.8, 6.11):
// the settings writer's codes through `refusalText`, the others here; a code the app does not know
// shows the core's message (cleaned there).

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { CommandError } from '$lib/runtime/types';
import { refusalText } from './file';
import type { ToolRow } from './port';

type Translate = (key: MessageKey, params?: Params) => string;

const CODES: Readonly<Record<string, MessageKey>> = {
  hookHoldsKey: 'tools.error.hookHoldsKey',
  hookForm: 'tools.error.hookForm',
  hookEvent: 'tools.error.hookEvent',
  hookMatcher: 'tools.error.hookMatcher',
  hookCommand: 'tools.error.hookCommand',
  policyLocked: 'tools.locked',
  unknownRow: 'tools.file.gone',
  skillName: 'tools.error.skillName',
  skillExists: 'tools.error.skillExists',
  noSkill: 'tools.error.noSkill',
  skillTooMany: 'tools.error.skillTooMany',
  skillTooLarge: 'tools.error.skillTooLarge',
  skillLink: 'tools.error.skillLink',
  noRecycleBin: 'tools.error.noRecycleBin',
  inUse: 'tools.error.inUse',
  trustRequired: 'tools.error.trustRequired',
  planNotShown: 'tools.error.planNotShown',
  commandNotShown: 'tools.error.planNotShown',
  entryExpired: 'tools.error.entryExpired',
  registryOff: 'tools.error.registryOff',
  registryUrl: 'tools.error.registryUrl',
  registryExists: 'tools.error.registryExists',
  bannedHost: 'tools.error.bannedHost',
  timeout: 'tools.error.timeout',
  network: 'tools.error.network',
  signInRunning: 'tools.error.signInRunning',
  mcpSignInRunning: 'tools.error.signInRunning',
  notSignedIn: 'tools.error.notSignedIn',
};

/** Why a change failed; `row` names the file a settings error is about. */
export function failureText(
  t: Translate,
  row: Pick<ToolRow, 'place' | 'scope'> | null,
  error: CommandError,
): string {
  const key = CODES[error.code ?? ''];
  if (key) return t(key);
  if (row) return refusalText(t, { place: row.place ?? '', scope: row.scope }, error);
  return error.message;
}
