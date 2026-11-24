<script lang="ts">
  // The home composer's account chip (W3-04, profiles.md 3.2, T1). A pick here chooses the
  // account of this draft only: it never changes the global default (the footer's "New
  // chats use" does). The menu lists the live accounts with their sign-in state and plan,
  // never their usage or limits, in a fixed order (C5); the chosen row says why it is
  // chosen (the reason line). A signed-out account stays chosen: Send then reads "Sign in
  // to <account>". The checkbox sets the project's own default account.
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import FolderCog from '@lucide/svelte/icons/folder-cog';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { planLabel, rowSignIn } from '$lib/accounts/model';
  import type { AccountReason } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { accounts, addAccount, ui } from '$lib/stores';
  import AccountSignIn from '../accounts/AccountSignIn.svelte';
  import ProfileAvatar from '../ProfileAvatar.svelte';
  import { reasonText } from './accountReason';

  let {
    chosen,
    reason,
    project,
    onPick,
  }: {
    /** The account the chat starts with (`resolveAccount`). */
    chosen: ProfileView;
    reason: AccountReason;
    /** The project the chat starts in, for the project-default checkbox. */
    project: { id: string; name: string } | null;
    onPick: (id: ProfileId) => void;
  } = $props();
  const t = i18n.t;

  let signedIn = $derived(rowSignIn(chosen) === 'signedIn');
  let why = $derived(reasonText(reason, t));
  let projectDefault = $derived(project ? accounts.projectDefault(project.id) : null);
  let isProjectDefault = $derived(projectDefault === chosen.profile.id);

  const chip =
    'flex h-8 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12.5px] text-body transition-colors duration-150 hover:border-border-strong hover:bg-hover hover:text-foreground aria-expanded:bg-hover';

  function toggleProjectDefault(on: boolean): void {
    if (!project) return;
    void accounts.setProjectDefault(project.id, on ? chosen.profile.id : null);
  }
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        class={chip}
        aria-label={t('account.chip.label', { account: chosen.profile.label, reason: why })}
        title={why}
        data-home-account={chosen.profile.id}
        data-account-reason={reason.kind}
      >
        <ProfileAvatar label={chosen.profile.label} color={chosen.profile.color} size={16} />
        <span class="truncate">{chosen.profile.label}</span>
        {#if !signedIn}
          <CircleAlert class="size-3.5 shrink-0 text-state-attention" aria-hidden="true" />
          <span class="sr-only">{t('account.signIn')}</span>
        {/if}
        <ChevronDown class="size-3 shrink-0 text-faint" />
      </button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="top" align="start" class="w-72">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>{t('account.chip.heading')}</DropdownMenu.GroupHeading>
      {#each accounts.live as item (item.profile.id)}
        {@const selected = item.profile.id === chosen.profile.id}
        {@const plan = planLabel(item.account.plan)}
        <DropdownMenu.Item
          class="h-auto min-h-10 items-start py-1.5"
          data-account-row={item.profile.id}
          onSelect={() => onPick(item.profile.id)}
        >
          <ProfileAvatar class="mt-0.5" label={item.profile.label} color={item.profile.color} size={18} />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13px] leading-4 text-foreground">{item.profile.label}</span>
            <span class="flex min-w-0 items-center gap-1">
              {#if plan}
                <span class="shrink-0 text-[11.5px] leading-4 text-muted-foreground">{plan} ·</span>
              {/if}
              <AccountSignIn view={item} />
            </span>
            {#if selected}
              <span class="block truncate text-[11.5px] leading-4 text-faint" data-reason-line>{why}</span>
            {/if}
          </span>
          {#if selected}<Check class="mt-0.5 text-foreground" />{/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    {#if project}
      <DropdownMenu.CheckboxItem
        checked={isProjectDefault}
        onCheckedChange={toggleProjectDefault}
        data-project-default
      >
        <span class="min-w-0 flex-1 leading-[1.35]">
          {t('account.chip.projectDefault', { account: chosen.profile.label, project: project.name })}
        </span>
      </DropdownMenu.CheckboxItem>
    {/if}
    <DropdownMenu.Item onSelect={() => ui.openSettings('accounts')}>
      <FolderCog />
      {t('account.chip.folderRules')}
    </DropdownMenu.Item>
    <DropdownMenu.Item onSelect={addAccount}>
      <UserPlus />
      {t('account.addMenu')}
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
