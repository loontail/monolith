<script module lang="ts">
  // The cards a chat waits on (cards/CardDock at the foot of the transcript), in the whole chat over
  // the dev mocks: a permission for Bash, Read, Edit and Write (big ones too), one an ask rule
  // raised, one only the user's own interaction answers, one with a hidden character, one that can
  // add a folder, one of a subagent, a question, a plan, an MCP input request as a form and as an
  // address, a workflow to run, two stacked, cards closed in each read-only way, and one whose
  // session ended, and a request of a kind the app does not know. Nothing is answered here: an
  // answer is the user's click.
  import { defineMeta } from '@storybook/svelte-vite';
  import CardDock from '$lib/components/cards/CardDock.svelte';
  import ChatPage from './ChatPage.svelte';
  import type { CardEntry } from '$lib/stores/cards.svelte';
  import { chatSetup, openWork, shownChat, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/Cards',
    component: CardDock,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/cards/PermissionCard.svelte',
        '$lib/components/cards/QuestionCard.svelte',
        '$lib/components/cards/UnknownCard.svelte',
        '$lib/components/cards/PlanCard.svelte',
        '$lib/components/cards/ElicitationCard.svelte',
        '$lib/components/cards/SchemaForm.svelte',
        '$lib/components/cards/AlwaysMenu.svelte',
        '$lib/components/cards/KeyedButton.svelte',
        '$lib/components/cards/ReasonInput.svelte',
        '$lib/components/cards/VisibleText.svelte',
        '$lib/components/cards/VisibleCut.svelte',
        '$lib/components/cards/WorkflowBody.svelte',
        '$lib/components/chat/DiffBlock.svelte',
        '$lib/components/chat/rows/RecordRow.svelte',
      ],
    },
  });

  /** The chat `id`, once a card waits in it. */
  const waiting = (id: string) => chatSetup(id, ({ session }) => session.openCards.length > 0);

  /** A card of a kind the app does not know: the mocks' waiting card, asked as another kind. */
  const unknown = async () => {
    const shown = await shownChat('m2', ({ session }) => session.parts.cards.current !== null);
    const current = shown.session.parts.cards.current as CardEntry;
    const entry: CardEntry = {
      ...current,
      request: { ...current.request, kind: { type: 'other', value: 'remoteSession' } },
    };
    return { ...shown, entry };
  };
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

{#snippet narrow(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} narrow />
{/snippet}

<Story name="Permission: Bash" parameters={{ mocks: 'ref', setup: waiting('decide') }} template={page} />

<Story
  name="Permission: Bash, narrow"
  parameters={{ mocks: 'ref', setup: waiting('decide') }}
  template={narrow}
/>

<Story
  name="Permission: Read, its scope"
  parameters={{ mocks: 'card-read', setup: waiting('m2') }}
  template={page}
/>

<Story name="Permission: Edit" parameters={{ mocks: 'card-edit', setup: waiting('m2') }} template={page} />

<Story name="Permission: Write" parameters={{ mocks: 'card-write', setup: waiting('m2') }} template={page} />

<Story
  name="Permission: a 5000-line Write"
  parameters={{ mocks: 'card-write-big', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: a huge Edit"
  parameters={{ mocks: 'card-edit-huge', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: an ask rule"
  parameters={{ mocks: 'card-rule', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: the user's own interaction"
  parameters={{ mocks: 'card-interaction', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: a hidden character"
  parameters={{ mocks: 'card-hidden', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: add the folder"
  parameters={{ mocks: 'card-folder', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: a subagent's"
  parameters={{ mocks: 'card-subagent', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Permission: policy"
  parameters={{ mocks: 'policy,card-permission', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Question"
  parameters={{ mocks: 'ref,chat-question', setup: waiting('decide') }}
  template={page}
/>

<Story name="Plan" parameters={{ mocks: 'ref,chat-plan', setup: waiting('decide') }} template={page} />

<Story
  name="Plan, narrow"
  parameters={{ mocks: 'ref,chat-plan', setup: waiting('decide') }}
  template={narrow}
/>

<Story
  name="MCP input: a form"
  parameters={{ mocks: 'ref,chat-elicitation', setup: waiting('decide') }}
  template={page}
/>

<Story
  name="MCP input: an address"
  parameters={{ mocks: 'card-elicitation-stdio', setup: waiting('m2') }}
  template={page}
/>

<Story name="Workflow" parameters={{ mocks: 'demo,wf,wf-card', setup: waiting('m1') }} template={page} />

<Story
  name="Two stacked"
  parameters={{ mocks: 'card-permission,card-question', setup: waiting('m2') }}
  template={page}
/>

<Story
  name="Closed cards"
  parameters={{ mocks: 'cards-closed', setup: chatSetup('m2') }}
  template={page}
  play={async ({ canvasElement }: { canvasElement: HTMLElement }) => openWork(canvasElement)}
/>

<Story
  name="Session ended"
  parameters={{ mocks: 'card-session-ended', setup: chatSetup('m2') }}
  template={page}
  play={async ({ canvasElement }: { canvasElement: HTMLElement }) => openWork(canvasElement)}
/>

<Story
  name="A request it does not know"
  parameters={{ frame: 'island', mocks: 'card-permission', setup: unknown }}
>
  {#snippet template(_args, context)}
    {@const it = context.loaded as unknown as ShownChat & { entry: CardEntry }}
    <section class="mx-auto flex max-w-chat flex-col" data-chat-column>
      <CardDock session={it.session} entry={it.entry} visible />
    </section>
  {/snippet}
</Story>
