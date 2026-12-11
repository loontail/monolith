<script module lang="ts">
  // A chat (the app's ChatView): its transcript and its dock (the composer, the cards that wait for the
  // user), over the dev mocks' chats: one that is done, one that works, one that asks, one that
  // stopped with an error, a long one, and one at a narrow width.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatView from '$lib/components/ChatView.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app } from '$lib/stores';
  import { asInWindow } from '../shell/window';

  const { Story } = defineMeta({
    title: 'App/Chat/ChatView',
    component: ChatView,
    parameters: { mocks: 'ref,open:done', setup: asInWindow(chatOf('done')) },
  });

  /** The chat of the mocks' world the story shows, once the mocks are in. */
  let shown = $state<SessionListItem | undefined>();

  function chatOf(id: string) {
    return () => {
      shown = app.sessions.find((c) => c.session.id === id);
    };
  }
</script>

{#snippet view()}
  <div class="relative flex h-[700px] flex-col">
    {#if shown}<ChatView chat={shown} />{:else}<p class="text-muted">No such chat in the mocks.</p>{/if}
  </div>
{/snippet}

<Story name="Done" template={view} />

<Story
  name="Working"
  parameters={{ mocks: 'ref,open:working', setup: asInWindow(chatOf('working')) }}
  template={view}
/>

<Story
  name="Asks the user"
  parameters={{ mocks: 'ref,open:decide', setup: asInWindow(chatOf('decide')) }}
  template={view}
/>

<Story
  name="Two questions"
  parameters={{ mocks: 'ref,chat-question,open:decide', setup: asInWindow(chatOf('decide')) }}
  template={view}
/>

<Story
  name="Stopped with an error"
  parameters={{ mocks: 'demo,error,open:m5', setup: asInWindow(chatOf('m5')) }}
  template={view}
/>

<Story name="Long" parameters={{ mocks: 'ref,chat-long,open:done' }} template={view} />

<Story name="Narrow">
  {#snippet template()}
    <div class="relative flex h-[700px] w-[480px] flex-col">
      {#if shown}<ChatView chat={shown} />{/if}
    </div>
  {/snippet}
</Story>
