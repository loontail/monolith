// What one account is at the moment, in a word or two:
// the chips and the menu say the same, the menu's rows with the window it is about. It only informs:
// nothing orders, hides or disables an account by it (hard constraint 5).

import { i18n } from '$lib/i18n/index.svelte';
import type { ProfileView } from '$lib/runtime/types';
import { cli, limits, link } from '$lib/stores';
import { limitText, limitWord } from './limits';
import { PROGRAM } from './names';
import { programOf } from './program';
import { signedOut } from './signin';

export type AccountCondition =
  | { kind: 'fine' }
  /** `named` says which window where nothing else does: "Week: 9% left" beside "9% left". */
  | { kind: 'low'; text: string; named: string }
  | { kind: 'reached'; text: string }
  | { kind: 'signedOut' | 'signingIn' | 'removed' | 'program'; text: string };

export function conditionOf(view: ProfileView): AccountCondition {
  const t = i18n.t;
  if (view.removed) return { kind: 'removed', text: t('account.removed') };
  if (link.busy(view.profile.id)) return { kind: 'signingIn', text: t('account.signingIn') };
  const program = programOf(cli.info);
  if (program.state === 'missing')
    return { kind: 'program', text: t('account.programMissing', { program: PROGRAM }) };
  if (program.state === 'old')
    return { kind: 'program', text: t('account.programOld', { program: PROGRAM }) };
  if (signedOut(view)) return { kind: 'signedOut', text: t('account.signedOut') };
  const state = limits.state(view.profile.id);
  const text = limitText(state, limits.now, t);
  if (text === null) return { kind: 'fine' };
  if (state.kind === 'reached') return { kind: 'reached', text };
  return { kind: 'low', text, named: limitWord(state, limits.now, t) ?? text };
}
