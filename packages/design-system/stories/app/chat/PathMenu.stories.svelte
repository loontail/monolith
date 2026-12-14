<script module lang="ts">
  // Paths in a chat and their menu (the app's chat/PathMenu, a right click or Shift+F10 on one), over
  // the dev mocks: the paths of the answers and of a turn's work, links once the core found them in
  // the chat's roots; the menu of one. Every entry is the user's click.
  import { defineMeta } from '@storybook/svelte-vite';
  import PathMenu from '$lib/components/chat/PathMenu.svelte';
  import ChatPage from './ChatPage.svelte';
  import { chatSetup, find, openWork, settle, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/PathMenu',
    component: PathMenu,
    parameters: {
      frame: 'bare',
      mocks: 'demo',
      setup: chatSetup('m1'),
      covers: ['$lib/components/chat/PathLink.svelte'],
    },
  });

  type Play = { canvasElement: HTMLElement };
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

<Story
  name="Paths in the work"
  template={page}
  play={async ({ canvasElement }: Play) => openWork(canvasElement)}
/>

<Story
  name="A path's menu"
  template={page}
  play={async ({ canvasElement }: Play) => {
    await openWork(canvasElement);
    const link = await find(canvasElement, '[data-path-link]');
    if (!link) return;
    const box = link.getBoundingClientRect();
    link.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 8,
        clientY: box.bottom,
      }),
    );
    await settle(500);
  }}
/>
