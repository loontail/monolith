<script lang="ts">
  // The account of a chat, in its header: a pill with its
  // avatar, its name and its plan, or in place of the plan what is left of it when that is little,
  // and the menu. At the limit it says nothing: the line in the transcript does. An account that was
  // removed says so, and its menu still links another. In a narrow header only the avatar is left.
  import { signOf } from '$lib/identity';
  import { untrack } from 'svelte';
  import { accountLetter } from '$lib/accounts/names';
  import { conditionOf } from '$lib/accounts/state.svelte';
  import { AccountAvatar, Button, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, app, limits } from '$lib/stores';
  import AccountMenu from './AccountMenu.svelte';

  let { sessionId }: { sessionId: string } = $props();

  const t = i18n.t;
  /** Under this width of the header the name goes, px. */
  const NARROW = 420;

  let chat = $derived(app.chat(sessionId));
  let view = $derived(accounts.view(chat?.session.profileId));
  let label = $derived(view?.profile.label ?? chat?.profileLabel ?? '');
  let color = $derived(view?.profile.color ?? chat?.profileColor ?? '');
  let condition = $derived(view ? conditionOf(view) : null);
  // Never fine-looking while it cannot answer: signed out, or still signing in.
  let note = $derived.by(() => {
    const shown =
      condition?.kind === 'low' ||
      condition?.kind === 'signedOut' ||
      condition?.kind === 'signingIn' ||
      condition?.kind === 'removed';
    return condition && shown ? condition : null;
  });
  let name = $derived(
    note
      ? t('account.chipState', { account: label, state: note.text })
      : t('account.chip', { account: label }),
  );

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));

  let place = $state<HTMLElement | null>(null);
  let narrow = $state(false);
  $effect(() => {
    const header = place?.closest('[data-header]');
    if (!header) return;
    const watch = new ResizeObserver(() => (narrow = header.clientWidth < NARROW));
    watch.observe(header);
    return () => watch.disconnect();
  });
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Tip text={label} off={!narrow}>
    {#snippet children({ props: tip })}
      <Button
        {...tip}
        {...props}
        size="sm"
        chevron
        pill
        class="max-w-[280px]"
        aria-label={name}
        data-account-chip={chat?.session.profileId}
        data-measure="account-chip"
      >
        {#snippet leading()}<AccountAvatar
            letter={accountLetter(label)}
            {color}
            {...signOf(view)}
            size={20}
          />{/snippet}
        {#if !narrow}
          <span class="min-w-0 truncate">{label}</span>
          {#if note}
            <span
              class={['shrink-0 tabular-nums', note.kind === 'removed' ? 'text-muted' : 'text-attention']}
              data-account-note
            >
              {note.text}
            </span>
          {:else if view?.plan}
            <span class="shrink-0 font-normal text-muted" data-account-plan>{view.plan.label}</span>
          {/if}
        {/if}
      </Button>
    {/snippet}
  </Tip>
{/snippet}

{#if chat}
  <span bind:this={place} class="flex min-w-0 shrink-0">
    {#if view}
      <AccountMenu current={view} mode="chat" {sessionId} align="end" offset={16} alignOffset={-11} {chip} />
    {:else}
      <!-- The accounts are not read yet. -->
      {@render chip({ disabled: true })}
    {/if}
  </span>
{/if}
