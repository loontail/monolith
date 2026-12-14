<script module lang="ts">
  // A chat's head (the app's chat/header/ChatHead) over its transcript, with its menu (ChatMenu), over
  // the dev mocks: an account with its share left, a chat in a worktree with its branch, the menu of
  // a chat and of an archived one, New chat's head, and the chat's menu rows as the side bar's
  // menu has them (ChatItems). Rename in place is the title's own field (ChatTitleField).
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatItems from '$lib/components/chat/ChatItems.svelte';
  import ChatTitleField from '$lib/components/chat/ChatTitleField.svelte';
  import ChatHead from '$lib/components/chat/header/ChatHead.svelte';
  import ChatMenu from '$lib/components/chat/header/ChatMenu.svelte';
  import { Menu } from '../../../src';
  import ChatPage from './ChatPage.svelte';
  import { chatSetup, press, settle, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/ChatHead',
    component: ChatHead,
    parameters: { frame: 'bare' },
  });

  const menu = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await press(canvasElement, '[data-chat-menu-button]');
    await settle(400);
  };
  const shown = (loaded: Record<string, unknown>) => loaded as unknown as ShownChat;
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={shown(context.loaded).chat} />
{/snippet}

{#snippet head(_args: unknown, context: { loaded: Record<string, unknown> })}
  <div class="relative surface-sheet" data-island data-pane>
    <ChatHead chat={shown(context.loaded).chat} />
  </div>
{/snippet}

<Story
  name="A chat"
  parameters={{ frame: 'island', mocks: 'ref', setup: chatSetup('done') }}
  template={head}
/>

<Story
  name="Low on its share"
  parameters={{ frame: 'island', mocks: 'ref', setup: chatSetup('limit') }}
  template={head}
/>

<Story
  name="In a worktree"
  parameters={{ frame: 'island', mocks: 'worktree', setup: chatSetup('mw1') }}
  template={head}
/>

<Story
  name="Its worktree removed"
  parameters={{ frame: 'island', mocks: 'worktree,worktree-removed', setup: chatSetup('mw1') }}
  template={head}
/>

<Story name="New chat's" parameters={{ frame: 'island', mocks: 'ref,open:working,tabs:new=atlas' }} asChild>
  <div class="relative surface-sheet" data-island data-pane>
    <ChatHead chat={null} />
  </div>
</Story>

<Story name="Its menu" parameters={{ mocks: 'demo', setup: chatSetup('m1') }} template={page} play={menu} />

<Story
  name="Its menu, archived"
  parameters={{ mocks: 'demo,archived', setup: chatSetup('m3') }}
  template={page}
  play={menu}
/>

<Story name="The menu button" parameters={{ frame: 'island', mocks: 'demo', setup: chatSetup('m1') }}>
  {#snippet template(_args, context)}
    {@const it = shown(context.loaded)}
    <div class="flex gap-2">
      <ChatMenu chat={it.chat} session={it.session} rename={() => undefined} />
      <span data-force="hover">
        <ChatMenu chat={it.chat} session={it.session} rename={() => undefined} />
      </span>
      <span data-force="focus-visible">
        <ChatMenu chat={it.chat} session={it.session} rename={() => undefined} />
      </span>
    </div>
  {/snippet}
</Story>

<Story
  name="The side bar's menu rows"
  parameters={{ frame: 'island', mocks: 'demo', setup: chatSetup('m1') }}
>
  {#snippet template(_args, context)}
    {@const it = shown(context.loaded)}
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<span {...props}>Menu</span>{/snippet}
      </Menu.Trigger>
      <Menu.Content align="start" label="Chat">
        <ChatItems chat={it.chat} pinned={false} close={() => undefined} />
      </Menu.Content>
    </Menu.Root>
  {/snippet}
</Story>

<Story
  name="The side bar's menu rows, pinned and failed"
  parameters={{ frame: 'island', mocks: 'demo,error', setup: chatSetup('m5') }}
>
  {#snippet template(_args, context)}
    {@const it = shown(context.loaded)}
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<span {...props}>Menu</span>{/snippet}
      </Menu.Trigger>
      <Menu.Content align="start" label="Chat">
        <ChatItems chat={it.chat} pinned fork={false} close={() => undefined} />
      </Menu.Content>
    </Menu.Root>
  {/snippet}
</Story>

<Story name="Rename in place" parameters={{ frame: 'island', mocks: 'demo', setup: chatSetup('m1') }}>
  {#snippet template(_args, context)}
    {@const it = shown(context.loaded)}
    <div class="flex h-control-md w-side items-center">
      <ChatTitleField
        chatId={it.chat.session.id}
        title={it.chat.session.title ?? 'Chat'}
        onend={() => undefined}
      />
    </div>
  {/snippet}
</Story>
