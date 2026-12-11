<script module lang="ts">
  // "Compact now" (the app's context/CompactDialog), over the dev mocks: with no focus, and with one
  // typed. Compact sends `/compact` as the user's own message on that click; nothing is sent here.
  import { defineMeta } from '@storybook/svelte-vite';
  import CompactDialog from '$lib/components/context/CompactDialog.svelte';
  import { chatActions } from '$lib/stores';
  import { shownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/CompactDialog',
    component: CompactDialog,
    parameters: { frame: 'bare' },
  });

  const asked =
    (focus = '') =>
    async () => {
      await shownChat('m1');
      chatActions.askCompact('m1');
      if (focus) chatActions.editCompact(focus);
      return {};
    };
</script>

<Story name="No focus" parameters={{ mocks: 'demo', setup: asked() }} asChild>
  <CompactDialog />
</Story>

<Story
  name="A focus"
  parameters={{ mocks: 'demo', setup: asked('the API decisions and the open questions about the bridge') }}
  asChild
>
  <CompactDialog />
</Story>
