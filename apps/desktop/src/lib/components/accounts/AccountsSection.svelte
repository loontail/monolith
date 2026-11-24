<script lang="ts">
  // Settings › Accounts (docs/design/ui-sessions.md 1, brief 5.4): each account with its
  // sign-in state and its actions. Accounts are identities: nothing here is offered because
  // of a limit or an error (hard constraint 5). No e-mail is shown. Badges after the label
  // come from the account-row slot (./slots.ts). W3-04: each account's kind, confirmed by
  // the user with the plan as a hint (and the ZDR and HIPAA answers of an organization),
  // and the folder rules. W3-01c: the per-account "Show Claude's checklist" switch. W4-06: an
  // account's Extensions (its library) replace the list while they are open.
  import Building from '@lucide/svelte/icons/building-2';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Palette from '@lucide/svelte/icons/palette';
  import Puzzle from '@lucide/svelte/icons/puzzle';
  import Trash from '@lucide/svelte/icons/trash-2';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import {
    ACCOUNT_COLORS,
    ACCOUNT_STATE_LABEL,
    accountState,
    expiresSoon,
    labelProblem,
    MAX_LABEL,
    planLabel,
  } from '$lib/accounts/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import type { Slot } from '$lib/slots';
  import { accounts, library, settings } from '$lib/stores';
  import { onDestroy } from 'svelte';
  import { cn } from '$lib/utils';
  import AccountExtensions from '../extensions/library/AccountExtensions.svelte';
  import IconButton from '../IconButton.svelte';
  import ProfileAvatar from '../ProfileAvatar.svelte';
  import AccountKindDialog from './AccountKindDialog.svelte';
  import ChecklistSwitches from './ChecklistSwitches.svelte';
  import FolderRules from './FolderRules.svelte';
  import { ACCOUNT_ROW_BADGES, type AccountRowProps } from './slots';

  let { badges = ACCOUNT_ROW_BADGES }: { badges?: Slot<AccountRowProps> } = $props();
  const t = i18n.t;
  let current = $derived(accounts.defaultView(settings.defaultProfile)?.profile ?? null);
  let list = $derived(accounts.list);
  let live = $derived(accounts.canAdd);

  let editing = $state<ProfileView | null>(null);
  let editLabel = $state('');
  let editColor = $state('');
  let signingOut = $state<ProfileView | null>(null);
  let removing = $state<ProfileView | null>(null);
  let kindFor = $state<ProfileView | null>(null);

  // The plans the CLI reported since the app started reach the list when it opens (a read).
  $effect(() => {
    void accounts.loadViews();
  });

  // Settings closed, or another section: what the library read of the CLI's text is dropped.
  onDestroy(() => library.close());

  /** "Organization · Team · zero data retention", or "Kind not confirmed · Detected: Max". */
  function kindLine(view: ProfileView): string {
    const plan = planLabel(view.account.plan);
    const kind = view.account.kind;
    if (!kind) {
      const parts = [t('account.kind.unknown')];
      if (plan) parts.push(t('account.kind.detected', { plan }));
      return parts.join(' · ');
    }
    const parts = [t(kind === 'organization' ? 'account.kind.organization' : 'account.kind.personal')];
    if (plan) parts.push(plan);
    if (kind === 'organization' && view.account.zdr) parts.push(t('account.kind.zdrShort'));
    if (kind === 'organization' && view.account.hipaa) parts.push(t('account.kind.hipaaShort'));
    return parts.join(' · ');
  }

  /** A date with its year only when that is not this year. */
  const date = (ms: number) => {
    const d = new Date(ms);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: sameYear ? undefined : 'numeric',
    });
  };

  function stateLine(view: ProfileView): string {
    const state = accountState(view);
    const parts = [t(ACCOUNT_STATE_LABEL[state])];
    if (state === 'signedIn' && view.loginExpiresAt !== null)
      parts.push(t('account.expires', { date: date(view.loginExpiresAt) }));
    if (view.isDefault) parts.push(t('account.defaultLogin'));
    return parts.join(' · ');
  }

  function startEdit(view: ProfileView): void {
    editing = view;
    editLabel = view.profile.label;
    editColor = view.profile.color;
  }

  async function saveEdit(): Promise<void> {
    const view = editing;
    if (!view || labelProblem(editLabel)) return;
    if (await accounts.update(view.profile.id, editLabel, editColor)) editing = null;
  }

  async function confirmSignOut(): Promise<void> {
    const view = signingOut;
    signingOut = null;
    if (view) await accounts.logout(view.profile.id);
  }

  async function confirmRemove(): Promise<void> {
    const view = removing;
    removing = null;
    if (view) await accounts.remove(view.profile.id);
  }

  const busyFor = (view: ProfileView) => accounts.busy?.id === view.profile.id;
</script>

{#if library.profileId}
  <AccountExtensions />
{:else}
  {#if list.length > 0}
    <ul
      class="mb-4 divide-y divide-border overflow-hidden rounded-xl border border-border"
      aria-label={t('settings.accounts')}
    >
      {#each list as view (view.profile.id)}
        {@const state = accountState(view)}
        {@const soon = expiresSoon(view, Date.now())}
        <li
          class={cn('flex items-center gap-3 py-2.5 pr-2 pl-3.5', view.removed && 'opacity-60')}
          data-account-state={state}
        >
          <ProfileAvatar label={view.profile.label} color={view.profile.color} size={28} />
          <div class="min-w-0 flex-1">
            <p class="flex items-center gap-2 truncate text-[13px] font-medium text-foreground">
              <span class="truncate">{view.profile.label}</span>
              {#if current?.id === view.profile.id}
                <span
                  class="shrink-0 rounded-full border border-border px-1.5 py-px text-[11px] font-normal text-muted-foreground"
                >
                  {t('settings.accounts.default')}
                </span>
              {/if}
              {#each badges as badge (badge.id)}
                <badge.component {view} />
              {/each}
            </p>
            <p
              class={cn(
                'flex items-center gap-1 truncate text-[12px]',
                state === 'signedIn' && !soon ? 'text-muted-foreground' : '',
                (state === 'needsSignIn' || state === 'expired' || soon) && 'text-state-attention',
                state === 'mismatch' && 'text-state-error',
                state === 'removed' && 'text-faint',
              )}
            >
              {#if state !== 'signedIn' && state !== 'removed'}<CircleAlert class="size-3 shrink-0" />{/if}
              <span class="truncate">{stateLine(view)}</span>
            </p>
            {#if view.message && (state === 'mismatch' || state === 'expired')}
              <p class="mt-0.5 truncate text-[11.5px] text-muted-foreground select-text" title={view.message}>
                {view.message}
              </p>
            {/if}
            {#if !view.removed}
              <p
                class={cn(
                  'mt-0.5 flex items-center gap-1 truncate text-[11.5px]',
                  view.account.kind ? 'text-muted-foreground' : 'text-faint',
                )}
                data-account-kind={view.account.kind ?? 'unknown'}
              >
                {#if view.account.kind === 'organization'}<Building class="size-3 shrink-0" />{/if}
                <span class="truncate">{kindLine(view)}</span>
              </p>
            {/if}
            {#if view.sameAccountAs.length > 0}
              <p class="mt-0.5 truncate text-[11.5px] text-state-attention">
                {t('account.sameAs', {
                  labels: view.sameAccountAs.map((id) => accounts.view(id)?.profile.label ?? id).join(', '),
                })}
              </p>
            {/if}
          </div>

          {#if live && !view.removed}
            {#if !view.account.kind && state === 'signedIn'}
              <Button size="sm" variant="outline" onclick={() => (kindFor = view)}>
                {t('account.kind.confirm')}
              </Button>
            {/if}
            {#if state !== 'signedIn'}
              <Button
                size="sm"
                variant="outline"
                disabled={busyFor(view)}
                onclick={() => accounts.signInAgain(view)}
              >
                <UserCheck />{t('account.signIn')}
              </Button>
            {/if}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <IconButton {...props} label={t('account.actions', { label: view.profile.label })}>
                    <Ellipsis />
                  </IconButton>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="w-60">
                <DropdownMenu.Item disabled={view.isDefault} onSelect={() => accounts.signInAgain(view)}>
                  <UserCheck />{t('account.signInAgain')}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => startEdit(view)}>
                  <Palette />{t('account.edit')}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => (kindFor = view)}>
                  <Building />{t('account.kind.menu')}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => void library.show(view.profile.id, null, 'library')}>
                  <Puzzle />{t('library.menu')}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item
                  disabled={view.isDefault || view.runningSessions > 0 || state === 'needsSignIn'}
                  onSelect={() => (signingOut = view)}
                >
                  <LogOut />
                  <span class="min-w-0 flex-1">
                    <span class="block">{t('account.signOut')}</span>
                    {#if view.isDefault}
                      <span class="block text-[11.5px] text-muted-foreground">
                        {t('account.signOutDefault')}
                      </span>
                    {:else if view.runningSessions > 0}
                      <span class="block text-[11.5px] text-muted-foreground">
                        {t('account.busyRunning', { count: view.runningSessions })}
                      </span>
                    {/if}
                  </span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  variant="destructive"
                  disabled={view.runningSessions > 0}
                  onSelect={() => (removing = view)}
                >
                  <Trash />{t('account.remove')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p
      class="mb-4 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-[13px] text-muted-foreground"
    >
      {t('settings.accounts.empty')}
    </p>
  {/if}

  <div class="flex items-center gap-3">
    {#if live}
      <Button variant="outline" onclick={() => accounts.openAdd()}><UserPlus />{t('account.add')}</Button>
    {:else}
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button {...props} aria-disabled="true" variant="outline">{t('account.add')}</Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content side="top">{t('settings.accounts.addNote')}</Tooltip.Content>
      </Tooltip.Root>
      <p class="text-[12.5px] text-faint">{t('settings.accounts.addNote')}</p>
    {/if}
  </div>

  {#if live}
    <FolderRules />
    <ChecklistSwitches />
  {/if}
{/if}

<AccountKindDialog view={kindFor} onClose={() => (kindFor = null)} />

<Dialog.Root
  open={editing !== null}
  onOpenChange={(next) => {
    if (!next) editing = null;
  }}
>
  <Dialog.Content class="sm:max-w-[420px]">
    <Dialog.Header>
      <Dialog.Title>{t('account.editTitle')}</Dialog.Title>
    </Dialog.Header>
    <div class="flex items-center gap-2.5">
      <ProfileAvatar label={editLabel || '?'} color={editColor} size={32} />
      <input
        class="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-input px-3 text-[13.5px] text-foreground outline-none focus-visible:border-foreground/50 focus-visible:outline-none"
        aria-label={t('addAccount.label')}
        maxlength={MAX_LABEL + 10}
        spellcheck="false"
        bind:value={editLabel}
        onkeydown={(e) => {
          if (e.key === 'Enter') void saveEdit();
        }}
      />
    </div>
    <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={t('addAccount.color')}>
      {#each ACCOUNT_COLORS as color, i (color)}
        <button
          type="button"
          role="radio"
          aria-checked={editColor.toLowerCase() === color}
          aria-label={t('addAccount.colorN', { n: i + 1 })}
          class={cn(
            'grid size-8 place-items-center rounded-full border-2',
            editColor.toLowerCase() === color
              ? 'border-foreground'
              : 'border-transparent hover:border-border-strong',
          )}
          onclick={() => (editColor = color)}
        >
          <span class="size-5 rounded-full" style:background={color}></span>
        </button>
      {/each}
    </div>
    <Dialog.Footer>
      <Button variant="ghost" onclick={() => (editing = null)}>{t('common.cancel')}</Button>
      <Button disabled={!!labelProblem(editLabel) || !!accounts.busy} onclick={() => void saveEdit()}>
        {t('common.save')}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root
  open={signingOut !== null}
  onOpenChange={(next) => {
    if (!next) signingOut = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>
        {t('account.signOutTitle', { label: signingOut?.profile.label ?? '' })}
      </AlertDialog.Title>
      <AlertDialog.Description>{t('account.signOutBody')}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void confirmSignOut()}>
        {t('account.signOutConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
  open={removing !== null}
  onOpenChange={(next) => {
    if (!next) removing = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>
        {t('account.removeTitle', { label: removing?.profile.label ?? '' })}
      </AlertDialog.Title>
      <AlertDialog.Description>
        {removing?.isDefault ? t('account.removeDefaultBody') : t('account.removeBody')}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void confirmRemove()}>
        {t('account.removeConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
