<script lang="ts">
  // One of the accounts, where a page is about one (Tools, Permissions): its avatar and name, and in
  // the rows its plan.
  import { planText } from '$lib/accounts/names';
  import { Button, Menu } from '$lib/components/ui';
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
  let current = $derived(accounts.live.find((view) => view.profile.id === value));
</script>

<Menu.Root kind="pick">
  <Menu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        size="sm"
        chevron
        class="max-w-[260px]"
        aria-label={current ? t('account.chip', { account: current.profile.label }) : t('account.account')}
        data-account-select={value}
        {...rest}
      >
        {#snippet leading()}
          {#if current}<AccountMark account={current} size={18} />{/if}
        {/snippet}
        <!-- As drawn: the name at the body's weight, 8 px from the picture and the chevron. -->
        <span class="mx-px min-w-0 truncate font-normal">
          {current?.profile.label ?? t('account.account')}
        </span>
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content align="end" maxPicks={8} label={t('account.account')}>
    <Menu.Picks {value} onchange={(id) => onchange(id)}>
      {#each accounts.live as view (view.profile.id)}
        <Menu.Pick value={view.profile.id} detail={planText(view)}>
          {#snippet leading()}<AccountMark account={view} size={26} />{/snippet}
          {view.profile.label}
        </Menu.Pick>
      {/each}
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>
