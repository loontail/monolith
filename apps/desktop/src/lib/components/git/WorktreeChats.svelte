<script lang="ts">
  // The chats in a worktree, beside its pill in the graph: their accounts' avatars, two at most, each
  // in the ring of what goes on with it (a loader turns around it while it works). Its tooltip names
  // them with their accounts; a click opens the chat, with several a menu of them.
  import { accountLetter } from '$lib/accounts/names';
  import { chatMark, markText } from '$lib/attention/marks';
  import { AccountAvatar, AvatarRing, Menu, Pressable, Tip } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, sessions, ui } from '$lib/stores';
  import { chatTitle } from '../shell/registry';
  import { TILE_STATUS } from '../shell/side';

  /** Avatars drawn; the others are counted. */
  const SHOWN = 2;
  /** Chats the tooltip names. */
  const NAMED = 8;

  let { chats }: { chats: readonly SessionListItem[] } = $props();
  const t = i18n.t;

  let rows = $derived(
    chats.map((item) => {
      const mark = chatMark(item, sessions.get(item.session.id), ui.unseen.has(item.session.id));
      return {
        item,
        id: item.session.id,
        title: visibleText(chatTitle(item)),
        account: visibleText(item.profileLabel),
        mark,
        state: mark ? TILE_STATUS[mark] : ('none' as const),
        name: mark ? markText(mark, item, t, minute.now) : undefined,
      };
    }),
  );
  let tip = $derived.by(() => {
    const lines = rows.slice(0, NAMED).map((r) => t('git.refs.chat', { title: r.title, account: r.account }));
    if (rows.length > NAMED) lines.push(t('git.ref.more', { count: rows.length - NAMED }));
    return lines.join('\n');
  });
  let open = $state(false);
  // A limit's name says until when, by the clock.
  $effect(() => {
    if (chats.some((c) => c.limitStop)) return minute.follow();
  });

  const go = (item: SessionListItem) => ui.openChat(item.session.id, item.session.projectId);
</script>

{#snippet avatars()}
  {#each rows.slice(0, SHOWN) as row, i (row.id)}
    <AvatarRing state={row.state} class={i > 0 ? '-ml-2' : undefined} data-git-chat={row.id}>
      <AccountAvatar
        letter={accountLetter(row.item.profileLabel)}
        color={row.item.profileColor}
        glyph={accounts.view(row.item.session.profileId)?.glyph}
      />
    </AvatarRing>
  {/each}
  {#if rows.length > SHOWN}
    <span class="pl-0.5 text-caption text-faint tabular-nums">+{rows.length - SHOWN}</span>
  {/if}
{/snippet}

{#if rows.length === 1 && rows[0]}
  {@const only = rows[0]}
  <Tip text={tip} lines>
    {#snippet children({ props })}
      <Pressable
        {...props}
        class="flex shrink-0 items-center"
        aria-label={tip}
        onclick={() => go(only.item)}
        data-git-chats
      >
        {@render avatars()}
      </Pressable>
    {/snippet}
  </Tip>
{:else if rows.length > 1}
  <Menu.Root kind="action" bind:open>
    <Tip text={tip} lines off={open}>
      {#snippet children({ props: tipProps })}
        <Menu.Trigger>
          {#snippet child({ props })}
            <Pressable
              {...tipProps}
              {...props}
              class="flex shrink-0 items-center"
              aria-label={t('git.refs.chats')}
              data-git-chats
            >
              {@render avatars()}
            </Pressable>
          {/snippet}
        </Menu.Trigger>
      {/snippet}
    </Tip>
    <Menu.Content label={t('git.refs.chats')}>
      {#each rows as row (row.id)}
        <Menu.Item detail={row.account} onselect={() => go(row.item)}>
          {#snippet leading()}
            <AvatarRing state={row.state} label={row.name}>
              <AccountAvatar
                letter={accountLetter(row.item.profileLabel)}
                color={row.item.profileColor}
                glyph={accounts.view(row.item.session.profileId)?.glyph}
              />
            </AvatarRing>
          {/snippet}
          {row.title}
        </Menu.Item>
      {/each}
    </Menu.Content>
  </Menu.Root>
{/if}
