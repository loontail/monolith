<script lang="ts">
  // One of the accounts, where a page is about one (Tools, Permissions): a select with the avatar and
  // name, and in the rows the plan.
  import { planText } from '$lib/accounts/names';
  import { Select } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  let {
    value,
    onchange,
    ...rest
  }: { value: ProfileId | null; onchange: (id: ProfileId) => void; [data: `data-${string}`]: unknown } =
    $props();

  const t = i18n.t;
  let items = $derived(
    accounts.live.map((view) => ({
      value: view.profile.id,
      label: view.profile.label,
      detail: planText(view),
    })),
  );
</script>

{#snippet mark(id: ProfileId, size: 18 | 24)}
  {@const view = accounts.live.find((one) => one.profile.id === id)}
  {#if view}<AccountMark account={view} {size} />{/if}
{/snippet}

<Select
  {value}
  label={t('account.account')}
  placeholder={t('account.account')}
  {items}
  {mark}
  onchange={(id) => onchange(id)}
  class="max-w-pick"
  data-account-select={value}
  {...rest}
/>
