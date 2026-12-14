<script module lang="ts">
  // Delete… of an archived chat (the app's chat/lifecycle/DeleteChatDialog), over the dev mocks: the
  // chat, its history and its attachments leave Monolith on the click of Delete; nothing goes here.
  import { defineMeta } from '@storybook/svelte-vite';
  import DeleteChatDialog from '$lib/components/chat/lifecycle/DeleteChatDialog.svelte';
  import { chatActions } from '$lib/stores';
  import { shownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/DeleteChatDialog',
    component: DeleteChatDialog,
    parameters: { frame: 'bare' },
  });

  const asked = (id: string) => async () => {
    await shownChat(id);
    chatActions.askDelete(id);
    return {};
  };
</script>

<Story name="An archived chat" parameters={{ mocks: 'demo,archived', setup: asked('m3') }} asChild>
  <DeleteChatDialog />
</Story>
