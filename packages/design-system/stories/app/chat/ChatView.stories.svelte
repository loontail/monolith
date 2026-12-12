<script module lang="ts">
  // A whole chat (the app's ChatView under its head, chat/header/ChatHead), over the dev mocks: the
  // transcript as turns (each a line of its work over its answer), the dock with the composer and its
  // plates. A finished chat and one at work of the approved picture, the long history with every kind
  // of row (its work opened), a live thought, a chat that starts, one that failed, one at its limit,
  // one archived, one whose events cannot be read, a long one, and a narrow window.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatView from '$lib/components/ChatView.svelte';
  import ChatPage from './ChatPage.svelte';
  import { chatSetup, openWork, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/ChatView',
    component: ChatView,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/chat/Transcript.svelte',
        '$lib/components/chat/VirtualList.svelte',
        '$lib/components/chat/dock/ChatDock.svelte',
        '$lib/components/chat/dock/ComposerBar.svelte',
        '$lib/components/chat/dock/ContextMeter.svelte',
        '$lib/components/chat/ChatComposer.svelte',
        '$lib/components/composer/PromptBox.svelte',
        '$lib/components/composer/ModelMenu.svelte',
        '$lib/components/composer/PermissionMenu.svelte',
        '$lib/components/chat/rows/AnswerText.svelte',
        '$lib/components/chat/rows/MessageFoot.svelte',
        '$lib/components/chat/rows/WorkLine.svelte',
        '$lib/components/chat/rows/StepLine.svelte',
        '$lib/components/chat/rows/CallStep.svelte',
        '$lib/components/chat/rows/TextStep.svelte',
        '$lib/components/chat/rows/ThoughtStep.svelte',
        '$lib/components/chat/rows/TurnLineRow.svelte',
      ],
    },
  });

  const opened = async ({ canvasElement }: { canvasElement: HTMLElement }) => openWork(canvasElement);
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

{#snippet narrow(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} narrow />
{/snippet}

<Story name="Finished" parameters={{ mocks: 'ref', setup: chatSetup('done') }} template={page} />

<Story
  name="Its work opened"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={opened}
/>

<Story
  name="At work"
  parameters={{ mocks: 'ref', setup: chatSetup('working') }}
  template={page}
  play={opened}
/>

<Story
  name="Every kind of row"
  parameters={{ mocks: 'demo', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story name="Thinking" parameters={{ mocks: 'demo,thinking', setup: chatSetup('m1') }} template={page} />

<Story
  name="Writing a file, then a long command"
  parameters={{ mocks: 'demo,live-tool', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story name="Starting" parameters={{ mocks: 'demo,starting', setup: chatSetup('m1') }} template={page} />

<Story
  name="Stopped with an error"
  parameters={{ mocks: 'demo,error', setup: chatSetup('m5') }}
  template={page}
/>

<Story name="Limit reached" parameters={{ mocks: 'ref', setup: chatSetup('limit') }} template={page} />

<Story name="After the move" parameters={{ mocks: 'ref,moved', setup: chatSetup('limit') }} template={page} />

<Story name="Archived" parameters={{ mocks: 'demo,archived', setup: chatSetup('m3') }} template={page} />

<Story
  name="Its events cannot be read"
  parameters={{ mocks: 'demo,attach-failed', setup: chatSetup('m1') }}
  template={page}
/>

<Story name="Long history" parameters={{ mocks: 'long', setup: chatSetup('m1') }} template={page} />

<Story
  name="Narrow"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={narrow}
  play={opened}
/>

<Story
  name="Asks the user"
  parameters={{ mocks: 'ref,open:decide', setup: chatSetup('decide') }}
  template={page}
/>

<Story
  name="Two questions"
  parameters={{ mocks: 'ref,chat-question,open:decide', setup: chatSetup('decide') }}
  template={page}
/>

<Story name="Long" parameters={{ mocks: 'ref,chat-long', setup: chatSetup('done') }} template={page} />
