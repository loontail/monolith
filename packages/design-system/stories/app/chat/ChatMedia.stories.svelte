<script module lang="ts">
  // The media viewer of a chat (the app's chat/ChatMedia, its pictures in PictureBox) over the chat's
  // column, over the dev mocks: a picture the user sent opened from its message, and a tool's
  // screenshot opened from its step. Copy, Open, Show in the Files panel and Save are each a click.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatMedia from '$lib/components/chat/ChatMedia.svelte';
  import ChatPage from './ChatPage.svelte';
  import { chatSetup, click, openWork, settle, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/ChatMedia',
    component: ChatMedia,
    parameters: {
      frame: 'bare',
      mocks: 'demo,images',
      setup: chatSetup('m1'),
      covers: [
        '$lib/components/chat/PictureBox.svelte',
        '$lib/components/chat/AttachmentImage.svelte',
        '$lib/components/chat/rows/cards/ImageStrip.svelte',
      ],
    },
  });

  type Play = { canvasElement: HTMLElement };
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

<Story
  name="A picture sent"
  template={page}
  play={async ({ canvasElement }: Play) => {
    await click(canvasElement, '[data-attachment]');
    await settle(600);
  }}
/>

<Story
  name="A tool's screenshot"
  template={page}
  play={async ({ canvasElement }: Play) => {
    await openWork(canvasElement);
    await settle(300);
    await click(canvasElement, '[data-tool-images] button, [data-tool-images] [role="button"]');
    await settle(600);
  }}
/>

<Story
  name="Pictures in the chat"
  template={page}
  play={async ({ canvasElement }: Play) => openWork(canvasElement)}
/>

<Story name="Pictures no longer kept" parameters={{ mocks: 'demo,images,images-gone' }} template={page} />
