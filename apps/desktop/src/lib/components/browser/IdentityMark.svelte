<script lang="ts">
  // The mark of an identity: the browser profile's, or that of one that keeps nothing. Its name stands
  // beside it, but where the mark stands alone.
  import { signOf } from '@monolith/design-system/identity';
  import type { Identity } from '$lib/browser/model';
  import { BrowserProfileMark } from '@monolith/design-system';
  import { CircleDashed, EyeOff } from '@monolith/design-system/icons';
  import { browser } from '$lib/stores';
  import { identityName } from './identity';

  let {
    identity,
    size = 18,
    alone = false,
  }: { identity: Identity; size?: 18 | 20 | 24; alone?: boolean } = $props();

  let profile = $derived(browser.profileOf(identity));
  /** A profile that is gone, or none. */
  let Icon = $derived(identity.kind === 'profile' ? CircleDashed : EyeOff);
</script>

{#if profile}
  <BrowserProfileMark label={profile.label} color={profile.color} {...signOf(profile)} {size} {alone} />
{:else}
  <!-- Its own box: a menu sizes the icons of its rows. -->
  <span
    class="grid shrink-0 place-items-center"
    style:width="{size}px"
    style:height="{size}px"
    role={alone ? 'img' : undefined}
    aria-label={alone ? identityName(identity) : undefined}
  >
    <!-- As large as a mark looks: Private's eye is 22 beside marks of 24. -->
    <Icon size={size - 2} class="text-faint" />
  </span>
{/if}
