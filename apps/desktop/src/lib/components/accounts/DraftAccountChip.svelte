<script lang="ts">
  // The account a new chat starts under (docs/design/redesign/accounts-settings.md 2.14). A pick here is
  // this draft's, in this project; nothing else changes the account by itself.
  import { untrack } from 'svelte';
  import { shortName } from '$lib/accounts/names';
  import { conditionOf } from '$lib/accounts/state.svelte';
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { accounts, limits } from '$lib/stores';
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
  let name = $derived(shortName(value, accounts.live));
  let condition = $derived(conditionOf(value));
  let note = $derived(
    condition.kind === 'low' ||
      condition.kind === 'reached' ||
      condition.kind === 'signedOut' ||
      condition.kind === 'signingIn'
      ? condition.text
      : null,
  );
  let account = $derived(value.profile.label);

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Button
    {...props}
    variant="outline"
    size="chip"
    chevron
    class="max-w-[260px]"
    aria-label={note === null
      ? t('account.chip', { account })
      : t('account.chipState', { account, state: note })}
    data-draft-account={value.profile.id}
    data-measure="draft-account"
  >
    {#snippet leading()}<AccountMark account={value} size={18} />{/snippet}
    <span class="min-w-0 truncate">{name}</span>
    {#if note !== null}
      <span class="shrink-0 text-attention tabular-nums" data-account-note>{note}</span>
    {/if}
  </Button>
{/snippet}

<AccountMenu current={value} mode="new" align="start" offset={4} {onpick} {chip} />
