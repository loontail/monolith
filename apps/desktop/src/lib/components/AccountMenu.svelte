<script lang="ts">
  // The sidebar's account footer (docs/design/ui-v2.md 2.2), labelled "Default for new
  // chats" (ux-audit quick win 13): the selected account is only the default identity for
  // new chats, never the open chat's. It lists the accounts that were not removed, each
  // with its live sign-in state (profiles.md T2-T3). There are no limit-driven suggestions
  // here, ever, and no state offers another account (hard constraint 5).
  import Check from '@lucide/svelte/icons/check';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import Info from '@lucide/svelte/icons/info';
  import Settings from '@lucide/svelte/icons/settings';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { rowSignIn } from '$lib/accounts/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { accounts, settings, ui, addAccount } from '$lib/stores';
  import AccountSignIn from './accounts/AccountSignIn.svelte';
  import IconButton from './IconButton.svelte';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import Shortcut from './Shortcut.svelte';

  const t = i18n.t;
  let current = $derived(accounts.defaultView(settings.defaultProfile));
</script>

<div class="border-t border-border p-2" data-account-footer>
  {#if !accounts.ready}
    <!-- The live list is on its way: nothing that could read as ready yet. -->
    <div class="h-[62px]" aria-hidden="true"></div>
  {:else if current}
    <p id="account-footer-label" class="eyebrow flex h-[18px] items-center px-2 text-faint">
      {t('account.footerLabel')}
    </p>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            type="button"
            {...props}
            aria-label={t('account.menuFor', {
              label: current.profile.label,
              state: t(rowSignIn(current) === 'signedIn' ? 'account.signedIn' : 'account.signIn'),
            })}
            aria-describedby="account-footer-label"
            class="flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-150 hover:bg-hover aria-expanded:bg-hover"
          >
            <ProfileAvatar label={current.profile.label} color={current.profile.color} size={26} />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13px] leading-4 font-medium text-foreground">
                {current.profile.label}
              </span>
              <AccountSignIn view={current} />
            </span>
            <ChevronsUpDown class="size-3.5 shrink-0 text-faint" />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        side="top"
        align="start"
        sideOffset={6}
        class="w-(--bits-dropdown-menu-anchor-width) min-w-60"
      >
        <DropdownMenu.Group>
          <DropdownMenu.GroupHeading>{t('account.footerLabel')}</DropdownMenu.GroupHeading>
          {#each accounts.live as view (view.profile.id)}
            <DropdownMenu.Item
              class="h-11"
              data-account-row={view.profile.id}
              onSelect={() => void settings.setDefaultProfile(view.profile.id)}
            >
              <ProfileAvatar label={view.profile.label} color={view.profile.color} size={22} />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] leading-4 text-foreground">{view.profile.label}</span>
                <AccountSignIn {view} />
              </span>
              {#if view.profile.id === current.profile.id}
                <Check class="size-4 text-foreground" />
                <span class="sr-only">{t('account.footerLabel')}</span>
              {/if}
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Group>
        <DropdownMenu.Item onSelect={addAccount}>
          <UserPlus />
          {t('account.addMenu')}
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => ui.openSettings()}>
          <Settings />
          {t('account.settings')}
          <DropdownMenu.Shortcut><Shortcut keys={SHORTCUT_KEYS.settings} /></DropdownMenu.Shortcut>
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => ui.openSettings('about')}>
          <Info />
          {t('account.about')}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {:else}
    <div class="flex items-center gap-1">
      <button
        type="button"
        class="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground"
        onclick={addAccount}
      >
        <span
          class="grid size-[26px] shrink-0 place-items-center rounded-full border border-dashed border-border-strong"
        >
          <UserPlus class="size-3.5 text-muted-foreground" />
        </span>
        {t('account.add')}
      </button>
      <IconButton
        size="icon"
        class="size-9"
        label={t('account.settings')}
        keys={SHORTCUT_KEYS.settings}
        side="top"
        onclick={() => ui.openSettings()}
      >
        <Settings />
      </IconButton>
    </div>
  {/if}
</div>
