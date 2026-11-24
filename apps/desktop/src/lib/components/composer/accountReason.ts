// The reason line of a new chat's account (profiles.md 3.2): why `resolveAccount` chose it.

import type { AccountReason } from '$lib/chats';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';

export function reasonText(reason: AccountReason, t: (key: MessageKey, params?: Params) => string): string {
  switch (reason.kind) {
    case 'pick':
      return t('account.reason.pick');
    case 'project':
      return t('account.reason.project');
    case 'rule':
      return t('account.reason.rule', { pattern: reason.rule.pattern });
    case 'recent':
      return t('account.reason.recent');
    case 'default':
      return t('account.reason.default');
    case 'first':
      return t('account.reason.first');
  }
}
