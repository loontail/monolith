<script lang="ts">
  // The open chat's account, read-only (ux-audit quick win 13, chip part): "This chat runs
  // under <account>". It only informs; picking another account for a chat is W3-04, and no
  // other account is ever offered here (C5).
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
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

  let account = $derived.by(() => {
    if (given !== undefined) return given;
    const chat = app.chat(session.id);
    return chat ? { label: chat.profileLabel, color: chat.profileColor } : null;
  });
  let text = $derived(account ? t('composer.account', { account: account.label }) : '');
</script>

{#if account}
  <span
    class="flex h-8 max-w-[160px] min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground"
    role="img"
    aria-label={text}
    title={text}
    data-account-chip
  >
    <ProfileAvatar label={account.label} color={account.color} size={16} />
    <span class={cn('truncate @max-[700px]/composer:sr-only', compact && 'sr-only')}>{account.label}</span>
  </span>
{/if}
