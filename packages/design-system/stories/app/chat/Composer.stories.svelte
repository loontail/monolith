<script module lang="ts">
  // A chat's dock (chat/dock/ChatDock) and its composer (chat/ChatComposer, composer/PromptBox), in
  // the whole chat over the dev mocks: the plates' menus (the model with its effort, the permission
  // mode, Bypass's own question), the `/` and `@` lists, files attached, the queue, the goal, the
  // context figure when it runs low, notices and refusals, a Stop that nothing ends, an archived
  // chat. What only a click or a key opens, the story's `play` opens.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
  import { sessions } from '$lib/stores';
  import ChatPage from './ChatPage.svelte';
  import {
    attach,
    chatSetup,
    click,
    find,
    press,
    screenshot,
    settle,
    shownChat,
    type,
    type ShownChat,
  } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/Composer',
    component: ChatComposer,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/chat/dock/ChatDock.svelte',
        '$lib/components/chat/dock/ComposerBar.svelte',
        '$lib/components/chat/dock/ComposerNotice.svelte',
        '$lib/components/chat/dock/ContextMeter.svelte',
        '$lib/components/chat/dock/GoalLine.svelte',
        '$lib/components/chat/dock/QueueList.svelte',
        '$lib/components/chat/dock/RefusalNotice.svelte',
        '$lib/components/composer/PromptBox.svelte',
        '$lib/components/composer/ModelMenu.svelte',
        '$lib/components/composer/PermissionMenu.svelte',
        '$lib/components/composer/SlashList.svelte',
        '$lib/components/composer/MentionList.svelte',
        '$lib/components/composer/DraftFiles.svelte',
        '$lib/components/bypass/BypassConfirm.svelte',
      ],
    },
  });

  type Play = { canvasElement: HTMLElement };

  /** Opens a plate's menu: `model` or `mode`. */
  const plate =
    (which: 'model' | 'mode') =>
    async ({ canvasElement }: Play) => {
      await press(canvasElement, `[data-chip="${which}"]`);
      await settle(400);
    };

  /** Types `text` into the composer. */
  const typed =
    (text: string) =>
    async ({ canvasElement }: Play) => {
      await find(canvasElement, '[data-composer-root] textarea');
      await settle(300);
      await type(canvasElement, text);
      await settle(600);
    };

  /** A send the mocks refuse, as the user's Enter in the chat gives it. */
  const refused = (id: string) => async () => {
    const shown = await shownChat(id);
    await sessions.sendText(id, 'Continue');
    return shown;
  };
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

<Story name="Idle" parameters={{ mocks: 'ref', setup: chatSetup('done') }} template={page} />

<Story name="While a turn runs" parameters={{ mocks: 'ref', setup: chatSetup('working') }} template={page} />

<Story
  name="Model menu"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={plate('model')}
/>

<Story
  name="Model menu, many models"
  parameters={{ mocks: 'ref,many-models', setup: chatSetup('done') }}
  template={page}
  play={plate('model')}
/>

<Story
  name="Model menu, no catalog yet"
  parameters={{ mocks: 'demo,no-catalog', setup: chatSetup('m1') }}
  template={page}
  play={plate('model')}
/>

<Story
  name="Permission mode menu"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={plate('mode')}
/>

<Story
  name="Permission mode, policy"
  parameters={{ mocks: 'policy', setup: chatSetup('m1') }}
  template={page}
  play={plate('mode')}
/>

<Story
  name="Bypass asks first"
  parameters={{ mocks: 'demo', setup: chatSetup('m1') }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await plate('mode')({ canvasElement });
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((r) =>
      /^Bypass/u.test(r.textContent?.trim() ?? ''),
    );
    row?.click();
    await settle(600);
  }}
/>

<Story name="Bypass on" parameters={{ mocks: 'worktree,bypass', setup: chatSetup('mw1') }} template={page} />

<Story
  name="Stored picks (after a restart)"
  parameters={{ mocks: 'demo,stored-options', setup: chatSetup('m3') }}
  template={page}
/>

<Story
  name="Slash commands"
  parameters={{ mocks: 'demo,ext', setup: chatSetup('m1') }}
  template={page}
  play={typed('/')}
/>

<Story
  name="Slash, a match"
  parameters={{ mocks: 'demo,ext', setup: chatSetup('m1') }}
  template={page}
  play={typed('/tri')}
/>

<Story
  name="Slash, nothing matches"
  parameters={{ mocks: 'demo,ext', setup: chatSetup('m1') }}
  template={page}
  play={typed('/zzzz')}
/>

<Story
  name="Mention a file"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={typed('Look at @src')}
/>

<Story
  name="Files attached"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await attach(canvasElement, [await screenshot('frame.png')]);
    await typed('What is wrong with this frame?')({ canvasElement });
  }}
/>

<Story
  name="A file it cannot take"
  parameters={{ mocks: 'ref', setup: chatSetup('done') }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await attach(canvasElement, [new File(['BM'], 'photo.bmp', { type: 'image/bmp' })]);
    await settle(500);
  }}
/>

<Story
  name="A message queued"
  parameters={{ mocks: 'ref,chat-queue', setup: chatSetup('working') }}
  template={page}
/>

<Story name="Its goal" parameters={{ mocks: 'demo,goal', setup: chatSetup('m1') }} template={page} />

<Story
  name="Context runs low"
  parameters={{ mocks: 'ref,chat-context-low', setup: chatSetup('working') }}
  template={page}
/>

<Story
  name="Runtime files changed"
  parameters={{ mocks: 'demo,runtime-files', setup: chatSetup('m1') }}
  template={page}
/>

<Story
  name="Internal error"
  parameters={{ mocks: 'demo,internal-error', setup: chatSetup('m1') }}
  template={page}
/>

<Story name="Refused: no CLI" parameters={{ mocks: 'refusal-cli', setup: refused('m3') }} template={page} />

<Story
  name="Refused: not signed in"
  parameters={{ mocks: 'refusal-signin', setup: refused('m3') }}
  template={page}
/>

<Story
  name="Refused: at the account's cap"
  parameters={{ mocks: 'refusal-cap', setup: refused('m1') }}
  template={page}
/>

<Story
  name="Refused: policy"
  parameters={{ mocks: 'policy-blocked', setup: refused('m3') }}
  template={page}
/>

<Story
  name="Stop, waiting for the turn to end"
  parameters={{ mocks: 'ref,stop-hangs', setup: chatSetup('working') }}
  template={page}
  play={async ({ canvasElement }: Play) => {
    await click(canvasElement, '[data-stop]');
    await settle(400);
  }}
/>

<Story name="Archived" parameters={{ mocks: 'demo,archived', setup: chatSetup('m3') }} template={page} />

<Story
  name="Its worktree removed"
  parameters={{ mocks: 'worktree,worktree-removed', setup: chatSetup('mw1') }}
  template={page}
/>

<Story
  name="Cannot continue"
  parameters={{ mocks: 'ref,chat-failed:start', setup: chatSetup('limit') }}
  template={page}
/>
