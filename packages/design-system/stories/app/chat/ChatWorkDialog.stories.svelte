<script module lang="ts">
  // "Stop and archive?" (the app's chat/lifecycle/ChatWorkDialog): before Archive stops work it lists
  // what would stop, over the dev mocks: a turn with a message queued, and agents, commands and a
  // wakeup in the background. Nothing stops before the button.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatWorkDialog from '$lib/components/chat/lifecycle/ChatWorkDialog.svelte';
  import { chatActions } from '$lib/stores';
  import { shownChat, until } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/ChatWorkDialog',
    component: ChatWorkDialog,
    parameters: { frame: 'bare' },
  });

  /** Archive of the chat `id`, which asks first while its work goes on. */
  const asked = (id: string) => async () => {
    await shownChat(id);
    await until(() => {
      if (chatActions.asking === null) void chatActions.archive(id);
      return chatActions.asking !== null;
    }, 4_000);
    return {};
  };
</script>

<Story name="A turn at work" parameters={{ mocks: 'demo,queued', setup: asked('m1') }} asChild>
  <ChatWorkDialog />
</Story>

<Story name="Work in the background" parameters={{ mocks: 'act', setup: asked('m1') }} asChild>
  <ChatWorkDialog />
</Story>
