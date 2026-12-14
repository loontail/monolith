<script lang="ts">
  // An account's avatar, by its view.
  import { signOf } from '@monolith/design-system/identity';
  import { accountLetter } from '$lib/accounts/names';
  import { AccountAvatar, type AccountAvatarProps } from '@monolith/design-system';
  import type { ProfileView } from '$lib/runtime/types';

  let {
    account,
    size,
  }: {
    account: Pick<ProfileView, 'profile' | 'glyph' | 'emoji' | 'letters'>;
    size: NonNullable<AccountAvatarProps['size']>;
  } = $props();
</script>

<AccountAvatar
  letter={accountLetter(account.profile.label)}
  color={account.profile.color}
  {...signOf(account)}
  {size}
/>
