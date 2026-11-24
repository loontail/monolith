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
</script>

{#if profile}
  <ProfileAvatar label={profile.label} color={profile.color} {size} />
{:else if identity.kind === 'git'}
  <!-- Its profile is gone. -->
  <GitBranch class="shrink-0 text-faint" width={size} height={size} aria-hidden="true" />
{:else}
  <EyeOff class="shrink-0 text-faint" width={size} height={size} aria-hidden="true" />
{/if}
