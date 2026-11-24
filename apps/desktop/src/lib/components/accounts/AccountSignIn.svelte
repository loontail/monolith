<script lang="ts">
  // An account row's sign-in line (the footer, the composer; profiles.md T2-T3): "Signed in"
  // or, for any other live state, "Sign in" in the needs-you colour with its icon. It comes
  // from the live view (`profiles_list`) only, never from the pin, and it offers no other
  // account (hard constraint 5).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import { rowSignIn } from '$lib/accounts/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let { view, class: className }: { view: Pick<ProfileView, 'signIn' | 'removed'>; class?: string } =
    $props();
  let state = $derived(rowSignIn(view));
</script>

<span
  class={cn(
    'flex min-w-0 items-center gap-1 text-[11.5px] leading-4',
    state === 'signedIn' ? 'text-muted-foreground' : 'text-state-attention',
    className,
  )}
  data-sign-in={state}
>
  {#if state === 'signIn'}
    <CircleAlert class="size-3 shrink-0 text-state-attention" strokeWidth={2.25} aria-hidden="true" />
  {/if}
  <span class="truncate">{state === 'signedIn' ? i18n.t('account.signedIn') : i18n.t('account.signIn')}</span>
</span>
