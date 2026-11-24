<script lang="ts">
  // A chat row's account (profiles.md 3.7, T7): a 14 px rounded square with the account's
  // initial on its colour, at the start of the row (identity on the left, state on the
  // right). Hidden while only one account is in sight. The row's accessible name carries
  // the account's label, so it is never colour alone.
  import { initials, inkOn, safeColor, showsAccountAvatars } from '$lib/chats';
  import { accounts, app } from '$lib/stores';
  import type { ChatRowProps } from './slots';

  let { item }: ChatRowProps = $props();
  let shown = $derived(showsAccountAvatars(accounts.list, app.sessions));
  let background = $derived(safeColor(item.profileColor, '#525252'));
</script>

{#if shown}
  <span
    class="inline-grid size-3.5 shrink-0 place-items-center rounded-[4px] text-[9px] leading-none font-semibold select-none"
    style:background
    style:color={inkOn(background)}
    title={item.profileLabel}
    aria-hidden="true"
    data-account-avatar={item.session.profileId}
  >
    {[...initials(item.profileLabel)][0] ?? '?'}
  </span>
{/if}
