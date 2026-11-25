// What an identity is called: the Git profile's label, "Private", or, when its profile is gone,
// that it is.

import type { Identity } from '$lib/browser/model';
import { i18n } from '$lib/i18n/index.svelte';
import { browser } from '$lib/stores';

export function identityName(identity: Identity): string {
  if (identity.kind === 'git') return browser.profileOf(identity)?.label ?? i18n.t('browser.identity.gone');
  return identity.kind === 'private' ? i18n.t('browser.identity.private') : i18n.t('browser.identity.local');
}
