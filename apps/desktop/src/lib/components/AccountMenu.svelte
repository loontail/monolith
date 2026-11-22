<script lang="ts">
  // The sidebar's account footer (docs/design/ui-v2.md 2.2). The selected profile is only
  // the default identity for new chats: there are no limit-driven suggestions here, ever
  // (hard constraint 5).
  import Check from '@lucide/svelte/icons/check';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import Info from '@lucide/svelte/icons/info';
  import Settings from '@lucide/svelte/icons/settings';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { defaultProfile, loginState } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { app, settings, ui } from '$lib/stores';
  import IconButton from './IconButton.svelte';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import Shortcut from './Shortcut.svelte';

  const t = i18n.t;
  let current = $derived(defaultProfile(app.profiles, settings.defaultProfile));

  function stateText(profile: (typeof app.profiles)[number]): string {
    return loginState(profile) === 'signedIn' ? t('account.signedIn') : t('account.notSignedIn');
  }
</script>

<div class="border-t border-border p-2">
  {#if current}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            type="button"
            {...props}
            aria-label={t('account.menu')}
            class="flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-150 hover:bg-hover aria-expanded:bg-hover"
          >
            <ProfileAvatar label={current.label} color={current.color} size={26} />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13px] leading-4 font-medium text-foreground">
                {current.label}
              </span>
              <span class="block truncate text-[11.5px] leading-4 text-muted-foreground">
                {stateText(current)}
              </span>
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
          <DropdownMenu.GroupHeading>{t('account.accounts')}</DropdownMenu.GroupHeading>
          {#each app.profiles as profile (profile.id)}
            <DropdownMenu.Item class="h-11" onSelect={() => void settings.setDefaultProfile(profile.id)}>
              <ProfileAvatar label={profile.label} color={profile.color} size={22} />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] leading-4 text-foreground">{profile.label}</span>
                <span class="block truncate text-[11.5px] leading-4 text-muted-foreground">
                  {profile.id === current.id ? t('account.defaultHint') : stateText(profile)}
                </span>
              </span>
              {#if profile.id === current.id}
                <Check class="size-4 text-foreground" />
              {/if}
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Group>
        <DropdownMenu.Item onSelect={() => ui.openSettings('accounts')}>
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
        onclick={() => ui.openSettings('accounts')}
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
