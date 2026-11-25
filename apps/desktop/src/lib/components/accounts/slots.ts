// Account-row badge slot (W2-12): badges after an account's label in Settings › AI accounts,
// e.g. the Policy badge. A WP adds its component and one line in the list. A badge names
// its own account only: nothing here may offer or suggest another account (C5).

import type { ProfileView } from '$lib/runtime/types';
import type { Slot } from '$lib/slots';
import AccountPolicyBadge from '../policy/AccountPolicyBadge.svelte';

export interface AccountRowProps {
  /** The account the row shows. */
  view: ProfileView;
}

export const ACCOUNT_ROW_BADGES: Slot<AccountRowProps> = [{ id: 'policy', component: AccountPolicyBadge }];
