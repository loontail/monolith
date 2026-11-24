<script lang="ts">
  // The sidebar's account footer (docs/design/ui-v2.md 2.2), labelled "Default for new
  // chats" (ux-audit quick win 13): the account shown is only the default identity for new
  // chats, never the open chat's. Its menu is the overview of every account (W3-04,
  // profiles.md 3.8): each live account with its plan, its live sign-in state (T2-T3) and how
  // many of its chats work or need you; the global default moves into the explicit "New
  // chats use ▸" submenu. No usage or limits show here, no row is highlighted by what is
  // left, and no state offers another account (hard constraint 5).
  import Check from '@lucide/svelte/icons/check';
  import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
  import Info from '@lucide/svelte/icons/info';
  import Settings from '@lucide/svelte/icons/settings';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { planLabel, rowSignIn } from '$lib/accounts/model';
  import { accountActivity } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import type { ProfileId } from '$lib/runtime/types';
  import { accounts, app, settings, ui, addAccount } from '$lib/stores';
  import AccountSignIn from './accounts/AccountSignIn.svelte';
  import IconButton from './IconButton.svelte';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import Shortcut from './Shortcut.svelte';

  const t = i18n.t;
  let current = $derived(accounts.defaultView(settings.defaultProfile));
  // Per account: its chats that work and those that need the user (the sidebar's states).
  let counts = $derived(accountActivity(app.sessions));

  function activity(id: ProfileId): string {
    const c = counts.get(id);
    const parts: string[] = [];
    if (c?.working) parts.push(t('account.footer.working', { count: c.working }));
    if (c?.needsYou) parts.push(t('account.footer.needsYou', { count: c.needsYou }));
    return parts.join(' · ');
  }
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
        class="w-(--bits-dropdown-menu-anchor-width) min-w-64"
      >
        <DropdownMenu.Group>
          <DropdownMenu.GroupHeading>{t('account.footer.accounts')}</DropdownMenu.GroupHeading>
          {#each accounts.live as view (view.profile.id)}
            {@const plan = planLabel(view.account.plan)}
            {@const busy = activity(view.profile.id)}
            <DropdownMenu.Item
              class="h-auto min-h-11 py-1.5"
              data-account-row={view.profile.id}
              onSelect={() => ui.openSettings('accounts')}
            >
              <ProfileAvatar label={view.profile.label} color={view.profile.color} size={22} />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] leading-4 text-foreground">{view.profile.label}</span>
                <span class="flex min-w-0 items-center gap-1">
                  {#if plan}<span class="shrink-0 text-[11.5px] leading-4 text-muted-foreground">
                      {plan} ·
                    </span>{/if}
                  <AccountSignIn {view} />
                </span>
                {#if busy}
                  <span
                    class="block truncate text-[11.5px] leading-4 text-muted-foreground"
                    data-account-activity
                  >
                    {busy}
                  </span>
                {/if}
              </span>
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Group>
        <DropdownMenu.Separator />
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger data-new-chats-use>
            <span class="min-w-0 flex-1">{t('account.footer.newChatsUse')}</span>
            <ProfileAvatar label={current.profile.label} color={current.profile.color} size={16} />
            <span class="max-w-24 truncate text-[12.5px] text-muted-foreground">{current.profile.label}</span>
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent class="min-w-56">
            <DropdownMenu.Group>
              <DropdownMenu.GroupHeading>{t('account.footerLabel')}</DropdownMenu.GroupHeading>
              {#each accounts.live as view (view.profile.id)}
                <DropdownMenu.Item
                  class="h-10"
                  data-default-row={view.profile.id}
                  onSelect={() => void settings.setDefaultProfile(view.profile.id)}
                >
                  <ProfileAvatar label={view.profile.label} color={view.profile.color} size={18} />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[13px] leading-4 text-foreground">
                      {view.profile.label}
                    </span>
                    <AccountSignIn {view} />
                  </span>
                  {#if view.profile.id === current.profile.id}
                    <Check class="size-4 text-foreground" />
                    <span class="sr-only">{t('account.footerLabel')}</span>
                  {/if}
                </DropdownMenu.Item>
              {/each}
            </DropdownMenu.Group>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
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
