<script lang="ts">
  // The open chat's account (ux-audit P0-7, profiles.md 3.3): "This chat runs under
  // <account>". A chat keeps its account for its whole life; the menu says so and where its
  // history lives. Its one way to another account is "Continue in another account…", which
  // makes a linked copy (W4-09; disabled until then). The chip and its menu look the same
  // in every state: no badge on a limit or an error, no list of other accounts, no usage
  // (C5). This chip and the chat menu are the only places that offer the copy.
  import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Settings from '@lucide/svelte/icons/settings';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { planLabel } from '$lib/accounts/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import AccountSignIn from '../accounts/AccountSignIn.svelte';
  import ProfileAvatar from '../ProfileAvatar.svelte';

  let {
    session,
    compact = false,
    account: given,
  }: {
    session: LiveSession;
    compact?: boolean;
    /** The chat's account label and colour when the caller has them (else the chat list). */
    account?: { label: string; color: string } | null;
  } = $props();
  const t = i18n.t;

  let chat = $derived(app.chat(session.id));
  let account = $derived.by(() => {
    if (given !== undefined) return given;
    return chat ? { label: chat.profileLabel, color: chat.profileColor } : null;
  });
  let view = $derived(chat ? accounts.view(chat.session.profileId) : undefined);
  let plan = $derived(planLabel(view?.account.plan));
  let text = $derived(account ? t('composer.account', { account: account.label }) : '');
</script>

{#if account}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="flex h-8 max-w-[160px] min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground aria-expanded:bg-hover"
          aria-label={text}
          title={text}
          data-account-chip
        >
          <ProfileAvatar label={account.label} color={account.color} size={16} />
          <span class={cn('truncate @max-[700px]/composer:sr-only', compact && 'sr-only')}>
            {account.label}
          </span>
          <ChevronDown class="size-3 shrink-0 text-faint" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="top" align="start" class="w-72">
      <DropdownMenu.Group>
        <DropdownMenu.GroupHeading>{t('account.chat.heading')}</DropdownMenu.GroupHeading>
        <div class="flex items-start gap-2.5 px-2 pt-0.5 pb-2" data-chat-account>
          <ProfileAvatar class="mt-0.5" label={account.label} color={account.color} size={22} />
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] leading-5 font-medium text-foreground">{account.label}</p>
            <p class="flex min-w-0 items-center gap-1">
              {#if plan}<span class="shrink-0 text-[11.5px] leading-4 text-muted-foreground">
                  {plan} ·
                </span>{/if}
              {#if view}<AccountSignIn {view} />{/if}
            </p>
            <p class="mt-1 text-[11.5px] leading-4 text-faint">
              {t('account.chat.folder', { account: account.label })}
            </p>
          </div>
        </div>
      </DropdownMenu.Group>
      <DropdownMenu.Separator />
      <!-- W4-09 enables it: a linked copy under another account, after its dialog. -->
      <DropdownMenu.Item class="h-auto items-start py-2" disabled data-continue-account>
        <ArrowRightLeft />
        <span class="flex min-w-0 flex-col">
          <span>{t('account.chat.continueElsewhere')}</span>
          <span class="text-[11.5px] leading-4 text-muted-foreground">{t('account.chat.comingSoon')}</span>
        </span>
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => ui.openSettings('accounts')}>
        <Settings />
        {t('account.chat.settings')}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
