<script module lang="ts">
  // The chats that run in a worktree, at the end of its row in the refs (WorktreeChats): a mark each
  // for the first few, by what they need (working, waiting for the user, failed), the rest as a count;
  // their titles and accounts in its tooltip. One chat, several, and more than there is room for.
  import { defineMeta } from '@storybook/svelte-vite';
  import WorktreeChats from '$lib/components/git/WorktreeChats.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app } from '$lib/stores';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/WorktreeChats',
    component: WorktreeChats,
    render: template,
    parameters: { mocks: 'ref', setup: () => ({ chats: app.sessions }) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const chats = loaded.chats as SessionListItem[]}
  <Rows>
    <Row name="one"><WorktreeChats chats={chats.slice(0, 1)} /></Row>
    <Row name="three"><WorktreeChats chats={chats.slice(0, 3)} /></Row>
    <Row name="all of them"><WorktreeChats {chats} /></Row>
    <Row name="in a ref's row">
      <span class="flex w-[266px] items-center gap-2 text-base">
        <span class="min-w-0 flex-1 truncate">git-hunks</span><WorktreeChats chats={chats.slice(0, 4)} />
      </span>
    </Row>
  </Rows>
{/snippet}

<Story name="Chats in a worktree" />
