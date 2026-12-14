<script module lang="ts">
  // The rows of a chat's transcript (chat/Transcript, its turns' work opened), in the whole chat
  // over the dev mocks: the tool rows the CLI names (a workflow, a skill, schedules, a worktree, the
  // web), calls denied without a card and one that failed, warnings, edits folded into one group, a
  // call that waits for its card, a long Write that streams, the auto mode's notice, pictures sent
  // and a screenshot, a turn's whole work with an agent and a test run, a background agent, a fork,
  // a turn of 2,000 steps.
  import { defineMeta } from '@storybook/svelte-vite';
  import Transcript from '$lib/components/chat/Transcript.svelte';
  import ChatPage from './ChatPage.svelte';
  import { chatSetup, openSteps, openWork, type ShownChat } from './chats';

  const { Story } = defineMeta({
    title: 'App/Chat/Transcript',
    component: Transcript,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/chat/VirtualList.svelte',
        '$lib/components/chat/rows/AnswerText.svelte',
        '$lib/components/chat/rows/CallStep.svelte',
        '$lib/components/chat/rows/StepBody.svelte',
        '$lib/components/chat/rows/MoveToBackground.svelte',
        '$lib/components/chat/rows/StepLine.svelte',
        '$lib/components/chat/rows/TextStep.svelte',
        '$lib/components/chat/rows/ThoughtStep.svelte',
        '$lib/components/chat/rows/WorkLine.svelte',
        '$lib/components/chat/rows/TurnLineRow.svelte',
        '$lib/components/chat/rows/MessageFoot.svelte',
      ],
    },
  });

  const opened = async ({ canvasElement }: { canvasElement: HTMLElement }) => openWork(canvasElement);
  const steps = async ({ canvasElement }: { canvasElement: HTMLElement }) => openSteps(canvasElement);
</script>

{#snippet page(_args: unknown, context: { loaded: Record<string, unknown> })}
  <ChatPage chat={(context.loaded as unknown as ShownChat).chat} />
{/snippet}

<Story
  name="A turn's whole work"
  parameters={{ mocks: 'ref,worklog', setup: chatSetup('done') }}
  template={page}
  play={opened}
/>

<Story
  name="Its steps opened"
  parameters={{ mocks: 'ref,worklog', setup: chatSetup('done') }}
  template={page}
  play={steps}
/>

<Story
  name="A test run still going"
  parameters={{ mocks: 'ref,worklog,worklog-live', setup: chatSetup('done') }}
  template={page}
  play={opened}
/>

<Story
  name="A first test run failed"
  parameters={{ mocks: 'ref,worklog,worklog-failed', setup: chatSetup('done') }}
  template={page}
  play={opened}
/>

<Story
  name="Named tool rows"
  parameters={{ mocks: 'demo,rows-named', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Named tool rows, opened"
  parameters={{ mocks: 'demo,rows-named', setup: chatSetup('m1') }}
  template={page}
  play={steps}
/>

<Story
  name="Denied and failed calls"
  parameters={{ mocks: 'demo,rows-denied', setup: chatSetup('m1') }}
  template={page}
  play={steps}
/>

<Story
  name="Warnings"
  parameters={{ mocks: 'demo,rows-warnings', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Edits in one group"
  parameters={{ mocks: 'demo,rows-edits', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="A call waits for its card"
  parameters={{ mocks: 'demo,rows-waiting', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="A long Write streams"
  parameters={{ mocks: 'demo,rows-writing', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Auto mode's notice"
  parameters={{ mocks: 'demo,rows-classifier', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Pictures"
  parameters={{ mocks: 'demo,images', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Pictures no longer kept"
  parameters={{ mocks: 'demo,images,images-gone', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="A background agent"
  parameters={{ mocks: 'demo,bg-agent', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="Agents and commands at work"
  parameters={{ mocks: 'demo,act,act-turn', setup: chatSetup('m1') }}
  template={page}
  play={opened}
/>

<Story
  name="A fork"
  parameters={{ mocks: 'demo,branched', setup: chatSetup('m7') }}
  template={page}
  play={opened}
/>

<Story
  name="A turn of 2,000 steps"
  parameters={{ mocks: 'ref,chat-long', setup: chatSetup('done') }}
  template={page}
/>
