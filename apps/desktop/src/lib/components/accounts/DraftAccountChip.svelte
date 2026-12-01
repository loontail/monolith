<script lang="ts">
  // The account a new chat starts under, at the right of the head of New chat's card, across from
  // where it starts: its name, what is left of it when that is little or nothing, and the menu. A
  // pick here is this draft's, in this project; nothing else changes the account by itself. Where the
  // head has no room for its words they go first, before the plates that say where the chat starts
  // lose theirs: only its mark is left, the words stay in its name and tooltip.
  import { untrack } from 'svelte';
  import { conditionOf } from '$lib/accounts/state.svelte';
  import { Button, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { limits } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';
  import AccountMenu from './AccountMenu.svelte';

  let {
    value,
    onpick,
  }: {
    /** The account that is chosen (`accounts.resolve`). */
    value: ProfileView;
    onpick: (id: ProfileId) => void;
  } = $props();

  const t = i18n.t;
  /** What the words take beside the mark: the small button's gap, px. */
  const GAP = 7;
  /** What the head keeps to spare before the words come back, px: they never come and go. */
  const SPARE = 4;

  let account = $derived(value.profile.label);
  let condition = $derived(conditionOf(value));
  let note = $derived(
    condition.kind === 'low' ||
      condition.kind === 'reached' ||
      condition.kind === 'signedOut' ||
      condition.kind === 'signingIn'
      ? condition.text
      : null,
  );

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));

  let place = $state<HTMLElement | null>(null);
  /** The account's name and what is left of it, while they show. */
  let words = $state<HTMLElement | null>(null);
  /** Only the mark shows. */
  let narrow = $state(false);
  /** The words' own width, when they last showed. */
  let wide = 0;
  // Other words are tried again.
  $effect(() => {
    void account;
    void note;
    narrow = false;
  });
  // The head's free room is its spacer (`data-head-room`): the words, which give way first, go once
  // they are cut, and come back once that room holds them.
  $effect(() => {
    const header = place?.closest('[data-composer-head]');
    const room = header?.querySelector<HTMLElement>('[data-head-room]');
    const shown = words;
    if (!header || !room || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      if (shown) {
        if (shown.clientWidth + 1 >= shown.scrollWidth) return;
        wide = shown.scrollWidth;
        narrow = true;
      } else if (room.clientWidth >= wide + GAP + SPARE) narrow = false;
    };
    const watch = new ResizeObserver(fit);
    watch.observe(header);
    watch.observe(room);
    if (shown) watch.observe(shown);
    return () => watch.disconnect();
  });
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Tip text={narrow ? (note === null ? account : `${account}, ${note}`) : ''}>
    {#snippet children({ props: tip })}
      <!-- In the head of New chat's card, 9 px into its 14: 4 round. -->
      <Button
        {...props}
        {...tip}
        variant="ghost"
        size="sm"
        chevron
        corner="xs"
        class={narrow ? 'shrink' : 'min-w-0 shrink'}
        aria-label={note === null
          ? t('account.chip', { account })
          : t('account.chipState', { account, state: note })}
        data-draft-account={value.profile.id}
        data-measure="draft-account"
      >
        {#snippet leading()}<AccountMark account={value} size={18} />{/snippet}
        {#if !narrow}
          <span bind:this={words} class="min-w-0 truncate leading-normal" data-account-words>
            {account}{#if note !== null}<span class="ml-[7px] text-attention tabular-nums" data-account-note>
                {note}
              </span>{/if}
          </span>
        {/if}
      </Button>
    {/snippet}
  </Tip>
{/snippet}

<!-- Its words give way first: the plates before it keep their names; its mark stays whole. -->
<span bind:this={place} class={['flex shrink-[1000]', !narrow && 'min-w-0']}>
  <AccountMenu current={value} mode="new" align="end" offset={16} alignOffset={-11} {onpick} {chip} />
</span>
