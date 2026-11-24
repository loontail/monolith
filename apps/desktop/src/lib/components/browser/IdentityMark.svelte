<script lang="ts">
  // The mark of an identity: the Git profile's letters on its colour, or the mark of one that
  // keeps nothing. Its name stands beside it.
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import type { Identity } from '$lib/browser/model';
  import { browser } from '$lib/stores';
  import ProfileAvatar from '../ProfileAvatar.svelte';

  let { identity, size = 14 }: { identity: Identity; size?: number } = $props();

  let profile = $derived(browser.profileOf(identity));
  /** A Git profile that is gone, or none. */
  let Icon = $derived(identity.kind === 'git' ? GitBranch : EyeOff);
</script>

{#if profile}
  <ProfileAvatar label={profile.label} color={profile.color} {size} />
{:else}
  <!-- Its own box: a menu sizes the icons of its rows. -->
  <span class="shrink-0" style:width="{size}px" style:height="{size}px">
    <Icon class="size-full text-faint" aria-hidden="true" />
  </span>
{/if}
