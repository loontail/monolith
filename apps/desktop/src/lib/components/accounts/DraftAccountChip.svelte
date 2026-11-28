<script lang="ts">
  // The account a new chat starts under, at the right of New chat's header, where a
  // chat's account is: its name, what is left of it when that is little or nothing, and the menu. A
  // pick here is this draft's, in this project; nothing else changes the account by itself. In a
  // narrow header only its mark shows; the name stays in its name and tooltip.
  import { untrack } from 'svelte';
  import { conditionOf } from '$lib/accounts/state.svelte';
  import { Button, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { limits } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';
  import AccountMenu from './AccountMenu.svelte';

  let {
    value,
    onpick,
  }: {
    /** The account that is chosen (`accounts.resolve`). */
    value: ProfileView;
    onpick: (id: ProfileId) => void;
  } = $props();

  const t = i18n.t;
  /** Under this width of the header the name goes, px (as a chat's). */
  const NARROW = 420;

  let account = $derived(value.profile.label);
  let condition = $derived(conditionOf(value));
  let note = $derived(
    condition.kind === 'low' ||
      condition.kind === 'reached' ||
      condition.kind === 'signedOut' ||
      condition.kind === 'signingIn'
      ? condition.text
      : null,
  );

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));

  let place = $state<HTMLElement | null>(null);
  let narrow = $state(false);
  $effect(() => {
    const header = place?.closest('[data-header]');
    if (!header) return;
    const watch = new ResizeObserver(() => (narrow = header.clientWidth < NARROW));
    watch.observe(header);
    return () => watch.disconnect();
  });
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Tip text={narrow ? (note === null ? account : `${account}, ${note}`) : ''}>
    {#snippet children({ props: tip })}
      <Button
        {...props}
        {...tip}
        size="sm"
        chevron
        class="max-w-[260px]"
        aria-label={note === null
          ? t('account.chip', { account })
          : t('account.chipState', { account, state: note })}
        data-draft-account={value.profile.id}
        data-measure="draft-account"
      >
        {#snippet leading()}<AccountMark account={value} size={18} />{/snippet}
        {#if !narrow}
          <span class="min-w-0 truncate">{account}</span>
          {#if note !== null}
            <span class="shrink-0 text-attention tabular-nums" data-account-note>{note}</span>
          {/if}
        {/if}
      </Button>
    {/snippet}
  </Tip>
{/snippet}

<span bind:this={place} class="flex min-w-0 shrink-0">
  <AccountMenu current={value} mode="new" align="end" offset={16} alignOffset={-11} {onpick} {chip} />
</span>
